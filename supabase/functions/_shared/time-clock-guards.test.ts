import assert from "node:assert/strict";
import { buildMessage, type GuardEntry, type GuardKind, type GuardStore, isDue, runGuards } from "./time-clock-guards.ts";

const NOW = new Date("2026-12-18T22:00:00Z");
const base: GuardEntry = {
  id: "e1", clock_in: "2026-12-18T13:59:00Z", clock_out: null, is_manual: false, is_hidden: false,
  location_flag: null, clock_in_distance_m: 0, off_property_email_sent_at: null, overdue_checkout_email_sent_at: null,
  space_name: "Skyloft", email: "test-associate@example.invalid", first_name: "Sam",
};

function memStore(rows: GuardEntry[]): GuardStore {
  const col = (k: GuardKind) => (k === "off_property" ? "off_property_email_sent_at" : "overdue_checkout_email_sent_at") as const;
  return {
    async listCandidates(kind, _now, id) { return rows.filter((r) => !id || r.id === id).map((r) => ({ ...r })); },
    async claim(kind, id, nowIso) {
      const r = rows.find((x) => x.id === id)!;
      if (r[col(kind)] != null) return false;
      r[col(kind)] = nowIso;
      return true;
    },
    async release(kind, id) { rows.find((x) => x.id === id)![col(kind)] = null; },
  };
}

Deno.test("overdue: 8h01m open entry is due, 7h59m is not, closed/manual never", () => {
  assert.equal(isDue("overdue_checkout", base, NOW), true);
  assert.equal(isDue("overdue_checkout", { ...base, clock_in: "2026-12-18T14:01:00Z" }, NOW), false);
  assert.equal(isDue("overdue_checkout", { ...base, clock_out: "2026-12-18T21:00:00Z" }, NOW), false);
  assert.equal(isDue("overdue_checkout", { ...base, is_manual: true }, NOW), false);
});

Deno.test("overdue: exactly one email per entry across runs", async () => {
  const rows = [{ ...base }];
  const sent: string[] = [];
  const send = async (m: { entryId: string }) => { sent.push(m.entryId); return { ok: true }; };
  const r1 = await runGuards(memStore(rows), send, { now: NOW, kinds: ["overdue_checkout"] });
  const r2 = await runGuards(memStore(rows), send, { now: NOW, kinds: ["overdue_checkout"] });
  assert.deepEqual(r1.map((r) => r.status), ["sent"]);
  assert.deepEqual(r2, []);
  assert.deepEqual(sent, ["e1"]);
});

Deno.test("failed send releases the claim so the next run retries", async () => {
  const rows = [{ ...base }];
  const r1 = await runGuards(memStore(rows), async () => ({ ok: false }), { now: NOW, kinds: ["overdue_checkout"] });
  assert.equal(r1[0].status, "email_failed");
  assert.equal(rows[0].overdue_checkout_email_sent_at, null);
});

Deno.test("dry run writes nothing and sends nothing", async () => {
  const rows = [{ ...base }];
  let calls = 0;
  const r = await runGuards(memStore(rows), async () => { calls++; return { ok: true }; }, { now: NOW, dryRun: true, kinds: ["overdue_checkout"] });
  assert.equal(r[0].status, "dry_run_would_send");
  assert.equal(calls, 0);
  assert.equal(rows[0].overdue_checkout_email_sent_at, null);
});

Deno.test("off-property: only flagged, recent entries; message names time, space, distance", () => {
  const e = { ...base, clock_in: "2026-12-18T21:55:00Z", location_flag: "off_property", clock_in_distance_m: 5600 };
  assert.equal(isDue("off_property", e, NOW), true);
  assert.equal(isDue("off_property", { ...e, location_flag: null }, NOW), false);
  assert.equal(isDue("off_property", { ...e, location_flag: "remote" }, NOW), false);
  assert.equal(isDue("off_property", { ...e, clock_in: "2026-12-16T21:55:00Z" }, NOW), false);
  const m = buildMessage("off_property", e);
  assert.match(m.text, /Skyloft/);
  assert.match(m.text, /3\.5 miles/);
  assert.match(m.text, /check in again/);
  assert.match(m.text, /reply/);
  assert.deepEqual(m.to, ["test-associate@example.invalid"]);
});

Deno.test("overdue message links the time clock and does not claim auto clock-out", () => {
  const m = buildMessage("overdue_checkout", base);
  assert.match(m.text, /still clocked in after 8 hours/);
  assert.match(m.text, /associates\/worktracking\.html/);
  assert.doesNotMatch(m.text, /clocked you out/i);
});
