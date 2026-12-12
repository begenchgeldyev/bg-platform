import { describe, expect, test } from 'bun:test';
import type { Project, ProjectAccess, ProjectInput } from '@bg/core';
import { ProjectController } from './project.controller';
import { PROJECT_LIMITS } from './project-input';

function project(overrides: Partial<Project> = {}): Project {
  return {
    id: 1,
    name: 'Demo',
    description: null,
    content: null,
    image: null,
    isHidden: false,
    tags: [],
    githubUrl: null,
    liveUrl: null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
  };
}

class FakeProjectsRepository {
  calls: string[] = [];
  created: ProjectInput[] = [];
  updates: { id: number; changes: Partial<ProjectInput> }[] = [];

  constructor(private projects: Project[] = []) {}

  async list({ includeHidden }: { includeHidden: boolean }): Promise<Project[]> {
    this.calls.push(`list:${includeHidden}`);
    return includeHidden ? this.projects : this.projects.filter((item) => !item.isHidden);
  }

  async findById(id: number): Promise<Project | null> {
    this.calls.push(`findById:${id}`);
    return this.projects.find((item) => item.id === id) ?? null;
  }

  async create(input: ProjectInput): Promise<Project> {
    this.calls.push('create');
    this.created.push(input);
    const created = project({ ...input, id: this.projects.length + 10 });
    this.projects.push(created);
    return created;
  }

  async updateById(id: number, changes: Partial<ProjectInput>): Promise<Project | null> {
    this.calls.push(`updateById:${id}`);
    this.updates.push({ id, changes });
    const existing = this.projects.find((item) => item.id === id);
    if (!existing) return null;
    Object.assign(existing, changes, { updatedAt: new Date('2026-02-01T00:00:00Z') });
    return existing;
  }

  async deleteById(id: number): Promise<boolean> {
    this.calls.push(`deleteById:${id}`);
    const index = this.projects.findIndex((item) => item.id === id);
    if (index === -1) return false;
    this.projects.splice(index, 1);
    return true;
  }
}

function controller(options: { projects?: Project[]; canEdit?: boolean; access?: ProjectAccess } = {}) {
  const repository = new FakeProjectsRepository(options.projects ?? []);
  const canEditCalls: Request[] = [];
  const canEdit = async (req: Request) => {
    canEditCalls.push(req);
    return options.access ?? (options.canEdit ? 'editor' : 'visitor');
  };
  const subject = new ProjectController(repository, canEdit);

  return { canEditCalls, controller: subject, repository };
}

