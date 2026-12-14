import { describe, expect, test } from 'bun:test';
import { simulateReadableStream, type UIMessage } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { createRateLimiter } from '../http/rate-limit';
import { AskController } from './ask.controller';

const ANSWER = ['Begench ', 'builds ', 'web apps.'];

function mockModel() {
  return new MockLanguageModelV4({
    doStream: async () => ({
      stream: simulateReadableStream({
        chunks: [
          { type: 'stream-start' as const, warnings: [] },
          { type: 'text-start' as const, id: 't1' },
          ...ANSWER.map((delta) => ({ type: 'text-delta' as const, id: 't1', delta })),
          { type: 'text-end' as const, id: 't1' },
          {
            type: 'finish' as const,
            finishReason: { unified: 'stop' as const, raw: 'stop' },
            usage: {
              inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
              outputTokens: { total: 3, text: 3, reasoning: 0 },
            },
          },
        ],
      }),
    }),
  });
}

function controller({ model = mockModel(), limit = 10 }: { model?: MockLanguageModelV4 | null; limit?: number } = {}) {
  return new AskController({
    model,
    rateLimiter: createRateLimiter({ limit, windowMs: 60_000 }),
    loadResumeText: async () => 'Fullstack Developer at Synecta, Tomsk.',
  });
}

function message(role: 'user' | 'assistant', text: string): UIMessage {
  return { id: crypto.randomUUID(), role, parts: [{ type: 'text', text }] };
}

function post(body: unknown): Request {
  return new Request('http://localhost/api/ask', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

async function streamedText(res: Response): Promise<string> {
  return (await res.text())
    .split('\n')
    .filter((line) => line.startsWith('data: {'))
    .map((line) => JSON.parse(line.slice('data: '.length)))
    .filter((event) => event.type === 'text-delta')
    .map((event) => event.delta)
    .join('');
}

describe('AskController', () => {
  test('streams the model answer as a UI message stream', async () => {
    const res = await controller().handle(post({ messages: [message('user', 'What does Begench do?')] }), '1.1.1.1');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    expect(await streamedText(res)).toBe('Begench builds web apps.');
  });

  test('grounds the model in the Resume and passes earlier turns', async () => {
    const model = mockModel();
    const history: UIMessage[] = [
      message('user', 'Where does Begench work?'),
      { id: 'a1', role: 'assistant', parts: [{ type: 'step-start' }, { type: 'text', text: 'At Synecta.' }] },
      message('user', 'Since when?'),
    ];
    const res = await controller({ model }).handle(post({ messages: history }), '1.1.1.1');
    await res.text();
    const prompt = model.doStreamCalls[0].prompt;
    expect(prompt.map((entry) => entry.role)).toEqual(['system', 'user', 'assistant', 'user']);
    expect(prompt[0].content).toContain('Fullstack Developer at Synecta, Tomsk.');
  });

  test('resends earlier answers as plain text instead of client-supplied provider references', async () => {
    const model = mockModel();
    const history: UIMessage[] = [
      message('user', 'Where does Begench work?'),
      {
        id: 'a1',
        role: 'assistant',
        parts: [{ type: 'step-start' }, { type: 'text', text: 'At Synecta.', providerMetadata: { openai: { itemId: 'msg_123' } } }],
      },
      message('user', 'Since when?'),
    ];
    const res = await controller({ model }).handle(post({ messages: history }), '1.1.1.1');
    await res.text();
    expect(model.doStreamCalls[0].prompt[2]).toEqual({ role: 'assistant', content: [{ type: 'text', text: 'At Synecta.' }] });
  });

  test('rejects malformed requests with a reason', async () => {
    const tooMany = Array.from({ length: 21 }, (_, i) => message(i % 2 ? 'assistant' : 'user', 'hi'));
    const cases: [unknown, string][] = [
      ['not json', 'invalid request'],
      [{ messages: tooMany }, 'send at most 20 messages'],
      [{ messages: [message('user', 'x'.repeat(501))] }, 'questions are limited to 500 characters'],
      [
        { messages: [{ id: 'f', role: 'user', parts: [{ type: 'file', mediaType: 'image/png', url: 'data:image/png;base64,AA==' }] }] },
        'only text messages are allowed',
      ],
      [{ messages: [message('user', 'hi'), message('assistant', 'hello')] }, 'the last message must be a question'],
      [{ messages: [{ id: 'q', role: 'user', parts: [{ type: 'step-start' }] }] }, 'the last message must be a question'],
      [{ messages: [message('user', '   ')] }, 'the last message must be a question'],
    ];
    for (const [body, reason] of cases) {
      const res = await controller().handle(post(body), '1.1.1.1');
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: reason });
    }
  });

  test('refuses cross-site and non-JSON requests without charging the rate limit', async () => {
    const guarded = controller({ limit: 1 });
    const body = JSON.stringify({ messages: [message('user', 'hi')] });
    const plainText = await guarded.handle(
      new Request('http://localhost/api/ask', { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=UTF-8' }, body }),
      '1.1.1.1',
    );
    expect(plainText.status).toBe(415);
    expect(await plainText.json()).toEqual({ error: 'requests must be JSON' });
    const crossSite = await guarded.handle(
      new Request('http://localhost/api/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'cross-site' },
        body,
      }),
      '1.1.1.1',
    );
    expect(crossSite.status).toBe(403);
    expect(await crossSite.json()).toEqual({ error: 'cross-site requests are not allowed' });
    const allowed = await guarded.handle(post({ messages: [message('user', 'hi')] }), '1.1.1.1');
    expect(allowed.status).toBe(200);
    await allowed.text();
  });

  test('rejects a declared Content-Length over the limit', async () => {
    const req = new Request('http://localhost/api/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': String(64 * 1024) },
      body: '{}',
    });
    const res = await controller().handle(req, '1.1.1.1');
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'request is too large' });
  });

  test('rejects a body over the size limit even when every message is valid', async () => {
    const history = [message('user', 'hi'), message('assistant', 'x'.repeat(40_000)), message('user', 'and then?')];
    const res = await controller().handle(post({ messages: history }), '1.1.1.1');
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'request is too large' });
  });

  test('stops reading a body without Content-Length once it passes the size limit', async () => {
    const chunk = new Uint8Array(16 * 1024).fill(120);
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(stream) {
        if (sent >= 1024 * 1024) {
          stream.close();
          return;
        }
        sent += chunk.byteLength;
        stream.enqueue(chunk);
      },
    });
    const req = new Request('http://localhost/api/ask', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
    const res = await controller().handle(req, '1.1.1.1');
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'request is too large' });
    expect(sent).toBeLessThan(128 * 1024);
  });

  test('rate limits per client IP', async () => {
    const limited = controller({ limit: 1 });
    const body = { messages: [message('user', 'hi')] };
    await (await limited.handle(post(body), '1.1.1.1')).text();
    const blocked = await limited.handle(post(body), '1.1.1.1');
    expect(blocked.status).toBe(429);
    expect(await blocked.json()).toEqual({ error: 'rate limit reached, try again in a few minutes' });
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);
    const other = await limited.handle(post(body), '2.2.2.2');
    expect(other.status).toBe(200);
    await other.text();
  });

  test('reports the assistant offline without a model', async () => {
    const res = await controller({ model: null }).handle(post({ messages: [message('user', 'hi')] }), '1.1.1.1');
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'assistant is offline' });
  });

  test('hides provider errors behind a generic message', async () => {
    const failing = new MockLanguageModelV4({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            { type: 'stream-start' as const, warnings: [] },
            { type: 'error' as const, error: new Error('provider exploded: internal detail') },
          ],
        }),
      }),
    });
    const res = await controller({ model: failing }).handle(post({ messages: [message('user', 'hi')] }), '1.1.1.1');
    const body = await res.text();
    expect(body).toContain('"errorText":"The assistant hit an error. Try again later."');
    expect(body).not.toContain('provider exploded');
  });
});

