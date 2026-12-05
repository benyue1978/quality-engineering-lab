import { sql } from "drizzle-orm";
import { check, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid, varchar } from "drizzle-orm/pg-core";

export const healthMarkerId = 1;

export const healthCheck = pgTable(
  "health_check",
  {
    id: integer().primaryKey(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [check("health_check_singleton", sql`${table.id} = 1`)],
);

export const appUser = pgTable("app_user", {
  id: uuid("id").defaultRandom().primaryKey(),
  email: text("email").notNull().unique(),
  displayName: text("display_name").notNull(),
  passwordHash: text("password_hash").notNull(),
  role: text("role").notNull().default("user"),
  deactivatedAt: timestamp("deactivated_at", { withTimezone: true }),
  authVersion: integer("auth_version").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [check("app_user_role_check", sql`${table.role} in ('user', 'admin')`)]);

export const appSession = pgTable("app_session", {
  sessionIdHash: varchar("session_id_hash", { length: 64 }).primaryKey(),
  sessionData: jsonb("session_data").notNull(),
  generation: text("generation").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index("app_session_expires_at_idx").on(table.expiresAt)]);

export const company = pgTable("company", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull(),
  ownerUserId: uuid("owner_user_id").notNull().references(() => appUser.id, { onDelete: "restrict" }),
  createdByUserId: uuid("created_by_user_id").notNull().references(() => appUser.id, { onDelete: "restrict" }),
  idempotencyKey: uuid("idempotency_key"),
  contactCount: integer("contact_count").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  check("company_name_nonempty", sql`${table.name} ~ '[^[:space:]]'`),
  index("company_owner_user_id_idx").on(table.ownerUserId),
  index("company_owner_name_id_idx")
    .on(table.ownerUserId, table.name, table.id),
  uniqueIndex("company_owner_idempotency_key_idx")
    .on(table.ownerUserId, table.idempotencyKey)
    .where(sql`${table.idempotencyKey} IS NOT NULL`),
]);

export const contact = pgTable("contact", {
  id: uuid("id").defaultRandom().primaryKey(),
  companyId: uuid("company_id").notNull().references(() => company.id, { onDelete: "restrict" }),
  createdByUserId: uuid("created_by_user_id").notNull().references(() => appUser.id, { onDelete: "restrict" }),
  idempotencyKey: uuid("idempotency_key"),
  name: text("name").notNull(),
  email: text("email"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  check("contact_name_nonempty", sql`${table.name} ~ '[^[:space:]]'`),
  index("contact_company_id_idx").on(table.companyId),
  index("contact_company_name_id_idx")
    .on(table.companyId, table.name, table.id),
  uniqueIndex("contact_creator_idempotency_key_idx")
    .on(table.createdByUserId, table.idempotencyKey)
    .where(sql`${table.idempotencyKey} IS NOT NULL`),
]);
