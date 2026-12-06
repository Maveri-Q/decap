import { describe, expect, it } from 'vitest';
import { GeminiProvider, parseGemini, providerFromEnv } from '../src/llm.js';

describe('Gemini adapter', () => {
  it('reads function calls and text, skipping thought parts', () => {
    const t = parseGemini({
      role: 'model',
      parts: [
        { text: 'thinking...', thought: true },
        { text: 'I will list them.' },
        { functionCall: { name: 'read_bounty', args: { id: 3 }, id: 'c1' }, thoughtSignature: 'sig' },
      ],
    });
    expect(t.text).toBe('I will list them.');
    expect(t.calls).toEqual([{ name: 'read_bounty', args: { id: 3 }, id: 'c1' }]);
  });

  it('sends the key in a header, returns the model turn verbatim, and answers calls by id', async () => {
    const bodies: any[] = [];
    const urls: string[] = [];
    const replies = [
      { role: 'model', parts: [{ functionCall: { name: 'list_open_bounties', args: {}, id: 'abc' }, thoughtSignature: 'SIG1' }] },
      { role: 'model', parts: [{ text: 'Done.' }] },
    ];
    const fake = (async (url: string, init: RequestInit) => {
      urls.push(url);
      expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('TESTKEY');
      bodies.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({ candidates: [{ content: replies[bodies.length - 1] }] }), { status: 200 });
    }) as typeof fetch;
    const p = new GeminiProvider('TESTKEY', 'gemini-3.8-flash', fake);
    const chat = p.chat('system text', [{ name: 'list_open_bounties', description: 'd', parameters: { type: 'object', properties: {} } }]);
    const t1 = await chat.send({ text: 'Start.' });
    expect(t1.calls[0]).toEqual({ name: 'list_open_bounties', args: {}, id: 'abc' });
    const t2 = await chat.send({ results: [{ call: t1.calls[0]!, result: { open: [] } }] });
    expect(t2.text).toBe('Done.');

    expect(urls.every((u) => !u.includes('TESTKEY'))).toBe(true);
    expect(urls[0]).toContain('/models/gemini-3.8-flash:generateContent');
    expect(bodies[0].systemInstruction.parts[0].text).toBe('system text');
    expect(bodies[0].tools[0].functionDeclarations[0].name).toBe('list_open_bounties');
    // second request: user, model turn with its signature kept, then our function response with the call id
    expect(bodies[1].contents[1]).toEqual(replies[0]);
    expect(bodies[1].contents[2]).toEqual({ role: 'user', parts: [{ functionResponse: { name: 'list_open_bounties', response: { result: { open: [] } }, id: 'abc' } }] });
  });

  it('retries on rate limits', async () => {
    let n = 0;
    const fake = (async () => {
      n++;
      if (n === 1) return new Response('slow down', { status: 429 });
      return new Response(JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: 'ok' }] } }] }), { status: 200 });
    }) as typeof fetch;
    expect(await new GeminiProvider('k', 'm', fake).complete('hi')).toBe('ok');
    expect(n).toBe(2);
  });

  it('picks the provider from settings', () => {
    expect(providerFromEnv({})).toBeNull();
    expect(providerFromEnv({ LLM_API_KEY: 'k' })?.model).toBe('gemini-3.8-flash');
    expect(providerFromEnv({ GEMINI_API_KEY: 'k', LLM_MODEL: 'gemini-4-hydrogen' })?.model).toBe('gemini-4-hydrogen');
    expect(() => providerFromEnv({ LLM_PROVIDER: 'other', LLM_API_KEY: 'k' })).toThrow(/not supported/);
  });
});
