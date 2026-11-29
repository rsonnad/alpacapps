/**
 * Multi-party signing: one frozen document, 1-8 signers, each with their own
 * link. The document is complete when every signer has signed.
 *
 * Public (the signing token is the credential), used by rentals/cosign/:
 *   { action: 'get', token }
 *   { action: 'sign', token, signature_image, document_hash, consent: true,
 *     emergency_contact_name?, emergency_contact_phone? }
 *
 * Admin / oracle / service role:
 *   { action: 'send', title, short_name, document_html, subject, from_name,
 *     reply_to, consent_law, intro_html?, completion_note_html?, expires_days?,
 *     attachments?: [{ filename, content }], dry_run?,
 *     notify?: { email, subject, html, filename, title, short_name,
 *                paragraphs: string[], footnote? },   // signed form for a third party
 *     signers: [{ name, email, role, phone?, collect_emergency_contact? }] }
 *   { action: 'status', signing_id }
 *   { action: 'resend', signing_id, email }   // one unsigned signer, same files
 *   { action: 'finalize', signing_id }        // retry completion or its email
 *   { action: 'void', signing_id }
 *
 * Served by process-signature (which is deployed with --no-verify-jwt): any
 * request body with an `action` field comes here, because the project is at its
 * edge function limit. Admin actions check the caller themselves.
 */

import { corsHeadersOpen } from './api-helpers.ts';
import { requireFunctionRoles } from './require-auth.ts';
import { buildExecutedHtml, completionEmail, escapeHtml, inviteEmail, isSignerContact, missingFromDocument } from './multi-signing.ts';
import { assertPng, buildSignedFormPdf, isPrintable, toBase64 } from './signed-form-pdf.ts';

const SIGNING_PAGE = 'https://alpacaplayhouse.com/rentals/cosign/';
const VIEWER_PAGE = 'https://alpacaplayhouse.com/rentals/signed/';
const SENDER_ADDRESS = 'noreply@alpacaplayhouse.com';
const EMAIL_RE = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function handleMultiSigning(db: any, req: Request, body: any): Promise<Response> {
  try {
    const action = String(body.action || '');

    if (action === 'get') return await getDocument(db, body);
    if (action === 'sign') return await sign(db, req, body);

    const auth = await requireFunctionRoles(req, db, ['admin', 'oracle']);
    if (auth.response) return auth.response;
    const caller = auth.caller?.isServiceRole ? 'service_role' : (auth.caller?.appUser?.id || 'admin');

    if (action === 'send') return await send(db, body, caller);

    const signingId = String(body.signing_id || '');
    if (!UUID_RE.test(signingId)) return json({ error: 'signing_id is required' }, 400);
    if (action === 'status') return await status(db, signingId);
    if (action === 'resend') return await resend(db, signingId, body);
    if (action === 'finalize') return json({ result: await completeOrAlert(db, signingId) });
    if (action === 'void') {
      const { data, error } = await db.from('document_signings').update({ status: 'void' })
        .eq('id', signingId).eq('status', 'sent').select('id').maybeSingle();
      if (error) throw error;
      return data ? json({ success: true }) : json({ error: 'Only an open signing can be voided' }, 409);
    }
    return json({ error: 'Unknown action' }, 400);
  } catch (e) {
    console.error('multi-signing error:', e);
    return json({ error: 'Something went wrong. Please try again.' }, 500);
  }
}

// ── Signer actions ──────────────────────────────────────────────────

async function loadByToken(db: any, token: unknown) {
  if (typeof token !== 'string' || !UUID_RE.test(token)) return null;
  const { data: signer, error } = await db.from('document_signers').select('*').eq('token', token).maybeSingle();
  if (error) throw error;
  if (!signer) return null;
  const { data: signing, error: signingError } = await db.from('document_signings').select('*').eq('id', signer.signing_id).single();
  if (signingError) throw signingError;
  return { signer, signing };
}

function closedReason(signing: any, signer: any): Response | null {
  if (signing.status === 'void') return json({ error: 'This signing request was cancelled. Please use the newest email.' }, 410);
  if (signing.status === 'sent' && !signer.signed_at && new Date(signing.expires_at) < new Date()) {
    return json({ error: 'This signing link has expired. Please ask the sender for a new one.' }, 410);
  }
  return null;
}

async function allSigners(db: any, signingId: string) {
  const { data, error } = await db.from('document_signers').select('*').eq('signing_id', signingId).order('position');
  if (error) throw error;
  return data || [];
}

