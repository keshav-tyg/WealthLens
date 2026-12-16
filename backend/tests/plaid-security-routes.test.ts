import Fastify from "fastify";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const deleteMany = () => ({ deleteMany: vi.fn(async () => ({ count: 1 })) });
  const prisma = {
    chatHistory: deleteMany(),
    insight: deleteMany(),
    forecast: deleteMany(),
    financialScore: deleteMany(),
    subscription: deleteMany(),
    transaction: deleteMany(),
    account: { ...deleteMany(), upsert: vi.fn() },
    plaidItem: {
      ...deleteMany(),
      findMany: vi.fn(),
      upsert: vi.fn(async () => ({ id: "item-1", institutionName: "Bank" })),
    },
    $transaction: vi.fn(),
  };
  prisma.$transaction.mockImplementation(async (run: (tx: typeof prisma) => unknown) => run(prisma));
  return {
    prisma,
    itemRemove: vi.fn(),
    itemPublicTokenExchange: vi.fn(async () => ({
      data: { access_token: "access-secret", item_id: "plaid-item-1" },
    })),
    accountsGet: vi.fn(async () => ({ data: { accounts: [] } })),
  };
});

vi.mock("../src/lib/auth.js", () => ({ requireAppUser: vi.fn().mockResolvedValue({ id: "user-1" }) }));
vi.mock("../src/lib/prisma.js", () => ({ prisma: mocks.prisma }));
vi.mock("../src/lib/plaid.js", () => ({ getPlaidClient: () => mocks, isPlaidConfigured: () => true }));

import { decryptToken, encryptToken } from "../src/lib/token-crypto.js";
import { registerPlaidRoutes } from "../src/modules/plaid/routes.js";
import { registerRoutes } from "../src/routes/index.js";

async function buildApp() {
  const app = Fastify({ logger: false });
  await registerPlaidRoutes(app);
  await registerRoutes(app);
  return app;
}

const plaidError = (error_code: string) => ({ response: { data: { error_code, error_message: error_code } } });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.itemRemove.mockReset().mockResolvedValue({});
  mocks.prisma.plaidItem.findMany.mockResolvedValue([
    { id: "item-1", plaidItemId: "plaid-item-1", accessToken: encryptToken("access-1", "plaid-item-1") },
    { id: "item-2", plaidItemId: "plaid-item-2", accessToken: "access-legacy" },
  ]);
});

describe.each(["/api/settings/sandbox-data", "/api/settings/plaid-connection"])("DELETE %s", (url) => {
  it("revokes every bank connection at Plaid before deleting local data", async () => {
    const response = await (await buildApp()).inject({ method: "DELETE", url });

    expect(response.statusCode).toBe(200);
    expect(mocks.itemRemove.mock.calls).toEqual([
      [{ access_token: "access-1" }],
      [{ access_token: "access-legacy" }],
    ]);
    expect(mocks.itemRemove.mock.invocationCallOrder[1]).toBeLessThan(
      mocks.prisma.$transaction.mock.invocationCallOrder[0],
    );
  });

  it("keeps local data when Plaid cannot revoke access", async () => {
    mocks.itemRemove.mockRejectedValueOnce(plaidError("INTERNAL_SERVER_ERROR"));
    const response = await (await buildApp()).inject({ method: "DELETE", url });

    expect(response.statusCode).toBe(409);
    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
  });

  it("continues when the connection is already gone at Plaid", async () => {
    mocks.itemRemove.mockRejectedValueOnce(plaidError("ITEM_NOT_FOUND"));
    const response = await (await buildApp()).inject({ method: "DELETE", url });

    expect(response.statusCode).toBe(200);
    expect(mocks.prisma.$transaction).toHaveBeenCalled();
  });
});

describe("POST /api/plaid/exchange-public-token", () => {
  it("stores the access token encrypted", async () => {
    const response = await (await buildApp()).inject({
      method: "POST",
      url: "/api/plaid/exchange-public-token",
      payload: { publicToken: "public-1" },
    });

    expect(response.statusCode).toBe(200);
    const args = (mocks.prisma.plaidItem.upsert.mock.calls as unknown as Array<
      [{ create: { accessToken: string }; update: { accessToken: string } }]
    >)[0][0];
    for (const { accessToken } of [args.create, args.update]) {
      expect(accessToken).not.toContain("access-secret");
      expect(decryptToken(accessToken, "plaid-item-1")).toBe("access-secret");
    }
  });
});