function jsonWrite(body: unknown, options: { method?: 'POST' | 'PATCH'; id?: number; headers?: Record<string, string> } = {}): Request {
  const { method = 'POST', id, headers = {} } = options;
  return new Request(`http://localhost/api/projects${id === undefined ? '' : `/${id}`}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

function deleteRequest(headers: Record<string, string> = {}, id = 1): Request {
  return new Request(`http://localhost/api/projects/${id}`, { method: 'DELETE', headers });
}

function hxList(): Request {
  return new Request('http://localhost/api/projects', { headers: { 'HX-Request': 'true' } });
}

const HIDDEN = 'Secret Project';

function projectsWithHidden(): Project[] {
  return [project({ id: 1, name: 'Visible Project' }), project({ id: 2, name: HIDDEN, isHidden: true })];
}

describe('ProjectController.get', () => {
  test('hides hidden projects from visitors', async () => {
    const visitor = controller({ projects: projectsWithHidden(), canEdit: false });
    const visitorHtml = await (await visitor.controller.get(hxList())).text();
    expect(visitorHtml).toContain('Visible Project');
    expect(visitorHtml).not.toContain(HIDDEN);

    const owner = controller({ projects: projectsWithHidden(), canEdit: true });
    const ownerHtml = await (await owner.controller.get(hxList())).text();
    expect(ownerHtml).toContain('Visible Project');
    expect(ownerHtml).toContain(HIDDEN);
    expect(ownerHtml).toContain('Hidden');
  });

  test('the JSON list follows the same rule', async () => {
    const visitor = controller({ projects: projectsWithHidden(), canEdit: false });
    const visitorJson = (await (await visitor.controller.get(new Request('http://localhost/api/projects'))).json()) as {
      projects: Project[];
    };
    expect(visitorJson.projects.map((item) => item.name)).toEqual(['Visible Project']);

    const owner = controller({ projects: projectsWithHidden(), canEdit: true });
    const ownerJson = (await (await owner.controller.get(new Request('http://localhost/api/projects'))).json()) as {
      projects: Project[];
    };
    expect(ownerJson.projects.map((item) => item.name)).toEqual(['Visible Project', HIDDEN]);
  });
});

describe('ProjectController.getPageById', () => {
  test.each([
    'visitor',
    'read-only',
    'editor',
  ] as const)('keeps %s project documents session-safe, localized and HEAD-correct', async (access) => {
    const subject = controller({ projects: [project({ content: '<p><strong>Trusted body</strong></p>' })], access });
    const headers = { cookie: 'lang=ru', 'if-none-match': '*' };
    const response = await subject.controller.getPageById(new Request('http://localhost/projects/1', { headers }), 1);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('etag')).toBeNull();
    const html = await response.text();
    expect(html).toContain('<html class="dark" lang="ru">');
    expect(html).toContain('<p><strong>Trusted body</strong></p>');
    expect(html.includes('id="project-upload-trigger"')).toBe(access === 'editor');
    const head = await subject.controller.getPageById(new Request('http://localhost/projects/1', { method: 'HEAD', headers }), 1);
    expect(head.status).toBe(200);
    expect(head.headers.get('cache-control')).toBe('no-store');
    expect(head.headers.get('content-length')).toBe(String(Buffer.byteLength(html)));
    expect(await head.text()).toBe('');
  });

  test.each([
    'visitor',
    'read-only',
    'editor',
  ] as const)('hidden project responses for %s cannot be stored and respect HEAD', async (access) => {
    const subject = controller({ projects: projectsWithHidden(), access });
    const get = await subject.controller.getPageById(new Request('http://localhost/projects/2'), 2);
    expect(get.status).toBe(access === 'editor' ? 200 : 404);
    expect(get.headers.get('cache-control')).toBe('no-store');
    const html = await get.text();
    expect(html.includes(HIDDEN)).toBe(access === 'editor');
    const head = await subject.controller.getPageById(new Request('http://localhost/projects/2', { method: 'HEAD' }), 2);
    expect(head.status).toBe(get.status);
    expect(head.headers.get('cache-control')).toBe('no-store');
    expect(head.headers.get('content-type')).toBe(get.headers.get('content-type'));
    expect(head.headers.get('content-length')).toBe(String(Buffer.byteLength(html)));
    expect(await head.text()).toBe('');
  });

  test('escapes raw ampersands and hostile titles exactly once through the controller', async () => {
    const subject = controller({ projects: [project({ name: 'A & B </title><script>evil()</script>' })] });
    const html = await (await subject.controller.getPageById(new Request('http://localhost/projects/1'), 1)).text();
    expect(html).toContain('<title>a &amp; b &lt;/title&gt;&lt;script&gt;evil()&lt;/script&gt; — begench_geldyev@root:~$</title>');
    expect(html).not.toContain('a &amp;amp; b');
  });

  test.each(['en', 'ru'] as const)('lowercases the tab title but preserves the project heading and stored name (%s)', async (lang) => {
    const item = project({ name: 'MiXeD ПроЕкт ЁЖ' });
    const subject = controller({ projects: [item] });
    const request = new Request('http://localhost/projects/1', { headers: { cookie: `lang=${lang}` } });
    const html = await (await subject.controller.getPageById(request, 1)).text();

    expect(html).toContain('<title>mixed проект ёж — begench_geldyev@root:~$</title>');
    expect(html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/)?.[1]?.trim()).toBe('MiXeD ПроЕкт ЁЖ');
    expect(item.name).toBe('MiXeD ПроЕкт ЁЖ');
    expect(subject.repository.updates).toEqual([]);
  });

  test.each([
    { lang: 'en', canEdit: false },
    { lang: 'ru', canEdit: false },
    { lang: 'en', canEdit: true },
    { lang: 'ru', canEdit: true },
  ])('places a name-only path heading above the back link and grid ($lang, editor=$canEdit)', async ({ lang, canEdit }) => {
    const subject = controller({ projects: [project({ name: 'MiXeD ПроЕкт ЁЖ — v2.0' })], canEdit });
    const html = await (
      await subject.controller.getPageById(new Request('http://localhost/projects/1', { headers: { cookie: `lang=${lang}` } }), 1)
    ).text();
    const main = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/)?.[1] ?? '';
    const header = main.match(/^\s*(<header\b[\s\S]*?<\/header>)/)?.[1] ?? '';
    expect(header).toMatch(/<span aria-hidden="true"><span class="text-primary-container">~\/<\/span>project\/<\/span>/);
    expect(main.match(/<h1\b/g)).toHaveLength(1);
    expect(header.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/)?.[1]).toBe('MiXeD ПроЕкт ЁЖ — v2.0');
    expect(header).toMatch(/<h1\b[^>]*data-project-field="name"[^>]*spellcheck="false"/);
    expect(header).toMatch(/<\/h1>\s*<span\b[^>]*aria-hidden="true"[^>]*><\/span>/);
    expect(header).not.toContain('uppercase');
    expect(main.indexOf('</header>')).toBeLessThan(main.indexOf('href="/projects"'));
    expect(main.indexOf('href="/projects"')).toBeLessThan(main.indexOf('<section'));
    expect(main).not.toContain('[METADATA]');
  });

  test('keeps hostile name text escaped inside the editable heading, not as path markup', async () => {
    const subject = controller({ projects: [project({ name: 'A & B </h1><script>evil()</script> "ЁЖ"' })], canEdit: true });
    const html = await (await subject.controller.getPageById(new Request('http://localhost/projects/1'), 1)).text();
    expect(html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/)?.[1]).toBe('A &amp; B &lt;/h1&gt;&lt;script&gt;evil()&lt;/script&gt; &quot;ЁЖ&quot;');
    expect(html).not.toContain('<script>evil()');
  });

  test("a hidden project's page is 404 for visitors and 200 for the owner", async () => {
    const visitor = controller({ projects: projectsWithHidden(), canEdit: false });
    const notFound = await visitor.controller.getPageById(new Request('http://localhost/projects/2'), 2);
    expect(notFound.status).toBe(404);

    const owner = controller({ projects: projectsWithHidden(), canEdit: true });
    const found = await owner.controller.getPageById(new Request('http://localhost/projects/2'), 2);
    expect(found.status).toBe(200);
  });

  test('a missing project is 404 for everyone', async () => {
    const owner = controller({ projects: projectsWithHidden(), canEdit: true });
    const response = await owner.controller.getPageById(new Request('http://localhost/projects/99'), 99);
    expect(response.status).toBe(404);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const head = await owner.controller.getPageById(new Request('http://localhost/projects/99', { method: 'HEAD' }), 99);
    expect(head.status).toBe(404);
    expect(head.headers.get('content-type')).toBe(response.headers.get('content-type'));
    expect(head.headers.get('content-length')).toBe(String(Buffer.byteLength(await response.text())));
    expect(await head.text()).toBe('');
  });

  test('escapes the project name in the page title', async () => {
    const name = '</title><script>alert(1)</script>';
    const subject = controller({ projects: [project({ id: 1, name })], canEdit: false });
    const html = await (await subject.controller.getPageById(new Request('http://localhost/projects/1'), 1)).text();

    expect(html).toContain('<title>&lt;/title&gt;&lt;script&gt;alert(1)&lt;/script&gt; — begench_geldyev@root:~$</title>');
    expect(html).not.toContain('</title><script>');
    expect(html).not.toContain('<script>alert');
  });

  test.each([false, true])('keeps the Full Brief without card description or tags (editor=%s)', async (canEdit) => {
    const subject = controller({
      projects: [project({ description: 'Card-only description', tags: ['Card-only tag'], content: '<p>Project body</p>' })],
      canEdit,
    });
    const html = await (await subject.controller.getPageById(new Request('http://localhost/projects/1'), 1)).text();
    expect(html).toContain('[FULL_BRIEF]');
    expect(html).toMatch(/data-project-field="content"[^>]*>\s*<p>Project body<\/p>/);
    expect(html).not.toContain('Card-only description');
    expect(html).not.toContain('Card-only tag');
    expect(html).not.toContain('data-project-field="description"');
    expect(html).not.toContain('#descriptionNode');

    const state = html.match(/data-project-mode="([^"]*)"/)?.[1];
    if (canEdit) {
      expect(state).toContain('&quot;name&quot;:&quot;Demo&quot;');
      expect(state).not.toContain('&quot;description&quot;:');
      expect(state).not.toContain('&quot;tags&quot;:');
    } else {
      expect(state).toBeUndefined();
    }
  });
});

