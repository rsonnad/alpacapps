/**
 * Clock-in location: no location, no check-in.
 *
 * Every call asks the browser for a FRESH position (maximumAge 0), so every
 * check-in attempt re-triggers the permission prompt when the browser allows it.
 * There is no skip and no remembered dismissal. Used by associates/worktracking.js.
 * The database enforces the same rule (trg_time_entries_clock_in_location).
 */

export const CLOCK_IN_GEO_OPTIONS = { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 };

/** Plain how-to-allow text for the device the associate is on. */
export function locationHelpText(reason, userAgent = (typeof navigator !== 'undefined' ? navigator.userAgent : '')) {
  const ua = userAgent || '';
  const ios = /iPhone|iPad|iPod/i.test(ua);
  const android = /Android/i.test(ua);
  if (reason === 'denied') {
    if (ios) return 'On iPhone: Settings → Privacy & Security → Location Services → turn it on, then set Safari Websites (or your browser) to "While Using". Then reload this page and tap Clock In.';
    if (android) return 'On Android: tap the lock icon next to the web address → Permissions → Location → Allow. Also make sure Location is on in your phone\'s quick settings. Then tap Clock In.';
    return 'Click the lock icon next to the web address, set Location to Allow, reload the page, and click Clock In.';
  }
  if (reason === 'unsupported') return 'This browser cannot share your location. Open the time clock in Safari or Chrome on your phone.';
  if (reason === 'timeout') return 'We could not get a location fix in time. Make sure Location is on, step near a window or outside, and tap Clock In again.';
  return 'Make sure Location (GPS) is turned on for your phone and this browser, then tap Clock In again.';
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
