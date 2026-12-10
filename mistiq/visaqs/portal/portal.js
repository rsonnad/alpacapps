// Private applicant portal: Google sign-in, then everything comes from the
// mistiq-visa-portal edge function, which serves only the signed-in
// applicant's own data. Nothing personal is in this file or the page.
const FN = 'https://aphrrfprbixmhissnjfn.supabase.co/functions/v1/mistiq-visa-portal';
const sb = window.supabase.createClient(
  'https://aphrrfprbixmhissnjfn.supabase.co',
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImFwaHJyZnByYml4bWhpc3NuamZuIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Njk5MzA0MjUsImV4cCI6MjA4NTUwNjQyNX0.yYkdQIq97GQgxK7yT2OQEPi5Tt-a7gM45aF8xjSD6wk'
);
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_SIDE = 2200;
const OK_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf'];

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const bi = (th, en) => `${esc(th)}<span class="vq-en">${esc(en)}</span>`;

let session = null;
let data = null;
let loadedFor = null;

function showError(th, en) {
  $('pt-error').innerHTML = `${esc(th)}<span class="vq-en" style="display:block">${esc(en)}</span>`;
  $('pt-error').style.display = 'block';
}
function clearError() { $('pt-error').style.display = 'none'; }

async function call(action, extra = {}) {
  const { data: { session: s } } = await sb.auth.getSession();
  if (!s) throw Object.assign(new Error('sign_in_required'), { status: 401 });
  const res = await fetch(FN, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.access_token}` },
    body: JSON.stringify({ action, ...extra }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.error || 'error'), { status: res.status, body });
  return body;
}

function showGate(signedInEmail) {
  $('pt-app').hidden = true;
  $('pt-gate').hidden = false;
  $('pt-google').hidden = !!signedInEmail;
  $('pt-signout-gate').hidden = !signedInEmail;
  $('pt-gate-msg').innerHTML = signedInEmail
    ? bi(`บัญชี ${signedInEmail} ไม่มีสิทธิ์ดูหน้านี้ กรุณาออกจากระบบ แล้วเข้าสู่ระบบด้วยอีเมลที่ได้รับลิงก์นี้`,
         `${signedInEmail} doesn't have access to this page. Sign out, then sign in with the email this link was sent to.`)
    : bi('เข้าสู่ระบบด้วยบัญชี Google ของคุณ เพื่อดูข้อมูลและตอบคำถามที่เหลือ',
         'Sign in with your Google account to see your information and answer the remaining questions.');
}

async function load(s) {
  session = s;
  if (!s) { loadedFor = null; return showGate(null); }
  if (loadedFor === s.user.id) return;
  loadedFor = s.user.id;
  clearError();
  try {
    data = await call('get');
  } catch (e) {
    loadedFor = null;
    if (e.status === 403) return showGate(s.user.email);
    if (e.status === 401) return showGate(null);
    showGate(null);
    return showError('โหลดข้อมูลไม่สำเร็จ ลองใหม่อีกครั้ง', 'Could not load your information. Please try again.');
  }
  render();
}

function questionStatus(q) {
  return data.answers[q.id]?.value?.trim() ? 'done' : 'todo';
}

