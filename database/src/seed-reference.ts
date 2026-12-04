import { drizzle } from "drizzle-orm/node-postgres";
import { withDatabaseClient } from "./connection.ts";
import { healthCheck, healthMarkerId } from "./schema.ts";

await withDatabaseClient(async (client) => {
  await drizzle(client).insert(healthCheck).values({ id: healthMarkerId }).onConflictDoNothing();
});

console.log("Database reference data is ready.");
