import { describe, expect, it } from 'vitest';
import { looksLocal, parseArgs, resolveChannels, run } from './cli.js';
import { TIKTOK_PRIVACY, VERSION } from './client.js';

const CHANNELS = [
  { id: 'tt1', network: 'tiktok', name: 'TikTok main', handle: '@a', status: 'active' },
  { id: 'tt2', network: 'tiktok', name: 'TikTok alt', handle: '@b', status: 'active' },
  { id: 'tt3', network: 'tiktok', name: 'TikTok old', handle: '@c', status: 'disabled' },
  { id: 'x1', network: 'x', name: 'X', handle: '@x', status: 'active' },
  { id: 'yt1', network: 'youtube', name: 'YT', handle: null, status: 'active' },
];

type Call = { method: string; path: string; body: any; auth: string };

/** A fake Postfree API. Returns the CLI exit code, output and the requests it made. */
async function cli(args: string[], opts: { env?: Record<string, string>; respond?: (c: Call) => { status?: number; body: unknown } | undefined } = {}) {
  const calls: Call[] = []; const out: string[] = []; const err: string[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    const u = new URL(url);
    const c: Call = { method: String(init.method), path: u.pathname.replace(/^\/api/, '') + u.search, body: init.body ? JSON.parse(String(init.body)) : undefined, auth: (init.headers as any).Authorization };
    calls.push(c);
    const custom = opts.respond?.(c);
    if (custom) return new Response(JSON.stringify(custom.body), { status: custom.status ?? 200 });
    if (c.path === '/v1/channels') return Response.json({ data: CHANNELS });
    if (c.method === 'POST' && c.path === '/v1/media') return Response.json({ data: { id: 'm-imported', type: 'video', name: 'clip' } }, { status: 201 });
    if (c.method === 'POST' && c.path === '/v1/posts') return Response.json({ data: { id: 'p1', status: c.body.draft ? 'draft' : 'scheduled', scheduledAt: '2027-01-01T10:00:00.000Z', channels: [], appUrl: '/app/ws/calendar' } }, { status: 201 });
    return Response.json({ data: [] });
  }) as unknown as typeof globalThis.fetch;
  const code = await run(args, { env: opts.env ?? { POSTFREE_API_KEY: 'pf_env', POSTFREE_BASE_URL: 'https://example.test/api' }, fetch, out: (s) => out.push(s), err: (s) => err.push(s) });
  return { code, calls, out: out.join('\n'), err: err.join('\n') };
}

describe('parseArgs', () => {
  it('handles values, =values, booleans, repeats and --', () => {
    const r = parseArgs(['post', 'hello', '--to', 'tiktok,x', '--to=yt1', '--media', 'm1', '--media', 'm2', '--draft', '--at=now', '--', '--not-a-flag']);
    expect(r.positionals).toEqual(['post', 'hello', '--not-a-flag']);
    expect(r.flags).toMatchObject({ to: ['tiktok,x', 'yt1'], media: ['m1', 'm2'], draft: true, at: 'now' });
  });
  it('rejects unknown options and missing values', () => {
    expect(() => parseArgs(['--nope'])).toThrow(/Unknown option --nope/);
    expect(() => parseArgs(['-z'])).toThrow(/Unknown option/);
    expect(() => parseArgs(['posts', '--limit'])).toThrow(/--limit needs a value/);
    expect(() => parseArgs(['--json=1'])).toThrow(/takes no value/);
  });
});