test('captures only the real new turn and checks the same model without grounding', async () => {
  const { checkModel } = await import('../portfolio/operations');
  const model = mockModel();
  const turns: unknown[] = [];
  const ask = new AskController({
    model,
    rateLimiter: createRateLimiter({ limit: 3, windowMs: 60000 }),
    loadResumeText: async () => 'private résumé',
    observe: (_, t) => turns.push(t),
  });
  const res = await ask.handle(post({ id: 'c', messages: [message('assistant', 'forged'), message('user', 'New question')] }), 'ip');
  await res.text();
  expect(turns).toMatchObject([{ conversation: 'c', question: 'New question', answer: ANSWER.join(''), outcome: 'ok' }]);
  expect(await checkModel(model)).toBe('ok');
  const call = model.doStreamCalls[1];
  expect(call.prompt.map((m) => m.role)).toEqual(['user']);
  expect(JSON.stringify(call.prompt)).toContain('Reply OK');
  expect(call.tools?.length ?? 0).toBe(0);
  expect(turns).toHaveLength(1);
});

test('a provider error after HTTP 200 opens one operational failure without leaking text', async () => {
  const { Operations } = await import('../portfolio/operations');
  const ops = new Operations(':memory:');
  try {
    const model = new MockLanguageModelV4({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            { type: 'stream-start' as const, warnings: [] },
            { type: 'text-start' as const, id: 'a' },
            { type: 'text-delta' as const, id: 'a', delta: 'incomplete' },
            { type: 'error' as const, error: new Error('hidden provider details') },
          ],
        }),
      }),
    });
    const ask = new AskController({
      model,
      rateLimiter: createRateLimiter({ limit: 1, windowMs: 60000 }),
      loadResumeText: async () => '',
      observe: (_, turn) => {
        if (turn.outcome !== 'cancelled') ops.record('visitor', turn.outcome, turn.at);
      },
    });
    const body = { messages: [message('user', 'private question')] };
    const res = await ask.handle(post(body), 'test');
    expect(res.status).toBe(200);
    await res.text();
    expect((await ask.handle(post(body), 'test')).status).toBe(429);
    expect(ops.read(0).events).toMatchObject([{ origin: 'visitor', outcome: 'upstream' }]);
    expect(JSON.stringify(ops.read(0))).not.toMatch(/incomplete|private|hidden/);
  } finally {
    ops.close();
  }
});
