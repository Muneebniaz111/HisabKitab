import { MAX_AMOUNT } from "@/lib/validations/money";

// Reads a bank / wallet alert email into the fields of a pending
// transaction. Deliberately generic — it looks for the words and shapes
// Pakistani bank alerts share rather than one bank's exact template — and
// deliberately cautious: anything it gets wrong is corrected by the user on
// the review screen before a balance is touched, and anything it can't read
// is ignored rather than guessed.
//
// Two layouts are handled. Sentence alerts ("PKR 500 sent from your account
// xxx1234 …", Meezan) are read by keyword. Form alerts list a label and its
// value, on one line or two ("Transaction Type" / "Debit", Bank Alfalah);
// there the labelled value wins, because the surrounding labels are full of
// misleading words — "Purpose of Payment", "Tax/Charges PKR 0.30".

export type ParsedEmail = {
  type: "INCOME" | "EXPENSE";
  amount: number;
  /** The merchant / other party, when the email names one. */
  description: string | null;
  /** Every 4-digit account / card / wallet ending the email mentions. */
  accountDigits: string[];
  /**
   * The bank's own reference for the transaction, when the email carries
   * one. Banks sometimes send the same alert twice as two separate emails;
   * the reference is what shows they are one transaction.
   */
  reference: string | null;
  /**
   * When the bank says the transaction happened, if the email states a
   * date and time. Bank alerts print Pakistan time.
   */
  occurredAt: Date | null;
};

// OTPs and failed attempts mention an amount but move no money.
const NOT_A_TRANSACTION =
  /\b(otp|one[\s-]?time\s+(?:password|pin|passcode)|verification\s+code|declined|failed|unsuccessful|could\s+not\s+be\s+processed)\b/i;

// Unambiguous words decide first; the looser ones ("payment", "transfer")
// only when none of those appear. Within a tier the earliest word wins, so
// "debited from your account and credited to Ali" is an expense.
const TYPE_WORDS: { pattern: RegExp; type: ParsedEmail["type"] }[][] = [
  [
    { pattern: /\b(?:debited|withdrawn|deducted|spent|paid|sent)\b/i, type: "EXPENSE" },
    { pattern: /\b(?:credited|received|deposited|refunded)\b/i, type: "INCOME" },
  ],
  [
    { pattern: /\b(?:debit(?!\s*card)|withdrawal|purchase[ds]?|payment|transfer(?:red)?|charged)\b/i, type: "EXPENSE" },
    { pattern: /\b(?:credit(?!\s*card)|deposit|refund|reversal|reversed)\b/i, type: "INCOME" },
  ],
];

const NUMBER = String.raw`(\d[\d,]*(?:\.\d{1,2})?)`;
const AMOUNT = new RegExp(String.raw`(?:\bPKR|\bRs\.?|\bRupees)\s*:?\s*${NUMBER}|${NUMBER}\s*(?:PKR\b|Rs\b|\/-)`, "gi");
// An amount right after one of these is a balance, a limit or a fee, not the transaction.
const NOT_THE_AMOUNT = /(?:balance|bal\.?|limit|available|tax|charges?|fee)[^\d]{0,15}$/i;

