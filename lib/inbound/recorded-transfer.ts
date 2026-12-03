import { db } from "@/lib/db";
import { sameMoment } from "@/lib/inbound/transfer-hints";

const DAY_MS = 24 * 60 * 60 * 1000;

type Account = { id: string; lastFourDigits: string | null };

/**
 * The transfer an arriving email is the second half of, if the user has
 * already recorded it — from the other bank's email, or by hand. Such an
 * email needs no review: it is filed straight against that transfer, and
 * no balance moves.
 *
 * Skipping review is only safe when the email can't be anything else. So
 * the transfer must be the same amount, within a day, with the email's
 * account on the matching side and no email for that side matched to it
 * yet — and the email must carry one piece of evidence that tells it apart
 * from an unrelated payment of the same amount:
 *  - it names the transfer's other account by its saved last 4 digits
 *    ("Beneficiary Account : BANK-xxx1234"), or
 *  - its transaction time is within minutes of the time on the email the
 *    transfer was recorded from.
 * Exactly one transfer must qualify. Anything less certain goes to review,
 * where the transfer is still offered as a likely duplicate.
 */
export async function findRecordedTransfer(
  userId: string,
  email: {
    type: "INCOME" | "EXPENSE";
    amount: number;
    date: Date;
    accountId: string | null;
    accountDigits: string[];
    occurredAt: Date | null;
  },
  accounts: Account[]
): Promise<string | null> {
  if (!email.accountId) return null;

  const candidates = await db.transaction.findMany({
    where: {
      userId,
      type: "TRANSFER",
      amount: email.amount,
      date: { gte: new Date(email.date.getTime() - DAY_MS), lte: new Date(email.date.getTime() + DAY_MS) },
      ...(email.type === "EXPENSE" ? { fromAccountId: email.accountId } : { toAccountId: email.accountId }),
      pendingTransactions: { none: { type: email.type } },
    },
    select: {
      id: true,
      fromAccountId: true,
      toAccountId: true,
      pendingTransactions: { select: { occurredAt: true } },
    },
  });

  const proven = candidates.filter((transfer) => {
    const otherId = email.type === "EXPENSE" ? transfer.toAccountId : transfer.fromAccountId;
    const digits = accounts.find((a) => a.id === otherId)?.lastFourDigits;
    const namesOtherAccount = !!digits && email.accountDigits.includes(digits);
    const sameTime = transfer.pendingTransactions.some((p) => sameMoment(p.occurredAt, email.occurredAt));
    return namesOtherAccount || sameTime;
  });

  return proven.length === 1 ? proven[0].id : null;
}
