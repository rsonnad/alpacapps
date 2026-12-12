import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  type IncomingPayment,
  type Rental,
  routePayment,
} from "./payment-routing.ts";
import { parseVenmoPayment, parseZellePayment } from "./payment-email-parse.ts";

const car: Rental = {
  kind: "vehicle",
  source_id: "automobile",
  person_id: "user1",
  name: "Jo López",
  rental: "White Breeze",
  monthly_rent: 300,
  start_date: "2026-01-01",
  end_date: null,
  payer_names: ["jo lopez"],
};
const room: Rental = {
  ...car,
  kind: "lodging",
  source_id: "room",
  rental: "West Trailer",
};
const lease: Rental = {
  ...room,
  kind: "lease",
  source_id: "lease",
  rental: "Sharingwood 1A",
  payer_names: ["North Woods"],
};
const pay: IncomingPayment = {
  amount: 300,
  senderName: "Jo Lopez",
  method: "venmo",
  txnId: "42",
};
const today = "2026-12-10";
const deposit = {
  id: "app",
  person_id: "user1",
  name: "Jo Lopez",
  outstanding: 300,
};

Deno.test("Venmo repeated headers, Unicode name, memo and ID identify car over lodging", () => {
  const header = "Jo López paid you $300.00 ";
  const v = parseVenmoPayment(
    header + header +
      "White Breeze January 🚗 See transaction Transaction ID: 123",
    "venmo.com",
  )!;
  assertEquals(v.senderName, "Jo López");
  assertEquals(v.transactionId, "123");
  assertEquals(v.memo, "White Breeze January");
  assertEquals(routePayment({ ...pay, ...v }, [room, car], [], [], today), {
    kind: "rent",
    rental: car,
    period: { period_start: "2027-01-01", period_end: "2027-01-31" },
  });
});
Deno.test("US Bank receipt identifies lease payer alias and month instead of a memo amount", () => {
  const z = parseZellePayment(
    "A new payment of $300.00 from North Woods LLC was deposited. Message from North Woods LLC: Dec rent The money is available.",
  )!;
  assertEquals(z.memo, "Dec rent");
  assertEquals(
    routePayment({ ...pay, ...z, method: "zelle" }, [lease], [], [], today),
    {
      kind: "rent",
      rental: lease,
      period: { period_start: "2026-12-01", period_end: "2026-12-31" },
    },
  );
});
Deno.test("bank credit formats retain sender names and references", () => {
  assertEquals(
    parseZellePayment("You received $300.00 from Jo Lopez with Zelle.")
      ?.senderName,
    "Jo Lopez",
  );
  assertEquals(
    parseZellePayment("Jo López sent you $300.00")?.senderName,
    "Jo López",
  );
  assertEquals(
    parseZellePayment(
      "deposited the $300.00 payment from JO LOPEZ (confirmation number 123)",
    )?.confirmationNumber,
    "123",
  );
  assertEquals(parseZellePayment("You sent $300.00 to Jo Lopez."), null);
  assertEquals(
    parseVenmoPayment("You paid Jo Lopez $300.00", "venmo.com"),
    null,
  );
});
Deno.test("confirmed alias and named room can disambiguate same payer", () => {
  const r = routePayment(
    {
      ...pay,
      senderName: "Alias Name",
      memo: "West trailer rent November 2026",
    },
    [car, room],
    ["user1"],
    [],
    today,
  );
  assertEquals(r, {
    kind: "rent",
    rental: room,
    period: { period_start: "2026-11-01", period_end: "2026-11-30" },
  });
});
Deno.test("a rental name cannot override conflicting identity or missing payer evidence", () => {
  const p = { ...pay, memo: car.rental };
  assertEquals(routePayment(p, [car], ["user2"], [], today).kind, "review");
  assertEquals(
    routePayment({ ...p, senderName: "Other Payer" }, [car], [], [], today)
      .kind,
    "review",
  );
  assertEquals(
    routePayment(
      { ...p, senderName: "External Address" },
      [car],
      ["user1"],
      [],
      today,
    ).kind,
    "review",
  );
  assertEquals(
    routePayment({ ...p, senderName: "North Woodsman" }, [lease], [], [], today)
      .kind,
    "review",
  );
});
Deno.test("hold partials, mismatched rates and ambiguous allocation", () => {
  for (const amount of [100, 400]) {
    const result = routePayment(
      { ...pay, amount, memo: "White Breeze December" },
      [car],
      [],
      [],
      today,
    );
    assertEquals(result.kind, "review");
    if (result.kind === "review") {
      assertEquals(result.candidate?.source_id, "automobile");
    }
  }
  assertEquals(routePayment(pay, [car, room], [], [], today).kind, "review");
  for (
    const memo of [
      "White Breeze and West Trailer",
      "November/December",
      "rent and deposit",
      "insurance",
      "gas",
      "birthday present",
      "May 2025",
    ]
  ) {
    assertEquals(
      routePayment({ ...pay, memo }, [car, room], [], [], today).kind,
      "review",
    );
  }
});
Deno.test("deposit proposals require matching person, exact amount and a single application", () => {
  assertEquals(routePayment(pay, [], [], [deposit], today), {
    kind: "deposit",
    applicationId: "app",
  });
  assertEquals(
    routePayment({ ...pay, amount: 900 }, [], [], [deposit], today).kind,
    "review",
  );
  assertEquals(
    routePayment(
      { ...pay, senderName: "Other Payer" },
      [],
      [],
      [deposit],
      today,
    ).kind,
    "review",
  );
  assertEquals(
    routePayment(pay, [], [], [deposit, deposit], today).kind,
    "review",
  );
  assertEquals(routePayment(pay, [car], [], [deposit], today).kind, "review");
});
Deno.test("single verified rental with no stated month stays unallocated by period", () => {
  assertEquals(routePayment(pay, [room], [], [], today), {
    kind: "rent",
    rental: room,
    period: null,
  });
});

Deno.test("Venmo preserves alphanumeric transaction IDs", () => {
  const receipt = parseVenmoPayment(
    "Test Example paid you $250.00 Rent Transaction ID: 7AB12345XYZ",
    "venmo.com",
  );
  assertEquals(receipt?.transactionId, "7AB12345XYZ");
});
