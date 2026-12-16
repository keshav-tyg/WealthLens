// Encrypts Plaid access tokens saved before encryption was added. Safe to re-run.
import { prisma } from "../lib/prisma.js";
import { encryptToken, isEncryptedToken } from "../lib/token-crypto.js";

const items = await prisma.plaidItem.findMany({ select: { id: true, plaidItemId: true, accessToken: true } });
const plaintext = items.filter((item) => !isEncryptedToken(item.accessToken));

for (const item of plaintext) {
  // Matching on the old value avoids overwriting a token that changed meanwhile.
  await prisma.plaidItem.updateMany({
    where: { id: item.id, accessToken: item.accessToken },
    data: { accessToken: encryptToken(item.accessToken, item.plaidItemId) },
  });
}

console.log(`Encrypted ${plaintext.length} of ${items.length} Plaid access tokens.`);
await prisma.$disconnect();
