/**
 * Time-clock guards: off-property clock-in email + overdue (8h) check-out email.
 *
 * Pure logic + a small orchestrator with an injected store/transport, so the
 * edge function (supabase/functions/time-clock-guards) and the tests share it.
 * No Deno- or Supabase-specific imports here.
 */

export const OVERDUE_HOURS = 8;
/** Off-property clock-ins older than this are not emailed by the sweep (stale). */
export const OFF_PROPERTY_MAX_AGE_HOURS = 24;
export const TIME_CLOCK_URL = "https://alpacaplayhouse.com/associates/worktracking.html";
export const ARCHIVE_CC = ["alpacaautomatic@gmail.com"];
const TZ = "America/Chicago";

export type GuardKind = "off_property" | "overdue_checkout";
export const SENT_COLUMN: Record<GuardKind, string> = {
  off_property: "off_property_email_sent_at",
  overdue_checkout: "overdue_checkout_email_sent_at",
};

export interface GuardEntry {
  id: string;
  clock_in: string;
  clock_out: string | null;
  is_manual: boolean | null;
  is_hidden?: boolean | null;
  location_flag: string | null;
  clock_in_distance_m: number | string | null;
  clock_in_lat?: number | string | null;
  clock_in_lng?: number | string | null;
  off_property_email_sent_at: string | null;
  overdue_checkout_email_sent_at: string | null;
  space_name: string | null;
  email: string | null;
  first_name: string | null;
}

export interface GuardMessage {
  kind: GuardKind;
  entryId: string;
  to: string[];
  cc: string[];
  subject: string;
  html: string;
  text: string;
}

export interface GuardStore {
  /** Candidate entries; filtering is re-applied in code so a loose query is safe. */
  listCandidates(kind: GuardKind, nowIso: string, entryId?: string): Promise<GuardEntry[]>;
  /** Atomically set the sent column if still NULL. Returns true only for the winner. */
  claim(kind: GuardKind, entryId: string, nowIso: string): Promise<boolean>;
  /** Undo a claim after a definite send failure so the next run retries. */
  release(kind: GuardKind, entryId: string): Promise<void>;
}

export type Transport = (m: GuardMessage) => Promise<{ ok: boolean; detail?: unknown }>;

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}

export function fmtCentral(iso: string): string {
  return new Date(iso).toLocaleString("en-US", {
    timeZone: TZ, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
  });
}

export function fmtDistance(m: number | string | null): string {
  const n = Number(m);
  if (m == null || !Number.isFinite(n)) return "an unknown distance";
  if (n < 1000) return `about ${Math.round(n)} m`;
  const miles = n / 1609.344;
  return `about ${miles < 10 ? miles.toFixed(1) : Math.round(miles)} miles`;
}

/** Does this entry need the email of this kind right now? */
export function isDue(kind: GuardKind, e: GuardEntry, now: Date): boolean {
  if (e.is_manual) return false;          // manual entries are admin/after-the-fact records
  if (e.is_hidden) return false;
  const ageMs = now.getTime() - new Date(e.clock_in).getTime();
  if (kind === "overdue_checkout") {
    return e.clock_out == null && e.overdue_checkout_email_sent_at == null && ageMs > OVERDUE_HOURS * 3600_000;
  }
  return e.location_flag === "off_property" && e.off_property_email_sent_at == null &&
    ageMs >= -5 * 60_000 && ageMs <= OFF_PROPERTY_MAX_AGE_HOURS * 3600_000;
}

function wrap(body: string): string {
  return `<div style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;font-size:15px;color:#2a1f23;max-width:560px;">${body}
  <p style="text-align:center;margin:24px 0;"><a href="${TIME_CLOCK_URL}" style="display:inline-block;background:#3d8b7a;color:#fff;padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:600;">Open the time clock</a></p>
  <p style="color:#7d6f74;font-size:13px;margin-top:24px;">Automated message from Alpaca Playhouse.</p>
</div>`;
}

