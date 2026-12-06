/**
 * LLM providers behind one small interface, so the provider is a setting, not code.
 *
 * Settings (solver/.env):
 *   LLM_PROVIDER  gemini (default). Add a new adapter below to support another provider.
 *   LLM_MODEL     default gemini-3-flash-preview (free tier; on 2026-12-06 gemini-3.8-flash and 3.6-flash were overloaded)
 *   LLM_API_KEY   the provider's key. GEMINI_API_KEY still works for Gemini.
 *   LLM_MIN_GAP_MS  space calls at least this far apart (free plans allow a few calls a minute)
 *
 * The LLM never sees keys, salts or answers. It sees bounty facts and tool results only.
 */

/** A tool the LLM may call. `parameters` is a JSON Schema object (lowercase types). */
export interface ToolDecl {
  name: string;
  description: string;
  parameters: { type: 'object'; properties: Record<string, unknown>; required?: string[] };
}

export interface ToolCall {
  name: string;
  args: Record<string, unknown>;
  id?: string;
}

export interface LlmTurn {
  /** Free text the model wrote alongside (or instead of) tool calls. */
  text: string;
  calls: ToolCall[];
}

/** One conversation with tools. */
export interface LlmChat {
  /** First call: a user message. Later calls: the results of the previous turn's tool calls. */
  send(input: { text: string } | { results: { call: ToolCall; result: unknown }[] }): Promise<LlmTurn>;
}

export interface LlmProvider {
  readonly name: string;
  readonly model: string;
  chat(system: string, tools: ToolDecl[]): LlmChat;
  /** One prompt in, text out. Used for run explanations. */
  complete(prompt: string): Promise<string>;
}

export const DEFAULT_GEMINI_MODEL = 'gemini-3-flash-preview';

/** Reads the provider from the environment. Null if no key is set. */
export function providerFromEnv(env: NodeJS.ProcessEnv = process.env): LlmProvider | null {
  const name = (env.LLM_PROVIDER || 'gemini').toLowerCase();
  if (name === 'gemini') {
    const key = env.LLM_API_KEY || env.GEMINI_API_KEY;
    if (!key) return null;
    return new GeminiProvider(key, env.LLM_MODEL || env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL);
  }
  throw new Error(`LLM_PROVIDER "${name}" is not supported yet. Supported: gemini. Add an adapter in solver/src/llm.ts.`);
}

// ---------------------------------------------------------------- Gemini

type GeminiPart = Record<string, unknown>;
interface GeminiContent {
  role: 'user' | 'model';
  parts: GeminiPart[];
}

export class GeminiProvider implements LlmProvider {
  readonly name = 'gemini';
  constructor(
    private readonly key: string,
    readonly model: string,
    private readonly fetchFn: typeof fetch = fetch,
    /** Per request. Thinking models can take a while on long tool histories. */
    private readonly timeoutMs = 120_000,
  ) {}

  /** Free plans allow only a few calls a minute, so calls are spaced out (LLM_MIN_GAP_MS). */
  private lastCall = 0;
  minGapMs = Number(process.env.LLM_MIN_GAP_MS ?? 0);

  async call(body: unknown): Promise<GeminiContent> {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent`;
    let last = '';
    for (let attempt = 0; attempt < 6; attempt++) {
      const gap = this.lastCall + this.minGapMs - Date.now();
      if (gap > 0) await new Promise((r) => setTimeout(r, gap));
      this.lastCall = Date.now();
      let res: Response;
      try {
        res = await this.fetchFn(url, {
          method: 'POST',
          // The key goes in a header, never in the URL, so it can't end up in logs.
          headers: { 'content-type': 'application/json', 'x-goog-api-key': this.key },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch (e) {
        // Timeouts and network errors: try again, like a 5xx.
        last = String(e instanceof Error ? e.message : e).slice(0, 80);
        await new Promise((r) => setTimeout(r, 2000 * 2 ** attempt));
        continue;
      }
      if (res.status === 429 || res.status >= 500) {
        last = `HTTP ${res.status}`;
        // Wait as long as the server asks (Gemini puts "retryDelay": "23s" in the body), at most 90 s.
        const asked = res.status === 429 ? Number(/"retryDelay":\s*"(\d+(?:\.\d+)?)s"/.exec(await res.text().catch(() => ''))?.[1] ?? NaN) : NaN;
        const waitMs = Number.isFinite(asked) ? Math.min(90_000, asked * 1000 + 1000) : Math.min(60_000, 2000 * 2 ** attempt);
        await new Promise((r) => setTimeout(r, waitMs));
        continue;
      }
      if (!res.ok) throw new Error(`Gemini HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
      const j = (await res.json()) as { candidates?: { content?: GeminiContent }[] };
      const content = j.candidates?.[0]?.content;
      if (!content?.parts) throw new Error('Gemini returned no content');
      return { role: 'model', parts: content.parts };
    }
    throw new Error(`Gemini unavailable (${last}) after 6 tries`);
  }

  chat(system: string, tools: ToolDecl[]): LlmChat {
    const contents: GeminiContent[] = [];
    const body = () => ({
      systemInstruction: { parts: [{ text: system }] },
      contents,
      tools: [{ functionDeclarations: tools }],
    });
    return {
      send: async (input) => {
        if ('text' in input) contents.push({ role: 'user', parts: [{ text: input.text }] });
        else
          contents.push({
            role: 'user',
            parts: input.results.map(({ call, result }) => ({
              functionResponse: { name: call.name, response: { result }, ...(call.id ? { id: call.id } : {}) },
            })),
          });
        const reply = await this.call(body());
        // Send the model's turn back exactly as received (Gemini 3 signs function-call parts).
        contents.push(reply);
        return parseGemini(reply);
      },
    };
  }

  async complete(prompt: string): Promise<string> {
    const reply = await this.call({ contents: [{ role: 'user', parts: [{ text: prompt }] }] });
    const text = parseGemini(reply).text.trim();
    if (!text) throw new Error('empty answer');
    return text;
  }
}

export function parseGemini(c: GeminiContent): LlmTurn {
  const calls: ToolCall[] = [];
  let text = '';
  for (const p of c.parts) {
    const fc = p.functionCall as { name?: string; args?: Record<string, unknown>; id?: string } | undefined;
    if (fc?.name) calls.push({ name: fc.name, args: fc.args ?? {}, id: fc.id });
    else if (typeof p.text === 'string' && !p.thought) text += p.text;
  }
  return { text, calls };
}

// ---------------------------------------------------------------- scripted (tests only)

/**
 * A fake provider for tests: `script` gets the turn number and the last tool results, and
 * returns the next turn. Never used outside tests.
 */
export class ScriptedProvider implements LlmProvider {
  readonly name = 'scripted';
  readonly model = 'test-script';
  constructor(private readonly script: (turn: number, results: { call: ToolCall; result: unknown }[]) => LlmTurn | Promise<LlmTurn>) {}
  chat(): LlmChat {
    let turn = 0;
    return { send: async (input) => this.script(turn++, 'results' in input ? input.results : []) };
  }
  async complete(): Promise<string> {
    return 'Scripted test explanation.';
  }
}
