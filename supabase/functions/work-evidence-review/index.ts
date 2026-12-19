/**
 * Work Evidence Review (AI)
 *
 * For associates flagged with associate_profiles.work_evidence_analysis_required:
 * checks that a closed time entry's day has (a) at least one clear photo that
 * shows the work and (b) a readable, specific work-done description.
 *
 * Completeness gate (addendum 2026-12-18): entries of UNFLAGGED associates are
 * also queued by the DB when public.work_evidence_completeness_applies() says so
 * (currently: all associates — the one-place scope switch is that SQL function).
 * Those get the deterministic checks only (no model): description present and
 * not gibberish/too short, and at least one photo that opens unless the session
 * was marked "Photos Not Relevant". Passing them is the verification → clear. Records the
 * verdict in work_evidence_reviews, sets time_entries.work_evidence_status (the
 * DB trigger turns that into the pay hold / release on payment_status), and —
 * in the same run — emails the associate when the verdict is unclear/missing.
 *
 * Same pattern as event-photo-review: Gemini vision through _shared/gemini-json.ts
 * (edge functions use Gemini, never the Anthropic API).
 *
 * POST { time_entry_id, trigger?, dry_run? }
 *   Auth: the entry's associate, staff/admin, or service role.
 *   dry_run (staff/service only): analyse and return verdict + the email that
 *   would be sent; writes nothing and sends nothing.
 * POST {}  (service role / cron): analyse every entry still 'pending' for 2+ min.
 *
 * Verdict logic, email de-dupe and the email template: _shared/work-evidence.ts
 * Migration: supabase/migrations/20261218_work_evidence_analysis.sql
 *
 * Deploy: supabase functions deploy work-evidence-review
 */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";
import { getCorsHeaders } from "../_shared/api-helpers.ts";
import { resolveFunctionCaller } from "../_shared/require-auth.ts";
import { checkRateLimit } from "../_shared/function-wrapper.ts";
import { fetchImageBase64, geminiJson, type GeminiImage } from "../_shared/gemini-json.ts";
import {
  type AiResult,
  buildAnalysisPrompt,
  buildFixRequestEmail,
  decideVerdict,
  entryLink,
  formatWorkDateLabel,
  missingParts,
  preCheck,
  shouldEmail,
} from "../_shared/work-evidence.ts";

const MODEL = "gemini-2.5-flash";
const MAX_IMAGES = 6;
const BATCH_LIMIT = 15;
const PHOTO_ORDER: Record<string, number> = { after: 0, progress: 1, before: 2 };