// Labels whose value names the other party, most specific first.
const PARTY_LABELS = {
  EXPENSE: [/Beneficiary(?:\s+Account)?(?:\s+(?:Title|Name))?/, /Merchant(?:\s+Name)?/, /Paid\s+To/],
  // Meezan labels the other side "Beneficiary Account" on credits too.
  INCOME: [
    /(?:Sender|Remitter)(?:\s+Account)?(?:\s+(?:Title|Name))?/,
    /Received\s+From/,
    /Beneficiary(?:\s+Account)?(?:\s+(?:Title|Name))?/,
  ],
};
const PARTY_LEAD = {
  EXPENSE: /\b(?:paid\s+to|sent\s+to|transfer(?:red)?\s+to|payment\s+to|purchase\s+at|spent\s+at|to|at)\s+/gi,
  INCOME: /\b(?:received\s+from|from)\s+/gi,
};
const PARTY_END = /\s+(?:on|at|via|using|through|dated|ref|reference|with|is|has|was|for|from|to)\b|[.,;:\n(]/i;
const NOT_A_PARTY = /^(?:your|you|the|our|us\b|contact|a\/c|account|acct|card|wallet|pkr|rs\b|\d)/i;

const REFERENCE = /\bRef(?:erence)?\s*(?:#|no\.?|number)?\s*:?\s*([A-Z0-9]{6,30})\b/gi;

export function parseBankEmail({ subject, body }: { subject: string; body: string }): ParsedEmail | null {
  const text = normalize(`${subject}\n${body}`);
  if (NOT_A_TRANSACTION.test(text)) return null;

  const type = findType(text);
  const amount = findAmount(text);
  if (!type || amount === null) return null;

  return {
    type,
    amount,
    description: findParty(text, type),
    accountDigits: findAccountDigits(text),
    reference: findReference(text),
    occurredAt: findOccurredAt(text),
  };
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const CLOCK = String.raw`(\d{1,2}):(\d{2})(?::\d{2})?\s*([AP]M)?`;
// "Tuesday, December 01, 2026 | 4:49 PM" (Bank Alfalah)
const LONG_STAMP = new RegExp(String.raw`\b([A-Za-z]{3,9})\s+(\d{1,2}),\s*(\d{4})\s*\|\s*${CLOCK}`, "i");
// "03-Dec-2026" (Meezan's Transaction Date)
const SHORT_DATE = /\b(\d{1,2})[-\s/]([A-Za-z]{3,9})[-\s/](\d{4})\b/;

/** A Pakistan wall-clock time (UTC+5 all year) as an instant; null if the parts aren't a real time. */
function pakistanTime(year: string, month: string, day: string, hour: string, minute: string, meridiem?: string) {
  const monthIndex = MONTHS.indexOf(month.slice(0, 3).toLowerCase());
  let h = Number(hour);
  if (meridiem) h = (h % 12) + (meridiem.toUpperCase() === "PM" ? 12 : 0);
  if (monthIndex < 0 || h > 23 || Number(minute) > 59 || Number(day) < 1 || Number(day) > 31) return null;

  const pad = (n: number | string) => String(n).padStart(2, "0");
  const instant = new Date(`${year}-${pad(monthIndex + 1)}-${pad(day)}T${pad(h)}:${pad(minute)}:00+05:00`);
  return Number.isNaN(instant.getTime()) ? null : instant;
}

function findOccurredAt(text: string): Date | null {
  const long = LONG_STAMP.exec(text);
  if (long) return pakistanTime(long[3], long[1], long[2], long[4], long[5], long[6]);

  const date = SHORT_DATE.exec(field(text, /Transaction\s+Date/) ?? "");
  const time = new RegExp(CLOCK, "i").exec(field(text, /Transaction\s+Time/) ?? "");
  return date && time ? pakistanTime(date[3], date[2], date[1], time[1], time[2], time[3]) : null;
}

/**
 * The value of a labelled field, whether it sits on the label's line
 * ("Beneficiary Account Title: : A.KHAN") or on the next one ("Transaction
 * Type" / "Debit"). Labels and values may be wrapped in *asterisks*.
 */
function field(text: string, label: RegExp): string | null {
  const pattern = new RegExp(String.raw`(?:^|\n)\*?(?:${label.source})\*?[ \t]*[:\-]?[ \t:]*\n?[ \t]*([^\n]+)`, "i");
  const value = pattern.exec(text)?.[1].replace(/^[*:\s]+|[*\s]+$/g, "");
  return value || null;
}

/** Plain text with HTML and repeated whitespace removed; line breaks kept. */
export function normalize(raw: string): string {
  return raw
    .replace(/<(?:br|\/p|\/div|\/tr|\/li)\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/[ \t\r\f\v]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

function findType(text: string): ParsedEmail["type"] | null {
  // A stated transaction type settles it. Anything that isn't a credit —
  // Debit, POS, Funds Transfer, ATM — is money leaving the account.
  const stated = field(text, /Transaction\s+Type/);
  if (stated) return /\b(?:credit|deposit|refund|reversal)\b/i.test(stated) ? "INCOME" : "EXPENSE";

  for (const tier of TYPE_WORDS) {
    const hits = tier
      .map(({ pattern, type }) => ({ type, index: text.search(pattern) }))
      .filter((hit) => hit.index >= 0)
      .sort((a, b) => a.index - b.index);
    if (hits.length > 0) return hits[0].type;
  }
  return null;
}

function toAmount(raw: string | undefined): number | null {
  const amount = Number(raw?.replace(/,/g, ""));
  return Number.isFinite(amount) && amount > 0 && amount <= MAX_AMOUNT ? Number(amount.toFixed(2)) : null;
}

function findAmount(text: string): number | null {
  const labelled = toAmount(/\d[\d,]*(?:\.\d+)?/.exec(field(text, /(?:(?:Transaction|Total)\s+)?Amount/) ?? "")?.[0]);
  if (labelled !== null) return labelled;

  for (const match of text.matchAll(AMOUNT)) {
    if (NOT_THE_AMOUNT.test(text.slice(Math.max(0, match.index - 30), match.index))) continue;
    const amount = toAmount(match[1] ?? match[2]);
    if (amount !== null) return amount;
  }
  return null;
}

function findReference(text: string): string | null {
  for (const match of text.matchAll(REFERENCE)) {
    // A real reference has a digit in it; "Ref: ABOVE" does not.
    if (/\d/.test(match[1])) return match[1].toUpperCase();
  }
  return null;
}

function findParty(text: string, type: ParsedEmail["type"]): string | null {
  for (const label of PARTY_LABELS[type]) {
    const name = field(text, label);
    if (name && /[a-z]/i.test(name)) return name.slice(0, 60).trim();
  }

  for (const match of text.matchAll(PARTY_LEAD[type])) {
    const start = match.index + match[0].length;
    const name = text.slice(start, start + 80).split(PARTY_END)[0].trim();
    if (name.length < 3 || name.length > 60) continue;
    if (NOT_A_PARTY.test(name) || !/[a-z]/i.test(name)) continue;
    return name;
  }
  return null;
}

function findAccountDigits(text: string): string[] {
  const digits = new Set<string>();
  // Masked numbers: ****1234, XXXX-XXXX-1234
  for (const m of text.matchAll(/[*xX•#]{2,}[\s-]*(\d{4})\b/g)) digits.add(m[1]);
  // "ending with 1234", "ending 1234"
  for (const m of text.matchAll(/\bending\s+(?:with|in)?\s*(\d{4})\b/gi)) digits.add(m[1]);
  // A full number after "account", "card", "wallet"… — keep its last 4.
  for (const m of text.matchAll(/\b(?:a\/c|acc(?:oun)?t|card|iban|wallet)\b[^\d\n]{0,25}(\d[\d\s-]{2,30}\d)/gi)) {
    const run = m[1].replace(/\D/g, "");
    if (run.length >= 4) digits.add(run.slice(-4));
  }
  return [...digits];
}

type MatchableAccount = { id: string; name: string; lastFourDigits: string | null };

/**
 * The account an email belongs to: the one whose saved last 4 digits the
 * email mentions, else the only one whose name appears in the sender or
 * subject ("Meezan Bank" ↔ alerts@meezanbank.com). Null when it's unclear —
 * the user picks the account on the review screen.
 *
 * An alert for a transfer between the user's own accounts mentions both
 * ("received to your account xxx1111 … Beneficiary Account : BANK-xxx2222").
 * The alert's own account is always named first, so the digits are tried in
 * the order they appear.
 */
export function matchAccount(
  accounts: MatchableAccount[],
  email: { accountDigits: string[]; sender: string; subject: string }
): string | null {
  for (const digits of email.accountDigits) {
    const owners = accounts.filter((a) => a.lastFourDigits === digits);
    if (owners.length === 1) return owners[0].id;
    if (owners.length > 1) return null;
  }

  const haystack = `${email.sender} ${email.subject}`.toLowerCase().replace(/[^a-z0-9]/g, "");
  const byName = accounts.filter((a) => {
    const word = a.name.toLowerCase().split(/[^a-z0-9]+/).find((w) => w.length >= 4);
    return word ? haystack.includes(word) : false;
  });
  return byName.length === 1 ? byName[0].id : null;
}
