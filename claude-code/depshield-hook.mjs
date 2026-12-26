#!/usr/bin/env node
// DepShield Oracle — Claude Code PreToolUse hook (MIT, zero dependencies, Node >= 18).
// Intercepts Bash commands: npm install, npm i, pip install, pip3 install, uv add, cargo add, go get, npx.
// BLOCK -> deny (exit 2 + JSON deny), WARN -> allow with warning context, ALLOW -> allow.
// Offline/timeout: fail-open by default; DEPSHIELD_STRICT=1 fails closed.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const DEFAULT_API = "https://depshield-oracle.northstarventurestudiohq.workers.dev";

const ECO_BY_TOOL = {
  npm: "npm",
  pip: "pypi",
  uv: "pypi",
  cargo: "cargo",
  go: "go",
  npx: "npm",
};

// Flags that consume the following token as a value.
const VALUE_FLAGS = new Set([
  "-r", "--requirement", "-c", "--constraint", "-i", "--index-url", "--extra-index-url", "-f", "--find-links",
  "--registry", "--prefix", "--cache", "--python", "-p", "--package", "--with", "--from", "--features",
  "--target", "--manifest-path", "--branch", "--tag", "--rev", "--git", "--path", "--version",
]);

/** Split a shell command into segments on &&, ||, ;, | and newlines (quote-aware enough for install commands). */
export function splitSegments(command) {
  const segments = [];
  let cur = "";
  let quote = null;
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (quote) {
      cur += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') { quote = ch; cur += ch; continue; }
    if (ch === "\n" || ch === ";" || ch === "|" || ch === "&") {
      if ((ch === "|" || ch === "&") && command[i + 1] === ch) i++;
      if (cur.trim()) segments.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) segments.push(cur.trim());
  return segments;
}

export function tokenize(segment) {
  const tokens = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m;
  while ((m = re.exec(segment))) tokens.push(m[1] ?? m[2] ?? m[3]);
  return tokens;
}

function stripEnvAndWrappers(tokens) {
  let i = 0;
  while (i < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[i])) i++;
  while (i < tokens.length && ["sudo", "command", "time", "env"].includes(tokens[i])) i++;
  // python -m pip install ...
  if (i < tokens.length && /^python3?(\.\d+)?$/.test(tokens[i]) && tokens[i + 1] === "-m") i += 2;
  return tokens.slice(i);
}

function baseName(tok) {
  return tok.split("/").pop();
}

/** Parse an npm-style spec: name, name@version, @scope/name, @scope/name@version. */
export function parseNpmSpec(spec) {
  if (!spec || /^[./~]/.test(spec) || /^(https?:|git\+|git:|github:|file:)/.test(spec)) return null;
  const at = spec.startsWith("@") ? spec.indexOf("@", 1) : spec.indexOf("@");
  if (at === -1) return { name: spec };
  const name = spec.slice(0, at);
  const version = spec.slice(at + 1);
  return version ? { name, version } : { name };
}

/** Parse a PyPI requirement: name, name==1.2, name>=1, name[extra]==1. */
export function parsePySpec(spec) {
  if (!spec || /^[./~]/.test(spec) || /^(https?:|git\+|file:)/.test(spec)) return null;
  const m = spec.match(/^([A-Za-z0-9][A-Za-z0-9._-]*)(\[[^\]]*\])?\s*(?:(==|===|~=|>=|<=|>|<|!=)\s*([^\s,;]+))?/);
  if (!m) return null;
  const out = { name: m[1] };
  if (m[3] === "==" && m[4] && !m[4].includes("*")) out.version = m[4];
  return out;
}

function parseCargoSpec(spec) {
  if (!spec || /^[./]/.test(spec)) return null;
  const at = spec.indexOf("@");
  if (at === -1) return { name: spec };
  return { name: spec.slice(0, at), version: spec.slice(at + 1).replace(/^[\^~=]+/, "") };
}

function parseGoSpec(spec) {
  if (!spec || spec.startsWith(".") || spec === "all" || spec === "toolchain") return null;
  const at = spec.lastIndexOf("@");
  if (at <= 0) return { name: spec };
  const v = spec.slice(at + 1);
  return v && v !== "latest" && v !== "upgrade" && v !== "patch" ? { name: spec.slice(0, at), version: v.replace(/^v/, "") } : { name: spec.slice(0, at) };
}

