import { describe, expect, it } from "vitest";
import { matchAccount, parseBankEmail } from "@/lib/inbound/parse-email";

// These bodies are written in the general style of bank alerts, not copied
// from any one bank — add a real (redacted) email here whenever a bank's
// format turns out to need its own handling.

describe("parseBankEmail", () => {
  it("reads a debit alert", () => {
    const parsed = parseBankEmail({
      subject: "Transaction Alert",
      body: "Dear Customer, PKR 2,450.00 has been debited from your A/C ****4321 at FOODPANDA KARACHI on 01-Dec-2026. Available balance is PKR 18,200.50.",
    });
    expect(parsed).toEqual({ type: "EXPENSE", amount: 2450, description: "FOODPANDA KARACHI", accountDigits: ["4321"] });
  });

  it("reads a credit alert", () => {
    const parsed = parseBankEmail({
      subject: "Funds received",
      body: "Rs. 85,000 has been credited to your account XXXX-XXXX-7788 from ACME PVT LTD via IBFT.",
    });
    expect(parsed).toEqual({ type: "INCOME", amount: 85000, description: "ACME PVT LTD", accountDigits: ["7788"] });
  });

  it("treats a transfer debited from the user and credited to someone else as an expense", () => {
    const parsed = parseBankEmail({
      subject: "Funds Transfer",
      body: "Your account ending with 4321 has been debited with Rs 5,000 and credited to Ali Khan.",
    });
    expect(parsed?.type).toBe("EXPENSE");
    expect(parsed?.amount).toBe(5000);
  });

  it("lets a clear word outrank a loose one", () => {
    const parsed = parseBankEmail({ subject: "Payment received", body: "Payment of Rs 1,200 received from Sara Ahmed." });
    expect(parsed).toMatchObject({ type: "INCOME", amount: 1200, description: "Sara Ahmed" });
  });

  it("skips the balance when it is printed before the amount", () => {
    const parsed = parseBankEmail({
      subject: "Alert",
      body: "Available balance: PKR 40,000.00. You spent 350/- at CHAI SHAI.",
    });
    expect(parsed).toMatchObject({ type: "EXPENSE", amount: 350, description: "CHAI SHAI" });
  });

  it("does not read 'credit card' as a credit", () => {
    const parsed = parseBankEmail({ subject: "Card alert", body: "A purchase of PKR 999 was made on your credit card ending 1111." });
    expect(parsed).toMatchObject({ type: "EXPENSE", amount: 999, accountDigits: ["1111"] });
  });

  it("keeps the last four digits of a full wallet number", () => {
    const parsed = parseBankEmail({ subject: "Money sent", body: "Rs 500 sent to Bilal from your wallet 0345-1234567." });
    expect(parsed).toMatchObject({ type: "EXPENSE", amount: 500, description: "Bilal", accountDigits: ["4567"] });
  });

  it("strips HTML", () => {
    const parsed = parseBankEmail({
      subject: "Alert",
      body: "<p>Dear Customer,</p><p><b>PKR&nbsp;1,000.00</b> debited from A/C ****4321</p>",
    });
    expect(parsed).toMatchObject({ type: "EXPENSE", amount: 1000, accountDigits: ["4321"] });
  });

  it("ignores OTPs, failed attempts and emails with no amount or no direction", () => {
    expect(parseBankEmail({ subject: "OTP", body: "Your OTP for the payment of Rs 500 is 123456." })).toBeNull();
    expect(parseBankEmail({ subject: "Alert", body: "Your transaction of PKR 900 was declined." })).toBeNull();
    expect(parseBankEmail({ subject: "Statement", body: "Your e-statement for November is ready." })).toBeNull();
    expect(parseBankEmail({ subject: "Offer", body: "Get a loan of up to PKR 500,000 today." })).toBeNull();
  });
});

describe("matchAccount", () => {
  const accounts = [
    { id: "meezan", name: "Meezan Bank", lastFourDigits: "4321" },
    { id: "alfalah", name: "Alfalah", lastFourDigits: null },
    { id: "cash", name: "Wallet", lastFourDigits: null },
  ];

  it("matches on the saved last four digits", () => {
    expect(matchAccount(accounts, { accountDigits: ["9999", "4321"], sender: "alerts@bank.com", subject: "Alert" })).toBe("meezan");
  });

  it("falls back to the account name in the sender or subject", () => {
    expect(matchAccount(accounts, { accountDigits: [], sender: "Bank Alfalah <alerts@bankalfalah.com>", subject: "Alert" })).toBe("alfalah");
  });

  it("returns null when nothing or more than one account fits", () => {
    expect(matchAccount(accounts, { accountDigits: [], sender: "alerts@bank.com", subject: "Alert" })).toBeNull();
    expect(matchAccount(accounts, { accountDigits: [], sender: "alfalah@x.com", subject: "Meezan wallet" })).toBeNull();
  });
});
