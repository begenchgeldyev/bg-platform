import { VisitsRepository } from '@bg/core';
import type { Server } from 'bun';
import { AdminController } from './admin/admin.controller';
import { AdminVisitsController } from './admin/admin-visits.controller';
import { MetricsController } from './admin/metrics.controller';
import { container, trustCaddy, visitsEnabled } from './app-container';
import { AskController } from './ask/ask.controller';
import { AuthController } from './auth/auth.controller';
import { getClientBundle, serveClientBundle } from './client-bundle';
import { ContributionsController } from './contributions/contributions.controller';
import { handleLangRequest } from './lang-route';
import { ProjectController } from './project/project.controller';
import { createSiteFetch } from './site-fetch';
import { startVisitMaintenance } from './visits/visit-maintenance';
import { VisitRecorder } from './visits/visit-recorder';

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

Bun.serve({
  port: PORT,
  routes: Object.assign(
    withPrefix('/api', {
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
      '/views': {
        POST: (req: Request, server: Server<undefined>) => container.resolve(MetricsController).view(req, clientIp(req, server)),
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
        GET: (req: Request) => container.resolve(MetricsController).page(req),
        HEAD: (req: Request) => container.resolve(MetricsController).page(req),
      },
      '/admin': {
        GET: (req: Request) => container.resolve(AdminController).page(req),
      },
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
    visitRecorder: visitsEnabled ? container.resolve(VisitRecorder) : undefined,
    trustCaddy,
    recordPdf: (req, response) => container.resolve(MetricsController).recordPdf(req, response),
  }),
});

startVisitMaintenance(container.resolve(VisitsRepository));
console.log(`Server running at http://localhost:${PORT}`);
