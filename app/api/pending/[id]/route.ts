import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { getCurrentUserId } from "@/lib/session";
import { pendingActionSchema } from "@/lib/validations/pending";
import { InsufficientFundsError, type PrismaTx } from "@/lib/balance-guard";
import { postIncomeOrExpense } from "@/lib/post-transaction";
import { notifyIncomeAdded, notifyExpenseAdded } from "@/lib/email/notify";
import { formatDate } from "@/lib/dates";
import { withAudit } from "@/lib/with-audit";

// Thrown inside db.$transaction to roll it back with a message for the user.
class ReviewError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

const ALREADY_HANDLED = "This email has already been reviewed.";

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

const eventFor = (body: Record<string, unknown> | null) =>
  body?.action === "link" ? "pending.link" : body?.action === "reject" ? "pending.reject" : "pending.approve";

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
        // Only a transaction not yet tied to an email can absorb this one.
        const { count } = await tx.transaction.updateMany({
          where: { id: input.transactionId, userId, externalId: null },
          data: { externalId: pending.externalId },
        });
        if (count === 0) throw new ReviewError("That transaction can't be matched to this email.", 400);
        await tx.pendingTransaction.update({ where: { id }, data: { transactionId: input.transactionId } });
      });
      return NextResponse.json({ status: "LINKED", transactionId: input.transactionId });
    }

    // Approve — validated exactly as POST /api/transactions validates a
    // hand-typed income or expense.
    const [account, category] = await Promise.all([
      db.account.findUnique({ where: { id: input.accountId } }),
      db.category.findUnique({ where: { id: input.categoryId } }),
    ]);
    if (!account || account.userId !== userId || account.isArchived) {
      return NextResponse.json({ error: "Invalid account" }, { status: 400 });
    }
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
      date: formatDate(input.date, { day: "numeric", month: "short", year: "numeric" }),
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
