import { decryptToken } from "./token-crypto.js";

type StoredPlaidItem = { id: string; plaidItemId: string; accessToken: string };

type RemoveFromPlaid = (accessToken: string) => Promise<unknown>;

type PlaidItemClient = {
  plaidItem: {
    findFirst(args: { where: { id: string; userId: string } }): Promise<StoredPlaidItem | null>;
    delete(args: { where: { id: string } }): Promise<{ id: string }>;
  };
};

type PlaidItemListClient = {
  plaidItem: {
    findMany(args: { where: { userId: string } }): Promise<StoredPlaidItem[]>;
  };
};

// Plaid no longer honours these tokens, so there is nothing left to revoke.
const alreadyRevokedCodes = new Set(["ITEM_NOT_FOUND", "INVALID_ACCESS_TOKEN"]);

export function getPlaidError(error: unknown) {
  const responseData = (error as { response?: { data?: { error_code?: string; error_message?: string } } }).response?.data;

  return {
    code: responseData?.error_code ?? "UNKNOWN_PLAID_ERROR",
    message: responseData?.error_message ?? (error instanceof Error ? error.message : "Unknown Plaid error"),
  };
}

async function revokePlaidItem(item: StoredPlaidItem, removeFromPlaid: RemoveFromPlaid) {
  try {
    await removeFromPlaid(decryptToken(item.accessToken, item.plaidItemId));
  } catch (error) {
    if (!alreadyRevokedCodes.has(getPlaidError(error).code)) {
      throw error;
    }
  }
}

// Throws if any item could not be revoked. Callers must then keep the local rows:
// they hold the only copy of the token needed to retry.
export async function revokeAllPlaidItems(
  prisma: PlaidItemListClient,
  userId: string,
  removeFromPlaid: RemoveFromPlaid,
) {
  const items = await prisma.plaidItem.findMany({ where: { userId } });

  for (const item of items) {
    await revokePlaidItem(item, removeFromPlaid);
  }
}

export async function deleteOwnedPlaidItem(
  prisma: PlaidItemClient,
  userId: string,
  itemId: string,
  removeFromPlaid: RemoveFromPlaid,
) {
  const item = await prisma.plaidItem.findFirst({
    where: { id: itemId, userId },
  });

  if (!item) {
    return null;
  }

  await revokePlaidItem(item, removeFromPlaid);

  return prisma.plaidItem.delete({
    where: { id: item.id },
  });
}