function render() {
  $('pt-gate').hidden = true;
  const app = $('pt-app');
  app.hidden = false;
  const open = data.open_questions;
  const todo = open.filter((q) => questionStatus(q) === 'todo').length;
  const filesByDoc = (id) => data.files.filter((f) => f.doc === id);
  const docMissing = (d) => d.id !== 'other' && (d.still_needed || !filesByDoc(d.id).length);
  const missingDocs = data.docs.filter(docMissing);

  app.innerHTML = `
    <div class="pt-bar">${esc(data.email)}${data.actor === 'owner' ? ' (owner view)' : ''} · <button type="button" id="pt-signout">ออกจากระบบ · Sign out</button></div>

    <div class="vq-intro" style="margin-bottom:20px">
      <p>สวัสดี ${esc(data.name)} หน้านี้เป็นข้อมูลของคุณเท่านั้น มีคำถามที่ยังต้องตอบอยู่ด้านบน ช่องสำหรับส่งรูปเอกสาร และคำตอบที่เคยส่งมาแล้วอยู่ด้านล่าง
        <span class="vq-en">This page is only for you: the questions still open are at the top, then a place to send document photos, and your earlier answers at the bottom.</span></p>
      <p>ตอบตามความจริง ข้อไหนไม่แน่ใจ บอกว่าไม่แน่ใจ ไม่ต้องใส่เลขที่เอกสารใดๆ
        <span class="vq-en">Answer truthfully. If you're not sure, say so. Don't type any document numbers.</span></p>
    </div>

    ${todo || missingDocs.length ? `<div class="pt-missing" id="pt-missing">
      <h2>ยังขาดอะไรบ้าง <span class="vq-en">Still missing</span></h2>
      ${todo ? `<p><b>คำถามที่ยังไม่ได้ตอบ ${todo} ข้อ</b> <span class="vq-en">${todo} question(s) not answered yet (below)</span></p>` : ''}
      ${missingDocs.length ? `<p><b>เอกสารที่ยังขาด ${missingDocs.length} รายการ</b> <span class="vq-en">${missingDocs.length} document(s) still needed:</span></p>
      <ul>${missingDocs.map((d) => `<li>${esc(d.th)}${d.note_th ? ` — ${esc(d.note_th)}` : ''}<span class="vq-en">${esc(d.en)}${d.note_en ? ` — ${esc(d.note_en)}` : ''}</span></li>`).join('')}</ul>` : ''}
    </div>` : `<div class="pt-missing pt-complete"><h2>ครบแล้ว ✓ <span class="vq-en">Everything received</span></h2></div>`}

    <form class="vq-section" id="pt-qs" novalidate>
      <h2>คำถามที่ยังต้องตอบ <span class="pt-status ${todo ? 'todo' : 'done'}" id="pt-todo">${todo ? `เหลือ ${todo} ข้อ` : 'ตอบครบแล้ว ✓'}</span>
        <span class="vq-en">Open questions</span></h2>
      ${data.actor === 'owner' && todo === open.length ? `<p class="pt-sent" style="background:#fff4e5">ยังไม่ได้ตอบในหน้านี้ <span class="vq-en">Owner view: none of these have been answered on the portal yet. Her earlier answers are at the bottom.</span></p>` : ''}
      ${open.map((q) => `
        <div class="vq-q" data-q="${esc(q.id)}">
          <label class="vq-label" for="pt-q-${esc(q.id)}"><span>${esc(q.th)}</span><span class="vq-en">${esc(q.en)}</span></label>
          ${q.type === 'text'
            ? `<input type="text" id="pt-q-${esc(q.id)}" name="${esc(q.id)}" value="${esc(data.answers[q.id]?.value || '')}">`
            : `<textarea id="pt-q-${esc(q.id)}" name="${esc(q.id)}" rows="3">${esc(data.answers[q.id]?.value || '')}</textarea>`}
          <div class="pt-saved" ${data.answers[q.id]?.value ? '' : 'hidden'}>✓ บันทึกแล้ว · Saved</div>
        </div>`).join('')}
      <div class="vq-actions" style="margin-top:22px">
        <button type="submit" class="vq-submit" id="pt-save">บันทึกคำตอบ · Save answers</button>
        <p class="vq-note" id="pt-save-msg">ตอบบางข้อแล้วกดบันทึกได้ กลับมาตอบที่เหลือทีหลังได้
          <span class="vq-en" style="display:block">You can answer some, save, and come back for the rest later.</span></p>
      </div>
    </form>

    <div class="vq-section">
      <h2>ส่งรูปเอกสาร <span class="vq-en">Document photos</span></h2>
      ${data.files.length ? `<p class="pt-sent">✓ ส่งมาแล้ว ${data.files.length} ไฟล์ <span class="vq-en">${data.files.length} file(s) already received, shown under each item below.</span></p>
      <div class="pt-files pt-all">${data.files.map(fileTile).join('')}</div>` : ''}
      <p class="vq-section-intro">ถ่ายให้ชัด เห็นตัวหนังสือครบ ส่งรูปหรือไฟล์ PDF ได้หลายไฟล์ต่อหัวข้อ
        <span class="vq-en" style="display:block">Make the text clear and complete. You can send several photos or PDFs per item.</span></p>
      ${data.docs.map((d) => `
        <div class="pt-doc" data-doc="${esc(d.id)}">
          <div class="pt-doc-head">
            <div class="pt-doc-name">${docMissing(d) ? '<span class="pt-status todo">ยังขาด · Missing</span> ' : (filesByDoc(d.id).length ? '✓ ' : '')}${bi(d.th, d.en)}${d.note_th ? `<div class="pt-doc-note">${bi(d.note_th, d.note_en || '')}</div>` : ''}</div>
            <label class="pt-up">📷 ส่ง · Add<input type="file" multiple accept="image/*,application/pdf" data-doc="${esc(d.id)}"></label>
          </div>
          <div class="pt-files">${filesByDoc(d.id).map(fileTile).join('')}</div>
        </div>`).join('')}
    </div>

    <h2 style="color:var(--mistiq-accent);font-size:1.25rem;margin:28px 0 10px">คำตอบที่ส่งมาแล้ว <span class="vq-en" style="display:block;font-size:1rem;font-weight:400">Your earlier answers</span></h2>
    ${data.forms.map((f, i) => formBlock(f, data.actor === 'owner' || i === data.forms.length - 1)).join('')}
  `;

  $('pt-signout').onclick = signOut;
  $('pt-qs').addEventListener('submit', saveAnswers);
  app.querySelectorAll('input[type=file]').forEach((el) => el.addEventListener('change', () => uploadFiles(el)));
}

