// Unit tests for supabase/functions/_shared/work-evidence.ts (verdict, email de-dupe,
// fix-it email). Pure logic — no network, no Gemini; AI output is mocked.
// Run: node --test scripts/work-evidence.test.mjs   (Node 23.6+ strips TS types natively)
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  preCheck, combineVerdict, shouldEmail, buildFixRequestEmail, looksLikeGibberish, entryLink,
  decideVerdict, missingParts, INCOMPLETE_NOTE, buildAnalysisPrompt,
} from '../supabase/functions/_shared/work-evidence.ts';
import {
  WORK_EVIDENCE_INCOMPLETE_NOTE, workEvidenceMissingParts, formatMissingParts, incompleteNote, isWorkEvidenceGated,
} from '../shared/work-evidence-completeness.js';

const GOOD_DESC = 'Cleaned both bathrooms in the main house, restocked towels and took out the trash.';
const AI_OK = {
  photos: [{ index: 1, clear: true }, { index: 2, clear: true }],
  photos_show_described_work: true, photos_problem: '',
  description_readable: true, description_specific: true, description_problem: '',
};

test('(a) clear description + clear photos → clear, no email', () => {
  const pre = preCheck(GOOD_DESC, 2);
  const v = combineVerdict(pre, AI_OK, 2, 2);
  assert.equal(v.status, 'clear');
  assert.deepEqual(v.reasons, []);
  assert.equal(shouldEmail(v.status, []), false);
});

test('(b) no description → missing, reason names it, email once', () => {
  const pre = preCheck('', 2);
  const v = combineVerdict(pre, AI_OK, 2, 2);
  assert.equal(v.status, 'missing');
  assert.match(v.reasons.join(' '), /No work-done description/);
  assert.equal(shouldEmail('missing', []), true);
  // re-run with the same verdict after the email was logged → no second email
  assert.equal(shouldEmail('missing', [{ status: 'missing', analysed_at: '2026-12-18T01:00:00Z', email_sent_at: '2026-12-18T01:00:01Z' }]), false);
});

test('(c) no photos → missing even if the model is down', () => {
  const pre = preCheck(GOOD_DESC, 0);
  const v = combineVerdict(pre, null, 0, 0);
  assert.equal(v.status, 'missing');
  assert.match(v.reasons.join(' '), /No work photos/);
});

test('vague / gibberish descriptions are unclear', () => {
  assert.equal(combineVerdict(preCheck('work', 1), AI_OK, 1, 1).status, 'unclear');
  assert.equal(combineVerdict(preCheck('stuff done', 1), AI_OK, 1, 1).status, 'unclear');
  assert.ok(looksLikeGibberish('asdfg hjklq wrtzp'));
  assert.ok(looksLikeGibberish('!!!!!!!!!'));
  assert.ok(!looksLikeGibberish(GOOD_DESC));
  assert.equal(combineVerdict(preCheck('sdfgh jklqw rtzpx cvbnm', 1), AI_OK, 1, 1).status, 'unclear');
});

test('blurry photos / photos not showing the work → unclear with the model\'s reason', () => {
  const blurry = { ...AI_OK, photos: [{ index: 1, clear: false, problem: 'too dark to see anything' }] };
  const v1 = combineVerdict(preCheck(GOOD_DESC, 1), blurry, 1, 1);
  assert.equal(v1.status, 'unclear');
  assert.match(v1.reasons[0], /too dark/);
  const offTopic = { ...AI_OK, photos_show_described_work: false, photos_problem: 'Photos show a hallway, not the bathrooms' };
  const v2 = combineVerdict(preCheck(GOOD_DESC, 2), offTopic, 2, 2);
  assert.equal(v2.status, 'unclear');
  assert.match(v2.reasons[0], /hallway/);
});

test('model down and nothing deterministic failed → no verdict (stays pending)', () => {
  assert.equal(combineVerdict(preCheck(GOOD_DESC, 2), null, 2, 2), null);
});

test('email again only on a verdict change or after a pass', () => {
  const sent = { status: 'unclear', analysed_at: '2026-12-18T01:00:00Z', email_sent_at: '2026-12-18T01:00:01Z' };
  assert.equal(shouldEmail('unclear', [sent]), false);
  assert.equal(shouldEmail('missing', [sent]), true);
  assert.equal(shouldEmail('unclear', [sent, { status: 'clear', analysed_at: '2026-12-18T02:00:00Z', email_sent_at: null }]), true);
  assert.equal(shouldEmail('clear', []), false);
});

