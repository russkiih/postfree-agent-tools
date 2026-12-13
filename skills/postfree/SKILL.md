---
name: postfree
description: Post and schedule social media posts through Postfree to TikTok, YouTube Shorts, X, LinkedIn, Bluesky, Mastodon, Telegram and Discord. Use when the user wants to publish, schedule or draft a post or video, cross-post a clip, turn content into posts, plan a posting calendar, or check whether their posts went out.
---

# Postfree

Postfree schedules and publishes posts to many social networks from one place. You reach it through the Postfree MCP tools (preferred) or the `postfree` CLI.

## Setup

Pick one. Skip this if the Postfree tools (`list_channels`, `create_post`, ...) are already available.

- **Hosted MCP (no key):** add `https://postfree.app/mcp` as a remote MCP server. The client signs the user in with OAuth.
  Claude Code: `claude mcp add --transport http postfree https://postfree.app/mcp`
- **Local MCP (API key):** `claude mcp add postfree -e POSTFREE_API_KEY=pf_... -- npx -y -p @postfree/postfree postfree-mcp`
- **CLI:** `export POSTFREE_API_KEY=pf_...`, then `npx @postfree/postfree channels`. Run `npx @postfree/postfree --help` for commands.

The user creates the key in Postfree → Settings → API & MCP. Never print, log or repeat an API key.

## Workflow

1. `list_channels`: get channel ids, network, character limit and media needs. Every post needs channel ids.
2. Media, if the post has any:
   - `import_media {url}` for a public video or image URL (MP4, MOV, WebM, JPG, PNG, GIF, WebP; up to 512 MB), or
   - `list_media {filter: "unused"}` to reuse a video already in the library.
   Local files cannot be uploaded by these tools: ask the user for a public link or to upload it in Postfree.
3. `create_post` to schedule or publish, or `save_draft` to save it without sending.
4. `get_post {id}` to check the result per channel (status and links).

Other tools: `schedule_post` (schedule a draft, move a post, retry a failed one), `list_posts`, `get_status`, `cancel_post`.

## Rules

- **TikTok privacy: ask the user, never choose it.** Options: `PUBLIC_TO_EVERYONE`, `MUTUAL_FOLLOW_FRIENDS`, `FOLLOWER_OF_CREATOR`, `SELF_ONLY` (pass as `settings.<channelId>.privacy`). If the user wants to add a TikTok sound or finish in the app, use `settings.<channelId>.mode = "inbox"` instead: the video goes to their TikTok drafts.
- **TikTok needs media (one video or 1-35 images).** Several images become a photo post (JPG, PNG or WEBP, no GIFs).
- **YouTube needs a video and a `title` of 100 characters or less.** Privacy can be `public` (default), `unlisted` or `private`.
- **Times** are ISO 8601 with a timezone offset or `Z` (e.g. `2026-12-12T18:00:00-05:00`), or `"now"`. If you don't know the user's timezone, ask.
- **Confirm before posting "now" to many channels.** Show the text, channels and time first.
- **Drafts:** when the user says "draft", "save" or "don't post yet", use `save_draft`. Nothing goes out. Schedule it later with `schedule_post`.
- **Respect limits:** X 280 characters, Bluesky 300, Mastodon 500, LinkedIn 3,000, TikTok 2,200. Use `textByChannel` for different text per network, and `thread` for X, Bluesky and Mastodon threads.
- **X links:** if `create_post` returns a warning that a link was removed from the X post, tell the user.
- **Approval:** if a post comes back `pending_approval`, tell the user it waits for their approval in Postfree.
- **Check results:** after publishing, call `get_post`. Report each channel: published (with link), pending or failed (with the error). Don't say "posted" until it is.
- **Plan limits:** the Free plan allows 2 channels, 10 posts a month and scheduling up to 7 days ahead. If a call fails on a limit, say so plainly.

## Recipes

### "Post my clip to TikTok and YouTube Shorts every day at 6pm"

1. `list_channels` → TikTok and YouTube ids.
2. Ask: which clips (public links or unused library videos), the start date, the timezone, and the TikTok privacy.
3. For each clip: `import_media` (or pick from `list_media filter=unused`).
4. For each day: `create_post` with both channel ids, one media id, a caption, a `title` (≤100 characters), `scheduledAt` = that day at 18:00 with the user's offset, and `settings: { <tiktokId>: { privacy } }`.
5. Show the schedule as a short table. On the Free plan, mention the 10 posts a month and 7 days ahead limits.

### "Turn this blog link into an X thread and a LinkedIn post"

1. Read the article (with your own browsing or fetch tool).
2. `list_channels` → X and LinkedIn ids.
3. Write a hook post (≤280) plus 3-6 `thread` parts for X, and one LinkedIn post (≤3,000) with the link at the end.
4. Show both drafts. On approval, call `create_post` with `text` = the X hook, `thread` = the rest, and `textByChannel: { <linkedinId>: "..." }`. Or `save_draft` if the user wants to review in Postfree.
5. Pass on any X link warning.

### "Weekly status check"

1. `get_status`: failed posts in the last 7 days, channels to reconnect, posts waiting for approval, posts paused by a plan limit, TikTok inbox drafts, the next 5 posts and this month's usage.
2. `list_posts {status: "failed"}` if you need more detail.
3. Report in a few lines: what failed and why, what to reconnect, what's coming up. Offer `schedule_post {id, scheduledAt: "now"}` to retry a failed post (only channels that failed are sent again).

## Reference

Full API and rules: https://postfree.app/llms.txt
