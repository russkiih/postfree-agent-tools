# Postfree in n8n

Use the built-in **HTTP Request** node. No community node is needed.

## Credential

Create a **Header Auth** credential:

- Name: `Authorization`
- Value: `Bearer pf_...` (Postfree → Settings → API & MCP)

## Base URL

`https://postfree.app/api`

Responses are `{ "data": ... }`. Errors are `{ "error": "message" }` with a 4xx/5xx status. A 400 for invalid input also returns `issues: [{ "path": "scheduledAt", "message": "..." }]` (one entry per bad field; `path` is a dotted field name), e.g. `{ "error": "Invalid input", "issues": [{ "path": "channelIds", "message": "Too small" }] }`.

## Steps

1. **List channels** (run once, copy the ids)
   GET `https://postfree.app/api/v1/channels`

2. **Import the video** (from a public URL, e.g. a Google Drive direct link or S3)
   POST `https://postfree.app/api/v1/media`
   Body (JSON): `{ "url": "{{ $json.videoUrl }}", "name": "clip.mp4" }`
   The media id is at `data.id`.

3. **Create the post**
   POST `https://postfree.app/api/v1/posts`
   Body (JSON):

   ```json
   {
     "text": "{{ $json.caption }}",
     "title": "{{ $json.title }}",
     "channelIds": ["TIKTOK_CHANNEL_ID", "YOUTUBE_CHANNEL_ID"],
     "mediaIds": ["{{ $('Import video').item.json.data.id }}"],
     "scheduledAt": "2026-12-12T18:00:00-05:00",
     "settings": { "TIKTOK_CHANNEL_ID": { "privacy": "PUBLIC_TO_EVERYONE" } }
   }
   ```

   Use `"scheduledAt": "now"` to publish at once. Add `"draft": true` to save a draft instead (nothing goes out).

4. **Check the result** (optional, e.g. after a Wait node)
   GET `https://postfree.app/api/v1/posts/{{ $('Create post').item.json.data.id }}`

## Notes

- TikTok `privacy` is the account owner's choice. Set it to what they picked, or use `{ "mode": "inbox" }` to send the video to their TikTok drafts.
- YouTube needs a video and a `title` of 100 characters or less.
- `GET /v1/status` gives failed posts, channels to reconnect and usage. Good for a weekly Slack or email alert.
- Full reference: https://postfree.app/llms.txt
