#!/usr/bin/env python3
"""govee-watchdog — reload the Home Assistant Govee integration when it dies.

Runs ON Alpuca from cron. If Govee's cloud is slow while HA starts, HA cancels
the integration's setup and its lights stay `unavailable` until the config
entry is reloaded. This does that reload, with rate limits and one alert per
incident. Never restarts HA.

  govee-watchdog.py                      one scheduled check (cron)
  govee-watchdog.py status               print the current reading, change nothing
  govee-watchdog.py reload-once ENTITY   used by home-ctl; same rate limits.
                                         exit 0 reloaded, 2 rate-limited/busy,
                                         3 not a Govee entity
  govee-watchdog.py test-alert           send a labelled TEST alert

Test hook: if ~/.govee-watchdog/test-unhealthy exists, scheduled checks treat
Govee as unhealthy until one reload has run, then delete the file.

Secrets are read at runtime and never printed: HA token from ~/ha-cmd.sh,
RESEND_API_KEY from ~/.env-finleg. ALERT_EMAIL is in ~/.govee-watchdog/config.env.
Must stay compatible with /usr/bin/python3 (3.9).
"""
import fcntl, json, os, sys, time, urllib.request

HOME = os.path.expanduser("~")
HA_URL = "http://192.168.1.39:8123"
DIR = os.path.join(HOME, ".govee-watchdog")
STATE = os.path.join(DIR, "state.json")
LOCK = os.path.join(DIR, "lock")
TEST_FLAG = os.path.join(DIR, "test-unhealthy")
LOG = os.path.join(HOME, "logs", "govee-watchdog.log")

CANARY = "light.string_lights"   # shower tower string lights
# Measured 2026-12-06: healthy = 30 Govee lights unavailable (offline devices),
# outage = 264. So "any unavailable" is NOT a failure signal.
MAX_UNAVAILABLE = 100
# Dead "restored" placeholders; healthy = 0. Seen 2026-12-07: a reload left the
# entry "loaded" with 22 shower tower lights restored, so any one counts.
MAX_RESTORED = 1
CONFIRM_CHECKS = 2               # consecutive bad checks before a reload
COOLDOWN = 9 * 60                # between reloads (cron runs every 5 min)
MAX_PER_HOUR = 3
FAST_ATTEMPTS = 3                # then alert, and retry only hourly
ALERT_AFTER = 45 * 60            # alert even if no reload was possible
SETTLE_TIMEOUT = 180
# A slow Govee cloud makes a reload take minutes. Hanging up early appears to
# cancel it in HA (2026-12-07: 300s timeout, entry left in setup_error).
RELOAD_TIMEOUT = 900


def log(msg):
    os.makedirs(os.path.dirname(LOG), exist_ok=True)
    if os.path.exists(LOG) and os.path.getsize(LOG) > 5000000:
        os.replace(LOG, LOG + ".1")
    with open(LOG, "a") as f:
        f.write("%s %s\n" % (time.strftime("%Y-%m-%dT%H:%M:%S%z"), msg))


def env_value(path, name):
    try:
        with open(path) as f:
            for line in f:
                line = line.strip()
                if line.startswith("export "):
                    line = line[7:]
                if line.startswith(name + "="):
                    return line.split("=", 1)[1].strip().strip("\"'")
    except OSError:
        pass
    return None


