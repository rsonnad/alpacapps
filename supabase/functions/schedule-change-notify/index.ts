/**
 * Schedule Change Notify Edge Function
 *
 * Emails the old and new times whenever an associate's schedule changes.
 * Source of truth: the schedule_edits audit log (written by the
 * fn_audit_schedule_edit trigger on associate_schedules for every insert,
 * update and delete, whoever makes it).
 *
 * Runs from pg_cron every 5 minutes. One week-editor save writes several rows
 * over a second or two (deletes, then upserts), so an associate's edits are
 * only picked up once their newest un-notified edit is SETTLE_MINUTES old.
 * All of one associate's settled edits become one email, collapsed to the net
 * change per day (old shift -> new shift). Days whose net change is nothing
 * (no-op re-saves, add-then-remove) are skipped.
 *
 * Rows are claimed by stamping schedule_edits.notified_at; if the email fails
 * the stamp is cleared so the next run retries.
 *
 * Preview mode (no claim, no stamp): POST
 *   { "preview_to": "rahulioson@gmail.com", "associate_email": "...",
 *     "since": "2026-12-02T14:00:00Z", "until": "2026-12-02T15:00:00Z" }
 * renders the edits in that window and sends only to preview_to with a
 * [PREVIEW] subject.
 *
 * Deploy: supabase functions deploy schedule-change-notify --no-verify-jwt
 */

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient, SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";
import { requireCronOrRoles } from "../_shared/require-auth.ts";

const RECIPIENTS = [
  "alpacaplayhouse@gmail.com",
  "sheppardsustainable@gmail.com", // Jon Sheppard
];

const SETTLE_MINUTES = 2;
// Preview may only go to the team's own review inboxes.
const PREVIEW_ALLOWED = new Set(["rahulioson@gmail.com", "alpacaplayhouse@gmail.com"]);

interface Edit {
  id: string;
  schedule_id: string | null;
  associate_id: string;
  schedule_date: string | null;
  action: string | null;
  field_changed: string;
  old_value: string | null;
  new_value: string | null;
  edited_by: string | null;
  edited_at: string;
}

interface Shift { start_time: string; end_time: string; scheduled_minutes: number }

interface DayChange { schedule_date: string; old: Shift | null; new: Shift | null }

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

// "2026-12-09 09:30:00-15:30:00 (360 min)" -> Shift
function parseShift(v: string | null): Shift | null {
  if (!v) return null;
  const m = v.match(/^\S+\s+(\d{2}:\d{2}(?::\d{2})?)-(\d{2}:\d{2}(?::\d{2})?)\s+\((\d+)\s*min\)/);
  if (!m) return null;
  return { start_time: m[1], end_time: m[2], scheduled_minutes: Number(m[3]) };
}

const norm = (t: string | null | undefined) => (t || "").slice(0, 5);
const sameShift = (a: Shift | null, b: Shift | null) =>
  (!a && !b) || (!!a && !!b && norm(a.start_time) === norm(b.start_time) && norm(a.end_time) === norm(b.end_time));

