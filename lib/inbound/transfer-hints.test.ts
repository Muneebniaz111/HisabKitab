import { describe, expect, it } from "vitest";
import { pairTransfers, suggestCounterpart } from "@/lib/inbound/transfer-hints";

const day = (d: number) => new Date(Date.UTC(2026, 11, d));

describe("pairTransfers", () => {
  it("pairs an expense with a same-amount income in another account", () => {
    const pairs = pairTransfers([
      { id: "out", type: "EXPENSE", amount: 10, date: day(3), accountId: "alfalah" },
      { id: "in", type: "INCOME", amount: 10, date: day(3), accountId: "meezan" },
    ]);
    expect(pairs.get("out")).toBe("in");
    expect(pairs.get("in")).toBe("out");
  });

  it("allows the two emails to land on adjacent days", () => {
    const pairs = pairTransfers([
      { id: "out", type: "EXPENSE", amount: 500, date: day(3), accountId: "a" },
      { id: "in", type: "INCOME", amount: 500, date: day(4), accountId: "b" },
    ]);
    expect(pairs.size).toBe(2);
  });

  it("does not pair across amounts, the same account, unmatched accounts or distant days", () => {
    expect(
      pairTransfers([
        { id: "1", type: "EXPENSE", amount: 10, date: day(3), accountId: "a" },
        { id: "2", type: "INCOME", amount: 11, date: day(3), accountId: "b" },
        { id: "3", type: "INCOME", amount: 10, date: day(3), accountId: "a" },
        { id: "4", type: "INCOME", amount: 10, date: day(3), accountId: null },
        { id: "5", type: "INCOME", amount: 10, date: day(6), accountId: "b" },
      ]).size
    ).toBe(0);
  });

  it("uses each email once when several share an amount", () => {
    const pairs = pairTransfers([
      { id: "out1", type: "EXPENSE", amount: 200, date: day(3), accountId: "a" },
      { id: "out2", type: "EXPENSE", amount: 200, date: day(3), accountId: "a" },
      { id: "in1", type: "INCOME", amount: 200, date: day(3), accountId: "b" },
    ]);
    expect(pairs.get("out1")).toBe("in1");
    expect(pairs.has("out2")).toBe(false);
  });
});

describe("suggestCounterpart", () => {
  const accounts = [
    { id: "meezan", name: "Meezan Bank", lastFourDigits: "4321" },
    { id: "alfalah", name: "Alfalah", lastFourDigits: "9876" },
    { id: "cash", name: "Wallet", lastFourDigits: null },
  ];

  it("finds the other account by its saved digits", () => {
    const email = { accountId: "meezan", description: "OTHERBANK-xxx9876", snippet: "received to your account xxx4321" };
    expect(suggestCounterpart(accounts, email)).toBe("alfalah");
  });

  it("finds the other account by its name in the description", () => {
    const noDigits = accounts.map((a) => ({ ...a, lastFourDigits: null }));
    const email = { accountId: "meezan", description: "ALFALAH-xxx0000", snippet: "" };
    expect(suggestCounterpart(noDigits, email)).toBe("alfalah");
  });

  it("ignores the email's own account and digits that are part of an amount", () => {
    const email = { accountId: "meezan", description: null, snippet: "PKR 9876.00 sent from your account xxx4321" };
    expect(suggestCounterpart(accounts, email)).toBeNull();
  });
});
