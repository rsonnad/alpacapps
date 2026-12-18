/**
 * Tesla Vehicle Data Poller
 *
 * Budget-paced location history (2026-12-03):
 * - One cycle every POLL_INTERVAL_MS (15 min). Each cycle makes ONE vehicles-list
 *   call per account, which reports every car's online/asleep/offline state
 *   without waking anything.
 * - TESLA_TRACKED_VEHICLES (default Casper, Sloop, Brisa Branca) get a history
 *   row in testel (Cloudflare D1) EVERY cycle:
 *     location_source = 'observed'   fresh vehicle_data fetched this cycle
 *                     = 'carried'    car is asleep/offline; last fix carried forward
 *                                    (a sleeping car cannot move)
 *                     = 'unverified' car is awake but was not fetched this cycle,
 *                                    so it may have moved since location_fix_at
 *   Carried/unverified rows cost no API call.
 * - TESLA_PRIORITY_VEHICLES (default Brisa Branca, 2026-12-18) are tracked cars
 *   fetched EVERY cycle while Tesla reports them online, from their own explicit
 *   monthly allowance (TESLA_PRIORITY_DATA_BUDGET, spread evenly per Chicago day,
 *   unused days roll forward). The one exception: right after a fetch shows the
 *   car parked, the next fetch waits PRIORITY_PARKED_RECHECK_MS (30 min) so a
 *   parked car can fall asleep. When the day's allowance is used up the car falls
 *   back to normal tracked behaviour on the shared pool. Priority fetches are
 *   tagged metadata.priority=true in api_usage_log and excluded from the shared
 *   pacing below, so the other cars keep their cadence.
 * - Every history row carries site_status ('on_site' | 'off_site') from its
 *   latitude/longitude vs the Playhouse geofence (SITE_LAT/SITE_LON/SITE_RADIUS_M).
 *   Arrivals and departures are logged as "Site transition".
 * - TESLA_DAILY_VEHICLES (default Cygnus) get one vehicle_data per day, only
 *   when Tesla already reports them online (never woken).
 * - Every other vehicle gets no vehicle_data call at all.
 * - vehicle_data calls are paced so the month lands at TESLA_MONTHLY_TARGET
 *   total calls (list + data + token refresh): each cycle adds
 *   (target - used - fixed calls still to come) / cycles left to a credit
 *   balance, and each fetch spends 1.
 * - Asleep/offline cars are never sent vehicle_data (Tesla bills 4xx, incl. 408).
 *
 * Each tesla_accounts row represents a separate Tesla account.
 * Fleet API credentials (client_id, client_secret) stored per account.
 * Refresh tokens rotate on every refresh (single-use).
 *
 * Robust 401 handling:
 * - On 401 from Tesla API: re-read account from DB (edge function may have refreshed)
 * - If DB token is newer, retry with it
 * - If DB token is stale, attempt our own refresh
 * - On terminal auth failure (login_required/invalid_grant), set needs_reauth flag
 */

import { createClient } from '@supabase/supabase-js';

// ============================================
// Configuration
// ============================================
const SUPABASE_URL = process.env.SUPABASE_URL || 'https://aphrrfprbixmhissnjfn.supabase.co';
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const POLL_INTERVAL_MS = parseInt(process.env.POLL_INTERVAL_MS || '900000'); // 15 min
const API_DELAY_MS = parseInt(process.env.API_DELAY_MS || '2000'); // 2s between API calls

const nameList = (v) => String(v).split(',').map(n => n.trim().toLowerCase()).filter(Boolean);
// Names match vehicles.name, case-insensitive.
const TESLA_TRACKED_VEHICLES = nameList(process.env.TESLA_TRACKED_VEHICLES ?? 'Casper,Sloop,Brisa Branca');
const TESLA_DAILY_VEHICLES = nameList(process.env.TESLA_DAILY_VEHICLES ?? 'Cygnus');
// Priority cars: fetched every cycle while online, from their own allowance.
const TESLA_PRIORITY_VEHICLES = nameList(process.env.TESLA_PRIORITY_VEHICLES ?? 'Brisa Branca');
// Monthly vehicle_data calls reserved for priority cars, ON TOP of TESLA_MONTHLY_TARGET.
// Default 450 keeps target + reserve (4,450) under the WARN line (90% of 5,000 = 4,500).
// Full 15-min coverage of one car online all day would need ~3,000.
const TESLA_PRIORITY_DATA_BUDGET = parseInt(process.env.TESLA_PRIORITY_DATA_BUDGET || '450');
// After a fetch shows a priority car parked, wait this long before the next fetch
// (lets it sleep; a sleeping car cannot move). 0 = fetch every cycle regardless.
const PRIORITY_PARKED_RECHECK_MS = parseInt(process.env.PRIORITY_PARKED_RECHECK_MS || '1800000'); // 30 min

// Site geofence: Alpaca Playhouse, 160 Still Forest Dr, Cedar Creek TX. Center is
// the centroid of the parcel corners in devcontrol/devdocs/SITE-PLAN-PIPELINE.md;
// every corner is 67 m from it, so 150 m covers the parcel plus ~80 m for GPS
// error and parking on Still Forest Dr.
const SITE_LAT = parseFloat(process.env.SITE_LAT || '30.131046');
const SITE_LON = parseFloat(process.env.SITE_LON || '-97.460232');
const SITE_RADIUS_M = parseFloat(process.env.SITE_RADIUS_M || '150');
const DAILY_TIMEZONE = process.env.DAILY_TIMEZONE || 'America/Chicago';

