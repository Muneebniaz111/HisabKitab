import { z } from "zod";
import { money } from "./money";

// What the review screen sends to POST /api/pending/[id].
export const pendingActionSchema = z.discriminatedUnion("action", [
  // Post it to the ledger. The fields are the user's corrected version of
  // what the parser read — same rules as a hand-typed income or expense.
  z.object({
    action: z.literal("approve"),
    type: z.enum(["INCOME", "EXPENSE"]),
    accountId: z.string().min(1, "Account is required"),
    categoryId: z.string().min(1, "Category is required"),
    amount: money,
    date: z.coerce.date({ error: "Enter a valid date" }),
    description: z.string().trim().max(120).optional(),
    notes: z.string().trim().max(500).optional(),
  }),
  // It is money moving between two of the user's own accounts. When the
  // other bank's email for the same movement is also waiting,
  // pairedPendingId settles that one too, so the pair becomes one transfer.
  z
    .object({
      action: z.literal("transfer"),
      fromAccountId: z.string().min(1, "From account is required"),
      toAccountId: z.string().min(1, "To account is required"),
      amount: money,
      date: z.coerce.date({ error: "Enter a valid date" }),
      description: z.string().trim().max(120).optional(),
      notes: z.string().trim().max(500).optional(),
      pairedPendingId: z.string().min(1).optional(),
    })
    .refine((data) => data.fromAccountId !== data.toAccountId, {
      message: "From and To accounts must be different",
      path: ["toAccountId"],
    }),
  // It is the same as a transaction already in the ledger — one the user
  // added by hand, or a transfer recorded from the other bank's email.
  z.object({ action: z.literal("link"), transactionId: z.string().min(1) }),
  z.object({ action: z.literal("reject") }),
]);
