/**
 * Clock-in location: no location, no check-in.
 *
 * requireClockInLocation() asks for a FRESH position (maximumAge 0), so every
 * check-in attempt re-triggers the permission prompt when the browser allows it.
 * There is no skip and no remembered dismissal. Used by associates/worktracking.js.
 * The database enforces the same rule (trg_time_entries_clock_in_location).
 */

export const CLOCK_IN_GEO_OPTIONS = { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 };

/**
 * Step-by-step "turn location back on" instructions for the associate's device.
 * Browsers never re-show the permission prompt after a hard deny, so for 'denied'
 * these are settings steps, not a button.
 */
export function locationHelpSteps(reason, userAgent = (typeof navigator !== 'undefined' ? navigator.userAgent : '')) {
  const ua = userAgent || '';
  const ios = /iPhone|iPad|iPod/i.test(ua);
  const android = /Android/i.test(ua);
  if (reason === 'denied') {
    if (ios) return [
      'iPhone/iPad: open the Settings app → Privacy & Security → Location Services → make sure it is ON.',
      'In the same list tap Safari Websites (or Chrome) → choose "While Using the App" or "Ask Next Time".',
      'Then Settings → Apps → Safari → Location → "Ask" or "Allow".',
      'Come back to this page. It checks again by itself — if Clock In stays grey, tap "Check again" (or reload).',
    ];
    if (android) return [
      'Android (Chrome): tap the icon left of the web address (lock / sliders) → Permissions → Location → Allow.',
      'Or Chrome ⋮ menu → Settings → Site settings → Location → find this site → Allow.',
      'Make sure Location is ON in your phone\'s quick settings (swipe down from the top).',
      'Come back to this page. It checks again by itself — if Clock In stays grey, tap "Check again".',
    ];
    return [
      'Computer: click the icon left of the web address (lock / sliders) → Location → Allow.',
      'Safari on Mac: Safari menu → Settings → Websites → Location → set this site to Allow.',
      'Make sure location is on for your computer (Mac: System Settings → Privacy & Security → Location Services).',
      'Come back to this page. It checks again by itself — if Clock In stays grey, click "Check again" (or reload).',
    ];
  }
  if (reason === 'dismissed') return ['You closed the location request without answering. Tap "Check again" and choose Allow.'];
  if (reason === 'prompt') return ['Your browser is asking to use your location — choose Allow.'];
  if (reason === 'unsupported') return ['This browser cannot share your location. Open the time clock in Safari or Chrome on your phone.'];
  if (reason === 'timeout') return ['We could not get a location fix in time. Make sure Location is on, step near a window or outside, and tap "Check again".'];
  return ['Make sure Location (GPS) is turned on for your phone and this browser, then tap "Check again".'];
}

/** Plain how-to-allow text for the device the associate is on (steps joined). */
export function locationHelpText(reason, userAgent) {
  return locationHelpSteps(reason, userAgent).join(' ');
}

/**
 * @returns {Promise<{ok:true, lat:number, lng:number, accuracy:number|null} | {ok:false, reason:'denied'|'unavailable'|'timeout'|'unsupported', message:string, help:string}>}
 */
export function requireClockInLocation(geolocation = (typeof navigator !== 'undefined' ? navigator.geolocation : undefined), options = CLOCK_IN_GEO_OPTIONS) {
  const fail = (reason) => ({
    ok: false,
    reason,
    message: 'Location is required to clock in.',
    help: locationHelpText(reason),
  });
  return new Promise((resolve) => {
    if (!geolocation || typeof geolocation.getCurrentPosition !== 'function') { resolve(fail('unsupported')); return; }
    let settled = false;
    const done = (v) => { if (!settled) { settled = true; resolve(v); } };
    // Some browsers never call back when the prompt is ignored; time out ourselves too.
    const timer = setTimeout(() => done(fail('timeout')), (options.timeout || 15000) + 5000);
    try {
      geolocation.getCurrentPosition(
        (pos) => {
          clearTimeout(timer);
          const { latitude: lat, longitude: lng, accuracy } = pos.coords || {};
          if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) { done(fail('unavailable')); return; }
          done({ ok: true, lat, lng, accuracy: Number.isFinite(accuracy) ? accuracy : null });
        },
        (err) => {
          clearTimeout(timer);
          done(fail(err?.code === 1 ? 'denied' : err?.code === 3 ? 'timeout' : 'unavailable'));
        },
        options,
      );
    } catch (_) {
      clearTimeout(timer);
      done(fail('unavailable'));
    }
  });
}