/** Net change per date for one associate's batch of edits (sorted oldest first). */
function collapse(edits: Edit[], current: Map<string, Shift>): DayChange[] {
  const byDate = new Map<string, Edit[]>();
  for (const e of edits) {
    // schedule_date may be NULL on legacy rows; the insert/delete text holds it too.
    const d = e.schedule_date || (e.old_value || e.new_value || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
    if (!byDate.has(d)) byDate.set(d, []);
    byDate.get(d)!.push(e);
  }

  const out: DayChange[] = [];
  for (const [date, list] of byDate) {
    const now = current.get(date) || null;
    const first = list[0];
    let old: Shift | null;
    if (first.action === "insert") {
      old = null; // the day had no shift before this batch
    } else if (first.action === "delete") {
      old = parseShift(first.old_value);
    } else {
      // update: start from the shift as it was after its first logged insert/delete
      // in this batch, or the current row, then roll each field back to its
      // earliest old_value.
      const base = list.find((e) => e.action === "delete")
        ? parseShift(list.find((e) => e.action === "delete")!.old_value)
        : now;
      old = base ? { ...base } : null;
      if (old) {
        const seen = new Set<string>();
        for (const e of list) {
          if (e.action !== "update" || seen.has(e.field_changed)) continue;
          seen.add(e.field_changed);
          if (e.field_changed === "start_time" && e.old_value) old.start_time = e.old_value;
          if (e.field_changed === "end_time" && e.old_value) old.end_time = e.old_value;
          if (e.field_changed === "scheduled_minutes" && e.old_value) old.scheduled_minutes = Number(e.old_value);
        }
      }
    }
    if (!sameShift(old, now)) out.push({ schedule_date: date, old, new: now });
  }
  return out.sort((a, b) => a.schedule_date.localeCompare(b.schedule_date));
}

async function associateInfo(sb: SupabaseClient, associateId: string) {
  const { data } = await sb
    .from("associate_profiles")
    .select("id, app_user:app_user_id(display_name, first_name, last_name, email)")
    .eq("id", associateId)
    .maybeSingle();
  const u = (data as any)?.app_user;
  const name = u?.display_name || `${u?.first_name || ""} ${u?.last_name || ""}`.trim() || "An associate";
  return { name, email: u?.email as string | undefined };
}

async function editorName(sb: SupabaseClient, authUid: string | null): Promise<string | null> {
  if (!authUid) return null;
  const { data } = await sb
    .from("app_users")
    .select("display_name, first_name, last_name")
    .eq("auth_user_id", authUid)
    .maybeSingle();
  if (!data) return null;
  return data.display_name || `${data.first_name || ""} ${data.last_name || ""}`.trim() || null;
}

async function currentShifts(sb: SupabaseClient, associateId: string, dates: string[]) {
  const map = new Map<string, Shift>();
  if (!dates.length) return map;
  const { data, error } = await sb
    .from("associate_schedules")
    .select("schedule_date, start_time, end_time, scheduled_minutes")
    .eq("associate_id", associateId)
    .in("schedule_date", dates);
  if (error) throw error;
  for (const r of data || []) map.set(r.schedule_date, r as Shift);
  return map;
}

const chicagoLabel = (iso: string) =>
  new Date(iso).toLocaleString("en-US", {
    timeZone: "America/Chicago", weekday: "short", month: "short", day: "numeric",
    hour: "numeric", minute: "2-digit",
  });

async function buildEmail(sb: SupabaseClient, associateId: string, edits: Edit[]) {
  const dates = [...new Set(edits.map((e) => e.schedule_date || (e.old_value || e.new_value || "").slice(0, 10)))]
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
  const changes = collapse(edits, await currentShifts(sb, associateId, dates));
  if (!changes.length) return null;
  const who = await associateInfo(sb, associateId);
  const last = edits[edits.length - 1];
  return {
    associate_name: who.name,
    edited_by_name: (await editorName(sb, last.edited_by)) || null,
    edited_at_label: chicagoLabel(last.edited_at),
    changes,
  };
}

async function sendEmail(supabaseUrl: string, key: string, to: string[], data: Record<string, unknown>) {
  const resp = await fetch(`${supabaseUrl}/functions/v1/send-email`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify({ type: "schedule_change", to, data }),
  });
  const body = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(`send-email ${resp.status}: ${JSON.stringify(body)}`);
  return body;
}

