/**
 * PayPal Payout Edge Function
 *
 * Sends outbound payments to workers/associates via PayPal Payouts API.
 * Follows the same pattern as process-square-payment: load config from DB,
 * call external API, dual-write to payouts + ledger tables.
 *
 * Deploy with: supabase functions deploy paypal-payout
 * Endpoint: https://aphrrfprbixmhissnjfn.supabase.co/functions/v1/paypal-payout
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.3';

import { getCorsHeaders } from "../_shared/api-helpers.ts";
import { buildBreakdownByEntryIds } from "../_shared/payout-breakdown.ts";
import { claimEntries, findClaimedEntries, markEntriesPaid, releaseClaim } from "../_shared/payout-claims.ts";
import { requireFunctionRoles } from "../_shared/require-auth.ts";
interface PayoutRequest {
  associate_id: string;
  amount: number;           // Amount in dollars (e.g., 150.00)
  time_entry_ids?: string[];
  notes?: string;
  payment_handle?: string;  // Override PayPal email (otherwise pulled from associate_profiles)
}

interface PayPalConfig {
  client_id: string;
  client_secret: string;
  sandbox_client_id: string;
  sandbox_client_secret: string;
  is_active: boolean;
  test_mode: boolean;
}

/** PayPal rejected the request (4xx), so no payout was created. */
class PayPalApiError extends Error {}

/**
 * Get PayPal OAuth access token using client credentials
 */
