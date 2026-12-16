import type { Prisma } from "@prisma/client";
import { z } from "zod";

import { prisma } from "./prisma.js";
import { balanceAsOf, isInternalTransferCategory, summarizeDashboard } from "./financial-analytics.js";

export const transactionQuerySchema = z.object({
  category: z.string().optional(),
  merchant: z.string().optional(),
  startDate: z.string().date().optional(),
  endDate: z.string().date().optional(),
  minAmount: z.number().optional(),
  maxAmount: z.number().optional(),
  limit: z.number().int().positive().max(200).optional(),
});

export type TransactionQuery = z.infer<typeof transactionQuerySchema>;

type AdvisorTransactions = {
  transactions: Array<{
    id: string;
    date: string;
    merchant: string;
    category: string | null;
    amount: number;
    direction: string;
  }>;
  // Covers every match, while `transactions` is capped by the limit.
  summary: {
    matchedCount: number;
    returnedCount: number;
    spending: number;
    income: number;
    transfersAndLoanPaymentsOut: number;
    transfersIn: number;
    spendingByCategory: Array<{ category: string; amount: number; count: number }>;
  } | null;
  availableCategories?: string[];
  note?: string;
};

// Note: the Prisma `Transaction` model stores the transaction date as
// `occurredAt` (not `date`) and has no separate `category` field beyond
// `categoryPrimary` / `categoryDetailed`.
export async function getRecentTransactionsForUser(
  userId: string,
  args: Record<string, unknown>,
): Promise<AdvisorTransactions> {
  const q = transactionQuerySchema.parse(args);
  const limit = Math.min(q.limit ?? 50, 200);
  const conditions: Prisma.TransactionWhereInput[] = [];

  if (q.category) {
    const match = await matchCategory(userId, q.category);

    if (!match.condition) {
      return {
        transactions: [],
        summary: null,
        availableCategories: match.available,
        note: `No category matches "${q.category}". Retry with one of availableCategories, or filter by merchant.`,
      };
    }
    conditions.push(match.condition);
  }

  if (q.merchant) {
    const contains = { contains: q.merchant, mode: "insensitive" as const };
    conditions.push({ OR: [{ merchantName: contains }, { merchantName: null, description: contains }] });
  }

  const where: Prisma.TransactionWhereInput = {
    userId,
    ...(conditions.length ? { AND: conditions } : {}),
    // Each range must be one object: two spreads of the same key would drop the first.
    ...(q.startDate || q.endDate
      ? {
          occurredAt: {
            ...(q.startDate ? { gte: new Date(q.startDate) } : {}),
            ...(q.endDate ? { lte: new Date(q.endDate) } : {}),
          },
        }
      : {}),
    ...(q.minAmount !== undefined || q.maxAmount !== undefined
      ? {
          amount: {
            ...(q.minAmount !== undefined ? { gte: q.minAmount } : {}),
            ...(q.maxAmount !== undefined ? { lte: q.maxAmount } : {}),
          },
        }
      : {}),
  };

  const [rows, groups] = await Promise.all([
    prisma.transaction.findMany({
      where,
      orderBy: { occurredAt: "desc" },
      take: limit,
      select: {
        id: true,
        occurredAt: true,
        merchantName: true,
        description: true,
        categoryPrimary: true,
        amount: true,
        direction: true,
      },
    }),
    prisma.transaction.groupBy({
      by: ["direction", "categoryPrimary"],
      where,
      _sum: { amount: true },
      _count: { _all: true },
    }),
  ]);

  const totals = groups.map((group) => ({
    category: group.categoryPrimary ?? "UNCATEGORIZED",
    outflow: group.direction === "outflow",
    transfer: isInternalTransferCategory(group.categoryPrimary),
    amount: Number(group._sum.amount ?? 0),
    count: group._count._all,
  }));
  const sumWhere = (outflow: boolean, transfer: boolean) =>
    roundCents(
      totals
        .filter((total) => total.outflow === outflow && total.transfer === transfer)
        .reduce((sum, total) => sum + total.amount, 0),
    );

  return {
    transactions: rows.map((r) => ({
      id: r.id,
      date: r.occurredAt.toISOString().slice(0, 10),
      merchant: r.merchantName ?? r.description,
      category: r.categoryPrimary,
      amount: Number(r.amount),
      direction: r.direction,
    })),
    summary: {
      matchedCount: totals.reduce((sum, total) => sum + total.count, 0),
      returnedCount: rows.length,
      spending: sumWhere(true, false),
      income: sumWhere(false, false),
      transfersAndLoanPaymentsOut: sumWhere(true, true),
      transfersIn: sumWhere(false, true),
      spendingByCategory: totals
        .filter((total) => total.outflow && !total.transfer)
        .sort((a, b) => b.amount - a.amount)
        .map(({ category, amount, count }) => ({ category, amount: roundCents(amount), count })),
    },
  };
}

// "Food and drink" -> FOOD, DRINK. Trailing S is dropped so "restaurants"
// matches FOOD_AND_DRINK_RESTAURANT.
function categoryWords(category: string) {
  return category
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .filter((word) => word && word !== "AND")
    .map((word) => word.replace(/S$/, ""));
}

