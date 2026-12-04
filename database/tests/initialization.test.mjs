import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { promisify } from "node:util";
import pg from "pg";

const run = promisify(execFile);

test("readable health marker survives concurrent migrations and repeat initialization", { timeout: 30_000 }, async () => {
  const adminUrl = process.env.TEST_DATABASE_URL;
  assert.ok(adminUrl, "TEST_DATABASE_URL must point to disposable PostgreSQL with CREATE DATABASE permission");

  const databaseName = `lab_integration_${randomUUID().replaceAll("-", "")}`;
  const databaseUrl = new URL(adminUrl);
  databaseUrl.pathname = `/${databaseName}`;
  const options = { connectionTimeoutMillis: 3_000, statement_timeout: 10_000 };
  const admin = new pg.Client({ ...options, connectionString: adminUrl });
  const target = new pg.Client({ ...options, connectionString: databaseUrl.toString() });
  const runDatabaseCommand = (script) =>
    run(process.execPath, [script], {
      env: { ...process.env, DATABASE_URL: databaseUrl.toString() },
      timeout: 10_000,
    });

  try {
    await admin.connect();
    await admin.query(`CREATE DATABASE ${databaseName}`);
    try {
      await target.connect();
      const empty = await target.query("SELECT to_regclass('public.health_check') AS marker_table");
      assert.equal(empty.rows[0].marker_table, null);

      const migrationResults = await Promise.allSettled([
        runDatabaseCommand("src/migrate.ts"),
        runDatabaseCommand("src/migrate.ts"),
      ]);
      for (const result of migrationResults) {
        if (result.status === "rejected") {
          throw result.reason;
        }
      }

      const queryMarkers = async () => (await target.query("SELECT id FROM health_check")).rows;
      assert.deepEqual(await queryMarkers(), [{ id: 1 }]);

      await target.query("DELETE FROM health_check WHERE id = 1");
      for (let execution = 0; execution < 2; execution++) {
        await runDatabaseCommand("src/migrate.ts");
        await runDatabaseCommand("src/seed-reference.ts");
        assert.deepEqual(await queryMarkers(), [{ id: 1 }]);
      }
    } finally {
      await target.end();
      await admin.query(`DROP DATABASE ${databaseName}`);
    }
  } finally {
    await admin.end();
  }
});