export function buildMessage(kind: GuardKind, e: GuardEntry): GuardMessage {
  const first = e.first_name || "there";
  const when = fmtCentral(e.clock_in);
  const space = e.space_name || "no specific space";
  let subject: string, html: string, text: string;
  if (kind === "overdue_checkout") {
    subject = `Still clocked in after ${OVERDUE_HOURS} hours (since ${when})`;
    html = wrap(`
  <p>Hi ${escapeHtml(first)},</p>
  <p>You clocked in at <strong>${escapeHtml(when)}</strong> for <strong>${escapeHtml(space)}</strong> and are still clocked in after ${OVERDUE_HOURS} hours.</p>
  <p>If you have finished, please check out now. If you are still working, you can ignore this email.</p>`);
    text = `Hi ${first},\n\nYou clocked in at ${when} for ${space} and are still clocked in after ${OVERDUE_HOURS} hours.\n\n` +
      `If you have finished, please check out now: ${TIME_CLOCK_URL}\nIf you are still working, you can ignore this email.\n\n— Alpaca Playhouse`;
  } else {
    const dist = fmtDistance(e.clock_in_distance_m);
    subject = `Your clock-in at ${when} doesn't show you at the property`;
    html = wrap(`
  <p>Hi ${escapeHtml(first)},</p>
  <p>You checked in at <strong>${escapeHtml(when)}</strong> for <strong>${escapeHtml(space)}</strong>, but your phone's location does not show you at the property (it was ${escapeHtml(dist)} away).</p>
  <p>Please go to the property and check in again from there. If you are at the property and the location was wrong, just reply to this email and let us know.</p>`);
    text = `Hi ${first},\n\nYou checked in at ${when} for ${space}, but your phone's location does not show you at the property (it was ${dist} away).\n\n` +
      `Please go to the property and check in again from there: ${TIME_CLOCK_URL}\nIf you are at the property and the location was wrong, just reply to this email and let us know.\n\n— Alpaca Playhouse`;
  }
  return { kind, entryId: e.id, to: e.email ? [e.email] : [], cc: ARCHIVE_CC, subject, html, text };
}

export interface RunOptions {
  now?: Date;
  entryId?: string;
  dryRun?: boolean;
  testTo?: string;
  kinds?: GuardKind[];
}

export interface RunResult {
  entryId: string;
  kind: GuardKind;
  status: "dry_run_would_send" | "sent" | "already_sent" | "no_email_address" | "email_failed";
  to?: string[];
  subject?: string;
  text?: string;
  detail?: unknown;
}

/**
 * One pass. Claim-then-send: the sent column is set (only if still NULL) BEFORE the
 * email goes out, so the trigger-fired call and the cron sweep can never both send.
 * A definite transport failure releases the claim for a retry on the next run.
 * dry_run: no claim, no send, nothing written.
 */
export async function runGuards(store: GuardStore, send: Transport, opts: RunOptions = {}): Promise<RunResult[]> {
  const now = opts.now ?? new Date();
  const nowIso = now.toISOString();
  const out: RunResult[] = [];
  for (const kind of opts.kinds ?? (["off_property", "overdue_checkout"] as GuardKind[])) {
    const rows = await store.listCandidates(kind, nowIso, opts.entryId);
    for (const e of rows) {
      if (!isDue(kind, e, now)) continue;
      const msg = buildMessage(kind, e);
      if (opts.testTo) { msg.to = [opts.testTo]; msg.cc = []; }
      if (opts.dryRun) {
        out.push({ entryId: e.id, kind, status: "dry_run_would_send", to: msg.to, subject: msg.subject, text: msg.text });
        continue;
      }
      if (!msg.to.length) { out.push({ entryId: e.id, kind, status: "no_email_address" }); continue; }
      // test_to previews go to a tester only and leave the entry unclaimed.
      if (!opts.testTo && !(await store.claim(kind, e.id, nowIso))) { out.push({ entryId: e.id, kind, status: "already_sent" }); continue; }
      let res: { ok: boolean; detail?: unknown };
      try { res = await send(msg); } catch (err) { res = { ok: false, detail: String(err) }; }
      if (!res.ok && !opts.testTo) await store.release(kind, e.id);
      out.push({ entryId: e.id, kind, status: res.ok ? "sent" : "email_failed", to: msg.to, subject: msg.subject, detail: res.ok ? undefined : res.detail });
    }
  }
  return out;
}
