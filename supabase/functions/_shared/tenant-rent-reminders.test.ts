import { assertEquals, assertStringIncludes } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { buildTenantEmail, reminderStage } from "./tenant-rent-reminders.ts";
import type { PeriodResult } from "./rent-watch.ts";

const base: PeriodResult = { label: "T", month: "2026-12", state: "late", expected: 495, received: 0, owed: 495, daysLate: 0, payments: [] };

Deno.test("stages: due today, then 1, 3, 5, 7+ days late", () => {
  assertEquals(reminderStage({ ...base, state: "due_today" }), 0);
  assertEquals(reminderStage({ ...base, daysLate: 1 }), 1);
  assertEquals(reminderStage({ ...base, daysLate: 2 }), 1);
  assertEquals(reminderStage({ ...base, daysLate: 3 }), 2);
  assertEquals(reminderStage({ ...base, daysLate: 5 }), 3);
  assertEquals(reminderStage({ ...base, daysLate: 30 }), 4);
  assertEquals(reminderStage({ ...base, state: "partial", daysLate: 4 }), 2);
});

Deno.test("no reminder when paid, waiting or inactive", () => {
  for (const state of ["paid", "waiting", "inactive"] as const) assertEquals(reminderStage({ ...base, state }), null);
});

Deno.test("email lists free payment methods only and the open amount", () => {
  const m = buildTenantEmail("Ann", "Cabin", { ...base, state: "partial", received: 200, owed: 295, daysLate: 3 }, 2, [
    { name: "Zelle", method_type: "zelle", account_identifier: "z@x", instructions: null },
    { name: "PayPal", method_type: "paypal", account_identifier: "p@x", instructions: null },
  ]);
  assertStringIncludes(m.text, "$295");
  assertStringIncludes(m.text, "Zelle: z@x");
  assertEquals(m.text.includes("PayPal"), false);
  assertStringIncludes(m.subject, "December 2026");
});