describe('ProjectController writes', () => {
  test('read-only sessions cannot write or see hidden projects', async () => {
    const { controller: subject, canEditCalls } = controller({ projects: projectsWithHidden(), access: 'read-only' });
    expect((await subject.post(jsonWrite({ name: 'Demo' }))).status).toBe(403);
    expect((await subject.patch(jsonWrite({ name: 'Demo' }, { method: 'PATCH', id: 1 }), 1)).status).toBe(403);
    expect((await subject.delete(deleteRequest(), 1)).status).toBe(403);
    expect((await subject.getPageById(new Request('http://localhost/projects/2'), 2)).status).toBe(404);
    expect(await (await subject.get(new Request('http://localhost/api/projects'))).json()).toMatchObject({
      projects: [{ name: 'Visible Project' }],
    });
    expect(canEditCalls).toHaveLength(5);
  });

  test('POST and PATCH check rights before media type and do not consume unauthorized bodies', async () => {
    for (const method of ['POST', 'PATCH'] as const) {
      const { controller: subject, repository, canEditCalls } = controller();
      const req = new Request('http://localhost/api/projects/1', { method, headers: { 'Content-Type': 'text/plain' }, body: '{broken' });
      const response = method === 'POST' ? await subject.post(req) : await subject.patch(req, 1);
      expect(response.status).toBe(403);
      expect(req.bodyUsed).toBe(false);
      expect(canEditCalls).toEqual([req]);
      expect(repository.calls).toEqual([]);
    }
  });

  test('POST and PATCH check JSON media type before reading, then reject malformed and oversized bodies', async () => {
    for (const method of ['POST', 'PATCH'] as const) {
      for (const [contentType, body, expectedStatus, error] of [
        ['text/plain', '{broken', 415, 'requests must be JSON'],
        ['application/json', '{broken', 400, 'request body must be JSON'],
        ['application/json', ' '.repeat(PROJECT_LIMITS.maxBodyBytes + 1), 400, 'request is too large'],
      ] as const) {
        const { controller: subject, repository, canEditCalls } = controller({ canEdit: true });
        const req = new Request('http://localhost/api/projects/1', { method, headers: { 'Content-Type': contentType }, body });
        const response = method === 'POST' ? await subject.post(req) : await subject.patch(req, 1);
        expect(response.status).toBe(expectedStatus);
        expect(await response.json()).toEqual({ error });
        if (expectedStatus === 415) expect(req.bodyUsed).toBe(false);
        expect(canEditCalls).toEqual([req]);
        expect(repository.calls).toEqual([]);
      }
    }
  });

  test('refuses writes from visitors', async () => {
    const { controller: subject, repository } = controller({ projects: [project()], canEdit: false });

    const responses = [
      await subject.post(jsonWrite({ name: 'Demo' })),
      await subject.patch(jsonWrite({ name: 'Demo' }, { method: 'PATCH', id: 1 }), 1),
      await subject.delete(deleteRequest(), 1),
    ];

    expect(responses.map((response) => response.status)).toEqual([403, 403, 403]);
    const errors = await Promise.all(responses.map(async (response) => ((await response.json()) as { error: string }).error));
    expect(errors).toEqual(['not allowed', 'not allowed', 'not allowed']);
    expect(repository.calls).toEqual([]);
  });

  test('refuses cross-site writes before anything else', async () => {
    const crossSite = { 'Sec-Fetch-Site': 'cross-site' };
    const { canEditCalls, controller: subject, repository } = controller({ canEdit: true });

    const posted = await subject.post(jsonWrite({ name: 'Demo' }, { headers: crossSite }));
    const patched = await subject.patch(jsonWrite({ name: 'Demo' }, { method: 'PATCH', id: 1, headers: crossSite }), 1);
    const deleted = await subject.delete(deleteRequest(crossSite), 1);

    expect(posted.status).toBe(403);
    expect(patched.status).toBe(403);
    expect(((await posted.json()) as { error: string }).error).toBe('cross-site requests are not allowed');
    expect(deleted.status).toBe(403);
    expect(((await deleted.json()) as { error: string }).error).toBe('cross-site requests are not allowed');
    expect(canEditCalls).toHaveLength(0);
    expect(repository.calls).toEqual([]);
  });

  test('refuses non-JSON writes from the owner', async () => {
    const { controller: subject, repository } = controller({ canEdit: true });
    const response = await subject.post(
      new Request('http://localhost/api/projects', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{}' }),
    );

    expect(response.status).toBe(415);
    expect(repository.calls).toEqual([]);
  });

  test('creates a project from valid input', async () => {
    const { controller: subject, repository } = controller({ canEdit: true });
    const response = await subject.post(jsonWrite({ name: '  Demo  ', tags: [' Go '] }));

    expect(response.status).toBe(201);
    expect(repository.created).toEqual([
      {
        name: 'Demo',
        description: null,
        content: null,
        image: null,
        isHidden: false,
        tags: ['Go'],
        githubUrl: null,
        liveUrl: null,
      },
    ]);
    expect(((await response.json()) as { project: Project }).project.name).toBe('Demo');
  });

  test('rejects invalid input readably', async () => {
    const { controller: subject, repository } = controller({ canEdit: true });
    const response = await subject.post(jsonWrite({}));

    expect(response.status).toBe(400);
    expect(((await response.json()) as { error: string }).error).toBe('name is required');
    expect(repository.calls).toEqual([]);
  });

  test('PATCH changes only the fields it receives', async () => {
    const { controller: subject, repository } = controller({ projects: [project({ tags: ['Go'] })], canEdit: true });
    const response = await subject.patch(
      jsonWrite(
        { name: 'Demo v2', description: 'Updated description', image: '', content: '<p>Body</p>', isHidden: false },
        { method: 'PATCH', id: 1 },
      ),
      1,
    );

    expect(response.status).toBe(200);
    expect(repository.updates).toHaveLength(1);
    expect(repository.updates[0]?.id).toBe(1);
    expect(Object.keys(repository.updates[0]?.changes ?? {}).sort()).toEqual(['content', 'description', 'image', 'isHidden', 'name']);
    expect(repository.updates[0]?.changes).toEqual({
      name: 'Demo v2',
      description: 'Updated description',
      image: null,
      content: '<p>Body</p>',
      isHidden: false,
    });
    const persisted = await repository.findById(1);
    expect(persisted?.name).toBe('Demo v2');
    expect(persisted?.tags).toEqual(['Go']);
  });

  test('a photo over 2 MB is refused and nothing is saved', async () => {
    const { controller: subject, repository } = controller({ projects: [project()], canEdit: true });
    const response = await subject.patch(
      jsonWrite({ image: `data:image/png;base64,${'A'.repeat(2_796_204)}` }, { method: 'PATCH', id: 1 }),
      1,
    );

    expect(response.status).toBe(400);
    expect(((await response.json()) as { error: string }).error).toBe('photo must be 2 MB or smaller');
    expect(repository.updates).toHaveLength(0);
  });

  test('patching or deleting a missing project is 404 project not found', async () => {
    const { controller: subject } = controller({ canEdit: true });

    const patched = await subject.patch(jsonWrite({ name: 'Demo' }, { method: 'PATCH', id: 99 }), 99);
    expect(patched.status).toBe(404);
    expect(((await patched.json()) as { error: string }).error).toBe('project not found');

    const deleted = await subject.delete(deleteRequest({}, 99), 99);
    expect(deleted.status).toBe(404);
    expect(((await deleted.json()) as { error: string }).error).toBe('project not found');
  });

  test('deletes a project', async () => {
    const { controller: subject, repository } = controller({ projects: [project({ id: 1 })], canEdit: true });
    const response = await subject.delete(deleteRequest(), 1);

    expect(response.status).toBe(204);
    expect(await repository.findById(1)).toBeNull();
  });
});

describe('project destination rendering', () => {
  async function detail(item: Project, canEdit = false, lang = 'en') {
    const subject = controller({ projects: [item], canEdit });
    const response = await subject.controller.getPageById(
      new Request('http://localhost/projects/1', { headers: { cookie: `lang=${lang}` } }),
      1,
    );
    return { response, html: await response.text() };
  }

  test('renders both safe links with new-tab protections and escaped href values', async () => {
    const { html } = await detail(project({ githubUrl: 'https://github.com/owner/repo', liveUrl: 'https://example.com/?a="quoted"&b=2' }));
    const main = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/)?.[1] ?? '';
    expect(main).toContain('[Links]');
    expect(main).not.toContain('[METADATA]');
    expect(main).not.toContain('Project ID');
    expect(main).toMatch(/class="[^"]*\bproject-with-sidebar\b/);
    expect(main).toContain('<aside');
    const links = main.match(/<a\b[^>]*target="_blank"[^>]*>[\s\S]*?<\/a>/g) ?? [];
    expect(links).toHaveLength(2);
    for (const link of links) {
      expect(link).toContain('rel="noopener noreferrer"');
      expect(link).toContain('opens in a new tab');
    }
    expect(links.join('')).toContain('href="https://github.com/owner/repo"');
    expect(links.join('')).toContain('href="https://example.com/?a=&quot;quoted&quot;&amp;b=2"');
    expect(links.join('')).toContain('Live app');
  });

  test('escapes the lowercase Project name separately from the heading in the Links panel', async () => {
    const { html } = await detail(project({ name: 'MiXeD & "ЁЖ" <SVG>', githubUrl: 'https://github.com/owner/repo' }));
    const aside = html.match(/<aside\b[\s\S]*?<\/aside>/)?.[0] ?? '';
    expect(aside).toContain('~/mixed &amp; &quot;ёж&quot; &lt;svg&gt;/');
    expect(aside).not.toContain('&amp;amp;');
    expect(aside).not.toContain('<svg>/');
    expect(html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/)?.[1]).toBe('MiXeD &amp; &quot;ЁЖ&quot; &lt;SVG&gt;');
  });

  test.each(['githubUrl', 'liveUrl'] as const)('renders one valid destination independently (%s)', async (field) => {
    const { html } = await detail(project({ [field]: field === 'githubUrl' ? 'https://github.com/owner/repo' : 'http://example.com/app' }));
    const aside = html.match(/<aside\b[\s\S]*?<\/aside>/)?.[0] ?? '';
    expect(aside.match(/target="_blank"/g)).toHaveLength(1);
    expect(aside).toContain('[Links]');
  });

  test.each([
    '%80',
    '%9F',
    '%C2%80',
    '%C2%9F',
  ])('suppresses stored invalid UTF-8 or encoded C1 control %s independently', async (encoded) => {
    for (const field of ['githubUrl', 'liveUrl'] as const) {
      const base = field === 'githubUrl' ? 'https://github.com/owner/repo' : 'https://example.com';
      const other = field === 'githubUrl' ? { liveUrl: 'https://example.com/safe' } : { githubUrl: 'https://github.com/owner/safe' };
      for (const suffix of [`/${encoded}`, `?value=${encoded}`, `#${encoded}`]) {
        const { html } = await detail(project({ ...other, [field]: base + suffix }));
        const aside = html.match(/<aside\b[\s\S]*?<\/aside>/)?.[0] ?? '';
        expect(aside.match(/target="_blank"/g)).toHaveLength(1);
        expect(aside).not.toContain(encoded);
        expect(aside).toContain(Object.values(other)[0] as string);
      }
    }
    const { html } = await detail(
      project({ githubUrl: `https://github.com/owner/repo/${encoded}`, liveUrl: `https://example.com/${encoded}` }),
    );
    expect(html).not.toContain('<aside');
    expect(html).not.toContain('data-project-links');
  });

  test('renders valid encoded Cyrillic URLs unchanged in either language', async () => {
    const encoded = '%D0%9F%D1%80%D0%BE%D0%B5%D0%BA%D1%82';
    const destinations = { githubUrl: `https://github.com/owner/repo/${encoded}`, liveUrl: `https://example.com/${encoded}` };
    for (const lang of ['en', 'ru']) {
      const { html } = await detail(project(destinations), false, lang);
      expect(html).toContain(`href="${destinations.githubUrl}"`);
      expect(html).toContain(`href="${destinations.liveUrl}"`);
    }
  });

  test('omits the public aside and desktop columns when neither destination is valid', async () => {
    for (const destinations of [
      {},
      { githubUrl: 'javascript:alert(1)', liveUrl: 'https://user:password@example.com' },
      { githubUrl: 'https://github.com/owner', liveUrl: 'https://example.com/\nunsafe' },
    ]) {
      const { html } = await detail(project(destinations));
      const main = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/)?.[1] ?? '';
      expect(main).not.toContain('<aside');
      expect(main).not.toContain('data-project-links');
      expect(main).not.toContain('[METADATA]');
      expect(main).not.toContain('project-with-sidebar');
      expect(main).not.toContain('javascript:');
      expect(main).not.toContain('password@example.com');
    }
  });

  test('suppresses unsafe DB values independently, retains owner controls with no links, and localizes labels', async () => {
    const { html } = await detail(project({ githubUrl: 'https://evil.test/owner/repo', liveUrl: 'https://example.com/' }), false, 'ru');
    expect(html).not.toContain('evil.test');
    expect(html).toContain('[Ссылки]');
    expect(html).toContain('Открыть приложение');
    expect(html).toContain('откроется в новой вкладке');
    const { html: owner } = await detail(project(), true);
    expect(owner).toContain('<aside');
    expect(owner).toMatch(/class="[^"]*\bproject-with-sidebar\b/);
    expect(owner).toContain('id="project-upload-trigger"');
    expect(owner).toContain('id="project-visibility-toggle"');
    expect(owner).toMatch(/<div\b[^>]*\bhidden>\s*<img data-project-preview\b/);
    expect(owner).not.toContain('data-project-links');
    expect(owner).not.toContain('[METADATA]');
    const { response, html: hidden } = await detail(project({ isHidden: true, githubUrl: 'https://github.com/owner/repo' }));
    expect(response.status).toBe(404);
    expect(hidden).not.toContain('github.com');
  });
});

