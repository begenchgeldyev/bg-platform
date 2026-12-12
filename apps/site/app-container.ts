import { Container, canAccess, db, MetricsRepository, ProjectsRepository, projectAccess, resolveEmail } from '@bg/core';
import { AdminController } from './admin/admin.controller';
import { MetricsController } from './admin/metrics.controller';
import { AskController } from './ask/ask.controller';
import { createAskModel } from './ask/model-config';
import { loadResumeText } from './ask/resume-knowledge';
import { AuthController } from './auth/auth.controller';
import { createContributionsCache, createGitHubContributionsFetcher, GITHUB_USER } from './contributions/contributions';
import { ContributionsController } from './contributions/contributions.controller';
import { createRateLimiter } from './http/rate-limit';
import { ProjectController } from './project/project.controller';

export const container = new Container();

container.registerFactory(ProjectsRepository, () => {
  return new ProjectsRepository(db);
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

container.registerFactory(
  MetricsController,
  () =>
    new MetricsController({
      metrics: new MetricsRepository(db),
      canRead: async (req) => Boolean(resolveEmail(req)) && canAccess(req, { actions: 'read', resource: 'metrics' }),
      rateLimiter: createRateLimiter({ limit: 120, windowMs: 60_000 }),
    }),
);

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
