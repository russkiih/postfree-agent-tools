import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { buildServer, INSTRUCTIONS, HOSTED_MCP_URL } from './mcp.js';

type Call = { url: string; method: string; headers: Record<string, string>; body: any };

function mockFetch(respond: (c: Call) => { status?: number; json: unknown } = () => ({ json: { data: { id: 'p1', status: 'scheduled' } } })) {
  const calls: Call[] = [];
  const fetch = vi.fn(async (url: string, init: RequestInit = {}) => {
    const call: Call = { url, method: init.method ?? 'GET', headers: init.headers as Record<string, string>, body: init.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(call);
    const r = respond(call);
    return new Response(JSON.stringify(r.json), { status: r.status ?? 200, headers: { 'Content-Type': 'application/json' } });
  });
  return { fetch: fetch as unknown as typeof globalThis.fetch, calls };
}

async function connect(opts: Parameters<typeof buildServer>[0]) {
  const server = buildServer(opts);
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await server.connect(st);
  const client = new Client({ name: 'test', version: '0.0.0' });
  await client.connect(ct);
  return client;
}

const text = (r: any) => (r.content as { text: string }[])[0].text;
const savedKey = process.env.POSTFREE_API_KEY;
afterEach(() => { if (savedKey === undefined) delete process.env.POSTFREE_API_KEY; else process.env.POSTFREE_API_KEY = savedKey; });

describe('postfree-mcp', () => {
  it('lists the same 10 tools as the hosted server, with its instructions', async () => {
    const client = await connect({ apiKey: 'pf_test', fetch: mockFetch().fetch });
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      ['cancel_post', 'create_post', 'get_post', 'get_status', 'import_media', 'list_channels', 'list_media', 'list_posts', 'save_draft', 'schedule_post'],
    );
    expect(client.getInstructions()).toBe(INSTRUCTIONS);
    const create = tools.find((t) => t.name === 'create_post')!;
    expect(create.inputSchema.required).toEqual(['channelIds']);
    expect(create.annotations?.destructiveHint).toBe(true);
    expect(tools.find((t) => t.name === 'save_draft')!.annotations?.destructiveHint).toBe(false);
  });

  it('create_post sends the post to POST /v1/posts with draft:false and the key', async () => {
    const { fetch, calls } = mockFetch(() => ({ json: { data: { id: 'p1', status: 'pending_approval', note: 'Waiting for approval' } } }));
    const client = await connect({ apiKey: 'pf_test', baseUrl: 'https://example.test/api', fetch });
    const r = await client.callTool({ name: 'create_post', arguments: {
      text: 'Hello', channelIds: ['tt1'], mediaIds: ['m1'], scheduledAt: '2026-12-10T18:00:00Z',
      settings: { tt1: { privacy: 'SELF_ONLY' } }, textByChannel: { x1: 'short' },
    } });
    expect(r.isError).toBeFalsy();
    expect(JSON.parse(text(r))).toEqual({ id: 'p1', status: 'pending_approval', note: 'Waiting for approval' });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://example.test/api/v1/posts');
    expect(calls[0].method).toBe('POST');
    expect(calls[0].headers.Authorization).toBe('Bearer pf_test');
    expect(calls[0].body).toMatchObject({
      text: 'Hello', channelIds: ['tt1'], mediaIds: ['m1'], scheduledAt: '2026-12-10T18:00:00Z',
      settings: { tt1: { privacy: 'SELF_ONLY' } }, textByChannel: { x1: 'short' }, draft: false,
    });
  });

  it('save_draft always sends draft:true (and scheduledAt defaults to now)', async () => {
    const { fetch, calls } = mockFetch(() => ({ json: { data: { id: 'd1', status: 'draft' } } }));
    const client = await connect({ apiKey: 'pf_test', fetch });
    const r = await client.callTool({ name: 'save_draft', arguments: { text: 'Later', channelIds: ['li1'], draft: false } });
    expect(r.isError).toBeFalsy();
    expect(calls[0].body).toMatchObject({ text: 'Later', channelIds: ['li1'], scheduledAt: 'now', draft: true });
  });

  it('schedule_post, get_post, cancel_post and list_posts hit the right endpoints', async () => {
    const { fetch, calls } = mockFetch(() => ({ json: { data: [] } }));
    const client = await connect({ apiKey: 'pf_test', baseUrl: 'https://example.test/api', fetch });
    await client.callTool({ name: 'schedule_post', arguments: { id: 'd1', scheduledAt: 'now' } });
    await client.callTool({ name: 'get_post', arguments: { id: 'd1' } });
    await client.callTool({ name: 'cancel_post', arguments: { id: 'd1' } });
    await client.callTool({ name: 'list_posts', arguments: { status: 'draft' } });
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      'POST https://example.test/api/v1/posts/d1/schedule',
      'GET https://example.test/api/v1/posts/d1',
      'DELETE https://example.test/api/v1/posts/d1',
      'GET https://example.test/api/v1/posts?status=draft&limit=20',
    ]);
    expect(calls[0].body).toEqual({ scheduledAt: 'now' });
  });

  it('schedule_post passes channelIds for a retry of some channels, like the hosted tool', async () => {
    const { fetch, calls } = mockFetch(() => ({ json: { data: {} } }));
    const client = await connect({ apiKey: 'pf_test', baseUrl: 'https://example.test/api', fetch });
    await client.callTool({ name: 'schedule_post', arguments: { id: 'p1', scheduledAt: 'now', channelIds: ['yt1'] } });
    expect(calls[0].body).toEqual({ scheduledAt: 'now', channelIds: ['yt1'] });
  });

  it('API errors come back as isError with the message', async () => {
    const { fetch } = mockFetch(() => ({ status: 400, json: { error: { message: 'TikTok needs a privacy setting chosen by the user.' } } }));
    const client = await connect({ apiKey: 'pf_test', fetch });
    const r = await client.callTool({ name: 'create_post', arguments: { text: 'x', channelIds: ['tt1'] } });
    expect(r.isError).toBe(true);
    expect(text(r)).toBe('TikTok needs a privacy setting chosen by the user.');
  });

  it('starts without an API key; every tool explains how to get one', async () => {
    delete process.env.POSTFREE_API_KEY;
    const { fetch, calls } = mockFetch();
    const client = await connect({ fetch });
    expect((await client.listTools()).tools).toHaveLength(10);
    const r = await client.callTool({ name: 'list_channels', arguments: {} });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain('POSTFREE_API_KEY');
    expect(text(r)).toContain('Settings → API & MCP');
    expect(text(r)).toContain(HOSTED_MCP_URL);
    expect(calls).toHaveLength(0);
  });
});

describe('install commands in source and docs', () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
  const files = [
    ...readdirSync(join(root, 'src')).filter((n) => n.endsWith('.ts') && !n.endsWith('.test.ts')).map((n) => join(root, 'src', n)),
    join(root, 'README.md'), ...walk(join(root, 'skills')), ...walk(join(root, 'examples')),
  ];

  it('never tell people to run the non-existent (squattable) package postfree-mcp', () => {
    expect(files.length).toBeGreaterThan(5);
    // npx (with or without -y) plus a bare postfree-mcp would install some other package called postfree-mcp, not ours.
    // Also the JSON-config form: "args": ["-y", "postfree-mcp"].
    const bad = /npx\s+(-y\s+)?postfree-mcp|"-y"\s*,\s*"postfree-mcp"/;
    const hits = files.filter((f) => bad.test(readFileSync(f, 'utf8'))).map((f) => relative(root, f));
    expect(hits).toEqual([]);
  });

  it('the MCP install command names the postfree package', () => {
    expect(readFileSync(join(root, 'src', 'mcp.ts'), 'utf8')).toContain('npx -y -p @postfree/postfree postfree-mcp');
  });
});
