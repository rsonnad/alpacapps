export type VehicleTerm = {
  vehicle_rental_id: string;
  effective_month: string;
  fsd_amount: number;
  rental_tax_mode: "included" | "separate" | "exempt" | "review";
  rental_tax_amount: number | null;
};

export async function loadVehicleTerms(db: any): Promise<VehicleTerm[]> {
  const { data, error, count } = await db.from("vehicle_billing_terms")
    .select(
      "vehicle_rental_id,effective_month,fsd_amount,rental_tax_mode,rental_tax_amount",
      { count: "exact" },
    );
  if (error || !data || count !== data.length) {
    throw error || new Error("Incomplete vehicle billing terms");
  }
  return data;
}

// Recurring subscription charges are per billing month, not per day.
// The vendor total includes its tax. Vehicle rental tax is a separate determination.
export function vehicleBill(
  base: number,
  month: string,
  terms: VehicleTerm[] = [],
) {
  const term = terms.filter((t) => t.effective_month.slice(0, 7) <= month)
    .sort((a, b) => b.effective_month.localeCompare(a.effective_month))[0];
  const fsd = Number(term?.fsd_amount || 0);
  const taxMode = term?.rental_tax_mode || "review";
  const tax = taxMode === "separate" ? Number(term.rental_tax_amount) : 0;
  const total =
    (Math.round(base * 100) + Math.round(fsd * 100) + Math.round(tax * 100)) /
    100;
  const detail = [`Base $${base.toFixed(2)}`];
  if (fsd) detail.push(`FSD $${fsd.toFixed(2)}`);
  if (taxMode === "separate") detail.push(`Rental tax $${tax.toFixed(2)}`);
  if (taxMode === "included") detail.push("Rental tax included");
  if (taxMode === "exempt") detail.push("Rental tax exempt");
  if (taxMode === "review") detail.push("Rental tax pending review");
  return { base, fsd, tax, taxMode, total, detail: detail.join(" · ") };
}
