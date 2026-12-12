/**
 * Resolve Payment Edge Function
 *
 * Allows admins to manually resolve pending payments that couldn't be
 * automatically matched. Saves the mapping for future payments.
 *
 * Deploy with: supabase functions deploy resolve-payment
 * Endpoint: https://aphrrfprbixmhissnjfn.supabase.co/functions/v1/resolve-payment
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.3';

import { getCorsHeaders } from "../_shared/api-helpers.ts";
import { requireFunctionRoles } from "../_shared/require-auth.ts";
interface ResolveRequest {
  pending_id: string;
  person_id?: string;
  assignment_id?: string;
  action: 'match' | 'ignore';
  save_mapping?: boolean;
  resolved_by?: string;
}

/**
 * Normalize a name for consistent matching
 */
function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[^a-z0-9\s]/g, '');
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
    const body: ResolveRequest = await req.json();
    const {
      pending_id,
      person_id,
      assignment_id,
      action,
      save_mapping = true,
      resolved_by: _resolvedBy = 'admin'
    } = body;
    const resolved_by = auth.caller?.appUser?.display_name || 'staff';

    console.log('Resolve payment request:', { pending_id, action, save_mapping });

    if (!pending_id) {
      return new Response(
        JSON.stringify({ success: false, error: 'pending_id is required' }),
        { status: 400, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } }
      );
    }

    if (!action || !['match', 'ignore'].includes(action)) {
      return new Response(
        JSON.stringify({ success: false, error: 'action must be "match" or "ignore"' }),
        { status: 400, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } }
      );
    }

    // Get the pending payment
    const { data: pending, error: pendingError } = await supabase
      .from('pending_payments')
      .select('*')
      .eq('id', pending_id)
      .single();

    if (pendingError || !pending) {
      return new Response(
        JSON.stringify({ success: false, error: 'Pending payment not found' }),
        { status: 404, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } }
      );
    }

    if (pending.resolved_at) {
      return new Response(
        JSON.stringify({
          success: false,
          error: 'Pending payment already resolved',
          resolution: pending.resolution
        }),
        { status: 400, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } }
      );
    }

    if (action === 'match' && (!person_id || !assignment_id)) {
      return new Response(JSON.stringify({ success: false, error: 'person_id and assignment_id are required for match action' }), { status: 400, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } });
    }

    // The RPC re-reads the pending row under lock. A failed write rolls
    // back the resolution, payment, ledger entry, mapping and audit update.
    const { data, error } = await supabase.rpc('apply_rental_payment', {
      p_action: action,
      p_input: { pending_id, normalized_name: normalizeName(pending.sender_name || '') },
      p_person: person_id || null,
      p_assignment: assignment_id || null,
      p_actor: resolved_by,
      p_save_mapping: save_mapping,
    });
    if (error || !data) {
      return new Response(JSON.stringify({ success: false, error: error?.message || 'Payment transaction failed' }),
        { status: error?.code === '22023' ? 400 : 500, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify(data), {
      status: data.code || 200, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' },
    });
  } catch (error) {
    console.error('Resolve payment error:', error);
    return new Response(
      JSON.stringify({
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error'
      }),
      { status: 500, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } }
    );
  }
});
