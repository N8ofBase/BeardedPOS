// Guesses sent all at once, on a real Postgres (PGlite runs one query at a time and can't show this).
// Runs when STORE_PG_LOCKS_URL points at a throwaway database.
import pg from "pg";
import { describe, expect, it } from "vitest";
import { withBusiness } from "../src/db.ts";
import { sha256, useCode } from "../src/handlers/codes.ts";
import { migrateLocked, postgresDatabase } from "../src/postgres.ts";
import { BIZ_A } from "./helpers.ts";

const url = process.env.STORE_PG_LOCKS_URL;

describe.runIf(url)("one email code on a real Postgres", () => {
  it("checks five wrong guesses at most, however many come at once", async () => {
    const pool = new pg.Pool({ connectionString: url, max: 40 });
    await migrateLocked(pool);
    const db = postgresDatabase(pool);
    const email = `race${Date.now()}@x.example`;
    await withBusiness(db, BIZ_A, (sql) =>
      sql.query(
        `INSERT INTO store_staff_codes (business_id, email, code_hash, expires_at)
         VALUES ($1, $2, $3, now() + interval '10 minutes')`,
        [BIZ_A, email, sha256("000999")],
      ),
    );
    const guess = (code: string) =>
      withBusiness(db, BIZ_A, (sql) => useCode(sql, "store_staff_codes", email, code));
    await Promise.all(Array.from({ length: 40 }, (_, i) => guess(String(i).padStart(6, "0"))));
    expect(await guess("000999")).toBe(false); // used up, even for the right code
    const { rows } = await pool.query<{ attempts: number }>(
      "SELECT attempts FROM store_staff_codes WHERE email = $1",
      [email],
    );
    expect(rows[0]!.attempts).toBe(41);
    await pool.end();
  });
});