def ha(method, path, body=None, timeout=30):
    token = env_value(os.path.join(HOME, "ha-cmd.sh"), "TOKEN")
    req = urllib.request.Request(
        HA_URL + path, method=method,
        data=json.dumps(body).encode() if body is not None else None,
        headers={"Authorization": "Bearer %s" % token,
                 "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        raw = r.read().decode()
    return json.loads(raw) if raw.strip() else {}


def govee_entry():
    entries = ha("GET", "/api/config/config_entries/entry")
    return next((e for e in entries if e["domain"] == "govee"), None)


def govee_entities():
    return set(ha("POST", "/api/template",
                  {"template": "{{ integration_entities('Govee') | list | tojson }}"}))


def read():
    """One reading of HA. Raises if HA cannot be reached."""
    running = ha("GET", "/api/config").get("state") == "RUNNING"
    entry = govee_entry()
    ids = {e for e in govee_entities() if e.startswith("light.")}
    states = {s["entity_id"]: s for s in ha("GET", "/api/states")}
    lights = [states[e] for e in ids if e in states]
    return {
        "running": running,
        "entry_id": entry and entry["entry_id"],
        "entry_state": entry["state"] if entry else "missing",
        "disabled": bool(entry and entry.get("disabled_by")),
        "lights": len(lights),
        "unavailable": sum(s["state"] == "unavailable" for s in lights),
        "restored": sum(bool(s["attributes"].get("restored")) for s in lights),
        "canary": states.get(CANARY, {}).get("state", "missing"),
    }


def problems(r):
    out = []
    if r["entry_state"] != "loaded":
        out.append("entry %s" % r["entry_state"])
    if r["canary"] in ("unavailable", "missing"):
        out.append("%s %s" % (CANARY, r["canary"]))
    if r["unavailable"] >= MAX_UNAVAILABLE:
        out.append("%d Govee lights unavailable" % r["unavailable"])
    if r["restored"] >= MAX_RESTORED:
        out.append("%d restored placeholders" % r["restored"])
    if r["lights"] == 0:
        out.append("no Govee light entities")
    return out


def only_placeholders(r):
    """A few dead lights while the integration otherwise works."""
    return (r["restored"] >= MAX_RESTORED and r["entry_state"] == "loaded"
            and len(problems(r)) == 1)


def summary(r):
    return ("entry=%(entry_state)s lights=%(lights)d unavailable=%(unavailable)d "
            "restored=%(restored)d canary=%(canary)s" % r)


def load_state():
    try:
        with open(STATE) as f:
            return json.load(f)
    except (OSError, ValueError):
        return {"reloads": [], "incident": None}


def save_state(st):
    with open(STATE + ".tmp", "w") as f:
        json.dump(st, f)
    os.replace(STATE + ".tmp", STATE)


def may_reload(st, now, exhausted=False):
    recent = [t for t in st["reloads"] if now - t < 3600]
    st["reloads"] = recent
    if len(recent) >= MAX_PER_HOUR:
        return False
    return not recent or now - recent[-1] >= (3600 if exhausted else COOLDOWN)


def reload_entry(st, entry_id):
    """Record the attempt first so a crash or hang still counts against limits."""
    st["reloads"].append(time.time())
    save_state(st)
    log("RELOAD starting (Govee config entry)")
    try:
        res = ha("POST", "/api/config/config_entries/entry/%s/reload" % entry_id,
                 {}, timeout=RELOAD_TIMEOUT)
        log("RELOAD api returned require_restart=%s" % res.get("require_restart"))
    except Exception as e:
        log("RELOAD api call failed: %s" % e)


def settle(is_ok, timeout=SETTLE_TIMEOUT):
    """Poll fresh readings until is_ok(reading) or timeout."""
    deadline = time.time() + timeout
    last = None
    while True:
        time.sleep(15)
        try:
            last = read()
            if is_ok(last):
                return True, last
        except Exception as e:
            log("readback failed: %s" % e)
        if time.time() >= deadline:
            return False, last


def send_alert(subject, text):
    key = env_value(os.path.join(HOME, ".env-finleg"), "RESEND_API_KEY")
    to = env_value(os.path.join(DIR, "config.env"), "ALERT_EMAIL")
    if not key or not to:
        log("ALERT not sent: missing RESEND_API_KEY or ALERT_EMAIL")
        return False
    req = urllib.request.Request(
        "https://api.resend.com/emails", method="POST",
        data=json.dumps({"from": "AlpacApps Lights <alerts@alpacaplayhouse.com>",
                         "to": [to], "subject": subject, "text": text}).encode(),
        headers={"Authorization": "Bearer %s" % key,
                 "Content-Type": "application/json",
                 "User-Agent": "govee-watchdog/1.0"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            log("ALERT sent to %s (resend id %s)" % (to, json.load(r).get("id")))
        return True
    except Exception as e:
        log("ALERT send failed: %s" % e)
        return False


def check():
    st = load_state()
    try:
        r = read()
    except Exception as e:
        # HA itself being down is haos-health-check's job; nothing to reload.
        log("CHECK-FAILED cannot read HA: %s" % e)
        return
    if r["disabled"]:
        log("SKIP Govee entry is disabled by a user; %s" % summary(r))
        return
    if not r["running"]:
        log("SKIP HA still starting; %s" % summary(r))
        return

    testing = os.path.exists(TEST_FLAG)
    why = problems(r) + (["TEST flag"] if testing else [])
    inc = st["incident"]
    if not why:
        if inc:
            log("RECOVERED incident since %s; %s" % (inc["since_text"], summary(r)))
        st["incident"] = None
        save_state(st)
        log("OK %s" % summary(r))
        return

    now = time.time()
    if not inc:
        inc = st["incident"] = {"since": now, "since_text": time.strftime("%Y-%m-%d %H:%M:%S %Z"),
                                "checks": 0, "attempts": 0, "alerted": False}
    inc["checks"] += 1
    log("UNHEALTHY (check %d) %s; %s" % (inc["checks"], ", ".join(why), summary(r)))

    if r["entry_state"] == "setup_in_progress":
        log("WAIT setup still in progress")
    elif r["entry_id"] is None:
        log("CANNOT RELOAD no Govee config entry")
    elif inc["checks"] < CONFIRM_CHECKS:
        log("WAIT confirming on the next check")
    elif only_placeholders(r) and inc["attempts"] >= FAST_ATTEMPTS:
        log("WAIT reloading did not clear the placeholders; not retrying")
    elif not may_reload(st, now, inc["attempts"] >= FAST_ATTEMPTS):
        log("WAIT rate limit (attempts this incident: %d)" % inc["attempts"])
    else:
        inc["attempts"] += 1
        reload_entry(st, r["entry_id"])
        if testing:
            os.remove(TEST_FLAG)
        ok, after = settle(lambda x: not problems(x))
        r = after or r
        if ok:
            log("RECOVERED by reload (attempt %d), incident since %s; %s"
                % (inc["attempts"], inc["since_text"], summary(r)))
            st["incident"] = None
            save_state(st)
            return
        log("STILL UNHEALTHY after attempt %d; %s" % (inc["attempts"], summary(r)))

    if not inc["alerted"] and (inc["attempts"] >= FAST_ATTEMPTS or now - inc["since"] >= ALERT_AFTER):
        inc["alerted"] = send_alert(
            "Govee watchdog: Govee still unavailable in Home Assistant",
            "Govee has been unhealthy in Home Assistant since %s.\n"
            "Problems: %s\nReading: %s\nReload attempts this incident: %d\n"
            "From here the watchdog retries at most hourly (not at all if only a few "
            "placeholders remain) and sends no more mail for this incident.\nLog on alpuca: %s\n"
            % (inc["since_text"], ", ".join(problems(r)) or "test", summary(r),
               inc["attempts"], LOG))
    save_state(st)


def reload_once(entity):
    if entity not in govee_entities():
        return 3
    st = load_state()
    entry = govee_entry()
    if not entry or entry.get("disabled_by") or not may_reload(st, time.time()):
        log("reload-once %s: skipped (disabled, missing or rate limit)" % entity)
        return 2
    log("reload-once requested for unavailable %s" % entity)
    reload_entry(st, entry["entry_id"])
    states = lambda _: ha("GET", "/api/states/%s" % entity)["state"] != "unavailable"
    ok, after = settle(states, timeout=60)  # a caller is waiting
    log("reload-once %s: %s; %s" % (entity, "available" if ok else "still unavailable",
                                    summary(after) if after else "no reading"))
    return 0


def main():
    args = sys.argv[1:]
    os.makedirs(DIR, mode=0o700, exist_ok=True)
    if args == ["status"]:
        r = read()
        print(json.dumps(dict(r, problems=problems(r))))
        return 0
    if args == ["test-alert"]:
        ok = send_alert("[TEST - no action needed] Govee watchdog alert route",
                        "This is a one-off test of the Govee watchdog alert route from alpuca. "
                        "Nothing is broken.\n")
        return 0 if ok else 1
    lock = open(LOCK, "w")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        log("SKIP another watchdog run holds the lock")
        return 2
    if not args:
        check()
        return 0
    if len(args) == 2 and args[0] == "reload-once":
        return reload_once(args[1])
    print(__doc__)
    return 64


if __name__ == "__main__":
    sys.exit(main())
