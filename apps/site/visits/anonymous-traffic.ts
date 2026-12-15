import { type MetricsRepository, sessionEmail } from '@bg/core';

const MAX_PATH_LENGTH = 1024;
const MAX_USER_AGENT_LENGTH = 1024;
const MAX_CONCURRENT = 4;
const MAX_PENDING_VISITS = 32;
const MAX_PENDING_COUNTERS = 2_048;
export const BOT = /\b(?:[\w-]*bot|crawler|spider|slurp|headlesschrome|curl|wget)\b/i;

export type PublicPageView = { path: string; userAgent: string };

export function eligiblePageView(req: Request, response: Response, path: string): PublicPageView | null {
  if (req.method !== 'GET' || path.length > MAX_PATH_LENGTH) return null;
  if (response.status !== 304) {
    const mediaType = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
    if (response.status !== 200 || mediaType !== 'text/html') return null;
  }
  const userAgent = (req.headers.get('user-agent') ?? '').slice(0, MAX_USER_AGENT_LENGTH);
  if (BOT.test(userAgent) || sessionEmail(req) !== null) return null;
  return { path, userAgent };
}

export function isResumePdfView(req: Request, response: Response, path: string): boolean {
  if (req.method !== 'GET' || req.headers.get('sec-purpose')?.includes('prefetch')) return false;
  if (response.headers.get('content-type') !== 'application/pdf') return false;
  const filename = decodeURIComponent(path);
  if (filename !== '/public/Begench-Geldyev-Resume.pdf' && filename !== '/public/Begench Geldyev(CV).pdf') return false;
  return (
    response.status === 200 ||
    response.status === 304 ||
    (response.status === 206 && response.headers.get('content-range')?.startsWith('bytes 0-') === true)
  );
}

export function createTrafficWriter<T extends object>(
  write: (input: T) => Promise<void>,
  failureMessage: string,
  limit = MAX_PENDING_VISITS,
  failed?: (input: T) => void,
) {
  const queue: T[] = [];
  let active = 0;

  async function run(input: T) {
    try {
      await write(input);
    } catch {
      failed?.(input);
      console.warn(failureMessage);
    } finally {
      active--;
      drain();
    }
  }

  function drain() {
    while (active < MAX_CONCURRENT && queue.length > 0) {
      const input = queue.shift();
      if (input === undefined) return;
      active++;
      setImmediate(() => void run(input));
    }
  }

  return (prepare: () => T) => {
    if (active + queue.length >= limit) return false;
    queue.push(prepare());
    drain();
    return true;
  };
}

type Counter = { observed: number; day: string; path: string; hits: number };

export function createAnonymousTraffic(
  repository: Pick<MetricsRepository, 'record'>,
  now = () => new Date(),
  local?: { gap?: (at: number) => void; day: (at: number) => string; record: (path: string, hits: number, at: number) => Promise<void> },
) {
  const pending = new Map<string, Counter>();
  const write = createTrafficWriter(
    ({ day, path, hits, observed }: Counter) => {
      pending.delete(day + path);
      return local ? local.record(path, hits, observed) : repository.record(path, hits, day);
    },
    'Traffic: record failed',
    MAX_PENDING_COUNTERS,
    ({ observed }) => local?.gap?.(observed),
  );

  function record(path: string) {
    const time = now();
    const observed = time.getTime();
    const day = local ? local.day(observed) : time.toISOString().slice(0, 10);
    const key = day + path;
    const counter = pending.get(key);
    if (counter) {
      counter.hits++;
      return;
    }
    const queued = write(() => {
      const counter = { day, path, hits: 1, observed };
      pending.set(key, counter);
      return counter;
    });
    if (!queued) local?.gap?.(observed);
  }

  return { record };
}
