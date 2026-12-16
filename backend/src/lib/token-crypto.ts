import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

import { env } from "../config/env.js";

const PREFIX = "enc:v1:";
const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;
const TAG_BYTES = 16;

export function isTokenEncryptionConfigured() {
  return Boolean(env.PLAID_TOKEN_ENCRYPTION_KEY);
}

export function isEncryptedToken(stored: string) {
  return stored.startsWith(PREFIX);
}

function keyBytes(key: string | undefined) {
  if (!key) {
    throw new Error("PLAID_TOKEN_ENCRYPTION_KEY is not configured");
  }
  return Buffer.from(key, "hex");
}

// Stored as enc:v1:<iv>:<tag>:<ciphertext>. The Plaid item id is authenticated
// alongside the token, so a ciphertext copied onto another row will not decrypt.
export function encryptToken(token: string, plaidItemId: string, key = env.PLAID_TOKEN_ENCRYPTION_KEY) {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, keyBytes(key), iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(Buffer.from(plaidItemId));
  const data = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return PREFIX + [iv, cipher.getAuthTag(), data].map((part) => part.toString("base64")).join(":");
}

export function decryptToken(stored: string, plaidItemId: string, key = env.PLAID_TOKEN_ENCRYPTION_KEY) {
  if (!isEncryptedToken(stored)) {
    // Saved before encryption was added. Sync re-saves it encrypted.
    return stored;
  }

  const [iv, tag, data] = stored
    .slice(PREFIX.length)
    .split(":")
    .map((part) => Buffer.from(part, "base64"));
  const decipher = createDecipheriv(ALGORITHM, keyBytes(key), iv, { authTagLength: TAG_BYTES });
  decipher.setAAD(Buffer.from(plaidItemId));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}
