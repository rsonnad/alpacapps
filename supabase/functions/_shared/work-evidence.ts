/**
 * Work-evidence analysis — pure logic shared by the work-evidence-review edge
 * function and the send-email "work_evidence_fix_request" template.
 *
 * No Deno/Supabase imports here so it can be dry-run tested under Node
 * (scripts/work-evidence-dryrun.test.mjs).
 *
 * Verdicts:
 *   clear   — at least one clear photo that shows the described work, and a
 *             readable, specific work-done description.
 *   missing — no photos for the day and/or no description at all.
 *   unclear — something is there but not good enough (blurry/dark photos, photos
 *             that don't show the work, vague or unreadable description).
 */

export type EvidenceStatus = "clear" | "unclear" | "missing";

export const PAY_RULE_TEXT =
  "Your work-done description and photos must be proper and readable before pay is sent.";

/**
 * Shown at check-out (and on the entry in History) when a gated entry has no
 * work description and/or no photos. Mirror of shared/work-evidence-completeness.js
 * (the browser copy) — keep the two strings identical.
 */
export const INCOMPLETE_NOTE =
  "Process incomplete: pay will be processed after completion and review.";

export const WORK_PAGE_URL = "https://alpacaplayhouse.com/associates/worktracking.html";

export function entryLink(timeEntryId: string): string {
  return `${WORK_PAGE_URL}?entry=${encodeURIComponent(timeEntryId)}`;
}

// ---------------------------------------------------------------------------
// Deterministic checks (no AI)
// ---------------------------------------------------------------------------

export interface PreCheck {
  descriptionMissing: boolean;
  descriptionProblem: string | null; // vague / unreadable, decided without AI
  photosMissing: boolean;            // no photos AND the session was not marked "Photos Not Relevant"
  reasons: string[];
}

export interface PreCheckOptions {
  /** time_entries.photos_not_relevant — the associate confirmed no photo would help. */
  photosNotRelevant?: boolean;
}

const VOWEL = /[aeiouy]/i;

/** True when text looks like keyboard-mash rather than words. */
export function looksLikeGibberish(text: string): boolean {
  const compact = text.replace(/\s+/g, "");
  if (!compact) return false;
  const letters = (compact.match(/[a-z]/gi) || []).length;
  if (letters / compact.length < 0.6) return true;             // mostly symbols/digits
  if (/(.)\1{4,}/i.test(compact)) return true;                  // "aaaaaa", "!!!!!"
  const words = text.toLowerCase().match(/[a-z]+/g) || [];
  if (!words.length) return true;
  const longNoVowel = words.filter((w) => w.length >= 4 && !VOWEL.test(w)).length;
  if (longNoVowel / words.length > 0.3) return true;            // "sdfgh jklqw"
  const veryLong = words.filter((w) => w.length > 20).length;
  if (veryLong > 0) return true;
  return false;
}

export function preCheck(description: string | null | undefined, photoCount: number, opts: PreCheckOptions = {}): PreCheck {
  const text = (description || "").trim();
  const reasons: string[] = [];
  let descriptionProblem: string | null = null;
  const descriptionMissing = text.length === 0;
  // "Photos Not Relevant" excuses the photo requirement for that session; the
  // description is still required. Photos uploaded anyway are still checked.
  const photosMissing = photoCount <= 0 && !opts.photosNotRelevant;

  if (photosMissing) {
    reasons.push("No work photos were uploaded for this day. Add at least one clear photo that shows the finished work.");
  }

  if (descriptionMissing) {
    reasons.push("No work-done description was entered for this day. Write a sentence or two saying what you did.");
  } else if (looksLikeGibberish(text)) {
    descriptionProblem = `The work-done description ("${clip(text)}") is not readable. Write it in plain English.`;
  } else {
    const words = text.match(/[A-Za-z]{2,}/g) || [];
    if (words.length < 4 || text.length < 20) {
      descriptionProblem = `The work-done description ("${clip(text)}") is too short or vague. Say what you actually did and where, e.g. "Cleaned both bathrooms in the main house and restocked towels."`;
    }
  }
  if (descriptionProblem) reasons.push(descriptionProblem);

  return { descriptionMissing, descriptionProblem, photosMissing, reasons };
}

/** What a check-out is missing, in associate wording: [] when complete. */
export function missingParts(pre: PreCheck): string[] {
  const parts: string[] = [];
  if (pre.descriptionMissing) parts.push("work description");
  if (pre.photosMissing) parts.push("photos");
  return parts;
}

function clip(s: string, n = 60): string {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > n ? one.slice(0, n - 1) + "…" : one;
}

// ---------------------------------------------------------------------------
// AI step (Gemini vision via _shared/gemini-json.ts)
// ---------------------------------------------------------------------------

export interface AiPhotoResult {
  index: number;            // 1-based, matches "Image N" in the prompt
  clear: boolean;           // in focus, lit, not black/blank, subject visible
  problem?: string;         // when not clear
}

