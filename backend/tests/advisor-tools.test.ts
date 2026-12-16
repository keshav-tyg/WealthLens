import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const prisma = vi.hoisted(() => ({
  account: { findMany: vi.fn() },
  transaction: { findMany: vi.fn() },
  forecast: { findFirst: vi.fn(async () => null) },
}));

vi.mock("../src/lib/prisma.js", () => ({ prisma }));

import {
  getBalanceForUser,
  getForecastForUser,
  getRecentTransactionsForUser,
} from "../src/lib/advisor-tools.js";

const checking = {
  id: "checking",
  type: "depository",
  name: "Checking",
  mask: "1234",
  currentBalance: 5000,
  availableBalance: 5000,
};

function transaction(date: string, amount: number, direction: "inflow" | "outflow") {
  return {
    id: `${date}-${amount}`,
    accountId: "checking",
    amount,
    direction,
    categoryPrimary: direction === "inflow" ? "INCOME" : "FOOD_AND_DRINK",
    occurredAt: new Date(date),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-16T12:00:00.000Z"));
  prisma.account.findMany.mockResolvedValue([checking]);
  prisma.transaction.findMany.mockResolvedValue([
    transaction("2026-12-10", 600, "outflow"),
    transaction("2026-12-01", 3000, "inflow"),
    transaction("2026-11-10", 100, "outflow"),
  ]);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("getRecentTransactionsForUser", () => {
  it("applies both ends of the date and amount ranges", async () => {
    prisma.transaction.findMany.mockResolvedValueOnce([]);

    await getRecentTransactionsForUser("u_1", {
      startDate: "2026-11-01",
      endDate: "2026-11-30",
      minAmount: 10,
      maxAmount: 50,
    });

    expect(prisma.transaction.findMany.mock.lastCall?.[0].where).toEqual({
      userId: "u_1",
      occurredAt: { gte: new Date("2026-11-01"), lte: new Date("2026-11-30") },
      amount: { gte: 10, lte: 50 },
    });
  });
});

describe("getForecastForUser", () => {
  // 30-day window ending Dec 10: +3000 income, -700 spending = +2300 per 30 days.
  it.each([
    [7, 5536.67],
    [30, 7300],
    [90, 11900],
  ])("projects the balance for a %i-day horizon", async (horizonDays, projectedBalance) => {
    const result = await getForecastForUser("u_1", { horizonDays });

    expect(result.projectedBalance).toBe(projectedBalance);
    expect(result.points.at(-1)).toEqual({ label: `Day ${horizonDays}`, balance: projectedBalance });
  });

  it("reports safe-to-spend separately from the projected balance", async () => {
    const result = await getForecastForUser("u_1", {});

    expect(result.horizonDays).toBe(30);
    expect(result.safeToSpend).toBe(4500);
  });

  it("returns no figures when the user has no cash accounts", async () => {
    prisma.account.findMany.mockResolvedValue([]);
    prisma.transaction.findMany.mockResolvedValue([]);

    expect(await getForecastForUser("u_1", {})).toMatchObject({
      projectedBalance: null,
      safeToSpend: null,
      points: [],
    });
  });
});

describe("getBalanceForUser", () => {
  it("returns the current balance by default", async () => {
    expect(await getBalanceForUser("u_1", {})).toMatchObject({
      asOfDate: "2026-12-16",
      totalBalance: 5000,
    });
  });

  it("reconstructs a past balance from later transactions", async () => {
    // Undo the Dec 10 outflow and the Dec 1 inflow: 5000 + 600 - 3000.
    expect(await getBalanceForUser("u_1", { asOfDate: "2026-11-30" })).toMatchObject({
      asOfDate: "2026-11-30",
      totalBalance: 2600,
      accounts: [{ name: "Checking", mask: "1234", balance: 2600 }],
    });
  });

  it("includes transactions made on the requested day", async () => {
    expect((await getBalanceForUser("u_1", { asOfDate: "2026-12-10" })).totalBalance).toBe(5000);
  });

  it.each([
    ["before synced history", "2026-01-01"],
    ["in the future", "2027-01-01"],
    ["invalid", "last month"],
  ])("gives no figure for a date that is %s", async (_label, asOfDate) => {
    const result = await getBalanceForUser("u_1", { asOfDate });

    expect(result.totalBalance).toBeNull();
    expect(result.accounts).toEqual([]);
    expect(result.note).toEqual(expect.any(String));
  });
});
