import { NextResponse, after } from "next/server";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { db } from "@/lib/db";
import { auditRequest, logAudit } from "@/lib/audit";
import { todayISO } from "@/lib/dates";
import { hashInboundToken } from "@/lib/inbound/token";
import { matchAccount, normalize, parseBankEmail } from "@/lib/inbound/parse-email";

/**
 * Receives one bank alert email from the user's Gmail script (see the
 * script in Settings → Bank email import) and files it as a pending
 * transaction for them to review. Nothing here touches a balance.
 *
 * There is no session: proxy.ts skips this path, and the caller is
 * identified by the per-user token in the Authorization header.
 *
 * The script marks an email as done on any 2xx, so 2xx is returned for
 * everything that should not be retried — including emails that aren't
 * transactions and ones already received — and an error only when the
 * email should be sent again.
 */

const emailSchema = z.object({
  messageId: z.string().trim().min(1).max(200),
  from: z.string().max(1000).default(""),
  subject: z.string().max(2000).default(""),
  body: z.string().max(200_000),
  receivedAt: z.coerce.date().optional(),
});

const SNIPPET_LENGTH = 600;
const DAY_MS = 24 * 60 * 60 * 1000;

export async function POST(request: Request) {
  const token = /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  const user = token
    ? await db.user.findUnique({ where: { inboundTokenHash: hashInboundToken(token) }, select: { id: true } })
    : null;
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const parsed = emailSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  const email = parsed.data;

  const reading = parseBankEmail(email);
  if (!reading) return NextResponse.json({ status: "ignored" });

  // Banks sometimes send one alert as two emails. Keyed on the bank's own
  // reference (scoped to the sending domain) when there is one, the second
  // copy is a duplicate; without a reference the email's id has to do.
  const domain = /@([\w.-]+)/.exec(email.from)?.[1].toLowerCase() ?? "ref";
  const externalId = reading.reference ? `${domain}:${reading.reference}` : email.messageId;
  const key = { userId: user.id, externalId };
  if (await db.pendingTransaction.findUnique({ where: { userId_externalId: key }, select: { id: true } })) {
    return NextResponse.json({ status: "duplicate" });
  }

  const accounts = await db.account.findMany({
    where: { userId: user.id, isArchived: false },
    select: { id: true, name: true, lastFourDigits: true },
  });

  // A missing or far-future date falls back to now. Stored like every
  // transaction date: UTC midnight of the Pakistan calendar day.
  const received = email.receivedAt && email.receivedAt.getTime() < Date.now() + DAY_MS ? email.receivedAt : new Date();

  try {
    const pending = await db.pendingTransaction.create({
      data: {
        ...key,
        type: reading.type,
        amount: reading.amount,
        date: new Date(todayISO(received)),
        description: reading.description?.slice(0, 120),
        accountId: matchAccount(accounts, { ...reading, sender: email.from, subject: email.subject }),
        sender: email.from.slice(0, 320),
        subject: email.subject.slice(0, 300),
        snippet: normalize(email.body).slice(0, SNIPPET_LENGTH),
      },
      select: { id: true },
    });

    const result = { status: "pending", id: pending.id };
    const requestInfo = auditRequest(request.method, request.url, request.headers);
    after(() => logAudit(user.id, "inbound.email", 201, result, requestInfo));
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    // Two deliveries of the same email raced past the check above.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return NextResponse.json({ status: "duplicate" });
    }
    throw err;
  }
}
