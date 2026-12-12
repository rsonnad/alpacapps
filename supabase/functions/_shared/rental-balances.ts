import {
  checkMonths,
  type LedgerRow,
  matches,
  type RentWatch,
} from "./rent-watch.ts";
import { dedupeAgainstLedger, fetchBankFeed } from "./rent-watch-bank-feed.ts";

import { loadVehicleTerms, vehicleBill } from "./vehicle-billing.ts";

export function chicagoDate() {
  return new Date().toLocaleDateString("en-CA", {
    timeZone: "America/Chicago",
  });
}

export async function rentalBalances(db: any, today = chicagoDate()) {
  const month = today.slice(0, 7);
  const [y, m] = month.split("-").map(Number);
  const prev = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
  const since = new Date(Date.UTC(y, m - 2, -14)).toISOString().slice(0, 10);
  const [renters, settings, cars, ledger, feed, reviews, terms] = await Promise
    .all([
      db.from("current_renters").select("*"),
      db.from("rent_reminder_settings").select("*"),
      db.from("vehicle_rentals").select("id,rate_schedule,status,end_date").eq(
        "status",
        "active",
      ),
      db.from("ledger").select(
        "notes,person_name,person_id,category,amount,transaction_date,period_start,period_end,status,is_test,direction,assignment_id,vehicle_rental_id,property_lease_id",
        { count: "exact" },
      )
        .eq("direction", "income").eq("is_test", false).in("status", [
          "completed",
          "pending",
        ])
        .or(
          `transaction_date.gte.${since},period_end.gte.${prev}-01,period_start.gte.${prev}-01`,
        ),
      fetchBankFeed(since),
      db.from("payment_email_reviews").select("inbound_email_id", {
        count: "exact",
        head: true,
      }).is("resolved_at", null),
      loadVehicleTerms(db),
    ]);
  for (const q of [renters, settings, cars, ledger, reviews]) {
    if (q.error) throw q.error;
  }
  if (ledger.count !== ledger.data.length) throw new Error("Incomplete ledger");
  const watches: RentWatch[] = renters.data.map((r: any) => ({
    source_id: r.source_id,
    kind: r.kind,
    label: r.name + " (" + r.rental + ")",
    name: r.name,
    rental: r.rental,
    match_names: (r.payer_names || []).filter(Boolean),
    expected_amount: Number(r.monthly_rent),
    due_day: r.due_day || 1,
    prepay_days: 14,
    starts_on: r.start_date,
    ends_on: r.end_date,
    person_id: r.person_id,
    vehicleTerms: terms.filter((t) => t.vehicle_rental_id === r.source_id),
    rates: cars.data.find((v: any) => v.id === r.source_id)?.rate_schedule,
  }));
  const rows: LedgerRow[] = [
    ...ledger.data,
    ...dedupeAgainstLedger(feed.rows, ledger.data, watches),
  ];
  for (const row of rows) {
    row.ambiguous = watches.filter((w) => matches(w, row)).length > 1;
  }
  const balances = watches.map((watch, i) => ({
    renter: renters.data[i],
    setting: settings.data.find((s: any) => s.source_id === watch.source_id),
    periods: checkMonths(watch, rows, [prev, month], today),
  }));
  const warnings: string[] = [];
  const next = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);
  for (const w of watches) {
    if (w.kind !== "vehicle" || (w.ends_on && w.ends_on < next + "-01")) {
      continue;
    }
    const rate = w.rates?.find((t) =>
      t.from <= next + "-01" && (!t.to || t.to >= next + "-01")
    );
    const bill = vehicleBill(
      Number(rate?.rate ?? w.expected_amount),
      next,
      w.vehicleTerms,
    );
    warnings.push(
      w.rental + " · " + next + " estimate $" + bill.total.toFixed(2) + " · " +
        bill.detail +
        (bill.fsd ? ". Verify the renewal against Tesla before billing." : ""),
    );
  }
  if (feed.error) {
    warnings.push("Bank feed unavailable. Hold reminders. " + feed.error);
  }
  if (reviews.count) {
    warnings.push(reviews.count + " payment email(s) awaiting review.");
  }
  const stale = cars.data.filter((v: any) => v.end_date && v.end_date < today);
  if (stale.length) {
    warnings.push(
      stale.length +
        " active vehicle rental(s) past their end date. Verify renewals.",
    );
  }
  return {
    today,
    balances,
    warnings,
    feedError: feed.error,
    reviewCount: reviews.count,
  };
}
