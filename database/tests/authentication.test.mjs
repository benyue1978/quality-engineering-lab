import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { promisify } from "node:util";
import pg from "pg";

const run = promisify(execFile);

test("authentication migration leaves users empty until explicit demo provisioning", { timeout: 60_000 }, async () => {
  const adminUrl = process.env.TEST_DATABASE_URL;
  assert.ok(adminUrl, "TEST_DATABASE_URL must point to disposable PostgreSQL with CREATE DATABASE permission");

  const databaseName = `lab_auth_${randomUUID().replaceAll("-", "")}`;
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
  const migrationUrl = roleUrl("lab_migrator", "local-migrate");
  const runtime = new pg.Client({ ...options, connectionString: roleUrl("lab_runtime", "local-runtime") });
  const runDatabaseCommand = (script, env = {}) =>
    run(process.execPath, [script], {
      env: { ...process.env, DATABASE_URL: migrationUrl, ...env },
      timeout: 20_000,
    });

  try {
    await admin.connect();
    await admin.query(`CREATE DATABASE ${databaseName}`);
    try {
      await target.connect();
      await target.query(`REVOKE CREATE, TEMPORARY, CONNECT ON DATABASE ${databaseName} FROM PUBLIC`);
      await target.query(`GRANT CREATE, CONNECT ON DATABASE ${databaseName} TO lab_migrator`);
      await target.query(`GRANT CONNECT ON DATABASE ${databaseName} TO lab_runtime`);
      await target.query("REVOKE CREATE ON SCHEMA public FROM PUBLIC");
      await target.query("GRANT CREATE ON SCHEMA public TO lab_migrator");
      await target.query("GRANT USAGE ON SCHEMA public TO lab_runtime");

      const credentials = {
        DEMO_USER_ONE_EMAIL: `  one-${randomUUID()}@Example.Test `,
        DEMO_USER_ONE_PASSWORD: randomUUID() + randomUUID(),
        DEMO_USER_TWO_EMAIL: `  two-${randomUUID()}@Example.Test `,
        DEMO_USER_TWO_PASSWORD: randomUUID() + randomUUID(),
      };
      await runDatabaseCommand("src/migrate.ts", credentials);
      assert.deepEqual((await target.query("SELECT id FROM app_user")).rows, []);

      const tables = await target.query(`
        SELECT to_regclass('public.app_user') AS app_user,
          to_regclass('public.app_session') AS app_session
      `);
      assert.deepEqual(tables.rows[0], { app_user: "app_user", app_session: "app_session" });

      const tooLongPassword = "p".repeat(1025);
      await assert.rejects(runDatabaseCommand("src/provision-demo-users.ts", {
        ...credentials,
        DEMO_USER_ONE_PASSWORD: tooLongPassword,
      }), (error) => {
        assert.equal(error.code, 1);
        assert.equal(`${error.stdout}${error.stderr}`.includes(tooLongPassword), false);
        return true;
      });

      const firstProvision = await runDatabaseCommand("src/provision-demo-users.ts", credentials);
      for (const password of [credentials.DEMO_USER_ONE_PASSWORD, credentials.DEMO_USER_TWO_PASSWORD]) {
        assert.equal((firstProvision.stdout + firstProvision.stderr).includes(password), false);
      }

      const queryUsers = async () => (await target.query(`
        SELECT id, email, display_name, role, deactivated_at, auth_version, password_hash FROM app_user ORDER BY email
      `)).rows;
      const firstRun = await queryUsers();
      assert.equal(firstRun.length, 2);
      assert.deepEqual(firstRun.map(({ email }) => email), [
        credentials.DEMO_USER_ONE_EMAIL.trim().toLowerCase(),
        credentials.DEMO_USER_TWO_EMAIL.trim().toLowerCase(),
      ].sort());
      assert.deepEqual(firstRun.map(({ display_name }) => display_name), firstRun.map(({ email }) => email.split("@", 1)[0]));
      assert.deepEqual(firstRun.map(({ role }) => role), ["user", "user"]);
      assert.deepEqual(firstRun.map(({ deactivated_at }) => deactivated_at), [null, null]);
      assert.deepEqual(firstRun.map(({ auth_version }) => auth_version), [0, 0]);
      assert.notEqual(firstRun[0].id, firstRun[1].id);
      for (const user of firstRun) assert.match(user.password_hash, /^\$argon2id\$/);

      const rotatedCredentials = {
        ...credentials,
        DEMO_USER_ONE_PASSWORD: randomUUID() + randomUUID(),
        DEMO_USER_TWO_PASSWORD: randomUUID() + randomUUID(),
      };
      const secondProvision = await runDatabaseCommand("src/provision-demo-users.ts", rotatedCredentials);
      for (const password of [rotatedCredentials.DEMO_USER_ONE_PASSWORD, rotatedCredentials.DEMO_USER_TWO_PASSWORD]) {
        assert.equal((secondProvision.stdout + secondProvision.stderr).includes(password), false);
      }
      const secondRun = await queryUsers();
      assert.deepEqual(secondRun.map(({ id }) => id), firstRun.map(({ id }) => id));
      assert.notDeepEqual(secondRun.map(({ password_hash }) => password_hash), firstRun.map(({ password_hash }) => password_hash));

      const sessionColumns = await target.query(`
        SELECT column_name, data_type FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'app_session'
      `);
      const sessionColumnTypes = Object.fromEntries(sessionColumns.rows.map(({ column_name, data_type }) => [column_name, data_type]));
      assert.deepEqual(new Set(Object.keys(sessionColumnTypes)), new Set([
        "session_id_hash", "session_data", "generation", "expires_at", "created_at", "updated_at",
      ]));
      assert.equal(sessionColumnTypes.generation, "text");
      const expiryIndex = await target.query(`
        SELECT indexdef FROM pg_indexes
        WHERE schemaname = 'public' AND tablename = 'app_session'
      `);
      assert.ok(expiryIndex.rows.some(({ indexdef }) => /expires_at/.test(indexdef)));

      await runtime.connect();
      assert.equal((await runtime.query("SELECT count(*)::integer AS count FROM app_user")).rows[0].count, 2);
      await runtime.query("UPDATE app_user SET display_name = 'Runtime Update' WHERE id = $1", [firstRun[0].id]);
      await assert.rejects(runtime.query("DELETE FROM app_user WHERE id = $1", [firstRun[0].id]), { code: "42501" });
      await runtime.query(`
        INSERT INTO app_session (session_id_hash, session_data, generation, expires_at)
        VALUES ($1, '{}'::jsonb, 0, now() + interval '1 hour')
      `, [randomUUID().replaceAll("-", "")]);
      await runtime.query("UPDATE app_session SET generation = 'next-generation'");
      await runtime.query("DELETE FROM app_session");
      await assert.rejects(runtime.query("CREATE TABLE public.denied (id integer)"), { code: "42501" });
    } finally {
      await runtime.end();
      await target.end();
      await admin.query(`DROP DATABASE ${databaseName}`);
    }
  } finally {
    await admin.end();
  }
});

