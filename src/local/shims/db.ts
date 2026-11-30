// db/index.ts for the on-device engine: the same exports, with PGlite (Postgres in WASM) in place of the pg pool.
// The engine creates the database at boot (../engine.ts) and installs it with setDb(); migrations are inlined at
// build time (migrations.gen.ts), as there are no files to read.
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { sql, type SQL } from "drizzle-orm";
import type * as schema from "../../server/db/schema";
import { MIGRATION_FILES } from "../migrations.gen";

export type Schema = typeof schema;
export type Db = PgDatabase<PgQueryResultHKT, Schema>;

export const MIGRATIONS = "";

const g = globalThis as typeof globalThis & { __pulseDb?: Db };

export function getDb(): Db {
  if (!g.__pulseDb) throw new Error("The on-device database isn’t open yet");
  return g.__pulseDb;
}

export function setDb(db: Db | undefined) {
  g.__pulseDb = db;
}

/** Applies the migrations bundled into the engine, as drizzle's own migrator does from the drizzle/ folder. */
export async function migrateDb(db = getDb()) {
  const d = db as unknown as { dialect: { migrate: (m: unknown, s: unknown, c: unknown) => Promise<void> }; session: unknown };
  const migrations = MIGRATION_FILES.map((m) => ({ sql: m.sql.split("--> statement-breakpoint"), bps: m.breakpoints, folderMillis: m.when, hash: m.hash }));
  await d.dialect.migrate(migrations, d.session, { migrationsFolder: "" });
}

export async function rows<T>(db: Db, query: SQL): Promise<T[]> {
  const r = (await db.execute(query)) as unknown as { rows: T[] };
  return r.rows;
}

export async function row<T>(db: Db, query: SQL): Promise<T | undefined> {
  return (await rows<T>(db, query))[0];
}

export { sql };