// Maps everyday wording onto the user's own Plaid categories. Whole words only,
// so "car" does not match PERSONAL_CARE. Broad categories win over detailed ones.
async function matchCategory(
  userId: string,
  requested: string,
): Promise<{ condition?: Prisma.TransactionWhereInput; available: string[] }> {
  const rows = await prisma.transaction.findMany({
    where: { userId },
    distinct: ["categoryPrimary", "categoryDetailed"],
    select: { categoryPrimary: true, categoryDetailed: true },
  });
  const unique = (values: Array<string | null>) =>
    [...new Set(values.filter((value): value is string => Boolean(value)))].sort();
  const available = unique(rows.map((row) => row.categoryPrimary));
  const words = categoryWords(requested);
  const matches = (category: string) => {
    const candidate = categoryWords(category);
    return words.length > 0 && words.every((word) => candidate.includes(word));
  };

  const primary = available.filter(matches);
  if (primary.length) {
    return { condition: { categoryPrimary: { in: primary } }, available };
  }

  const detailed = unique(rows.map((row) => row.categoryDetailed)).filter(matches);
  if (detailed.length) {
    // Editing a category leaves Plaid's detailed value behind, so it is stale there.
    return { condition: { categoryDetailed: { in: detailed }, categoryOverridden: false }, available };
  }

  return { available };
}

export async function getSubscriptionsForUser(userId: string) {
  const rows = await prisma.subscription.findMany({
    where: { userId },
    orderBy: { monthlyCost: "desc" },
  });
  return rows.map((s) => {
    const yearly = Number(s.yearlyCost ?? 0);
    const monthly = Number(s.monthlyCost ?? 0);
    const cadence = yearly > 0 && monthly > 0
      ? Math.abs(yearly / 12 - monthly) < 1
        ? "monthly"
        : "yearly"
      : undefined;
    return {
      name: s.merchantName ?? "Subscription",
      monthlyCost: monthly,
      note: s.category ?? undefined,
      lastChargedAt: s.lastChargedAt?.toISOString(),
      cadence,
    };
  });
}

const asOfDateSchema = z.string().date();

type AdvisorBalance = {
  asOfDate: string;
  totalBalance: number | null;
  accounts: Array<{ name: string; mask: string | null; balance: number }>;
  note?: string;
};

export async function getBalanceForUser(
  userId: string,
  args: Record<string, unknown>,
): Promise<AdvisorBalance> {
  const today = new Date().toISOString().slice(0, 10);
  const asOfDate = typeof args.asOfDate === "string" ? args.asOfDate : today;
  const unavailable = (note: string) => ({ asOfDate, totalBalance: null, accounts: [], note });

  if (!asOfDateSchema.safeParse(asOfDate).success) {
    return unavailable("asOfDate must be a YYYY-MM-DD date.");
  }
  if (asOfDate > today) {
    return unavailable("That date is in the future. Use getForecast for projected balances.");
  }

  const [accounts, transactions] = await Promise.all([
    prisma.account.findMany({ where: { userId } }),
    prisma.transaction.findMany({ where: { userId } }),
  ]);
  const cashAccounts = accounts.filter((account) => account.type === "depository");

  if (!cashAccounts.length) {
    return unavailable("No cash accounts are connected.");
  }

  // Past balances are rebuilt by undoing later transactions, so they are only
  // known as far back as the synced history goes.
  const cashAccountIds = new Set(cashAccounts.map((account) => account.id));
  const cashTransactions = transactions.filter((transaction) => cashAccountIds.has(transaction.accountId));
  const historyStart = cashTransactions
    .map((transaction) => transaction.occurredAt.toISOString().slice(0, 10))
    .sort()[0];

  if (asOfDate < today && (!historyStart || asOfDate < historyStart)) {
    return unavailable(
      historyStart
        ? `Synced transaction history only goes back to ${historyStart}.`
        : "There is no synced transaction history to rebuild a past balance from.",
    );
  }

  const endOfDay = new Date(`${asOfDate}T23:59:59.999Z`);
  const balances = cashAccounts.map((account) => ({
    name: account.name,
    mask: account.mask ?? null,
    balance:
      asOfDate === today
        ? Number(account.currentBalance)
        : balanceAsOf(
            Number(account.currentBalance),
            cashTransactions.filter((transaction) => transaction.accountId === account.id),
            endOfDay,
          ),
  }));

  return {
    asOfDate,
    totalBalance: roundCents(balances.reduce((total, account) => total + account.balance, 0)),
    accounts: balances,
  };
}

function roundCents(value: number) {
  return Math.round(value * 100) / 100;
}

export async function getInsightsForUser(userId: string, args: Record<string, unknown>) {
  const severity = args.severity as "high" | "medium" | "low" | undefined;
  const rows = await prisma.insight.findMany({
    where: {
      userId,
      ...(severity ? { severity } : {}),
    },
    orderBy: { createdAt: "desc" },
  });
  return rows.map((i) => ({
    title: i.title,
    summary: i.summary,
    severity: i.severity,
    createdAt: i.createdAt.toISOString(),
  }));
}

type AdvisorForecast = {
  horizonDays: number;
  projectedBalance: number | null;
  safeToSpend: number | null;
  points: Array<{ label: string; balance: number }>;
  note?: string;
};

export async function getForecastForUser(
  userId: string,
  args: Record<string, unknown>,
): Promise<AdvisorForecast> {
  const horizonDays = [7, 30, 90].includes(args.horizonDays as number)
    ? (args.horizonDays as number)
    : 30;

  // Computed live: persisted snapshots only cover the 90-day horizon and do not
  // store safe-to-spend.
  const [accounts, transactions] = await Promise.all([
    prisma.account.findMany({ where: { userId } }),
    prisma.transaction.findMany({ where: { userId } }),
  ]);

  if (!accounts.some((account) => account.type === "depository")) {
    return {
      horizonDays,
      projectedBalance: null,
      safeToSpend: null,
      points: [],
      note: "No cash accounts are connected.",
    };
  }

  const { forecast, safeToSpend } = summarizeDashboard(accounts, transactions);
  const horizonIndex = forecast.findIndex((point) => point.label === `Day ${horizonDays}`);

  return {
    horizonDays,
    projectedBalance: forecast[horizonIndex].balance,
    safeToSpend,
    points: forecast.slice(0, horizonIndex + 1),
  };
}
