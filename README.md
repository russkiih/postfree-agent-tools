# Postfree agent tools

Let your AI agent post to TikTok, YouTube Shorts, X, LinkedIn, Bluesky, Mastodon, Telegram and Discord through [Postfree](https://postfree.app).

One npm package, three ways in:

- **MCP server** (`postfree-mcp`) for Claude Desktop, Claude Code, Cursor and other MCP clients
- **CLI** (`postfree`) for your terminal and shell scripts
- **SDK** (`import { Postfree } from '@postfree/postfree'`) for Node 20+ scripts

MIT licensed. The tools call the Postfree API; you need a Postfree account (the Free plan works).

## Quickstart (30 seconds)

1. Sign up at [postfree.app](https://postfree.app/signup) (Free plan, no card) and connect a channel or two.
2. Create an API key: **Settings → API & MCP**. It starts with `pf_` and is shown once.
3. Run:

```bash
export POSTFREE_API_KEY=pf_...
npx @postfree/postfree channels
```

You will see your connected channels and their ids.

## MCP

### Hosted (no key, no install)

Postfree runs an MCP server at `https://postfree.app/mcp`. Your client signs you in with OAuth, so you don't paste a key.

- Claude Code: `claude mcp add --transport http postfree https://postfree.app/mcp`
- Claude Desktop / claude.ai: Settings → Connectors → Add custom connector → `https://postfree.app/mcp`
- Cursor: see [examples/cursor-mcp.json](examples/cursor-mcp.json)

### Local (stdio, API key)

Use this if your client only runs local servers, or you want a key instead of OAuth.

Claude Code:

```bash
claude mcp add postfree -e POSTFREE_API_KEY=pf_... -- npx -y -p @postfree/postfree postfree-mcp
```

Claude Desktop (`claude_desktop_config.json`) or Cursor (`~/.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "postfree": {
      "command": "npx",
      "args": ["-y", "-p", "@postfree/postfree", "postfree-mcp"],
      "env": { "POSTFREE_API_KEY": "pf_..." }
    }
  }
}
```

Both servers have the same 10 tools: `list_channels`, `list_media`, `import_media`, `create_post`, `save_draft`, `schedule_post`, `list_posts`, `get_post`, `get_status`, `cancel_post`.

For better results, give your agent the skill in [skills/postfree/SKILL.md](skills/postfree/SKILL.md).

## Try it on Glama

[![postfree-agent-tools MCP server](https://glama.ai/mcp/servers/russkiih/postfree-agent-tools/badges/score.svg)](https://glama.ai/mcp/servers/russkiih/postfree-agent-tools)

On the [Glama listing](https://glama.ai/mcp/servers/russkiih/postfree-agent-tools) you can browse the server's tools and check its quality score. You can also test it online with the [MCP Inspector](https://glama.ai/mcp/inspector) before you install it.

## CLI

Set `POSTFREE_API_KEY` first. `--to` takes channel ids or network names (a network means all its connected channels). `--media` takes a media id or a **public URL**, which is imported first; local files are not uploaded. TikTok direct posts need a privacy level that **you** choose with `--privacy`, or `--inbox` to send the video to your TikTok drafts.

```bash
# 1. List connected channels
npx @postfree/postfree channels

# 2. Post a video to TikTok now (you choose the privacy)
npx @postfree/postfree post "New drop is live #smallbusiness" --to tiktok \
  --media https://example.com/clip.mp4 --privacy PUBLIC_TO_EVERYONE

# 3. Schedule the same clip to TikTok and YouTube Shorts for 6pm
npx @postfree/postfree post "New drop is live" --to tiktok,youtube \
  --media https://example.com/clip.mp4 --privacy PUBLIC_TO_EVERYONE \
  --title "New drop is live" --at 2026-12-12T18:00:00-05:00

# 4. Save a draft for X and LinkedIn (nothing is published)
npx @postfree/postfree post "We shipped dark mode." --to x,linkedin --draft

# 5. Check failed posts, channels to reconnect and usage
npx @postfree/postfree status
```

Also: `media`, `import <url>`, `posts`, `get <postId>`, `schedule <postId> --at <ISO|now>`, `cancel <postId>`, and `--json` for raw output. Run `npx @postfree/postfree --help` for every command and flag.

## SDK

```ts
import { Postfree } from '@postfree/postfree';

const pf = new Postfree(); // reads POSTFREE_API_KEY

const channels = await pf.channels();
const tiktok = channels.find((c) => c.network === 'tiktok');
const youtube = channels.find((c) => c.network === 'youtube');

const media = await pf.importMedia({ url: 'https://example.com/clip.mp4' });

const post = await pf.createPost({
  text: 'New drop is live #smallbusiness',
  title: 'New drop is live', // YouTube, max 100 characters
  channelIds: [tiktok.id, youtube.id],
  mediaIds: [media.id],
  scheduledAt: '2026-12-12T18:00:00-05:00', // or 'now'
  settings: { [tiktok.id]: { privacy: 'PUBLIC_TO_EVERYONE' } }, // chosen by the user
});

console.log(post.id, post.status);
console.log(await pf.getPost(post.id)); // per-channel results and links
```

Methods: `status()`, `channels()`, `media()`, `importMedia()`, `posts()`, `createPost()`, `saveDraft()`, `schedulePost()`, `getPost()`, `cancelPost()`. Errors throw `PostfreeError` with `status` and `body`.

More: [examples/schedule-week.mjs](examples/schedule-week.mjs), [examples/n8n.md](examples/n8n.md).

## Networks

| Network | Status | Notes |
|---|---|---|
| TikTok | Live | Direct Post (approved by TikTok) or send to TikTok drafts. One video or 1-35 images. |
| YouTube (Shorts) | Live | Video and title (max 100 characters). Vertical videos up to 3 minutes post as Shorts. |
| X | Live | 280 characters, threads. Links in X posts are limited by plan. |
| LinkedIn (profile) | Live | 3,000 characters. |
| Bluesky | Live | 300 characters, threads. |
| Mastodon | Live | 500 characters, threads. |
| Telegram channel | Live | |
| Discord | Live | Through a channel webhook. |
| Instagram | Coming | Waiting for Meta approval. |
| Threads, Facebook Pages, LinkedIn Pages, Reddit, Pinterest | Coming | |

## Pricing

The API, MCP and these tools are included on every plan. Free plan: 2 channels, 10 posts a month, no card. Paid plans from $19/month. See [postfree.app](https://postfree.app).

## Rules your agent should follow

- **TikTok privacy is the user's choice.** Ask; never pick it. Or send the video to their TikTok drafts with `{ mode: "inbox" }`.
- **YouTube** needs a video and a title of 100 characters or less.
- **Confirm before posting "now"** to many channels.
- **Check results** with `get_post`: delivery status and links per channel.
- If the workspace holds AI posts for approval, posts come back as `pending_approval`: nothing goes out until someone approves them in Postfree.

## Links

- Postfree: https://postfree.app
- API reference for agents: https://postfree.app/llms.txt
- Hosted MCP: https://postfree.app/mcp
- Contributing: [CONTRIBUTING.md](CONTRIBUTING.md) · Security: [SECURITY.md](SECURITY.md)
- License: [MIT](LICENSE)