test("administrative user migration preserves legacy users as ordinary users", { timeout: 30_000 }, async () => {
  const adminUrl = process.env.TEST_DATABASE_URL;
  assert.ok(adminUrl, "TEST_DATABASE_URL must point to disposable PostgreSQL with CREATE DATABASE permission");

  const databaseName = `lab_auth_legacy_${randomUUID().replaceAll("-", "")}`;
  const databaseUrl = new URL(adminUrl);
  databaseUrl.pathname = `/${databaseName}`;
  const options = { connectionTimeoutMillis: 3_000, statement_timeout: 10_000 };
  const admin = new pg.Client({ ...options, connectionString: adminUrl });
  const target = new pg.Client({ ...options, connectionString: databaseUrl.toString() });
  const applyMigration = async (filename) => {
    const sql = await readFile(new URL(`../migrations/${filename}`, import.meta.url), "utf8");
    await target.query(sql.replaceAll("--> statement-breakpoint", ""));
  };

  try {
    await admin.connect();
    await admin.query(`CREATE DATABASE ${databaseName}`);
    try {
      await target.connect();
      // Drizzle normally creates its journal before migration 0001 sets permissions on it.
      await target.query(`
        CREATE SCHEMA drizzle;
        CREATE TABLE drizzle.__drizzle_migrations (id serial PRIMARY KEY, hash text NOT NULL, created_at bigint);
      `);
      for (const filename of [
        "0000_initialize_health_check.sql",
        "0001_health_reader.sql",
        "0002_authentication.sql",
      ]) {
        await applyMigration(filename);
      }

      const id = "9c071e62-36a8-44b4-bc5e-b7897c168974";
      const email = "legacy.user@example.test";
      const passwordHash = "$argon2id$legacy-test-hash";
      const createdAt = "2025-01-02T03:04:05.123456Z";
      await target.query(`
        INSERT INTO app_user (id, email, password_hash, created_at) VALUES ($1, $2, $3, $4)
      `, [id, email, passwordHash, createdAt]);

      await applyMigration("0003_administrative_user_management.sql");
      await applyMigration("0004_auth_version.sql");

      const { rows } = await target.query(`
        SELECT id, email, password_hash, role, auth_version, updated_at,
          created_at = $1::timestamptz AS created_at_preserved
        FROM app_user
      `, [createdAt]);
      assert.equal(rows.length, 1);
      const [user] = rows;
      assert.equal(user.id, id);
      assert.equal(user.email, email);
      assert.equal(user.password_hash, passwordHash);
      assert.equal(user.role, "user");
      assert.equal(user.auth_version, 0);
      assert.equal(user.created_at_preserved, true);
      assert.ok(user.updated_at instanceof Date);
    } finally {
      await target.end();
      await admin.query(`DROP DATABASE ${databaseName}`);
    }
  } finally {
    await admin.end();
  }
});
