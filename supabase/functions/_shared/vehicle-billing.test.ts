import {
  assertEquals,
  assertStringIncludes,
} from "https://deno.land/std@0.224.0/assert/mod.ts";
import { vehicleBill, type VehicleTerm } from "./vehicle-billing.ts";
import { type Rental, routePayment } from "./payment-routing.ts";
import { checkPeriod } from "./rent-watch.ts";
import { buildTenantEmail } from "./tenant-rent-reminders.ts";

function term(date: string, fsd: number): VehicleTerm {
  return {
    vehicle_rental_id: "car",
    effective_month: date + "-01",
    fsd_amount: fsd,
    rental_tax_mode: "review",
    rental_tax_amount: null,
  };
}
const terms = [
  term("2027-01", 105.68),
  term("2026-11", 99),
  term("2026-12", 100),
  term("2026-10", 100),
];
const rental: Rental = {
  source_id: "car",
  kind: "vehicle",
  person_id: "p",
  name: "Alex Example",
  rental: "Model 3",
  payer_names: ["alex example"],
  monthly_rent: 295,
  start_date: "2026-09-01",
  end_date: null,
  vehicleTerms: terms,
};
Deno.test("price changes take effect once and never change a prior month", () => {
  assertEquals(
    ["2026-09", "2026-10", "2026-11", "2026-12", "2027-01", "2027-02"].map(
      (m) => vehicleBill(295, m, terms).total,
    ),
    [295, 395, 394, 395, 400.68, 400.68],
  );
  assertEquals(
    vehicleBill(295, "2027-02", [...terms, term("2027-02", 0)]).total,
    295,
  );
});
Deno.test("only approved separate vehicle tax adds to the vendor gross", () => {
  const t = term("2027-01", 105.68);
  assertEquals(
    vehicleBill(295, "2027-01", [{ ...t, rental_tax_mode: "included" }]).total,
    400.68,
  );
  const b = vehicleBill(295, "2027-01", [{
    ...t,
    rental_tax_mode: "separate",
    rental_tax_amount: 25.04,
  }]);
  assertEquals(b.total, 425.72);
  assertStringIncludes(b.detail, "Rental tax $25.04");
});
Deno.test("early Venmo receipt uses memo month for FSD plus base, underpayment held", () => {
  const pay = {
    senderName: "Alex Example",
    method: "venmo" as const,
    amount: 400.68,
    memo: "Model 3 January",
    txnId: "test",
  };
  assertEquals(routePayment(pay, [rental], [], [], "2026-12-29").kind, "rent");
  assertEquals(
    routePayment({ ...pay, amount: 395 }, [rental], [], [], "2026-12-29").kind,
    "review",
  );
});
Deno.test("posted $395 nets zero for December, outside dates no subscription is charged", () => {
  const watch = {
    label: "Car",
    kind: "vehicle",
    source_id: "car",
    match_names: [],
    expected_amount: 295,
    due_day: 1,
    prepay_days: 14,
    starts_on: "2026-12-01",
    ends_on: null,
    vehicleTerms: terms,
  };
  const payment = {
    person_name: "Alex Example",
    vehicle_rental_id: "car",
    amount: 395,
    category: "vehicle_rent",
    status: "completed",
    direction: "income",
    is_test: false,
    transaction_date: "2026-12-01",
    period_start: "2026-12-01",
    period_end: "2026-12-31",
  };
  const dec = checkPeriod(watch, [payment], "2026-12", "2026-12-12");
  assertEquals([dec.state, dec.received, dec.owed, dec.bill?.fsd], [
    "paid",
    395,
    0,
    100,
  ]);
  assertEquals(checkPeriod(watch, [], "2026-11", "2026-12-12").expected, 0);
  const jan = checkPeriod(watch, [], "2027-01", "2027-01-01");
  const preview = buildTenantEmail("Alex", "Model 3", jan, 0, []);
  assertStringIncludes(preview.text, "$400.68");
  assertStringIncludes(preview.html, "FSD $105.68");
});
