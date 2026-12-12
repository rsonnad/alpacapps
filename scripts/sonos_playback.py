"""Read-only Sonos playback timeline on Alpuca. No media URLs or titles on disk."""
import datetime
import ipaddress
import json
import logging.handlers
import os
import subprocess
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

API = os.getenv("SONOS_API", "http://127.0.0.1:5005")
LOG = Path.home() / "logs/sonos-playback.jsonl"
BRIDGE = "00:0e:58:21:e8:e0"


def context(zone):
    leader = zone["coordinator"]
    state = leader.get("state") or {}
    track = state.get("currentTrack") or {}
    uri = track.get("trackUri") or track.get("uri") or ""
    scheme, sep, _ = uri.partition(":")
    return dict(coordinator=leader.get("roomName"), playback=state.get("playbackState"),
                source_scheme=scheme[:32] if sep and scheme.replace("-", "").isalnum() else None,
                estimated_seconds=state.get("elapsedTime"), track_number=state.get("trackNo"))


def speaker_request(ip, path, body=None, headers=()):
    """Alpuca's system curl reaches the speaker LAN under both cron and launchd."""
    if ipaddress.ip_address(ip) not in ipaddress.ip_network("192.168.1.0/24"):
        raise ValueError("Unexpected Sonos network")
    cmd = ["/usr/bin/curl", "-q", "--noproxy", "*", "--fail", "--silent", "--show-error",
           "--max-time", "4", "--max-filesize", "1048576", f"http://{ip}:1400/{path}"]
    for header in headers:
        cmd.extend(["--header", header])
    if body is not None:
        cmd.extend(["--data-binary", "@-"])
    return subprocess.run(cmd, input=body, capture_output=True, timeout=5, check=True).stdout


def soap(ip, service, action, args=""):
    urn = f"urn:schemas-upnp-org:service:{service}:1"
    path = "MediaRenderer/AVTransport" if service == "AVTransport" else service
    body = ('<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body>'
            f'<u:{action} xmlns:u="{urn}">{args}</u:{action}></s:Body></s:Envelope>')
    headers = ('Content-Type: text/xml; charset="utf-8"', f'SOAPAction: "{urn}#{action}"')
    return ET.fromstring(speaker_request(ip, path + "/Control", body.encode(), headers))



def addresses():
    root = soap(os.getenv("SONOS_SEED", "192.168.1.156"), "ZoneGroupTopology", "GetZoneGroupState")
    groups = ET.fromstring(root.findtext(".//ZoneGroupState"))
    return {m.get("UUID"): urllib.parse.urlsplit(m.get("Location")).hostname
            for m in groups.iter("ZoneGroupMember")}


def position(ip):
    try:
        data = soap(ip, "AVTransport", "GetPositionInfo", "<InstanceID>0</InstanceID>")
        elapsed = data.findtext(".//RelTime")
        if not elapsed or elapsed == "NOT_IMPLEMENTED":
            return {"position_error": "unsupported"}
        h, m, s = map(int, elapsed.split(":"))
        return {"seconds": h * 3600 + m * 60 + s, "track": data.findtext(".//Track"),
                "duration": data.findtext(".//TrackDuration")}
    except Exception as exc:
        return {"position_error": type(exc).__name__}


def progress(row, prior, now):
    # Only flag repeated identical positions on timed tracks with continuous samples.
    if row["playback"] != "PLAYING" or "seconds" not in row or row.get("duration") in (
            None, "", "0:00:00", "00:00:00", "NOT_IMPLEMENTED"):
        return None
    key = (row["track"], row["seconds"], row["duration"], row["source_scheme"], row["rooms"])
    start = prior[1] if prior and prior[0] == key and now - prior[2] < 12 else now
    if now - start >= 15:
        row["possible_stall_seconds"] = int(now - start)
    return key, start, now


def run():
    os.umask(0o077)
    LOG.parent.mkdir(exist_ok=True)
    handler = logging.handlers.TimedRotatingFileHandler(LOG, when="midnight", utc=True, backupCount=14)
    logger = logging.getLogger("playback")
    logger.setLevel(logging.INFO)
    logger.addHandler(handler)
    ips, previous, refresh = {}, {}, 0
    with ThreadPoolExecutor(max_workers=4) as pool:
        while True:
            now = time.monotonic()
            event = {"utc": datetime.datetime.now(datetime.timezone.utc).isoformat()}
            delay = 15
            try:
                with urllib.request.urlopen(API + "/zones", timeout=3) as response:
                    zones = json.load(response)
                if not zones:
                    raise ValueError("empty discovery")
                rows = event["groups"] = []
                pending = {}
                for zone in zones:
                    row = context(zone)
                    row["rooms"] = sorted(m["roomName"] for m in zone["members"])
                    rows.append(row)
                    if row["playback"] == "PLAYING":
                        pending[zone["coordinator"]["uuid"]] = row
                if pending:
                    delay = 5
                    if now >= refresh:
                        try:
                            ips = addresses()
                            refresh = now + 300
                        except Exception as exc:
                            ips = {}
                            event["topology_error"] = type(exc).__name__
                            refresh = now + 30
                tasks = {uid: pool.submit(position, ips[uid]) for uid in pending if uid in ips}
                current = {}
                for uid, row in pending.items():
                    row.update(tasks[uid].result() if uid in tasks else {"position_error": "unresolved"})
                    current[uid] = progress(row, previous.get(uid), now)
                previous = current
            except Exception as exc:
                previous = {}
                event["api_error"] = type(exc).__name__
            logger.info(json.dumps(event, separators=(",", ":")))
            time.sleep(max(1, delay - (time.monotonic() - now)))


if __name__ == "__main__":
    run()
