/**
 * Tenant rent reminders, run as a mode of payment-overdue-check (the project is at the
 * edge-function limit): POST {"mode":"tenant_rent_reminders"}.
 *
 * Who: the live view public.current_renters (lodging, cars, other-property leases).
 * When: a friendly note on the due date (the cron runs at 00:00 UTC, 6 PM Central standard time), then reminders 1, 3, 5
 * and 7 days after it. The highest stage reached and not yet sent goes out, once per stage.
 * Paid / not paid: the same checkPeriod() the owner rent digest uses (ledger + bank feed).
 *
 * Direct renters (kind lodging / vehicle) are switched on by default, including new ones; a row in
 * public.rent_reminder_settings with send_to_tenant = false switches one off. Other-property leases
 * need a row with send_to_tenant = true. A renter not switched on gets a [PREVIEW] copy sent to the
 * owner instead, naming the tenant it would have gone to. Renters are skipped
 * entirely when their settings row has a skip_reason, and other-property leases (kind 'lease')
 * are skipped unless their row sets include_lease (Rahul manages those tenants himself).
 *
 * Every send or preview is logged in payment_reminders (source_type 'rent_tenant', status 'sent'
 * or 'preview'); previews and real sends are deduplicated separately.
 * The cron passes preview_only: true, which forces previews even for renters switched on;
 * real tenant sends start only when the cron body drops preview_only.
 * Sample for the owner: POST {"mode":"tenant_rent_reminders","sample":true,"today":"2027-01-01"}
 * Test without sending: POST {"mode":"tenant_rent_reminders","dry_run":true,"today":"2026-12-02"}
 */

import { SENDER_MAP } from "./template-engine.ts";
import { dedupeAgainstLedger, fetchBankFeed } from "./rent-watch-bank-feed.ts";
import { checkPeriod, type LedgerRow, type PeriodResult, type RentWatch } from "./rent-watch.ts";

const PREVIEW_TO = Deno.env.get("RENT_REMINDER_PREVIEW_TO") || "rahulioson@gmail.com";
const SOURCE_TYPE = "rent_tenant";
const PAID_PROCESSORS = new Set(["paypal", "square", "stripe", "coinbase"]);

/** Stage for a result: 0 = due today, 1..4 = 1, 3, 5, 7+ days late. null = nothing to send. */
export function reminderStage(r: PeriodResult): number | null {
  if (r.state === "due_today") return 0;
  if (r.state !== "late" && r.state !== "partial") return null;
  if (r.daysLate >= 7) return 4;
  if (r.daysLate >= 5) return 3;
  if (r.daysLate >= 3) return 2;
  if (r.daysLate >= 1) return 1;
  return null;
}

