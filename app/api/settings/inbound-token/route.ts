import { NextResponse, after } from "next/server";
import { db } from "@/lib/db";
import { getCurrentUserId } from "@/lib/session";
import { auditRequest, logAudit } from "@/lib/audit";
import { generateInboundToken, hashInboundToken } from "@/lib/inbound/token";

/**
 * Issues the token the user's Gmail script uses to post bank emails to
 * /api/inbound/email, replacing any earlier one (which stops working). The
 * token is returned once and only its hash is stored.
 *
 * Not wrapped in withAudit: that records the response body, and this
 * response is the secret itself. The audit row is written by hand without it.
 */
export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  const token = generateInboundToken();
  await db.user.update({ where: { id: userId }, data: { inboundTokenHash: hashInboundToken(token) } });

  const requestInfo = auditRequest(request.method, request.url, request.headers);
  after(() => logAudit(userId, "inbound.token_create", 201, { created: true }, requestInfo));
  return NextResponse.json({ token }, { status: 201 });
}

/** Turns email import off: the script's token stops being accepted. */
export async function DELETE(request: Request) {
  const userId = await getCurrentUserId();
  await db.user.update({ where: { id: userId }, data: { inboundTokenHash: null } });

  const requestInfo = auditRequest(request.method, request.url, request.headers);
  after(() => logAudit(userId, "inbound.token_revoke", 200, { revoked: true }, requestInfo));
  return NextResponse.json({ revoked: true });
}
