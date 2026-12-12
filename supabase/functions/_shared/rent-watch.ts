/**
 * Rent watch: decide, per watched payer and per month, whether rent has arrived.
 * Pure functions so they can be tested without a database. Dates are 'YYYY-MM-DD'
 * strings (Chicago calendar dates); months are 'YYYY-MM'.
 */

import { vehicleBill, type VehicleTerm } from "./vehicle-billing.ts";

export interface RentWatch {
  vehicleTerms?: VehicleTerm[];
  source_id?: string;
  kind?: string;
  rates?: { from: string; to: string | null; rate: number }[];
  label: string;
  name?: string; // renter name alone, for the email table
  rental?: string; // what they rent, for the email table
  match_names: string[]; // lowercase substrings matched against ledger.person_name
  expected_amount: number;
  due_day: number; // day of month rent is due
  prepay_days: number; // a payment this many days before the 1st still counts for the month
  starts_on: string | null;
  ends_on: string | null;
  person_id?: string | null; // ledger rows with this person_id count even if the name differs
}

export interface LedgerRow {
  assignment_id?: string | null;
  vehicle_rental_id?: string | null;
  property_lease_id?: string | null;
  notes?: string;
  feed_id?: string;
  feed_property?: string;
  payer?: string;
  payment_method?: string;
  ambiguous?: boolean;
  person_name: string | null;
  amount: number;
  transaction_date: string;
  period_start: string | null;
  period_end: string | null;
  status: string;
  is_test: boolean;
  direction: string;
  person_id?: string | null;
  category?: string | null;
}

export type RentState =
  | "review"
  | "paid"
  | "partial"
  | "waiting"
  | "due_today"
  | "late"
  | "inactive";

export interface PeriodResult {
  bill?: ReturnType<typeof vehicleBill>;
  dueDate?: string;
  review?: string[];
  excess?: number;
  label: string;
  month: string;
  state: RentState;
  expected: number;
  received: number;
  owed: number;
  daysLate: number;
  payments: { date: string; amount: number }[]; // the rows counted for this month, oldest first
  name?: string;
  rental?: string;
}

function monthStart(month: string): string {
  return `${month}-01`;
}