describe('project destination persistence', () => {
  test('POST stores trimmed destinations and PATCH preserves omissions then clears fields', async () => {
    const { controller: subject, repository } = controller({ canEdit: true });
    const response = await subject.post(
      jsonWrite({ name: 'Demo', githubUrl: ' https://github.com/owner/repo ', liveUrl: ' https://example.com/ ' }),
    );
    expect(response.status).toBe(201);
    const created = ((await response.json()) as { project: Project }).project;
    expect(repository.created[0]).toMatchObject({ githubUrl: 'https://github.com/owner/repo', liveUrl: 'https://example.com/' });
    await subject.patch(jsonWrite({ name: 'Renamed' }, { method: 'PATCH', id: created.id }), created.id);
    expect(repository.updates[0]?.changes).toEqual({ name: 'Renamed' });
    expect(await repository.findById(created.id)).toMatchObject({
      githubUrl: 'https://github.com/owner/repo',
      liveUrl: 'https://example.com/',
    });
    await subject.patch(jsonWrite({ githubUrl: null, liveUrl: ' ' }, { method: 'PATCH', id: created.id }), created.id);
    expect(await repository.findById(created.id)).toMatchObject({ githubUrl: null, liveUrl: null });
  });

  test('POST and PATCH reject invalid destinations before writing', async () => {
    for (const body of [{ githubUrl: 'https://github.com/owner' }, { liveUrl: 'javascript:alert(1)' }]) {
      const { controller: subject, repository } = controller({ projects: [project()], canEdit: true });
      expect((await subject.post(jsonWrite({ name: 'Demo', ...body }))).status).toBe(400);
      expect((await subject.patch(jsonWrite(body, { method: 'PATCH', id: 1 }), 1)).status).toBe(400);
      expect(repository.calls).toEqual([]);
    }
  });
});

