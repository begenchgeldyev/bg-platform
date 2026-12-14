import { Database } from 'bun:sqlite';
import { type LanguageModel, streamText } from 'ai';
export type Outcome = 'ok' | 'offline' | 'resume' | 'upstream' | 'timeout' | 'empty' | 'interrupted';
export type Turn = { at: number; id: string; question: string; conversation: string; answer: string; outcome: Outcome | 'cancelled' };
type Item = { seq: number; at: number; origin: 'probe' | 'visitor'; outcome: Outcome; started: number };
export class Operations {
  private db: Database;
  private wake = new Set<() => void>();
  private generation: string;
  private gap = false;
  constructor(path: string) {
    this.db = new Database(path, { create: true, strict: true });
    this.db.run('pragma journal_mode=WAL');
    this.db.run('pragma synchronous=FULL');
    this.db.exec(`create table if not exists config (id integer primary key, generation text not null,slot integer not null);
 create table if not exists outcomes(seq integer primary key autoincrement,at integer not null,origin text not null,outcome text not null, started integer not null);
 create index if not exists age on outcomes(at);`);
    this.db.run('insert or ignore into config values (1,?,-1)', [crypto.randomUUID()]);
    this.generation = this.db.query<{ generation: string }, []>('select generation from config where id=1').get()?.generation ?? '';
  }
  reserve(slot: number) {
    return this.db.run('update config set slot=? where id=1 and slot<?', [slot, slot]).changes === 1;
  }
  record(origin: Item['origin'], outcome: Outcome, started = Date.now()) {
    try {
      this.db.transaction(() => {
        this.db.run('insert into outcomes(at,origin,outcome,started) values(?,?,?,?)', [Date.now(), origin, outcome, started]);
        this.db.run('delete from outcomes where seq <= last_insert_rowid()-100000');
      })();
    } catch {
      this.gap = true;
      console.warn('Operational journal unavailable');
    }
    for (const notify of [...this.wake]) notify();
  }
  read(after: number, generation = this.generation) {
    this.db.run('delete from outcomes where at < ?', [Date.now() - 86400000]);
    const last = Number(this.db.query<{ seq: number }, []>("select seq from sqlite_sequence where name='outcomes'").get()?.seq ?? 0);
    const first = this.db.query<{ seq: number }, []>('select min(seq) seq from outcomes').get()?.seq ?? last + 1;
    const gap = this.gap || generation !== this.generation || after < first - 1 || after > last;
    const events = this.db
      .query<Item, [number]>('select * from outcomes where seq>? order by seq limit 100')
      .all(generation !== this.generation || after > last ? 0 : after);
    return { version: 1, generation: this.generation, first, last, gap, events };
  }
  async poll(after: number, generation: string, signal: AbortSignal) {
    const initial = this.read(after, generation);
    if (initial.events.length || initial.gap || signal.aborted || this.wake.size >= 8) return initial;
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', done);
        this.wake.delete(done);
        resolve();
      };
      const timer = setTimeout(done, 15000);
      signal.addEventListener('abort', done, { once: true });
      this.wake.add(done);
    });
    return this.read(after, generation);
  }
  close() {
    this.db.close();
  }
}
export async function checkModel(model: LanguageModel | null): Promise<Outcome> {
  if (!model) return 'offline';
  const abortSignal = AbortSignal.timeout(30000);
  try {
    const result = streamText({ model, prompt: 'Reply OK', maxOutputTokens: 32, maxRetries: 0, abortSignal, onError: () => {} });
    let text = '',
      finished = false;
    for await (const part of result.fullStream) {
      if (part.type === 'text-delta') text += part.text;
      if (part.type === 'finish') finished = part.finishReason === 'stop';
      if (part.type === 'error' || part.type === 'abort') return abortSignal.aborted ? 'timeout' : 'upstream';
    }
    return !finished ? 'interrupted' : text.trim() ? 'ok' : 'empty';
  } catch {
    return abortSignal.aborted ? 'timeout' : 'upstream';
  }
}