// Monthly pacing target: ALL Tesla calls we log (list + vehicle_data + token refresh).
const TESLA_MONTHLY_TARGET = parseInt(process.env.TESLA_MONTHLY_TARGET || '4000');
const TOKEN_REFRESHES_PER_DAY = parseFloat(process.env.TOKEN_REFRESHES_PER_DAY || '3'); // 8h tokens
const MAX_DATA_CREDIT = parseFloat(process.env.MAX_DATA_CREDIT || '4'); // max burst per cycle
// A car last seen driving, and the daily car, may borrow this far below zero so
// the parked location after a drive is not lost. Pacing pays it back.
const MAX_DATA_BORROW = parseFloat(process.env.MAX_DATA_BORROW || '3');
// An awake, parked tracked car (no sleep since its last fix) is re-checked at most this often.
const IDLE_DATA_INTERVAL_MS = parseInt(process.env.IDLE_DATA_INTERVAL_MS || '7200000'); // 2 hr

// Safety net on top of pacing. At WARN/CRIT share of the cap, vehicle_data stops
// (list calls and history rows continue). Resets at the start of each UTC month.
const TESLA_MONTHLY_CALL_CAP = parseInt(process.env.TESLA_MONTHLY_CALL_CAP || '5000');
const TESLA_WARN_PCT = parseFloat(process.env.TESLA_WARN_PCT || '0.90');
const TESLA_CRIT_PCT = parseFloat(process.env.TESLA_CRIT_PCT || '0.97');
const USAGE_CACHE_MS = 5 * 60 * 1000; // re-check DB usage at most every 5 min

// testel Worker (Cloudflare) — owns D1 access. Poller posts here; admin reads here.
const TESTEL_URL = process.env.TESTEL_URL || 'https://testel.alpacapps.workers.dev';
const TESTEL_SECRET = process.env.TESTEL_SECRET;

const TESLA_TOKEN_URL = 'https://fleet-auth.prd.vn.cloud.tesla.com/oauth2/v3/token';
const DEFAULT_FLEET_API_BASE = 'https://fleet-api.prd.na.vn.cloud.tesla.com';

if (!SUPABASE_SERVICE_KEY) {
  console.error('SUPABASE_SERVICE_ROLE_KEY environment variable is required');
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);

// ============================================
// Logging
// ============================================
function log(level, msg, data = {}) {
  const ts = new Date().toISOString();
  const dataStr = Object.keys(data).length ? ` ${JSON.stringify(data)}` : '';
  console.log(`[${ts}] [${level}] ${msg}${dataStr}`);
}

// ============================================
// API usage logging (every Tesla Fleet API call)
// ============================================
async function logTeslaCall(endpoint, metadata = {}) {
  try {
    await supabase.from('api_usage_log').insert({
      vendor: 'tesla',
      category: 'tesla_vehicle_poll',
      endpoint,
      units: 1,
      unit_type: 'api_calls',
      estimated_cost_usd: 0,
      metadata,
    });
  } catch (err) {
    // Never let logging failures kill the poller
    log('warn', 'api_usage_log insert failed', { endpoint, error: err.message });
  }
}

// ============================================
// Month usage (drives pacing and the safety net)
// ============================================
let usageCache = { count: 0, checkedAt: 0 };

function monthBounds(now = new Date()) {
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  const end = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);
  return { start, end };
}

async function getThisMonthCallCount() {
  if (Date.now() - usageCache.checkedAt < USAGE_CACHE_MS) {
    return usageCache.count;
  }
  const monthStart = new Date(monthBounds().start).toISOString();
  // Count rows server-side (a plain select is capped at 1,000 rows, which made
  // the old sum stall). Rows with units > 1 (backfill) add their extra units.
  const { count, error } = await supabase
    .from('api_usage_log')
    .select('*', { count: 'exact', head: true })
    .eq('vendor', 'tesla')
    .gte('created_at', monthStart);
  const { data: bulk, error: bulkErr } = await supabase
    .from('api_usage_log')
    .select('units')
    .eq('vendor', 'tesla')
    .gte('created_at', monthStart)
    .gt('units', 1);
  if (error || bulkErr) {
    log('warn', 'Failed to read api_usage_log', { error: (error || bulkErr).message });
    return usageCache.count; // fall back to last good value
  }
  const extra = (bulk || []).reduce((s, r) => s + Number(r.units || 0) - 1, 0);
  usageCache = { count: (count || 0) + extra, checkedAt: Date.now() };
  return usageCache.count;
}

// tier: 'normal' | 'warn' | 'crit'. Anything but normal stops vehicle_data.
async function getThrottleState() {
  const count = await getThisMonthCallCount();
  const pct = count / TESLA_MONTHLY_CALL_CAP;
  const tier = pct >= TESLA_CRIT_PCT ? 'crit' : pct >= TESLA_WARN_PCT ? 'warn' : 'normal';
  return { tier, count, pct };
}

// Priority allowance: vehicle_data calls tagged metadata.priority=true.
function dayStartIso(ms, tz = DAILY_TIMEZONE) {
  const off = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'longOffset' })
    .formatToParts(new Date(ms)).find(p => p.type === 'timeZoneName').value; // "GMT-06:00"
  return new Date(`${localDay(ms)}T00:00:00${off === 'GMT' ? 'Z' : off.slice(3)}`).toISOString();
}

