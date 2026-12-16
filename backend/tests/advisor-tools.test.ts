import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const prisma = vi.hoisted(() => ({
  account: { findMany: vi.fn() },
  transaction: { findMany: vi.fn(), groupBy: vi.fn() },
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
  beforeEach(() => {
    prisma.transaction.groupBy.mockReset().mockResolvedValue([]);
  });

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

describe("getRecentTransactionsForUser totals", () => {
  const categories = [
    { categoryPrimary: "FOOD_AND_DRINK", categoryDetailed: "FOOD_AND_DRINK_GROCERIES" },
    { categoryPrimary: "FOOD_AND_DRINK", categoryDetailed: "FOOD_AND_DRINK_RESTAURANT" },
    { categoryPrimary: "PERSONAL_CARE", categoryDetailed: "PERSONAL_CARE_HAIR_AND_BEAUTY" },
  ];

  // First findMany lists the user's categories, the second returns the rows.
  function mockCategoryLookup() {
    prisma.transaction.findMany.mockResolvedValueOnce(categories).mockResolvedValueOnce([]);
  }

  beforeEach(() => {
    prisma.transaction.groupBy.mockReset().mockResolvedValue([]);
  });

  it("totals every match, not only the returned rows", async () => {
    prisma.transaction.findMany.mockResolvedValueOnce([transaction("2026-12-10", 10, "outflow")]);
    prisma.transaction.groupBy.mockResolvedValueOnce([
      { direction: "outflow", categoryPrimary: "FOOD_AND_DRINK", _sum: { amount: 900.5 }, _count: { _all: 80 } },
      { direction: "outflow", categoryPrimary: "TRAVEL", _sum: { amount: 99.5 }, _count: { _all: 2 } },
      { direction: "outflow", categoryPrimary: "LOAN_PAYMENTS", _sum: { amount: 400 }, _count: { _all: 1 } },
      { direction: "inflow", categoryPrimary: "INCOME", _sum: { amount: 3000 }, _count: { _all: 1 } },
      { direction: "inflow", categoryPrimary: "TRANSFER_IN", _sum: { amount: 50 }, _count: { _all: 1 } },
    ]);

    const result = await getRecentTransactionsForUser("u_1", { limit: 1 });

    expect(result.transactions).toHaveLength(1);
    expect(result.summary).toEqual({
      matchedCount: 85,
      returnedCount: 1,
      spending: 1000,
      income: 3000,
      transfersAndLoanPaymentsOut: 400,
      transfersIn: 50,
      spendingByCategory: [
        { category: "FOOD_AND_DRINK", amount: 900.5, count: 80 },
        { category: "TRAVEL", amount: 99.5, count: 2 },
      ],
    });
    expect(prisma.transaction.groupBy.mock.lastCall?.[0].where).toEqual(
      prisma.transaction.findMany.mock.lastCall?.[0].where,
    );
  });

  it.each(["food", "Food and Drink", "FOOD_AND_DRINK"])("matches %j to the broad category", async (category) => {
    mockCategoryLookup();
    await getRecentTransactionsForUser("u_1", { category });

    expect(prisma.transaction.groupBy.mock.lastCall?.[0].where.AND).toEqual([
      { categoryPrimary: { in: ["FOOD_AND_DRINK"] } },
    ]);
  });

  it.each([
    ["groceries", "FOOD_AND_DRINK_GROCERIES"],
    ["restaurants", "FOOD_AND_DRINK_RESTAURANT"],
  ])("matches %j to a detailed category, skipping rows the user recategorized", async (category, detailed) => {
    mockCategoryLookup();
    await getRecentTransactionsForUser("u_1", { category });

    expect(prisma.transaction.groupBy.mock.lastCall?.[0].where.AND).toEqual([
      { categoryDetailed: { in: [detailed] }, categoryOverridden: false },
    ]);
  });

  it("lists the user's categories instead of reporting zero when nothing matches", async () => {
    prisma.transaction.findMany.mockResolvedValueOnce(categories);
    const result = await getRecentTransactionsForUser("u_1", { category: "car" });

    expect(result.summary).toBeNull();
    expect(result.availableCategories).toEqual(["FOOD_AND_DRINK", "PERSONAL_CARE"]);
  });

  it("finds a merchant by description when Plaid gives no merchant name", async () => {
    prisma.transaction.findMany.mockResolvedValueOnce([]);
    await getRecentTransactionsForUser("u_1", { merchant: "uber" });

    expect(prisma.transaction.groupBy.mock.lastCall?.[0].where.AND).toEqual([
      {
        OR: [
          { merchantName: { contains: "uber", mode: "insensitive" } },
          { merchantName: null, description: { contains: "uber", mode: "insensitive" } },
        ],
      },
    ]);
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
