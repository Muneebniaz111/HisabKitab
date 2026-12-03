import type { TransactionSource } from "@prisma/client";
import { decrementBalanceOrThrow, type PrismaTx } from "@/lib/balance-guard";

export type IncomeOrExpenseEntry = {
  userId: string;
  type: "INCOME" | "EXPENSE";
  amount: number;
  date: Date;
  description?: string;
  notes?: string;
  accountId: string;
  /** Only used in the insufficient-funds message. */
  accountName: string;
  categoryId: string;
  source?: TransactionSource;
  externalId?: string;
};

export type TransferEntry = {
  userId: string;
  amount: number;
  date: Date;
  description?: string;
  notes?: string;
  fromAccountId: string;
  /** Only used in the insufficient-funds message. */
  fromAccountName: string;
  toAccountId: string;
  source?: TransactionSource;
  externalId?: string;
};

/**
 * Moves the amount between two accounts and writes the TRANSFER row — the
 * one way a transfer reaches the ledger, typed in or approved from a bank
 * email. Must run inside db.$transaction: the guarded debit, the credit and
 * the row have to commit or roll back together (see lib/balance-guard.ts).
 */
export async function postTransfer(tx: PrismaTx, entry: TransferEntry) {
  await decrementBalanceOrThrow(tx, entry.fromAccountId, entry.fromAccountName, entry.amount);
  await tx.account.update({
    where: { id: entry.toAccountId },
    data: { currentBalance: { increment: entry.amount } },
  });

  return tx.transaction.create({
    data: {
      userId: entry.userId,
      type: "TRANSFER",
      amount: entry.amount,
      date: entry.date,
      description: entry.description,
      notes: entry.notes,
      fromAccountId: entry.fromAccountId,
      toAccountId: entry.toAccountId,
      source: entry.source,
      externalId: entry.externalId,
    },
  });
}

/**
 * Moves the account balance and writes the transaction row — the one way
 * an income or expense reaches the ledger, whether typed in by hand or
 * approved from a bank email. Must run inside db.$transaction so an
 * insufficient-funds rejection (see lib/balance-guard.ts) rolls back
 * everything the caller did alongside it.
 */
export async function postIncomeOrExpense(tx: PrismaTx, entry: IncomeOrExpenseEntry) {
  if (entry.type === "EXPENSE") {
    // Guarded, atomic decrement. INCOME never risks going negative, so it
    // takes the plain increment path.
    await decrementBalanceOrThrow(tx, entry.accountId, entry.accountName, entry.amount);
  } else {
    await tx.account.update({
      where: { id: entry.accountId },
      data: { currentBalance: { increment: entry.amount } },
    });
  }

  return tx.transaction.create({
    data: {
      userId: entry.userId,
      type: entry.type,
      amount: entry.amount,
      date: entry.date,
      description: entry.description,
      notes: entry.notes,
      accountId: entry.accountId,
      categoryId: entry.categoryId,
      source: entry.source,
      externalId: entry.externalId,
    },
  });
}
