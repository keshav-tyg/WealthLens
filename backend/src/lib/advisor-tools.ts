import { z } from "zod";

import { prisma } from "./prisma.js";
import { balanceAsOf, summarizeDashboard } from "./financial-analytics.js";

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

// Note: the Prisma `Transaction` model stores the transaction date as
// `occurredAt` (not `date`) and has no separate `category` field beyond
// `categoryPrimary`. The query below is written against the actual schema
// (backend/prisma/schema.prisma); the returned shape still matches the
// `{ id, date, merchant, category, amount, direction }` contract.
export async function getRecentTransactionsForUser(
  userId: string,
  args: Record<string, unknown>,
) {
  const q = transactionQuerySchema.parse(args);
  const limit = Math.min(q.limit ?? 50, 200);
  const rows = await prisma.transaction.findMany({
    where: {
      userId,
      ...(q.category ? { categoryPrimary: q.category } : {}),
      ...(q.merchant ? { merchantName: { contains: q.merchant, mode: "insensitive" } } : {}),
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
    },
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
  });
  return rows.map((r) => ({
    id: r.id,
    date: r.occurredAt?.toISOString().slice(0, 10),
    merchant: r.merchantName ?? r.description,
    category: r.categoryPrimary,
    amount: Number(r.amount),
    direction: r.direction,
  }));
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
