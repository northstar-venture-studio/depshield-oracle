# DepShield Oracle
[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-northstar-venture-studio-depshield-oracle-c708f389/badge.svg)](https://www.tensorblock.co/mcp/servers/github-northstar-venture-studio-depshield-oracle-c708f389)


Pre-install security and slopsquatting guard for autonomous coding agents. DepShield Oracle returns deterministic, Ed25519-signed `ALLOW` / `WARN` / `BLOCK` verdicts for npm, PyPI, Cargo, Go, and MCP server packages, typically in under 400ms.

This repository is the free MIT integration pack: a Claude Code `PreToolUse` hook, a Cursor rule, and a GitHub Action. They call the hosted DepShield Oracle API. No API key is required for the free tier.

## What it stops

- **Slopsquatting / hallucinated packages** — names an agent invents that do not exist, or that an attacker registered because agents keep inventing them
- **Typosquats** — near-miss names, including zero-CVE lookalikes such as `@modelcontextprotcol/*`
- **Known vulnerabilities and malware** — OSV CVE and malware feeds
- **Malicious install hooks** — install scripts flagged before the package is installed
- **Malicious or lookalike MCP servers** — provenance, typosquat distance, install scripts, and OSV feeds before `npx`, `uvx`, or a repo install

A `BLOCK` verdict includes `reasons` and, when available, `safe_alternative.install_cmd` so the agent can recover in one turn.

## Live endpoints

Base URL: `https://depshield-oracle.northstarventurestudiohq.workers.dev`

| Method | Path | Price |
| --- | --- | --- |
| `GET` | [`/health`](https://depshield-oracle.northstarventurestudiohq.workers.dev/health) | free |
| `GET` | [`/llms.txt`](https://depshield-oracle.northstarventurestudiohq.workers.dev/llms.txt) | free |
| `GET` | [`/openapi.json`](https://depshield-oracle.northstarventurestudiohq.workers.dev/openapi.json) | free |
| `GET` | [`/.well-known/agent-card.json`](https://depshield-oracle.northstarventurestudiohq.workers.dev/.well-known/agent-card.json) | free |
| `GET` | [`/.well-known/mcp.json`](https://depshield-oracle.northstarventurestudiohq.workers.dev/.well-known/mcp.json) | free |
| `GET` | [`/.well-known/depshield-jwks.json`](https://depshield-oracle.northstarventurestudiohq.workers.dev/.well-known/depshield-jwks.json) | free (public Ed25519 key for receipt verification) |
| `POST` | `/mcp` | Streamable HTTP MCP (`verify_package`, `verify_manifest`, `verify_mcp_server`) |
| `POST` | `/v1/verify_package` | **Free:** 10 checks/day per IP, then `$0.005` Base USDC via x402 |
| `POST` | `/v1/verify_package/paid` | `$0.005` Base USDC via x402, paid from call #1 |
| `POST` | `/v1/verify_manifest` | `$0.02` Base USDC via x402, paid from call #1 (up to 50 packages) |
| `POST` | `/v1/verify_mcp_server` | `$0.005` Base USDC via x402 |

Paid routes are listed on Coinbase's x402 Bazaar. The same tools are also on the [Apify Store](https://apify.com/northstarventurestudio/depshield-oracle). Apify Standby MCP: `https://northstarventurestudi--depshield-oracle.apify.actor/mcp`.

Quick check (free tier):

```bash
curl -s -X POST https://depshield-oracle.northstarventurestudiohq.workers.dev/v1/verify_package \
  -H 'content-type: application/json' \
  -d '{"ecosystem":"npm","name":"@modelcontextprotcol/server-everything"}'
```

## Claude Code

Zero-dependency Node.js (>= 18) `PreToolUse` hook. It intercepts `npm install`, `npm i`, `pip install`, `pip3 install`, `python -m pip install`, `uv add`, `uv pip install`, `cargo add`, `go get`, and `npx` (also `pnpm add`, `yarn add`, `bun add`, `uvx`) before the command runs.

```bash
mkdir -p .claude/hooks
curl -fsSL https://raw.githubusercontent.com/northstar-venture-studio/depshield-oracle/v1/claude-code/depshield-hook.mjs \
  -o .claude/hooks/depshield-hook.mjs
```

Merge [`claude-code/settings.snippet.json`](claude-code/settings.snippet.json) into `.claude/settings.json`:

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Bash",
        "hooks": [
          {
            "type": "command",
            "command": "node \"$CLAUDE_PROJECT_DIR/.claude/hooks/depshield-hook.mjs\"",
            "timeout": 10
          }
        ]
      }
    ]
  }
}
```

| Verdict | Hook behavior |
| --- | --- |
| `BLOCK` | Denies the tool call (exit code 2) and prints the reasons plus `safe_alternative.install_cmd` |
| `WARN` | Allows, and adds the warning and safe alternative as context |
| `ALLOW` | Allows silently |
| Offline, timeout, or free tier exhausted | Fail-open with a note (default). Set `DEPSHIELD_STRICT=1` to deny instead |

| Variable | Default | Purpose |
| --- | --- | --- |
| `DEPSHIELD_API_URL` | `https://depshield-oracle.northstarventurestudiohq.workers.dev` | Base URL of the DepShield Oracle Worker |
| `DEPSHIELD_TIMEOUT_MS` | `2500` | Per-request timeout |
| `DEPSHIELD_STRICT` | unset | `1` = deny when verification is unavailable |

Details: [claude-code/README.md](claude-code/README.md).

## Cursor

```bash
mkdir -p .cursor/rules
curl -fsSL https://raw.githubusercontent.com/northstar-venture-studio/depshield-oracle/v1/cursor/.cursor/rules/depshield.mdc \
  -o .cursor/rules/depshield.mdc
```

Optional: merge [`cursor/mcp.snippet.json`](cursor/mcp.snippet.json) into `.cursor/mcp.json` so Cursor can call the MCP tools directly.

Details: [cursor/README.md](cursor/README.md).

## GitHub Actions

`action.yml` is at the repository root, so workflows can use the action directly:

```yaml
name: depshield
on: pull_request
permissions:
  contents: read
jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: northstar-venture-studio/depshield-oracle@v1
        with:
          fail-on: block        # block | warn | never
          # payment-signature: ${{ secrets.DEPSHIELD_PAYMENT_SIGNATURE }}
```

The action parses `package.json`, `requirements*.txt`, `Cargo.toml`, and `go.mod`, then writes an Ed25519 receipt table to the job summary. `verify_manifest` is paid-only (`$0.02`). Without `payment-signature`, the action falls back to free-tier `verify_package` calls (10 per day per IP). Packages that cannot be verified are reported as `UNVERIFIED`; set `fail-on-unverified: true` to fail on them.

Override the API with `api-url` or `DEPSHIELD_API_URL`. The default is `https://depshield-oracle.northstarventurestudiohq.workers.dev`.

A copy of this workflow is in [`examples/depshield.yml`](examples/depshield.yml).

## Tests

```bash
node --test claude-code/test/hook.test.mjs test/action.test.mjs
```

## License

MIT. Copyright (c) 2026 Northstar Venture Studio. See [LICENSE](LICENSE).
