/**
 * Work-evidence completeness gate — browser copy of the pure helpers.
 * No imports, so the check-out note can be dry-run under Node.
 *
 * Scope (which associates are gated) is NOT decided here: the database decides
 * it in public.work_evidence_completeness_applies() (the one-place switch,
 * supabase/migrations/20261218_work_evidence_analysis.sql §4b). An entry is
 * gated when its work_evidence_status is non-null; the UI only reads that.
 *
 * Mirror of INCOMPLETE_NOTE / missingParts in
 * supabase/functions/_shared/work-evidence.ts — keep the strings identical.
 */

export const WORK_EVIDENCE_INCOMPLETE_NOTE =
  'Process incomplete: pay will be processed after completion and review.';

/** The entry is inside the work-evidence gate (flagged, or the completeness gate). */
export function isWorkEvidenceGated(entry) {
  return !!entry && entry.work_evidence_status != null;
}

/**
 * What a gated entry is missing, in associate wording ([] when complete).
 * Photos are not required when the session was marked "Photos Not Relevant";
 * the description always is.
 * photoCount null/undefined = unknown → photos are not reported missing.
 */
export function workEvidenceMissingParts({ description, photoCount, photosNotRelevant }) {
  const parts = [];
  if (!String(description ?? '').trim()) parts.push('work description');
  if (photoCount != null && photoCount <= 0 && !photosNotRelevant) parts.push('photos');
  return parts;
}

/** ['work description','photos'] → 'work description and photos' */
export function formatMissingParts(parts) {
  if (!parts?.length) return '';
  if (parts.length === 1) return parts[0];
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/** The check-out / History note: [headline, detail] or null when complete. */
export function incompleteNote(parts) {
  if (!parts?.length) return null;
  return {
    headline: WORK_EVIDENCE_INCOMPLETE_NOTE,
    missing: `Missing: ${formatMissingParts(parts)}.`,
  };
}
