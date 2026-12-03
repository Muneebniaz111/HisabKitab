import { db } from "@/lib/db";
import { formatDate } from "@/lib/dates";
import { pairTransfers, suggestCounterpart } from "@/lib/inbound/transfer-hints";

// A ledger entry this many days either side of the email's date still
// counts as "probably the same transaction".
const DUPLICATE_WINDOW_DAYS = 2;
const DAY_MS = 24 * 60 * 60 * 1000;

export type PendingRow = {
  id: string;
  type: "INCOME" | "EXPENSE";
  amount: number;
  date: string; // "YYYY-MM-DD"
  description: string;
  accountId: string | null;
  sender: string;
  subject: string;
  snippet: string;
  /** The category last used for the same description, if any. */
  suggestedCategoryId: string | null;
  /** A transaction already in the ledger that looks like this one. */
  duplicate: { id: string; label: string; date: string; accountName: string } | null;
  /** The user's other account this email seems to involve — the far side, if it's a transfer. */
  counterpartAccountId: string | null;
  /** Another waiting email that looks like the other half of the same transfer. */
  pair: { id: string; fromAccountId: string; toAccountId: string } | null;
};

export function countPending(userId: string): Promise<number> {
  return db.pendingTransaction.count({ where: { userId, status: "PENDING" } });
}

/**
 * Everything waiting for review, oldest first, each with its hints.
 *
 * The duplicate check runs here, at read time, rather than when the email
 * arrives — so it catches both orders: the email landing after the user
 * typed the transaction in, and the user typing it in while the email was
 * already waiting. A transaction already tied to an email (externalId set)
 * is never offered twice.
 */
export async function getPendingForReview(userId: string): Promise<PendingRow[]> {
  const [pending, accounts] = await Promise.all([
    db.pendingTransaction.findMany({
      where: { userId, status: "PENDING" },
      orderBy: [{ date: "asc" }, { createdAt: "asc" }],
    }),
    db.account.findMany({
      where: { userId, isArchived: false },
      select: { id: true, name: true, lastFourDigits: true },
    }),
  ]);

  const pairs = pairTransfers(pending.map((p) => ({ ...p, amount: p.amount.toNumber() })));

  return Promise.all(
    pending.map(async (p) => {
      const window = {
        gte: new Date(p.date.getTime() - DUPLICATE_WINDOW_DAYS * DAY_MS),
        lte: new Date(p.date.getTime() + DUPLICATE_WINDOW_DAYS * DAY_MS),
      };

      const [sameKind, transfer, lastUse] = await Promise.all([
        // An income / expense the user typed in themselves.
        db.transaction.findFirst({
          where: {
            userId,
            type: p.type,
            amount: p.amount,
            externalId: null,
            date: window,
            ...(p.accountId ? { accountId: p.accountId } : {}),
          },
          orderBy: { createdAt: "desc" },
          include: { account: { select: { name: true } }, category: { select: { name: true } } },
        }),
        // A transfer touching this account on the matching side, typed in
        // or recorded from the other bank's email — unless an email for
        // this same side has already been matched to it.
        p.accountId
          ? db.transaction.findFirst({
              where: {
                userId,
                type: "TRANSFER",
                amount: p.amount,
                date: window,
                ...(p.type === "EXPENSE" ? { fromAccountId: p.accountId } : { toAccountId: p.accountId }),
                pendingTransactions: { none: { type: p.type } },
              },
              orderBy: { createdAt: "desc" },
              include: { fromAccount: { select: { name: true } }, toAccount: { select: { name: true } } },
            })
          : null,
        p.description
          ? db.transaction.findFirst({
              where: {
                userId,
                type: p.type,
                description: { equals: p.description, mode: "insensitive" },
                categoryId: { not: null },
              },
              orderBy: { date: "desc" },
              select: { categoryId: true },
            })
          : null,
      ]);

      const shortDate = (date: Date) => formatDate(date, { day: "numeric", month: "short" });
      const duplicate = transfer
        ? {
            id: transfer.id,
            label: `Transfer ${transfer.fromAccount?.name ?? "?"} → ${transfer.toAccount?.name ?? "?"}`,
            date: shortDate(transfer.date),
            accountName: "",
          }
        : sameKind
          ? {
              id: sameKind.id,
              label: sameKind.description || sameKind.category?.name || "No description",
              date: shortDate(sameKind.date),
              accountName: sameKind.account?.name ?? "",
            }
          : null;

      const partner = pending.find((q) => q.id === pairs.get(p.id));
      const pair =
        partner && p.accountId && partner.accountId
          ? {
              id: partner.id,
              fromAccountId: p.type === "EXPENSE" ? p.accountId : partner.accountId,
              toAccountId: p.type === "EXPENSE" ? partner.accountId : p.accountId,
            }
          : null;

      return {
        id: p.id,
        type: p.type as PendingRow["type"],
        amount: p.amount.toNumber(),
        date: p.date.toISOString().slice(0, 10),
        description: p.description ?? "",
        accountId: p.accountId,
        sender: p.sender,
        subject: p.subject,
        snippet: p.snippet,
        suggestedCategoryId: lastUse?.categoryId ?? null,
        duplicate,
        counterpartAccountId: partner?.accountId ?? suggestCounterpart(accounts, p),
        pair,
      };
    })
  );
}
