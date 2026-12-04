import { sql } from "drizzle-orm";
import { check, integer, pgTable } from "drizzle-orm/pg-core";

export const healthMarkerId = 1;

export const healthCheck = pgTable(
  "health_check",
  {
    id: integer().primaryKey(),
  },
  (table) => [check("health_check_singleton", sql`${table.id} = 1`)],
);