/**
 * Extract package checks from a shell command.
 * Returns [{ tool, ecosystem, name, version?, kind: "package" | "mcp" }]
 */
export function extractPackages(command) {
  const found = [];
  for (const seg of splitSegments(String(command || ""))) {
    const tokens = stripEnvAndWrappers(tokenize(seg));
    if (!tokens.length) continue;
    const cmd = baseName(tokens[0]);
    let tool = null;
    let start = -1;
    if ((cmd === "npm" || cmd === "pnpm" || cmd === "yarn" || cmd === "bun") && ["install", "i", "add", "in", "ins"].includes(tokens[1])) { tool = "npm"; start = 2; }
    else if ((cmd === "pip" || cmd === "pip3" || /^pip3\.\d+$/.test(cmd)) && tokens[1] === "install") { tool = "pip"; start = 2; }
    else if (cmd === "uv" && tokens[1] === "add") { tool = "uv"; start = 2; }
    else if (cmd === "uv" && tokens[1] === "pip" && tokens[2] === "install") { tool = "pip"; start = 3; }
    else if (cmd === "cargo" && tokens[1] === "add") { tool = "cargo"; start = 2; }
    else if (cmd === "go" && tokens[1] === "get") { tool = "go"; start = 2; }
    else if (cmd === "npx" || cmd === "bunx" || (cmd === "pnpm" && tokens[1] === "dlx") || (cmd === "uvx")) { tool = "npx"; start = cmd === "pnpm" ? 2 : 1; }
    if (!tool) continue;

    const ecosystem = ECO_BY_TOOL[tool];
    const args = tokens.slice(start);
    const specs = [];
    let npxPackageFlag = null;
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === "--") break;
      if (a.startsWith("-")) {
        const eq = a.indexOf("=");
        const flag = eq === -1 ? a : a.slice(0, eq);
        if (tool === "npx" && (flag === "-p" || flag === "--package")) {
          npxPackageFlag = eq === -1 ? args[++i] : a.slice(eq + 1);
          if (npxPackageFlag) specs.push(npxPackageFlag);
          continue;
        }
        if (VALUE_FLAGS.has(flag) && eq === -1) {
          // -r requirements.txt etc: skip value; requirement files are not single packages
          i++;
        }
        continue;
      }
      if (tool === "npx") {
        // first positional is the package to execute; the rest are its arguments
        if (!npxPackageFlag) specs.push(a);
        break;
      }
      specs.push(a);
    }
    for (const s of specs) {
      let p = null;
      if (ecosystem === "npm") p = parseNpmSpec(s);
      else if (ecosystem === "pypi") p = parsePySpec(s);
      else if (ecosystem === "cargo") p = parseCargoSpec(s);
      else if (ecosystem === "go") p = parseGoSpec(s);
      if (p) found.push({ tool, ecosystem, ...p, kind: tool === "npx" ? "mcp" : "package" });
    }
  }
  return found;
}

async function postJson(url, body, timeoutMs, fetchImpl) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { method: "POST", headers: { "content-type": "application/json", "user-agent": "depshield-claude-code-hook/0.1.0" }, body: JSON.stringify(body), signal: ctrl.signal });
    let json = null;
    try { json = await res.json(); } catch { json = null; }
    return { status: res.status, json };
  } finally {
    clearTimeout(t);
  }
}

