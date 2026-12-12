/**
 * Rent watch: decide, per watched payer and per month, whether rent has arrived.
 * Pure functions so they can be tested without a database. Dates are 'YYYY-MM-DD'
 * strings (Chicago calendar dates); months are 'YYYY-MM'.
 */

export interface RentWatch {
  label: string;
  name?: string;               // renter name alone, for the email table
  rental?: string;             // what they rent, for the email table
  match_names: string[];       // lowercase substrings matched against ledger.person_name
  expected_amount: number;
  due_day: number;             // day of month rent is due
  prepay_days: number;         // a payment this many days before the 1st still counts for the month
  starts_on: string | null;
  ends_on: string | null;
  person_id?: string | null;   // ledger rows with this person_id count even if the name differs
}

export interface LedgerRow {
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

/** Money that is not rent: deposits, fees and refunds never count toward a month's rent. */
const NOT_RENT = new Set([
  "security_deposit", "move_in_deposit", "pet_deposit", "application_fee", "refund",
  "event_rental_fee", "event_reservation_fee", "event_cleaning_deposit",
]);

export type RentState = "paid" | "partial" | "waiting" | "due_today" | "late" | "inactive";

export interface PeriodResult {
  label: string;
  month: string;
  state: RentState;
  expected: number;
  received: number;
  owed: number;
  daysLate: number;
  payments: { date: string; amount: number }[];   // the rows counted for this month, oldest first
  name?: string;
  rental?: string;
}

const COUNTS = new Set(["pending", "completed"]);

function monthStart(month: string): string { return `${month}-01`; }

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
  return Math.round((Date.parse(a + "T12:00:00Z") - Date.parse(b + "T12:00:00Z")) / 86400000);
}

function round2(n: number): number { return Math.round(n * 100) / 100; }

function countsForMonth(w: RentWatch, r: LedgerRow, month: string): boolean {
  if (r.direction !== "income" || r.is_test || !COUNTS.has(r.status)) return false;
  if (r.category && NOT_RENT.has(r.category)) return false;
  const name = (r.person_name || "").toLowerCase();
  const byPerson = !!w.person_id && r.person_id === w.person_id;
  if (!byPerson && !w.match_names.some((n) => n && name.includes(n.toLowerCase()))) return false;
  const start = monthStart(month);
  const end = monthEnd(month);
  if (r.period_start) {
    const pEnd = r.period_end || r.period_start;
    return r.period_start <= end && pEnd >= start;
  }
  return r.transaction_date >= addDays(start, -w.prepay_days) && r.transaction_date <= end;
}

function isActive(w: RentWatch, month: string): boolean {
  return !((w.starts_on && w.starts_on > monthEnd(month)) || (w.ends_on && w.ends_on < monthStart(month)));
}

/** Turn the rows already chosen for a month into its result. */
function resultFor(w: RentWatch, counted: LedgerRow[], month: string, today: string): PeriodResult {
  const base = {
    label: w.label, name: w.name, rental: w.rental, month,
    expected: w.expected_amount, received: 0, owed: w.expected_amount, daysLate: 0,
    payments: [] as { date: string; amount: number }[],
  };
  if (!isActive(w, month)) return { ...base, state: "inactive", owed: 0 };
  base.payments = counted
    .map((r) => ({ date: r.transaction_date, amount: Number(r.amount) || 0 }))
    .sort((a, b) => a.date.localeCompare(b.date));
  const received = round2(counted.reduce((t, r) => t + (Number(r.amount) || 0), 0));
  const owed = Math.max(0, round2(w.expected_amount - received));
  if (owed === 0) return { ...base, state: "paid", received, owed: 0 };

  const dueDate = `${month}-${String(w.due_day).padStart(2, "0")}`;
  const daysLate = dayDiff(today, dueDate);
  if (daysLate < 0) return { ...base, state: "waiting", received, owed };
  if (daysLate === 0) return { ...base, state: "due_today", received, owed };
  return { ...base, state: received > 0 ? "partial" : "late", received, owed, daysLate };
}

/** One month on its own. A payment with no period can count for two months here; use checkMonths for several. */
export function checkPeriod(w: RentWatch, rows: LedgerRow[], month: string, today: string): PeriodResult {
  return resultFor(w, rows.filter((r) => countsForMonth(w, r, month)), month, today);
}

/**
 * Several months at once (oldest first). Rows with a period count for the months they name. A row with
 * no period counts for one month only: the oldest month it could belong to that is still short, else
 * the newest one. So one payment late in a month never pays both that month and the next.
 */
export function checkMonths(w: RentWatch, rows: LedgerRow[], months: string[], today: string): PeriodResult[] {
  const sorted = [...months].sort();
  const chosen = new Map<string, LedgerRow[]>(sorted.map((m) => [m, []]));
  const total = (m: string) => chosen.get(m)!.reduce((t, r) => t + (Number(r.amount) || 0), 0);
  for (const r of rows) {
    if (!r.period_start) continue;
    for (const m of sorted) if (countsForMonth(w, r, m)) chosen.get(m)!.push(r);
  }
  const undated = rows.filter((r) => !r.period_start).sort((a, b) => a.transaction_date.localeCompare(b.transaction_date));
  for (const r of undated) {
    const fits = sorted.filter((m) => isActive(w, m) && countsForMonth(w, r, m));
    if (!fits.length) continue;
    const target = fits.find((m) => round2(total(m)) < w.expected_amount) ?? fits[fits.length - 1];
    chosen.get(target)!.push(r);
  }
  return sorted.map((m) => resultFor(w, chosen.get(m)!, m, today));
}

/** Always on the 1st and 2nd; after that only while something is unpaid. */
export function shouldSendDigest(today: string, anyUnpaid: boolean): boolean {
  const day = Number(today.slice(8, 10));
  return day <= 2 || anyUnpaid;
}
