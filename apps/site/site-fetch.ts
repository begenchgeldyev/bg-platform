import { type ClientBundle, serveClientBundle } from './client-bundle';
import { resolveLang } from './i18n';
import type { ProjectController } from './project/project.controller';
import { renderPage, servePublicAsset } from './site';
import type { VisitRecorder } from './visits/visit-recorder';

type SiteFetchDependencies = {
  projects: () => Pick<ProjectController, 'getPageById' | 'patch' | 'delete'>;
  askChatBundle: ClientBundle | null;
  visitRecorder?: Pick<VisitRecorder, 'observe'>;
  trustCaddy: boolean;
  recordPdf?: (req: Request, response: Response) => void;
};

type RequestPeer = { requestIP(req: Request): { address: string } | null };

export function createSiteFetch({ projects, askChatBundle, visitRecorder, trustCaddy, recordPdf }: SiteFetchDependencies) {
  function observePage(req: Request, response: Response, server: RequestPeer): Response {
    if (!visitRecorder) return response;
    try {
      const peerIp = trustCaddy ? req.headers.get('x-forwarded-for') : (server.requestIP(req)?.address ?? null);
      visitRecorder.observe(req, response, peerIp);
    } catch {
      console.warn('Visits: observation failed');
    }
    return response;
  }

  return async function fetch(req: Request, server: RequestPeer): Promise<Response> {
    const { pathname } = new URL(req.url);

    if (pathname.startsWith('/public/')) {
      const asset = await servePublicAsset(pathname, req);
      if (asset.headers.get('content-type') === 'application/pdf') recordPdf?.(req, asset);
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
      const page = await projects().getPageById(req, Number(projectDetailMatch[1]));
      return observePage(req, page, server);
    }

    const page = await renderPage(pathname, resolveLang(req), req);
    if (page) {
      return observePage(req, page, server);
    }

    return new Response('Not Found', { status: 404 });
  };
}