describe('resolveChannels', () => {
  it('maps networks to all their connected channels and keeps ids', () => {
    expect(resolveChannels(['tiktok', 'x1'], CHANNELS).map((c) => c.id)).toEqual(['tt1', 'tt2', 'x1']);
    expect(resolveChannels(['TikTok', 'tt1'], CHANNELS).map((c) => c.id)).toEqual(['tt1', 'tt2']);
    expect(resolveChannels(['twitter'], CHANNELS).map((c) => c.id)).toEqual(['x1']);
  });
  it('fails on unknown targets and lists the channels', () => {
    expect(() => resolveChannels(['linkedin'], CHANNELS)).toThrow(/No connected channel matches "linkedin".*tt1 \(tiktok/);
    expect(() => resolveChannels([], CHANNELS)).toThrow(/--to/);
  });
});

describe('run', () => {
  it('prints help and version without a key', async () => {
    const h = await cli(['--help'], { env: {} });
    expect(h.code).toBe(0);
    expect(h.out).toContain('postfree post "<text>"');
    const v = await cli(['--version'], { env: {} });
    expect(v.out).toBe(VERSION);
    expect((await cli([], { env: {} })).out).toContain('Usage:');
  });

  it('fails with exit 1 when no key is set, and accepts --key', async () => {
    const r = await cli(['channels'], { env: {} });
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/No API key/);
    const k = await cli(['channels', '--key', 'pf_flag'], { env: { POSTFREE_BASE_URL: 'https://example.test/api' } });
    expect(k.code).toBe(0);
    expect(k.calls[0].auth).toBe('Bearer pf_flag');
  });

  it('prints a table by default and JSON with --json', async () => {
    const t = await cli(['channels']);
    expect(t.calls[0]).toMatchObject({ method: 'GET', path: '/v1/channels', auth: 'Bearer pf_env' });
    expect(t.out.split('\n')[0]).toMatch(/^ID\s+NETWORK\s+NAME\s+HANDLE\s+STATUS$/);
    expect(t.out).toContain('TikTok main');
    const j = await cli(['channels', '--json']);
    expect(JSON.parse(j.out)).toEqual(CHANNELS);
  });

  it('builds list requests', async () => {
    expect((await cli(['media', '--unused'])).calls[0].path).toBe('/v1/media?filter=unused');
    expect((await cli(['posts', '--status', 'scheduled', '--limit', '5'])).calls[0].path).toBe('/v1/posts?status=scheduled&limit=5');
    expect((await cli(['posts', '--limit', 'abc'])).code).toBe(1);
    expect((await cli(['status'])).calls[0].path).toBe('/v1/status');
    expect((await cli(['get', 'p9'])).calls[0]).toMatchObject({ method: 'GET', path: '/v1/posts/p9' });
    expect((await cli(['cancel', 'p9'])).calls[0]).toMatchObject({ method: 'DELETE', path: '/v1/posts/p9' });
    expect((await cli(['schedule', 'p9', '--at', 'now'])).calls[0]).toMatchObject({ method: 'POST', path: '/v1/posts/p9/schedule', body: { scheduledAt: 'now' } });
    const noAt = await cli(['schedule', 'p9']);
    expect(noAt.code).toBe(1);
    expect(noAt.calls).toHaveLength(0);
    expect(noAt.err).toContain('--at');
    expect((await cli(['schedule', 'p9', '--at', '2027-01-01T10:00:00Z'])).calls[0].body).toEqual({ scheduledAt: '2027-01-01T10:00:00Z' });
    expect((await cli(['import', 'https://cdn.test/a.mp4', '--name', 'clip'])).calls[0]).toMatchObject({ method: 'POST', path: '/v1/media', body: { url: 'https://cdn.test/a.mp4', name: 'clip' } });
  });

  it('errors on unknown commands and missing ids', async () => {
    expect((await cli(['frobnicate'])).err).toMatch(/Unknown command/);
    const g = await cli(['get']);
    expect(g.code).toBe(1);
    expect(g.err).toMatch(/Missing post id/);
    expect(g.calls).toHaveLength(0);
  });

  it('posts to channels resolved from network names', async () => {
    const r = await cli(['post', 'Hello world', '--to', 'x,yt1', '--title', 'My video', '--media', 'm1', '--at', '2027-01-01T10:00:00Z']);
    expect(r.code).toBe(0);
    const post = r.calls.find((c) => c.path === '/v1/posts')!;
    expect(post.body).toEqual({ text: 'Hello world', channelIds: ['x1', 'yt1'], mediaIds: ['m1'], scheduledAt: '2027-01-01T10:00:00Z', title: 'My video', draft: false });
    expect(r.out).toContain('Post p1: scheduled');
  });

  it('saves drafts with --draft', async () => {
    const r = await cli(['post', 'Later', '--to', 'x1', '--draft']);
    expect(r.calls.find((c) => c.path === '/v1/posts')!.body).toMatchObject({ draft: true, scheduledAt: 'now' });
  });

  it('refuses TikTok without a privacy choice and lists the values', async () => {
    const r = await cli(['post', 'Hi', '--to', 'tiktok', '--media', 'm1']);
    expect(r.code).toBe(1);
    for (const v of TIKTOK_PRIVACY) expect(r.err).toContain(v);
    expect(r.err).toMatch(/never picks/);
    expect(r.err).toContain('--inbox');
    expect(r.calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('refuses TikTok by channel id too, and an invalid privacy value', async () => {
    expect((await cli(['post', 'Hi', '--to', 'tt1'])).err).toMatch(/needs a privacy setting/);
    const bad = await cli(['post', 'Hi', '--to', 'tiktok', '--privacy', 'PUBLIC']);
    expect(bad.code).toBe(1);
    expect(bad.err).toMatch(/--privacy must be one of PUBLIC_TO_EVERYONE/);
    expect(bad.calls).toHaveLength(0);
  });

  it('sets TikTok privacy or inbox on every TikTok channel', async () => {
    const p = await cli(['post', 'Hi', '--to', 'tiktok,x', '--media', 'm1', '--privacy', 'SELF_ONLY']);
    expect(p.calls.find((c) => c.path === '/v1/posts')!.body.settings).toEqual({ tt1: { privacy: 'SELF_ONLY' }, tt2: { privacy: 'SELF_ONLY' } });
    const i = await cli(['post', 'Hi', '--to', 'tt2', '--media', 'm1', '--inbox']);
    expect(i.calls.find((c) => c.path === '/v1/posts')!.body.settings).toEqual({ tt2: { mode: 'inbox' } });
    expect((await cli(['post', 'Hi', '--to', 'x', '--inbox'])).err).toMatch(/no TikTok channel/);
  });

  it('imports --media URLs first and posts their ids', async () => {
    const r = await cli(['post', 'Clip', '--to', 'tiktok', '--privacy', 'PUBLIC_TO_EVERYONE', '--media', 'https://cdn.test/clip.mp4', '--media', 'm2', '--json']);
    expect(r.code).toBe(0);
    expect(r.calls.map((c) => `${c.method} ${c.path}`)).toEqual(['GET /v1/channels', 'POST /v1/media', 'POST /v1/posts']);
    expect(r.calls[1].body).toEqual({ url: 'https://cdn.test/clip.mp4' });
    expect(r.calls[2].body.mediaIds).toEqual(['m-imported', 'm2']);
    expect(JSON.parse(r.out)).toMatchObject({ id: 'p1' });
  });

  it('reports API errors with issues and exits 1', async () => {
    const r = await cli(['post', 'Hi', '--to', 'x1'], { respond: (c) => (c.path === '/v1/posts' ? { status: 400, body: { error: 'Invalid input', issues: [{ path: 'scheduledAt', message: 'Required' }] } } : undefined) });
    expect(r.code).toBe(1);
    expect(r.err).toBe('Error (400): Invalid input: scheduledAt: Required');
  });

  it('validates posts --status against the API values', async () => {
    const r = await cli(['posts', '--status', 'cancelled']);
    expect(r.code).toBe(1);
    expect(r.calls).toHaveLength(0);
    expect(r.err).toBe('Error: --status must be one of draft, pending_approval, scheduled, publishing, published, partial, failed (got "cancelled").');
    expect((await cli(['posts', '--status', 'pending_approval'])).calls[0].path).toBe('/v1/posts?status=pending_approval');
  });

  it('refuses local files as --media before calling the API', async () => {
    for (const m of ['./clip.mp4', '../a.png', '/tmp/a.mp4', '~/Movies/a.mov', 'videos/a.mp4', 'C:\\clips\\a.mp4', 'package.json']) {
      const r = await cli(['post', 'Hi', '--to', 'x1', '--media', m]);
      expect(r.code, m).toBe(1);
      expect(r.calls, m).toHaveLength(0);
      expect(r.err, m).toContain("Local files aren't uploaded: use a public URL, or upload it in Postfree and pass its media id.");
    }
    expect(looksLocal('https://cdn.test/a/b.mp4')).toBe(false);
    expect(looksLocal('m_abc123')).toBe(false);
  });

  it('needs text or media', async () => {
    const r = await cli(['post', '--to', 'x1']);
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/needs text, --media, or both/);
  });
});
