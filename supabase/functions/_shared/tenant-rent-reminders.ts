/** Owner previews only. Scheduled preview and interactive dry runs share the accounting snapshot. */
import { SENDER_MAP } from "./template-engine.ts";
import { chicagoDate, rentalBalances } from "./rental-balances.ts";
import type { PeriodResult } from "./rent-watch.ts";

const PREVIEW_TO = Deno.env.get("RENT_REMINDER_PREVIEW_TO") ||
  "rahulioson@gmail.com";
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

function prevMonth(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
}
function money(n: number): string {
  return `$${
    n.toLocaleString("en-US", {
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    })
  }`;
}
function monthName(month: string): string {
  return new Date(month + "-01T12:00:00Z").toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}
function esc(s: string): string {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(
    />/g,
    "&gt;",
  ).replace(/"/g, "&quot;");
}
function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

interface PayMethod {
  name: string;
  method_type: string;
  account_identifier: string | null;
  instructions: string | null;
}

export function buildTenantEmail(
  firstName: string,
  rental: string,
  r: PeriodResult,
  stage: number,
  methods: PayMethod[],
) {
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
  const memo = `${rental} rent ${month}`;
  const free = methods.filter((m) => !PAID_PROCESSORS.has(m.method_type));
  const methodLines = free.map((m) =>
    `${m.name}${m.account_identifier ? `: ${m.account_identifier}` : ""}`
  );
  const subject = r.received
    ? `${month} rent balance for ${rental}: ${owed}`
    : subjects[stage];
  const intro = r.received
    ? `Thank you for your payment of ${
      money(r.received)
    } toward ${month} rent of ${
      money(r.expected)
    } for ${rental}. Our records show ${owed} still open. If you have already sent the rest, please reply so we can match it to your account.`
    : intros[stage];
  const message = r.bill ? intro + " " + r.bill.detail + "." : intro;
  const text = [
    `Hi ${firstName},`,
    "",
    message,
    "",
    'Ways to pay (please put "' + memo + '" in the note):',
    ...methodLines.map((l) => `- ${l}`),
    "",
    "Thank you,",
    "Alpaca Playhouse",
  ].join("\n");
  const html =
    `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:560px;color:#2a1f23;">
<p>Hi ${esc(firstName)},</p>
<p style="line-height:1.5;">${esc(message)}</p>
<p style="margin-bottom:4px;">Ways to pay (please put <strong>${
      esc(memo)
    }</strong> in the note):</p>
<ul style="margin-top:4px;line-height:1.6;">${
      methodLines.map((l) => `<li>${esc(l)}</li>`).join("")
    }</ul>
<p>Thank you,<br>Alpaca Playhouse</p></div>`;
  return { subject, text, html };
}

export async function runTenantRentReminders(
  supabase: any,
  body: any,
): Promise<Response> {
  try {
    const today: string = /^\d{4}-\d{2}-\d{2}$/.test(body.today || "")
      ? body.today
      : chicagoDate();
    const dryRun = body.dry_run === true;
    // preview_only forces every email to the owner, whatever rent_reminder_settings says.
    // sample: a one-off look at what renters would get on a simulated date (needs "today"). Always a
    // preview, never logged, ignores earlier sends, so it cannot block or trigger a real reminder.
    const sample = body.sample === true &&
      /^\d{4}-\d{2}-\d{2}$/.test(body.today || "");
    const prev = prevMonth(today.slice(0, 7));
    const { balances, warnings, feedError, reviewCount } = await rentalBalances(
      supabase,
      today,
    );
    const renters = balances.map((b) => b.renter);
    const { data: methods, error: mErr } = await supabase.from(
      "payment_methods",
    ).select("name, method_type, account_identifier, instructions").eq(
      "is_active",
      true,
    ).order("display_order");
    if (mErr) throw mErr;
    const personIds = [
      ...new Set((renters || []).map((r: any) => r.person_id).filter(Boolean)),
    ];
    const { data: people, error: pErr } = personIds.length
      ? await supabase.from("people").select("id, first_name, email").in(
        "id",
        personIds,
      )
      : { data: [], error: null };
    if (pErr) throw pErr;
    const personBy = new Map<
      string,
      { first_name: string; email: string | null }
    >((people || []).map((p: any) => [p.id, p]));

    const { data: prior, error: prErr } = await supabase
      .from("payment_reminders")
      .select("source_id, due_date, escalation_level, status")
      .eq("source_type", SOURCE_TYPE)
      .gte("due_date", `${prev}-01`);
    if (prErr) throw prErr;
    const sentKey = (id: string, due: string, status: string) =>
      `${id}|${due}|${status}`;
    const maxStage = new Map<string, number>();
    for (const p of prior || []) {
      const k = sentKey(p.source_id, p.due_date, p.status);
      maxStage.set(k, Math.max(maxStage.get(k) ?? -1, p.escalation_level));
    }

    const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY");
    if (!dryRun && !RESEND_API_KEY) {
      return json({ error: "RESEND_API_KEY not configured" }, 500);
    }

    const report: any[] = [];
    for (const { renter: r, setting, periods: candidates } of balances) {
      const label = `${r.name} (${r.rental})`;
      if (setting?.skip_reason) {
        report.push({ renter: label, skipped: setting.skip_reason });
        continue;
      }
      if (r.kind === "lease" && !setting?.include_lease) {
        report.push({
          renter: label,
          skipped:
            "other-property lease; tenant reminders are off unless include_lease is set",
        });
        continue;
      }
      const reasons = candidates.flatMap((p) => p.review || []);
      if (candidates.some((p) => p.bill?.taxMode === "review" && p.owed > 0)) {
        reasons.push("Verify rental tax before billing");
      }
      if (feedError || reviewCount || reasons.length) {
        report.push({
          renter: label,
          skipped: "Review before contact",
          reasons: [...warnings, ...reasons],
        });
        continue;
      }
      const person = r.person_id ? personBy.get(r.person_id) : undefined;
      const rawFirst =
        (person?.first_name || r.name.split(/[ &]/)[0] || "there").trim();
      const firstName = rawFirst.charAt(0).toUpperCase() +
        rawFirst.slice(1).toLowerCase();
      const email = person?.email || null;
      const status = "preview";
      for (const res of candidates) {
        const stage = reminderStage(res);
        if (stage === null) continue;
        const dueDate = res.dueDate!;
        if (
          !sample &&
          (maxStage.get(sentKey(r.source_id, dueDate, status)) ?? -1) >= stage
        ) continue;

        const mail = buildTenantEmail(
          firstName,
          r.rental,
          res,
          stage,
          methods || [],
        );
        const to = PREVIEW_TO;
        const why = "tenant delivery is disabled";
        const subject = `[PREVIEW]${
          sample ? ` [SAMPLE as of ${today}]` : ""
        } Rent reminder for ${r.name}: ${mail.subject}`;
        const banner =
          `PREVIEW for Rahul only. Not sent to the tenant (${why}).\nWould go to: ${r.name} <${
            email || "no email"
          }>\nRenter: ${label}, ${
            monthName(res.month)
          }, stage ${stage} (${res.state}${
            res.daysLate ? `, ${res.daysLate} days late` : ""
          }), open ${
            money(res.owed)
          }.\nSwitch for this renter: rent_reminder_settings, source_id ${r.source_id}.`;
        const html =
          `<div style="font-family:-apple-system,sans-serif;background:#fff4d6;border:1px solid #e6c46a;border-radius:8px;padding:12px 14px;margin-bottom:16px;white-space:pre-line;font-size:13px;">${
            esc(banner)
          }</div>${mail.html}`;
        const text =
          `${banner}\n\n----- Email as the tenant would see it -----\nSubject: ${mail.subject}\n\n${mail.text}`;
        const entry = {
          renter: label,
          to,
          status,
          stage,
          month: res.month,
          owed: res.owed,
          subject,
        };

        if (dryRun) {
          report.push({ ...entry, dry_run: true, preview: mail.text });
          break;
        }

        // A unique claim protects simultaneous runs. Uncertain network outcomes stay claimed.
        let claimId;
        if (!sample) {
          const claim = await supabase.from("payment_reminders").insert({
            source_type: SOURCE_TYPE,
            source_id: r.source_id,
            person_id: r.person_id,
            period_label: monthName(res.month),
            amount_due: res.owed,
            due_date: dueDate,
            days_overdue: res.daysLate,
            channel: "email",
            recipient: to,
            recipient_type: "owner_preview",
            status: "pending",
            escalation_level: stage,
            metadata: { kind: r.kind, would_go_to: email, subject },
          }).select("id").single();
          if (claim.error?.code === "23505") break;
          if (claim.error) throw claim.error;
          claimId = claim.data.id;
        }
        const resp = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${RESEND_API_KEY}`,
            "Content-Type": "application/json",
            "Idempotency-Key": sample
              ? crypto.randomUUID()
              : `rent-preview-${r.source_id}-${dueDate}-${stage}`,
          },
          body: JSON.stringify({
            from: SENDER_MAP.pai.from,
            reply_to: SENDER_MAP.pai.reply_to,
            to: [to],
            subject,
            html,
            text,
          }),
        });
        const ok = resp.ok;
        const err = ok ? null : await resp.text();
        if (claimId) {
          const { error } = await supabase.from("payment_reminders").update({
            status: ok ? status : "failed",
            error_message: err,
          }).eq("id", claimId);
          if (error) throw error;
        }
        report.push({ ...entry, ok, error: err || undefined });
        break;
      }
    }
    return json({
      ok: true,
      today,
      dry_run: dryRun,
      bank_feed_error: feedError || undefined,
      warnings,
      results: report,
    });
  } catch (err) {
    console.error("tenant-rent-reminders error:", err);
    return json({ error: String((err as Error)?.message || err) }, 500);
  }
}
