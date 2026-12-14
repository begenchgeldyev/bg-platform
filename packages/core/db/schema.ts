import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  inet,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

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

export const visits = pgTable(
  'visits',
  {
    id: serial('id').primaryKey(),
    visitedAt: timestamp('visited_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    ip: inet('ip'),
    path: text('path').notNull(),
    referrer: text('referrer'),
    source: text('source').notNull(),
    userAgent: text('user_agent').notNull(),
    language: text('language', { enum: ['en', 'ru'] }).notNull(),
    browser: text('browser').notNull(),
    device: text('device').notNull(),
    country: text('country'),
    city: text('city'),
  },
  (table) => [
    index('visits_journal_order_idx').on(table.visitedAt.desc(), table.id.desc()),
    index('visits_ip_journal_order_idx').on(table.ip, table.visitedAt.desc(), table.id.desc()),
    index('visits_path_idx').using('hash', table.path),
    check('visits_ip_is_host', sql`masklen(${table.ip}) = CASE family(${table.ip}) WHEN 4 THEN 32 ELSE 128 END`),
    check('visits_language_check', sql`${table.language} IN ('en', 'ru')`),
  ],
);

export const visitDailyTotals = pgTable('visit_daily_totals', {
  date: date('date').primaryKey(),
  views: integer('views').notNull(),
  visitors: integer('visitors').notNull(),
  breakdowns: jsonb('breakdowns').notNull(),
});

export const portfolioSegments = pgTable('portfolio_segments', {
  id: serial('id').primaryKey(),
  starts: timestamp('starts', { withTimezone: true }).notNull().unique(),
  lastSeen: timestamp('last_seen', { withTimezone: true }),
  zone: text('zone').notNull(),
  profiles: boolean('profiles').notNull(),
});

export const portfolioEvents = pgTable(
  'portfolio_events',
  {
    profile: text('profile').notNull(),
    id: text('id').notNull(),
    at: timestamp('at', { withTimezone: true }).notNull(),
    kind: text('kind').notNull(),
    path: text('path').notNull(),
    data: jsonb('data').notNull(),
  },
  (t) => [primaryKey({ columns: [t.profile, t.id] }), index('portfolio_time').on(t.at), index('portfolio_profile').on(t.profile, t.at)],
);

export const portfolioCounters = pgTable(
  'portfolio_counters',
  {
    segment: integer('segment').notNull(),
    day: date('day').notNull(),
    path: text('path').notNull(),
    hits: integer('hits').notNull(),
  },
  (t) => [primaryKey({ columns: [t.segment, t.day, t.path] })],
);

export const portfolioDays = pgTable(
  'portfolio_days',
  {
    segment: integer('segment').notNull(),
    day: date('day').notNull(),
    partial: boolean('partial').notNull().default(false),
    totals: jsonb('totals'),
  },
  (t) => [primaryKey({ columns: [t.segment, t.day] })],
);
