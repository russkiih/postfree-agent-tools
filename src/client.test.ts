import { describe, expect, it, vi } from 'vitest';
import { Postfree, PostfreeError } from './client.js';

type Call = { url: string; method: string; headers: Record<string, string>; body: any };

function mockFetch(responses: Array<{ status?: number; body?: unknown }> = [{ body: { data: { ok: true } } }]) {
  const calls: Call[] = [];
  let i = 0;
  const fn = vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, method: String(init.method), headers: init.headers as Record<string, string>, body: init.body ? JSON.parse(String(init.body)) : undefined });
    const r = responses[Math.min(i++, responses.length - 1)];
    const text = r.body === undefined ? '' : typeof r.body === 'string' ? r.body : JSON.stringify(r.body);
    return new Response(text, { status: r.status ?? 200 });
  });
  return { fetch: fn as unknown as typeof fetch, calls };
}

const client = (m: ReturnType<typeof mockFetch>) => new Postfree({ apiKey: 'pf_test', baseUrl: 'https://example.test/api/', fetch: m.fetch });

describe('Postfree client', () => {
  it('throws without an API key', () => {
    expect(() => new Postfree({ apiKey: '', fetch: mockFetch().fetch })).toThrow(PostfreeError);
  });

  it('sends the bearer key and user agent, and unwraps data', async () => {
    const m = mockFetch([{ body: { data: [{ id: 'c1' }] } }]);
    const out = await client(m).channels();
    expect(out).toEqual([{ id: 'c1' }]);
    expect(m.calls[0].url).toBe('https://example.test/api/v1/channels');
    expect(m.calls[0].method).toBe('GET');
    expect(m.calls[0].headers.Authorization).toBe('Bearer pf_test');
    expect(m.calls[0].headers['User-Agent']).toMatch(/^postfree-js\//);
    expect(m.calls[0].headers['Content-Type']).toBeUndefined();
  });

  it('builds query strings and skips empty values', async () => {
    const m = mockFetch([{ body: { data: [] } }, { body: { data: [] } }]);
    const pf = client(m);
    await pf.media({ filter: 'unused', limit: 5 });
    await pf.posts({ status: 'scheduled', from: '2026-12-01T00:00:00Z', to: undefined, limit: 10 });
    expect(m.calls[0].url).toBe('https://example.test/api/v1/media?filter=unused&limit=5');
    expect(m.calls[1].url).toBe('https://example.test/api/v1/posts?status=scheduled&from=2026-12-01T00%3A00%3A00Z&limit=10');
  });

  it('posts JSON bodies with the draft flag', async () => {
    const m = mockFetch([{ status: 201, body: { data: { id: 'p1' } } }]);
    const pf = client(m);
    await pf.createPost({ text: 'hi', channelIds: ['c1'] });
    await pf.saveDraft({ text: 'later', channelIds: ['c1'], scheduledAt: '2027-01-01T10:00:00Z' });
    expect(m.calls[0]).toMatchObject({ method: 'POST', url: 'https://example.test/api/v1/posts', body: { text: 'hi', channelIds: ['c1'], draft: false } });
    expect(m.calls[0].headers['Content-Type']).toBe('application/json');
    expect(m.calls[1].body).toEqual({ text: 'later', channelIds: ['c1'], scheduledAt: '2027-01-01T10:00:00Z', draft: true });
  });

  it('builds media import, schedule, get and cancel requests', async () => {
    const m = mockFetch();
    const pf = client(m);
    await pf.importMedia({ url: 'https://cdn.test/v.mp4', name: 'v' });
    await pf.schedulePost('p/1');
    await pf.schedulePost('p2', '2027-01-01T10:00:00Z');
    await pf.getPost('p2');
    await pf.cancelPost('p2');
    await pf.status();
    expect(m.calls.map((c) => `${c.method} ${c.url.replace('https://example.test/api', '')}`)).toEqual([
      'POST /v1/media', 'POST /v1/posts/p%2F1/schedule', 'POST /v1/posts/p2/schedule', 'GET /v1/posts/p2', 'DELETE /v1/posts/p2', 'GET /v1/status',
    ]);
    expect(m.calls[0].body).toEqual({ url: 'https://cdn.test/v.mp4', name: 'v' });
    expect(m.calls[1].body).toEqual({ scheduledAt: 'now' });
    expect(m.calls[2].body).toEqual({ scheduledAt: '2027-01-01T10:00:00Z' });
  });

  it('includes zod issues in the error message', async () => {
    const m = mockFetch([{ status: 400, body: { error: 'Invalid input', issues: [{ path: 'channelIds', message: 'Array must contain at least 1 element(s)' }, { path: 'text', message: 'Too long' }] } }]);
    const e = await client(m).createPost({ channelIds: [] }).catch((x) => x);
    expect(e).toBeInstanceOf(PostfreeError);
    expect(e.status).toBe(400);
    expect(e.message).toBe('Invalid input: channelIds: Array must contain at least 1 element(s); text: Too long');
    expect(e.body.issues).toHaveLength(2);
  });

  it('uses the plain error string and falls back to the response text', async () => {
    const m = mockFetch([{ status: 404, body: { error: 'Post not found.' } }, { status: 502, body: 'Bad gateway' }]);
    const pf = client(m);
    await expect(pf.getPost('x')).rejects.toThrow('Post not found.');
    await expect(pf.getPost('x')).rejects.toMatchObject({ status: 502, message: 'Bad gateway' });
  });

  it('strips HTML and truncates a non-JSON error body to about 200 characters', async () => {
    const html = `<!DOCTYPE html><html><head><style>body{color:red}</style><title>502</title></head><body><h1>Bad Gateway</h1><p>${'upstream timed out '.repeat(40)}</p></body></html>`;
    const pf = client(mockFetch([{ status: 502, body: html }]));
    const e = await pf.status().catch((x) => x);
    expect(e).toBeInstanceOf(PostfreeError);
    expect(e.status).toBe(502);
    expect(e.message).not.toMatch(/[<>]/);
    expect(e.message).not.toContain('color:red');
    expect(e.message.startsWith('502 Bad Gateway upstream timed out')).toBe(true);
    expect(e.message.length).toBeLessThanOrEqual(200);
    expect(e.message.endsWith('...')).toBe(true);
    expect(e.body).toBe(html);
  });

  it('wraps network failures', async () => {
    const pf = new Postfree({ apiKey: 'pf_x', fetch: (async () => { throw new Error('ECONNREFUSED'); }) as unknown as typeof fetch });
    await expect(pf.status()).rejects.toMatchObject({ name: 'PostfreeError', status: 0, message: expect.stringContaining('ECONNREFUSED') });
  });
});

describe('package metadata', () => {
  it('VERSION matches package.json', async () => {
    const { readFileSync } = await import('node:fs');
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    const { VERSION } = await import('./client.js');
    expect(VERSION).toBe(pkg.version);
  });
});
