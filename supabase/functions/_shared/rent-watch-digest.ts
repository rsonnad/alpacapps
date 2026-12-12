/**
 * Rent watch digest (owner only), run as a mode of payment-overdue-check (the project is at the
 * edge-function limit, so it cannot be a function of its own).
 *
 * pg_cron job 'rent-watch-digest-daily' calls payment-overdue-check with {"mode":"rent_watch"}.
 * Who to check comes live from the view public.current_renters (lodging assignments, car rentals
 * and property_leases such as Sharingwood), so renters join and drop off with their lease records.
 * For each it checks the ledger for this month's rent (and last month's, if still unpaid).
 * public.renter_gaps lists records that look like a tenant but cannot be checked (e.g. still a
 * prospect after move-in, or no rent amount); the digest names them so nobody drops out silently. It emails the owner on the 1st and 2nd of every month, and after that
 * every day while any rent is still missing. It never emails tenants.
 *
 * Two sources count: the ledger and the finleg bank feed (see rent-watch-bank-feed.ts).
 * Tenant names and amounts live in the database, never in this repo.
 * Test without sending: POST {"mode":"rent_watch","dry_run":true,"today":"2026-12-02"}
 */

import { SENDER_MAP } from "./template-engine.ts";
import { dedupeAgainstLedger, fetchBankFeed } from "./rent-watch-bank-feed.ts";
import { checkMonths, shouldSendDigest, type LedgerRow, type PeriodResult, type RentWatch } from "./rent-watch.ts";

const OWNER_EMAIL = Deno.env.get("RENT_WATCH_TO") || "alpacaplayhouse@gmail.com";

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

function days(n: number): string {
  return `${n} day${n === 1 ? "" : "s"}`;
}

function describe(r: PeriodResult): string {
  switch (r.state) {
    case "paid": return `Received ${money(r.received)}${r.payments.length ? ` on ${paidOn(r)}` : ""}`;
    case "waiting": return "Not due yet";
    case "due_today": return `Due today, not received yet (${money(r.expected)})`;
    case "partial": return `Part paid: ${money(r.received)} received on ${paidOn(r)}, ${money(r.owed)} still missing, ${days(r.daysLate)} after the due date`;
    case "late": return `Not received, ${money(r.owed)}, ${days(r.daysLate)} after the due date`;
    default: return "Not active";
  }
}

