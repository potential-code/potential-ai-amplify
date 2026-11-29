/**
 * Preloaded before every server test file by server/bunfig.toml ([test] preload),
 * so `bun test ./tests/x.test.ts` from server/ gets it too, not only `bun run test`.
 *
 * The suite runs the real Express app against a real Postgres. It refuses to
 * run against anything but a database whose name ends in `_test`, so it can
 * never touch a development or production database by mistake. Migrations are
 * applied once here; fixtures use this run's own @r<run>.e2e.local emails and clean up after
 * themselves.
 *
 *   createdb amplify_test
 *   TEST_DATABASE_URL=postgres://localhost:5432/amplify_test bun run test
 *
 * The database is TEST_DATABASE_URL; else DATABASE_URL when it already names a
 * `_test` database (a worktree's own, e.g. from `--env-file=../.env`); else
 * amplify_test.
 */
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import path from "node:path";
import { mock } from "bun:test";

process.env["NODE_ENV"] = "test";
const namesTestDb = (url: string | undefined) => !!url && new URL(url).pathname.replace("/", "").endsWith("_test");
process.env["DATABASE_URL"] =
  process.env["TEST_DATABASE_URL"] ??
  (namesTestDb(process.env["DATABASE_URL"]) ? process.env["DATABASE_URL"] : "postgres://localhost:5432/amplify_test");
process.env["JWT_SECRET"] ??= "test-jwt-secret-0123456789abcdef0123456789";
process.env["COPILOT_SERVICE_JWT_SECRET"] ??= "test-copilot-secret-0123456789abcdef0123";
process.env["FRONTEND_URL"] ??= "http://localhost:3000";
process.env["STRIPE_SECRET_KEY"] ??= "sk_test_e2e_placeholder";

const dbName = new URL(process.env["DATABASE_URL"]).pathname.replace("/", "");
if (!dbName.endsWith("_test")) {
  throw new Error(`Refusing to run tests against "${dbName}": the database name must end in _test.`);
}

const pool = new pg.Pool({ connectionString: process.env["DATABASE_URL"] });
await migrate(drizzle(pool), { migrationsFolder: path.join(import.meta.dir, "..", "db", "migrations") });
await pool.end();

// Email is captured instead of sent, so tests can check who a message went to
// (and read sign-in codes) without a mail server.
export interface SentMail { to: string; subject: string; template: string; context: Record<string, unknown> }
const sent: SentMail[] = [];
(globalThis as { __sentMail?: SentMail[] }).__sentMail = sent;
mock.module(path.join(import.meta.dir, "..", "mail", "mailer.ts"), () => ({
  sendMail: async (o: SentMail) => {
    sent.push(o);
  },
}));
