import { describe, expect, it } from "vitest";
import { pairTransfers, sameMoment, suggestCounterpart } from "@/lib/inbound/transfer-hints";

const day = (d: number) => new Date(Date.UTC(2026, 11, d));
const at = (d: number, hour: number, minute: number) => new Date(Date.UTC(2026, 11, d, hour, minute));
const untimed = { occurredAt: null };

describe("sameMoment", () => {
  it("accepts times up to 15 minutes apart, in either order", () => {
    expect(sameMoment(at(3, 10, 53), at(3, 10, 54))).toBe(true);
    expect(sameMoment(at(3, 11, 8), at(3, 10, 53))).toBe(true);
    expect(sameMoment(at(3, 10, 53), at(3, 11, 9))).toBe(false);
  });

  it("is false when either time is unknown", () => {
    expect(sameMoment(null, at(3, 10, 53))).toBe(false);
    expect(sameMoment(at(3, 10, 53), null)).toBe(false);
  });
});

describe("pairTransfers", () => {
  it("pairs an expense with a same-amount income in another account", () => {
    const pairs = pairTransfers([
      { id: "out", type: "EXPENSE", amount: 10, date: day(3), accountId: "alfalah", ...untimed },
      { id: "in", type: "INCOME", amount: 10, date: day(3), accountId: "meezan", ...untimed },
    ]);
    expect(pairs.get("out")).toBe("in");
    expect(pairs.get("in")).toBe("out");
  });

  it("allows the two emails to land on adjacent days when no time is known", () => {
    const pairs = pairTransfers([
      { id: "out", type: "EXPENSE", amount: 500, date: day(3), accountId: "a", ...untimed },
      { id: "in", type: "INCOME", amount: 500, date: day(4), accountId: "b", occurredAt: at(4, 0, 2) },
    ]);
    expect(pairs.size).toBe(2);
  });

  it("goes by the transaction times when both emails state one", () => {
    const out = { id: "out", type: "EXPENSE", amount: 500, date: day(3), accountId: "a", occurredAt: at(3, 10, 53) };
    const sameDay = { type: "INCOME", amount: 500, date: day(3), accountId: "b" };

    // A same-day, same-amount income hours later is someone else's payment.
    expect(pairTransfers([out, { ...sameDay, id: "later", occurredAt: at(3, 15, 0) }]).size).toBe(0);
    // …and the transfer's real other half is still found among them.
    const pairs = pairTransfers([
      out,
      { ...sameDay, id: "later", occurredAt: at(3, 15, 0) },
      { ...sameDay, id: "real", occurredAt: at(3, 10, 54) },
    ]);
    expect(pairs.get("out")).toBe("real");
    expect(pairs.has("later")).toBe(false);
  });

  it("does not pair across amounts, the same account, unmatched accounts or distant days", () => {
    expect(
      pairTransfers([
        { id: "1", type: "EXPENSE", amount: 10, date: day(3), accountId: "a", ...untimed },
        { id: "2", type: "INCOME", amount: 11, date: day(3), accountId: "b", ...untimed },
        { id: "3", type: "INCOME", amount: 10, date: day(3), accountId: "a", ...untimed },
        { id: "4", type: "INCOME", amount: 10, date: day(3), accountId: null, ...untimed },
        { id: "5", type: "INCOME", amount: 10, date: day(6), accountId: "b", ...untimed },
      ]).size
    ).toBe(0);
  });

  it("uses each email once when several share an amount", () => {
    const pairs = pairTransfers([
      { id: "out1", type: "EXPENSE", amount: 200, date: day(3), accountId: "a", ...untimed },
      { id: "out2", type: "EXPENSE", amount: 200, date: day(3), accountId: "a", ...untimed },
      { id: "in1", type: "INCOME", amount: 200, date: day(3), accountId: "b", ...untimed },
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
