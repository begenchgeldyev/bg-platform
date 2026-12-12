import { sql } from 'drizzle-orm';
import { boolean, date, integer, jsonb, pgEnum, pgTable, primaryKey, serial, text, timestamp } from 'drizzle-orm/pg-core';

export const projects = pgTable('projects', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  description: text('description'),
  content: text('content'),
  image: text('image'),
  githubUrl: text('github_url'),
  liveUrl: text('live_url'),
  isHidden: boolean('is_hidden').notNull().default(false),
  icon: text('icon'),
  tags: text('tags').array().notNull().default(sql`'{}'::text[]`),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const roleEnum = pgEnum('role', ['owner', 'editor', 'viewer']);
export const effectEnum = pgEnum('effect', ['allow', 'deny']);
export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  email: text('email').notNull().unique(),
  role: roleEnum('role').notNull().default('viewer'),
  attributes: jsonb('attributes').notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const policies = pgTable('policies', {
  id: serial('id').primaryKey(),
  name: text('name').notNull().unique(),
  effect: effectEnum('effect').notNull(),
  subjectCondition: jsonb('subject_condition').notNull(),
  action: text('action').notNull(),
  resource: text('resource').notNull(),
  resourceCondition: jsonb('resource_condition').notNull().default({}),
  contextCondition: jsonb('context_condition').notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const dailyMetrics = pgTable(
  'daily_metrics',
  {
    day: date('day').notNull(),
    path: text('path').notNull(),
    hits: integer('hits').notNull().default(1),
  },
  (table) => [primaryKey({ columns: [table.day, table.path] })],
);