async function getPayPalAccessToken(config: PayPalConfig): Promise<string> {
  const clientId = config.test_mode ? config.sandbox_client_id : config.client_id;
  const clientSecret = config.test_mode ? config.sandbox_client_secret : config.client_secret;
  const baseUrl = config.test_mode
    ? 'https://api-m.sandbox.paypal.com'
    : 'https://api-m.paypal.com';

  const credentials = btoa(`${clientId}:${clientSecret}`);

  const response = await fetch(`${baseUrl}/v1/oauth2/token`, {
    method: 'POST',
    headers: {
      'Authorization': `Basic ${credentials}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new PayPalApiError(`PayPal auth failed: ${response.status} ${errorText}`);
  }

  const data = await response.json();
  return data.access_token;
}

/**
 * Send a PayPal payout to a single recipient
 */
async function sendPayPalPayout(
  accessToken: string,
  config: PayPalConfig,
  recipientEmail: string,
  amount: number,
  senderBatchId: string,
  note?: string
): Promise<{ batch_id: string; payout_item_id?: string }> {
  const baseUrl = config.test_mode
    ? 'https://api-m.sandbox.paypal.com'
    : 'https://api-m.paypal.com';

  const payload = {
    sender_batch_header: {
      sender_batch_id: senderBatchId,
      email_subject: 'You have a payment from Alpaca Playhouse',
      email_message: note || 'Thank you for your work!',
    },
    items: [
      {
        recipient_type: 'EMAIL',
        amount: {
          value: amount.toFixed(2),
          currency: 'USD',
        },
        receiver: recipientEmail,
        note: note || 'Payment from Alpaca Playhouse',
        sender_item_id: senderBatchId,
      },
    ],
  };

  const response = await fetch(`${baseUrl}/v1/payments/payouts`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const errorText = await response.text();
    // 4xx = PayPal rejected the batch. A 5xx may still have created it.
    const msg = `PayPal payout failed: ${response.status} ${errorText}`;
    throw response.status < 500 ? new PayPalApiError(msg) : new Error(msg);
  }

  const data = await response.json();
  return {
    batch_id: data.batch_header?.payout_batch_id,
    payout_item_id: data.items?.[0]?.payout_item_id,
  };
}

Deno.serve(async (req) => {
  // Handle CORS preflight
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: getCorsHeaders(req) });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    const auth = await requireFunctionRoles(req, supabase, ["admin", "oracle", "staff"]);
    if (auth.response) return auth.response;

    // Parse request body
    const body: PayoutRequest = await req.json();
    const { associate_id, time_entry_ids, notes } = body;
    let amount = Number.NaN;

    console.log('Processing PayPal payout:', { associate_id, amount, entryCount: time_entry_ids ? time_entry_ids.length : 0 });

    if (!associate_id || !Array.isArray(time_entry_ids) || time_entry_ids.length === 0) {
      return new Response(
        JSON.stringify({ success: false, error: 'associate_id and time_entry_ids are required' }),
        { status: 400, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } }
      );
    }

    // Load PayPal config
    const { data: config, error: configError } = await supabase
      .from('paypal_config')
      .select('*')
      .single();

    if (configError || !config) {
      return new Response(
        JSON.stringify({ success: false, error: 'PayPal configuration not found' }),
        { status: 500, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } }
      );
    }

    if (!config.is_active) {
      return new Response(
        JSON.stringify({ success: false, error: 'PayPal is not active. Enable it in Settings.' }),
        { status: 400, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } }
      );
    }

    // Load associate info for PayPal email
    const { data: associate, error: assocError } = await supabase
      .from('associate_profiles')
      .select('*, app_user:app_user_id(display_name, first_name, last_name, person_id, email)')
      .eq('id', associate_id)
      .single();

    if (assocError || !associate) {
      return new Response(
        JSON.stringify({ success: false, error: 'Associate not found' }),
        { status: 404, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } }
      );
    }

    // Identity verification gate — must be verified before payout
    if (associate.identity_verification_status !== 'verified') {
      return new Response(
        JSON.stringify({ success: false, error: 'Identity verification required before payout. The associate must upload and verify their ID first.' }),
        { status: 403, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } }
      );
    }

    // W-9 gate — a W-9 must be on file before any payout (1099 reporting)
    if (associate.w9_status !== 'submitted') {
      return new Response(
        JSON.stringify({ success: false, error: 'W-9 required before payout. The associate must submit their W-9 from the Payment tab of Work Tracking first.' }),
        { status: 403, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } }
      );
    }

    // The payee and amount are server-derived. Never accept a recipient or amount
    // override from the request body for a money-moving operation.
    const uniqueEntryIds = [...new Set(time_entry_ids)].filter((id): id is string => typeof id === 'string' && id.length > 0);
    const { data: entries } = await supabase
      .from('time_entries')
      .select('id, associate_id, clock_in, clock_out, is_paid, payment_status, work_evidence_status')
      .in('id', uniqueEntryIds)
      .eq('associate_id', associate_id);
    if (!entries || entries.length !== uniqueEntryIds.length || entries.some((entry: any) => entry.is_paid || !entry.clock_out)) {
      return new Response(
        JSON.stringify({ success: false, error: 'Time entries are missing, unpaid status is invalid, or belong to another associate' }),
        { status: 400, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } }
      );
    }
    // Work-evidence hold (20261218_work_evidence_analysis.sql): refuse before any money moves.
    const held = entries.filter((entry: any) => entry.payment_status === 'pending_review');
    if (held.length > 0) {
      return new Response(
        JSON.stringify({ success: false, error: `${held.length} of these time entries are on hold: the associate's work-done description/photos have not passed analysis yet` }),
        { status: 409, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } }
      );
    }
    const alreadyClaimed = await findClaimedEntries(supabase, uniqueEntryIds);
    if (alreadyClaimed.length > 0) {
      return new Response(
        JSON.stringify({ success: false, error: `${alreadyClaimed.length} of these time entries are already part of another payout` }),
        { status: 409, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } }
      );
    }
    // Shared calculator: entry rates + daily extra (see _shared/payout-breakdown.ts).
    const hourlyRate = parseFloat(associate.hourly_rate as any) || 0;
    const dailyExtra = parseFloat(associate.daily_extra as any) || 0;
    const breakdown = await buildBreakdownByEntryIds(supabase, uniqueEntryIds, hourlyRate, dailyExtra);
    amount = breakdown.totalAmount;
    if (!Number.isFinite(amount) || amount <= 0) {
      return new Response(
        JSON.stringify({ success: false, error: 'No payable amount could be derived from the selected time entries' }),
        { status: 400, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } }
      );
    }

    const paypalEmail = associate.payment_handle;
    if (!paypalEmail) {
      return new Response(
        JSON.stringify({ success: false, error: 'No PayPal email configured for this associate. Update their payment info first.' }),
        { status: 400, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } }
      );
    }

    const personName = associate.app_user?.display_name
      || `${associate.app_user?.first_name || ''} ${associate.app_user?.last_name || ''}`.trim()
      || 'Unknown';
    const personId = associate.app_user?.person_id || null;
    const isTest = !!config.test_mode;

    // Claim the entries before any money moves (see _shared/payout-claims.ts).
    const { data: payout, error: payoutPreErr } = await supabase
      .from('payouts')
      .insert({
        associate_id,
        person_id: personId,
        person_name: personName,
        amount,
        payment_method: 'paypal',
        payment_handle: paypalEmail,
        status: 'pending',
        time_entry_ids: uniqueEntryIds,
        notes: isTest ? `[TEST MODE] ${notes || ''}`.trim() : (notes || null),
        is_test: isTest,
      })
      .select()
      .single();
    if (payoutPreErr || !payout) {
      return new Response(
        JSON.stringify({ success: false, error: `Could not create payout record: ${payoutPreErr?.message}` }),
        { status: 500, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } }
      );
    }
    const claimErr = await claimEntries(supabase, payout.id, uniqueEntryIds);
    if (claimErr) {
      await releaseClaim(supabase, payout.id);
      return new Response(
        JSON.stringify({ success: false, error: `These time entries were just claimed by another payout (${claimErr})` }),
        { status: 409, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } }
      );
    }

    // PayPal dedupes on sender_batch_id for 30 days. Keyed on our payout row:
    // the old key (sorted entry ids cut to 80 chars) could collide between two
    // different payouts that shared their first entries.
    const requestedIdempotencyKey = req.headers.get('Idempotency-Key')?.trim();
    const senderBatchId = requestedIdempotencyKey || `APC-${payout.id}`;

    // Test mode: log but don't call PayPal
    if (isTest) {
      console.log('TEST MODE: Would send PayPal payout:', {
        recipient: paypalEmail,
        amount,
        senderBatchId,
      });

      // Create ledger entry (test)
      const { data: ledgerEntry, error: ledgerError } = await supabase
        .from('ledger')
        .insert({
          direction: 'expense',
          category: 'associate_payment',
          amount,
          payment_method: 'paypal',
          transaction_date: new Date().toISOString().split('T')[0],
          person_id: personId,
          person_name: personName,
          status: 'completed',
          description: `PayPal payout to ${personName}`,
          notes: `[TEST MODE] ${notes || ''}`.trim(),
          recorded_by: 'system:paypal-payout',
          is_test: true,
        })
        .select()
        .single();

      if (ledgerError) {
        console.error('Error creating test ledger entry:', ledgerError);
      }

      await supabase.from('payouts').update({
        status: 'completed',
        external_payout_id: `TEST-${senderBatchId}`,
        ledger_id: ledgerEntry?.id ?? null,
      }).eq('id', payout.id);
      const markErr = await markEntriesPaid(supabase, uniqueEntryIds, ledgerEntry?.id ?? null);
      if (markErr) console.error('Error marking test entries paid:', markErr);

      return new Response(
        JSON.stringify({
          success: true,
          test_mode: true,
          payout_id: payout.id,
          ledger_id: ledgerEntry?.id,
          amount,
          entries_marked_paid: !markErr,
          message: `[TEST] Would have sent $${amount.toFixed(2)} to ${paypalEmail}`,
        }),
        { headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } }
      );
    }

    // PRODUCTION: Send real PayPal payout
    let result: { batch_id: string; payout_item_id?: string };
    try {
      const accessToken = await getPayPalAccessToken(config);
      result = await sendPayPalPayout(accessToken, config, paypalEmail, amount, senderBatchId, notes);
    } catch (payErr) {
      if (payErr instanceof PayPalApiError) {
        // PayPal refused (or auth failed): no money moved. Release the claim.
        await releaseClaim(supabase, payout.id);
        throw payErr;
      }
      // Network/timeout: the payout may exist. Keep the claim so nothing re-pays.
      await supabase.from('payouts').update({
        status: 'failed',
        error_message: `Outcome unknown — check PayPal for sender_batch_id ${senderBatchId} before retrying: ${(payErr as Error).message}`,
      }).eq('id', payout.id);
      throw new Error(`PayPal did not respond; entries stay locked to payout ${payout.id}. Check PayPal (batch ${senderBatchId}) before retrying.`);
    }

    console.log('PayPal payout sent:', result);

    // Create ledger entry
    const { data: ledgerEntry, error: ledgerError } = await supabase
      .from('ledger')
      .insert({
        direction: 'expense',
        category: 'associate_payment',
        amount,
        payment_method: 'paypal',
        transaction_date: new Date().toISOString().split('T')[0],
        person_id: personId,
        person_name: personName,
        status: 'pending',
        description: `PayPal payout to ${personName}`,
        notes: `Batch ${result.batch_id}.${breakdown.extraAmount > 0 ? ` Incl $${breakdown.extraAmount.toFixed(2)} daily extra.` : ''}${notes ? ` ${notes}` : ''}`,
        recorded_by: 'system:paypal-payout',
        is_test: false,
      })
      .select()
      .single();

    if (ledgerError) {
      console.error('Error creating ledger entry:', ledgerError);
    }

    await supabase.from('payouts').update({
      status: 'processing',
      external_payout_id: result.batch_id,
      external_item_id: result.payout_item_id,
      ledger_id: ledgerEntry?.id ?? null,
    }).eq('id', payout.id);
    // Money has moved: mark paid even if the ledger write failed.
    const markErr = await markEntriesPaid(supabase, uniqueEntryIds, ledgerEntry?.id ?? null);
    if (markErr) console.error('CRITICAL: PayPal payout sent but entries not marked paid:', result.batch_id, markErr);

    // Send payout notification email (fire-and-forget, goes through approval workflow)
    try {
      let recipientEmail = associate.payment_handle;
      if (personId) {
        const { data: person } = await supabase
          .from('people')
          .select('email')
          .eq('id', personId)
          .single();
        if (person?.email) recipientEmail = person.email;
      }
      if (recipientEmail) {
        const firstName = associate.app_user?.first_name || personName.split(' ')[0] || 'there';
        const tz = 'America/Chicago';
        const today = new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: tz });
        // PayPal payouts settle within ~30 minutes — same-day ETA
        const expectedDepositDate = `Today (${today})`;
        const rate = hourlyRate;
        await fetch(`${supabaseUrl}/functions/v1/send-email`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${supabaseServiceKey}`
          },
          body: JSON.stringify({
            type: 'associate_payout_sent',
            to: recipientEmail,
            cc: 'alpacaplayhouse@gmail.com',
            data: {
              first_name: firstName,
              recipient_name: personName,
              amount: amount.toFixed(2),
              payment_method: 'PayPal',
              payout_date: today,
              expected_deposit_date: expectedDepositDate,
              hours: breakdown.totalHours.toFixed(2),
              hourly_rate: rate > 0 ? rate.toFixed(2) : null,
              hourly_subtotal: breakdown.hourlyAmount.toFixed(2),
              daily_extra: breakdown.dailyExtra.toFixed(2),
              daily_extra_total: breakdown.extraAmount.toFixed(2),
              transfer_id: result.batch_id || null,
              period_first: breakdown.period.first || null,
              period_last: breakdown.period.last || null,
              entry_count: breakdown.entryCount || null,
              day_count: breakdown.dayCount || null,
              daily_breakdown: breakdown.rows,
              notes: notes || null
            }
          })
        });
        console.log('Payout notification email queued for', recipientEmail, '(cc admin)');
      }
    } catch (emailErr) {
      console.error('Non-fatal: payout email failed:', emailErr);
    }

    return new Response(
      JSON.stringify({
        success: true,
        payout_id: payout.id,
        ledger_id: ledgerEntry?.id,
        batch_id: result.batch_id,
        amount,
        // Lets the staff UI skip its own markPaid (see staff/payments.js).
        entries_marked_paid: !markErr,
        message: `Sent $${amount.toFixed(2)} to ${paypalEmail} via PayPal`,
      }),
      { headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } }
    );

  } catch (error) {
    console.error('PayPal payout error:', error);

    return new Response(
      JSON.stringify({
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      }),
      { status: 500, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } }
    );
  }
});
