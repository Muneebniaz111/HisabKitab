import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { getCurrentUserId } from "@/lib/session";
import { pendingActionSchema } from "@/lib/validations/pending";
import { InsufficientFundsError, type PrismaTx } from "@/lib/balance-guard";
import { postIncomeOrExpense, postTransfer } from "@/lib/post-transaction";
import { notifyIncomeAdded, notifyExpenseAdded, notifyTransferMade } from "@/lib/email/notify";
import { formatDate } from "@/lib/dates";
import { withAudit } from "@/lib/with-audit";

// Thrown inside db.$transaction to roll it back with a message for the user.
class ReviewError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

const ALREADY_HANDLED = "This email has already been reviewed.";
const NO_MATCH = "That transaction can't be matched to this email.";

/**
 * Takes the pending row out of the queue, or throws if it isn't the
 * user's or someone (another tab, a double click) got there first. Doing
 * it as one conditional UPDATE inside the transaction is what makes a
 * double approve impossible: the second one matches no row.
 */
async function claim(tx: PrismaTx, id: string, userId: string, status: "APPROVED" | "LINKED" | "REJECTED") {
  const { count } = await tx.pendingTransaction.updateMany({
    where: { id, userId, status: "PENDING" },
    data: { status },
  });
  if (count === 0) throw new ReviewError(ALREADY_HANDLED, 409);
  return tx.pendingTransaction.findUniqueOrThrow({ where: { id } });
}

/** The user's own, un-archived account — or null. */
async function usableAccount(id: string, userId: string) {
  const account = await db.account.findUnique({ where: { id } });
  return account && account.userId === userId && !account.isArchived ? account : null;
}

const EVENTS: Record<string, string> = {
  link: "pending.link",
  reject: "pending.reject",
  transfer: "pending.transfer",
};
const eventFor = (body: Record<string, unknown> | null) => EVENTS[String(body?.action)] ?? "pending.approve";

const longDate = (date: Date) => formatDate(date, { day: "numeric", month: "short", year: "numeric" });

export const POST = withAudit(eventFor, async (request: Request, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params;
  const userId = await getCurrentUserId();

  const parsed = pendingActionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }
  const input = parsed.data;

  try {
    if (input.action === "reject") {
      await db.$transaction((tx: PrismaTx) => claim(tx, id, userId, "REJECTED"));
      return NextResponse.json({ status: "REJECTED" });
    }

    if (input.action === "link") {
      await db.$transaction(async (tx: PrismaTx) => {
        const pending = await claim(tx, id, userId, "LINKED");
        const target = await tx.transaction.findFirst({
          where: { id: input.transactionId, userId },
          select: { type: true, externalId: true },
        });
        if (!target) throw new ReviewError(NO_MATCH, 400);

        if (target.type === "TRANSFER") {
          // A transfer has two sides, each with its own bank email: it can
          // absorb one outgoing and one incoming email, but not two of a kind.
          const sameSide = await tx.pendingTransaction.count({
            where: { transactionId: input.transactionId, type: pending.type, id: { not: id } },
          });
          if (sameSide > 0) throw new ReviewError(NO_MATCH, 400);
          if (!target.externalId) {
            await tx.transaction.update({ where: { id: input.transactionId }, data: { externalId: pending.externalId } });
          }
        } else {
          // Only a transaction not yet tied to an email can absorb this one.
          const { count } = await tx.transaction.updateMany({
            where: { id: input.transactionId, userId, externalId: null },
            data: { externalId: pending.externalId },
          });
          if (count === 0) throw new ReviewError(NO_MATCH, 400);
        }
        await tx.pendingTransaction.update({ where: { id }, data: { transactionId: input.transactionId } });
      });
      return NextResponse.json({ status: "LINKED", transactionId: input.transactionId });
    }

    if (input.action === "transfer") {
      // Validated exactly as POST /api/transactions validates a hand-typed transfer.
      const [fromAccount, toAccount] = await Promise.all([
        usableAccount(input.fromAccountId, userId),
        usableAccount(input.toAccountId, userId),
      ]);
      if (!fromAccount) return NextResponse.json({ error: "Invalid 'from' account" }, { status: 400 });
      if (!toAccount) return NextResponse.json({ error: "Invalid 'to' account" }, { status: 400 });
      if (input.pairedPendingId === id) return NextResponse.json({ error: NO_MATCH }, { status: 400 });

      const transaction = await db.$transaction(async (tx: PrismaTx) => {
        const pending = await claim(tx, id, userId, "APPROVED");
        const created = await postTransfer(tx, {
          userId,
          amount: input.amount,
          date: input.date,
          description: input.description,
          notes: input.notes,
          fromAccountId: input.fromAccountId,
          fromAccountName: fromAccount.name,
          toAccountId: input.toAccountId,
          source: "EMAIL",
          externalId: pending.externalId,
        });
        await tx.pendingTransaction.update({ where: { id }, data: { transactionId: created.id } });

        // The other bank's email for the same movement: settled by this
        // transfer rather than added as a transaction of its own.
        if (input.pairedPendingId) {
          await claim(tx, input.pairedPendingId, userId, "LINKED");
          await tx.pendingTransaction.update({
            where: { id: input.pairedPendingId },
            data: { transactionId: created.id },
          });
        }
        return created;
      });

      notifyTransferMade(userId, {
        fromAccount: fromAccount.name,
        toAccount: toAccount.name,
        amount: input.amount,
        date: longDate(input.date),
      });

      return NextResponse.json({ status: "APPROVED", transaction }, { status: 201 });
    }

    // Approve — validated exactly as POST /api/transactions validates a
    // hand-typed income or expense.
    const [account, category] = await Promise.all([
      usableAccount(input.accountId, userId),
      db.category.findUnique({ where: { id: input.categoryId } }),
    ]);
    if (!account) return NextResponse.json({ error: "Invalid account" }, { status: 400 });
    if (!category || category.userId !== userId || category.kind !== input.type) {
      return NextResponse.json({ error: "Invalid category for this transaction type" }, { status: 400 });
    }

    const transaction = await db.$transaction(async (tx: PrismaTx) => {
      const pending = await claim(tx, id, userId, "APPROVED");
      const created = await postIncomeOrExpense(tx, {
        userId,
        type: input.type,
        amount: input.amount,
        date: input.date,
        description: input.description,
        notes: input.notes,
        accountId: input.accountId,
        accountName: account.name,
        categoryId: input.categoryId,
        source: "EMAIL",
        externalId: pending.externalId,
      });
      await tx.pendingTransaction.update({ where: { id }, data: { transactionId: created.id } });
      return created;
    });

    const details = {
      description: input.description ?? "",
      category: category.name,
      account: account.name,
      amount: input.amount,
      date: longDate(input.date),
    };
    if (input.type === "INCOME") notifyIncomeAdded(userId, details);
    else notifyExpenseAdded(userId, details);

    return NextResponse.json({ status: "APPROVED", transaction }, { status: 201 });
  } catch (err) {
    if (err instanceof ReviewError) return NextResponse.json({ error: err.message }, { status: err.status });
    if (err instanceof InsufficientFundsError) return NextResponse.json({ error: err.message }, { status: 400 });
    // The email's id is already on another transaction (unique per user).
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return NextResponse.json({ error: ALREADY_HANDLED }, { status: 409 });
    }
    throw err;
  }
});
