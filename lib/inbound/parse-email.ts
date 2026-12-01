import { MAX_AMOUNT } from "@/lib/validations/money";

// Reads a bank / wallet alert email into the fields of a pending
// transaction. Deliberately generic — it looks for the words and shapes
// Pakistani bank alerts share rather than one bank's exact template — and
// deliberately cautious: anything it gets wrong is corrected by the user on
// the review screen before a balance is touched, and anything it can't read
// is ignored rather than guessed.

export type ParsedEmail = {
  type: "INCOME" | "EXPENSE";
  amount: number;
  /** The merchant / other party, when the email names one. */
  description: string | null;
  /** Every 4-digit account / card / wallet ending the email mentions. */
  accountDigits: string[];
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
// An amount right after one of these is a balance or a limit, not the transaction.
const NOT_THE_AMOUNT = /(?:balance|bal\.?|limit|available)[^\d]{0,15}$/i;

const PARTY_LEAD = {
  EXPENSE: /\b(?:paid\s+to|sent\s+to|transfer(?:red)?\s+to|payment\s+to|purchase\s+at|spent\s+at|to|at)\s+/gi,
  INCOME: /\b(?:received\s+from|from)\s+/gi,
};
const PARTY_END = /\s+(?:on|at|via|using|through|dated|ref|reference|with|is|has|was|for|from|to)\b|[.,;:\n(]/i;
const NOT_A_PARTY = /^(?:your|you|the|our|a\/c|account|acct|card|wallet|pkr|rs\b|\d)/i;

export function parseBankEmail({ subject, body }: { subject: string; body: string }): ParsedEmail | null {
  const text = normalize(`${subject}\n${body}`);
  if (NOT_A_TRANSACTION.test(text)) return null;

  const type = findType(text);
  const amount = findAmount(text);
  if (!type || amount === null) return null;

  return { type, amount, description: findParty(text, type), accountDigits: findAccountDigits(text) };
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
  for (const tier of TYPE_WORDS) {
    const hits = tier
      .map(({ pattern, type }) => ({ type, index: text.search(pattern) }))
      .filter((hit) => hit.index >= 0)
      .sort((a, b) => a.index - b.index);
    if (hits.length > 0) return hits[0].type;
  }
  return null;
}

function findAmount(text: string): number | null {
  for (const match of text.matchAll(AMOUNT)) {
    if (NOT_THE_AMOUNT.test(text.slice(Math.max(0, match.index - 30), match.index))) continue;
    const amount = Number((match[1] ?? match[2]).replace(/,/g, ""));
    if (Number.isFinite(amount) && amount > 0 && amount <= MAX_AMOUNT) return Number(amount.toFixed(2));
  }
  return null;
}

function findParty(text: string, type: ParsedEmail["type"]): string | null {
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
 */
export function matchAccount(
  accounts: MatchableAccount[],
  email: { accountDigits: string[]; sender: string; subject: string }
): string | null {
  const byDigits = accounts.filter((a) => a.lastFourDigits && email.accountDigits.includes(a.lastFourDigits));
  if (byDigits.length === 1) return byDigits[0].id;
  if (byDigits.length > 1) return null;

  const haystack = `${email.sender} ${email.subject}`.toLowerCase().replace(/[^a-z0-9]/g, "");
  const byName = accounts.filter((a) => {
    const word = a.name.toLowerCase().split(/[^a-z0-9]+/).find((w) => w.length >= 4);
    return word ? haystack.includes(word) : false;
  });
  return byName.length === 1 ? byName[0].id : null;
}
