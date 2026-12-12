import { Container, canAccess, db, MetricsRepository, ProjectsRepository, projectAccess, resolveEmail, VisitsRepository } from '@bg/core';
import { AdminController } from './admin/admin.controller';
import { AdminVisitsController } from './admin/admin-visits.controller';
import { MetricsController } from './admin/metrics.controller';
import { AskController } from './ask/ask.controller';
import { createAskModel } from './ask/model-config';
import { loadResumeText } from './ask/resume-knowledge';
import { AuthController } from './auth/auth.controller';
import { createContributionsCache, createGitHubContributionsFetcher, GITHUB_USER } from './contributions/contributions';
import { ContributionsController } from './contributions/contributions.controller';
import { createRateLimiter } from './http/rate-limit';
import { ProjectController } from './project/project.controller';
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
export const visitsEnabled = process.env.VISITS_ENABLED === '1';

container.registerFactory(ProjectsRepository, () => {
  return new ProjectsRepository(db);
});

container.registerFactory(VisitsRepository, () => new VisitsRepository(db));
if (visitsEnabled) registerVisitRecorder(container, { VISITS_GEOIP_ENABLED: process.env.VISITS_GEOIP_ENABLED });

container.registerFactory(ProjectController, (c) => {
  return new ProjectController(c.resolve(ProjectsRepository), projectAccess);
});

container.registerFactory(AdminController, (c) => {
  return new AdminController({
    projectsRepository: c.resolve(ProjectsRepository),
    projectAccess,
  });
});

container.registerFactory(
  MetricsController,
  () =>
    new MetricsController({
      metrics: new MetricsRepository(db),
      canRead: async (req) => Boolean(resolveEmail(req)) && canAccess(req, { actions: 'read', resource: 'metrics' }),
      rateLimiter: createRateLimiter({ limit: 120, windowMs: 60_000 }),
    }),
);

container.registerFactory(AdminVisitsController, (c) => {
  return new AdminVisitsController({
    visitsRepository: c.resolve(VisitsRepository),
    projectAccess,
    trustCaddy,
  });
});

container.registerFactory(AskController, (c) => {
  return new AskController({
    model: createAskModel(),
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