/** Check extracted packages against DepShield Oracle. Uses free verify_package calls (10/day/IP). */
export async function checkPackages(pkgs, opts = {}) {
  const api = (opts.apiUrl || process.env.DEPSHIELD_API_URL || DEFAULT_API).replace(/\/$/, "");
  const timeoutMs = Number(opts.timeoutMs || process.env.DEPSHIELD_TIMEOUT_MS || 2500);
  const fetchImpl = opts.fetchImpl || fetch;
  const results = [];
  for (const p of pkgs) {
    const route = p.kind === "mcp" ? "/v1/verify_mcp_server" : "/v1/verify_package";
    const body = { ecosystem: p.ecosystem, name: p.name, ...(p.version ? { version: p.version } : {}) };
    try {
      let r = await postJson(api + route, body, timeoutMs, fetchImpl);
      // verify_mcp_server is paid; if payment is required, fall back to the free-tier verify_package route.
      if (route !== "/v1/verify_package" && (r.status === 402 || r.status === 503)) r = await postJson(api + "/v1/verify_package", body, timeoutMs, fetchImpl);
      if (r.status === 200 && r.json && r.json.verdict) results.push({ pkg: p, status: "ok", result: r.json });
      else results.push({ pkg: p, status: "unavailable", http: r.status, detail: r.status === 402 ? "free tier exhausted and no payment configured" : "unexpected response" });
    } catch (e) {
      results.push({ pkg: p, status: "unavailable", detail: e && e.name === "AbortError" ? "timeout" : "offline" });
    }
  }
  return results;
}

/** Decide hook outcome from check results. */
export function decide(results, strict) {
  const blocks = results.filter((r) => r.status === "ok" && r.result.verdict === "BLOCK");
  const warns = results.filter((r) => r.status === "ok" && r.result.verdict === "WARN");
  const unavailable = results.filter((r) => r.status !== "ok");
  if (blocks.length) return { decision: "deny", blocks, warns, unavailable };
  if (strict && unavailable.length) return { decision: "deny", blocks, warns, unavailable, strictUnavailable: true };
  if (warns.length || unavailable.length) return { decision: "warn", blocks, warns, unavailable };
  return { decision: "allow", blocks, warns, unavailable };
}

function describe(r) {
  const v = r.result;
  const reasons = (v.reasons || []).map((x) => `${x.code} (${x.severity}): ${x.detail}`).join("; ");
  const alt = v.safe_alternative && v.safe_alternative.install_cmd ? ` Safe alternative: ${v.safe_alternative.install_cmd}` : "";
  return `${v.ecosystem}:${v.package}@${v.version} => ${v.verdict} (risk ${v.risk_score})${reasons ? " — " + reasons : ""}.${alt}`;
}

export function toHookOutput(d) {
  if (d.decision === "deny") {
    const reason = d.strictUnavailable
      ? "DepShield Oracle strict mode: could not verify " + d.unavailable.map((u) => u.pkg.name).join(", ") + " (" + d.unavailable.map((u) => u.detail).join(", ") + ")."
      : "DepShield Oracle BLOCK: " + d.blocks.map(describe).join(" | ");
    return { exitCode: 2, stderr: reason, stdout: JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } }) };
  }
  if (d.decision === "warn") {
    const parts = [];
    if (d.warns.length) parts.push("DepShield Oracle WARN: " + d.warns.map(describe).join(" | "));
    if (d.unavailable.length) parts.push("DepShield Oracle unavailable (fail-open): " + d.unavailable.map((u) => `${u.pkg.name} (${u.detail})`).join(", "));
    return { exitCode: 0, stderr: "", stdout: JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow", additionalContext: parts.join(" ") } }) };
  }
  return { exitCode: 0, stderr: "", stdout: "" };
}

export async function runHook(input, opts = {}) {
  const strict = opts.strict ?? /^(1|true|yes)$/i.test(process.env.DEPSHIELD_STRICT || "");
  if (!input || input.tool_name !== "Bash") return { exitCode: 0, stderr: "", stdout: "" };
  const command = input.tool_input && input.tool_input.command;
  const pkgs = extractPackages(command || "");
  if (!pkgs.length) return { exitCode: 0, stderr: "", stdout: "" };
  const results = await checkPackages(pkgs, opts);
  return toHookOutput(decide(results, strict));
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  let input = null;
  try { input = JSON.parse(readFileSync(0, "utf8") || "{}"); } catch { input = null; }
  runHook(input).then((out) => {
    if (out.stdout) process.stdout.write(out.stdout + "\n");
    if (out.stderr) process.stderr.write(out.stderr + "\n");
    process.exit(out.exitCode);
  }).catch((e) => {
    // Never break the user's session on hook bugs unless strict.
    if (/^(1|true|yes)$/i.test(process.env.DEPSHIELD_STRICT || "")) { process.stderr.write("DepShield hook error: " + e.message + "\n"); process.exit(2); }
    process.exit(0);
  });
}
