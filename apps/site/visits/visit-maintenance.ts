import type { VisitsRepository } from '@bg/core';

const ONE_HOUR_MS = 60 * 60 * 1000;

type MaintenanceHooks = {
  now?: () => Date;
  schedule?: (tick: () => void, delay: number) => () => void;
};

function scheduleInterval(tick: () => void, delay: number): () => void {
  const timer = setInterval(tick, delay);
  timer.unref();
  return () => clearInterval(timer);
}

export function startVisitMaintenance(
  repository: Pick<VisitsRepository, 'rollupAndPrune'>,
  { now = () => new Date(), schedule = scheduleInterval }: MaintenanceHooks = {},
): () => void {
  let running = false;
  let stopped = false;

  async function run(): Promise<void> {
    if (stopped || running) return;
    running = true;
    try {
      await repository.rollupAndPrune(now());
    } catch {
      console.warn('Visits: maintenance failed');
    } finally {
      running = false;
    }
  }

  const cancel = schedule(() => void run(), ONE_HOUR_MS);
  void run();
  return () => {
    if (stopped) return;
    stopped = true;
    cancel();
  };
}
