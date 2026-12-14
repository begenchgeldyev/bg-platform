import {
  Container,
  canAccess,
  db,
  MetricsRepository,
  PortfolioRepository,
  ProjectsRepository,
  projectAccess,
  resolveEmail,
  tomskDay,
  VisitsRepository,
} from '@bg/core';
import { AdminController } from './admin/admin.controller';
import { AdminVisitsController } from './admin/admin-visits.controller';
import { AskController } from './ask/ask.controller';
import { createAskModel } from './ask/model-config';
import { loadResumeText } from './ask/resume-knowledge';
import { AuthController } from './auth/auth.controller';
import { createContributionsCache, createGitHubContributionsFetcher, GITHUB_USER } from './contributions/contributions';
import { ContributionsController } from './contributions/contributions.controller';
import { createRateLimiter } from './http/rate-limit';
import { PantheonApi } from './portfolio/api';
import { Capture, geoEnabled, profilesEnabled } from './portfolio/capture';
import { Operations } from './portfolio/operations';
import { ProjectController } from './project/project.controller';
import { createAnonymousTraffic } from './visits/anonymous-traffic';
import { createGeoIpLookup } from './visits/geo-ip';
import { VisitRecorder } from './visits/visit-recorder';

export function registerVisitRecorder(
  target: Container,
  env: { VISITS_GEOIP_ENABLED?: string },
  geoIp?: Parameters<typeof createGeoIpLookup>[0],
): void {
  const enabled = env.VISITS_GEOIP_ENABLED === '1';
  target.registerFactory(VisitRecorder, (c) => {
    const lookup = enabled ? createGeoIpLookup(geoIp) : undefined;
    return new VisitRecorder(c.resolve(VisitsRepository), lookup);
  });
}

export const container = new Container();
export const trustCaddy = process.env.VISITS_TRUST_CADDY === '1';
export const visitsEnabled = profilesEnabled;

container.registerFactory(ProjectsRepository, () => {
  return new ProjectsRepository(db);
});

container.registerFactory(VisitsRepository, () => new VisitsRepository(db));
container.registerFactory(MetricsRepository, () => new MetricsRepository(db));
export const portfolio = new PortfolioRepository(db);
const zone = process.env.PORTFOLIO_ZONE === 'UTC' ? 'UTC' : 'Asia/Tomsk';
let active: ReturnType<PortfolioRepository['activate']> | undefined;
export function activate() {
  active ??= portfolio.activate(visitsEnabled, zone).catch((error) => {
    active = undefined;
    throw error;
  });
  return active;
}
const gaps = new Map<string, number>();
async function gap(at: number) {
  const day = tomskDay(at, zone);
  if (gaps.has(day)) return;
  gaps.set(day, at);
  await portfolio
    .gap(at)
    .then(() => gaps.set(day, 0))
    .catch(() => console.warn('Activity incomplete'));
}
export async function heartbeat() {
  const segment = await activate();
  await portfolio.heartbeat(segment.id);
  for (const [day, at] of gaps) {
    if (at) await portfolio.gap(at);
    if (day < tomskDay(Date.now() - 86400000, zone)) gaps.delete(day);
    else gaps.set(day, 0);
  }
}
export const anonymousTraffic = createAnonymousTraffic(container.resolve(MetricsRepository), () => new Date(), {
  gap,
  day: (at) => tomskDay(at, zone),
  record: async (path, hits, at) => {
    await activate();
    await portfolio.record(path, hits, at);
  },
});
export const capture = visitsEnabled
  ? new Capture(
      { gap, append: portfolio.append.bind(portfolio), enrich: portfolio.enrich.bind(portfolio) },
      process.env.VISITS_PROFILE_SECRET ?? '',
      geoEnabled ? createGeoIpLookup() : undefined,
      trustCaddy,
      (id) => container.resolve(ProjectsRepository).findById(id),
    )
  : undefined;
const model = createAskModel();
function openOperations() {
  const file = process.env.PANTHEON_JOURNAL;
  if (!file || !process.env.PANTHEON_EVENTS_TOKEN || process.env.PANTHEON_EVENTS_TOKEN.length < 32) return;
  try {
    return new Operations(file);
  } catch {
    console.warn('Operational journal unavailable');
  }
}
const operations = openOperations();
export const pantheon = new PantheonApi(portfolio, operations, model, {
  analytics: process.env.PANTHEON_ANALYTICS_TOKEN,
  'terminal-events': process.env.PANTHEON_EVENTS_TOKEN,
  'model-check': process.env.PANTHEON_CHECK_TOKEN,
});

container.registerFactory(ProjectController, (c) => {
  return new ProjectController(c.resolve(ProjectsRepository), projectAccess);
});

container.registerFactory(AdminController, (c) => {
  return new AdminController({
    projectsRepository: c.resolve(ProjectsRepository),
    projectAccess,
  });
});

container.registerFactory(AdminVisitsController, (c) => {
  return new AdminVisitsController({
    visitsRepository: c.resolve(VisitsRepository),
    metricsRepository: c.resolve(MetricsRepository),
    canReadMetrics: async (req) => Boolean(resolveEmail(req)) && canAccess(req, { actions: 'read', resource: 'metrics' }),
    projectAccess,
    trustCaddy,
    visitsEnabled,
    portfolio,
  });
});

container.registerFactory(AskController, (c) => {
  return new AskController({
    model,
    observe(req, turn) {
      if (turn.outcome !== 'cancelled') operations?.record('visitor', turn.outcome, turn.at);
      capture?.turn(req, turn);
    },
    rateLimiter: createRateLimiter({ limit: 10, windowMs: 10 * 60 * 1000 }),
    loadResumeText,
    listPublicProjects: () => c.resolve(ProjectsRepository).list({ includeHidden: false }),
  });
});

container.registerFactory(ContributionsController, () => {
  return new ContributionsController(
    createContributionsCache({
      fetch: createGitHubContributionsFetcher({ user: GITHUB_USER, token: process.env.GITHUB_TOKEN }),
      ttlMs: 30 * 60 * 1000,
    }),
  );
});

container.registerFactory(AuthController, () => {
  return new AuthController({
    adminSecret: process.env.ADMIN_SECRET,
    rateLimiter: createRateLimiter({ limit: 5, windowMs: 15 * 60 * 1000 }),
    secureCookies: process.env.NODE_ENV === 'production',
  });
});
