import { z } from "zod";
import { nonNegativeMoney } from "./money";

// Mirrors the AccountType enum in prisma/schema.prisma.
export const ACCOUNT_TYPES = ["BANK", "MOBILE_WALLET", "CASH", "OTHER"] as const;

export const ACCOUNT_TYPE_LABELS: Record<(typeof ACCOUNT_TYPES)[number], string> = {
  BANK: "Bank",
  MOBILE_WALLET: "Mobile Wallet",
  CASH: "Cash",
  OTHER: "Other",
};

// Optional. Blank clears it (stored as null); otherwise exactly four digits,
// which is how bank alert emails are matched to the account.
const lastFourDigits = z
  .string()
  .trim()
  .regex(/^(\d{4})?$/, "Enter exactly 4 digits, or leave it blank")
  .transform((v) => v || null)
  .optional();

export const createAccountSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(60, "Keep it under 60 characters"),
  type: z.enum(ACCOUNT_TYPES),
  openingBalance: nonNegativeMoney,
  lastFourDigits,
});

export const updateAccountSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(60, "Keep it under 60 characters"),
  type: z.enum(ACCOUNT_TYPES),
  lastFourDigits,
});

