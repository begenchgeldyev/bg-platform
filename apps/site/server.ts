import { VisitsRepository } from '@bg/core';
import type { Server } from 'bun';
import { AdminController } from './admin/admin.controller';
import { AdminVisitsController } from './admin/admin-visits.controller';
import { activate, anonymousTraffic, capture, container, heartbeat, pantheon, portfolio, trustCaddy } from './app-container';
import { AskController } from './ask/ask.controller';
import { AuthController } from './auth/auth.controller';
import { getClientBundle, serveClientBundle } from './client-bundle';
import { ContributionsController } from './contributions/contributions.controller';
import { handleLangRequest } from './lang-route';
import { ProjectController } from './project/project.controller';
import { createSiteFetch, redirectLegacyMetrics } from './site-fetch';
import { startVisitMaintenance } from './visits/visit-maintenance';

const PORT = Number(process.env.PORT) || 8613;
// A model can stay silent for longer than Bun's default 10 s idle timeout before its first token.
const ASK_IDLE_TIMEOUT_SECONDS = 60;
const askChatBundle = await getClientBundle();

function withPrefix<T>(prefix: string, routes: Record<string, T>): Record<string, T> {
  return Object.fromEntries(Object.entries(routes).map(([path, handler]) => [`${prefix}${path}`, handler]));
}

function clientIp(req: Request, server: Server<undefined>): string {
  const forwarded = req.headers.get('x-forwarded-for')?.split(',').at(-1)?.trim();
  return forwarded || server.requestIP(req)?.address || 'unknown';
}

void activate().catch(() => console.warn('Portfolio measurements unavailable'));
setInterval(() => void heartbeat().catch(() => console.warn('Portfolio heartbeat unavailable')), 60000).unref();
Bun.serve({
  port: PORT,
  hostname: process.env.SITE_BIND_HOST,
  routes: Object.assign(
    withPrefix('/api', {
      '/activity': {
        POST: (req: Request, server: Server<undefined>) =>
          capture?.ingest(req, trustCaddy ? req.headers.get('x-forwarded-for') : (server.requestIP(req)?.address ?? null)) ??
          new Response(null, { status: 204 }),
      },
      '/pantheon/analytics': { POST: (req: Request) => pantheon.handle('analytics', req) },
      '/pantheon/model-check': {
        POST: (req: Request, server: Server<undefined>) => {
          server.timeout(req, 60);
          return pantheon.handle('model-check', req);
        },
      },
      '/pantheon/terminal-events': {
        GET: (req: Request, server: Server<undefined>) => {
          server.timeout(req, 30);
          return pantheon.handle('terminal-events', req);
        },
      },
      '/version': () => Response.json({ sha: process.env.GIT_SHA ?? 'unknown' }),
      '/title': () => {
        const title = ['Javascript Ninja', 'VIM enjoyer', 'Software Engineer', 'Fullstack Developer'];
        const randomTitleIndex = Math.floor(Math.random() * title.length);
        const randomTitle = title.at(randomTitleIndex);
        return Response.json({ title: randomTitle });
      },
      '/projects': {
        GET: (req: Request) => container.resolve(ProjectController).get(req),
        POST: (req: Request) => container.resolve(ProjectController).post(req),
      },
      '/contributions': {
        GET: (req: Request) => container.resolve(ContributionsController).get(req),
      },
      '/auth/login': {
        POST: (req: Request, server: Server<undefined>) => container.resolve(AuthController).login(req, clientIp(req, server)),
      },
      '/lang': {
        POST: (req: Request) => handleLangRequest(req),
      },
      '/ask': {
        POST: (req: Request, server: Server<undefined>) => {
          server.timeout(req, ASK_IDLE_TIMEOUT_SECONDS);
          return container.resolve(AskController).handle(req, clientIp(req, server));
        },
      },
      '/auth/logout': {
        POST: (req: Request) => container.resolve(AuthController).logout(req),
      },
    }),
    {
      '/assets/ask-chat.js': (req: Request) => serveClientBundle(req, askChatBundle),
      '/admin/metrics': {
        GET: redirectLegacyMetrics,
        HEAD: redirectLegacyMetrics,
      },
      '/admin': {
        GET: (req: Request) => container.resolve(AdminController).page(req),
      },
      '/admin/visits/report': { POST: (req: Request) => container.resolve(AdminVisitsController).report(req) },
      '/admin/visits': {
        GET: (req: Request) => container.resolve(AdminVisitsController).page(req),
        HEAD: (req: Request) => container.resolve(AdminVisitsController).page(req),
        POST: (req: Request) => container.resolve(AdminVisitsController).journal(req),
      },
    },
  ),

  fetch: createSiteFetch({
    projects: () => container.resolve(ProjectController),
    askChatBundle,
    anonymousTraffic,
    capture,
    trustCaddy,
  }),
});

startVisitMaintenance(container.resolve(VisitsRepository));
startVisitMaintenance(portfolio);
console.log(`Server running at http://localhost:${PORT}`);
