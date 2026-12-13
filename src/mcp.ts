#!/usr/bin/env node
/**
 * postfree-mcp: a local stdio MCP server with the same 10 tools as Postfree's hosted server.
 * It calls the Postfree REST API with POSTFREE_API_KEY (Postfree → Settings → API & MCP).
 * No key, no install? Use the hosted connector instead: https://postfree.app/mcp (OAuth sign-in).
 *
 *   claude mcp add postfree -e POSTFREE_API_KEY=pf_... -- npx -y -p @postfree/postfree postfree-mcp
 */
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { Postfree, PostfreeError, POST_STATUSES, VERSION, type ClientOptions, type CreatePostInput } from './client.js';

export const HOSTED_MCP_URL = 'https://postfree.app/mcp';

export const MISSING_KEY_MESSAGE = `POSTFREE_API_KEY is not set, so this local Postfree MCP server cannot reach your workspace.
Create an API key in Postfree → Settings → API & MCP (https://postfree.app; keys start with "pf_"), then add it to this server's env, e.g.
  claude mcp add postfree -e POSTFREE_API_KEY=pf_... -- npx -y -p @postfree/postfree postfree-mcp
or in a JSON config: "env": { "POSTFREE_API_KEY": "pf_..." }, and restart the MCP client.
No key needed: add the hosted connector ${HOSTED_MCP_URL} instead (you sign in to Postfree with OAuth).`;

/** Same text as the hosted server's instructions (functions/src/mcp.ts). */
export const INSTRUCTIONS = `Postfree schedules and publishes posts to TikTok, YouTube Shorts, X, LinkedIn, Bluesky, Mastodon and more from one place.
Typical flow: list_channels -> (import_media for a video/image URL, or list_media filter=unused to reuse an uploaded one) -> create_post.
To save a post without scheduling or publishing it, use save_draft, not create_post: nothing goes out. A draft is scheduled later with schedule_post (or by the user in the Postfree calendar).
Rules: times are ISO 8601 (include a timezone offset or Z) or "now". TikTok posts need settings.<channelId>.privacy chosen by the user: ask them, never pick it yourself. Or, if the user wants to add a TikTok sound or finish in the app, set settings.<channelId>.mode = "inbox": the video goes to their TikTok drafts (no privacy needed; video captions are typed in the app). YouTube needs a video and a title (max 100 chars); settings.<channelId>.privacy can be "public" (default), "unlisted" or "private". X: posts with links are limited by plan; when a link won't be kept, create_post returns a warning and the link is removed from the X post (other networks are unaffected). Tell the user.
Different text per network: pass textByChannel { "<channelId>": "text" } (e.g. short for X, longer for LinkedIn); channels not listed use text.
If the workspace holds agent posts for approval, create_post and schedule_post return status "pending_approval" and a note: nothing goes out until the user approves it in Postfree. Tell the user.
Call get_status when the user asks how things are going, or before a big batch: it lists failed posts, channels to reconnect and posts waiting for approval.
Confirm with the user before publishing "now" to many channels.`;

/** Field schemas mirrored from the hosted API's CreatePostInput (functions/src/publicApi.ts). */
const P = {
  text: z.string().max(10000).default(''),
  channelIds: z.array(z.string()).min(1).max(50),
  mediaIds: z.array(z.string()).max(35).default([]),
  scheduledAt: z.string().default('now'),
  thread: z.array(z.string().max(10000)).max(24).default([]),
  title: z.string().max(100).optional(),
  settings: z.record(z.string(), z.record(z.string(), z.unknown())).default({}),
  draft: z.boolean().default(false),
  textByChannel: z.record(z.string(), z.string().max(10000)).default({}),
};

type ToolResult = { content: { type: 'text'; text: string }[]; structuredContent?: Record<string, unknown>; isError?: boolean };

const ok = (data: unknown): ToolResult => ({
  content: [{ type: 'text', text: JSON.stringify(data ?? null, null, 2) }],
  ...(data && typeof data === 'object' ? { structuredContent: (Array.isArray(data) ? { items: data } : data) as Record<string, unknown> } : {}),
});
const fail = (text: string): ToolResult => ({ isError: true, content: [{ type: 'text', text }] });
const errorText = (e: unknown): string => {
  if (e instanceof PostfreeError) {
    if (e.status === 401) return `${e.message}\nCheck POSTFREE_API_KEY (Postfree → Settings → API & MCP), or use the hosted connector ${HOSTED_MCP_URL}, which needs no key.`;
    return e.message;
  }
  return e instanceof Error ? e.message : 'Something went wrong.';
};

/** Drop the deprecated `draft` flag: the SDK method decides draft or not. */
const postInput = (a: Record<string, unknown>): CreatePostInput => {
  const { draft: _draft, ...rest } = a;
  return rest as unknown as CreatePostInput;
};

