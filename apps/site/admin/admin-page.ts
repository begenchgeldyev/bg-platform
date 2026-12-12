import type { ProjectAccess } from '@bg/core';
import { renderComponentTemplate, renderDynamicPage } from '../site';

function renderUnauthorized(): string {
  return `<main class="max-w-xl mx-auto px-6 py-24 min-h-[60vh] flex flex-col justify-center">
  <div class="border border-outline-variant/50 bg-surface-container-lowest/80 p-8 md:p-10 text-center space-y-6">
    <div class="w-12 h-12 mx-auto bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400">
      <span class="material-symbols-outlined text-2xl" aria-hidden="true">lock</span>
    </div>
    <div class="space-y-2">
      <div class="font-mono text-xs uppercase tracking-[0.2em] text-outline">[ACCESS RESTRICTED]</div>
      <p class="font-mono text-sm text-on-surface leading-relaxed">
        You're logged in, but this account can't edit projects yet.
      </p>
    </div>
    <div id="admin-unauthorized-status" role="alert" class="hidden border border-error/50 bg-error-container/20 text-error font-mono text-xs p-3 leading-normal"></div>
    <div>
      <button
        id="admin-unauthorized-logout"
        type="button"
        class="border border-outline-variant/60 bg-surface hover:border-outline hover:text-white px-6 py-2.5 font-mono text-xs uppercase tracking-[0.2em] text-on-surface transition-colors cursor-pointer">
        [LOG OUT]
      </button>
    </div>
  </div>
</main>
<script>
  (() => {
    const btn = document.getElementById('admin-unauthorized-logout');
    const statusEl = document.getElementById('admin-unauthorized-status');
    if (!btn) return;
    const doLogout = async () => {
      btn.disabled = true;
      if (statusEl) {
        statusEl.classList.add('hidden');
        statusEl.textContent = '';
      }
      try {
        const res = await fetch('/api/auth/logout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        });
        if (res.ok) {
          window.location.reload();
          return;
        }
        const data = await res.json().catch(() => ({}));
        if (statusEl) {
          statusEl.textContent = data.error || 'Failed to log out';
          statusEl.classList.remove('hidden');
        }
      } catch (_err) {
        if (statusEl) {
          statusEl.textContent = 'Network error while logging out';
          statusEl.classList.remove('hidden');
        }
      } finally {
        btn.disabled = false;
      }
    };
    btn.addEventListener('mousedown', (e) => {
      if (e.button === 0) {
        e.preventDefault();
        doLogout();
      }
    });
    // Native buttons fire a click (detail 0) for Enter, Space, screen readers and
    // synthetic activations; the pointer click reports a click count, so skip it.
    btn.addEventListener('click', (e) => {
      if (e.detail === 0) {
        doLogout();
      }
    });
  })();
</script>`;
}

export function renderAdminPage(req: Request, contentHtml: string, title = 'ADMIN — BEGENCH_GELDYEV@ROOT:~$') {
  return renderDynamicPage(req, { page: 'admin', title, contentHtml });
}

export async function renderAdminAccess(req: Request, access: Exclude<ProjectAccess, 'editor'>) {
  return renderAdminPage(req, access === 'visitor' ? await renderComponentTemplate('admin/login.html') : renderUnauthorized());
}

export function renderAdminHeader(section: 'Projects' | 'Visits') {
  const links = (['Projects', 'Visits'] as const)
    .map((label) => {
      const active = label === section;
      return `<a href="${label === 'Visits' ? '/admin/visits' : '/admin'}" ${active ? 'aria-current="page"' : ''} class="inline-flex min-h-11 items-center border-b-2 text-[15px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 ${active ? 'border-primary-container font-bold text-on-surface' : 'border-transparent text-on-surface-variant hover:text-white'}">${label}</a>`;
    })
    .join('');
  return renderComponentTemplate('admin/navigation.html', { links, prompt: section === 'Visits' ? 'VISITS' : 'PROJECT_ADMIN' });
}
