# DepShield Oracle — Cursor Rule (MIT)

Drop-in rule that tells Cursor agents to verify dependencies with DepShield Oracle before installing them.

## Install

```bash
mkdir -p .cursor/rules
curl -fsSL https://raw.githubusercontent.com/northstar-venture-studio/depshield-oracle/v1/cursor/.cursor/rules/depshield.mdc \
  -o .cursor/rules/depshield.mdc
```

Or copy [`.cursor/rules/depshield.mdc`](.cursor/rules/depshield.mdc) from this folder into your project's `.cursor/rules/`.

Optional: merge [`mcp.snippet.json`](mcp.snippet.json) into `.cursor/mcp.json` so Cursor can call the `verify_package`, `verify_manifest`, and `verify_mcp_server` MCP tools directly.

- Worker MCP: `https://depshield-oracle.northstarventurestudiohq.workers.dev/mcp`
- Apify Standby MCP: `https://northstarventurestudi--depshield-oracle.apify.actor/mcp`

The REST example in the rule uses `DEPSHIELD_API_URL`. If that variable is unset, call `https://depshield-oracle.northstarventurestudiohq.workers.dev/v1/verify_package`.

License: MIT.
