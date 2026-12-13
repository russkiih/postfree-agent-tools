#!/usr/bin/env node
/**
 * postfree CLI. Zero runtime dependencies: argv is parsed by hand.
 * Key: POSTFREE_API_KEY (or --key). Docs: https://postfree.app/llms.txt
 */
import { existsSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { Postfree, PostfreeError, POST_STATUSES, TIKTOK_PRIVACY, VERSION, type CreatePostInput, type PostStatus } from './client.js';

export interface CliIO {
  /** Environment (POSTFREE_API_KEY, POSTFREE_BASE_URL). */
  env?: Record<string, string | undefined>;
  /** Custom fetch (tests). */
  fetch?: typeof fetch;
  out?: (s: string) => void;
  err?: (s: string) => void;
}

export class CliError extends Error {}

const HELP = `postfree ${VERSION}: schedule and publish social posts from your terminal.

Usage:
  postfree channels                          Connected channels (id, network, name, status)
  postfree status                            Failed posts, channels to reconnect, usage
  postfree media [--unused | --filter all|unused|scheduled|published] [--limit n]
                                             Media library
  postfree import <url> [--name n]           Import a video or image from a public URL
  postfree posts [--status s] [--limit n] [--from ISO] [--to ISO]
                                             Status: ${POST_STATUSES.join(', ')}
  postfree get <postId>                      One post with per-channel results and links
  postfree cancel <postId>                   Cancel a scheduled post or delete a draft
  postfree schedule <postId> --at <ISO|now>  Schedule a draft, move a post or retry a failed one
  postfree post "<text>" --to <channelId|network>[,...] [options]

Post options:
  --to <ids>         Channel ids or network names (e.g. tiktok,x). A network means all its connected channels.
  --media <id|url>   Media id, or a public http(s) URL (imported first). Local files are not uploaded. Repeatable.
  --at <ISO|now>     When to publish (ISO 8601 with offset or Z). Default: now.
  --draft            Save as a draft: nothing goes out until it is scheduled.
  --title <t>        Video title (YouTube, max 100 characters).
  --thread <text>    Extra post in a thread (X, Bluesky, Mastodon). Repeatable.
  --privacy <value>  TikTok privacy, chosen by you: ${TIKTOK_PRIVACY.join(', ')}.
  --inbox            Send TikTok videos to your TikTok drafts instead (add a sound and post in the app).

Global options:
  --json             Print raw JSON
  --key <pf_...>     API key (default: POSTFREE_API_KEY). Avoid it: a key on the command line ends up
                     in your shell history and the process list. Prefer POSTFREE_API_KEY.
  --help, -h         Show this help
  --version, -v      Show the version

Get a key: Postfree > Settings > API & MCP (https://postfree.app).`;

type Flags = Record<string, string | boolean | string[]>;
const BOOL = new Set(['json', 'draft', 'inbox', 'unused', 'help', 'version']);
const MULTI = new Set(['to', 'media', 'thread']);
const VALUE = new Set(['key', 'at', 'name', 'status', 'limit', 'from', 'to', 'media', 'title', 'privacy', 'thread', 'filter']);
const ALIAS: Record<string, string> = { h: 'help', v: 'version' };

/** Split argv into positionals and flags. Supports `--flag value`, `--flag=value`, `--` and repeated flags. */
export function parseArgs(argv: string[]): { positionals: string[]; flags: Flags } {
  const positionals: string[] = []; const flags: Flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') { positionals.push(...argv.slice(i + 1)); break; }
    if (!a.startsWith('-') || a === '-') { positionals.push(a); continue; }
    const m = a.match(/^--?([^=]+)(?:=(.*))?$/s);
    const name = m ? ALIAS[m[1]] ?? m[1] : a;
    if (!m || (!BOOL.has(name) && !VALUE.has(name)) || (a.startsWith('-') && !a.startsWith('--') && !ALIAS[m[1]])) throw new CliError(`Unknown option ${a}. Run postfree --help.`);
    let value: string | boolean;
    if (BOOL.has(name)) {
      if (m[2] !== undefined) throw new CliError(`--${name} takes no value.`);
      value = true;
    } else if (m[2] !== undefined) value = m[2];
    else {
      if (i + 1 >= argv.length) throw new CliError(`--${name} needs a value.`);
      value = argv[++i];
    }
    if (MULTI.has(name)) flags[name] = [...((flags[name] as string[] | undefined) ?? []), String(value)];
    else flags[name] = value;
  }
  return { positionals, flags };
}

