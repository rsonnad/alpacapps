import { assert, assertEquals, assertThrows } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { buildExecutedHtml, inviteEmail, isSignerContact, missingFromDocument, withPageNumbers } from './multi-signing.ts';

const signing = {
  id: 'x', title: 'Lease', short_name: 'Lease $& "1B"', document_hash: 'abc', consent_law: 'state law',
  document_html: '<!doctype html><html><head></head><body><p>Terms</p></body></html>',
  from_name: 'Owner', intro_html: '<p>INTRO</p>', completion_note_html: '', expires_at: '2026-12-10T00:00:00Z',
};
const signer = (position: number, name: string) => ({
  position, name, email: `${position}@example.com`, role: 'Tenant', signed_at: '2026-11-30T00:00:00Z',
  signature_data: 'data:image/png;base64,AAAA', ip_address: '1.2.3.4', user_agent: '<ua>', extra: {},
});

Deno.test('executed document carries every signature inside the body', () => {
  const html = buildExecutedHtml(signing, [signer(1, 'B'), signer(0, 'A <x>'), signer(2, 'C'), signer(3, 'D')]);
  assertEquals(html.match(/<img /g)?.length, 4);
  assert(html.indexOf('A &lt;x&gt;') < html.indexOf('Tenant: B'));
  assert(html.endsWith('</section></body></html>'));
  assert(!html.includes('<ua>'));
});

Deno.test('a missing signature blocks the executed document', () => {
  assertThrows(() => buildExecutedHtml(signing, [signer(0, 'A'), { ...signer(1, 'B'), signed_at: null }]));
});

Deno.test('page numbers are added once', () => {
  const numbered = withPageNumbers(signing.document_html, signing.short_name);
  assert(numbered.includes('counter(pages)'));
  assert(numbered.includes('Lease $&'));
  assertEquals(withPageNumbers(numbered, 'again'), numbered);
});

Deno.test('the sender gets a short note, others the introduction', () => {
  const s = { name: 'A', email: 'a@example.com', role: 'Tenant' };
  assert(inviteEmail(signing, s, [s], 'https://x/?token=1', false).includes('INTRO'));
  assert(!inviteEmail(signing, s, [s], 'https://x/?token=1', true).includes('INTRO'));
});

Deno.test('form wording must be part of the signed document', () => {
  const doc = '<style>p{}</style><p>I, <b>A</b>, have read the &#39;rules&#39;.</p><ul><li>Check your mailbox.</li></ul>';
  assertEquals(missingFromDocument(doc, ["I, A, have read the ’rules’.", '• Check your mailbox.']), []);
  assertEquals(missingFromDocument(doc, ['Pay a fee.']), ['Pay a fee.']);
});

Deno.test('an emergency contact cannot be a signer', () => {
  const signers = [{ name: 'Ann Lee Park', phone: '(206) 555-0100' }, { name: 'Bo Ruiz', phone: null }];
  assert(isSignerContact('Ann Park', '999 888 7777', signers));
  assert(isSignerContact('Bo', '999 888 7777', signers));
  assert(isSignerContact('Mum', '+1 206-555-0100', signers));
  assert(!isSignerContact('Carol Park', '999 888 7777', signers));
});