export interface AiResult {
  photos?: AiPhotoResult[];
  photos_show_described_work?: boolean;
  photos_problem?: string;          // what the photos fail to show
  description_readable?: boolean;
  description_specific?: boolean;
  description_problem?: string;
}

export function buildAnalysisPrompt(opts: {
  description: string | null;
  workDate: string;
  spaceName?: string | null;
  taskTitle?: string | null;
  photoLabels: string[];
  photosNotRelevant?: boolean;
}): string {
  const imageIndex = opts.photoLabels.length
    ? opts.photoLabels.map((l, i) => `Image ${i + 1}: ${l}`).join("\n")
    : "(no images attached)";
  return `You check the daily work log of a property-maintenance associate at Alpaca Playhouse before they are paid.
Work date: ${opts.workDate}
${opts.spaceName ? `Location: ${opts.spaceName}\n` : ""}${opts.taskTitle ? `Assigned task: ${opts.taskTitle}\n` : ""}
Work-done description written by the associate:
"""${(opts.description || "").slice(0, 2000)}"""

Photos the associate uploaded for that day, in order:
${imageIndex}
${opts.photosNotRelevant ? `The associate marked this session "Photos Not Relevant" (confirmed no photo would help explain the work), so missing photos are acceptable; judge any photos that were attached, and the description.\n` : ""}
Judge:
1. Each photo: "clear" = in focus, lit, not black/blank/a screenshot of nothing, and you can see what it shows. If not clear, "problem" says exactly what is wrong in a few words (e.g. "too dark to see anything", "blurry", "photo of the floor only").
2. "photos_show_described_work": true only if at least one clear photo actually shows the work the description claims (or its result). If the description is empty, judge whether the photos on their own show identifiable completed work. "photos_problem": if false, one short sentence saying what the photos fail to show (e.g. "Photos show a hallway but not the fence repair described").
3. "description_readable": true if it is understandable English (not gibberish, not random characters).
4. "description_specific": true if it says what was actually done that day (a task and a place or object), not one vague word like "work", "stuff", "cleaning", "misc". "description_problem": if either is false, one short sentence to the associate saying what to fix.

Be fair: ordinary phone photos and plain short sentences are fine. Only fail what a reasonable manager could not verify.

Return JSON only:
{"photos":[{"index":number,"clear":boolean,"problem":string}],"photos_show_described_work":boolean,"photos_problem":string,"description_readable":boolean,"description_specific":boolean,"description_problem":string}`;
}

// ---------------------------------------------------------------------------
// Combine into a verdict
// ---------------------------------------------------------------------------

export interface Verdict {
  status: EvidenceStatus;
  reasons: string[];
}

/**
 * @param pre       deterministic checks
 * @param ai        model output, or null when the model was not called / failed
 * @param photosLoaded  how many photos were actually sent to the model
 * @returns null when no verdict can be given yet (model failed and nothing
 *          deterministic failed) — caller leaves the entry pending and retries.
 */
export function combineVerdict(pre: PreCheck, ai: AiResult | null, photosLoaded: number, photoCount: number): Verdict | null {
  const reasons = [...pre.reasons];
  const missing = pre.photosMissing || pre.descriptionMissing;

  if (!ai) {
    if (missing || pre.descriptionProblem) {
      return { status: missing ? "missing" : "unclear", reasons };
    }
    if (photoCount > 0 && photosLoaded === 0) {
      reasons.push("None of the uploaded files could be opened as a photo. Upload a JPG or PNG photo of the work.");
      return { status: "unclear", reasons };
    }
    return null;
  }

  if (!pre.photosMissing && photoCount > 0) {
    if (photosLoaded === 0) {
      reasons.push("None of the uploaded files could be opened as a photo. Upload a JPG or PNG photo of the work.");
    } else {
      const photos = Array.isArray(ai.photos) ? ai.photos : [];
      const bad = photos.filter((p) => p && p.clear === false);
      const anyClear = photos.length === 0 ? ai.photos_show_described_work === true : photos.some((p) => p && p.clear !== false);
      if (!anyClear) {
        const why = uniq(bad.map((p) => (p.problem || "").trim()).filter(Boolean)).join("; ");
        reasons.push(`The photos are not clear${why ? ` (${why})` : ""}. Retake them in good light, in focus, showing the work.`);
      } else if (ai.photos_show_described_work === false) {
        reasons.push(
          (ai.photos_problem || "").trim()
            ? `The photos don't show the work described: ${trimSentence(ai.photos_problem!)}`
            : "The photos don't show the work described. Add a photo of the finished work itself.",
        );
      }
    }
  }

  if (!pre.descriptionMissing && !pre.descriptionProblem) {
    if (ai.description_readable === false || ai.description_specific === false) {
      reasons.push(
        (ai.description_problem || "").trim()
          ? `Work-done description: ${trimSentence(ai.description_problem!)}`
          : "The work-done description is vague or hard to read. Say what you did and where.",
      );
    }
  }

  if (missing) return { status: "missing", reasons };
  return { status: reasons.length ? "unclear" : "clear", reasons };
}