/** "Dec 3" or "Dec 3 ($500), Dec 8 ($250)" when it came in more than one payment. */
function shortDate(d: string): string {
  return new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

function paidOn(r: PeriodResult): string {
  if (!r.payments.length) return "";
  if (r.payments.length === 1) return shortDate(r.payments[0].date);
  return r.payments.map((p) => `${shortDate(p.date)} (${money(p.amount)})`).join(", ");
}

function shortMonth(month: string): string {
  return new Date(month + "-01T12:00:00Z").toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
}

interface Table { title: string; head: string[]; rows: string[][]; color: string }

function unpaidTable(rows: PeriodResult[]): Table {
  return {
    title: "Not received", color: "#b42318",
    head: ["Renter", "Rental", "Month", "Rent", "Received so far", "Still owed", "Days late"],
    rows: rows.map((r) => [
      r.name || r.label, r.rental || "", shortMonth(r.month), money(r.expected),
      r.received ? `${money(r.received)} (${paidOn(r)})` : "none",
      money(r.owed), r.state === "due_today" ? "due today" : String(r.daysLate),
    ]),
  };
}

function paidTable(rows: PeriodResult[]): Table {
  return {
    title: "Received", color: "#067647",
    head: ["Renter", "Rental", "Month", "Amount", "Date received"],
    rows: rows.map((r) => [r.name || r.label, r.rental || "", shortMonth(r.month), money(r.received), paidOn(r) || "?"]),
  };
}

function waitingTable(rows: PeriodResult[]): Table {
  return {
    title: "Not due yet", color: "#555",
    head: ["Renter", "Rental", "Month", "Rent"],
    rows: rows.map((r) => [r.name || r.label, r.rental || "", shortMonth(r.month), money(r.expected)]),
  };
}

function tableHtml(t: Table): string {
  const th = `style="text-align:left;padding:6px 8px;border-bottom:2px solid #ddd;font-size:13px;white-space:nowrap;"`;
  const td = `style="padding:6px 8px;border-bottom:1px solid #eee;font-size:13px;vertical-align:top;"`;
  return `<h3 style="margin:18px 0 6px;color:${t.color};">${esc(t.title)} (${t.rows.length})</h3>` +
    `<table style="border-collapse:collapse;width:100%;"><thead><tr>${t.head.map((h) => `<th ${th}>${esc(h)}</th>`).join("")}</tr></thead>` +
    `<tbody>${t.rows.map((row) => `<tr>${row.map((c) => `<td ${td}>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
}

/** Plain-text table with padded columns, for mail clients that show the text part. */
function tableText(t: Table): string[] {
  const all = [t.head, ...t.rows];
  const w = t.head.map((_, i) => Math.max(...all.map((r) => (r[i] || "").length)));
  const line = (r: string[]) => r.map((c, i) => (c || "").padEnd(w[i])).join("  ").trimEnd();
  return [`${t.title.toUpperCase()} (${t.rows.length})`, line(t.head), w.map((n) => "-".repeat(n)).join("  "), ...t.rows.map(line), ""];
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

const FOOTER =
  "The list comes from the current lease records (lodging, cars and other properties), so people join and drop off on their own. " +
  "This counts what is recorded in the accounting ledger. If you can see the money in your bank or app but it shows here as not received, record it in accounting and it will drop off this list. " +
  "It also reads the bank feed, which names Zelle payers, but that feed can lag a few days behind the bank. " +
  "This is an owner-only note; tenants are not emailed.";

export async function runRentWatchDigest(supabase: any, body: any): Promise<Response> {
  try {
    const today: string = /^\d{4}-\d{2}-\d{2}$/.test(body.today || "") ? body.today : chicagoToday();
    const dryRun = body.dry_run === true;
    const month = today.slice(0, 7);
    const prev = prevMonth(month);

    // A renter with a skip_reason (e.g. a signed move-out agreement) is shown as handled separately, not as unpaid.
    const { data: settingRows } = await supabase.from("rent_reminder_settings").select("source_id, skip_reason");
    const skipBy = new Map<string, string>(
      (settingRows || []).filter((x: any) => x.skip_reason).map((x: any) => [x.source_id, x.skip_reason]));
    const { data: renters, error: wErr } = await supabase.from("current_renters").select("*");
    if (wErr) throw wErr;
    const watches: RentWatch[] = (renters || [])
      .map((r: any) => ({
        label: `${r.name} (${r.rental})`,
        name: r.name,
        rental: r.rental,
        match_names: (r.payer_names || []).filter(Boolean),
        expected_amount: Number(r.monthly_rent),
        due_day: r.due_day || 1,
        prepay_days: 14,
        starts_on: r.start_date,
        ends_on: r.end_date,
        person_id: r.person_id,
        skip_reason: skipBy.get(r.source_id) || null,
      }))
      .sort((a: RentWatch, b: RentWatch) => a.label.localeCompare(b.label));
    const { data: gapRows, error: gErr } = await supabase.from("renter_gaps").select("*");
    if (gErr) throw gErr;
    const gaps: string[] = (gapRows || []).map((g: any) =>
      `${g.name} (${g.rental}${g.start_date ? `, ${g.start_date}` : ""}${g.end_date ? ` to ${g.end_date}` : g.start_date ? " onward" : ""}): ${g.reason}, so rent is not being checked`);
    if (!watches.length && !gaps.length) return json({ ok: true, note: "no current renters", today });

    const since = new Date(Date.parse(`${prev}-01T12:00:00Z`) - 20 * 86400000).toISOString().slice(0, 10);
    const { data: ledger, error: lErr } = await supabase
      .from("ledger")
      .select("person_name, person_id, category, amount, transaction_date, period_start, period_end, status, is_test, direction")
      .eq("direction", "income")
      .gte("transaction_date", since);
    if (lErr) throw lErr;
    const ledgerRows = (ledger || []) as LedgerRow[];
    // Second source: the bank feed (Zelle payers are named there, not in the emails).
    const feed = await fetchBankFeed(since);
    const rows = [...ledgerRows, ...dedupeAgainstLedger(feed.rows, ledgerRows)];

    const results: PeriodResult[] = [];
    const handled: { r: PeriodResult; why: string }[] = [];
    for (const w of watches as (RentWatch & { skip_reason?: string | null })[]) {
      const [p, cur] = checkMonths(w, rows, [prev, month], today);
      for (const r of [p, cur]) {
        const open = r.state === "late" || r.state === "partial" || r.state === "due_today";
        if (r !== cur && !open) continue;
        if (open && w.skip_reason) handled.push({ r, why: w.skip_reason });
        else results.push(r);
      }
    }
    const active = results.filter((r) => r.state !== "inactive");
    const unpaid = active.filter((r) => r.state === "late" || r.state === "partial");
    const thisMonth = active.filter((r) => r.month === month);
    const received = thisMonth.filter((r) => r.state === "paid").length;
    const send = shouldSendDigest(today, unpaid.length > 0 || gaps.length > 0);

    const lines = active.map((r) => `${r.label} (${monthName(r.month)}): ${describe(r)}`);
    const owing = active.filter((r) => r.state === "late" || r.state === "partial" || r.state === "due_today")
      .sort((a, b) => b.daysLate - a.daysLate || a.label.localeCompare(b.label));
    const tables: Table[] = [];
    if (owing.length) tables.push(unpaidTable(owing));
    const paid = active.filter((r) => r.state === "paid");
    if (paid.length) tables.push(paidTable(paid));
    const waiting = active.filter((r) => r.state === "waiting");
    if (waiting.length) tables.push(waitingTable(waiting));
    if (handled.length) tables.push({
      title: "Handled separately", color: "#555",
      head: ["Renter", "Rental", "Month", "Open on the ledger", "Why"],
      rows: handled.map(({ r, why }) => [r.name || r.label, r.rental || "", shortMonth(r.month), money(r.owed), why]),
    });
    const notes: string[] = [];
    if (feed.error) notes.push(`Note: the bank feed could not be read (${feed.error}), so Zelle payments may show as not received.`);
    const subject = unpaid.length
      ? `Rent check ${today}: ${unpaid.length} not received`
      : `Rent check ${today}: ${received} of ${thisMonth.length} received`;
    const gapText = gaps.length ? ["NOT BEING CHECKED (fix the record so rent is tracked)", ...gaps, ""] : [];
    const text = [`Rent check for ${today}`, "", ...tables.flatMap(tableText), ...gapText, ...notes, FOOTER].join("\n");
    const html = `<div style="font-family:-apple-system,sans-serif;max-width:760px;"><h2 style="margin:0 0 4px;">Rent check ${today}</h2>${
      tables.map(tableHtml).join("")
    }${
      gaps.length ? `<h3 style="margin:18px 0 6px;">Not being checked</h3><p style="margin:0 0 4px;font-size:13px;">Fix the record so rent is tracked:</p><ul style="padding-left:18px;line-height:1.6;font-size:13px;">${gaps.map((g) => `<li>${esc(g)}</li>`).join("")}</ul>` : ""
    }${notes.map((n) => `<p style="color:#b42318;font-size:13px;">${esc(n)}</p>`).join("")}<p style="color:#555;font-size:13px;margin-top:18px;">${esc(FOOTER)}</p></div>`;

    if (dryRun || !send) {
      return json({ ok: true, today, would_send: send, sent: false, dry_run: dryRun, subject, lines, gaps, text });
    }

    const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY");
    if (!RESEND_API_KEY) return json({ error: "RESEND_API_KEY not configured" }, 500);
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: SENDER_MAP.pai.from, reply_to: SENDER_MAP.pai.reply_to, to: [OWNER_EMAIL], subject, html, text }),
    });
    if (!res.ok) return json({ error: "email failed", detail: await res.text() }, 502);
    return json({ ok: true, today, sent: true, subject, lines });
  } catch (err) {
    console.error("rent-watch-digest error:", err);
    return json({ error: String((err as Error)?.message || err) }, 500);
  }
}