async function getDocument(db: any, body: any) {
  const found = await loadByToken(db, body.token);
  if (!found) return json({ error: 'Invalid signing link.' }, 404);
  const { signer } = found;
  let { signing } = found;
  const closed = closedReason(signing, signer);
  if (closed) return closed;
  const signers = await allSigners(db, signing.id);
  const unfinished = signing.status === 'sent' || !signing.completion_emailed_at || (signing.notify && !signing.notify_emailed_at);
  if (unfinished && signers.every((s: any) => s.signed_at)) {
    // Opening a link retries a completion that failed earlier.
    await completeOrAlert(db, signing.id);
    ({ signing } = (await loadByToken(db, body.token))!);
  }
  return json({
    title: signing.title,
    document_html: signing.document_html,
    document_hash: signing.document_hash,
    consent_law: signing.consent_law,
    from_name: signing.from_name,
    reply_to: signing.reply_to,
    signer: {
      name: signer.name,
      email: signer.email,
      role: signer.role,
      collect_emergency_contact: signer.collect_emergency_contact,
      signed_at: signer.signed_at,
    },
    signers: signers.map((s: any) => ({ name: s.name, role: s.role, signed_at: s.signed_at })),
    completed: signing.status === 'completed',
    signed_document_url: signing.status === 'completed' ? signing.executed_url : null,
  });
}

async function sign(db: any, req: Request, body: any) {
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || req.headers.get('cf-connecting-ip') || 'unknown';
  try {
    const { data: allowed } = await db.rpc('check_rate_limit', {
      p_bucket: 'multi_signing', p_ip: ip, p_max_attempts: 20, p_window_seconds: 600,
    });
    if (allowed === false) return json({ error: 'Too many attempts. Please wait a few minutes.' }, 429);
  } catch (_e) { /* fail open */ }

  const found = await loadByToken(db, body.token);
  if (!found) return json({ error: 'Invalid signing link.' }, 404);
  const { signer, signing } = found;
  const closed = closedReason(signing, signer);
  if (closed) return closed;
  if (signer.signed_at) {
    // A retry after the signature was saved: make sure completion ran.
    return json({ success: true, already_signed: true, result: await completeOrAlert(db, signing.id) });
  }

  if (body.consent !== true) return json({ error: 'Please check the agreement box.' }, 400);
  const image = body.signature_image;
  if (typeof image !== 'string' || image.length > 400_000 || !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(image) || image.length < 200) {
    return json({ error: 'Please draw your signature.' }, 400);
  }
  try {
    await assertPng(image);
  } catch (_e) {
    return json({ error: 'The signature image could not be read. Please clear it and sign again.' }, 400);
  }
  if (body.document_hash !== signing.document_hash) {
    return json({ error: 'The document does not match. Please reload the page.' }, 409);
  }
  const extra: Record<string, string> = {};
  if (signer.collect_emergency_contact) {
    const name = String(body.emergency_contact_name || '').trim().slice(0, 120);
    const phone = String(body.emergency_contact_phone || '').trim().slice(0, 40);
    if (!name || !phone) return json({ error: 'Please give an emergency contact name and phone.' }, 400);
    if (phone.replace(/\D/g, '').length < 7) return json({ error: 'Please give a full phone number for your emergency contact.' }, 400);
    if (isSignerContact(name, phone, await allSigners(db, signing.id))) {
      return json({ error: 'Your emergency contact has to be someone else, not you or another signer.' }, 400);
    }
    extra.emergency_contact_name = name;
    extra.emergency_contact_phone = phone;
  }

  const { data: saved, error } = await db.from('document_signers').update({
    signed_at: new Date().toISOString(),
    signature_data: image,
    ip_address: ip,
    user_agent: (req.headers.get('user-agent') || 'unknown').slice(0, 500),
    extra,
  }).eq('id', signer.id).is('signed_at', null).select('id').maybeSingle();
  if (error) throw error;
  if (!saved) return json({ error: 'This signature was already recorded.' }, 409);

  const result = await completeOrAlert(db, signing.id);
  if (result === 'void') return json({ error: 'This signing request was cancelled while you were signing.' }, 410);
  return json({ success: true, result });
}

/**
 * Run completion; on failure the signatures stay saved and the sender is told,
 * so a fully signed document is never left waiting unnoticed.
 */
