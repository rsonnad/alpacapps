/**
 * Record Payment Edge Function
 *
 * Receives payment information from OpenClaw, matches to tenant using
 * cached mappings or Gemini AI, and records the payment.
 *
 * Deploy with: supabase functions deploy record-payment
 * Endpoint: https://aphrrfprbixmhissnjfn.supabase.co/functions/v1/record-payment
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.3';
import { parsePaymentString } from './payment-parser.ts';
import { matchTenant } from './tenant-matcher.ts';

import { getCorsHeaders } from "../_shared/api-helpers.ts";
import { requireFunctionRoles } from "../_shared/require-auth.ts";
interface PaymentRequest {
  name?: string;
  payment_string: string;
  receipt_id?: string;
  source?: string;
  force_gemini?: boolean;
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

    const auth = await requireFunctionRoles(req, supabase, ['admin', 'oracle', 'staff']);
    if (auth.response) return auth.response;

    // Parse request body
    const body: PaymentRequest = await req.json();
    const { name, payment_string, source = 'openclaw', force_gemini = false } = body;

    console.log('Received payment request:', { name, source });

    if (!payment_string) {
      return new Response(
        JSON.stringify({ success: false, error: 'payment_string is required' }),
        { status: 400, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } }
      );
    }

    // Step 1: Parse the payment string
    const parsed = parsePaymentString(payment_string);
    if (!parsed.amount || !Number.isFinite(parsed.amount) || parsed.amount <= 0) {
      return new Response(JSON.stringify({ success: false, error: 'Expected one valid incoming payment with a positive amount' }),
        { status: 400, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } });
    }

    // Use provided name or extracted sender name
    const senderName = name || parsed.sender_name;

    if (!senderName) {
      return new Response(
        JSON.stringify({
          success: false,
          error: 'Could not determine sender name. Provide "name" parameter or include sender in payment_string.',
          parsed_payment: {
            amount: parsed.amount,
            date: parsed.date?.toISOString().split('T')[0],
            method: parsed.method
          }
        }),
        { status: 400, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } }
      );
    }

    // Step 2: Match to tenant
    const matchResult = await matchTenant(supabase, senderName, parsed.amount, force_gemini);

    const matched = matchResult.matched && matchResult.assignment_id && matchResult.person_id;
    const date = parsed.date?.toISOString().slice(0, 10);
    const { data, error } = await supabase.rpc('apply_rental_payment', {
      p_action: 'submit',
      p_input: {
        receipt_id: body.receipt_id,
        raw_payment_string: payment_string,
        sender_name: senderName,
        parsed_amount: parsed.amount,
        parsed_date: date,
        parsed_method: parsed.method,
        match_method: matchResult.method,
        gemini_response: matchResult.raw_response,
        gemini_suggestions: matchResult.suggestions,
        source,
      },
      p_person: matched ? matchResult.person_id : null,
      p_assignment: matched ? matchResult.assignment_id : null,
      p_actor: auth.caller?.appUser?.display_name || 'staff',
      p_save_mapping: false,
    });
    if (error || !data) throw new Error(error?.message || 'Payment transaction failed');
    return new Response(JSON.stringify({
      ...data,
      parsed_payment: { amount: parsed.amount, date: data.date || date, method: parsed.method },
      ...(data.success && !data.duplicate && {
        match_method: matchResult.method,
        matched_tenant: { id: matchResult.person_id, name: matchResult.person_name },
      }),
      ...(data.requires_review && {
        suggestions: matchResult.suggestions,
        reasoning: matched ? 'Check for an existing receipt before recording.' : matchResult.reasoning,
      }),
    }), { headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } });
  } catch (error) {
    console.error('Payment processing error:', error);
    return new Response(
      JSON.stringify({
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error'
      }),
      { status: 500, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } }
    );
  }
});