/**
 * The verdict the function applies.
 *  flagged (associate_profiles.work_evidence_analysis_required): the full
 *    analysis — combineVerdict with the model result; null = model unavailable,
 *    stays pending.
 *  unflagged but inside the completeness gate: no model. Completeness plus the
 *    deterministic checks (description present, not gibberish/too short; at least
 *    one photo that opens, unless "Photos Not Relevant") passing IS the
 *    verification, so a null from combineVerdict means clear.
 */
export function decideVerdict(
  flagged: boolean, pre: PreCheck, ai: AiResult | null, photosLoaded: number, photoCount: number,
): Verdict | null {
  const v = combineVerdict(pre, flagged ? ai : null, photosLoaded, photoCount);
  if (v || flagged) return v;
  return { status: "clear", reasons: [] };
}

function uniq<T>(a: T[]): T[] {
  return [...new Set(a)];
}
function trimSentence(s: string): string {
  const t = s.trim();
  return /[.!?]$/.test(t) ? t : t + ".";
}

// ---------------------------------------------------------------------------
// Email de-duplication: one email per entry per verdict change
// ---------------------------------------------------------------------------

export interface PriorReview {
  status: EvidenceStatus;
  analysed_at: string;
  email_sent_at: string | null;
  superseded?: boolean;
}

/**
 * Email when the verdict is unclear/missing AND either nothing was emailed yet
 * for this entry, the last emailed verdict was different, or the entry passed
 * (clear) after the last email and has now failed again.
 */
export function shouldEmail(status: EvidenceStatus, prior: PriorReview[]): boolean {
  if (status === "clear") return false;
  const rows = prior.filter((r) => !r.superseded).sort((a, b) => a.analysed_at.localeCompare(b.analysed_at));
  let lastEmailIdx = -1;
  rows.forEach((r, i) => { if (r.email_sent_at) lastEmailIdx = i; });
  if (lastEmailIdx === -1) return true;
  if (rows.slice(lastEmailIdx + 1).some((r) => r.status === "clear")) return true;
  return rows[lastEmailIdx].status !== status;
}

// ---------------------------------------------------------------------------
// Fix-it email (template used by send-email type "work_evidence_fix_request")
// ---------------------------------------------------------------------------

export interface FixEmailData {
  first_name: string;
  work_date_label: string;   // e.g. "Tuesday, Dec 15"
  status: EvidenceStatus;
  reasons: string[];
  link: string;
}

const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

export function formatWorkDateLabel(isoDate: string): string {
  const d = new Date(`${isoDate}T12:00:00Z`);
  return d.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", timeZone: "UTC" });
}

export function buildFixRequestEmail(d: FixEmailData): { subject: string; html: string; text: string } {
  const subject = `Action needed before pay: fix your work log for ${d.work_date_label}`;
  const lead = d.status === "missing"
    ? `Your work log for <strong>${esc(d.work_date_label)}</strong> is missing something we need before we can pay you for that day:`
    : `We couldn't verify your work log for <strong>${esc(d.work_date_label)}</strong> from what was submitted:`;
  const html = `
    <h2 style="margin:0 0 12px;">Please fix your work log for ${esc(d.work_date_label)}</h2>
    <p>Hi ${esc(d.first_name || "there")},</p>
    <p>${lead}</p>
    <ul style="padding-left:20px;">${d.reasons.map((r) => `<li style="margin:0 0 6px;">${esc(r)}</li>`).join("")}</ul>
    <p style="background:#fef3c7;border:1px solid #f59e0b;border-radius:8px;padding:12px 14px;color:#92400e;">
      <strong>Your work-done description and photos must be proper and readable before pay can be sent for this day.</strong>
      Pay for ${esc(d.work_date_label)} is on hold until this is fixed. As soon as it passes, the hold lifts automatically. You don't need to reply.
    </p>
    <p style="text-align:center;margin:24px 0;">
      <a href="${esc(d.link)}" style="display:inline-block;background:#3d8b7a;color:#fff;padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:600;">Fix this day's description &amp; photos</a>
    </p>
    <p style="color:#666;font-size:13px;">Open the link, edit that day's entry to describe what you did, and add clear photos of the work (Photos → pick that date).</p>
    <p>Thanks,<br>Alpaca Playhouse</p>`;
  const text = `Please fix your work log for ${d.work_date_label}

Hi ${d.first_name || "there"},

${d.status === "missing" ? "Your work log for " + d.work_date_label + " is missing something we need before we can pay you for that day:" : "We couldn't verify your work log for " + d.work_date_label + " from what was submitted:"}

${d.reasons.map((r) => `- ${r}`).join("\n")}

Your work-done description and photos must be proper and readable before pay can be sent for this day. Pay for ${d.work_date_label} is on hold until this is fixed; as soon as it passes, the hold lifts automatically.

Fix it here: ${d.link}

Thanks,
Alpaca Playhouse`;
  return { subject, html, text };
}
