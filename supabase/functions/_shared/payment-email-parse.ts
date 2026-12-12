export interface ZellePayment {
  amount: number;
  senderName: string;
  confirmationNumber: string | null;
  bank: string;
  memo?: string | null;
}

/**
 * Parse Zelle payment details from email body text.
 */
export function parseZellePayment(bodyText: string): ZellePayment | null {
  // Normalize: collapse all whitespace (newlines, tabs, multiple spaces) into single spaces
  // Gmail forwarding and email clients insert line breaks mid-sentence
  const normalized = bodyText.replace(/\s+/g, " ");

  // Charles Schwab format:
  // "deposited the $130.00 payment from MAYA WHITE (confirmation number 4864859525)"
  const schwabPattern =
    /deposited the \$([\d,]+\.\d{2}) payment from (.+?) \(confirmation number (\d+)\)/i;
  const schwabMatch = normalized.match(schwabPattern);
  if (schwabMatch) {
    return {
      amount: parseFloat(schwabMatch[1].replace(/,/g, "")),
      senderName: schwabMatch[2].trim(),
      confirmationNumber: schwabMatch[3],
      bank: "schwab",
    };
  }

  // Check the structured US Bank deposit before matching arbitrary memo text.
  const usDeposit = normalized.match(
    /A new (?:Zelle\S{0,2} )?payment of \$([\d,]+\.\d{2}) from (.+?) was deposited/i,
  );
  if (usDeposit) {
    const note = normalized.match(
      /Message from .+?: (.+?)(?: The money is| \*|$)/i,
    );
    return {
      amount: Number(usDeposit[1].replace(/,/g, "")),
      senderName: usDeposit[2].trim(),
      confirmationNumber: null,
      bank: "usbank",
      memo: note?.[1].trim().slice(0, 140) || null,
    };
  }
  // Chase format: "sent you $X.XX" or "You received $X.XX from NAME"
  const sent = normalized.match(
    /([\p{L}][\p{L}\p{M} &.’'-]{1,60}?) sent you \$([\d,]+\.\d{2})(?!\d)/iu,
  );
  if (sent) {
    return {
      amount: Number(sent[2].replace(/,/g, "")),
      senderName: sent[1].trim(),
      confirmationNumber: null,
      bank: "zelle",
    };
  }
  const chasePattern =
    /received \$([\d,]+\.\d{2})\s+(?:from|by)\s+(.+?)(?: via Zelle| with Zelle| on |\s*\.|$)/im;
  const chaseMatch = normalized.match(chasePattern);
  if (chaseMatch) {
    return {
      amount: parseFloat(chaseMatch[1].replace(/,/g, "")),
      senderName: chaseMatch[2].trim(),
      confirmationNumber: null,
      bank: "chase",
    };
  }

  // Bank of America format: "A Zelle payment of $X.XX was received from NAME"
  const boaPattern =
    /Zelle payment of \$([\d,]+\.\d{2}) was received from (.+?)(?:\s*\.|$)/im;
  const boaMatch = normalized.match(boaPattern);
  if (boaMatch) {
    return {
      amount: parseFloat(boaMatch[1].replace(/,/g, "")),
      senderName: boaMatch[2].trim(),
      confirmationNumber: null,
      bank: "boa",
    };
  }

  // US Bank format (from sender's bank perspective):
  // "Your Zelle payment of $999.77 to Alpaca Playhouse has been deposited."
  // This is inbound — someone sent money TO Alpaca Playhouse via their US Bank account.
  // Sender name comes from the email's From or account info, not the body text.
  // We extract the amount; sender name needs to come from email metadata or "Sent from account" info.
  const usbankInbound =
    /Your Zelle.{0,5} payment of \$([\d,]+\.\d{2}) to (?:Alpaca|alpaca)/im;
  const usbankMatch = normalized.match(usbankInbound);
  if (usbankMatch) {
    // US Bank emails don't include sender's name in body — they say "Sent from account ending in: XXXX"
    // The sender name must be resolved from the forwarding context or email From header
    return {
      amount: parseFloat(usbankMatch[1].replace(/,/g, "")),
      senderName: "Unknown (US Bank sender)",
      confirmationNumber: null,
      bank: "usbank",
    };
  }

  return null;
}

interface VenmoPayment {
  amount: number;
  senderName: string;
  transactionId: string | null;
  memo: string | null;
}

const VENMO_MONTH_NAMES =
  /^(January|February|March|April|May|June|July|August|September|October|November|December)$/i;

/**
 * Extract the free-text note Venmo shows above the "See transaction" button.
 * Venmo repeats the "X paid you $Y.YY" header 2-3 times in the HTML (visual + accessible
 * variants); only the last repetition is immediately followed by the note (or, if the
 * sender left no note, a bare month-name icon caption). Matching up to "See transaction"
 * while forbidding a `$` in between naturally lands on that last repetition, since any
 * earlier attempt runs into the next repeated header's `$` first.
 */
export function extractVenmoMemo(
  normalized: string,
  headerPattern: RegExp,
): string | null {
  const memoMatch = normalized.match(
    new RegExp(`${headerPattern.source}\\s+([^$]+?)\\s*See transaction`, "i"),
  );
  if (!memoMatch) return null;
  const candidate = memoMatch[1]
    .replace(/[\u{1F300}-\u{1FAFF}☀-➿]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!candidate || VENMO_MONTH_NAMES.test(candidate)) return null;
  return candidate;
}

/**
 * Parse an inbound Venmo payment notification ("NAME paid you $X.XX").
 */
export function parseVenmoPayment(
  bodyText: string,
  fromAddress: string,
): VenmoPayment | null {
  const fromLower = (fromAddress || "").toLowerCase();
  if (!fromLower.includes("venmo.com")) return null;

  const normalized = bodyText.replace(/\s+/g, " ").trim();
  const headerPattern =
    /([\p{L}][\p{L}\p{M} &.’'-]{1,60}?) paid you \$\s*([\d,]+)\s*\.\s*(\d{2})(?!\d)/iu;
  const headerMatch = normalized.match(headerPattern);
  if (!headerMatch) return null;

  const txMatch = normalized.match(/Transaction ID[:\s#]*([a-z0-9_-]+)/i);

  return {
    amount: parseFloat(`${headerMatch[2].replace(/,/g, "")}.${headerMatch[3]}`),
    senderName: headerMatch[1].trim(),
    transactionId: txMatch ? txMatch[1] : null,
    memo: extractVenmoMemo(normalized, /paid you \$\s*[\d,]+\s*\.\s*\d{2}/),
  };
}
