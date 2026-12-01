import { db } from "@/lib/db";
import { formatDate } from "@/lib/dates";

// A manual entry this many days either side of the email's date still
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
};

export function countPending(userId: string): Promise<number> {
  return db.pendingTransaction.count({ where: { userId, status: "PENDING" } });
}

/**
 * Everything waiting for review, oldest first, each with its two hints.
 *
 * The duplicate check runs here, at read time, rather than when the email
 * arrives — so it catches both orders: the email landing after the user
 * typed the transaction in, and the user typing it in while the email was
 * already waiting. A transaction already tied to an email (externalId set)
 * is never offered twice.
 */
export async function getPendingForReview(userId: string): Promise<PendingRow[]> {
  const pending = await db.pendingTransaction.findMany({
    where: { userId, status: "PENDING" },
    orderBy: [{ date: "asc" }, { createdAt: "asc" }],
  });

  return Promise.all(
    pending.map(async (p) => {
      const [duplicate, lastUse] = await Promise.all([
        db.transaction.findFirst({
          where: {
            userId,
            type: p.type,
            amount: p.amount,
            externalId: null,
            date: {
              gte: new Date(p.date.getTime() - DUPLICATE_WINDOW_DAYS * DAY_MS),
              lte: new Date(p.date.getTime() + DUPLICATE_WINDOW_DAYS * DAY_MS),
            },
            ...(p.accountId ? { accountId: p.accountId } : {}),
          },
          orderBy: { createdAt: "desc" },
          include: { account: { select: { name: true } }, category: { select: { name: true } } },
        }),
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
        duplicate: duplicate
          ? {
              id: duplicate.id,
              label: duplicate.description || duplicate.category?.name || "No description",
              date: formatDate(duplicate.date, { day: "numeric", month: "short" }),
              accountName: duplicate.account?.name ?? "",
            }
          : null,
      };
    })
  );
}
