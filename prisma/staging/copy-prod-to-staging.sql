-- Refreshes the staging schema (hisabkitab_stg) with a copy of production's
-- data (public). Run it in the Supabase SQL Editor AFTER the staging tables
-- exist (prisma migrate deploy with schema=hisabkitab_stg).
--
-- Production is only ever read here: every statement that writes names
-- "hisabkitab_stg" explicitly. Safe to re-run — it empties the staging
-- tables first, so anything created on staging since the last run is lost.
--
-- Enum columns are cast through text because each schema has its own copy
-- of the enum types. When a migration adds a column or table, add it here.
--
-- Only columns production already has are copied, so anything that exists
-- on staging alone is reset by a refresh: pending bank emails are cleared,
-- accounts lose their last-4-digits, and the Gmail token has to be created
-- again in staging's Settings. Once the bank-email migration is live on
-- production, add those columns (and pending_transactions) to the copies.

BEGIN;

TRUNCATE TABLE
  "hisabkitab_stg"."pending_transactions",
  "hisabkitab_stg"."audit_logs",
  "hisabkitab_stg"."quotes",
  "hisabkitab_stg"."saving_transactions",
  "hisabkitab_stg"."savings",
  "hisabkitab_stg"."transactions",
  "hisabkitab_stg"."recurring_transactions",
  "hisabkitab_stg"."categories",
  "hisabkitab_stg"."accounts",
  "hisabkitab_stg"."users";

INSERT INTO "hisabkitab_stg"."users"
  ("id", "email", "name", "lastSavingsReminderAt", "createdAt", "updatedAt")
SELECT "id", "email", "name", "lastSavingsReminderAt", "createdAt", "updatedAt"
FROM "public"."users";

INSERT INTO "hisabkitab_stg"."accounts"
  ("id", "userId", "name", "type", "openingBalance", "currentBalance", "isArchived", "createdAt", "updatedAt")
SELECT "id", "userId", "name", "type"::text::"hisabkitab_stg"."AccountType",
       "openingBalance", "currentBalance", "isArchived", "createdAt", "updatedAt"
FROM "public"."accounts";

INSERT INTO "hisabkitab_stg"."categories"
  ("id", "userId", "name", "kind", "icon", "createdAt")
SELECT "id", "userId", "name", "kind"::text::"hisabkitab_stg"."CategoryKind", "icon", "createdAt"
FROM "public"."categories";

INSERT INTO "hisabkitab_stg"."recurring_transactions"
  ("id", "userId", "type", "amount", "description", "accountId", "categoryId", "frequency",
   "dayOfMonth", "nextRunDate", "isActive", "reminderSentAt", "skippedRunDate", "createdAt", "updatedAt")
SELECT "id", "userId", "type"::text::"hisabkitab_stg"."TransactionType", "amount", "description",
       "accountId", "categoryId", "frequency"::text::"hisabkitab_stg"."RecurrenceFrequency",
       "dayOfMonth", "nextRunDate", "isActive", "reminderSentAt", "skippedRunDate", "createdAt", "updatedAt"
FROM "public"."recurring_transactions";

INSERT INTO "hisabkitab_stg"."transactions"
  ("id", "userId", "type", "amount", "description", "date", "notes", "accountId", "categoryId",
   "fromAccountId", "toAccountId", "recurringId", "createdAt", "updatedAt")
SELECT "id", "userId", "type"::text::"hisabkitab_stg"."TransactionType", "amount", "description",
       "date", "notes", "accountId", "categoryId",
       "fromAccountId", "toAccountId", "recurringId", "createdAt", "updatedAt"
FROM "public"."transactions";

INSERT INTO "hisabkitab_stg"."savings"
  ("id", "userId", "name", "targetAmount", "currentAmount", "targetDate", "status", "createdAt", "updatedAt")
SELECT "id", "userId", "name", "targetAmount", "currentAmount", "targetDate",
       "status"::text::"hisabkitab_stg"."SavingStatus", "createdAt", "updatedAt"
FROM "public"."savings";

INSERT INTO "hisabkitab_stg"."saving_transactions"
  ("id", "savingId", "accountId", "amount", "date", "description", "createdAt")
SELECT "id", "savingId", "accountId", "amount", "date", "description", "createdAt"
FROM "public"."saving_transactions";

INSERT INTO "hisabkitab_stg"."quotes"
  ("id", "text", "author", "isActive", "createdAt")
SELECT "id", "text", "author", "isActive", "createdAt"
FROM "public"."quotes";

INSERT INTO "hisabkitab_stg"."audit_logs"
  ("id", "createdAt", "userId", "event", "success", "statusCode", "response",
   "method", "path", "ipAddress", "userAgent")
SELECT "id", "createdAt", "userId", "event", "success", "statusCode", "response",
       "method", "path", "ipAddress", "userAgent"
FROM "public"."audit_logs";

COMMIT;

-- Row counts side by side — every pair should match.
SELECT 'users' AS "table",
       (SELECT count(*) FROM "public"."users") AS prod,
       (SELECT count(*) FROM "hisabkitab_stg"."users") AS staging
UNION ALL SELECT 'accounts',
       (SELECT count(*) FROM "public"."accounts"),
       (SELECT count(*) FROM "hisabkitab_stg"."accounts")
UNION ALL SELECT 'categories',
       (SELECT count(*) FROM "public"."categories"),
       (SELECT count(*) FROM "hisabkitab_stg"."categories")
UNION ALL SELECT 'recurring_transactions',
       (SELECT count(*) FROM "public"."recurring_transactions"),
       (SELECT count(*) FROM "hisabkitab_stg"."recurring_transactions")
UNION ALL SELECT 'transactions',
       (SELECT count(*) FROM "public"."transactions"),
       (SELECT count(*) FROM "hisabkitab_stg"."transactions")
UNION ALL SELECT 'savings',
       (SELECT count(*) FROM "public"."savings"),
       (SELECT count(*) FROM "hisabkitab_stg"."savings")
UNION ALL SELECT 'saving_transactions',
       (SELECT count(*) FROM "public"."saving_transactions"),
       (SELECT count(*) FROM "hisabkitab_stg"."saving_transactions")
UNION ALL SELECT 'quotes',
       (SELECT count(*) FROM "public"."quotes"),
       (SELECT count(*) FROM "hisabkitab_stg"."quotes")
UNION ALL SELECT 'audit_logs',
       (SELECT count(*) FROM "public"."audit_logs"),
       (SELECT count(*) FROM "hisabkitab_stg"."audit_logs");
