import {
  convertToModelMessages,
  createUIMessageStreamResponse,
  isStepCount,
  type LanguageModel,
  streamText,
  toUIMessageStream,
  type UIMessage,
  validateUIMessages,
} from 'ai';
import type { RateLimiter } from '../http/rate-limit';
import { errorResponse, readBodyWithin, refuseCrossSite, refuseNonJson } from '../http/requests';
import type { Turn } from '../portfolio/operations';
import { buildInstructions } from './instructions';
import { createVirtualTools, plainBounded, type VirtualToolDeps, withAbort } from './virtual-tools';

export const ASK_LIMITS = {
  maxBodyBytes: 32 * 1024,
  maxMessages: 20,
  maxQuestionChars: 500,
  maxOutputTokens: 500,
  maxSteps: 3,
  timeoutMs: 30000,
} as const;

type AskControllerDeps = VirtualToolDeps & {
  model: LanguageModel | null;
  observe?: (req: Request, turn: Turn) => void;
  rateLimiter: RateLimiter;
  loadResumeText: () => Promise<string>;
};

function messageText(message: UIMessage) {
  return message.parts.map((part) => (part.type === 'text' ? part.text : '')).join('');
}

// Clients echo earlier answers back with provider metadata (OpenAI item ids). Forwarding it makes the provider
// reference stored items instead of resending the text, which fails when the endpoint does not store responses.
function toPlainTextMessages(messages: UIMessage[]): UIMessage[] {
  return messages.map(({ id, role, parts }) => ({
    id,
    role,
    parts: parts.flatMap((part) => (part.type === 'text' ? [{ type: 'text' as const, text: part.text }] : [])),
  }));
}

function findLimitViolation(messages: UIMessage[]): string | null {
  if (messages.length > ASK_LIMITS.maxMessages) {
    return `send at most ${ASK_LIMITS.maxMessages} messages`;
  }
  for (const message of messages) {
    if (message.role !== 'user' && message.role !== 'assistant') {
      return 'only user and assistant messages are allowed';
    }
    if (message.parts.some((part) => part.type !== 'text' && part.type !== 'step-start')) {
      return 'only text messages are allowed';
    }
    if (message.role === 'user' && messageText(message).length > ASK_LIMITS.maxQuestionChars) {
      return `questions are limited to ${ASK_LIMITS.maxQuestionChars} characters`;
    }
  }
  const last = messages.at(-1);
  if (last?.role !== 'user' || !messageText(last).trim()) {
    return 'the last message must be a question';
  }
  return null;
}

export class AskController {
  constructor(private readonly deps: AskControllerDeps) {}

  async handle(req: Request, clientIp: string): Promise<Response> {
    const { model, rateLimiter, loadResumeText } = this.deps;

    const crossSite = refuseCrossSite(req);
    if (crossSite) {
      return crossSite;
    }
    const nonJson = refuseNonJson(req);
    if (nonJson) {
      return nonJson;
    }

    const slot = rateLimiter.take(clientIp);
    if (!slot.ok) {
      return errorResponse(429, 'rate limit reached, try again in a few minutes', {
        'Retry-After': String(Math.ceil(slot.retryAfterMs / 1000)),
      });
    }

    if (Number(req.headers.get('content-length') ?? 0) > ASK_LIMITS.maxBodyBytes) {
      return errorResponse(400, 'request is too large');
    }
    const raw = await readBodyWithin(req, ASK_LIMITS.maxBodyBytes);
    if (raw === null) {
      return errorResponse(400, 'request is too large');
    }

    let messages: UIMessage[];
    let conversation = '';
    try {
      const body: { messages?: unknown; id?: unknown } = JSON.parse(raw);
      if (typeof body.id === 'string' && body.id.length <= 80) conversation = body.id;
      messages = await validateUIMessages({ messages: body.messages });
    } catch {
      return errorResponse(400, 'invalid request');
    }

    const violation = findLimitViolation(messages);
    if (violation) {
      return errorResponse(400, violation);
    }

    const timeout = AbortSignal.timeout(ASK_LIMITS.timeoutMs);
    const signal = AbortSignal.any([req.signal, timeout]);
    const at = Date.now();
    const question = messages[messages.length - 1];
    let settled = false;
    const complete = (reason: Turn['outcome'], answer = '') => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', cancel);
      const outcome = timeout.aborted ? 'timeout' : req.signal.aborted ? 'cancelled' : reason;
      try {
        this.deps.observe?.(req, {
          at,
          id: question.id.slice(0, 128),
          conversation,
          question: messageText(question),
          outcome,
          answer: outcome === 'ok' ? answer : '',
        });
      } catch {
        console.warn('Terminal observation unavailable');
      }
    };
    function cancel() {
      complete('cancelled');
    }
    signal.addEventListener('abort', cancel, { once: true });
    if (!model) {
      complete('offline');
      return errorResponse(503, 'assistant is offline');
    }
    let resumeText: string;
    try {
      resumeText = plainBounded(await withAbort(loadResumeText(), signal), 12000);
    } catch {
      complete('resume');
      return errorResponse(503, 'assistant is unavailable');
    }
    const virtual = createVirtualTools({ ...this.deps, loadResumeText: async () => resumeText }, signal);
    const result = streamText({
      model,
      instructions: buildInstructions(resumeText),
      messages: await convertToModelMessages(toPlainTextMessages(messages)),
      maxOutputTokens: ASK_LIMITS.maxOutputTokens,
      tools: virtual.tools,
      stopWhen: isStepCount(ASK_LIMITS.maxSteps),
      prepareStep: ({ stepNumber }) => {
        if (stepNumber >= ASK_LIMITS.maxSteps - 1) {
          virtual.disable();
          return { toolChoice: 'none', activeTools: [] };
        }
      },
      maxRetries: 0,
      timeout: ASK_LIMITS.timeoutMs,
      abortSignal: signal,
      onError: () => complete('upstream'),
    });

    let answer = '';
    let finished = false;
    const stream = toUIMessageStream({
      stream: result.stream,
      sendReasoning: false,
      onError: () => 'The assistant hit an error. Try again later.',
    });
    return createUIMessageStreamResponse({
      stream: stream.pipeThrough(
        new TransformStream({
          transform(chunk, controller) {
            if (chunk.type === 'text-delta') answer += chunk.delta;
            if (chunk.type === 'error') complete('upstream');
            if (chunk.type === 'abort') complete('interrupted');
            if (chunk.type === 'finish') finished = chunk.finishReason === 'stop';
            controller.enqueue(chunk);
          },
          flush() {
            complete(!finished ? 'interrupted' : answer.trim() ? 'ok' : 'empty', answer);
          },
        }),
      ),
    });
  }
}