async function completeOrAlert(db: any, signingId: string): Promise<'waiting' | 'completed' | 'void' | 'delayed'> {
  try {
    return await finalize(db, signingId);
  } catch (e) {
    console.error('finalize failed:', e);
    try {
      const { data: signing } = await db.from('document_signings').select('*').eq('id', signingId).single();
      await sendEmail(signing, signing.reply_to, `CHECK SIGNING: ${signing.title}`,
        `<p>A step after signing failed for ${escapeHtml(signing.title)} (signing ${escapeHtml(signingId)}). Signatures are saved. Some emails${signing.notify ? `, possibly the one to ${escapeHtml(signing.notify.email)},` : ''} may not have been sent. Retry with the finalize action.</p>`,
        { key: `alert/${signingId}` });
    } catch (alertError) {
      console.error('alert failed:', alertError);
    }
    return 'delayed';
  }
}

// ── Completion ──────────────────────────────────────────────────────

/**
 * Close a fully signed document exactly once. Safe to call repeatedly and
 * concurrently: only the call that flips status from 'sent' wins, and the
 * completion email is claimed the same way.
 */
async function finalize(db: any, signingId: string): Promise<'waiting' | 'completed' | 'void'> {
  let { data: signing, error } = await db.from('document_signings').select('*').eq('id', signingId).single();
  if (error) throw error;
  if (signing.status === 'void') return 'void';
  const signers = await allSigners(db, signingId);

  if (signing.status === 'sent') {
    if (!signers.length || signers.some((s: any) => !s.signed_at)) return 'waiting';
    const executed = buildExecutedHtml(signing, signers);
    const objectName = `multi-${crypto.randomUUID()}.html`;
    const { error: uploadError } = await db.storage.from('lease-documents').upload(`signed/${objectName}`, executed, {
      contentType: 'text/html; charset=utf-8', cacheControl: '31536000', upsert: false,
    });
    if (uploadError) throw uploadError;
    const url = `${VIEWER_PAGE}?doc=${encodeURIComponent(objectName)}`;
    const { data: won, error: closeError } = await db.from('document_signings')
      .update({ status: 'completed', completed_at: new Date().toISOString(), executed_html: executed, executed_url: url })
      .eq('id', signingId).eq('status', 'sent').select('*').maybeSingle();
    if (closeError) throw closeError;
    if (!won) {
      await db.storage.from('lease-documents').remove([`signed/${objectName}`]);
      const { data: current, error: currentError } = await db.from('document_signings').select('status').eq('id', signingId).single();
      if (currentError) throw currentError;
      if (current.status !== 'completed') return 'void';
      // The call that won sends the emails.
      return 'completed';
    }
    signing = won;
  }

  // Audit row for the PDF archiver; the unique index makes a repeat a no-op.
  const { error: auditError } = await db.from('signature_audit_log').insert({
    document_type: 'multi_party',
    document_signing_id: signingId,
    signer_name: signers.map((s: any) => s.name).join(', '),
    signer_email: signers.map((s: any) => s.email).join(', '),
    signer_role: 'tenant', // the archiver's queue selects this role
    document_hash: signing.document_hash,
    document_html: signing.executed_html,
    signed_at: signing.completed_at,
  });
  if (auditError && auditError.code !== '23505') throw auditError;

  // Each email carries an idempotency key, so a retry (or two callers at once)
  // cannot deliver it twice. A step is marked done only after it was accepted.
  const failures: unknown[] = [];
  if (!signing.completion_emailed_at) {
    const to = [...new Set([...signers.map((s: any) => s.email), signing.reply_to].map((e: string) => e.toLowerCase()))];
    let delivered = true;
    for (const address of to) {
      try {
        await sendEmail(signing, address, `Signed: ${signing.title}`, completionEmail(signing, signers, signing.executed_url),
          { key: `done/${signingId}/${address}` });
      } catch (e) {
        delivered = false;
        failures.push(e);
      }
    }
    if (delivered) await markSent(db, signingId, 'completion_emailed_at');
  }

  const notify = signing.notify;
  if (notify && !signing.notify_emailed_at) {
    try {
      const pdf = await buildSignedFormPdf({
        ...notify,
        signers,
        date: signing.completed_at,
        footnote: `${notify.footnote} Signed electronically with ${signing.title}. Signing ${signingId}, document fingerprint ${signing.document_hash}.`,
      });
      await sendEmail(signing, notify.email, notify.subject, notify.html, {
        key: `notify/${signingId}`,
        attachments: [{ filename: notify.filename, content: toBase64(pdf) }],
        cc: [signing.reply_to],
      });
      await markSent(db, signingId, 'notify_emailed_at');
    } catch (e) {
      failures.push(e);
    }
  }
  if (failures.length) throw failures[0];
  return 'completed';
}