test('fix-it email names the date, reasons, pay rule, and links to the entry', () => {
  const id = '11111111-2222-3333-4444-555555555555';
  const e = buildFixRequestEmail({
    first_name: 'Sam', work_date_label: 'Thursday, Dec 17', status: 'missing',
    reasons: ['No work photos were uploaded for this day.'], link: entryLink(id),
  });
  assert.match(e.subject, /Thursday, Dec 17/);
  for (const body of [e.html, e.text]) {
    assert.match(body, /No work photos were uploaded/);
    assert.match(body, /must be proper and readable before pay can be sent/);
    assert.ok(body.includes(`worktracking.html?entry=${id}`));
  }
  // associate-entered text is escaped in HTML
  const x = buildFixRequestEmail({ first_name: '<b>x</b>', work_date_label: 'd', status: 'unclear', reasons: ['<script>'], link: 'l' });
  assert.ok(!x.html.includes('<script>') && !x.html.includes('<b>x</b>'));
});

// ---- Completeness gate (addendum 2026-12-18) ----

test('incomplete note text is identical in the edge-function and browser copies', () => {
  assert.equal(INCOMPLETE_NOTE, 'Process incomplete: pay will be processed after completion and review.');
  assert.equal(WORK_EVIDENCE_INCOMPLETE_NOTE, INCOMPLETE_NOTE);
});

test('missing parts: server (preCheck) and browser helper agree on every combination', () => {
  for (const description of ['', '   ', GOOD_DESC]) {
    for (const photoCount of [0, 2]) {
      for (const photosNotRelevant of [false, true]) {
        const server = missingParts(preCheck(description, photoCount, { photosNotRelevant }));
        const browser = workEvidenceMissingParts({ description, photoCount, photosNotRelevant });
        assert.deepEqual(browser, server, JSON.stringify({ description, photoCount, photosNotRelevant }));
      }
    }
  }
  assert.equal(formatMissingParts(['work description', 'photos']), 'work description and photos');
  assert.equal(incompleteNote([]), null);
  assert.deepEqual(incompleteNote(['photos']), { headline: INCOMPLETE_NOTE, missing: 'Missing: photos.' });
  assert.equal(isWorkEvidenceGated({ work_evidence_status: null }), false);
  assert.equal(isWorkEvidenceGated({ work_evidence_status: 'pending' }), true);
});

test('photos_not_relevant: no photos is not "missing" — the description still is', () => {
  const ok = preCheck(GOOD_DESC, 0, { photosNotRelevant: true });
  assert.equal(ok.photosMissing, false);
  assert.deepEqual(ok.reasons, []);
  const noDesc = preCheck('', 0, { photosNotRelevant: true });
  assert.deepEqual(missingParts(noDesc), ['work description']);
  // flagged path: the model judges the description only; no "could not be opened" for zero photos
  const v = combineVerdict(ok, { photos: [], description_readable: true, description_specific: true }, 0, 0);
  assert.equal(v.status, 'clear');
  assert.match(buildAnalysisPrompt({ description: GOOD_DESC, workDate: '2026-12-18', photoLabels: [], photosNotRelevant: true }), /Photos Not Relevant/);
});

test('unflagged (completeness gate): deterministic pass = clear without any model; failures hold', () => {
  assert.deepEqual(decideVerdict(false, preCheck(GOOD_DESC, 2), null, 1, 2), { status: 'clear', reasons: [] });
  assert.deepEqual(decideVerdict(false, preCheck(GOOD_DESC, 0, { photosNotRelevant: true }), null, 0, 0), { status: 'clear', reasons: [] });
  assert.equal(decideVerdict(false, preCheck('', 0), null, 0, 0).status, 'missing');
  assert.equal(decideVerdict(false, preCheck('work', 2), null, 1, 2).status, 'unclear');           // vague
  assert.equal(decideVerdict(false, preCheck(GOOD_DESC, 2), null, 0, 2).status, 'unclear');        // no photo opens
  // an AI result is ignored for unflagged entries
  assert.equal(decideVerdict(false, preCheck(GOOD_DESC, 2), { photos_show_described_work: false }, 1, 2).status, 'clear');
});

test('flagged: decideVerdict is combineVerdict (model down → null, stays pending)', () => {
  assert.equal(decideVerdict(true, preCheck(GOOD_DESC, 2), null, 2, 2), null);
  assert.equal(decideVerdict(true, preCheck(GOOD_DESC, 2), AI_OK, 2, 2).status, 'clear');
});
