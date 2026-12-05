import { sql } from "drizzle-orm";
import { check, index, integer, jsonb, pgTable, text, timestamp, uuid, varchar } from "drizzle-orm/pg-core";

export const healthMarkerId = 1;

export const healthCheck = pgTable(
  "health_check",
  {
    id: integer().primaryKey(),
  },
  (table) => [check("health_check_singleton", sql`${table.id} = 1`)],
);

export const appUser = pgTable("app_user", {
  id: uuid("id").defaultRandom().primaryKey(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const appSession = pgTable("app_session", {
  sessionIdHash: varchar("session_id_hash", { length: 64 }).primaryKey(),
  sessionData: jsonb("session_data").notNull(),
  generation: text("generation").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
}, (table) => [index("app_session_expires_at_idx").on(table.expiresAt)]);
