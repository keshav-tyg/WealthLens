import type { Account, Transaction } from "@prisma/client";
import jwt from "jsonwebtoken";
import { afterEach, describe, expect, it, vi } from "vitest";

import { verifyAdvisorToolJwt } from "../src/lib/advisor-tool-jwt.js";
import { buildAnalyticsPayload, fetchAiService, requestAiSummary } from "../src/lib/ai-service.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("fetchAiService", () => {
  it("retries a connection failure while the AI service is waking", async () => {
    const response = new Response(JSON.stringify({ service: "wealthlens-ai-service" }), {
      headers: { "Content-Type": "application/json" },
    });
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError("fetch failed"))
      .mockResolvedValueOnce(response);

    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchAiService("/health", {}, [0])).resolves.toBe(response);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("analytics requests", () => {
  it("authenticate with a token meant only for analytics", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response("{}"));
    vi.stubGlobal("fetch", fetchMock);

    await requestAiSummary({
      accounts: [],
      transactions: [],
      monthlyIncome: 0,
      monthlySpending: 0,
      currentBalance: 0,
      monthlySubscriptionCost: 0,
    });

    const headers = fetchMock.mock.lastCall?.[1]?.headers as Record<string, string>;
    const token = headers.Authorization.replace("Bearer ", "");
    expect(jwt.verify(token, process.env.ADVISOR_TOOL_SECRET!, { audience: "wealthlens-analytics" })).toMatchObject({
      iss: "wealthlens-backend",
    });
    expect(() => verifyAdvisorToolJwt(token)).toThrow();
  });
});

describe("buildAnalyticsPayload", () => {
  it("sends only depository-account transactions to cash forecasting", () => {
    const accounts = [
      { id: "cash-1", type: "depository", name: "Checking", subtype: "checking", currentBalance: 5000, availableBalance: 4900 },
      { id: "credit-1", type: "credit", name: "Gold Card", subtype: "credit card", currentBalance: 400, availableBalance: 9600 },
    ] as unknown as Account[];
    const transactions = [
      { accountId: "cash-1", amount: 1000, direction: "inflow", occurredAt: new Date("2026-05-01"), pending: false },
      { accountId: "credit-1", amount: 300, direction: "outflow", occurredAt: new Date("2026-05-02"), pending: false },
    ] as unknown as Transaction[];

    const payload = buildAnalyticsPayload({
      accounts,
      transactions,
      monthlyIncome: 1000,
      monthlySpending: 300,
      currentBalance: 5000,
      monthlySubscriptionCost: 0,
    });

    expect(payload.transactions).toHaveLength(1);
    expect(payload.transactions[0]?.direction).toBe("inflow");
  });
});
