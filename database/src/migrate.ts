import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { withDatabaseClient } from "./connection.ts";

const migrationsFolder = fileURLToPath(new URL("../migrations/", import.meta.url));

await withDatabaseClient(async (client) => {
  // Keep one migration runner per database. The lock releases when this client closes.
  await client.query("SELECT pg_advisory_lock($1::bigint)", [2_071_488_517]);
  await migrate(drizzle(client), { migrationsFolder });
});

console.log("Database migrations are up to date.");