Deno.serve(async (req) => {
  const cors = getCorsHeaders(req);
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const sb = createClient(supabaseUrl, serviceKey);

  const who = await resolveFunctionCaller(req, sb);
  if (who.response || !who.caller) return who.response!;
  const caller = who.caller;
  const isStaff = caller.isServiceRole || ["admin", "oracle", "staff"].includes(caller.appUser?.role || "");

  try {
    const body = await req.json().catch(() => ({}));
    const entryId = typeof body.time_entry_id === "string" ? body.time_entry_id : "";
    const dryRun = body.dry_run === true;
    const trigger = String(body.trigger || (entryId ? "manual" : "cron")).slice(0, 40);

    // ---- Batch scan (cron backup) ----
    if (!entryId) {
      if (!caller.isServiceRole) return json({ error: "time_entry_id required" }, 400);
      const cutoff = new Date(Date.now() - 2 * 60 * 1000).toISOString();
      const { data: pending, error } = await sb
        .from("time_entries")
        .select("id")
        .eq("work_evidence_status", "pending")
        .lte("work_evidence_requested_at", cutoff)
        .order("work_evidence_requested_at", { ascending: true })
        .limit(BATCH_LIMIT);
      if (error) throw error;
      const results = [];
      for (const row of pending || []) {
        try {
          results.push(await reviewEntry(row.id, "cron", false));
        } catch (e) {
          results.push({ time_entry_id: row.id, error: (e as Error).message });
        }
      }
      return json({ success: true, scanned: results.length, results });
    }

    // ---- Single entry ----
    if (!/^[0-9a-f-]{36}$/i.test(entryId)) return json({ error: "time_entry_id required" }, 400);
    if (dryRun && !isStaff) return json({ error: "dry_run is staff-only" }, 403);
    if (!isStaff) {
      const { data: own } = await sb
        .from("time_entries")
        .select("id, associate:associate_id(app_user_id)")
        .eq("id", entryId)
        .maybeSingle();
      if (!own || (own as any).associate?.app_user_id !== caller.appUser?.id) {
        return json({ error: "Not your time entry" }, 403);
      }
      if (!(await checkRateLimit(sb, "work-evidence-review", entryId, 20, 3600))) {
        return json({ error: "Too many reviews for this entry, try again in a bit" }, 429);
      }
    }
    return json({ success: true, ...(await reviewEntry(entryId, trigger, dryRun)) });
  } catch (e) {
    console.error("work-evidence-review error", e);
    return json({ error: (e as Error).message }, 500);
  }

  // -------------------------------------------------------------------------

  async function reviewEntry(id: string, trigger: string, dryRun: boolean): Promise<Record<string, unknown>> {
    const { data: entry, error } = await sb
      .from("time_entries")
      .select(`id, associate_id, clock_in, clock_out, description, payment_status, photos_not_relevant,
               work_evidence_status, work_evidence_requested_at,
               space:space_id(name), task:task_id(title),
               associate:associate_id(id, work_evidence_analysis_required,
                 app_user:app_user_id(email, first_name, display_name))`)
      .eq("id", id)
      .single();
    if (error || !entry) throw new Error(`time entry ${id} not found`);
    const assoc = (entry as any).associate;

    const flagged = !!assoc?.work_evidence_analysis_required;
    // Unflagged entries are reviewed only when the DB completeness gate queued
    // them (work_evidence_status set by trg_work_evidence_time_entry_guard).
    if (!flagged && !entry.work_evidence_status) return { time_entry_id: id, skipped: "not_gated" };
    if (!entry.clock_out) return { time_entry_id: id, skipped: "still_clocked_in" };
    if (entry.payment_status === "paid") return { time_entry_id: id, skipped: "already_paid" };

    const requestedAt = entry.work_evidence_requested_at as string | null;
    const workDate = new Date(entry.clock_in).toLocaleDateString("en-CA", { timeZone: "America/Chicago" });

    // That day's photos: tied to this entry, or uploaded later for the date
    // with no entry (the backdated-photo path). Event-cleaning photos excluded.
    const { data: photoRows, error: pErr } = await sb
      .from("work_photos")
      .select("id, photo_type, caption, time_entry_id, created_at, media:media_id(url, mime_type)")
      .eq("associate_id", entry.associate_id)
      .is("event_request_id", null)
      .or(`time_entry_id.eq.${id},and(time_entry_id.is.null,work_date.eq.${workDate})`)
      .order("created_at", { ascending: false });
    if (pErr) throw pErr;
    const photos = (photoRows || [])
      .map((p: any) => ({ ...p, url: p.media?.url as string | undefined }))
      .filter((p: any) => p.url);

    const photosNotRelevant = !!(entry as any).photos_not_relevant;
    const pre = preCheck(entry.description, photos.length, { photosNotRelevant });

    // Pick up to MAX_IMAGES, after-photos first.
    const picked = [...photos]
      .sort((a: any, b: any) => (PHOTO_ORDER[a.photo_type] ?? 3) - (PHOTO_ORDER[b.photo_type] ?? 3))
      .slice(0, MAX_IMAGES);
    const sent: { label: string; img: GeminiImage }[] = [];
    const label = (p: any) => `${p.photo_type || "photo"}${p.caption ? ` — caption: ${String(p.caption).slice(0, 120)}` : ""}`;
    if (flagged) {
      const loaded = await Promise.all(picked.map((p: any) => fetchImageBase64(p.url)));
      picked.forEach((p: any, i: number) => { if (loaded[i]) sent.push({ label: label(p), img: loaded[i]! }); });
    } else {
      // Deterministic verification only needs one photo that opens.
      for (const p of picked) {
        const img = await fetchImageBase64(p.url);
        if (img) { sent.push({ label: label(p), img }); break; }
      }
    }

    let ai: AiResult | null = null;
    let aiError: string | null = null;
    const needAi = flagged && (sent.length > 0 || (!pre.descriptionMissing && !pre.descriptionProblem));
    if (needAi) {
      try {
        ai = await geminiJson<AiResult>({
          model: MODEL,
          prompt: buildAnalysisPrompt({
            description: entry.description,
            workDate,
            spaceName: (entry as any).space?.name,
            taskTitle: (entry as any).task?.title,
            photoLabels: sent.map((s) => s.label),
            photosNotRelevant,
          }),
          images: sent.map((s) => s.img),
          maxOutputTokens: 2000,
        });
      } catch (e) {
        aiError = (e as Error).message;
        console.error(`work-evidence-review: Gemini failed for ${id}:`, aiError);
      }
    }

    const verdict = decideVerdict(flagged, pre, ai, sent.length, photos.length);
    if (!verdict) {
      // Nothing deterministic failed and the model is unavailable: leave it
      // pending (pay stays held); the */5 cron scan retries.
      return { time_entry_id: id, status: "pending", error: aiError || "no verdict" };
    }

    const { data: prior } = await sb
      .from("work_evidence_reviews")
      .select("status, analysed_at, email_sent_at, superseded")
      .eq("time_entry_id", id)
      .order("analysed_at", { ascending: true });
    const wantEmail = shouldEmail(verdict.status, (prior || []) as any);
    const to = assoc.app_user?.email as string | undefined;
    const email = wantEmail
      ? buildFixRequestEmail({
        first_name: assoc.app_user?.first_name || assoc.app_user?.display_name || "there",
        work_date_label: formatWorkDateLabel(workDate),
        status: verdict.status,
        reasons: verdict.reasons,
        link: entryLink(id),
      })
      : null;

    const summary = {
      time_entry_id: id,
      associate_id: entry.associate_id,
      work_date: workDate,
      status: verdict.status,
      reasons: verdict.reasons,
      photo_count: photos.length,
      photos_analysed: sent.length,
      pay_hold: verdict.status !== "clear",
      analysis: flagged ? "full" : "completeness",
      missing: missingParts(pre),
      email_planned: email ? { to: to || null, subject: email.subject, text: email.text } : null,
    };
    if (dryRun) return { ...summary, dry_run: true, ai_result: ai };

    // Apply the verdict only if nothing changed since this run started (a newer
    // edit/photo re-queued it — that run will decide).
    let applyQuery = sb
      .from("time_entries")
      .update({ work_evidence_status: verdict.status, work_evidence_reviewed_at: new Date().toISOString() })
      .eq("id", id)
      .neq("payment_status", "paid");
    applyQuery = requestedAt
      ? applyQuery.eq("work_evidence_requested_at", requestedAt)
      : applyQuery.is("work_evidence_requested_at", null);
    const { data: applied, error: uErr } = await applyQuery.select("id, payment_status");
    if (uErr) throw uErr;
    const superseded = !applied || applied.length === 0;

    const { data: review, error: rErr } = await sb
      .from("work_evidence_reviews")
      .insert({
        time_entry_id: id,
        associate_id: entry.associate_id,
        work_date: workDate,
        status: verdict.status,
        reasons: verdict.reasons,
        photo_count: photos.length,
        photos_analysed: sent.length,
        description_snapshot: entry.description,
        trigger,
        model: ai ? MODEL : null,
        ai_result: ai,
        superseded,
      })
      .select("id")
      .single();
    if (rErr) throw rErr;

    let emailStatus: string | null = null;
    if (email && !superseded) {
      if (!to) {
        emailStatus = "no_email_on_file";
      } else {
        const res = await fetch(`${supabaseUrl}/functions/v1/send-email`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${serviceKey}` },
          body: JSON.stringify({
            type: "work_evidence_fix_request",
            to,
            data: {
              first_name: assoc.app_user?.first_name || assoc.app_user?.display_name || "there",
              work_date_label: formatWorkDateLabel(workDate),
              status: verdict.status,
              reasons: verdict.reasons,
              link: entryLink(id),
              time_entry_id: id,
            },
          }),
        });
        const out = await res.json().catch(() => ({}));
        emailStatus = res.ok ? (out.status === "pending_approval" ? "pending_approval" : "sent") : "failed";
        if (!res.ok) console.error(`work-evidence-review: send-email failed for ${id}`, res.status, out);
      }
      await sb
        .from("work_evidence_reviews")
        .update({
          email_status: emailStatus,
          email_to: to || null,
          // Only a delivered/queued email counts toward de-dupe; a failure retries next run.
          email_sent_at: emailStatus === "sent" || emailStatus === "pending_approval" ? new Date().toISOString() : null,
        })
        .eq("id", review.id);
    }

    return {
      ...summary,
      review_id: review.id,
      superseded,
      payment_status: applied?.[0]?.payment_status ?? null,
      email_status: emailStatus,
    };
  }
});
