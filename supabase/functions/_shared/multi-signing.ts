/**
 * Pure builders for multi-party signing: the executed document and the emails.
 * Kept free of I/O so they can be unit tested.
 */

export interface SigningRow {
  id: string;
  title: string;
  short_name: string;
  document_html: string;
  document_hash: string;
  consent_law: string;
  from_name: string;
  intro_html: string;
  completion_note_html: string;
  expires_at: string;
}

export interface SignerRow {
  position: number;
  name: string;
  email: string;
  role: string;
  signed_at: string | null;
  signature_data: string | null;
  ip_address: string | null;
  user_agent: string | null;
  extra: Record<string, string> | null;
}

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export function formatPacific(iso: string): string {
  return new Date(iso).toLocaleString('en-US', {
    year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit',
    timeZone: 'America/Los_Angeles', timeZoneName: 'short',
  });
}

function plainText(value: string): string {
  return value
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
    .replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
    .replace(/[\s•*]+/g, '');
}

/**
 * Paragraphs of a third-party form that do not appear in the signed document.
 * Signatures may only be placed on wording the signers were actually shown.
 */
export function missingFromDocument(documentHtml: string, paragraphs: string[]): string[] {
  const document = plainText(documentHtml);
  return paragraphs.filter((p) => !document.includes(plainText(p)));
}

/**
 * An emergency contact has to be somebody else: not the signer and not a
 * co-signer. Matches on phone number, or on first and last name.
 */
export function isSignerContact(
  name: string,
  phone: string,
  signers: { name: string; phone?: string | null }[],
): boolean {
  const digits = (v: string) => v.replace(/\D/g, '').slice(-10);
  const words = (v: string) => v.toLowerCase().split(/[^\p{L}]+/u).filter(Boolean);
  const given = words(name);
  return signers.some((s) => {
    const own = words(s.name);
    const samePhone = !!s.phone && digits(phone).length >= 7 && digits(s.phone) === digits(phone);
    const sameName = given.includes(own[0]) && given.includes(own[own.length - 1]);
    return samePhone || sameName || given.join(' ') === own[0];
  });
}

/** CSS string literal that is also safe inside a <style> element. */
function cssString(value: string): string {
  return `"${value.replace(/[\\"<>\r\n]/g, ' ')}"`;
}

/**
 * Every legal document carries "Page X of Y" on every page. A document that
 * doesn't number its own pages gets margin boxes added.
 */
export function withPageNumbers(html: string, shortName: string): string {
  if (/counter\(\s*pages\s*\)/.test(html)) return html;
  const style = `<style>@page { margin: 0.8in; @bottom-left { content: ${cssString(shortName)}; font: 8pt Helvetica, Arial, sans-serif; } @bottom-right { content: "Page " counter(page) " of " counter(pages); font: 8pt Helvetica, Arial, sans-serif; } }</style>`;
  return html.includes('</head>') ? html.replace('</head>', () => `${style}</head>`) : style + html;
}

export function signatureRecordHtml(signing: SigningRow, signers: SignerRow[]): string {
  const blocks = [...signers].sort((a, b) => a.position - b.position).map((s) => {
    const extra = s.extra || {};
    const emergency = extra.emergency_contact_name
      ? `<div>Emergency contact: ${escapeHtml(extra.emergency_contact_name)}, ${escapeHtml(extra.emergency_contact_phone)}</div>`
      : '';
    return `<div style="break-inside:avoid;border-top:1px solid #ccc;padding:10px 0;font:10pt/1.45 Helvetica,Arial,sans-serif;">
  <div style="font-weight:700;">${escapeHtml(s.role)}: ${escapeHtml(s.name)}</div>
  <img src="${escapeHtml(s.signature_data)}" alt="Signature of ${escapeHtml(s.name)}" style="display:block;max-width:260px;max-height:80px;margin:6px 0;">
  <div>Signed: ${s.signed_at ? escapeHtml(formatPacific(s.signed_at)) : ''}</div>
  <div>Email: ${escapeHtml(s.email)}</div>
  ${emergency}
  <div style="color:#666;font-size:8pt;word-break:break-all;">IP ${escapeHtml(s.ip_address)} · ${escapeHtml(s.user_agent)}</div>
</div>`;
  }).join('\n');
  return `<section style="break-before:page;">
<h2 style="font:700 13pt Helvetica,Arial,sans-serif;">Electronic Signature Record</h2>
<p style="font:9.5pt/1.45 Helvetica,Arial,sans-serif;">${escapeHtml(signing.title)}. Each person below signed this document electronically through their own link, under the federal ESIGN Act (15 U.S.C. § 7001) and ${escapeHtml(signing.consent_law)}.</p>
<p style="font:8pt Helvetica,Arial,sans-serif;color:#666;word-break:break-all;">Document fingerprint (SHA-256): ${escapeHtml(signing.document_hash)}</p>
${blocks}
</section>`;
}

/** The signed document plus its signature record, as one standalone page. */
export function buildExecutedHtml(signing: SigningRow, signers: SignerRow[]): string {
  if (signers.some((s) => !s.signed_at || !s.signature_data)) throw new Error('Not every signer has signed');
  let html = signing.document_html;
  if (!/<html[\s>]/i.test(html)) {
    html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(signing.title)}</title></head><body>${html}</body></html>`;
  }
  html = withPageNumbers(html, signing.short_name);
  const record = signatureRecordHtml(signing, signers);
  const end = html.lastIndexOf('</body>');
  return end === -1 ? html + record : html.slice(0, end) + record + html.slice(end);
}

const P = 'font-family:-apple-system,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.55;color:#222;margin:0 0 12px;';

function button(url: string, label: string): string {
  return `<p style="${P}text-align:center;margin:20px 0;"><a href="${escapeHtml(url)}" style="display:inline-block;background:#2f5d3a;color:#fff;padding:13px 30px;border-radius:8px;text-decoration:none;font-weight:600;">${escapeHtml(label)}</a></p>`;
}

/**
 * Invitation for one signer. The landlord/owner gets a short note; everyone
 * else gets the sender's introduction.
 */
export function inviteEmail(
  signing: SigningRow,
  signer: { name: string; email: string; role: string },
  signers: { name: string }[],
  url: string,
  isSender: boolean,
): string {
  const body = isSender
    ? `<p style="${P}">${escapeHtml(signing.title)} is ready for your signature.</p>`
    : signing.intro_html;
  return `<div style="max-width:680px;margin:0 auto;padding:16px;">${body}
${button(url, 'Review & Sign')}
<p style="${P}">This link is only for ${escapeHtml(signer.name)}, so please don&rsquo;t forward it. Signers: ${signers.map((s) => escapeHtml(s.name)).join(', ')}. The link works until ${escapeHtml(formatPacific(signing.expires_at))}.</p>
<p style="${P}">Thanks,<br>${escapeHtml(signing.from_name)}</p></div>`;
}

export function completionEmail(signing: SigningRow, signers: { name: string }[], viewerUrl: string): string {
  return `<div style="max-width:680px;margin:0 auto;padding:16px;">
<p style="${P}">Everyone has signed ${escapeHtml(signing.title)}: ${signers.map((s) => escapeHtml(s.name)).join(', ')}.</p>
${button(viewerUrl, 'View the signed document')}
<p style="${P}">Open it and use Print / Save as PDF to keep a copy.</p>
${signing.completion_note_html}
<p style="${P}">Thanks,<br>${escapeHtml(signing.from_name)}</p></div>`;
}
