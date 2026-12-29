# DepShield Oracle

**[Also available on Apify](https://apify.com/northstarventurestudio/depshield-oracle)** — run this tool from Apify Store with a prefilled example, or connect to its MCP server using your Apify account.

[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-northstar-venture-studio-depshield-oracle-c708f389/badge.svg)](https://www.tensorblock.co/mcp/servers/github-northstar-venture-studio-depshield-oracle-c708f389)


Pre-install security and slopsquatting guard for autonomous coding agents. DepShield Oracle returns deterministic, Ed25519-signed `ALLOW` / `WARN` / `BLOCK` verdicts for npm, PyPI, Cargo, Go, and MCP server packages, typically in under 400ms.

**Try it live in your browser:** [interactive package checker](https://depshield-oracle.northstarventurestudiohq.workers.dev/) — pick npm, PyPI, Cargo, Go, or MCP, enter a package, and see the signed `ALLOW` / `WARN` / `BLOCK` verdict, risk score, reasons, `safe_alternative`, and an Ed25519 receipt verified in the browser. No signup.

This repository is the free MIT integration pack: a Claude Code `PreToolUse` hook, a Cursor rule, and a GitHub Action. They call the hosted DepShield Oracle API. No API key is required for the free tier.

## Install the MCP server

Endpoint (Streamable HTTP, no API key): `https://depshield-oracle.northstarventurestudiohq.workers.dev/mcp`

Tools: `verify_package` (10 free checks/day per IP, then $0.005), `verify_manifest` ($0.02), `verify_mcp_server` ($0.005). Paid calls settle in USDC on Base via x402.

[![Install MCP Server in Cursor](https://cursor.com/deeplink/mcp-install-dark.svg)](cursor://anysphere.cursor-deeplink/mcp/install?name=depshield-oracle&config=eyJ1cmwiOiJodHRwczovL2RlcHNoaWVsZC1vcmFjbGUubm9ydGhzdGFydmVudHVyZXN0dWRpb2hxLndvcmtlcnMuZGV2L21jcCJ9)
[![Install in VS Code](https://img.shields.io/badge/VS_Code-Install_DepShield_Oracle-0098FF?logo=visualstudiocode&logoColor=white)](https://vscode.dev/redirect/mcp/install?name=depshield-oracle&config=%7B%22type%22%3A%22http%22%2C%22url%22%3A%22https%3A%2F%2Fdepshield-oracle.northstarventurestudiohq.workers.dev%2Fmcp%22%7D)

The Cursor badge uses the official install deeplink. GitHub does not open `cursor://` links from a rendered README, so if the badge does nothing, copy this link into your browser's address bar:

```text
cursor://anysphere.cursor-deeplink/mcp/install?name=depshield-oracle&config=eyJ1cmwiOiJodHRwczovL2RlcHNoaWVsZC1vcmFjbGUubm9ydGhzdGFydmVudHVyZXN0dWRpb2hxLndvcmtlcnMuZGV2L21jcCJ9
```

### Claude Code

```bash
claude mcp add --transport http depshield-oracle https://depshield-oracle.northstarventurestudiohq.workers.dev/mcp
```

To also block risky installs before they run, add the [PreToolUse hook](#claude-code) below.

### Cursor

Add to `.cursor/mcp.json` (project) or `~/.cursor/mcp.json` (global):

```json
{
  "mcpServers": {
    "depshield-oracle": {
      "url": "https://depshield-oracle.northstarventurestudiohq.workers.dev/mcp"
    }
  }
}
```

### VS Code (GitHub Copilot)

Add to `.vscode/mcp.json`, or run it from a terminal:

```json
{
  "servers": {
    "depshield-oracle": {
      "type": "http",
      "url": "https://depshield-oracle.northstarventurestudiohq.workers.dev/mcp"
    }
  }
}
```

```bash
code --add-mcp '{"name":"depshield-oracle","type":"http","url":"https://depshield-oracle.northstarventurestudiohq.workers.dev/mcp"}'
```

### Windsurf

Add to `~/.codeium/windsurf/mcp_config.json`:

```json
{
  "mcpServers": {
    "depshield-oracle": {
      "serverUrl": "https://depshield-oracle.northstarventurestudiohq.workers.dev/mcp"
    }
  }
}
```

### Cline

In Cline, open **MCP Servers**, then **Remote Servers**, and add this to the configuration:

```json
{
  "mcpServers": {
    "depshield-oracle": {
      "url": "https://depshield-oracle.northstarventurestudiohq.workers.dev/mcp",
      "type": "streamableHttp"
    }
  }
}
```

### Any MCP client

```bash
curl -s https://depshield-oracle.northstarventurestudiohq.workers.dev/mcp \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

### x402 over plain HTTP (no MCP client)

```bash
# Free tier: 10 single-package checks per day per IP
curl -s -X POST https://depshield-oracle.northstarventurestudiohq.workers.dev/v1/verify_package \
  -H 'content-type: application/json' \
  -d '{"ecosystem":"npm","name":"lodash"}'

# Paid from call #1: HTTP 402 with a PAYMENT-REQUIRED header (x402 v2).
# Retry with a PAYMENT-SIGNATURE header; a settled response includes PAYMENT-RESPONSE.
curl -s -i -X POST https://depshield-oracle.northstarventurestudiohq.workers.dev/v1/verify_manifest \
  -H 'content-type: application/json' \
  -d '{"ecosystem":"npm","packages":[{"name":"lodash"},{"name":"expresss"}]}'
```

Agent discovery: [`/llms.txt`](https://depshield-oracle.northstarventurestudiohq.workers.dev/llms.txt), [`/.well-known/mcp.json`](https://depshield-oracle.northstarventurestudiohq.workers.dev/.well-known/mcp.json), [`/openapi.json`](https://depshield-oracle.northstarventurestudiohq.workers.dev/openapi.json). Official MCP Registry: `io.github.northstar-venture-studio/depshield-oracle`. Glama connector: [DepShield Oracle](https://glama.ai/mcp/connectors/io.github.northstar-venture-studio/depshield-oracle).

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
| `GET` | [`/`](https://depshield-oracle.northstarventurestudiohq.workers.dev/) | free — interactive web checker for browsers; JSON discovery for API clients |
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
