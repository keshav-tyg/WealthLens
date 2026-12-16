import { describe, expect, it } from "vitest";

import { decryptToken, encryptToken, isEncryptedToken } from "../src/lib/token-crypto.js";

const key = "ab".repeat(32);

describe("Plaid token encryption", () => {
  it("round-trips a token without exposing it", () => {
    const stored = encryptToken("access-secret", "item-1", key);

    expect(isEncryptedToken(stored)).toBe(true);
    expect(stored).not.toContain("access-secret");
    expect(decryptToken(stored, "item-1", key)).toBe("access-secret");
  });

  it("produces different ciphertext each time", () => {
    expect(encryptToken("access-secret", "item-1", key)).not.toBe(encryptToken("access-secret", "item-1", key));
  });

  it("rejects a token moved to another item, a wrong key, or altered data", () => {
    const stored = encryptToken("access-secret", "item-1", key);

    expect(() => decryptToken(stored, "item-2", key)).toThrow();
    expect(() => decryptToken(stored, "item-1", "cd".repeat(32))).toThrow();
    const parts = stored.split(":");
    const data = Buffer.from(parts[4], "base64");
    data[0] ^= 1;
    parts[4] = data.toString("base64");
    expect(() => decryptToken(parts.join(":"), "item-1", key)).toThrow();
  });

  it("reads tokens stored before encryption was added", () => {
    expect(decryptToken("access-sandbox-old", "item-1", "")).toBe("access-sandbox-old");
  });

  it("refuses to encrypt or decrypt without a key", () => {
    const stored = encryptToken("access-secret", "item-1", key);

    expect(() => encryptToken("access-secret", "item-1", "")).toThrow(/PLAID_TOKEN_ENCRYPTION_KEY/);
    expect(() => decryptToken(stored, "item-1", "")).toThrow(/PLAID_TOKEN_ENCRYPTION_KEY/);
  });
});
