// Share button helper: on phones/tablets opens the native share sheet; on
// desktop copies the link and shows a small "Copied" bubble that fades away.
// Used by rentals/app.js and staff/spaces.js (the space detail share button).

const STYLE_ID = 'share-link-style';

function injectStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .share-copied-bubble {
      position: fixed;
      z-index: 10000;
      transform: translate(-50%, 0);
      background: #2d2a26;
      color: #fff;
      font: 600 12px/1 'DM Sans', system-ui, sans-serif;
      padding: 6px 10px;
      border-radius: 6px;
      pointer-events: none;
      white-space: nowrap;
      opacity: 1;
      transition: opacity 0.6s ease, transform 0.6s ease;
    }
    .share-copied-bubble.fading {
      opacity: 0;
      transform: translate(-50%, -6px);
    }
  `;
  document.head.appendChild(style);
}

function showCopiedBubble(btn, text) {
  injectStyle();
  const rect = btn.getBoundingClientRect();
  const bubble = document.createElement('div');
  bubble.className = 'share-copied-bubble';
  bubble.setAttribute('role', 'status');
  bubble.textContent = text;
  bubble.style.left = `${rect.left + rect.width / 2}px`;
  bubble.style.top = `${rect.bottom + 6}px`;
  document.body.appendChild(bubble);
  setTimeout(() => bubble.classList.add('fading'), 900);
  setTimeout(() => bubble.remove(), 1600);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (e) {
    // Fallback for browsers/contexts without the async clipboard API
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (_) { ok = false; }
    ta.remove();
    return ok;
  }
}

export async function shareOrCopyLink(btn, url, title) {
  const isTouch = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
  if (isTouch && navigator.share) {
    try {
      await navigator.share({ title, url });
      return;
    } catch (e) {
      if (e && e.name === 'AbortError') return; // user closed the share sheet
      // any other failure: fall through to copying
    }
  }
  const ok = await copyText(url);
  showCopiedBubble(btn, ok ? 'Copied' : 'Copy failed');
  if (ok) {
    btn.classList.add('copied');
    setTimeout(() => btn.classList.remove('copied'), 1600);
  }
}