serve(async (req) => {
  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const sb = createClient(supabaseUrl, supabaseKey);
  const auth = await requireCronOrRoles(req, sb, ["admin", "oracle"]);
  if (auth.response) return auth.response;

  const body = await req.json().catch(() => ({})) as Record<string, string | undefined>;

  try {
    // ---------- Preview mode ----------
    if (body.preview_to) {
      const to = body.preview_to.trim().toLowerCase();
      if (!PREVIEW_ALLOWED.has(to)) return json({ error: "preview_to must be a team review inbox" }, 400);
      if (!body.since || !body.until) return json({ error: "preview needs since and until" }, 400);
      let q = sb.from("schedule_edits").select("*")
        .gte("edited_at", body.since).lte("edited_at", body.until)
        .order("edited_at", { ascending: true });
      if (body.associate_email) {
        const { data: u } = await sb.from("app_users").select("id").ilike("email", body.associate_email).maybeSingle();
        const { data: ap } = u
          ? await sb.from("associate_profiles").select("id").eq("app_user_id", u.id).maybeSingle()
          : { data: null };
        if (!ap) return json({ error: "associate not found" }, 404);
        q = q.eq("associate_id", ap.id);
      }
      const { data: edits, error } = await q;
      if (error) throw error;
      const groups = new Map<string, Edit[]>();
      for (const e of (edits || []) as Edit[]) {
        if (!groups.has(e.associate_id)) groups.set(e.associate_id, []);
        groups.get(e.associate_id)!.push(e);
      }
      const results = [];
      for (const [aid, list] of groups) {
        // Preview compares against the shift as it is now, so a later edit can
        // make the "new" column differ from what that batch saved.
        const data = await buildEmail(sb, aid, list);
        if (!data) { results.push({ associate_id: aid, status: "no_net_change" }); continue; }
        await sendEmail(supabaseUrl, supabaseKey, [to], {
          ...data, preview: true, preview_recipients: RECIPIENTS,
        });
        results.push({ associate: data.associate_name, status: "preview_sent", days: data.changes.length, changes: data.changes });
      }
      return json({ success: true, mode: "preview", results });
    }

    // ---------- Normal (cron) mode ----------
    const runStart = new Date().toISOString();
    const { data: pending, error: pendErr } = await sb
      .from("schedule_edits")
      .select("associate_id, edited_at")
      .is("notified_at", null)
      .lte("edited_at", runStart);
    if (pendErr) throw pendErr;

    const newest = new Map<string, string>();
    for (const r of pending || []) {
      if (!newest.has(r.associate_id) || r.edited_at > newest.get(r.associate_id)!) newest.set(r.associate_id, r.edited_at);
    }
    const settleCutoff = Date.now() - SETTLE_MINUTES * 60_000;
    const ready = [...newest].filter(([, t]) => new Date(t).getTime() <= settleCutoff).map(([a]) => a);

    const results = [];
    for (const aid of ready) {
      // Claim this associate's rows (single UPDATE ... WHERE notified_at IS NULL RETURNING).
      const { data: claimed, error: claimErr } = await sb
        .from("schedule_edits")
        .update({ notified_at: new Date().toISOString() })
        .eq("associate_id", aid)
        .is("notified_at", null)
        .lte("edited_at", runStart)
        .select("*");
      if (claimErr) throw claimErr;
      const list = ((claimed || []) as Edit[]).sort((a, b) => a.edited_at.localeCompare(b.edited_at));
      if (!list.length) continue;

      try {
        const data = await buildEmail(sb, aid, list);
        if (!data) { results.push({ associate_id: aid, status: "no_net_change", edits: list.length }); continue; }
        await sendEmail(supabaseUrl, supabaseKey, RECIPIENTS, data);
        results.push({ associate: data.associate_name, status: "sent", days: data.changes.length });
      } catch (err) {
        console.error(`schedule-change-notify failed for ${aid}:`, err);
        await sb.from("schedule_edits").update({ notified_at: null }).in("id", list.map((e) => e.id));
        results.push({ associate_id: aid, status: "error", error: (err as Error).message });
      }
    }

    return json({ success: true, pending_associates: newest.size, processed: ready.length, results });
  } catch (err) {
    console.error("schedule-change-notify error:", err);
    return json({ success: false, error: (err as Error).message }, 500);
  }
});