const str = (f: Flags, k: string) => (typeof f[k] === 'string' ? (f[k] as string) : undefined);
/** Repeated values; --to also accepts commas (--to a,b --to c → [a, b, c]). --media is not split: URLs can contain commas. */
const list = (f: Flags, k: string) => ((f[k] as string[] | undefined) ?? []).flatMap((v) => (k === 'to' ? v.split(',') : [v])).map((v) => v.trim()).filter(Boolean);
const isUrl = (s: string) => /^https?:\/\//i.test(s);
/** A --media value that is a local path, not a media id or URL. */
export const looksLocal = (s: string) =>
  !isUrl(s) && (s.startsWith('~') || /[\\/]/.test(s) || existsSync(s)); // covers ./ ../ / C:\ and any path separator
const LOCAL_MEDIA = "Local files aren't uploaded: use a public URL, or upload it in Postfree and pass its media id.";

function intFlag(f: Flags, k: string): number | undefined {
  const v = str(f, k); if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw new CliError(`--${k} must be a positive whole number.`);
  return n;
}

function needArg(pos: string[], i: number, what: string, usage: string): string {
  const v = pos[i];
  if (!v) throw new CliError(`Missing ${what}. Usage: ${usage}`);
  return v;
}

// ---------- output ----------

function table(rows: Record<string, unknown>[], cols: string[]): string {
  if (!rows.length) return '(none)';
  const cell = (v: unknown) => { const s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v); const one = s.replace(/\s+/g, ' '); return one.length > 60 ? `${one.slice(0, 57)}...` : one; };
  const data = rows.map((r) => cols.map((c) => cell(r[c])));
  const w = cols.map((c, i) => Math.max(c.length, ...data.map((d) => d[i].length)));
  const line = (vals: string[]) => vals.map((v, i) => (i === vals.length - 1 ? v : v.padEnd(w[i]))).join('  ').trimEnd();
  return [line(cols.map((c) => c.toUpperCase())), ...data.map(line)].join('\n');
}

