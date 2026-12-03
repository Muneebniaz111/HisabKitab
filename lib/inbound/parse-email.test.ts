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
    expect(parsed).toEqual({
      type: "EXPENSE",
      amount: 2450,
      description: "FOODPANDA KARACHI",
      accountDigits: ["4321"],
      reference: null,
      occurredAt: null,
    });
  });

  it("reads a credit alert", () => {
    const parsed = parseBankEmail({
      subject: "Funds received",
      body: "Rs. 85,000 has been credited to your account XXXX-XXXX-7788 from ACME PVT LTD via IBFT.",
    });
    expect(parsed).toEqual({
      type: "INCOME",
      amount: 85000,
      description: "ACME PVT LTD",
      accountDigits: ["7788"],
      reference: null,
      occurredAt: null,
    });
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

// The two layouts below follow real alerts from Meezan Bank and Bank
// Alfalah, with every name, number and reference replaced.

describe("parseBankEmail — Meezan sentence alerts", () => {
  const meezan = (beneficiary: string) =>
    [
      "Dear Customer,",
      "PKR 3,500.00 sent from your account xxx4321 with the following details:",
      beneficiary,
      "Branch : MEEZAN DIGITAL CENTRE",
      "Transaction Date : 29-Nov-2026",
      "Transaction Time : 14:26",
      "Fee: Fee: Rs.0",
      "For Any Inquiry, Please do not hesitate to contact us at *111-111-111* or",
      "visit our website: * www.meezanbank.com *",
    ].join("\n");

  it("reads the beneficiary, not 'contact us'", () => {
    const parsed = parseBankEmail({ subject: "Debit Transaction Alert", body: meezan("Beneficiary Account Title: : A.KHAN") });
    expect(parsed).toEqual({
      type: "EXPENSE",
      amount: 3500,
      description: "A.KHAN",
      accountDigits: ["4321"],
      reference: null,
      // 29-Nov-2026 14:26 in Pakistan
      occurredAt: new Date("2026-11-29T09:26:00Z"),
    });
  });

  it("reads a credit, naming the account the money came from", () => {
    const parsed = parseBankEmail({
      subject: "",
      body: [
        "Dear Customer,",
        "PKR 10.00 received to your account xxx4321 with the following details:",
        "Beneficiary Account : OTHERBANK-xxx9876",
        "Branch : MEEZAN DIGITAL CENTRE",
        "Transaction Date : 03-Dec-2026",
        "Transaction Time : 10:53",
        "For Any Inquiry, Please do not hesitate to contact us at 111-111-111",
      ].join("\n"),
    });
    expect(parsed).toEqual({
      type: "INCOME",
      amount: 10,
      description: "OTHERBANK-xxx9876",
      accountDigits: ["4321", "9876"],
      reference: null,
      // 03-Dec-2026 10:53 in Pakistan
      occurredAt: new Date("2026-12-03T05:53:00Z"),
    });
  });

  it("reads a beneficiary given as an account, even with no subject", () => {
    const parsed = parseBankEmail({ subject: "", body: meezan("Beneficiary Account: : SARA AHMED EASYPAISA-TELENOR-xxxBANK") });
    expect(parsed).toMatchObject({ type: "EXPENSE", amount: 3500, description: "SARA AHMED EASYPAISA-TELENOR-xxxBANK" });
  });
});

describe("parseBankEmail — Bank Alfalah form alerts", () => {
  const alfalah = (type: string, tax: string, amount: string, account = "*****4321") => ({
    subject: "Bank Alfalah | Account Transaction Details | Ref: 1100000001",
    body: [
      "New message",
      "*Transaction Successful*",
      "Tuesday, December 01, 2026 | 4:49 PM",
      "Ref# FT26335ABCD1234",
      "Account Title",
      "TEST CUSTOMER",
      "Account/IBAN",
      account,
      "Purpose of Payment",
      "Others",
      "Transaction Type",
      type,
      "Tax/Charges",
      `PKR ${tax}/-`,
      "Orbits",
      "-",
      "Available Balance",
      "Type 'AB' & send SMS to 8287",
      "*Amount*",
      `*PKR ${amount}/-*`,
      "Get exclusive updates, exciting offers, and the latest features",
    ].join("\n"),
  });

  it("reads a debit", () => {
    expect(parseBankEmail(alfalah("Debit", "0.0000", "200.00"))).toEqual({
      type: "EXPENSE",
      amount: 200,
      description: null,
      accountDigits: ["4321"],
      reference: "1100000001",
      // Tuesday, December 01, 2026 | 4:49 PM in Pakistan
      occurredAt: new Date("2026-12-01T11:49:00Z"),
    });
  });

  it("reads midnight and noon on the 12-hour clock", () => {
    const at = (clock: string) =>
      parseBankEmail({
        subject: "",
        body: `Tuesday, December 01, 2026 | ${clock}\nTransaction Type\nDebit\n*Amount*\n*PKR 5.00/-*`,
      })?.occurredAt?.toISOString();
    expect(at("12:05 AM")).toBe("2026-11-30T19:05:00.000Z");
    expect(at("12:05 PM")).toBe("2026-12-01T07:05:00.000Z");
  });

  it("reads a credit as income despite 'Purpose of Payment' above it", () => {
    expect(parseBankEmail(alfalah("Credit", "0.0000", "2,000.00"))).toMatchObject({ type: "INCOME", amount: 2000 });
  });

  it("treats POS and Funds Transfer as money going out", () => {
    expect(parseBankEmail(alfalah("POS", "0.0000", "1,498.00"))?.type).toBe("EXPENSE");
    expect(parseBankEmail(alfalah("Funds Transfer", "0.0000", "150.00", "****4321-0******9876"))).toMatchObject({
      type: "EXPENSE",
      amount: 150,
      accountDigits: ["4321", "9876"],
    });
  });

  it("takes the Amount line, not a non-zero tax above it", () => {
    expect(parseBankEmail(alfalah("Funds Transfer", "0.3", "200.00"))?.amount).toBe(200);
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

  it("prefers the first account mentioned when the email names two of the user's", () => {
    const own = [...accounts, { id: "other", name: "Other Bank", lastFourDigits: "9876" }];
    const email = { sender: "alerts@bank.com", subject: "" };
    expect(matchAccount(own, { ...email, accountDigits: ["4321", "9876"] })).toBe("meezan");
    expect(matchAccount(own, { ...email, accountDigits: ["9876", "4321"] })).toBe("other");
  });

  it("falls back to the account name in the sender or subject", () => {
    expect(matchAccount(accounts, { accountDigits: [], sender: "Bank Alfalah <alerts@bankalfalah.com>", subject: "Alert" })).toBe("alfalah");
  });

  it("returns null when nothing or more than one account fits", () => {
    expect(matchAccount(accounts, { accountDigits: [], sender: "alerts@bank.com", subject: "Alert" })).toBeNull();
    expect(matchAccount(accounts, { accountDigits: [], sender: "alfalah@x.com", subject: "Meezan wallet" })).toBeNull();
  });
});
