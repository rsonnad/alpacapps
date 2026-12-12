/** Inbound receipts are pending until reconciled. Match identity and intent separately. */
import { vehicleBill, type VehicleTerm } from "./vehicle-billing.ts";

export interface Rental {
  vehicleTerms?: VehicleTerm[];
  source_id: string;
  kind: "lease" | "vehicle" | "lodging";
  person_id: string | null;
  rental: string;
  name: string;
  payer_names: string[];
  monthly_rent: number;
  start_date: string;
  end_date: string | null;
}

export interface IncomingPayment {
  amount: number;
  senderName: string;
  method: "venmo" | "zelle" | "cashapp" | "coinbase" | "paypal";
  txnId: string | null;
  currency?: string;
  memo?: string | null;
}

export interface DepositCandidate {
  id: string;
  person_id: string;
  name: string;
  outstanding: number;
}

type Match =
  | { kind: "review"; reason: string; candidate?: Rental }
  | { kind: "deposit"; applicationId: string }
  | {
    kind: "rent";
    rental: Rental;
    period: { period_start: string; period_end: string } | null;
  };

const normal = (text: string) =>
  (text || "").normalize("NFKD").replace(/\p{M}/gu, "")
    .toLowerCase().replace(/['’]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const contains = (text: string, part: string) =>
  part.length >= 3 && (" " + text + " ").includes(" " + part + " ");

const months =
  "january february march april may june july august september october november december"
    .split(" ");

/** Accept one explicit month, resolving a missing year across Dec/Jan. Do not infer dates from receipt alone. */
function memoPeriod(memo: string, today: string) {
  const tokens = memo.split(" ");
  const named = months.flatMap((name, i) =>
    tokens.includes(name) || tokens.includes(name.slice(0, 3)) ||
      (i === 8 && tokens.includes("sept"))
      ? [i + 1]
      : []
  );
  const years = tokens.filter((t) => /^20\d\d$/.test(t));
  if (named.length > 1 || years.length > 1) return "ambiguous";
  if (!named.length) return null;
  const month = named[0];
  const [y, m] = today.split("-").map(Number);
  const year = years.length
    ? Number(years[0])
    : y + Math.round((m - month) / 12);
  const ym = year + "-" + String(month).padStart(2, "0");
  return {
    period_start: ym + "-01",
    period_end: new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10),
  };
}

export function routePayment(
  pay: IncomingPayment,
  rentals: Rental[],
  aliases: string[],
  applications: DepositCandidate[],
  today: string,
): Match {
  const sender = normal(pay.senderName);
  const memo = normal(pay.memo || "");
  const review = (reason: string, candidate?: Rental): Match => ({
    kind: "review",
    reason,
    candidate,
  });
  if (!sender || /^(external address|unknown)( |$)/.test(sender)) {
    return review("Unidentified payer");
  }
  const samePerson = (id: string | null) => !!id && aliases.includes(id);
  const payers = rentals.filter((r) =>
    samePerson(r.person_id) ||
    [r.name, ...(r.payer_names || [])].some((s) => {
      const n = normal(s);
      return n === sender ||
        (r.kind === "lease" && n.includes(" ") && contains(sender, n));
    })
  );
  const mentioned = rentals.filter((r) =>
    r.rental.split(",").some((s) => contains(memo, normal(s)))
  );
  const apps = applications.filter((a) =>
    samePerson(a.person_id) || normal(a.name) === sender
  );
  const deposit = /\b(deposit|deposits|security|reservation)\b/.test(memo);
  const nonRent =
    /\b(refund|fees?|damage|insurance|gas|utilities|reimbursement|loan|repairs?|parking|application|tolls?)\b/
      .test(memo);
  if (
    aliases.length > 1 ||
    (aliases.length &&
      [...payers, ...apps].some((r) => r.person_id && !samePerson(r.person_id)))
  ) {
    return review("Payer alias conflicts with another identity");
  }
  if (nonRent) {
    return review("Memo mentions expenses or other non-rent charges");
  }
  if (apps.length && !mentioned.length && (deposit || !payers.length)) {
    if (
      apps.length === 1 &&
      Math.round(apps[0].outstanding * 100) === Math.round(pay.amount * 100) &&
      apps[0].outstanding > 0
    ) {
      return { kind: "deposit", applicationId: apps[0].id };
    }
    return review(
      "Check the application and outstanding deposit before allocating",
    );
  }
  if (deposit || (apps.length && !mentioned.length)) {
    return review("Possible deposit or mixed receipt");
  }
  if (mentioned.length > 1) return review("Memo names multiple rentals");
  if (mentioned.length && !payers.includes(mentioned[0])) {
    return review("Memo names a rental but payer is unverified", mentioned[0]);
  }
  const matches = mentioned.length ? mentioned : payers;
  if (matches.length !== 1) {
    return review(
      matches.length
        ? "Multiple rentals for this payer"
        : "No verified rental for this payer",
    );
  }
  const r = matches[0];
  const period = memoPeriod(memo, today);
  if (period === "ambiguous") return review("More than one rental month", r);
  const amount = r.kind === "vehicle"
    ? vehicleBill(
      Number(r.monthly_rent),
      (period?.period_start || today).slice(0, 7),
      r.vehicleTerms,
    ).total
    : Number(r.monthly_rent);
  if (
    Math.round(amount * 100) !== Math.round(pay.amount * 100)
  ) {
    return review(
      `Amount differs from scheduled total of $${
        amount.toFixed(2)
      }. Check the month, partial payment or extras`,
      r,
    );
  }
  if (
    memo && !mentioned.length && !/\b(rent|rental|lease)\b/.test(memo) &&
    !memoPeriod(memo, today)
  ) {
    return review("Memo does not identify rent", r);
  }
  if (
    (period?.period_end || today) < r.start_date ||
    (r.end_date && (period?.period_start || today) > r.end_date)
  ) {
    return review("Payment falls outside the rental dates", r);
  }
  return { kind: "rent", rental: r, period };
}
