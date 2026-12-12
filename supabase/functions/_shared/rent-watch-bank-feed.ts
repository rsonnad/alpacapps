import { type LedgerRow, matches, type RentWatch } from "./rent-watch.ts";

const FEED_URL =
  "https://gjdvzzxsrzuorguwkaih.supabase.co/functions/v1/rent-payments-api/payments";
const PROPERTIES = ["alpacaplayhouse", "sharingwood", "unassigned"];

export interface FeedRow {
  id?: string;
  kind?: string;
  property?: string;
  transaction_date: string;
  amount: number;
  payer_label: string | null;
  description: string | null;
}

export function feedRowToLedger(r: FeedRow): LedgerRow {
  return {
    feed_id: r.id,
    feed_property: r.property || "unassigned",
    payer: r.payer_label || undefined,
    person_name: [r.payer_label, r.description].filter(Boolean).join(" ")
      .toLowerCase(),
    amount: Number(r.amount),
    transaction_date: r.transaction_date,
    period_start: null,
    period_end: null,
    status: "pending",
    is_test: false,
    direction: "income",
  };
}

// Pair one-to-one. Never discard a different payer or collapse repeated same-amount transfers.
export function dedupeAgainstLedger(
  feed: LedgerRow[],
  ledger: LedgerRow[],
  watches: RentWatch[] = [],
): LedgerRow[] {
  const available = ledger.filter((l) =>
    !l.is_test && ["completed", "pending"].includes(l.status)
  );
  const ids = new Set<string>();
  const norm = (s?: string | null) =>
    s?.toLowerCase().trim().replace(/\s+/g, " ");
  return feed.filter((f) => {
    if (f.feed_id && ids.has(f.feed_id)) return false;
    if (f.feed_id) ids.add(f.feed_id);
    if (f.feed_id && available.some((l) => l.notes?.includes(f.feed_id!))) {
      return false;
    }
    const candidates = watches.filter((w) => matches(w, f));
    const i = available.findIndex((l) =>
      l.transaction_date === f.transaction_date &&
      Number(l.amount) === Number(f.amount) &&
      !!norm(f.payer || f.person_name) &&
      (norm(l.payer || l.person_name) === norm(f.payer || f.person_name) ||
        (candidates.length === 1 && matches(candidates[0], l) &&
          l.status === "completed" &&
          ["rent", "prorated_rent", "vehicle_rent"].includes(l.category || "")))
    );
    if (i < 0) return true;
    available.splice(i, 1);
    return false;
  });
}

export async function fetchBankFeed(
  since: string,
): Promise<{ rows: LedgerRow[]; error: string | null }> {
  const key = Deno.env.get("RENT_PAYMENTS_API_KEY");
  if (!key) return { rows: [], error: "RENT_PAYMENTS_API_KEY not set" };
  const errors: string[] = [];
  const groups = await Promise.all(PROPERTIES.map(async (property) => {
    try {
      const res = await fetch(
        `${FEED_URL}?property=${property}&date_from=${since}`,
        {
          headers: { "x-api-key": key, "x-agent-name": "alpacapps-rent-watch" },
          signal: AbortSignal.timeout(7000),
        },
      );
      if (!res.ok) throw new Error();
      const body = await res.json();
      if (!Array.isArray(body.rows) || body.count > body.rows.length) {
        throw new Error();
      }
      return body.rows.filter((r: FeedRow) =>
        r.amount > 0 && r.kind !== "cash_out" && r.kind !== "mailbox" &&
        r.kind !== "short_term"
      )
        .map((r: FeedRow) => feedRowToLedger({ ...r, property }));
    } catch {
      errors.push(property);
      return [];
    }
  }));
  return {
    rows: groups.flat(),
    error: errors.length ? "Unavailable: " + errors.join(", ") : null,
  };
}
