// Hints for the review screen that an email — or a pair of them — is money
// moving between the user's own accounts rather than income or spending.
// They only pre-fill and suggest: nothing becomes a transfer until the user
// says so.

const DAY_MS = 24 * 60 * 60 * 1000;

// Each bank stamps a transfer with its own clock: the two alerts for one
// transfer are usually a minute or two apart, never hours.
export const SAME_MOMENT_MS = 15 * 60 * 1000;

/** True when both times are known and close enough to be one transaction. */
export function sameMoment(a: Date | null, b: Date | null): boolean {
  return !!a && !!b && Math.abs(a.getTime() - b.getTime()) <= SAME_MOMENT_MS;
}

type PairCandidate = {
  id: string;
  type: string;
  amount: number;
  date: Date;
  accountId: string | null;
  occurredAt: Date | null;
};

/**
 * Whether two emails are close enough in time to be one transfer. When
 * both state a transaction time, that decides it; otherwise all there is
 * to go on is the day, so adjacent days are allowed.
 */
function closeInTime(a: PairCandidate, b: PairCandidate): boolean {
  if (a.occurredAt && b.occurredAt) return sameMoment(a.occurredAt, b.occurredAt);
  return Math.abs(a.date.getTime() - b.date.getTime()) <= DAY_MS;
}

/**
 * Pending emails that look like the two halves of one transfer: the same
 * amount leaving one of the user's accounts and arriving in another at
 * about the same time. Returned as id → partner id, both ways; each email
 * pairs at most once.
 */
export function pairTransfers(rows: PairCandidate[]): Map<string, string> {
  const pairs = new Map<string, string>();
  for (const out of rows) {
    if (out.type !== "EXPENSE" || !out.accountId || pairs.has(out.id)) continue;
    const into = rows.find(
      (r) =>
        r.type === "INCOME" &&
        !pairs.has(r.id) &&
        r.accountId !== null &&
        r.accountId !== out.accountId &&
        r.amount === out.amount &&
        closeInTime(out, r)
    );
    if (into) {
      pairs.set(out.id, into.id);
      pairs.set(into.id, out.id);
    }
  }
  return pairs;
}

type HintAccount = { id: string; name: string; lastFourDigits: string | null };

/**
 * The user's other account an email seems to mention — the far side if it
 * is a transfer. Looks for a saved last-4 anywhere in the email, then for an
 * account's name in the description ("ALFALAH-xxx1234"). Null when no
 * account, or more than one, fits.
 */
export function suggestCounterpart(
  accounts: HintAccount[],
  email: { accountId: string | null; description: string | null; snippet: string }
): string | null {
  const others = accounts.filter((a) => a.id !== email.accountId);
  const text = `${email.description ?? ""}\n${email.snippet}`;

  const byDigits = others.filter(
    (a) => a.lastFourDigits && new RegExp(`(?<!\\d)${a.lastFourDigits}(?![\\d.,])`).test(text)
  );
  if (byDigits.length === 1) return byDigits[0].id;
  if (byDigits.length > 1) return null;

  const description = (email.description ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const byName = others.filter((a) => {
    const word = a.name.toLowerCase().split(/[^a-z0-9]+/).find((w) => w.length >= 4);
    return word ? description.includes(word) : false;
  });
  return byName.length === 1 ? byName[0].id : null;
}
