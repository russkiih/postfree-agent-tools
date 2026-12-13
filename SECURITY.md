# Security

## Reporting a problem

Email **hello@postfree.app** with "Security" in the subject. Include the steps to reproduce and the version of `postfree` you used. Please do not open a public issue, and give us a reasonable time to fix it before you share details.

## API keys

- **Never paste an API key (`pf_...`) into an issue, pull request, chat log or screenshot.** If you did, revoke it at once in Postfree → Settings → API & MCP and create a new one.
- A key acts for one workspace and can publish to its connected channels. Treat it like a password.
- Keep it in an environment variable (`POSTFREE_API_KEY`) or your MCP client's config, not in code you commit.
- If you don't want a key on your machine, use the hosted MCP server at `https://postfree.app/mcp`: it signs you in with OAuth.

## Scope

This repo covers the SDK, CLI, local MCP server and skill. Problems with postfree.app itself, its API or the hosted MCP server go to the same address.
