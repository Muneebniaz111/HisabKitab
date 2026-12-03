-- The transaction time printed in the bank's email, used to recognise the
-- two alerts of one transfer.

-- AlterTable
ALTER TABLE "pending_transactions" ADD COLUMN     "occurredAt" TIMESTAMP(3);
