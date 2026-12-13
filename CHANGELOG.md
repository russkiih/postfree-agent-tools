# Changelog

## Unreleased (API changes, no SDK change needed)

- `create_post` / `schedule_post` now answer 400 for a video on LinkedIn or Bluesky and for a Telegram caption over 1,024 characters with media.
- `schedule_post` on a failed post returns `skipped: [{ id, reason }]` for channels it does not send again (they may already be live); pass `channelIds` to send them anyway.

## 0.1.0

First release.

- `Postfree` SDK client for the Postfree REST API (channels, media, posts, drafts, scheduling, status).
- `postfree` CLI: `channels`, `status`, `media`, `import`, `posts`, `get`, `post`, `schedule`, `cancel`, `--json`.
- `postfree-mcp` local stdio MCP server with the same 10 tools as the hosted server at https://postfree.app/mcp.
- Agent skill in `skills/postfree/SKILL.md`.