function monthEnd(month: string): string {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${month}-${String(last).padStart(2, "0")}`;
}

function addDays(date: string, days: number): string {
  const d = new Date(date + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function dayDiff(a: string, b: string): number {
  return Math.round(
    (Date.parse(a + "T12:00:00Z") - Date.parse(b + "T12:00:00Z")) / 86400000,
  );
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function matches(w: RentWatch, r: LedgerRow): boolean {
  if (
    r.direction !== "income" || r.is_test ||
    !["pending", "completed"].includes(r.status) || !(Number(r.amount) > 0)
  ) return false;
  const linked = r.assignment_id || r.vehicle_rental_id || r.property_lease_id;
  if (linked) return w.source_id === linked;
  if (r.feed_property === "sharingwood" && w.kind !== "lease") return false;
  if (r.feed_property === "alpacaplayhouse" && w.kind === "lease") return false;
  if (w.person_id && r.person_id) return r.person_id === w.person_id;
  const norm = (s: string) =>
    " " + s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim() + " ";
  const name = norm(r.person_name || "");
  return w.match_names.some((n) => n.trim() && name.includes(norm(n)));
}

function expected(w: RentWatch, m: string) {
  const start = monthStart(m), end = monthEnd(m);
  let sum = 0;
  for (let d = start; d <= end; d = addDays(d, 1)) {
    if ((w.starts_on && d < w.starts_on) || (w.ends_on && d > w.ends_on)) {
      continue;
    }
    const rate = w.rates?.find((x) => x.from <= d && (!x.to || x.to >= d));
    sum += Number(rate?.rate ?? w.expected_amount);
  }
  return round2(sum / Number(end.slice(-2)));
}

export function checkPeriod(
  w: RentWatch,
  rows: LedgerRow[],
  month: string,
  today: string,
) {
  return checkMonths(w, rows, [month], today)[0];
}

// Assign money once in integer cents. Ambiguous receipts hold contact until reconciled.
export function checkMonths(
  w: RentWatch,
  rows: LedgerRow[],
  months: string[],
  today: string,
): PeriodResult[] {
  const periods = [...new Set(months)].sort().map((month): PeriodResult => {
    const due = month + "-" + String(w.due_day).padStart(2, "0");
    const dueDate = w.starts_on && w.starts_on > due ? w.starts_on : due;
    const base = expected(w, month);
    const bill = base && w.kind === "vehicle"
      ? vehicleBill(base, month, w.vehicleTerms)
      : undefined;
    const amount = bill?.total ?? base;
    return {
      label: w.label,
      name: w.name,
      rental: w.rental,
      month,
      bill,
      expected: amount,
      received: 0,
      owed: amount,
      state: "inactive",
      payments: [],
      daysLate: Math.max(0, dayDiff(today, dueDate)),
      dueDate,
      review: [],
    };
  });
  const selected = rows.filter((r) => matches(w, r)).sort((a, b) =>
    Number(!!b.period_start) - Number(!!a.period_start) ||
    a.transaction_date.localeCompare(b.transaction_date)
  );
  for (const r of selected) {
    const fits = periods.filter((p) =>
      p.expected &&
      (r.period_start
        ? r.period_start <= monthEnd(p.month) &&
          (r.period_end || r.period_start) >= monthStart(p.month)
        : r.transaction_date >= addDays(monthStart(p.month), -w.prepay_days) &&
          r.transaction_date <= monthEnd(p.month))
    );
    if (!fits.length) continue;
    const category = r.category;
    if (
      category &&
      !["rent", "prorated_rent", "vehicle_rent", "other"].includes(category)
    ) continue;
    const reason = r.ambiguous
      ? "Multiple possible rentals"
      : r.feed_property
      ? "Bank receipt needs reconciliation"
      : r.status === "pending"
      ? "Pending receipt"
      : category === "other"
      ? "Unclassified income"
      : w.source_id && !r.period_start
      ? "Confirm rental period"
      : w.kind && (w.kind === "vehicle"
          ? category !== "vehicle_rent"
          : category === "vehicle_rent")
      ? "Check rental category"
      : r.period_start && r.period_start < monthStart(periods[0].month)
      ? "Check earlier allocation"
      : "";
    if (reason) {
      for (const p of fits) {
        p.review!.push(
          reason + " $" + Number(r.amount).toFixed(2) + " on " +
            r.transaction_date,
        );
      }
      continue;
    }
    let cents = Math.round(Number(r.amount) * 100);
    const targets = r.period_start
      ? fits
      : [fits.find((p) => p.owed > 0) || fits[fits.length - 1]];
    for (const p of targets) {
      const applied = Math.min(cents, Math.round(p.owed * 100));
      if (applied <= 0) continue;
      p.received = round2(p.received + applied / 100);
      p.owed = round2(p.expected - p.received);
      p.payments.push({ date: r.transaction_date, amount: applied / 100 });
      cents -= applied;
    }
    if (cents) {
      const last = targets[targets.length - 1];
      last.excess = round2((last.excess || 0) + cents / 100);
      last.review!.push("Unallocated excess $" + (cents / 100).toFixed(2));
    }
  }
  for (const p of periods) {
    p.payments.sort((a, b) => a.date.localeCompare(b.date));
    p.state = !p.expected
      ? "inactive"
      : p.review!.length
      ? "review"
      : !p.owed
      ? "paid"
      : today < p.dueDate!
      ? "waiting"
      : today === p.dueDate
      ? "due_today"
      : p.received
      ? "partial"
      : "late";
  }
  return periods;
}

/** Always on the 1st and 2nd; after that only while something is unpaid. */
export function shouldSendDigest(today: string, anyUnpaid: boolean): boolean {
  const day = Number(today.slice(8, 10));
  return day <= 2 || anyUnpaid;
}
