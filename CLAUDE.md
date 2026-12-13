# Postfree agent tools

Public SDK, CLI and MCP server for [Postfree](https://postfree.app), published on npm as `@postfree/postfree`.

- Source lives in `src/` (TypeScript). Build: `npm run build`. Test: `npm test`.
- This repo is public. Never commit API keys, customer data or internal notes.
- Always write install commands with the full package name: `npx @postfree/postfree ...` and
  `npx -y -p @postfree/postfree postfree-mcp`. The plain names `postfree` and `postfree-mcp` are not ours on npm.
- The maintainers edit these files in the main Postfree repo and copy them here. A release bumps `version` in
  `package.json`, `package-lock.json` and the changelog together.
- The agent skill is in `skills/postfree/SKILL.md`.
