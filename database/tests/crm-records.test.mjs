import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { promisify } from "node:util";
import pg from "pg";

const run = promisify(execFile);

test("company and contact rows enforce parent ownership and database constraints", { timeout: 60_000 }, async () => {
  const adminUrl = process.env.TEST_DATABASE_URL;
  assert.ok(adminUrl, "TEST_DATABASE_URL must point to disposable PostgreSQL with CREATE DATABASE permission");

  const databaseName = `lab_crm_${randomUUID().replaceAll("-", "")}`;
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

      const relations = await target.query(`
        SELECT to_regclass('public.company') AS company,
               to_regclass('public.contact') AS contact
      `);
      assert.deepEqual(relations.rows[0], { company: "company", contact: "contact" });

      const ownerId = randomUUID();
      const otherUserId = randomUUID();
      for (const [id, email] of [[ownerId, "crm-owner@example.test"], [otherUserId, "crm-other@example.test"]]) {
        await target.query(`
          INSERT INTO app_user (id, email, display_name, password_hash)
          VALUES ($1, $2, 'Fictional CRM User', '$argon2id$test')
        `, [id, email]);
      }

      const companyIdempotencyKey = randomUUID();
      const company = (await target.query(`
        INSERT INTO company (name, owner_user_id, created_by_user_id, idempotency_key)
        VALUES ('Northstar Fieldworks', $1, $1, $2)
        RETURNING id, name, owner_user_id, created_by_user_id, created_at, updated_at
      `, [ownerId, companyIdempotencyKey])).rows[0];
      assert.equal(company.owner_user_id, ownerId);
      assert.equal(company.created_by_user_id, ownerId);
      assert.ok(company.created_at instanceof Date);
      assert.ok(company.updated_at instanceof Date);
      await assert.rejects(target.query(`
        INSERT INTO company (name, owner_user_id, created_by_user_id, idempotency_key)
        VALUES ('Duplicate Operation', $1, $1, $2)
      `, [ownerId, companyIdempotencyKey]), { code: "23505" });
      const otherOwnerCompany = await target.query(`
        INSERT INTO company (name, owner_user_id, created_by_user_id, idempotency_key)
        VALUES ('Other Owner Company', $1, $1, $2)
        RETURNING id
      `, [otherUserId, companyIdempotencyKey]);
      assert.equal(otherOwnerCompany.rowCount, 1);

      await assert.rejects(target.query(`
        INSERT INTO company (name, owner_user_id, created_by_user_id)
        VALUES ('   ', $1, $1)
      `, [ownerId]), { code: "23514" });
      await assert.rejects(target.query(`
        INSERT INTO company (name, owner_user_id, created_by_user_id)
        VALUES (E'\\t \\r\\n', $1, $1)
      `, [ownerId]), { code: "23514" });
      await assert.rejects(target.query(`
        INSERT INTO company (name, owner_user_id, created_by_user_id)
        VALUES ('Unknown Owner', $1, $1)
      `, [randomUUID()]), { code: "23503" });

      const contactIdempotencyKey = randomUUID();
      const contact = (await target.query(`
        INSERT INTO contact (company_id, created_by_user_id, name, email, idempotency_key)
        VALUES ($1, $2, 'Ari Rowan', 'ari.rowan@example.test', $3)
        RETURNING id, company_id, created_by_user_id, name, email, created_at, updated_at
      `, [company.id, ownerId, contactIdempotencyKey])).rows[0];
      assert.equal(contact.company_id, company.id);
      assert.equal(contact.created_by_user_id, ownerId);
      assert.equal(contact.email, "ari.rowan@example.test");
      assert.ok(contact.created_at instanceof Date);
      assert.ok(contact.updated_at instanceof Date);
      assert.equal((await target.query("SELECT contact_count FROM company WHERE id = $1", [company.id])).rows[0].contact_count, 1);
      await assert.rejects(target.query(`
        INSERT INTO contact (company_id, created_by_user_id, name, idempotency_key)
        VALUES ($1, $2, 'Duplicate Contact', $3)
      `, [company.id, ownerId, contactIdempotencyKey]), { code: "23505" });

      const effectiveOwner = await target.query(`
        SELECT company.owner_user_id, contact.created_by_user_id
        FROM contact JOIN company ON company.id = contact.company_id
        WHERE contact.id = $1
      `, [contact.id]);
      assert.deepEqual(effectiveOwner.rows[0], { owner_user_id: ownerId, created_by_user_id: ownerId });

      await assert.rejects(target.query(`
        INSERT INTO contact (company_id, created_by_user_id, name)
        VALUES ($1, $2, 'Missing Parent')
      `, [randomUUID(), ownerId]), { code: "23503" });
      await assert.rejects(target.query(`
        INSERT INTO contact (company_id, created_by_user_id, name)
        VALUES ($1, $2, 'Unknown Creator')
      `, [company.id, randomUUID()]), { code: "23503" });
      await assert.rejects(target.query(`
        INSERT INTO contact (company_id, created_by_user_id, name)
        VALUES ($1, $2, '   ')
      `, [company.id, ownerId]), { code: "23514" });
      await assert.rejects(target.query(`
        INSERT INTO contact (company_id, created_by_user_id, name)
        VALUES ($1, $2, E'\\t \\r\\n')
      `, [company.id, ownerId]), { code: "23514" });

      await target.query("SELECT pg_sleep(0.02)");
      const updated = (await target.query(`
        UPDATE company SET name = name WHERE id = $1 RETURNING created_at, updated_at
      `, [company.id])).rows[0];
      assert.equal(updated.created_at.getTime(), company.created_at.getTime());
      assert.ok(updated.updated_at > company.updated_at);

      await runtime.connect();
      assert.equal((await runtime.query("SELECT count(*)::integer AS count FROM company")).rows[0].count, 2);
      assert.equal((await runtime.query("SELECT count(*)::integer AS count FROM contact")).rows[0].count, 1);
      const runtimeContact = await runtime.query(`
        INSERT INTO contact (company_id, created_by_user_id, name, idempotency_key)
        VALUES ($1, $2, 'Maya Chen', $3)
        RETURNING id
      `, [company.id, ownerId, randomUUID()]);
      assert.equal((await runtime.query("SELECT contact_count FROM company WHERE id = $1", [company.id])).rows[0].contact_count, 2);
      assert.equal((await runtime.query("SELECT count(*)::integer AS count FROM contact")).rows[0].count, 2);
      await target.query("DELETE FROM contact WHERE id = $1", [runtimeContact.rows[0].id]);
      assert.equal((await target.query("SELECT contact_count FROM company WHERE id = $1", [company.id])).rows[0].contact_count, 1);
      await assert.rejects(runtime.query("UPDATE company SET name = 'Runtime Edit'"), { code: "42501" });
      await assert.rejects(runtime.query("DELETE FROM contact"), { code: "42501" });
    } finally {
      await runtime.end();
      await target.end();
      await admin.query(`DROP DATABASE ${databaseName}`);
    }
  } finally {
    await admin.end();
  }
});
