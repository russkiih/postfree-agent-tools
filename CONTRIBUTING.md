# Contributing

Thanks for helping. This repo holds the open-source agent tools for Postfree: the SDK, the `postfree` CLI, the local `postfree-mcp` server and the agent skill. The Postfree service itself is not in this repo.

## Before you start

- For a bug, open an issue with the command or code you ran, what you expected and what happened. Remove API keys, post ids you consider private and personal data first.
- For a new feature, open an issue first so we can agree on the shape.
- Security problems: do not open an issue. See [SECURITY.md](SECURITY.md).

## Development

```bash
npm install
npm run build
npm test
```

Node 20 or newer. The SDK and CLI use no runtime dependencies (only the MCP server does); please keep it that way.

## Pull requests

- Keep each PR to one change, with a test where it makes sense.
- Update the README and `skills/postfree/SKILL.md` if behaviour changes.
- Never commit API keys. Tests must not call the live API: pass a custom `fetch` to `new Postfree({ fetch })`.
- Document only what the Postfree API does today. Networks that are not live yet stay under "Coming".

By contributing you agree that your work is released under the [MIT License](LICENSE).