async function countPriorityCalls(sinceIso) {
  const { count, error } = await supabase
    .from('api_usage_log')
    .select('*', { count: 'exact', head: true })
    .eq('vendor', 'tesla')
    .eq('endpoint', 'vehicle_data')
    .eq('metadata->>priority', 'true')
    .gte('created_at', sinceIso);
  if (error) throw error;
  return count || 0;
}

// Returns { month, today, allowanceToday, left } or null when unavailable.
// allowanceToday = what is left of the month's reserve (before today) / days left.
async function getPriorityState(now = Date.now()) {
  if (!TESLA_PRIORITY_VEHICLES.length || TESLA_PRIORITY_DATA_BUDGET <= 0) return null;
  try {
    const month = await countPriorityCalls(new Date(monthBounds(new Date(now)).start).toISOString());
    const today = await countPriorityCalls(dayStartIso(now));
    const daysLeft = Math.max(1, Math.ceil((monthBounds(new Date(now)).end - now) / 86400000));
    const beforeToday = Math.max(0, month - today);
    const allowanceToday = Math.max(0, (TESLA_PRIORITY_DATA_BUDGET - beforeToday) / daysLeft);
    const left = Math.max(0, Math.min(allowanceToday - today, TESLA_PRIORITY_DATA_BUDGET - month));
    return { month, today, allowanceToday, left };
  } catch (err) {
    log('warn', 'Failed to read priority usage; priority cars use the shared pool this cycle', { error: err.message });
    return null;
  }
}

// ============================================
// Site geofence
// ============================================
function distanceM(lat1, lon1, lat2, lon2) {
  const rad = (d) => d * Math.PI / 180;
  const dLat = rad(lat2 - lat1);
  const dLon = rad(lon2 - lon1);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}

function siteStatus(lat, lon) {
  if (lat == null || lon == null) return null;
  return distanceM(SITE_LAT, SITE_LON, lat, lon) <= SITE_RADIUS_M ? 'on_site' : 'off_site';
}

// ============================================
// vehicle_data pacing (credit balance)
// ============================================
let dataCredit = 1;

function addCycleCredit(usedThisMonth, accountCount) {
  const now = Date.now();
  const { end } = monthBounds(new Date(now));
  const msLeft = Math.max(0, end - now);
  const cyclesLeft = Math.max(1, Math.ceil(msLeft / POLL_INTERVAL_MS));
  const fixedLeft = cyclesLeft * accountCount
    + Math.ceil((msLeft / 86400000) * TOKEN_REFRESHES_PER_DAY * accountCount);
  const budgetLeft = TESLA_MONTHLY_TARGET - usedThisMonth - fixedLeft;
  const rate = Math.max(0, budgetLeft / cyclesLeft);
  dataCredit = Math.min(MAX_DATA_CREDIT, dataCredit + rate);
  return { rate, budgetLeft, cyclesLeft };
}

function canSpend(must) {
  return dataCredit >= 1 || (must && dataCredit - 1 >= -MAX_DATA_BORROW);
}

// ============================================
// Vehicle roles
// ============================================
function roleFor(name) {
  const n = String(name || '').trim().toLowerCase();
  if (TESLA_PRIORITY_VEHICLES.includes(n)) return 'priority';
  if (TESLA_TRACKED_VEHICLES.includes(n)) return 'tracked';
  if (TESLA_DAILY_VEHICLES.includes(n)) return 'daily';
  return null;
}

const hasHistory = (role) => role === 'tracked' || role === 'priority';

function localDay(ms) {
  return new Date(ms).toLocaleDateString('en-CA', { timeZone: DAILY_TIMEZONE });
}