function fileTile(f) {
  const inner = f.type.startsWith('image/') && !/hei[cf]/.test(f.type) && f.url
    ? `<img src="${esc(f.url)}" alt="${esc(f.filename)}" loading="lazy">`
    : `${f.type === 'application/pdf' ? '📄 PDF' : '📷'}<br>${esc(f.filename).slice(0, 24)}`;
  return f.url ? `<a class="pt-file" href="${esc(f.url)}" target="_blank" rel="noopener">${inner}</a>` : `<div class="pt-file">${inner}</div>`;
}

function formBlock(f, open = false) {
  const date = new Date(f.submitted_at).toLocaleDateString('th-TH', { dateStyle: 'medium' });
  let lastSection = null;
  const rows = f.answers.map((a) => {
    const head = a.section !== lastSection ? `<div class="pt-sec-h">${esc(a.section)}</div>` : '';
    lastSection = a.section;
    return `${head}<div class="pt-ans"><div class="q">${esc(a.q_th)} · ${esc(a.q_en)}</div><div class="a">${esc(a.answer)}</div></div>`;
  }).join('');
  return `<details class="pt-form"${open ? ' open' : ''}><summary>${esc(f.title_th)} · ${esc(f.title_en)} (${esc(date)})</summary>${rows}</details>`;
}

async function saveAnswers(e) {
  e.preventDefault();
  clearError();
  const btn = $('pt-save');
  const answers = {};
  for (const q of data.open_questions) answers[q.id] = $(`pt-q-${q.id}`).value.trim();
  btn.disabled = true;
  btn.textContent = 'กำลังบันทึก… · Saving…';
  try {
    await call('save_answers', { answers });
    const at = new Date().toISOString();
    for (const q of data.open_questions) {
      const v = answers[q.id];
      if (v) data.answers[q.id] = { value: v, at };
      else delete data.answers[q.id];
      document.querySelector(`[data-q="${q.id}"] .pt-saved`).hidden = !v;
    }
    const todo = data.open_questions.filter((q) => questionStatus(q) === 'todo').length;
    const badge = $('pt-todo');
    badge.className = `pt-status ${todo ? 'todo' : 'done'}`;
    badge.textContent = todo ? `เหลือ ${todo} ข้อ` : 'ตอบครบแล้ว ✓';
    $('pt-save-msg').innerHTML = `✓ บันทึกแล้ว ขอบคุณ<span class="vq-en" style="display:block">Saved. Thank you.</span>`;
  } catch (err) {
    if (err.status === 401) return showGate(null);
    showError('บันทึกไม่สำเร็จ ลองกดบันทึกอีกครั้ง', 'Saving failed. Please tap Save again.');
  } finally {
    btn.disabled = false;
    btn.textContent = 'บันทึกคำตอบ · Save answers';
  }
}