async function markSent(db: any, signingId: string, column: string) {
  const { error } = await db.from('document_signings').update({ [column]: new Date().toISOString() }).eq('id', signingId);
  if (error) throw error;
}

// ── Admin actions ───────────────────────────────────────────────────

async function send(db: any, body: any, caller: string) {
  const text = (key: string) => String(body[key] || '').trim();
  const required = ['title', 'short_name', 'document_html', 'subject', 'from_name', 'reply_to', 'consent_law'];
  const missing = required.filter((k) => !text(k));
  if (missing.length) return json({ error: `Missing: ${missing.join(', ')}` }, 400);
  if (body.document_html.length > 1_500_000) return json({ error: 'document_html is too large' }, 400);
  if (/\{\{/.test(body.document_html)) return json({ error: 'document_html still has unfilled {{placeholders}}' }, 400);
  if (!EMAIL_RE.test(text('reply_to'))) return json({ error: 'reply_to is not an email address' }, 400);

  const input: any[] = Array.isArray(body.signers) ? body.signers : [];
  if (input.length < 1 || input.length > 8) return json({ error: 'Give between 1 and 8 signers' }, 400);
  const signers = input.map((s, position) => ({
    position,
    name: String(s?.name || '').trim(),
    email: String(s?.email || '').trim().toLowerCase(),
    role: String(s?.role || '').trim() || 'Signer',
    phone: String(s?.phone || '').trim() || null,
    collect_emergency_contact: s?.collect_emergency_contact === true,
    token: crypto.randomUUID(),
  }));
  if (signers.some((s) => !s.name || !EMAIL_RE.test(s.email))) return json({ error: 'Every signer needs a name and a valid email' }, 400);
  if (new Set(signers.map((s) => s.email)).size !== signers.length) return json({ error: 'Each signer needs a different email' }, 400);

  const attachments = Array.isArray(body.attachments)
    ? body.attachments.map((a: any) => ({ filename: String(a.filename), content: String(a.content) }))
    : [];
  let notify = null;
  if (body.notify) {
    const n = body.notify;
    const keys = ['email', 'subject', 'html', 'filename', 'title', 'short_name'];
    if (keys.some((k) => !String(n[k] || '').trim()) || !EMAIL_RE.test(String(n.email))) {
      return json({ error: `notify needs ${keys.join(', ')}` }, 400);
    }
    if (!Array.isArray(n.paragraphs) || !n.paragraphs.length) return json({ error: 'notify needs paragraphs' }, 400);
    notify = {
      ...Object.fromEntries(keys.map((k) => [k, String(n[k])])),
      paragraphs: n.paragraphs.map(String),
      footnote: String(n.footnote || ''),
    } as any;
  }
  if (!signers.every((x) => isPrintable(x.name))) return json({ error: 'A signer name has characters the PDF cannot print' }, 400);
  if (notify) {
    const wording = [...notify.paragraphs, notify.footnote].filter(Boolean);
    if (!wording.every(isPrintable)) return json({ error: 'The third-party form has characters the PDF cannot print' }, 400);
    const missing = missingFromDocument(body.document_html, wording);
    if (missing.length) return json({ error: `Form wording is not in the signed document: ${missing[0].slice(0, 120)}` }, 400);
  }
  const files = await Promise.all(attachments.map(async (a: any) => ({ ...a, sha256: await sha256Hex(a.content) })));
  const days = Math.min(Math.max(Number(body.expires_days) || 14, 1), 60);
  const signing = {
    title: text('title'),
    short_name: text('short_name'),
    document_html: body.document_html as string,
    document_hash: await sha256Hex(body.document_html),
    from_name: text('from_name'),
    reply_to: text('reply_to').toLowerCase(),
    subject: text('subject'),
    intro_html: String(body.intro_html || ''),
    completion_note_html: String(body.completion_note_html || ''),
    consent_law: text('consent_law'),
    notify,
    attachments: files,
    expires_at: new Date(Date.now() + days * 86_400_000).toISOString(),
  };

  if (body.dry_run === true) {
    const row = { id: 'dry-run', ...signing };
    return json({
      dry_run: true,
      document_hash: signing.document_hash,
      invites: signers.map((s) => ({
        to: s.email,
        subject: signing.subject,
        html: inviteEmail(row, s, signers, `${SIGNING_PAGE}?token=preview-not-live`, s.email === signing.reply_to),
        attachments: attachments.map((a: any) => a.filename),
      })),
      completion: completionEmail(row, signers, `${VIEWER_PAGE}?doc=preview-not-live.html`),
      notify: notify && {
        to: notify.email,
        cc: signing.reply_to,
        subject: notify.subject,
        html: notify.html,
        filename: notify.filename,
        sample_pdf: toBase64(await buildSignedFormPdf({
          ...notify,
          signers: signers.map((s) => ({ role: s.role, name: s.name, signed_at: null, signature_data: null })),
        })),
      },
    });
  }

  const { data: created, error } = await db.from('document_signings').insert({ ...signing, created_by: caller }).select('*').single();
  if (error) throw error;
  const { error: signersError } = await db.from('document_signers').insert(signers.map((s) => ({ ...s, signing_id: created.id })));
  if (signersError) {
    await db.from('document_signings').update({ status: 'void' }).eq('id', created.id);
    throw signersError;
  }

  const results = [];
  for (const s of signers) results.push(await invite(db, created, s, signers));
  return json({ success: results.every((r) => r.sent), signing_id: created.id, expires_at: created.expires_at, invites: results });
}

async function invite(db: any, signing: any, signer: any, signers: any[]) {
  const url = `${SIGNING_PAGE}?token=${signer.token}`;
  try {
    const isSender = signer.email === signing.reply_to;
    await sendEmail(signing, signer.email, signing.subject, inviteEmail(signing, signer, signers, url, isSender),
      { attachments: signing.attachments });
    await db.from('document_signers').update({ invited_at: new Date().toISOString() }).eq('token', signer.token);
    return { email: signer.email, sent: true };
  } catch (e) {
    console.error('invite failed:', signer.email, e);
    return { email: signer.email, sent: false, error: e instanceof Error ? e.message : 'send failed' };
  }
}

async function resend(db: any, signingId: string, body: any) {
  const { data: signing, error } = await db.from('document_signings').select('*').eq('id', signingId).single();
  if (error) throw error;
  if (signing.status !== 'sent' || new Date(signing.expires_at) < new Date()) return json({ error: 'This signing is no longer open' }, 409);
  const signers = await allSigners(db, signingId);
  const email = String(body.email || '').trim().toLowerCase();
  const signer = signers.find((s: any) => s.email === email);
  if (!signer || signer.signed_at) return json({ error: 'No unsigned signer with that email' }, 404);
  return json(await invite(db, signing, signer, signers));
}

async function status(db: any, signingId: string) {
  const { data: signing, error } = await db.from('document_signings')
    .select('id,title,status,created_at,expires_at,completed_at,executed_url,completion_emailed_at,notify_emailed_at').eq('id', signingId).single();
  if (error) throw error;
  const signers = await allSigners(db, signingId);
  return json({ ...signing, signers: signers.map((s: any) => ({ name: s.name, email: s.email, role: s.role, invited_at: s.invited_at, signed_at: s.signed_at })) });
}

// ── Helpers ─────────────────────────────────────────────────────────

async function sendEmail(
  signing: any,
  to: string,
  subject: string,
  html: string,
  options: { key?: string; attachments?: { filename: string; content: string }[]; cc?: string[] } = {},
) {
  const key = Deno.env.get('RESEND_API_KEY');
  if (!key) throw new Error('RESEND_API_KEY is not configured');
  const body = JSON.stringify({
    from: `${signing.from_name.replace(/["<>\r\n]/g, '')} <${SENDER_ADDRESS}>`,
    to: [to],
    ...(options.cc?.length ? { cc: options.cc } : {}),
    reply_to: signing.reply_to,
    subject,
    html,
    ...(options.attachments?.length
      ? { attachments: options.attachments.map((a) => ({ filename: a.filename, content: a.content })) }
      : {}),
  });
  for (let attempt = 1; ; attempt++) {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        ...(options.key ? { 'Idempotency-Key': options.key } : {}),
      },
      body,
      signal: AbortSignal.timeout(20_000),
    });
    if (res.ok) return;
    const detail = await res.json().catch(() => ({}));
    if (res.status === 429 && attempt < 4) {
      await new Promise((resolve) => setTimeout(resolve, attempt * 1200));
      continue;
    }
    throw new Error(escapeHtml(detail?.message || `email failed (${res.status})`));
  }
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeadersOpen, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}
