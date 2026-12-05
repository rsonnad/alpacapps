// Document photo upload for the Mistiq US-visit questionnaire.
// Each file is sent on its own (images shrunk first) to the mistiq-apply
// edge function, which stores it privately in R2 and emails it to the owner.
const EDGE_FN = 'https://aphrrfprbixmhissnjfn.supabase.co/functions/v1/mistiq-apply';
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_SIDE = 2200;
const OK_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf'];

const $ = (id) => document.getElementById(id);
const nameEl = $('ph-name'), filesEl = $('ph-files'), listEl = $('ph-list'), noteEl = $('ph-note');
const sendBtn = $('ph-send'), statusEl = $('ph-status'), errEl = $('ph-error');
let items = []; // { file, el, done }

nameEl.value = localStorage.getItem('mistiq-visaqs-photos-name') || '';
nameEl.addEventListener('input', () => { localStorage.setItem('mistiq-visaqs-photos-name', nameEl.value); refresh(); });

function refresh() {
  const pending = items.filter((i) => !i.done).length;
  sendBtn.disabled = pending === 0 || !nameEl.value.trim();
  sendBtn.textContent = pending ? `ส่ง ${pending} ไฟล์ · Send ${pending} file${pending > 1 ? 's' : ''}` : 'ส่งรูป · Send';
}

function showError(th, en) {
  errEl.innerHTML = `${th}<span class="vq-en" style="display:block">${en}</span>`;
  errEl.style.display = 'block';
  errEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

filesEl.addEventListener('change', () => {
  errEl.style.display = 'none';
  for (const file of filesEl.files) {
    const type = file.type || (/\.hei[cf]$/i.test(file.name) ? 'image/heic' : '');
    if (!OK_TYPES.includes(type)) { showError(`ไฟล์ ${file.name} ไม่รองรับ ส่งได้เฉพาะรูปหรือ PDF`, `${file.name} is not supported. Send photos or PDFs only.`); continue; }
    const el = document.createElement('div');
    el.className = 'ph-item';
    if (type.startsWith('image/') && !/hei[cf]/.test(type)) {
      const img = document.createElement('img'); img.src = URL.createObjectURL(file); img.alt = ''; el.appendChild(img);
    } else el.append(type === 'application/pdf' ? '📄 PDF' : '📷 ' + file.name);
    const rm = document.createElement('button'); rm.type = 'button'; rm.textContent = '×'; rm.setAttribute('aria-label', 'remove');
    const item = { file, type, el, done: false };
    rm.onclick = () => { items = items.filter((i) => i !== item); el.remove(); refresh(); };
    el.appendChild(rm);
    listEl.appendChild(el);
    items.push(item);
  }
  filesEl.value = '';
  refresh();
});

async function shrink(file, type) {
  // Big JPEG/PNG/WebP photos are re-encoded as JPEG; anything else goes as is.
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

function setState(item, cls, text) {
  item.el.classList.remove('ph-done', 'ph-fail');
  if (cls) item.el.classList.add(cls);
  let s = item.el.querySelector('.ph-state');
  if (!s) { s = document.createElement('div'); s.className = 'ph-state'; item.el.appendChild(s); }
  s.textContent = text;
}

sendBtn.addEventListener('click', async () => {
  errEl.style.display = 'none';
  const name = nameEl.value.trim();
  if (!name) { showError('กรุณาใส่ชื่อ', 'Please enter your name.'); nameEl.focus(); return; }
  const todo = items.filter((i) => !i.done);
  if (!todo.length) return;
  sendBtn.disabled = true;
  const batch = crypto.randomUUID();
  let ok = 0, failed = 0;
  for (let n = 0; n < todo.length; n++) {
    const item = todo[n];
    statusEl.textContent = `กำลังส่ง ${n + 1} / ${todo.length} · Sending ${n + 1} of ${todo.length}…`;
    setState(item, '', '…');
    try {
      const { blob, type } = await shrink(item.file, item.type);
      if (blob.size > MAX_BYTES) throw new Error('too large');
      const data = await toBase64(blob);
      let res;
      for (let attempt = 0; attempt < 2; attempt++) {
        res = await fetch(EDGE_FN, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'visa_photo', batch, name, note: n === 0 ? noteEl.value.trim() : '', index: n + 1, total: todo.length, filename: type === item.type ? item.file.name : item.file.name.replace(/\.[^.]+$/, '') + '.jpg', type, data }),
        }).catch(() => null);
        if (res && res.ok) break;
      }
      if (!res || !res.ok) throw new Error('upload failed');
      item.done = true; ok++;
      setState(item, 'ph-done', '✓');
    } catch (e) {
      failed++;
      setState(item, 'ph-fail', e.message === 'too large' ? 'ใหญ่เกิน' : 'ไม่สำเร็จ');
    }
  }
  statusEl.textContent = '';
  refresh();
  if (failed) {
    showError(`ส่งสำเร็จ ${ok} ไฟล์ ไม่สำเร็จ ${failed} ไฟล์ กดส่งอีกครั้ง หรือส่งไฟล์นั้นทาง WhatsApp`,
      `${ok} sent, ${failed} failed. Tap Send again, or send that file on WhatsApp.`);
    return;
  }
  $('ph-form').style.display = 'none';
  $('ph-success-count').innerHTML = `ส่งแล้ว ${ok} ไฟล์<span class="vq-en" style="display:block">${ok} file${ok > 1 ? 's' : ''} received.</span>`;
  $('ph-success').style.display = 'block';
  window.scrollTo({ top: 0, behavior: 'smooth' });
});

$('ph-more').addEventListener('click', () => {
  items = []; listEl.innerHTML = ''; noteEl.value = '';
  $('ph-success').style.display = 'none';
  $('ph-form').style.display = '';
  refresh();
});

fetch(EDGE_FN, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ action: 'track', event_type: 'pageview', page: 'visaqs-photos', language: 'th', referrer: document.referrer || null }),
}).catch(() => {});
