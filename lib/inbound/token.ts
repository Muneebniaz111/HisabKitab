import { createHash, randomBytes } from "node:crypto";

// The token the user's Gmail script sends with every email. It is shown
// once, when generated in Settings; only its SHA-256 is stored, so a leaked
// database can't be used to post emails into anyone's ledger.

export function generateInboundToken(): string {
  return `hk_${randomBytes(32).toString("base64url")}`;
}

export function hashInboundToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
