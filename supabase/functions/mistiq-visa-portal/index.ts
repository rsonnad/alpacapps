// Private portal for a US-visit applicant (/mistiq/visaqs/portal/).
// The applicant signs in with Google; this function checks the signed-in
// email against the applicant's profile and serves only that applicant's
// data from the private Storage bucket `mistiq-visa-portal` (no public
// access, no RLS policies: only this function's service role can read it).
//
// Bucket layout, per applicant slug:
//   <slug>/profile.json   who may sign in, earlier answers, open questions, document list
//   <slug>/state.json     latest portal answers and the list of uploaded files
//   <slug>/answers/<ts>.json   every save, kept (append only)
//   <slug>/files/<ts>-<n>.<ext> uploaded photos and PDFs
// None of the applicant's details live in this source file.
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { getCorsHeaders } from '../_shared/api-helpers.ts'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY')
const BUCKET = 'mistiq-visa-portal'
const INDEX_KEY = 'index.json' // { "<email>": "<slug>" }
const OWNER_EMAIL = 'rahulioson@gmail.com'
const MAX_BYTES = 8 * 1024 * 1024
const FILE_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
  'image/heic': 'heic', 'image/heif': 'heif', 'application/pdf': 'pdf',
}

type Json = Record<string, any>

serve(async (req) => {
  const cors = getCorsHeaders(req)
  const reply = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })

  try {
    const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } })

    // --- Who is calling? Fail closed at every step. ---
    const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '')
    if (!token) return reply({ error: 'sign_in_required' }, 401)
    const { data: { user }, error: userErr } = await admin.auth.getUser(token)
    if (userErr || !user?.email) return reply({ error: 'sign_in_required' }, 401)
    const email = user.email.toLowerCase()
    const viaGoogle = (user.identities || []).some((i: Json) => i.provider === 'google')
    if (!user.email_confirmed_at && !viaGoogle) return reply({ error: 'email_not_confirmed' }, 403)

    const index = await readJson(admin, INDEX_KEY) as Record<string, string> | null
    const body = await req.json().catch(() => ({}))
    const isOwner = email === OWNER_EMAIL
    // The owner may open any applicant (to review); an applicant only their own.
    const slug = isOwner
      ? String(body.applicant || Object.values(index || {})[0] || '')
      : (index?.[email] || '')
    if (!slug || !/^[a-z0-9-]{1,40}$/.test(slug)) return reply({ error: 'no_access', email }, 403)
    const profile = await readJson(admin, `${slug}/profile.json`)
    if (!profile) return reply({ error: 'no_access', email }, 403)
    if (!isOwner && !(profile.emails || []).map((e: string) => e.toLowerCase()).includes(email)) {
      return reply({ error: 'no_access', email }, 403)
    }
    const state: Json = (await readJson(admin, `${slug}/state.json`)) || { answers: {}, files: [] }
    const actor = isOwner ? 'owner' : 'applicant'

    // --- GET: everything the page shows ---
    if (body.action === 'get') {
      const files = await Promise.all((state.files || []).map(async (f: Json) => {
        const { data } = await admin.storage.from(BUCKET).createSignedUrl(f.key, 3600)
        return { ...f, url: data?.signedUrl || null }
      }))
      return reply({
        email, actor,
        name: profile.name,
        open_questions: profile.open_questions || [],
        docs: profile.docs || [],
        forms: profile.forms || [],
        answers: state.answers || {},
        files,
      })
    }

    // --- SAVE_ANSWERS: append a record, update latest values, tell the owner ---
    if (body.action === 'save_answers') {
      const allowed = new Set((profile.open_questions || []).map((q: Json) => q.id))
      const incoming = body.answers && typeof body.answers === 'object' ? body.answers : {}
      const changed: Json = {}
      for (const [id, v] of Object.entries(incoming)) {
        if (!allowed.has(id)) continue
        const value = String(v ?? '').slice(0, 6000)
        if ((state.answers?.[id]?.value || '') === value) continue
        changed[id] = value
      }
      if (Object.keys(changed).length === 0) return reply({ ok: true, changed: 0 })
      const at = new Date().toISOString()
      await writeJson(admin, `${slug}/answers/${at.replace(/[:.]/g, '-')}.json`, { at, by: email, answers: changed })
      state.answers = state.answers || {}
      for (const [id, value] of Object.entries(changed)) state.answers[id] = { value, at, by: actor }
      await writeJson(admin, `${slug}/state.json`, state)
      if (!isOwner) {
        const qs = new Map((profile.open_questions || []).map((q: Json) => [q.id, q]))
        await notify(`US visit portal — ${profile.name} answered ${Object.keys(changed).length} question(s)`,
          Object.entries(changed).map(([id, value]) => {
            const q: Json = qs.get(id) || {}
            return `<div style="margin-bottom:14px"><div style="font-size:12px;font-weight:700;color:#8b7355">${esc(q.en || id)}</div>
              <div style="font-size:11px;color:#9a8b78">${esc(q.th || '')}</div>
              <div style="font-size:15px;white-space:pre-wrap">${esc(String(value))}</div></div>`
          }).join(''))
      }
      return reply({ ok: true, changed: Object.keys(changed).length })
    }

    // --- UPLOAD: one photo or PDF into the applicant's folder ---
    if (body.action === 'upload') {
      const type = String(body.type || '')
      const ext = FILE_TYPES[type]
      if (!ext) return reply({ error: 'unsupported file type' }, 400)
      let bytes: Uint8Array
      try { bytes = Uint8Array.from(atob(String(body.data || '')), (c) => c.charCodeAt(0)) }
      catch { return reply({ error: 'bad file data' }, 400) }
      if (bytes.length === 0 || bytes.length > MAX_BYTES) return reply({ error: 'file too large' }, 400)
      const docIds = new Set((profile.docs || []).map((d: Json) => d.id))
      const doc = docIds.has(body.doc) ? String(body.doc) : 'other'
      const filename = String(body.filename || `file.${ext}`).slice(0, 120).replace(/[^\p{L}\p{N}._ -]/gu, '_')
      const at = new Date().toISOString()
      const key = `${slug}/files/${at.replace(/[:.]/g, '-')}-${crypto.randomUUID().slice(0, 8)}.${ext}`
      const { error: upErr } = await admin.storage.from(BUCKET).upload(key, bytes, { contentType: type })
      if (upErr) throw upErr
      // Re-read state just before writing, so parallel uploads don't drop each other.
      const fresh: Json = (await readJson(admin, `${slug}/state.json`)) || { answers: {}, files: [] }
      fresh.files = [...(fresh.files || []), { key, doc, filename, type, size: bytes.length, at, by: actor }]
      await writeJson(admin, `${slug}/state.json`, fresh)
      if (!isOwner) {
        const docName = (profile.docs || []).find((d: Json) => d.id === doc)?.en || 'Other'
        await notify(`US visit portal — ${profile.name} uploaded a file (${docName})`,
          `<p><b>${esc(docName)}</b>: ${esc(filename)}</p><p style="font-size:12px;color:#6b6b6b">Stored privately: ${BUCKET}/${esc(key)}</p>`,
          [{ filename, content: String(body.data) }])
      }
      const { data: signed } = await admin.storage.from(BUCKET).createSignedUrl(key, 3600)
      return reply({ ok: true, file: { key, doc, filename, type, at, url: signed?.signedUrl || null } })
    }

    return reply({ error: 'unknown action' }, 400)
  } catch (err) {
    console.error('mistiq-visa-portal error:', err)
    return reply({ error: 'server_error' }, 500)
  }
})

async function readJson(admin: any, key: string): Promise<Json | null> {
  const { data, error } = await admin.storage.from(BUCKET).download(key)
  if (error || !data) return null
  try { return JSON.parse(await data.text()) } catch { return null }
}

async function writeJson(admin: any, key: string, value: unknown) {
  const { error } = await admin.storage.from(BUCKET).upload(key,
    new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }), { upsert: true, contentType: 'application/json' })
  if (error) throw error
}

async function notify(subject: string, html: string, attachments?: Json[]) {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: 'Mistique Journey <noreply@alpacaplayhouse.com>',
      to: [OWNER_EMAIL],
      subject: subject.slice(0, 150),
      html: `<div style="font-family:Arial,sans-serif;color:#3d3d3d;max-width:640px">${html}
        <p style="font-size:12px;color:#6b6b6b">Portal: https://alpacaplayhouse.com/mistiq/visaqs/portal/</p></div>`,
      ...(attachments ? { attachments } : {}),
    }),
  })
  // The data is already saved; a failed email is logged, not fatal.
  if (!res.ok) console.error('portal Resend error:', await res.text())
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))
}