// ---------------------------------------------------------------------------
// Clock-in location gate: ask on arrival, verify enabled, keep re-checking.
// ---------------------------------------------------------------------------

/** A position fix older than this no longer enables Clock In. */
export const GATE_FRESH_MS = 5 * 60 * 1000;
/** While ready and visible, refresh the fix this often so it stays fresh. */
export const GATE_REFRESH_MS = 2 * 60 * 1000;

/**
 * Tracks whether location is enabled AND a fresh fix exists, for the clock-in screen.
 *
 * status:
 *   'checking'    – asking the browser right now (button blocked)
 *   'prompt'      – permission not answered yet (button blocked)
 *   'dismissed'   – prompt closed without answering; "Check again" re-asks
 *   'denied'      – hard deny; only the device settings can undo it
 *   'unavailable' – permission ok but no fix (GPS off / no signal / timeout)
 *   'unsupported' – no geolocation API
 *   'ready'       – fresh fix in hand; Clock In may be enabled
 *
 * `ready` is the ONLY status in which canClockIn() is true. The tap itself still
 * takes a brand-new fix (requireClockInLocation); this gate only decides whether
 * the button is available. The DB trigger stays the backstop.
 */
export function createClockInLocationGate({
  geolocation = (typeof navigator !== 'undefined' ? navigator.geolocation : undefined),
  permissions = (typeof navigator !== 'undefined' ? navigator.permissions : undefined),
  win = (typeof window !== 'undefined' ? window : undefined),
  doc = (typeof document !== 'undefined' ? document : undefined),
  now = () => Date.now(),
  onChange = () => {},
  freshMs = GATE_FRESH_MS,
  refreshMs = GATE_REFRESH_MS,
  geoOptions = CLOCK_IN_GEO_OPTIONS,
} = {}) {
  const state = { status: 'checking', permission: 'unknown', fix: null, reason: null, requests: 0 };
  let permStatus = null;
  let active = false;
  let inFlight = null;
  let refreshTimer = null;
  let staleTimer = null;
  const emit = () => { try { onChange(snapshot()); } catch (e) { console.warn('[location-gate] onChange failed', e); } };
  const snapshot = () => ({ ...state, canClockIn: canClockIn() });

  function canClockIn() {
    return state.status === 'ready' && !!state.fix && (now() - state.fix.at) <= freshMs;
  }

  function set(patch) { Object.assign(state, patch); emit(); }

  async function readPermission() {
    if (!permissions || typeof permissions.query !== 'function') return 'unknown';
    try {
      if (!permStatus) {
        permStatus = await permissions.query({ name: 'geolocation' });
        // Fires when the user flips it in the browser's site settings (where supported).
        const handler = () => { if (active) check(); };
        if (typeof permStatus.addEventListener === 'function') permStatus.addEventListener('change', handler);
        else permStatus.onchange = handler;
      }
      return permStatus.state || 'unknown';
    } catch (_) {
      return 'unknown';
    }
  }

  function requestFix() {
    state.requests += 1;
    return requireClockInLocation(geolocation, geoOptions);
  }

  function scheduleTimers() {
    clearTimeout(refreshTimer); clearTimeout(staleTimer);
    if (!active || state.status !== 'ready') return;
    // Disable the button the moment the fix goes stale, then refresh it.
    staleTimer = setTimeout(() => { if (active && !canClockIn()) { set({ status: 'checking' }); check(); } }, freshMs + 50);
    refreshTimer = setTimeout(() => { if (active && isVisible()) check(); }, refreshMs);
  }

  function isVisible() { return !doc || doc.visibilityState !== 'hidden'; }

  /** Re-read the permission and (unless hard-denied) try for a fresh fix. */
  function check() {
    if (!active) return Promise.resolve(snapshot());
    if (inFlight) return inFlight;
    inFlight = (async () => {
      if (!geolocation || typeof geolocation.getCurrentPosition !== 'function') {
        set({ status: 'unsupported', reason: 'unsupported', fix: null });
        return snapshot();
      }
      const permission = await readPermission();
      if (permission === 'denied') {
        // A hard deny: browsers will not show the prompt again. Don't pretend to re-ask.
        set({ permission, status: 'denied', reason: 'denied', fix: null });
        return snapshot();
      }
      // Keep a still-fresh fix (and the enabled button) while a refresh runs.
      const keep = canClockIn();
      set({ permission, status: keep ? 'ready' : (permission === 'prompt' ? 'prompt' : 'checking') });
      const r = await requestFix();
      if (!active) return snapshot();
      if (r.ok) {
        set({ permission: 'granted', status: 'ready', reason: null, fix: { lat: r.lat, lng: r.lng, accuracy: r.accuracy, at: now() } });
      } else if (r.reason === 'denied') {
        // Code 1 with the permission still 'prompt' = the prompt was dismissed, not denied.
        const after = await readPermission();
        if (after === 'prompt') set({ permission: after, status: 'dismissed', reason: 'dismissed', fix: null });
        else set({ permission: after === 'unknown' ? 'denied' : after, status: 'denied', reason: 'denied', fix: null });
      } else if (r.reason === 'timeout' && (await readPermission()) === 'prompt') {
        // Prompt still open / unanswered: keep waiting. permStatus 'change' re-checks on answer.
        set({ permission: 'prompt', status: 'prompt', reason: 'prompt', fix: null });
      } else if (keep && canClockIn()) {
        // A background refresh failed but the earlier fix is still fresh — stay ready.
      } else {
        set({ status: r.reason === 'unsupported' ? 'unsupported' : 'unavailable', reason: r.reason, fix: null });
      }
      return snapshot();
    })().finally(() => { inFlight = null; scheduleTimers(); });
    return inFlight;
  }

  const onVisible = () => { if (active && isVisible()) check(); };

  return {
    /** Begin: ask right away (the associate is asked on arrival) and watch for changes. */
    start() {
      if (active) return check();
      active = true;
      doc?.addEventListener?.('visibilitychange', onVisible);
      win?.addEventListener?.('focus', onVisible);
      win?.addEventListener?.('pageshow', onVisible);
      return check();
    },
    /** Stop watching (e.g. while clocked in). */
    stop() {
      active = false;
      clearTimeout(refreshTimer); clearTimeout(staleTimer);
      doc?.removeEventListener?.('visibilitychange', onVisible);
      win?.removeEventListener?.('focus', onVisible);
      win?.removeEventListener?.('pageshow', onVisible);
    },
    /** Manual "Check again". */
    check,
    /** Record a fix the tap itself obtained (or a failure it hit). */
    recordTapResult(r) {
      if (r.ok) set({ permission: 'granted', status: 'ready', reason: null, fix: { lat: r.lat, lng: r.lng, accuracy: r.accuracy, at: now() } });
      else if (r.reason === 'denied') { set({ status: 'denied', reason: 'denied', fix: null }); check(); }
      else set({ status: r.reason === 'unsupported' ? 'unsupported' : 'unavailable', reason: r.reason, fix: null });
    },
    canClockIn,
    get state() { return snapshot(); },
    get active() { return active; },
  };
}

/**
 * Clock-out location: asked the same way, but NEVER blocks clock-out.
 * Resolves within ~timeout+5 s even if the browser never answers an open prompt
 * (the geolocation timeout does not start until permission is granted).
 * @returns {Promise<{ok:true,lat:number,lng:number}|{ok:false,reason:string}>}
 */
export async function getClockOutLocation(geolocation = (typeof navigator !== 'undefined' ? navigator.geolocation : undefined)) {
  const r = await requireClockInLocation(geolocation, { enableHighAccuracy: true, timeout: 8000, maximumAge: 30000 });
  return r.ok ? { lat: r.lat, lng: r.lng, ok: true } : { ok: false, reason: r.reason };
}
