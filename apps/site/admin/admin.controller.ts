import { Injectable, type ProjectAccessResolver, type ProjectsRepository } from '@bg/core';
import { BRIEF_CLASSES } from '../project/brief';
import { PROJECT_LIMITS } from '../project/project-input';
import { renderComponentTemplate } from '../site';
import { renderAdminAccess, renderAdminHeader, renderAdminPage } from './admin-page';

export interface AdminControllerDeps {
  projectsRepository: Pick<ProjectsRepository, 'list'>;
  projectAccess: ProjectAccessResolver;
}

@Injectable()
export class AdminController {
  private readonly projectsRepository: AdminControllerDeps['projectsRepository'];
  private readonly projectAccess: ProjectAccessResolver;

  constructor(deps: AdminControllerDeps) {
    this.projectsRepository = deps.projectsRepository;
    this.projectAccess = deps.projectAccess;
  }

  async page(req: Request): Promise<Response> {
    const access = await this.projectAccess(req);

    if (access !== 'editor') return renderAdminAccess(req, access);

    const projects = await this.projectsRepository.list({ includeHidden: true });
    const serializedProjects = JSON.stringify(projects).replaceAll('<', '\\u003c');
    const serializedLimits = JSON.stringify({
      maxNameChars: PROJECT_LIMITS.maxNameChars,
      maxDescriptionChars: PROJECT_LIMITS.maxDescriptionChars,
      maxImageBytes: PROJECT_LIMITS.maxImageBytes,
      maxUrlChars: PROJECT_LIMITS.maxUrlChars,
    }).replaceAll('<', '\\u003c');
    const maxImageMb = Math.round(PROJECT_LIMITS.maxImageBytes / (1024 * 1024));
    const script = await renderComponentTemplate('admin/script.html');
    const content = await renderComponentTemplate('admin/page.html', {
      briefClasses: BRIEF_CLASSES,
      emptyBrief: await renderComponentTemplate('projects/content-empty.html'),
      header: await renderAdminHeader('Projects'),
      projectsJson: serializedProjects,
      limitsJson: serializedLimits,
      maxDescriptionChars: String(PROJECT_LIMITS.maxDescriptionChars),
      maxImageMb: String(maxImageMb),
      maxNameChars: String(PROJECT_LIMITS.maxNameChars),
      maxUrlChars: String(PROJECT_LIMITS.maxUrlChars),
      script,
    });

    return renderAdminPage(req, content);
  }
}