function postLines(p: any): string {
  const lines = [`Post ${p.id}: ${p.status}${p.scheduledAt ? ` at ${p.scheduledAt}` : ''}`];
  if (Array.isArray(p.channels) && p.channels.length) lines.push(`Channels: ${p.channels.map((c: any) => `${c.name ?? c.id}${c.network ? ` (${c.network})` : ''}`).join(', ')}`);
  if (p.note) lines.push(`Note: ${p.note}`);
  for (const w of p.warnings ?? []) lines.push(`Warning: ${w}`);
  if (p.appUrl) lines.push(`Open: ${String(p.appUrl).startsWith('/') ? `https://postfree.app${p.appUrl}` : p.appUrl}`);
  return lines.join('\n');
}

function postDetail(p: any): string {
  const lines = [`Post ${p.id}: ${p.status}`, `Scheduled: ${p.scheduledAt ?? '-'}${p.publishedAt ? `  Published: ${p.publishedAt}` : ''}`];
  if (p.text) lines.push(`Text: ${p.text}`);
  if (p.mediaIds?.length) lines.push(`Media: ${p.mediaIds.join(', ')}`);
  const rows = (p.channels ?? []).map((c: any) => { const d = p.deliveries?.[c.id] ?? {}; return { channel: c.name ?? c.id, network: c.network, status: d.status, link: d.url ?? d.error ?? d.note ?? '' }; });
  if (rows.length) lines.push('', table(rows, ['channel', 'network', 'status', 'link']));
  return lines.join('\n');
}

function statusText(s: any): string {
  const lines = [s.summary ?? ''];
  if (s.workspace) lines.push(`Workspace: ${s.workspace.name} (${s.workspace.plan}, ${s.workspace.timezone})`);
  if (s.usage) lines.push(`Posts this month: ${s.usage.postsThisMonth}${s.usage.postsPerMonth !== null && s.usage.postsPerMonth !== undefined ? ` of ${s.usage.postsPerMonth}` : ''}`);
  if (s.channels) lines.push(`Channels: ${s.channels.active} of ${s.channels.connected} active`);
  for (const c of s.channels?.needsAttention ?? []) lines.push(`  ! ${c.name} (${c.network}): ${c.fix}`);
  for (const p of s.failedLast7Days ?? []) lines.push(`  ! Failed ${p.id} ${p.scheduledAt}: ${(p.errors ?? []).map((e: any) => `${e.channel}: ${e.error}`).join('; ')}`);
  for (const p of s.waitingForApproval ?? []) lines.push(`  Waiting for approval: ${p.id} ${p.scheduledAt} ${p.text}`);
  if (s.upcoming?.length) lines.push('', 'Upcoming:', table(s.upcoming.map((p: any) => ({ ...p, channels: (p.channels ?? []).join(', ') })), ['id', 'scheduledAt', 'channels', 'text']));
  if (s.appUrl) lines.push('', `Open: ${s.appUrl}`);
  return lines.join('\n');
}

// ---------- post ----------

/** Turn --to values into channel ids. A value is a channel id, or a network name meaning all its connected channels. */
export function resolveChannels(targets: string[], channels: any[]): any[] {
  if (!targets.length) throw new CliError('Say where to post with --to <channelId|network>[,...]. Run postfree channels to see them.');
  const out = new Map<string, any>();
  for (const t of targets) {
    const byId = channels.find((c) => c.id === t);
    if (byId) { out.set(byId.id, byId); continue; }
    const net = t.toLowerCase() === 'twitter' ? 'x' : t.toLowerCase();
    const matches = channels.filter((c) => String(c.network).toLowerCase() === net && c.status !== 'disabled');
    if (!matches.length) {
      const avail = channels.map((c) => `${c.id} (${c.network}, ${c.name})`).join(', ') || 'none connected';
      throw new CliError(`No connected channel matches "${t}". Channels: ${avail}.`);
    }
    for (const c of matches) out.set(c.id, c);
  }
  return [...out.values()];
}

async function cmdPost(pf: Postfree, pos: string[], f: Flags, say: (s: string) => void): Promise<unknown> {
  const text = pos.slice(1).join(' ');
  const mediaArgs = list(f, 'media');
  const thread = (f.thread as string[] | undefined) ?? [];
  const local = mediaArgs.find(looksLocal);
  if (local) throw new CliError(`${LOCAL_MEDIA} (--media ${local})`);
  if (!text.trim() && !mediaArgs.length) throw new CliError('A post needs text, --media, or both. Usage: postfree post "<text>" --to <channel> [--media <id|url>]');
  const privacy = str(f, 'privacy'); const inbox = f.inbox === true;
  if (privacy && inbox) throw new CliError('Use --privacy or --inbox, not both.');
  if (privacy && !(TIKTOK_PRIVACY as readonly string[]).includes(privacy)) throw new CliError(`--privacy must be one of ${TIKTOK_PRIVACY.join(', ')}.`);

  const channels = resolveChannels(list(f, 'to'), await pf.channels());
  const tiktok = channels.filter((c) => c.network === 'tiktok');
  if (tiktok.length && !privacy && !inbox) {
    throw new CliError(`TikTok (${tiktok.map((c) => c.name).join(', ')}) needs a privacy setting that you choose; postfree never picks one.\n` +
      `Add --privacy with one of: ${TIKTOK_PRIVACY.join(', ')}\n` +
      'Or add --inbox to send the video to your TikTok drafts and finish it in the app.');
  }
  if ((privacy || inbox) && !tiktok.length) throw new CliError('--privacy and --inbox are TikTok settings, but no TikTok channel is in --to.');

  const settings: Record<string, Record<string, unknown>> = {};
  for (const c of tiktok) settings[c.id] = inbox ? { mode: 'inbox' } : { privacy };

  const mediaIds: string[] = [];
  for (const m of mediaArgs) {
    if (isUrl(m)) { say(`Importing ${m} ...`); const item = await pf.importMedia({ url: m }); mediaIds.push(item.id); }
    else mediaIds.push(m);
  }

  const input: CreatePostInput = {
    text, channelIds: channels.map((c) => c.id), mediaIds, scheduledAt: str(f, 'at') ?? 'now',
    ...(thread.length ? { thread } : {}), ...(str(f, 'title') ? { title: str(f, 'title') } : {}), ...(Object.keys(settings).length ? { settings } : {}),
  };
  return f.draft === true ? pf.saveDraft(input) : pf.createPost(input);
}

// ---------- main ----------

/** Run the CLI. Returns the exit code (0 ok, 1 error). */
export async function run(argv: string[], io: CliIO = {}): Promise<number> {
  const env = io.env ?? process.env;
  const out = io.out ?? ((s: string) => process.stdout.write(s + '\n'));
  const err = io.err ?? ((s: string) => process.stderr.write(s + '\n'));
  let json = false;
  try {
    const { positionals: pos, flags: f } = parseArgs(argv);
    json = f.json === true;
    if (f.version) { out(VERSION); return 0; }
    const cmd = pos[0];
    if (f.help || !cmd || cmd === 'help') { out(HELP); return 0; }
    const known = ['channels', 'status', 'media', 'import', 'posts', 'get', 'cancel', 'schedule', 'post'];
    if (!known.includes(cmd)) throw new CliError(`Unknown command "${cmd}". Run postfree --help.`);

    const status = str(f, 'status');
    if (cmd === 'posts' && status !== undefined && !(POST_STATUSES as readonly string[]).includes(status)) throw new CliError(`--status must be one of ${POST_STATUSES.join(', ')} (got "${status}").`);
    const filter = f.unused === true ? 'unused' : str(f, 'filter');
    if (cmd === 'media' && filter && !['all', 'unused', 'scheduled', 'published'].includes(filter)) throw new CliError(`--filter must be one of: all, unused, scheduled, published.`);
    if (cmd === 'schedule' && !str(f, 'at')) throw new CliError('schedule needs --at <ISO time> or --at now (publishes immediately).');

    const apiKey = str(f, 'key') ?? env.POSTFREE_API_KEY;
    if (!apiKey) throw new CliError('No API key. Set POSTFREE_API_KEY=pf_... or pass --key pf_... Create one in Postfree > Settings > API & MCP (https://postfree.app).');
    const pf = new Postfree({ apiKey, baseUrl: env.POSTFREE_BASE_URL, fetch: io.fetch, userAgent: 'postfree-cli' });
    const show = (data: unknown, human: () => string) => out(json ? JSON.stringify(data, null, 2) : human());
    const say = (s: string) => { if (!json) err(s); };

    switch (cmd) {
      case 'channels': { const d = await pf.channels(); show(d, () => table(d, ['id', 'network', 'name', 'handle', 'status'])); break; }
      case 'status': { const d = await pf.status(); show(d, () => statusText(d)); break; }
      case 'media': {
        const d = await pf.media({ filter: filter as 'all' | 'unused' | 'scheduled' | 'published' | undefined, limit: intFlag(f, 'limit') });
        show(d, () => table(d, ['id', 'type', 'name', 'usage', 'createdAt'])); break;
      }
      case 'import': {
        const url = needArg(pos, 1, 'URL', 'postfree import <url> [--name n]');
        if (!isUrl(url)) throw new CliError('import needs a public http(s) URL.');
        const d = await pf.importMedia({ url, ...(str(f, 'name') ? { name: str(f, 'name') } : {}) });
        show(d, () => `Imported ${d.type ?? 'media'} ${d.id}${d.name ? ` (${d.name})` : ''}. Use it with: postfree post "..." --to <channel> --media ${d.id}`); break;
      }
      case 'posts': {
        const d = await pf.posts({ status: status as PostStatus | undefined, from: str(f, 'from'), to: list(f, 'to')[0], limit: intFlag(f, 'limit') });
        show(d, () => table(d.map((p: any) => ({ ...p, channels: (p.channels ?? []).map((c: any) => c.network ?? c.id).join(',') })), ['id', 'status', 'scheduledAt', 'channels', 'text'])); break;
      }
      case 'get': { const d = await pf.getPost(needArg(pos, 1, 'post id', 'postfree get <postId>')); show(d, () => postDetail(d)); break; }
      case 'cancel': { const id = needArg(pos, 1, 'post id', 'postfree cancel <postId>'); const d = await pf.cancelPost(id); show(d, () => `Cancelled ${id}.`); break; }
      case 'schedule': {
        const id = needArg(pos, 1, 'post id', 'postfree schedule <postId> --at <ISO|now>');
        const at = str(f, 'at')!;
        if (at === 'now') say('Publishing now.');
        const d = await pf.schedulePost(id, at); show(d, () => postLines(d)); break;
      }
      case 'post': { const d: any = await cmdPost(pf, pos, f, say); show(d, () => postLines(d)); break; }
    }
    return 0;
  } catch (e) {
    const msg = e instanceof PostfreeError ? `Error${e.status ? ` (${e.status})` : ''}: ${e.message}` : e instanceof CliError ? `Error: ${e.message}` : `Error: ${e instanceof Error ? e.message : String(e)}`;
    if (json) out(JSON.stringify({ error: e instanceof Error ? e.message : String(e), ...(e instanceof PostfreeError ? { status: e.status, body: e.body } : {}) }, null, 2));
    err(msg);
    return 1;
  }
}

function isMain(): boolean {
  try { return !!process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href; } catch { return false; }
}

if (isMain()) run(process.argv.slice(2)).then((code) => { process.exitCode = code; });
