(() => {
  const board = document.getElementById('portfolio-reports');
  if (!board) return;
  const form = board.querySelector('form'),
    output = board.querySelector('[data-output]'),
    feedback = board.querySelector('[data-feedback]');
  const date = (value) => new Date(value).toLocaleString('en-GB', { timeZone: 'Asia/Tomsk' });
  function add(root, tag, text) {
    const el = document.createElement(tag);
    if (text !== undefined) el.textContent = text;
    root.append(el);
    return el;
  }
  function bind(button, fn) {
    button.addEventListener('mousedown', (e) => {
      if (e.button === 0) {
        e.preventDefault();
        fn();
      }
    });
    button.addEventListener('click', (e) => {
      e.preventDefault();
      if (!e.detail) fn();
    });
  }
  function button(root, label, fn) {
    const btn = add(root, 'button', label);
    btn.type = 'button';
    bind(btn, fn);
  }
  const seconds = (ms) => (ms == null ? '—' : `${Math.round(ms / 1000)} s`);
  function group(title) {
    const section = add(output, 'section');
    add(section, 'h3', title);
    return section;
  }
  function ranked(title, items) {
    if (!items?.length) return;
    const list = add(group(title), 'ol');
    for (const { label, count } of items.slice(0, 20)) {
      const row = add(list, 'li');
      add(row, 'span', label);
      add(row, 'b', count);
    }
  }
  function summary(r) {
    const stats = add(output, 'dl');
    stats.className = 'visit-totals';
    const a = r.observed;
    for (const [label, value] of [
      ['Page views', r.views],
      ['PDF requests', r.pdf],
      ['Est. visitors', r.visitors],
      ['Returning', r.visitors == null ? null : a?.returning],
      ['Avg. active time', seconds(a?.meanMs)],
      ['Questions', a?.questions],
    ]) {
      const card = add(stats, 'div');
      add(card, 'dt', label);
      add(card, 'dd', value ?? '—');
    }
    if (r.coverage.partial || r.coverage.truncated || r.coverage.expired)
      add(output, 'p', 'Partial coverage. Counts reflect available data. A dash means unavailable.');
    if (r.visitors == null && a)
      add(
        output,
        'p',
        `Observed from ${date(r.coverage.since)} in available records · ${a.visitors} distinct profiles. Full-period estimate unavailable.`,
      );
    if (!r.coverage.enabled) add(output, 'p', 'Detailed collection was unavailable for some or all of this period.');
    for (const segment of r.utc ?? [])
      add(
        output,
        'p',
        `UTC ${segment.day} #${segment.segment} · ${new Date(segment.start).toISOString()} – ${new Date(segment.end).toISOString()} · ${segment.bucketViews ?? '—'} views · ${segment.bucketPdf ?? '—'} PDF requests${segment.partial ? ' · partial' : ''}${segment.included ? '' : ' · requested portion unavailable'}`,
      );
    if (r.unattributedPdf != null) add(output, 'p', `PDF requests without a linked visit · ${r.unattributedPdf}`);
    if (a)
      add(
        output,
        'p',
        `${a.periods} browsing periods · ${a.measured} timed · ${a.online} seen in the last five minutes of the selected range`,
      );
    ranked(
      'Pages by views',
      r.ranking.map((p) => ({ label: p.name, count: p.views })),
    );
    ranked(
      'Project visitors who opened GitHub',
      a?.pages
        .filter((p) => p.path.startsWith('/projects/') && p.visitors)
        .map((p) => ({ label: p.path, count: `${p.github} / ${p.visitors} · ${(100 * p.githubRate).toFixed(1)}%` })),
    );
    ranked('Links', a?.links);
    ranked('Traffic sources', a?.sources);
    ranked('PDF requests by source', a?.downloads);
    ranked('Countries', a?.countries);
    ranked('Devices', a?.devices);
    ranked('Actions', a?.actions);
    ranked(
      'Time per page',
      a?.pages.map((p) => ({ label: p.path, count: seconds(p.meanMs) })),
    );
    if (r.daily.length) {
      const days = group('Closed days');
      for (const row of r.daily)
        add(
          days,
          'p',
          `${row.day} · ${row.totals?.visitors ?? '—'} visitors · ${row.totals?.questions ?? '—'} questions${row.partial ? ' · partial' : ''}`,
        );
    }
  }
  let serial = 0,
    previous;
  function profiles(r, q) {
    previous = q;
    const filters = add(output, 'form');
    filters.method = 'post';
    for (const key of ['ip', 'path']) {
      const field = add(add(filters, 'label', key === 'ip' ? 'Exact IP address' : 'Page path'), 'input');
      field.name = key;
      field.value = q[key] ?? '';
    }
    const apply = () =>
      load({ ...q, page: 1, ip: filters.elements.ip.value.trim() || undefined, path: filters.elements.path.value.trim() || undefined });
    button(filters, 'Filter', apply);
    filters.onsubmit = (e) => {
      e.preventDefault();
      apply();
    };
    for (const row of r.rows) {
      const card = add(output, 'article');
      button(card, `Visitor ${row.profile.slice(0, 10)}`, () => load({ report: 'timeline', profile: row.profile, from: q.from, to: q.to }));
      add(
        card,
        'p',
        [row.location, row.device, `${date(row.first)} – ${date(row.last)}`, `${row.views} views`, `${row.questions} questions`]
          .filter(Boolean)
          .join(' · '),
      );
    }
  }
  function timeline(r, q) {
    button(output, '← Visitor profiles', () => load(previous));
    const list = group(`Visitor ${q.profile.slice(0, 10)}`);
    const conversations = new Map();
    let last;
    for (const e of r.rows) {
      const start = e.kind === 'time' ? e.at - e.ms : e.at;
      if (last === undefined || start - last >= 1800000)
        add(list, 'h4', `${last === undefined ? 'Activity from' : 'New period at'} ${date(start)}`);
      last = Math.max(last ?? 0, e.at);
      const card = add(list, 'article');
      add(card, 'strong', `${date(start)} · ${e.path}`);
      if (e.kind === 'turn') {
        add(card, 'p', `Conversation ${e.conversation} · ${e.outcome}`);
        let group = conversations.get(e.conversation);
        if (!group) {
          group = add(output, 'details');
          add(group, 'summary', `Conversation ${e.conversation} · this page`);
          conversations.set(e.conversation, group);
        }
        const entry = add(group, 'article');
        add(entry, 'strong', `${date(e.at)} · ${e.outcome}`);
        add(entry, 'p', `> ${e.question}`);
        if (e.answer) add(entry, 'p', e.answer);
        button(card, 'Read conversation', () => {
          group.open = true;
          group.querySelector('summary').focus();
        });
      } else if (e.kind === 'view') {
        add(card, 'p', [e.ip, e.city, e.country, e.device, e.browser, e.language, e.source].filter(Boolean).join(' · '));
        add(card, 'p', e.userAgent);
      } else add(card, 'p', [e.control || e.kind, e.destination, e.ms && seconds(e.ms)].filter(Boolean).join(' · '));
    }
  }
  async function load(query) {
    const request = ++serial;
    output.replaceChildren();
    feedback.textContent = 'Loading…';
    try {
      const response = await fetch('/admin/visits/report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(query),
        cache: 'no-store',
      });
      if (!response.ok) throw Error();
      const result = await response.json();
      if (serial !== request) return;
      feedback.textContent = '';
      if (result.report === 'summary') return summary(result);
      if (result.report === 'profiles') profiles(result, query);
      else timeline(result, query);
      if (!result.rows.length)
        add(output, 'p', result.expired ? 'Details outside the last 30 days have expired.' : 'No matching activity.');
      const nav = add(output, 'nav');
      const page = query.page ?? 1;
      if (page > 1) button(nav, 'Previous', () => load({ ...query, page: page - 1 }));
      if (result.more) button(nav, 'Next', () => load({ ...query, page: page + 1 }));
      const target = output.querySelector('button');
      target?.focus({ preventScroll: true });
    } catch {
      if (serial === request) feedback.textContent = 'Report unavailable. Check the dates and try again.';
    }
  }
  function show(report) {
    if (form.reportValidity()) load({ report, from: form.elements.from.value, to: form.elements.to.value });
  }
  form.onsubmit = (e) => {
    e.preventDefault();
    show('summary');
  };
  bind(form.querySelector('[data-profiles]'), () => show('profiles'));
  show('summary');
})();
