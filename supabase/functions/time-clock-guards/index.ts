/**
 * Time-Clock Guards Edge Function
 *
 * 1. Off-property clock-in email — time_entries.location_flag = 'off_property' is set
 *    by the BEFORE INSERT trigger trg_time_entries_clock_in_location (parcel geofence,
 *    see public.time_clock_geofence()). The AFTER INSERT trigger calls this function
 *    with { time_entry_id } right after commit, and the cron sweep retries anything
 *    missed (only clock-ins from the last 24h).
 * 2. Overdue check-out email — open entries (clock_out IS NULL) more than 8 hours
 *    after clock_in. No auto clock-out.
 *
 * One email per entry per kind: off_property_email_sent_at /
 * overdue_checkout_email_sent_at are claimed (set while NULL) before sending.
 * Manual (is_manual) and hidden entries are skipped.
 *
 * Trigger: pg_cron 'time-clock-guards' every 15 minutes via public.cron_post
 *          (X-Cron-Secret), migration 20261218_clockin_location_guards.sql.
 * Body (all optional):
 *   time_entry_id: uuid → check just this entry
 *   dry_run: true       → return what would be sent (subject + text); send and write nothing
 *   test_to: "a@b.com"  → send only to this address (no cc), entry stays unclaimed
 *
 * Deploy: npx supabase functions deploy time-clock-guards --no-verify-jwt
 */

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";
import { requireCronOrRoles } from "../_shared/require-auth.ts";
import {
  type GuardEntry, type GuardKind, type GuardStore, OFF_PROPERTY_MAX_AGE_HOURS, OVERDUE_HOURS,
  runGuards, SENT_COLUMN,
} from "../_shared/time-clock-guards.ts";

const SELECT = `id, clock_in, clock_out, is_manual, is_hidden, location_flag, clock_in_distance_m,
  off_property_email_sent_at, overdue_checkout_email_sent_at,
  space:space_id(name),
  associate:associate_id(app_user:app_user_id(email, first_name, display_name))`;

function toEntry(r: any): GuardEntry {
  const u = r.associate?.app_user;
  return {
    ...r,
    space_name: r.space?.name ?? null,
    email: u?.email ?? null,
    first_name: u?.first_name || (u?.display_name ? String(u.display_name).split(" ")[0] : null),
  };
}

serve(async (req) => {
  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const sb = createClient(supabaseUrl, supabaseKey);
  const auth = await requireCronOrRoles(req, sb, ["admin", "oracle"]);
  if (auth.response) return auth.response;

  let body: { time_entry_id?: string; dry_run?: boolean; test_to?: string } = {};
  try { body = await req.json(); } catch { /* empty body */ }

  const store: GuardStore = {
    async listCandidates(kind: GuardKind, nowIso: string, entryId?: string) {
      const now = new Date(nowIso).getTime();
      let q = sb.from("time_entries").select(SELECT).eq("is_manual", false).is(SENT_COLUMN[kind], null);
      if (entryId) q = q.eq("id", entryId);
      if (kind === "overdue_checkout") {
        q = q.is("clock_out", null).lt("clock_in", new Date(now - OVERDUE_HOURS * 3600_000).toISOString());
      } else {
        q = q.eq("location_flag", "off_property")
          .gte("clock_in", new Date(now - OFF_PROPERTY_MAX_AGE_HOURS * 3600_000).toISOString());
      }
      const { data, error } = await q.limit(200);
      if (error) throw error;
      return (data || []).map(toEntry);
    },
    async claim(kind, entryId, nowIso) {
      const col = SENT_COLUMN[kind];
      const { data, error } = await sb.from("time_entries")
        .update({ [col]: nowIso }).eq("id", entryId).is(col, null).select("id");
      if (error) throw error;
      return (data || []).length === 1;
    },
    async release(kind, entryId) {
      await sb.from("time_entries").update({ [SENT_COLUMN[kind]]: null }).eq("id", entryId);
    },
  };

  const send = async (m: { to: string[]; cc: string[]; subject: string; html: string; text: string }) => {
    const resp = await fetch(`${supabaseUrl}/functions/v1/send-email`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${supabaseKey}` },
      body: JSON.stringify({
        type: "custom",
        to: m.to,
        ...(m.cc.length ? { cc: m.cc } : {}),
        data: { subject: m.subject, html: m.html, text: m.text },
      }),
    });
    const detail = await resp.json().catch(() => ({}));
    return { ok: resp.ok, detail };
  };

  try {
    const results = await runGuards(store, send, {
      entryId: body.time_entry_id,
      dryRun: !!body.dry_run,
      testTo: body.test_to,
    });
    console.log(`time-clock-guards: ${results.filter(r => r.status === "sent").length} sent, ` +
      `${results.filter(r => r.status === "email_failed").length} failed, ${results.length} considered`);
    return new Response(JSON.stringify({ success: true, results }), { headers: { "Content-Type": "application/json" } });
  } catch (err) {
    console.error("time-clock-guards error:", err);
    return new Response(JSON.stringify({ success: false, error: (err as Error).message }), {
      status: 500, headers: { "Content-Type": "application/json" },
    });
  }
});
