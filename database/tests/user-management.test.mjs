import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { promisify } from "node:util";
import pg from "pg";

const run = promisify(execFile);

test("app records have database-owned timestamps and runtime user writes exclude deletion", { timeout: 60_000 }, async () => {
  const adminUrl = process.env.TEST_DATABASE_URL;
  assert.ok(adminUrl, "TEST_DATABASE_URL must point to disposable PostgreSQL with CREATE DATABASE permission");

  const databaseName = `lab_users_${randomUUID().replaceAll("-", "")}`;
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
  const runMigration = () => run(process.execPath, ["src/migrate.ts"], {
    env: { ...process.env, DATABASE_URL: roleUrl("lab_migrator", "local-migrate") },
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
      await runMigration();

      const columns = await target.query(`
        SELECT table_name, column_name, data_type, is_nullable
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = ANY($1::text[])
          AND column_name IN ('created_at', 'updated_at')
      `, [["health_check", "app_user", "app_session"]]);
      const columnMap = new Map(columns.rows.map((row) => [`${row.table_name}.${row.column_name}`, row]));
      for (const table of ["health_check", "app_user", "app_session"]) {
        for (const name of ["created_at", "updated_at"]) {
          const column = columnMap.get(`${table}.${name}`);
          assert.ok(column, `Missing ${table}.${name}`);
          assert.equal(column.data_type, "timestamp with time zone");
          assert.equal(column.is_nullable, "NO");
        }
      }

      const pauseForTimestampPrecision = () => target.query("SELECT pg_sleep(0.02)");
      const assertUpdated = async (query, params, previous) => {
        const result = await target.query(query, params);
        assert.equal(result.rowCount, 1);
        assert.equal(result.rows[0].created_at.getTime(), previous.created_at.getTime());
        assert.ok(result.rows[0].updated_at > previous.updated_at);
      };

      const healthBefore = (await target.query(`
        SELECT created_at, updated_at FROM health_check WHERE id = 1
      `)).rows[0];
      assert.ok(healthBefore.created_at instanceof Date);
      assert.ok(healthBefore.updated_at instanceof Date);
      await pauseForTimestampPrecision();
      await assertUpdated(`
        UPDATE health_check SET id = 1
        WHERE id = 1
        RETURNING created_at, updated_at
      `, [], healthBefore);

      const email = `timestamp-${randomUUID()}@example.test`;
      const user = (await target.query(`
        INSERT INTO app_user (email, display_name, password_hash)
        VALUES ($1, 'First User', '$argon2id$test')
        RETURNING id, created_at, updated_at, role, deactivated_at
      `, [email])).rows[0];
      assert.ok(user.created_at instanceof Date);
      assert.ok(user.updated_at instanceof Date);
      assert.equal(user.role, "user");
      assert.equal(user.deactivated_at, null);
      const userCreatedAt = user.created_at.getTime();
      const userUpdatedAt = user.updated_at.getTime();
      await pauseForTimestampPrecision();
      const updatedUser = (await target.query(`
        UPDATE app_user SET display_name = 'Renamed User' WHERE id = $1
        RETURNING created_at, updated_at
      `, [user.id])).rows[0];
      assert.equal(updatedUser.created_at.getTime(), userCreatedAt);
      assert.ok(updatedUser.updated_at.getTime() > userUpdatedAt);

      const sessionIdHash = randomUUID().replaceAll("-", "").padEnd(64, "a");
      const session = (await target.query(`
        INSERT INTO app_session (session_id_hash, session_data, generation, expires_at)
        VALUES ($1, $2::jsonb, 'initial', now() + interval '1 hour')
        RETURNING created_at, updated_at
      `, [sessionIdHash, JSON.stringify({ userId: user.id })])).rows[0];
      assert.ok(session.created_at instanceof Date);
      assert.ok(session.updated_at instanceof Date);
      const sessionCreatedAt = session.created_at.getTime();
      const sessionUpdatedAt = session.updated_at.getTime();
      await pauseForTimestampPrecision();
      const updatedSession = (await target.query(`
        UPDATE app_session SET generation = 'next' WHERE session_id_hash = $1
        RETURNING created_at, updated_at
      `, [sessionIdHash])).rows[0];
      assert.equal(updatedSession.created_at.getTime(), sessionCreatedAt);
      assert.ok(updatedSession.updated_at.getTime() > sessionUpdatedAt);

      await runtime.connect();
      assert.equal((await runtime.query("SELECT count(*)::integer AS count FROM app_user")).rows[0].count, 1);
      const runtimeUser = (await runtime.query(`
        INSERT INTO app_user (email, display_name, password_hash)
        VALUES ($1, 'Runtime User', '$argon2id$test') RETURNING id
      `, [`runtime-${randomUUID()}@example.test`])).rows[0];
      await runtime.query("UPDATE app_user SET display_name = 'Runtime Update' WHERE id = $1", [runtimeUser.id]);
      await assert.rejects(runtime.query("DELETE FROM app_user WHERE id = $1", [runtimeUser.id]), { code: "42501" });
      await runtime.query(`
        INSERT INTO app_session (session_id_hash, session_data, generation, expires_at)
        VALUES ($1, '{}'::jsonb, 'runtime', now() + interval '1 hour')
      `, [randomUUID().replaceAll("-", "").padEnd(64, "b")]);
      await runtime.query("UPDATE app_session SET generation = 'runtime-updated'");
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
