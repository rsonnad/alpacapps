import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  checkMonths,
  checkPeriod,
  type LedgerRow,
  type RentWatch,
  shouldSendDigest,
} from "./rent-watch.ts";

const watch: RentWatch = {
  label: "Tenant A",
  match_names: ["tenant a"],
  expected_amount: 495,
  due_day: 1,
  prepay_days: 14,
  starts_on: "2026-01-01",
  ends_on: null,
};
const row = (o: Partial<LedgerRow>): LedgerRow => ({
  person_name: "TENANT A",
  amount: 495,
  transaction_date: "2026-11-03",
  period_start: null,
  period_end: null,
  status: "completed",
  is_test: false,
  direction: "income",
  ...o,
});

Deno.test("paid in the month, no period set", () => {
  const r = checkPeriod(watch, [row({})], "2026-11", "2026-11-10");
  assertEquals(r.state, "paid");
  assertEquals(r.received, 495);
});

Deno.test("paid early (within prepay window) counts for next month", () => {
  const r = checkPeriod(
    watch,
    [row({ transaction_date: "2026-11-20" })],
    "2026-12",
    "2026-12-02",
  );
  assertEquals(r.state, "paid");
});

Deno.test("paid too early (outside window) does not count", () => {
  const r = checkPeriod(
    watch,
    [row({ transaction_date: "2026-11-10" })],
    "2026-12",
    "2026-12-02",
  );
  assertEquals(r.state, "late");
});

Deno.test("row with an explicit period counts only for that period", () => {
  const dec = row({
    transaction_date: "2026-11-20",
    period_start: "2026-12-01",
    period_end: "2026-12-31",
  });
  assertEquals(
    checkPeriod(watch, [dec], "2026-11", "2026-11-25").state,
    "late",
  );
  assertEquals(
    checkPeriod(watch, [dec], "2026-12", "2026-12-01").state,
    "paid",
  );
});

Deno.test("name match is case-insensitive and by substring", () => {
  const r = checkPeriod(
    watch,
    [row({ person_name: "Tenant A (Cash App)" })],
    "2026-11",
    "2026-11-10",
  );
  assertEquals(r.state, "paid");
});

Deno.test("other people's rows, test rows, voided rows and expenses do not count", () => {
  const rows = [
    row({ person_name: "Someone Else" }),
    row({ is_test: true }),
    row({ status: "voided" }),
    row({ status: "failed" }),
    row({ direction: "expense" }),
  ];
  assertEquals(checkPeriod(watch, rows, "2026-11", "2026-11-10").state, "late");
});

Deno.test("pending rows hold reminders without settling rent", () => {
  assertEquals(
    checkPeriod(watch, [row({ status: "pending" })], "2026-11", "2026-11-10")
      .state,
    "review",
  );
});

Deno.test("partial payment is reported with the amount still owed", () => {
  const r = checkPeriod(watch, [row({ amount: 200 })], "2026-11", "2026-11-10");
  assertEquals(r.state, "partial");
  assertEquals(r.owed, 295);
});

Deno.test("not yet due before the due day", () => {
  const w = { ...watch, due_day: 5 };
  assertEquals(checkPeriod(w, [], "2026-11", "2026-11-03").state, "waiting");
  const late = checkPeriod(w, [], "2026-11", "2026-11-07");
  assertEquals(late.state, "late");
  assertEquals(late.daysLate, 2);
});

Deno.test("due today on the 1st, one day late on the 2nd", () => {
  assertEquals(
    checkPeriod(watch, [], "2026-11", "2026-11-01").state,
    "due_today",
  );
  const r = checkPeriod(watch, [], "2026-11", "2026-11-02");
  assertEquals(r.state, "late");
  assertEquals(r.daysLate, 1);
});

Deno.test("a tenancy that has not started or has ended is inactive", () => {
  assertEquals(
    checkPeriod(
      { ...watch, starts_on: "2026-12-05" },
      [],
      "2026-11",
      "2026-11-20",
    ).state,
    "inactive",
  );
  assertEquals(
    checkPeriod(
      { ...watch, ends_on: "2026-10-31" },
      [],
      "2026-11",
      "2026-11-20",
    ).state,
    "inactive",
  );
});

