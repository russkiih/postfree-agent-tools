/**
 * Postfree API client. Zero dependencies (uses global fetch, Node 20+).
 * Docs: https://postfree.app/llms.txt  ·  Get a key: Postfree → Settings → API & MCP (starts with "pf_").
 */

export const DEFAULT_BASE_URL = 'https://postfree.app/api';

/** Same values as PostStatus in Postfree's shared/types.ts. */
export const POST_STATUSES = ['draft', 'pending_approval', 'scheduled', 'publishing', 'published', 'partial', 'failed'] as const;
export type PostStatus = (typeof POST_STATUSES)[number];

export interface CreatePostInput {
  /** Post text. */
  text?: string;
  /** Channel ids from channels(). At least one. */
  channelIds: string[];
  /** Media ids from importMedia() or media(). */
  mediaIds?: string[];
  /** ISO 8601 time with a timezone offset or Z, or "now" (default). */
  scheduledAt?: string;
  /** Extra posts in a thread (X, Bluesky, Mastodon). */
  thread?: string[];
  /** Video title for YouTube (max 100 characters). Required for YouTube. */
  title?: string;
  /**
   * Per-channel settings, keyed by channel id. TikTok needs { privacy } chosen by the user
   * (one of the options the account offers), or { mode: "inbox" } to send it to the user's TikTok drafts.
   */
  settings?: Record<string, Record<string, unknown>>;
  /** Different text per channel: { "<channelId>": "text" }. */
  textByChannel?: Record<string, string>;
}

export interface ClientOptions {
  /** API key ("pf_..."). Defaults to process.env.POSTFREE_API_KEY. */
  apiKey?: string;
  /** Defaults to process.env.POSTFREE_BASE_URL or https://postfree.app/api */
  baseUrl?: string;
  /** Custom fetch (tests). */
  fetch?: typeof fetch;
  /** Sent as User-Agent suffix, e.g. "my-agent/1.0". */
  userAgent?: string;
}

export class PostfreeError extends Error {
  constructor(message: string, public status: number, public body?: unknown) {
    super(message);
    this.name = 'PostfreeError';
  }
}

export const VERSION = '0.1.0';

/** TikTok privacy values the API accepts. The user must choose one; never pick it for them. */
export const TIKTOK_PRIVACY = ['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'FOLLOWER_OF_CREATOR', 'SELF_ONLY'] as const;
export type TikTokPrivacy = (typeof TIKTOK_PRIVACY)[number];

/** A non-JSON body (an HTML error page, a proxy message) as one short line: tags stripped, at most ~200 characters. */
export function shortText(text: string, max = 200): string {
  const plain = text.replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  return plain.length > max ? `${plain.slice(0, max - 3).trimEnd()}...` : plain;
}

/** Build a readable message from an error body `{ error, issues?: [{ path, message }] }`. */
function errorMessage(json: any, text: string, res: { status: number; statusText: string }): string {
  const raw = json?.error?.message ?? json?.error ?? json?.message ?? (shortText(text) || res.statusText || `HTTP ${res.status}`);
  let msg = typeof raw === 'string' ? raw : JSON.stringify(raw);
  const issues = Array.isArray(json?.issues) ? json.issues : Array.isArray(json?.error?.issues) ? json.error.issues : [];
  if (issues.length) {
    const parts = issues.map((i: any) => {
      const path = Array.isArray(i?.path) ? i.path.join('.') : i?.path;
      return path ? `${path}: ${i?.message ?? 'invalid'}` : String(i?.message ?? 'invalid');
    });
    msg = `${msg}: ${parts.join('; ')}`;
  }
  return msg;
}

export class Postfree {
  private apiKey: string;
  private baseUrl: string;
  private f: typeof fetch;
  private ua: string;

  constructor(opts: ClientOptions = {}) {
    const env = typeof process !== 'undefined' ? process.env : ({} as Record<string, string | undefined>);
    this.apiKey = opts.apiKey ?? env.POSTFREE_API_KEY ?? '';
    this.baseUrl = (opts.baseUrl ?? env.POSTFREE_BASE_URL ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.f = opts.fetch ?? globalThis.fetch;
    this.ua = `postfree-js/${VERSION}${opts.userAgent ? ' ' + opts.userAgent : ''}`;
    if (!this.apiKey) throw new PostfreeError('No API key. Set POSTFREE_API_KEY or pass { apiKey }. Create one in Postfree → Settings → API & MCP (https://postfree.app).', 401);
  }

  private async req<T>(method: string, path: string, body?: unknown, query?: Record<string, string | number | undefined>): Promise<T> {
    const qs = query ? Object.entries(query).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join('&') : '';
    const url = `${this.baseUrl}${path}${qs ? `?${qs}` : ''}`;
    let res: Response;
    try {
      res = await this.f(url, {
        method,
        headers: { Authorization: `Bearer ${this.apiKey}`, 'User-Agent': this.ua, Accept: 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch (e) {
      throw new PostfreeError(`Could not reach ${this.baseUrl}: ${e instanceof Error ? e.message : String(e)}`, 0);
    }
    const text = await res.text();
    let json: any = undefined;
    try { json = text ? JSON.parse(text) : undefined; } catch { /* not JSON */ }
    if (!res.ok) throw new PostfreeError(errorMessage(json, text, res), res.status, json ?? text);
    return (json && typeof json === 'object' && 'data' in json ? json.data : json) as T;
  }

  /** Failed posts, channels to reconnect, posts waiting for approval, plan usage. */
  status() { return this.req<any>('GET', '/v1/status'); }
  /** Connected channels (id, network, name, status). */
  channels() { return this.req<any[]>('GET', '/v1/channels'); }
  /** Media library. filter "unused" = not yet in a post. */
  media(opts: { filter?: 'all' | 'unused' | 'scheduled' | 'published'; limit?: number } = {}) { return this.req<any[]>('GET', '/v1/media', undefined, opts); }
  /** Import a video or image from a public URL. Returns the media item (use its id in mediaIds). */
  importMedia(input: { url: string; name?: string }) { return this.req<any>('POST', '/v1/media', input); }
  /** List posts. */
  posts(opts: { status?: PostStatus; from?: string; to?: string; limit?: number } = {}) { return this.req<any[]>('GET', '/v1/posts', undefined, opts); }
  /** Create and schedule (or publish "now") a post. */
  createPost(input: CreatePostInput) { return this.req<any>('POST', '/v1/posts', { ...input, draft: false }); }
  /** Save a draft: nothing goes out until it is scheduled. */
  saveDraft(input: CreatePostInput) { return this.req<any>('POST', '/v1/posts', { ...input, draft: true }); }
  /** Schedule a draft, move a scheduled post, or retry a failed one. */
  /** `channelIds`: retry of a failed / partly failed post, sending only these channels. */
  schedulePost(id: string, scheduledAt = 'now', channelIds?: string[]) { return this.req<any>('POST', `/v1/posts/${encodeURIComponent(id)}/schedule`, { scheduledAt, ...(channelIds?.length ? { channelIds } : {}) }); }
  /** One post with per-channel delivery results and links. */
  getPost(id: string) { return this.req<any>('GET', `/v1/posts/${encodeURIComponent(id)}`); }
  /** Cancel a scheduled post (or delete a draft). */
  cancelPost(id: string) { return this.req<any>('DELETE', `/v1/posts/${encodeURIComponent(id)}`); }
}
