/** All inbound provider notifications are evidence, never settlement on their own. */
interface PaymentSource {
  inboundEmailId: string;
  provider: string;
  transactionId?: string | null;
  reviewReason?: string | null;
}

export async function recordEmailPayment(
  supabase: any,
  row: Record<string, unknown>,
  source: PaymentSource,
): Promise<{ id: string; duplicate: boolean }> {
  const { confirmation_number, ...ledger } = row;
  try {
    const { data, error } = await supabase.rpc("record_email_payment", {
      p_email: source.inboundEmailId,
      p_provider: source.provider,
      p_reference: source.transactionId || confirmation_number || null,
      p_row: ledger,
      p_review: source.reviewReason || null,
    });
    if (error || !data?.id) throw new Error(error?.code || "missing_receipt");
    return { id: data.id, duplicate: data.duplicate === true };
  } catch (err) {
    // Preserve a pointer to the original email even if its ledger transaction rolled back.
    // A lost RPC response may have committed, so replays must still use the original IDs.
    const { error } = await supabase.from("payment_email_reviews").upsert({
      inbound_email_id: source.inboundEmailId,
      reason: "Receipt write unconfirmed. Check existing entry before retrying.",
    }, { onConflict: "inbound_email_id", ignoreDuplicates: true });
    if (error) console.error("Could not queue payment email", source.inboundEmailId, error.code);
    throw err;
  }
}