describe('project cards', () => {
  test('hidden owner cards describe their visibility without changing public link names', async () => {
    const subject = controller({ projects: projectsWithHidden(), canEdit: true });
    const html = await (await subject.controller.get(hxList())).text();
    expect(html).toContain('id="project-visibility-2"');
    expect(html).toContain('aria-describedby="project-visibility-2"');
    expect(html).not.toContain('aria-describedby="project-visibility-1"');
    expect(html).toContain('aria-labelledby="project-title-1 project-action-1"');
  });

  test('the empty result can receive retry focus without adding a Tab stop', async () => {
    const html = await (await controller().controller.get(hxList())).text();
    expect(html).toContain('tabindex="-1"');
    expect(html).not.toContain('tabindex="0"');
  });

  test('uses the same semantic cover for 0, 1, 2, 3 and 5 records without ordinal hierarchy', async () => {
    for (const total of [0, 1, 2, 3, 5]) {
      const subject = controller({ projects: Array.from({ length: total }, (_, i) => project({ id: i + 1, name: `Project ${i}` })) });
      const html = await (await subject.controller.get(hxList())).text();
      expect((html.match(/class="project-card"/g) ?? []).length).toBe(total);
      expect((html.match(/class="project-card-link"/g) ?? []).length).toBe(total);
      expect(html).not.toMatch(/col-span-|line-clamp-|min-h-\[|grayscale|opacity-40/);
      if (total === 0) expect(html).toContain('There are no published entries');
    }
  });

  test('escapes complete copy and tags and links only to the real detail route', async () => {
    const description = '<script>unsafe</script> '.repeat(40);
    const subject = controller({ projects: [project({ name: '<Tool "&">', description, tags: ['<svg onload="evil">'] })] });
    const html = await (await subject.controller.get(hxList())).text();
    expect(html).toContain('&lt;Tool &quot;&amp;&quot;&gt;');
    expect(html).toContain(description.trim().replaceAll('<', '&lt;').replaceAll('>', '&gt;'));
    expect(html).toContain('&lt;svg onload=&quot;evil&quot;&gt;');
    expect(html).not.toContain('<script>unsafe');
    expect((html.match(/<a\s/g) ?? []).length).toBe(1);
    expect(html).toContain('href="/projects/1"');
    expect(html).toContain('aria-labelledby="project-title-1 project-action-1"');
    expect(html).not.toContain('github.com');
  });

  test('serves explicit responsive derivatives with a PNG fallback and reserved dimensions', async () => {
    const subject = controller({ projects: [project({ image: '/public/projects/pantheon-pixel.png' })] });
    const html = await (await subject.controller.get(hxList())).text();
    const sizes = 'sizes="(max-width: 639px) 100vw, (max-width: 1023px) 50vw, 384px"';
    expect(html).toContain(`<source type="image/avif" ${sizes} data-srcset="/public/projects/pantheon-pixel-400.avif 400w, `);
    expect(html).toContain(`<source type="image/webp" ${sizes} data-srcset="/public/projects/pantheon-pixel-400.webp 400w, `);
    expect(html).toContain('/public/projects/pantheon-pixel-1200.avif 1200w, /public/projects/pantheon-pixel-1448.avif 1448w"');
    expect(html).toContain('<picture>');
    expect(html).toContain(' data-src="/public/projects/pantheon-pixel.png"');
    expect(html).toContain('data-project-motion="/public/projects/pantheon-pixel-motion-480.webp"');
    expect(html).not.toContain('pantheon-wide');
    expect(html).not.toContain('data-project-motion-toggle');
    expect(html).not.toMatch(/\ssrc(?:set)?\s*=/);
    expect(html).toContain('width="1448" height="1086"');
    expect(html).toContain('loading="lazy"');
    expect(html).toContain('decoding="async"');
    expect(html).toContain('alt=""');
    const other = controller({ projects: [project({ image: '/public/custom.png' })] });
    const custom = await (await other.controller.get(hxList())).text();
    expect(custom).toContain('<picture>');
    expect(custom).toContain(' data-src="/public/custom.png"');
    expect(custom).not.toMatch(/<source/);
    expect(custom).not.toContain('data-project-motion');
    expect(custom).not.toMatch(/\ssrc(?:set)?\s*=/);
  });

  test('missing or unsafe image URLs keep a useful fallback, never an empty or executable image', async () => {
    for (const image of [null, '', '  ', 'javascript:alert(1)', 'data:image/svg+xml,<svg onload="evil"/>']) {
      const subject = controller({ projects: [project({ image })] });
      const html = await (await subject.controller.get(hxList())).text();
      expect(html).toContain('project-cover-fallback');
      expect(html).not.toContain('material-symbols-outlined');
      expect(html).not.toContain('<img');
      expect(html).toContain('No short description provided.');
    }
  });

  test('escapes an image attribute without turning stored quotes into handlers', async () => {
    const subject = controller({ projects: [project({ image: '/public/image.png" onerror="alert(1)' })] });
    const html = await (await subject.controller.get(hxList())).text();
    expect(html).toContain('data-src="/public/image.png&quot; onerror=&quot;alert(1)"');
    expect(html).not.toContain(' onerror="');
  });

  test('localizes the action and empty state without translating stored project facts', async () => {
    const request = new Request('http://localhost/api/projects', { headers: { 'HX-Request': 'true', cookie: 'lang=ru' } });
    const subject = controller({ projects: [project({ name: 'Pantheon' })] });
    const html = await (await subject.controller.get(request)).text();
    expect(html).toContain('Открыть проект');
    expect(html).toContain('Pantheon');
    const empty = await (await controller().controller.get(request)).text();
    expect(empty).toContain('Пока нет опубликованных проектов');
  });

  test('detail content keeps supplied source links without deriving destinations from the Full Brief', async () => {
    const item = project({ content: '<p><a href="https://github.com/begenchgeldyev/pantheon">Source</a></p>' });
    const req = new Request('http://localhost/projects/1');
    const visitor = await (await controller({ projects: [item] }).controller.getPageById(req, 1)).text();
    expect(visitor).toContain('href="https://github.com/begenchgeldyev/pantheon"');
    expect(visitor).not.toContain('data-project-links');
    expect(visitor).not.toContain('<aside');
    expect(visitor).not.toContain('id="project-upload-trigger"');
    const owner = await (await controller({ projects: [item], canEdit: true }).controller.getPageById(req, 1)).text();
    expect(owner).toContain('id="project-upload-trigger"');
    expect(owner).not.toContain('data-project-links');
  });

  test('cards show tags without a project icon', async () => {
    const { controller: subject } = controller({
      projects: [project({ id: 1, name: 'Tool', tags: ['Go'] })],
    });
    const html = await (await subject.get(hxList())).text();
    expect(html).toContain('>Go<');
    expect(html).not.toContain('material-symbols-outlined');
  });
});

describe('project detail artwork', () => {
  test.each([
    { name: 'pantheon', lang: 'en' },
    { name: 'bg-platform', lang: 'ru' },
    { name: 'interpreter', lang: 'en' },
  ])('loads the wide $name static asset eagerly and supplies its autoplay URL without a motion control', async ({ name, lang }) => {
    const base = `/public/projects/${name}`;
    const subject = controller({ projects: [project({ image: `${base}-pixel.png` })] });
    const request = new Request('http://localhost/projects/1', { headers: { cookie: `lang=${lang}` } });
    const html = await (await subject.controller.getPageById(request, 1)).text();
    const main = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/)?.[1] ?? '';
    const preview = main.match(/<div\b[^>]*>\s*<picture>\s*(<img\b[^>]*data-project-preview[^>]*>)\s*<\/picture>\s*<\/div>/)?.[1] ?? '';
    expect(preview).toContain(`src="${base}-wide.webp"`);
    expect(preview).toContain(`data-project-motion="${base}-wide-motion.webp"`);
    expect(preview).toContain('fetchpriority="high"');
    expect(preview).toContain('decoding="async"');
    expect(preview).toContain('width="1440" height="720"');
    expect(preview).not.toContain('loading="lazy"');
    expect(main).not.toContain(`${base}-pixel`);
    expect(main).not.toContain('<source');
    expect(html).toContain('/public/projects-motion.js');
    expect(html).not.toContain('project-motion-toggle');
  });

  test('leaves the editor preview on the original asset without motion', async () => {
    const image = '/public/projects/interpreter-pixel.png';
    const subject = controller({ projects: [project({ image })], canEdit: true });
    const html = await (await subject.controller.getPageById(new Request('http://localhost/projects/1'), 1)).text();
    const preview = html.match(/<img\b[^>]*data-project-preview[^>]*>/)?.[0] ?? '';
    expect(preview).toContain(`src="${image}"`);
    expect(preview).toContain('width="1448" height="1086"');
    expect(html).not.toContain('<source');
    expect(html).not.toContain('data-project-motion=');
    expect(html).not.toContain('data-project-motion-toggle');
    expect(html).toContain('data-admin-editable="image"');
  });

  test('serves the same wide detail artwork to read-only sessions and visitors', async () => {
    const projects = [project({ image: '/public/projects/interpreter-pixel.png' })];
    const req = new Request('http://localhost/projects/1');
    const visitor = await (await controller({ projects }).controller.getPageById(req, 1)).text();
    const readOnly = await (await controller({ projects, access: 'read-only' }).controller.getPageById(req, 1)).text();
    expect(readOnly).toBe(visitor);
    expect(readOnly).toContain('data-project-motion="/public/projects/interpreter-wide-motion.webp"');
    expect(readOnly).not.toContain('data-project-motion-toggle');
  });

  test.each([false, true])('keeps custom detail previews unenhanced and escaped (editor=%s)', async (canEdit) => {
    const image = '/public/image.png" onerror="alert(1)';
    const subject = controller({ projects: [project({ image })], canEdit });
    const html = await (await subject.controller.getPageById(new Request('http://localhost/projects/1'), 1)).text();
    const preview = html.match(/<img\b[^>]*data-project-preview[^>]*>/)?.[0] ?? '';
    expect(preview).toContain('src="/public/image.png&quot; onerror=&quot;alert(1)"');
    expect(preview).not.toContain(' onerror="');
    expect(preview).not.toContain(' width=');
    expect(preview).not.toContain(' height=');
    expect(html).not.toContain('<source');
    expect(html).not.toContain('data-project-motion=');
    expect(html).not.toContain('data-project-motion-toggle');
  });

  test('keeps a stored image upload intact in the editor preview and state', async () => {
    const image = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
    const subject = controller({ projects: [project({ image })], canEdit: true });
    const html = await (await subject.controller.getPageById(new Request('http://localhost/projects/1'), 1)).text();
    const preview = html.match(/<img\b[^>]*data-project-preview[^>]*>/)?.[0] ?? '';
    expect(preview).toContain(`src="${image}"`);
    expect(preview).not.toContain('data-project-motion');
    expect(html).toContain(`&quot;image&quot;:&quot;${image}&quot;`);
  });
});
