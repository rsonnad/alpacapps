import { recordEmailPayment } from "./payment-ledger.ts";
import { parsePaymentString } from "../record-payment/payment-parser.ts";

function assert(ok: unknown) {
  if (!ok) throw new Error("Expected payment invariant");
}

Deno.test("Zelle confirmation is a provider reference, never a ledger column", async () => {
  const client = {
    rpc: (fn: string, p: any) => {
      assert(fn === "record_email_payment" && p.p_reference === "123" && p.p_email === "email");
      assert(!("confirmation_number" in p.p_row));
      return { data: { id: "existing", duplicate: true } };
    },
  };
  const result = await recordEmailPayment(client, { confirmation_number: "123" }, {
    inboundEmailId: "email", provider: "zelle",
  });
  assert(result.id === "existing" && result.duplicate);
});

Deno.test("a missing receipt or database error queues the email and fails", async () => {
  for (const response of [{ data: null }, { error: { code: "PGRST204" } }]) {
    let queued = false;
    const client = {
      rpc: () => response,
      from: (table: string) => ({
        upsert(row: any) {
          queued = table === "payment_email_reviews" && row.inbound_email_id === "email";
          return {};
        },
      }),
    };
    let failed = false;
    try {
      await recordEmailPayment(client, {}, { inboundEmailId: "email", provider: "venmo" });
    } catch {
      failed = true;
    }
    assert(queued && failed);
  }
});

Deno.test("paste parser keeps the incoming amount separate from the account balance", () => {
  const p = parsePaymentString("12/01/2026\nCREDIT\nZELLE FROM Alex Example$1,195.00$7,965.45");
  assert(p.amount === 1195 && p.balance === 7965.45 && p.sender_name === "Alex Example");
});

Deno.test("paste parser rejects debit, malformed, multiple and outbound transactions", () => {
  for (const text of [
    "DEBIT\nVENMO TO Alex $500.00 $1,234.56",
    "VENMO TO Alex $500.00",
    "ZELLE FROM Alex -$500.00",
    "ZELLE FROM Alex $100.009",
    "02/31/2026\nZELLE FROM Alex $50",
    "ZELLE FROM Alex $50\nZELLE FROM Sam $40",
  ]) assert(parsePaymentString(text).amount === null);
});