function chicagoToday(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
}
function prevMonth(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
}
function money(n: number): string {
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}
function monthName(month: string): string {
  return new Date(month + "-01T12:00:00Z").toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
}
function esc(s: string): string {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

interface Renter {
  kind: string; source_id: string; person_id: string | null; name: string; rental: string;
  monthly_rent: number; due_day: number; start_date: string; end_date: string | null; payer_names: string[];
}
interface Setting { source_id: string; send_to_tenant: boolean; skip_reason: string | null; include_lease: boolean }
interface PayMethod { name: string; method_type: string; account_identifier: string | null; instructions: string | null }

export function buildTenantEmail(firstName: string, rental: string, r: PeriodResult, stage: number, methods: PayMethod[]) {
  const month = monthName(r.month);
  const owed = money(r.owed);
  const subjects = [
    `Rent for ${month} is due today`,
    `Reminder: ${month} rent not received yet`,
    `Second reminder: ${month} rent is past due`,
    `${month} rent is still past due`,
    `Urgent: ${month} rent is ${r.daysLate} days past due`,
  ];
  const intros = [
    `Just a friendly note that your ${month} rent for ${rental} (${owed}) is due today. If you have already sent it, thank you, and please ignore this.`,
    `We haven't received your ${month} rent for ${rental} yet. The amount still open is ${owed}. If you've already paid, thank you, and please reply so we can match it up.`,
    `Your ${month} rent for ${rental} is ${r.daysLate} days past due. The amount still open is ${owed}. Please send it as soon as you can, or reply to let us know when to expect it.`,
    `Your ${month} rent for ${rental} is still not received, ${r.daysLate} days after the due date. The amount still open is ${owed}. Please pay today or reply to talk it through.`,
    `Your ${month} rent for ${rental} is ${r.daysLate} days past due, and ${owed} is still open. Please pay today, or reply right away so we can work out a plan.`,
  ];
  const partial = r.received > 0 ? ` We have received ${money(r.received)} of ${money(r.expected)} so far.` : "";
  const memo = `${firstName} rent ${month}`;
  const free = methods.filter((m) => !PAID_PROCESSORS.has(m.method_type));
  const methodLines = free.map((m) => `${m.name}${m.account_identifier ? `: ${m.account_identifier}` : ""}`);
  const subject = subjects[stage];
  const text = [
    `Hi ${firstName},`, "", intros[stage] + partial, "",
    "Ways to pay (please put \"" + memo + "\" in the note):", ...methodLines.map((l) => `- ${l}`), "",
    "Thank you,", "Alpaca Playhouse",
  ].join("\n");
  const html = `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:560px;color:#2a1f23;">
<p>Hi ${esc(firstName)},</p>
<p style="line-height:1.5;">${esc(intros[stage] + partial)}</p>
<p style="margin-bottom:4px;">Ways to pay (please put <strong>${esc(memo)}</strong> in the note):</p>
<ul style="margin-top:4px;line-height:1.6;">${methodLines.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>
<p>Thank you,<br>Alpaca Playhouse</p></div>`;
  return { subject, text, html };
}

export async function runTenantRentReminders(supabase: any, body: any): Promise<Response> {
  try {
    const today: string = /^\d{4}-\d{2}-\d{2}$/.test(body.today || "") ? body.today : chicagoToday();
    const dryRun = body.dry_run === true;
    // preview_only forces every email to the owner, whatever rent_reminder_settings says.
    // sample: a one-off look at what renters would get on a simulated date (needs "today"). Always a
    // preview, never logged, ignores earlier sends, so it cannot block or trigger a real reminder.
    const sample = body.sample === true && /^\d{4}-\d{2}-\d{2}$/.test(body.today || "");
    const previewOnly = body.preview_only === true || sample;
    const month = today.slice(0, 7);
    const prev = prevMonth(month);

    const [{ data: renters, error: rErr }, { data: settings, error: sErr }, { data: methods, error: mErr }] = await Promise.all([
      supabase.from("current_renters").select("*"),
      supabase.from("rent_reminder_settings").select("source_id, send_to_tenant, skip_reason, include_lease"),
      supabase.from("payment_methods").select("name, method_type, account_identifier, instructions").eq("is_active", true).order("display_order"),
    ]);
    if (rErr) throw rErr;
    if (sErr) throw sErr;
    if (mErr) throw mErr;
    const settingBy = new Map<string, Setting>((settings || []).map((s: Setting) => [s.source_id, s]));

    const personIds = [...new Set((renters || []).map((r: Renter) => r.person_id).filter(Boolean))];
    const { data: people, error: pErr } = personIds.length
      ? await supabase.from("people").select("id, first_name, email").in("id", personIds)
      : { data: [], error: null };
    if (pErr) throw pErr;
    const personBy = new Map<string, { first_name: string; email: string | null }>((people || []).map((p: any) => [p.id, p]));

    const since = new Date(Date.parse(`${prev}-01T12:00:00Z`) - 20 * 86400000).toISOString().slice(0, 10);
    const { data: ledger, error: lErr } = await supabase
      .from("ledger")
      .select("person_name, person_id, category, amount, transaction_date, period_start, period_end, status, is_test, direction")
      .eq("direction", "income")
      .gte("transaction_date", since);
    if (lErr) throw lErr;
    const ledgerRows = (ledger || []) as LedgerRow[];
    const feed = await fetchBankFeed(since);
    const rows = [...ledgerRows, ...dedupeAgainstLedger(feed.rows, ledgerRows)];

    const { data: prior, error: prErr } = await supabase
      .from("payment_reminders")
      .select("source_id, due_date, escalation_level, status")
      .eq("source_type", SOURCE_TYPE)
      .gte("due_date", `${prev}-01`);
    if (prErr) throw prErr;
    const sentKey = (id: string, due: string, status: string) => `${id}|${due}|${status}`;
    const maxStage = new Map<string, number>();
    for (const p of prior || []) {
      const k = sentKey(p.source_id, p.due_date, p.status);
      maxStage.set(k, Math.max(maxStage.get(k) ?? -1, p.escalation_level));
    }

    const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY");
    if (!dryRun && !RESEND_API_KEY) return json({ error: "RESEND_API_KEY not configured" }, 500);

    const report: any[] = [];
    for (const r of (renters || []) as Renter[]) {
      const setting = settingBy.get(r.source_id);
      const label = `${r.name} (${r.rental})`;
      if (setting?.skip_reason) { report.push({ renter: label, skipped: setting.skip_reason }); continue; }
      if (r.kind === "lease" && !setting?.include_lease) {
        report.push({ renter: label, skipped: "other-property lease; tenant reminders are off unless include_lease is set" });
        continue;
      }
      const watch: RentWatch = {
        label, match_names: (r.payer_names || []).filter(Boolean), expected_amount: Number(r.monthly_rent),
        due_day: r.due_day || 1, prepay_days: 14, starts_on: r.start_date, ends_on: r.end_date, person_id: r.person_id,
      };
      // Oldest open month first; one email per renter per run.
      const candidates = [checkPeriod(watch, rows, prev, today), checkPeriod(watch, rows, month, today)];
      const person = r.person_id ? personBy.get(r.person_id) : undefined;
      const rawFirst = (person?.first_name || r.name.split(/[ &]/)[0] || "there").trim();
      const firstName = rawFirst.charAt(0).toUpperCase() + rawFirst.slice(1).toLowerCase();
      const email = person?.email || null;
      // Direct renters (lodging, cars) are on by default, so new renters are covered without a settings
      // row; a row with send_to_tenant = false turns one off. Other-property leases need send_to_tenant.
      const switchedOn = setting ? setting.send_to_tenant : r.kind !== "lease";
      const live = !previewOnly && switchedOn && !!email;
      const status = live ? "sent" : "preview";

      for (const res of candidates) {
        const stage = reminderStage(res);
        if (stage === null) continue;
        const dueDate = `${res.month}-${String(watch.due_day).padStart(2, "0")}`;
        if (!sample && (maxStage.get(sentKey(r.source_id, dueDate, status)) ?? -1) >= stage) continue;

        const mail = buildTenantEmail(firstName, r.rental, res, stage, methods || []);
        const to = live ? email! : PREVIEW_TO;
        const why = !email ? "no email on file for this renter" : previewOnly ? "the scheduled run is preview-only" : "reminders are switched off for this renter";
        const subject = live ? mail.subject : `[PREVIEW]${sample ? ` [SAMPLE as of ${today}]` : ""} Rent reminder for ${r.name}: ${mail.subject}`;
        const banner = `PREVIEW for Rahul only. Not sent to the tenant (${why}).\nWould go to: ${r.name} <${email || "no email"}>\nRenter: ${label}, ${monthName(res.month)}, stage ${stage} (${res.state}${res.daysLate ? `, ${res.daysLate} days late` : ""}), open ${money(res.owed)}.\nSwitch for this renter: rent_reminder_settings, source_id ${r.source_id}.`;
        const html = live ? mail.html
          : `<div style="font-family:-apple-system,sans-serif;background:#fff4d6;border:1px solid #e6c46a;border-radius:8px;padding:12px 14px;margin-bottom:16px;white-space:pre-line;font-size:13px;">${esc(banner)}</div>${mail.html}`;
        const text = live ? mail.text : `${banner}\n\n----- Email as the tenant would see it -----\nSubject: ${mail.subject}\n\n${mail.text}`;
        const entry = { renter: label, to, status, stage, month: res.month, owed: res.owed, subject };

        if (dryRun) { report.push({ ...entry, dry_run: true }); break; }

        const resp = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: { Authorization: `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
          body: JSON.stringify({ from: SENDER_MAP.pai.from, reply_to: SENDER_MAP.pai.reply_to, to: [to], subject, html, text }),
        });
        const ok = resp.ok;
        const err = ok ? null : await resp.text();
        if (!sample) await supabase.from("payment_reminders").insert({
          source_type: SOURCE_TYPE, source_id: r.source_id, person_id: r.person_id, period_label: monthName(res.month),
          amount_due: res.owed, due_date: dueDate, days_overdue: Math.max(0, res.daysLate), channel: "email",
          recipient: to, recipient_type: live ? "payer" : "owner_preview", status: ok ? status : "failed",
          error_message: err, escalation_level: stage, metadata: { kind: r.kind, would_go_to: email, subject },
        });
        report.push({ ...entry, ok, error: err || undefined });
        break;
      }
    }
    return json({ ok: true, today, dry_run: dryRun, bank_feed_error: feed.error || undefined, results: report });
  } catch (err) {
    console.error("tenant-rent-reminders error:", err);
    return json({ error: String((err as Error)?.message || err) }, 500);
  }
}