Deno.test("digest is sent on the 1st and 2nd always, later only when something is unpaid", () => {
  assertEquals(shouldSendDigest("2026-11-01", false), true);
  assertEquals(shouldSendDigest("2026-11-02", false), true);
  assertEquals(shouldSendDigest("2026-11-03", false), false);
  assertEquals(shouldSendDigest("2026-11-03", true), true);
  assertEquals(shouldSendDigest("2026-11-28", true), true);
});

Deno.test("deposits and fees never count as rent", () => {
  const r = checkPeriod(
    watch,
    [row({ category: "security_deposit" })],
    "2026-11",
    "2026-11-10",
  );
  assertEquals(r.state, "late");
});

Deno.test("a ledger row with the renter's person_id counts even under another name", () => {
  const w = { ...watch, person_id: "p1" };
  const r = checkPeriod(
    w,
    [row({ person_name: "Someone Else", person_id: "p1" })],
    "2026-11",
    "2026-11-10",
  );
  assertEquals(r.state, "paid");
});

Deno.test("the dates of the counted payments are reported, oldest first", () => {
  const rows = [
    row({ amount: 250, transaction_date: "2026-12-08" }),
    row({ amount: 245, transaction_date: "2026-12-03" }),
  ];
  const r = checkPeriod(watch, rows, "2026-12", "2026-12-12");
  assertEquals(r.state, "paid");
  assertEquals(r.payments, [{ date: "2026-12-03", amount: 245 }, {
    date: "2026-12-08",
    amount: 250,
  }]);
});

Deno.test("one undated payment late in a month pays only one month, the oldest still owed", () => {
  const [nov, dec] = checkMonths(
    watch,
    [row({ transaction_date: "2026-11-27" })],
    ["2026-11", "2026-12"],
    "2026-12-12",
  );
  assertEquals(nov.state, "paid");
  assertEquals(dec.state, "late");
});

Deno.test("an undated early payment goes to next month when this month is already paid", () => {
  const rows = [
    row({ transaction_date: "2026-11-02" }),
    row({ transaction_date: "2026-11-27" }),
  ];
  const [nov, dec] = checkMonths(
    watch,
    rows,
    ["2026-11", "2026-12"],
    "2026-12-12",
  );
  assertEquals(nov.state, "paid");
  assertEquals(dec.state, "paid");
  assertEquals(dec.payments, [{ date: "2026-11-27", amount: 495 }]);
});

Deno.test("rows with a period stay in the month they name", () => {
  const rows = [
    row({
      transaction_date: "2026-11-20",
      period_start: "2026-12-01",
      period_end: "2026-12-31",
    }),
  ];
  const [nov, dec] = checkMonths(
    watch,
    rows,
    ["2026-11", "2026-12"],
    "2026-12-12",
  );
  assertEquals(nov.state, "late");
  assertEquals(dec.state, "paid");
});

Deno.test("cross-month allocations cannot create money, including partial coverage", () => {
  const coverage = row({
    amount: 700.01,
    period_start: "2026-11-01",
    period_end: "2026-12-31",
  });
  const [nov, dec] = checkMonths(
    watch,
    [coverage],
    ["2026-11", "2026-12"],
    "2026-12-12",
  );
  assertEquals([nov.received, dec.received, dec.owed], [495, 205.01, 289.99]);
});

Deno.test("source keys override aliases and other income never settles rent", () => {
  const w = { ...watch, source_id: "one", kind: "lodging" };
  const r = checkPeriod(
    w,
    [
      row({ assignment_id: "two", category: "rent" }),
      row({ category: "other" }),
    ],
    "2026-11",
    "2026-11-10",
  );
  assertEquals([r.state, r.received], ["review", 0]);
});

Deno.test("unallocated late-month rent holds both periods for staff", () => {
  const w = { ...watch, source_id: "one", kind: "lodging" };
  const results = checkMonths(
    w,
    [row({
      assignment_id: "one",
      category: "rent",
      transaction_date: "2026-11-27",
    })],
    ["2026-11", "2026-12"],
    "2026-12-12",
  );
  assertEquals(results.map((r) => [r.state, r.received]), [["review", 0], [
    "review",
    0,
  ]]);
});

Deno.test("prorate a partial first month, use the start date and scheduled rate", () => {
  const r = checkPeriod(
    {
      ...watch,
      starts_on: "2026-11-16",
      rates: [{ from: "2026-11-16", to: null, rate: 300 }],
    },
    [],
    "2026-11",
    "2026-11-16",
  );
  assertEquals([r.expected, r.dueDate, r.state], [
    150,
    "2026-11-16",
    "due_today",
  ]);
});