async function shrink(file, type) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(type) || file.size < 1.5 * 1024 * 1024) return { blob: file, type };
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
    return blob ? { blob, type: 'image/jpeg' } : { blob: file, type };
  } catch { return { blob: file, type }; }
}

function toBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1]);
    r.onerror = reject;
    r.readAsDataURL(blob);
  });
}

async function uploadFiles(input) {
  clearError();
  const doc = input.dataset.doc;
  const box = input.closest('.pt-doc').querySelector('.pt-files');
  const files = [...input.files];
  input.value = '';
  let failed = 0;
  for (const file of files) {
    const type = file.type || (/\.hei[cf]$/i.test(file.name) ? 'image/heic' : '');
    if (!OK_TYPES.includes(type)) { failed++; continue; }
    const tile = document.createElement('div');
    tile.className = 'pt-file';
    tile.innerHTML = `${esc(file.name).slice(0, 24)}<div class="pt-busy">กำลังส่ง…</div>`;
    box.appendChild(tile);
    try {
      const { blob, type: outType } = await shrink(file, type);
      if (blob.size > MAX_BYTES) throw new Error('too large');
      const filename = outType === type ? file.name : file.name.replace(/\.[^.]+$/, '') + '.jpg';
      let res = null;
      for (let attempt = 0; attempt < 2 && !res; attempt++) {
        res = await call('upload', { doc, filename, type: outType, data: await toBase64(blob) }).catch((e) => (e.status === 401 ? Promise.reject(e) : null));
      }
      if (!res) throw new Error('upload failed');
      data.files.push(res.file);
      tile.outerHTML = fileTile(res.file);
    } catch (err) {
      if (err.status === 401) return showGate(null);
      failed++;
      tile.querySelector('.pt-busy').textContent = 'ไม่สำเร็จ';
    }
  }
  // Redraw so the "Still missing" box and badges update, keeping any typed answers.
  const typed = {};
  for (const q of data.open_questions) { const el = $(`pt-q-${q.id}`); if (el) typed[q.id] = el.value; }
  const y = window.scrollY;
  render();
  for (const [id, v] of Object.entries(typed)) { const el = $(`pt-q-${id}`); if (el) el.value = v; }
  window.scrollTo(0, y);
  if (failed) showError(`ส่งไม่สำเร็จ ${failed} ไฟล์ ลองใหม่ หรือส่งทาง WhatsApp (ส่งได้เฉพาะรูปหรือ PDF ไม่เกิน 8 MB)`,
    `${failed} file(s) failed. Try again, or send on WhatsApp (photos or PDFs up to 8 MB only).`);
}

async function signOut() {
  await sb.auth.signOut();
  loadedFor = null;
  data = null;
  showGate(null);
}

$('pt-google').onclick = async () => {
  $('pt-google').disabled = true;
  const { error } = await sb.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: location.href.split('#')[0].split('?')[0], queryParams: { prompt: 'select_account' } },
  });
  $('pt-google').disabled = false;
  if (error) showError('เข้าสู่ระบบไม่สำเร็จ', error.message);
};
$('pt-signout-gate').onclick = signOut;

sb.auth.getSession().then(({ data: { session: s } }) => load(s));
sb.auth.onAuthStateChange((event, s) => {
  if (event === 'SIGNED_IN') load(s);
  if (event === 'SIGNED_OUT') { loadedFor = null; showGate(null); }
});