export interface BuildOptions extends ClientOptions {
  /** Use this client instead of creating one from apiKey / POSTFREE_API_KEY. */
  client?: Postfree;
}

/** Build the MCP server. Without an API key it still starts; every tool then explains how to get one. */
export function buildServer(opts: BuildOptions = {}): McpServer {
  let client: Postfree | null = opts.client ?? null;
  let keyError: string | null = null;
  if (!client) {
    try { client = new Postfree({ userAgent: `postfree-mcp/${VERSION}`, ...opts }); } catch { keyError = MISSING_KEY_MESSAGE; }
  }
  const run = async (fn: (c: Postfree) => Promise<unknown>): Promise<ToolResult> => {
    if (!client) return fail(keyError ?? MISSING_KEY_MESSAGE);
    try { return ok(await fn(client)); } catch (e) { return fail(errorText(e)); }
  };

  const server = new McpServer({
    name: 'postfree', title: 'Postfree', version: VERSION, websiteUrl: 'https://postfree.app',
    icons: [{ src: 'https://postfree.app/icon-192.png', mimeType: 'image/png', sizes: ['192x192'] }, { src: 'https://postfree.app/icon-512.png', mimeType: 'image/png', sizes: ['512x512'] }],
  }, { instructions: INSTRUCTIONS });

  server.registerTool('list_channels', {
    title: 'List connected channels',
    description: 'Social accounts connected to this Postfree workspace, with their ids, network, character limit and media requirements. Call this first: create_post needs channel ids.',
    annotations: { title: 'List connected channels', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, () => run((c) => c.channels()));

  server.registerTool('list_media', {
    title: 'List media library',
    description: 'Videos and images in the workspace library. Use filter "unused" to find videos that have not been scheduled or published yet.',
    inputSchema: { filter: z.enum(['all', 'unused', 'scheduled', 'published']).default('all'), limit: z.number().int().min(1).max(100).default(50) },
    annotations: { title: 'List media library', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, (a) => run((c) => c.media(a)));

  server.registerTool('import_media', {
    title: 'Import media from a URL',
    description: 'Download a public video or image (MP4, MOV, WebM, JPG, PNG, GIF, WebP; up to 512 MB) from an http(s) URL into the Postfree media library. Returns a media id for create_post. Postfree API reference: https://postfree.app/llms.txt',
    inputSchema: { url: z.url(), name: z.string().max(200).optional().describe('File name to show in the library') },
    annotations: { title: 'Import media from a URL', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  }, (a) => run((c) => c.importMedia(a)));

  server.registerTool('create_post', {
    title: 'Schedule or publish a post',
    description: 'Schedule a post to one or more channels, or publish it "now". This sends the post to the networks at scheduledAt. To save a post without scheduling it, use save_draft. Media must already be in the library (import_media or list_media).',
    inputSchema: {
      text: P.text.describe('Caption / post text'),
      channelIds: P.channelIds.describe('Channel ids from list_channels'),
      mediaIds: P.mediaIds.describe('Media ids from import_media or list_media'),
      scheduledAt: P.scheduledAt.describe('ISO 8601 time with offset, e.g. 2026-11-05T18:00:00-05:00, or "now"'),
      thread: P.thread.describe('Follow-up posts for a thread (X, Bluesky, Mastodon)'),
      title: P.title.describe('YouTube video title'),
      settings: P.settings.describe('Per-channel settings keyed by channel id, e.g. TikTok { privacy, allowComment, allowDuet, allowStitch, autoAddMusic } or { mode: "inbox" }. autoAddMusic (photo posts only, default true): TikTok adds a recommended song; it cannot pick a specific or trending sound, and videos keep the audio in the file'),
      textByChannel: P.textByChannel.describe('Different text per network, keyed by channel id, e.g. a short version for X and a longer one for LinkedIn. Channels not listed use text.'),
      draft: P.draft.describe('Deprecated: use the save_draft tool. true saves a draft instead of scheduling.'),
    },
    annotations: { title: 'Schedule or publish a post', readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  }, (a) => run((c) => (a.draft ? c.saveDraft(postInput(a)) : c.createPost(postInput(a)))));

  // Its own tool so a client's approval prompt says "Save a draft": the person can see nothing will be published.
  server.registerTool('save_draft', {
    title: 'Save a draft',
    description: 'Save a post as a draft in Postfree. Nothing is published or scheduled and nothing leaves Postfree: the draft waits in the calendar until it is scheduled with schedule_post or by the user there. Drafts do not count toward the monthly post limit. Same fields as create_post. Remove a draft with cancel_post.',
    inputSchema: {
      text: P.text.describe('Caption / post text'),
      channelIds: P.channelIds.describe('Channel ids from list_channels'),
      mediaIds: P.mediaIds.describe('Media ids from import_media or list_media'),
      scheduledAt: z.string().optional().describe('Planned time, shown in the calendar: ISO 8601 with offset. The draft is NOT published at this time. Default: now'),
      thread: P.thread.describe('Follow-up posts for a thread (X, Bluesky, Mastodon)'),
      title: P.title.describe('YouTube video title'),
      settings: P.settings.describe('Per-channel settings keyed by channel id, as in create_post'),
      textByChannel: P.textByChannel.describe('Different text per network, keyed by channel id, as in create_post'),
    },
    annotations: { title: 'Save a draft', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, (a) => run((c) => c.saveDraft({ ...postInput(a), scheduledAt: a.scheduledAt ?? 'now' })));

  server.registerTool('schedule_post', {
    title: 'Schedule a draft',
    description: 'Schedule a saved draft (from save_draft, or written in the app) so it goes out to its channels at scheduledAt, or publish it "now". Also moves an already scheduled post to a new time, and retries a failed or partly failed post (only the channels that did not publish are sent again; a channel whose error says the post may already be there is skipped unless listed in channelIds). To retry only some channels, pass channelIds (see the deliveries from get_post). The same plan limits and network rules as create_post apply. Find drafts with list_posts status=draft.',
    inputSchema: { id: z.string().describe('Post id from save_draft or list_posts'), scheduledAt: z.string().describe('ISO 8601 time with offset, e.g. 2026-11-05T18:00:00-05:00, or "now"'), channelIds: z.array(z.string()).min(1).max(50).optional().describe('Retry of a failed post only: the channel ids to send again. Other channels are left as they are.') },
    annotations: { title: 'Schedule a draft', readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  }, (a) => run((c) => c.schedulePost(a.id, a.scheduledAt, a.channelIds)));

  server.registerTool('get_status', {
    title: 'Check workspace status',
    description: "Is everything OK? One summary of the workspace: posts that failed in the last 7 days (with the error per channel), channels that need reconnecting, posts waiting for approval, posts paused by a plan limit, TikTok inbox drafts not posted yet, the next 5 posts and this month's post usage.",
    annotations: { title: 'Check workspace status', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, () => run((c) => c.status()));

  server.registerTool('list_posts', {
    title: 'List posts',
    description: 'Posts in the workspace, newest scheduled time first. `channels` lists every channel each post goes to (network and name); `deliveries` has the status per channel ("pending" until it goes out) and links once published.',
    inputSchema: {
      status: z.enum(POST_STATUSES).optional(),
      from: z.string().optional().describe('ISO time; only posts scheduled at or after this'),
      to: z.string().optional().describe('ISO time; only posts scheduled before this'),
      limit: z.number().int().min(1).max(100).default(20),
    },
    annotations: { title: 'List posts', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, (a) => run((c) => c.posts(a)));

  server.registerTool('get_post', {
    title: 'Get a post',
    description: 'One post: the channels it goes to, its delivery status per channel ("pending" until it goes out) and the published URL when available.',
    inputSchema: { id: z.string() },
    annotations: { title: 'Get a post', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, (a) => run((c) => c.getPost(a.id)));

  server.registerTool('cancel_post', {
    title: 'Cancel a post',
    description: 'Delete a draft or scheduled post that has not been published. Already-published posts are not removed from the networks.',
    inputSchema: { id: z.string() },
    annotations: { title: 'Cancel a post', readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  }, (a) => run((c) => c.cancelPost(a.id)));

  return server;
}

/** Run over stdio. Logs go to stderr only: stdout carries the MCP protocol. */
export async function main(argv = process.argv.slice(2)): Promise<void> {
  if (argv.includes('--help') || argv.includes('-h')) {
    process.stderr.write(`postfree-mcp ${VERSION}: Postfree MCP server over stdio.
Env: POSTFREE_API_KEY (required; Postfree → Settings → API & MCP), POSTFREE_BASE_URL (optional).
Add to Claude Code: claude mcp add postfree -e POSTFREE_API_KEY=pf_... -- npx -y -p @postfree/postfree postfree-mcp
Remote (no key, OAuth): ${HOSTED_MCP_URL}
`);
    return;
  }
  if (argv.includes('--version') || argv.includes('-v')) { process.stdout.write(`${VERSION}\n`); return; }
  if (!process.env.POSTFREE_API_KEY) process.stderr.write(`[postfree-mcp] ${MISSING_KEY_MESSAGE}\n`);
  const server = buildServer();
  await server.connect(new StdioServerTransport());
}

const isMain = (() => {
  try { return !!process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; }
})();
if (isMain) main().catch((e) => { process.stderr.write(`[postfree-mcp] ${e instanceof Error ? e.stack ?? e.message : String(e)}\n`); process.exit(1); });