// ============================================
// Tesla Fleet API Helper
// ============================================
async function teslaApi(accessToken, path, apiBase = DEFAULT_FLEET_API_BASE, meta = {}) {
  const response = await fetch(`${apiBase}${path}`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'User-Agent': 'AlpacAppsPoller/1.0',
    },
  });

  // Log every call (success or failure) — Tesla bills on request, not on 2xx
  const endpointLabel = path.includes('/vehicle_data') ? 'vehicle_data'
    : path.match(/\/vehicles\/?$/) ? 'vehicle_list'
    : path.includes('/wake_up') ? 'wake_up'
    : path;
  // fire-and-forget; we don't want to delay the poll on logging
  logTeslaCall(endpointLabel, { status: response.status, path, ...meta });
  // Bust cache so kill-switch sees fresh count
  usageCache.checkedAt = 0;

  if (response.status === 408 || response.status === 504) {
    // Vehicle is sleeping or timed out
    return { response: null, sleeping: true };
  }

  if (response.status === 401) {
    throw Object.assign(new Error('Token expired or invalid (401)'), { status: 401 });
  }

  if (response.status === 412) {
    throw new Error('Fleet API requires new tokens — old Owner API tokens not accepted (412)');
  }

  if (response.status === 429) {
    throw new Error('Rate limited (429)');
  }

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Tesla API ${response.status}: ${text.substring(0, 200)}`);
  }

  return await response.json();
}

// ============================================
// Core Token Refresh
// ============================================
async function refreshToken(account) {
  if (!account.refresh_token) {
    throw Object.assign(new Error('No refresh token available — login_required'), { terminal: true });
  }

  if (!account.fleet_client_id || !account.fleet_client_secret) {
    throw new Error('Fleet API client_id/client_secret not configured');
  }

  log('info', 'Refreshing token', { accountId: account.id, owner: account.owner_name });

  const params = new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: account.fleet_client_id,
    client_secret: account.fleet_client_secret,
    refresh_token: account.refresh_token,
  });

  const response = await fetch(TESLA_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
  });
  logTeslaCall('token_refresh', { status: response.status, accountId: account.id });

  // Check for non-OK response first (may return HTML error page)
  if (!response.ok) {
    let errText;
    try { errText = await response.text(); } catch (_) { errText = ''; }
    // Truncate and sanitize HTML
    errText = errText.substring(0, 200).replace(/<[^>]*>/g, '').trim();
    // 400/401/403 from the token endpoint all mean the refresh token is invalid
    if (response.status === 400 || response.status === 401 || response.status === 403) {
      throw Object.assign(
        new Error(`login_required: Token refresh returned ${response.status}: ${errText}`),
        { terminal: true }
      );
    }
    throw new Error(`Token refresh failed ${response.status}: ${errText}`);
  }

  // Parse JSON response (Tesla may return HTML even on 200 in edge cases)
  let data;
  try {
    data = await response.json();
  } catch (parseErr) {
    throw Object.assign(
      new Error(`login_required: Token response was not valid JSON (likely auth page redirect)`),
      { terminal: true }
    );
  }

  // Detect terminal auth failures that require user re-authorization
  if (data.error) {
    const errMsg = data.error_description || data.error;
    if (
      data.error === 'login_required' ||
      data.error === 'invalid_grant'
    ) {
      throw Object.assign(new Error(`login_required: ${errMsg}`), { terminal: true });
    }
    throw new Error(`Token refresh failed: ${errMsg}`);
  }

  if (!data.access_token) {
    throw new Error('Token refresh response missing access_token');
  }

  // CRITICAL: Save new refresh_token IMMEDIATELY (old one is now invalid)
  const updateData = {
    access_token: data.access_token,
    token_expires_at: new Date(Date.now() + data.expires_in * 1000).toISOString(),
    last_token_refresh_at: new Date().toISOString(),
    last_error: null,
    needs_reauth: false,
    updated_at: new Date().toISOString(),
  };

  // Fleet API refresh tokens rotate — always save the new one
  if (data.refresh_token) {
    updateData.refresh_token = data.refresh_token;
  }

  const { error: updateErr } = await supabase
    .from('tesla_accounts')
    .update(updateData)
    .eq('id', account.id);

  if (updateErr) {
    log('error', 'CRITICAL: Failed to save new refresh token!', {
      accountId: account.id,
      error: updateErr.message,
    });
    throw new Error(`Failed to persist refresh token: ${updateErr.message}`);
  }

  log('info', 'Token refreshed', { accountId: account.id });
  return data.access_token;
}

// ============================================
// Get valid access token (with DB re-read)
// ============================================
async function getValidAccessToken(account) {
  // If token is still valid (with 5-min buffer), return it
  if (
    account.access_token &&
    account.token_expires_at &&
    new Date(account.token_expires_at) > new Date(Date.now() + 5 * 60 * 1000)
  ) {
    return { token: account.access_token, account };
  }

  // Token expired — re-read from DB first (edge function may have refreshed)
  const { data: freshAccount } = await supabase
    .from('tesla_accounts')
    .select('*')
    .eq('id', account.id)
    .single();

  if (freshAccount?.access_token && freshAccount.token_expires_at) {
    const expiresAt = new Date(freshAccount.token_expires_at);
    if (expiresAt > new Date(Date.now() + 60 * 1000)) {
      log('info', 'Using token refreshed elsewhere', { accountId: account.id });
      return { token: freshAccount.access_token, account: freshAccount };
    }
  }

  // Still expired — do our own refresh
  const acctToRefresh = freshAccount || account;
  const token = await refreshToken(acctToRefresh);
  return { token, account: acctToRefresh };
}

// ============================================
// Retry API call on 401 (re-read token from DB, then refresh if needed)
// ============================================
async function retryOn401(account, apiCall) {
  try {
    return await apiCall(account._currentToken);
  } catch (err) {
    if (err.status !== 401) throw err;

    log('warn', 'Got 401, re-reading account from DB...', { accountId: account.id });

    // Re-read account — another process (edge function) may have refreshed
    const { data: freshAccount } = await supabase
      .from('tesla_accounts')
      .select('*')
      .eq('id', account.id)
      .single();

    if (!freshAccount) throw new Error('Failed to re-read account');

    // If DB has a newer token, try with it
    if (
      freshAccount.access_token &&
      freshAccount.access_token !== account._currentToken &&
      freshAccount.token_expires_at &&
      new Date(freshAccount.token_expires_at) > new Date(Date.now() + 60 * 1000)
    ) {
      log('info', 'Found newer token in DB, retrying...', { accountId: account.id });
      account._currentToken = freshAccount.access_token;
      return await apiCall(freshAccount.access_token);
    }

    // Same token — attempt our own refresh
    log('info', 'Token still stale, refreshing ourselves...', { accountId: account.id });
    const newToken = await refreshToken(freshAccount);
    account._currentToken = newToken;
    return await apiCall(newToken);
  }
}

// ============================================
// Mark account as needing re-authorization
// ============================================
async function markNeedsReauth(accountId, reason) {
  log('error', `Marking account ${accountId} for re-auth`, { reason });
  await supabase
    .from('tesla_accounts')
    .update({
      needs_reauth: true,
      last_error: `Re-authorization required: ${reason}`,
      updated_at: new Date().toISOString(),
    })
    .eq('id', accountId);
}

// ============================================
// Parse Tesla vehicle_data into our JSONB shape
// ============================================
function parseVehicleState(data) {
  const cs = data.charge_state || {};
  const ds = data.drive_state || {};
  const vs = data.vehicle_state || {};
  const cls = data.climate_state || {};

  return {
    battery_level: cs.battery_level ?? null,
    battery_range_mi: cs.battery_range != null ? Math.round(cs.battery_range * 10) / 10 : null,
    charging_state: cs.charging_state || null,
    charge_limit_soc: cs.charge_limit_soc ?? null,
    charge_rate_mph: cs.charge_rate ?? null,
    minutes_to_full: cs.minutes_to_full_charge ?? null,
    charger_power_kw: cs.charger_power ?? null,
    odometer_mi: vs.odometer != null ? Math.round(vs.odometer * 10) / 10 : null,
    inside_temp_f: cls.inside_temp != null ? Math.round(cls.inside_temp * 9 / 5 + 32) : null,
    outside_temp_f: cls.outside_temp != null ? Math.round(cls.outside_temp * 9 / 5 + 32) : null,
    climate_on: cls.is_climate_on ?? null,
    locked: vs.locked ?? null,
    sentry_mode: vs.sentry_mode ?? null,
    latitude: ds.latitude ?? null,
    longitude: ds.longitude ?? null,
    speed_mph: ds.speed ?? null,
    heading: ds.heading ?? null,
    shift_state: ds.shift_state ?? null,
    site_status: siteStatus(ds.latitude, ds.longitude),
    tpms_fl_psi: vs.tpms_pressure_fl != null ? Math.round(vs.tpms_pressure_fl * 14.5038) : null,
    tpms_fr_psi: vs.tpms_pressure_fr != null ? Math.round(vs.tpms_pressure_fr * 14.5038) : null,
    tpms_rl_psi: vs.tpms_pressure_rl != null ? Math.round(vs.tpms_pressure_rl * 14.5038) : null,
    tpms_rr_psi: vs.tpms_pressure_rr != null ? Math.round(vs.tpms_pressure_rr * 14.5038) : null,
    tpms_warn_fl: vs.tpms_soft_warning_fl ?? null,
    tpms_warn_fr: vs.tpms_soft_warning_fr ?? null,
    tpms_warn_rl: vs.tpms_soft_warning_rl ?? null,
    tpms_warn_rr: vs.tpms_soft_warning_rr ?? null,
    software_version: vs.car_version || null,
    // Closures from vehicle_state (0 = closed, non-zero = open)
    df: vs.df ?? null,   // driver front door
    pf: vs.pf ?? null,   // passenger front door
    dr: vs.dr ?? null,   // driver rear door
    pr: vs.pr ?? null,   // passenger rear door
    ft: vs.ft ?? null,   // frunk (front trunk)
    rt: vs.rt ?? null,   // rear trunk
    // Windows (0 = closed, non-zero = open)
    fd_window: vs.fd_window ?? null,
    fp_window: vs.fp_window ?? null,
    rd_window: vs.rd_window ?? null,
    rp_window: vs.rp_window ?? null,
    // Software update status
    software_update: vs.software_update?.status && vs.software_update.status !== '' ? {
      status: vs.software_update.status,
      version: vs.software_update.version?.trim() || null,
      download_pct: vs.software_update.download_perc ?? null,
      install_pct: vs.software_update.install_perc ?? null,
    } : null,
  };
}

// ============================================
// History rows (testel / D1)
// ============================================
const b = (v) => v == null ? null : (v ? 1 : 0);

// Full row from a fresh vehicle_data fetch.
function observedRow(vehicleId, state, nowIso) {
  const doorsOpen = [];
  if (state.df) doorsOpen.push('driver_front');
  if (state.pf) doorsOpen.push('passenger_front');
  if (state.dr) doorsOpen.push('driver_rear');
  if (state.pr) doorsOpen.push('passenger_rear');
  if (state.ft) doorsOpen.push('frunk');
  if (state.rt) doorsOpen.push('trunk');

  const windowsOpen = [];
  if (state.fd_window) windowsOpen.push('driver_front');
  if (state.fp_window) windowsOpen.push('passenger_front');
  if (state.rd_window) windowsOpen.push('driver_rear');
  if (state.rp_window) windowsOpen.push('passenger_rear');

  return {
    vehicle_id: vehicleId,
    recorded_at: nowIso,
    vehicle_state: 'online',
    location_source: 'observed',
    location_fix_at: nowIso,
    battery_level: state.battery_level,
    battery_range_mi: state.battery_range_mi,
    charging_state: state.charging_state,
    charge_limit_soc: state.charge_limit_soc,
    charge_rate_mph: state.charge_rate_mph,
    charger_power_kw: state.charger_power_kw,
    odometer_mi: state.odometer_mi,
    inside_temp_f: state.inside_temp_f,
    outside_temp_f: state.outside_temp_f,
    climate_on: b(state.climate_on),
    locked: b(state.locked),
    sentry_mode: b(state.sentry_mode),
    latitude: state.latitude,
    longitude: state.longitude,
    site_status: state.site_status,
    speed_mph: state.speed_mph,
    heading: state.heading,
    software_version: state.software_version,
    tpms_fl_psi: state.tpms_fl_psi,
    tpms_fr_psi: state.tpms_fr_psi,
    tpms_rl_psi: state.tpms_rl_psi,
    tpms_rr_psi: state.tpms_rr_psi,
    doors_open: doorsOpen.length ? doorsOpen : null,
    windows_open: windowsOpen.length ? windowsOpen : null,
    full_state: state,
  };
}

// Location-only row from the last fix (no API call). Battery, temps etc. stay
// null so nobody mistakes stale readings for current ones.
function carriedRow(vehicleId, vehicleState, lastState, source, nowIso) {
  const ls = lastState || {};
  return {
    vehicle_id: vehicleId,
    recorded_at: nowIso,
    vehicle_state: vehicleState,
    location_source: source,
    location_fix_at: ls.fetched_at || null,
    latitude: ls.latitude ?? null,
    longitude: ls.longitude ?? null,
    site_status: siteStatus(ls.latitude, ls.longitude),
    heading: ls.heading ?? null,
  };
}

async function postSnapshots(rows) {
  if (!rows.length) return;
  if (!TESTEL_SECRET) {
    log('error', 'testel not configured — set TESTEL_SECRET (and optionally TESTEL_URL)');
    return;
  }
  try {
    const resp = await fetch(`${TESTEL_URL}/snapshots`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${TESTEL_SECRET}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(rows),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok) {
      log('error', 'testel snapshot post failed', { rows: rows.length, error: data.error || `HTTP ${resp.status}` });
      return;
    }
    log('info', 'Snapshots recorded (testel)', {
      rows: rows.map(r => `${r.vehicle_id}:${r.location_source}`),
    });
  } catch (err) {
    log('error', 'testel snapshot post threw', { rows: rows.length, error: err.message });
  }
}

// ============================================
// Fetch priority for an awake car
// ============================================
// Returns { tier, must } or null (no fetch wanted). Lower tier = sooner.
function fetchWant(role, ls, now) {
  const fixAt = ls?.fetched_at ? Date.parse(ls.fetched_at) : 0;
  const fixAge = now - fixAt;
  if (role === 'daily') {
    return fixAt && localDay(fixAt) === localDay(now) ? null : { tier: 1, must: true };
  }
  if (fixAt && fixAge < POLL_INTERVAL_MS / 2) return null; // just fetched
  if (role === 'priority') {
    // Treat as moving unless the last fetch proved it parked (and it hasn't slept since).
    const parked = !(ls?.speed_mph > 0) && (!ls?.shift_state || ls.shift_state === 'P');
    if (fixAt && parked && !ls?.slept_since_fix
        && fixAge < PRIORITY_PARKED_RECHECK_MS - POLL_INTERVAL_MS / 2) return null;
    return { tier: -1, must: true };
  }
  if (ls?.speed_mph > 0) return { tier: 0, must: true };   // last seen driving
  if (!fixAt || ls?.slept_since_fix) return { tier: 1, must: false }; // woke since last fix
  if (fixAge >= IDLE_DATA_INTERVAL_MS) return { tier: 2, must: false }; // awake, parked, stale
  return null;
}

async function setVehicle(id, fields) {
  await supabase
    .from('vehicles')
    .update({ ...fields, last_synced_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('id', id);
}

// ============================================
// Poll a single account
// ============================================
async function pollAccount(account, { dataEnabled, prio }) {
  // Skip accounts that need re-authorization
  if (account.needs_reauth) {
    log('warn', 'Account needs re-auth, skipping', { accountId: account.id, owner: account.owner_name });
    return;
  }

  let accessToken;
  try {
    const result = await getValidAccessToken(account);
    accessToken = result.token;
    account = result.account; // Use potentially-refreshed account data
  } catch (err) {
    log('error', 'Token refresh failed', { accountId: account.id, owner: account.owner_name, error: err.message });
    if (err.terminal) {
      await markNeedsReauth(account.id, err.message);
    } else {
      await supabase
        .from('tesla_accounts')
        .update({ last_error: err.message, updated_at: new Date().toISOString() })
        .eq('id', account.id);
    }
    return;
  }

  account._currentToken = accessToken;
  const apiBase = account.fleet_api_base || DEFAULT_FLEET_API_BASE;

  // 1. Vehicle list (does NOT wake sleeping cars) — the one fixed call per cycle
  let vehicleList;
  try {
    vehicleList = await retryOn401(account, (token) => teslaApi(token, '/api/1/vehicles', apiBase));
  } catch (err) {
    log('error', 'Vehicle list fetch failed', { accountId: account.id, error: err.message });
    if (err.terminal) {
      await markNeedsReauth(account.id, err.message);
    } else {
      await supabase
        .from('tesla_accounts')
        .update({ last_error: err.message, updated_at: new Date().toISOString() })
        .eq('id', account.id);
    }
    return;
  }

  const vehicles = vehicleList?.response || [];
  if (!vehicles.length) {
    log('warn', 'No vehicles found', { accountId: account.id });
    return;
  }

  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const rows = [];
  const candidates = [];
  const summary = {};

  // 2. Classify every car from the list (DB only, no Tesla calls)
  for (const v of vehicles) {
    let { data: dbVehicle } = await supabase
      .from('vehicles')
      .select('*')
      .eq('vehicle_api_id', v.id)
      .eq('is_active', true)
      .maybeSingle();

    // Fallback: match unlinked vehicle by account_id (first poll, before api_id is set)
    if (!dbVehicle) {
      const { data: unlinked } = await supabase
        .from('vehicles')
        .select('*')
        .eq('account_id', account.id)
        .eq('is_active', true)
        .is('vehicle_api_id', null)
        .limit(1)
        .maybeSingle();
      dbVehicle = unlinked;
    }
    if (!dbVehicle) continue; // e.g. Kimba: listed by Tesla, no active DB row

    if (!dbVehicle.vehicle_api_id || !dbVehicle.vin) {
      await supabase
        .from('vehicles')
        .update({ vehicle_api_id: v.id, vin: v.vin, updated_at: nowIso })
        .eq('id', dbVehicle.id);
    }

    const role = roleFor(dbVehicle.name);
    const ls = dbVehicle.last_state || {};

    if (v.state === 'asleep' || v.state === 'offline') {
      const fields = { vehicle_state: v.state };
      if (ls.fetched_at && !ls.slept_since_fix) fields.last_state = { ...ls, slept_since_fix: true };
      await setVehicle(dbVehicle.id, fields);
      if (hasHistory(role)) rows.push(carriedRow(dbVehicle.id, v.state, ls, 'carried', nowIso));
      summary[dbVehicle.name] = v.state;
      continue;
    }

    // Online
    let want = role ? fetchWant(role, ls, now) : null;
    let priority = false;
    if (want && role === 'priority') {
      if (prio && prio.left >= 1) {
        prio.left -= 1; // reserve it now; refunded below if the fetch is not made
        priority = true;
      } else {
        want = fetchWant('tracked', ls, now); // allowance spent: shared pool, normal rules
        if (prio) summary[`${dbVehicle.name} allowance`] = 'used up today';
      }
    }
    if (want) {
      candidates.push({ v, dbVehicle, role, ls, ...want, priority, fixAt: ls.fetched_at ? Date.parse(ls.fetched_at) : 0 });
    } else {
      await setVehicle(dbVehicle.id, { vehicle_state: 'online' });
      if (hasHistory(role)) rows.push(carriedRow(dbVehicle.id, 'online', ls, 'unverified', nowIso));
      summary[dbVehicle.name] = role ? 'online (no fetch due)' : 'online (not tracked)';
    }
  }

  // 3. Spend vehicle_data credit by priority: driving > woke > stale; oldest fix first
  candidates.sort((a, b) => a.tier - b.tier || a.fixAt - b.fixAt);
  for (const c of candidates) {
    const { v, dbVehicle, role, ls } = c;
    if (!dataEnabled || (!c.priority && !canSpend(c.must))) {
      if (c.priority) prio.left += 1;
      await setVehicle(dbVehicle.id, { vehicle_state: 'online' });
      if (hasHistory(role)) rows.push(carriedRow(dbVehicle.id, 'online', ls, 'unverified', nowIso));
      summary[dbVehicle.name] = `online (waiting for budget, tier ${c.tier})`;
      continue;
    }

    if (!c.priority) dataCredit -= 1; // priority fetches spend their own allowance
    await new Promise(r => setTimeout(r, API_DELAY_MS));
    const endpoints = ['location_data', 'charge_state', 'climate_state', 'vehicle_state', 'drive_state'];
    if (!dbVehicle.vehicle_config) endpoints.push('vehicle_config'); // one-time, same call
    try {
      const vehicleData = await retryOn401(account, (token) =>
        teslaApi(token, `/api/1/vehicles/${v.id}/vehicle_data?endpoints=${encodeURIComponent(endpoints.join(';'))}`, apiBase,
          c.priority ? { priority: true, vehicle_id: dbVehicle.id } : {})
      );

      if (vehicleData.sleeping) {
        // Fell asleep between the list and data calls
        await setVehicle(dbVehicle.id, { vehicle_state: 'asleep', last_state: { ...ls, slept_since_fix: true } });
        if (hasHistory(role)) rows.push(carriedRow(dbVehicle.id, 'asleep', ls, 'carried', nowIso));
        summary[dbVehicle.name] = 'asleep (fetch missed)';
        continue;
      }

      const state = { ...parseVehicleState(vehicleData.response), fetched_at: nowIso, slept_since_fix: false };
      const fields = { vehicle_state: 'online', last_state: state };
      if (vehicleData.response?.vehicle_config) fields.vehicle_config = vehicleData.response.vehicle_config;
      await setVehicle(dbVehicle.id, fields);
      rows.push(observedRow(dbVehicle.id, state, nowIso));
      summary[dbVehicle.name] = `fetched (tier ${c.tier}${c.priority ? ', priority' : ''}, battery ${state.battery_level}%, ${state.site_status || 'no fix'})`;
      if (ls.site_status && state.site_status && ls.site_status !== state.site_status) {
        log('info', 'Site transition', {
          name: dbVehicle.name, vehicle_id: dbVehicle.id,
          event: state.site_status === 'on_site' ? 'arrived' : 'left',
          between: [ls.fetched_at || null, nowIso],
        });
      }
    } catch (err) {
      log('error', 'Vehicle data fetch failed', { name: dbVehicle.name, error: err.message });
      if (hasHistory(role)) rows.push(carriedRow(dbVehicle.id, 'online', ls, 'unverified', nowIso));
      if (err.terminal) {
        await markNeedsReauth(account.id, err.message);
        break;
      }
    }
  }

  await postSnapshots(rows);
  log('info', 'Cycle result', { accountId: account.id, credit: Number(dataCredit.toFixed(2)), cars: summary });

  await supabase
    .from('tesla_accounts')
    .update({ last_error: null, updated_at: new Date().toISOString() })
    .eq('id', account.id);
}

// ============================================
// Main poll loop
// ============================================
let isProcessing = false;

async function pollAllAccounts() {
  if (isProcessing) return;
  isProcessing = true;

  try {
    const { data: accounts, error } = await supabase
      .from('tesla_accounts')
      .select('*')
      .eq('is_active', true)
      .not('refresh_token', 'is', null)
      .not('fleet_client_id', 'is', null);

    if (error) {
      log('error', 'Failed to fetch accounts', { error: error.message });
      return;
    }
    if (!accounts?.length) return; // none connected yet

    usageCache.checkedAt = 0; // fresh count for pacing
    const { tier, count, pct } = await getThrottleState();
    const prio = await getPriorityState();
    // Shared pacing ignores priority calls: they have their own reserve.
    const pace = addCycleCredit(count - (prio?.month || 0), accounts.length);
    const dataEnabled = tier === 'normal';
    log(tier === 'normal' ? 'info' : 'warn', `Tesla usage this month [${tier}]`, {
      thisMonthCalls: count,
      target: TESLA_MONTHLY_TARGET,
      cap: TESLA_MONTHLY_CALL_CAP,
      pct: (pct * 100).toFixed(1) + '%',
      dataCallsPerCycle: Number(pace.rate.toFixed(3)),
      dataBudgetLeft: pace.budgetLeft,
      credit: Number(dataCredit.toFixed(2)),
      dataEnabled,
      priority: prio && {
        monthCalls: prio.month,
        reserve: TESLA_PRIORITY_DATA_BUDGET,
        todayCalls: prio.today,
        todayAllowance: Number(prio.allowanceToday.toFixed(1)),
      },
    });

    for (const account of accounts) {
      try {
        await pollAccount(account, { dataEnabled, prio });
      } catch (err) {
        log('error', 'Account poll failed', { accountId: account.id, owner: account.owner_name, error: err.message });
      }
      if (accounts.indexOf(account) < accounts.length - 1) {
        await new Promise(r => setTimeout(r, API_DELAY_MS));
      }
    }
  } catch (err) {
    log('error', 'Poll loop error', { error: err.message });
  } finally {
    isProcessing = false;
  }
}

// ============================================
// Startup
// ============================================
async function main() {
  log('info', 'Tesla poller starting', {
    pollInterval: `${POLL_INTERVAL_MS / 1000}s`,
    trackedVehicles: TESLA_TRACKED_VEHICLES,
    dailyVehicles: TESLA_DAILY_VEHICLES,
    priorityVehicles: TESLA_PRIORITY_VEHICLES,
    priorityDataBudget: TESLA_PRIORITY_DATA_BUDGET,
    priorityParkedRecheck: `${PRIORITY_PARKED_RECHECK_MS / 1000}s`,
    site: { lat: SITE_LAT, lon: SITE_LON, radiusM: SITE_RADIUS_M },
    monthlyTarget: TESLA_MONTHLY_TARGET,
    idleDataInterval: `${IDLE_DATA_INTERVAL_MS / 1000}s`,
    monthlyCallCap: TESLA_MONTHLY_CALL_CAP,
    warnAt: `${(TESLA_WARN_PCT * 100).toFixed(0)}% of cap → vehicle_data off`,
    apiDelay: `${API_DELAY_MS}ms`,
    defaultApiBase: DEFAULT_FLEET_API_BASE,
  });

  const { count, error } = await supabase
    .from('tesla_accounts')
    .select('*', { count: 'exact', head: true })
    .eq('is_active', true)
    .not('refresh_token', 'is', null);

  if (error) {
    log('error', 'Failed to connect to Supabase', { error: error.message });
    process.exit(1);
  }

  log('info', `Connected to Supabase. ${count || 0} active account(s) with tokens.`);
  if (TESLA_MONTHLY_TARGET + TESLA_PRIORITY_DATA_BUDGET > TESLA_MONTHLY_CALL_CAP * TESLA_WARN_PCT) {
    log('warn', 'TESLA_MONTHLY_TARGET + TESLA_PRIORITY_DATA_BUDGET exceeds the WARN line; vehicle_data will stop late in the month', {
      planned: TESLA_MONTHLY_TARGET + TESLA_PRIORITY_DATA_BUDGET,
      warnLine: Math.floor(TESLA_MONTHLY_CALL_CAP * TESLA_WARN_PCT),
    });
  }

  setInterval(pollAllAccounts, POLL_INTERVAL_MS);
  await pollAllAccounts(); // Run immediately
}

main().catch(err => {
  console.error('Fatal:', err);
  process.exit(1);
});
