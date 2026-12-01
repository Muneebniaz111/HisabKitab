import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { databaseUrl, dbSchema, isStagingDb, table } from "@/lib/db";

const BASE = "postgresql://user:pass@host:6543/postgres";

beforeEach(() => {
  vi.stubEnv("DB_SCHEMA", "");
  vi.stubEnv("VERCEL_GIT_COMMIT_REF", "");
  vi.stubEnv("DATABASE_URL", `${BASE}?pgbouncer=true`);
});
afterEach(() => vi.unstubAllEnvs());

describe("dbSchema", () => {
  it("is public for production", () => {
    vi.stubEnv("VERCEL_GIT_COMMIT_REF", "main");
    expect(dbSchema()).toBe("public");
    expect(isStagingDb()).toBe(false);
  });

  it("is the staging schema when Vercel deploys the staging branch", () => {
    vi.stubEnv("VERCEL_GIT_COMMIT_REF", "staging");
    expect(dbSchema()).toBe("hisabkitab_stg");
    expect(isStagingDb()).toBe(true);
  });

  it("reads the schema parameter wherever it sits in the URL", () => {
    vi.stubEnv("DATABASE_URL", `${BASE}?schema=other_stg`);
    expect(dbSchema()).toBe("other_stg");
    vi.stubEnv("DATABASE_URL", `${BASE}?pgbouncer=true&schema=other_stg`);
    expect(dbSchema()).toBe("other_stg");
  });

  it("lets DB_SCHEMA override everything else", () => {
    vi.stubEnv("VERCEL_GIT_COMMIT_REF", "main");
    vi.stubEnv("DB_SCHEMA", "hisabkitab_stg");
    expect(dbSchema()).toBe("hisabkitab_stg");
  });

  it("rejects a schema that is not a plain identifier", () => {
    vi.stubEnv("DATABASE_URL", `${BASE}?schema=x";drop`);
    expect(() => dbSchema()).toThrow(/Invalid database schema/);
  });
});

describe("databaseUrl", () => {
  it("leaves production's URL untouched", () => {
    expect(databaseUrl()).toBe(`${BASE}?pgbouncer=true`);
  });

  it("appends the staging schema on the staging branch", () => {
    vi.stubEnv("VERCEL_GIT_COMMIT_REF", "staging");
    expect(databaseUrl()).toBe(`${BASE}?pgbouncer=true&schema=hisabkitab_stg`);
    vi.stubEnv("DATABASE_URL", BASE);
    expect(databaseUrl()).toBe(`${BASE}?schema=hisabkitab_stg`);
  });

  it("replaces a schema already in the URL when DB_SCHEMA overrides it", () => {
    vi.stubEnv("DATABASE_URL", `${BASE}?schema=public&pgbouncer=true`);
    vi.stubEnv("DB_SCHEMA", "hisabkitab_stg");
    expect(databaseUrl()).toBe(`${BASE}?schema=hisabkitab_stg&pgbouncer=true`);
  });
});

describe("table", () => {
  it("qualifies the table with the deployment's schema", () => {
    expect(table("transactions").sql).toBe('"public"."transactions"');
    vi.stubEnv("VERCEL_GIT_COMMIT_REF", "staging");
    expect(table("transactions").sql).toBe('"hisabkitab_stg"."transactions"');
  });

  it("rejects a table name that is not a plain identifier", () => {
    expect(() => table('transactions"; --')).toThrow(/Invalid table name/);
  });
});
