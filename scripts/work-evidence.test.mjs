// Unit tests for supabase/functions/_shared/work-evidence.ts (verdict, email de-dupe,
// fix-it email). Pure logic — no network, no Gemini; AI output is mocked.
// Run: node --test scripts/work-evidence.test.mjs   (Node 23.6+ strips TS types natively)
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  preCheck, combineVerdict, shouldEmail, buildFixRequestEmail, looksLikeGibberish, entryLink,
} from '../supabase/functions/_shared/work-evidence.ts';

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
