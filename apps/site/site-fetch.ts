import { sessionEmail } from '@bg/core';
import { type ClientBundle, serveClientBundle } from './client-bundle';
import { resolveLang } from './i18n';
import { type Capture, clearProfile } from './portfolio/capture';
import type { ProjectController } from './project/project.controller';
import { renderPage, servePublicAsset } from './site';
import { BOT, type createAnonymousTraffic, eligiblePageView, isResumePdfView } from './visits/anonymous-traffic';
import type { VisitRecorder } from './visits/visit-recorder';

type SiteFetchDependencies = {
  projects: () => Pick<ProjectController, 'getPageById' | 'patch' | 'delete'>;
  askChatBundle: ClientBundle | null;
  anonymousTraffic: ReturnType<typeof createAnonymousTraffic>;
  capture?: Capture;
  visitRecorder?: Pick<VisitRecorder, 'recordPage'>;
  trustCaddy: boolean;
};

type RequestPeer = { requestIP(req: Request): { address: string } | null };

export function redirectLegacyMetrics(req: Request): Response {
  const days = new URL(req.url).searchParams.get('days');
  return new Response(null, {
    status: 303,
    headers: {
      Location: days === '30' ? '/admin/visits?days=30' : '/admin/visits',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex',
    },
  });
}

export function createSiteFetch({ projects, askChatBundle, anonymousTraffic, capture, visitRecorder, trustCaddy }: SiteFetchDependencies) {
  function observePage(req: Request, response: Response, server: RequestPeer, path: string, aggregatePath = path): Response {
    try {
      const page = eligiblePageView(req, response, path);
      if (!page) return response;
      if (path === '/privacy') return response;
      anonymousTraffic.record(aggregatePath);
      if (capture)
        capture.page(
          req,
          response,
          aggregatePath,
          trustCaddy ? req.headers.get('x-forwarded-for') : (server.requestIP(req)?.address ?? null),
        );
      else clearProfile(req, response);
      if (capture || !visitRecorder) return response;
      const peerIp = trustCaddy ? req.headers.get('x-forwarded-for') : (server.requestIP(req)?.address ?? null);
      visitRecorder.recordPage(req, page, peerIp);
    } catch {
      console.warn('Visits: observation failed');
    }
    return response;
  }

  return async function fetch(req: Request, server: RequestPeer): Promise<Response> {
    const { pathname } = new URL(req.url);

    if (pathname.startsWith('/public/')) {
      const asset = await servePublicAsset(pathname, req);
      if (isResumePdfView(req, asset, pathname) && !sessionEmail(req) && !BOT.test(req.headers.get('user-agent') ?? '')) {
        anonymousTraffic.record('/resume.pdf');
        capture?.pdf(req);
      }
      return asset;
    }

    if (pathname.startsWith('/assets/ask-chat.')) {
      return serveClientBundle(req, askChatBundle);
    }

    const projectApiMatch = pathname.match(/^\/api\/projects\/(\d+)$/);
    if (projectApiMatch) {
      const projectId = Number(projectApiMatch[1]);
      if (req.method === 'PATCH') {
        return projects().patch(req, projectId);
      }

      if (req.method === 'DELETE') {
        return projects().delete(req, projectId);
      }
    }

    const projectDetailMatch = pathname.match(/^\/projects\/(\d+)$/);
    if (projectDetailMatch) {
      const projectId = Number(projectDetailMatch[1]);
      const page = await projects().getPageById(req, projectId);
      return observePage(req, page, server, pathname, `/projects/${projectId}`);
    }

    const page = await renderPage(pathname, resolveLang(req), req);
    if (page) {
      return observePage(req, page, server, pathname);
    }

    return new Response('Not Found', { status: 404 });
  };
}
