-- Bank alert emails → pending transactions the user reviews and approves.

-- CreateEnum
CREATE TYPE "TransactionSource" AS ENUM ('MANUAL', 'EMAIL');

-- CreateEnum
CREATE TYPE "PendingStatus" AS ENUM ('PENDING', 'APPROVED', 'LINKED', 'REJECTED');

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "inboundTokenHash" TEXT;

-- AlterTable
ALTER TABLE "accounts" ADD COLUMN     "lastFourDigits" TEXT;

-- AlterTable
ALTER TABLE "transactions" ADD COLUMN     "externalId" TEXT,
ADD COLUMN     "source" "TransactionSource" NOT NULL DEFAULT 'MANUAL';

-- CreateTable
CREATE TABLE "pending_transactions" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "status" "PendingStatus" NOT NULL DEFAULT 'PENDING',
    "type" "TransactionType" NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "description" TEXT,
    "accountId" TEXT,
    "sender" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "snippet" TEXT NOT NULL,
    "transactionId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pending_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "pending_transactions_userId_status_idx" ON "pending_transactions"("userId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "pending_transactions_userId_externalId_key" ON "pending_transactions"("userId", "externalId");

-- CreateIndex
CREATE UNIQUE INDEX "users_inboundTokenHash_key" ON "users"("inboundTokenHash");

-- CreateIndex
CREATE UNIQUE INDEX "transactions_userId_externalId_key" ON "transactions"("userId", "externalId");

-- AddForeignKey
ALTER TABLE "pending_transactions" ADD CONSTRAINT "pending_transactions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pending_transactions" ADD CONSTRAINT "pending_transactions_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pending_transactions" ADD CONSTRAINT "pending_transactions_transactionId_fkey" FOREIGN KEY ("transactionId") REFERENCES "transactions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Only the app (table owner, via Prisma) reads this; keep it closed to Supabase's public API.
ALTER TABLE "pending_transactions" ENABLE ROW LEVEL SECURITY;
