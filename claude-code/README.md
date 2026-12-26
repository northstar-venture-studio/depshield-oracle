# DepShield Oracle — Claude Code PreToolUse Hook (MIT)

Zero-dependency Node.js (>= 18) hook that intercepts dependency-install commands **before** Claude Code runs them and asks DepShield Oracle for an Ed25519-signed `ALLOW` / `WARN` / `BLOCK` verdict.

Intercepted commands: `npm install`, `npm i`, `pip install`, `pip3 install`, `python -m pip install`, `uv add`, `uv pip install`, `cargo add`, `go get`, `npx` (also `pnpm add`, `yarn add`, `bun add`, `uvx`). Chained commands (`&&`, `;`, `|`) are split and each segment checked.

| Verdict | Hook behavior |
| --- | --- |
| `BLOCK` | Denies the tool call (exit code 2) and prints the reasons plus `safe_alternative.install_cmd` |
| `WARN` | Allows, and adds the warning + safe alternative as context |
| `ALLOW` | Allows silently |
| Offline / timeout / free tier exhausted | Fail-open with a note (default). Set `DEPSHIELD_STRICT=1` to deny instead |

## Install

```bash
mkdir -p .claude/hooks
curl -fsSL https://raw.githubusercontent.com/northstar-venture-studio/depshield-oracle/v1/claude-code/depshield-hook.mjs \
  -o .claude/hooks/depshield-hook.mjs
```

Merge [`settings.snippet.json`](settings.snippet.json) into `.claude/settings.json`:

```json
{
  "hooks": {
    "PreToolUse": [
      { "matcher": "Bash", "hooks": [{ "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR/.claude/hooks/depshield-hook.mjs\"", "timeout": 10 }] }
    ]
  }
}
```

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `DEPSHIELD_API_URL` | `https://depshield-oracle.northstarventurestudiohq.workers.dev` | Base URL of the DepShield Oracle Worker |
| `DEPSHIELD_TIMEOUT_MS` | `2500` | Per-request timeout |
| `DEPSHIELD_STRICT` | unset | `1` = deny when verification is unavailable |

The hook uses the free tier: **10 free `verify_package` checks/day/IP**. `npx` calls try `/v1/verify_mcp_server` first and fall back to `/v1/verify_package` when that paid route returns 402. After the free tier is exhausted the API answers HTTP 402 (x402); the hook treats that as "unavailable" (fail-open unless strict).

## Test

```bash
node --test claude-code/test/hook.test.mjs
```

License: MIT.
