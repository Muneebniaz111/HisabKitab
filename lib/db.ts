import { Prisma, PrismaClient } from "@prisma/client";

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;
const SCHEMA_PARAM = /([?&]schema=)([^&]+)/;

// Staging shares production's database but keeps its own copy of every
// table in this schema — see prisma/staging/copy-prod-to-staging.sql.
const STAGING_SCHEMA = "hisabkitab_stg";

/**
 * The Postgres schema this deployment's tables live in. Production uses
 * "public". In order: an explicit DB_SCHEMA, the `schema` parameter of
 * DATABASE_URL, the staging schema when Vercel is deploying the `staging`
 * branch (so that branch needs no database variables of its own), else
 * "public".
 */
export function dbSchema(): string {
  const schema =
    process.env.DB_SCHEMA ||
    SCHEMA_PARAM.exec(process.env.DATABASE_URL ?? "")?.[2] ||
    (process.env.VERCEL_GIT_COMMIT_REF === "staging" ? STAGING_SCHEMA : "public");
  if (!IDENTIFIER.test(schema)) throw new Error(`Invalid database schema: ${schema}`);
  return schema;
}

/** DATABASE_URL pointed at dbSchema(); untouched when it already is. */
export function databaseUrl(): string | undefined {
  const url = process.env.DATABASE_URL;
  if (!url) return undefined;
  const schema = dbSchema();
  if (SCHEMA_PARAM.test(url)) return url.replace(SCHEMA_PARAM, `$1${schema}`);
  if (schema === "public") return url;
  return `${url}${url.includes("?") ? "&" : "?"}schema=${schema}`;
}

/** True on any deployment whose tables are not production's. */
export function isStagingDb(): boolean {
  return dbSchema() !== "public";
}

/**
 * Schema-qualified table name for raw SQL. Prisma's own queries already
 * target the right schema, but a bare table name in $queryRaw resolves
 * through the connection's search_path — which would let staging read or
 * lock production's "public" tables. Use this for every table in raw SQL.
 */
export function table(name: string): Prisma.Sql {
  if (!IDENTIFIER.test(name)) throw new Error(`Invalid table name: ${name}`);
  return Prisma.raw(`"${dbSchema()}"."${name}"`);
}

// Prevents creating a new PrismaClient on every hot-reload in dev,
// which otherwise exhausts Postgres connections quickly.
const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

export const db =
  globalForPrisma.prisma ??
  new PrismaClient({
    datasourceUrl: databaseUrl(),
    log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
  });

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = db;
