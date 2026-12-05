import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { promisify } from "node:util";
import pg from "pg";

const run = promisify(execFile);

test("malformed connection credentials stay out of migration diagnostics", async () => {
  const secret = "sensitive-test-value";
  await assert.rejects(run(process.execPath, ["src/migrate.ts"], {
    env: { ...process.env, DATABASE_URL: `postgresql://user:${secret}@[invalid` },
  }), (error) => {
    assert.match(error.stderr, /Database operation failed/);
    assert.equal((error.stderr + error.stdout).includes(secret), false);
    return true;
  });
});

test("concurrent migrations and repeat initialization keep the health marker readable and users empty", { timeout: 30_000 }, async () => {
  const adminUrl = process.env.TEST_DATABASE_URL;
  assert.ok(adminUrl, "TEST_DATABASE_URL must point to disposable PostgreSQL with CREATE DATABASE permission");

  const databaseName = `lab_integration_${randomUUID().replaceAll("-", "")}`;
  const databaseUrl = new URL(adminUrl);
  databaseUrl.pathname = `/${databaseName}`;
  const options = { connectionTimeoutMillis: 3_000, statement_timeout: 10_000 };
  const admin = new pg.Client({ ...options, connectionString: adminUrl });
  const target = new pg.Client({ ...options, connectionString: databaseUrl.toString() });
  const roleUrl = (name, password) => {
    const url = new URL(databaseUrl);
    url.username = name;
    url.password = password;
    return url.toString();
  };
  const runtime = new pg.Client({ ...options, connectionString: roleUrl("lab_runtime", "local-runtime") });
  const runDatabaseCommand = (script) =>
    run(process.execPath, [script], {
      env: { ...process.env, DATABASE_URL: roleUrl("lab_migrator", "local-migrate") },
      timeout: 10_000,
    });

  try {
    await admin.connect();
    await admin.query(`CREATE DATABASE ${databaseName}`);
    try {
      await target.connect();
      // Each fresh database needs the same database-scoped grants as the Compose application.
      await target.query(`REVOKE CREATE, TEMPORARY, CONNECT ON DATABASE ${databaseName} FROM PUBLIC`);
      await target.query(`GRANT CREATE, CONNECT ON DATABASE ${databaseName} TO lab_migrator`);
      await target.query(`GRANT CONNECT ON DATABASE ${databaseName} TO lab_runtime`);
      await target.query("REVOKE CREATE ON SCHEMA public FROM PUBLIC");
      await target.query("GRANT CREATE ON SCHEMA public TO lab_migrator");
      await target.query("GRANT USAGE ON SCHEMA public TO lab_runtime");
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
      assert.deepEqual((await target.query("SELECT id FROM app_user")).rows, []);

      await runtime.connect();
      assert.deepEqual((await runtime.query("SELECT id FROM health_check")).rows, [{ id: 1 }]);
      for (const sql of [
        "UPDATE health_check SET id = 1",
        "DELETE FROM health_check",
        "INSERT INTO health_check VALUES (1)",
        "CREATE TABLE public.denied (id integer)",
        "CREATE TEMP TABLE denied (id integer)",
        "ALTER TABLE health_check ADD COLUMN denied integer",
        "CREATE SCHEMA denied",
        "SELECT * FROM drizzle.__drizzle_migrations",
      ]) {
        await assert.rejects(runtime.query(sql), { code: "42501" }, sql);
      }

      await target.query("DELETE FROM health_check WHERE id = 1");
      for (let execution = 0; execution < 2; execution++) {
        await runDatabaseCommand("src/migrate.ts");
        await runDatabaseCommand("src/seed-reference.ts");
        assert.deepEqual(await queryMarkers(), [{ id: 1 }]);
        assert.deepEqual((await target.query("SELECT id FROM app_user")).rows, []);
      }
    } finally {
      await runtime.end();
      await target.end();
      await admin.query(`DROP DATABASE ${databaseName}`);
    }
  } finally {
    await admin.end();
  }
});
