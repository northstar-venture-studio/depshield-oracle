import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { extractPackages, runHook, decide } from "../depshield-hook.mjs";

const names = (cmd) => extractPackages(cmd).map((p) => [p.ecosystem, p.name, p.version ?? null]);

test("extracts npm install / npm i including scopes and versions", () => {
  assert.deepEqual(names("npm install lodash@4.17.21 @scope/pkg"), [["npm", "lodash", "4.17.21"], ["npm", "@scope/pkg", null]]);
  assert.deepEqual(names("npm i -D typescript"), [["npm", "typescript", null]]);
  assert.deepEqual(names("npm install"), []);
});

test("extracts pip / pip3 / python -m pip, skipping requirement files", () => {
  assert.deepEqual(names("pip install requests==2.31.0"), [["pypi", "requests", "2.31.0"]]);
  assert.deepEqual(names("pip3 install -r requirements.txt flask"), [["pypi", "flask", null]]);
  assert.deepEqual(names("python -m pip install reqeusts"), [["pypi", "reqeusts", null]]);
  assert.deepEqual(names("pip install 'Django>=4.0'"), [["pypi", "Django", null]]);
});

test("extracts uv add, cargo add, go get", () => {
  assert.deepEqual(names("uv add httpx"), [["pypi", "httpx", null]]);
  assert.deepEqual(names("cargo add serde@1.0 --features derive"), [["cargo", "serde", "1.0"]]);
  assert.deepEqual(names("go get github.com/gin-gonic/gin@v1.9.1"), [["go", "github.com/gin-gonic/gin", "1.9.1"]]);
});

test("extracts npx package only (not its args) and chained commands", () => {
  const npx = extractPackages("npx -y @modelcontextprotcol/server-everything --port 3000");
  assert.equal(npx.length, 1);
  assert.equal(npx[0].name, "@modelcontextprotcol/server-everything");
  assert.equal(npx[0].kind, "mcp");
  assert.deepEqual(names("npx -p cowsay echo hi"), [["npm", "cowsay", null]]);
  assert.deepEqual(names("cd app && npm i left-pad; pip install numpy"), [["npm", "left-pad", null], ["pypi", "numpy", null]]);
});

test("ignores unrelated commands and local paths", () => {
  assert.deepEqual(names("ls -la"), []);
  assert.deepEqual(names("git commit -m 'npm install fake'"), []);
  assert.deepEqual(names("npm install ./local ../other"), []);
});

function verdict(v, extra = {}) {
  return { verdict: v, risk_score: v === "BLOCK" ? 95 : v === "WARN" ? 50 : 5, ecosystem: "npm", package: "x", version: "latest", reasons: v === "ALLOW" ? [] : [{ code: "TYPOSQUAT", severity: "critical", detail: "looks like a typosquat" }], ...(v !== "ALLOW" ? { safe_alternative: { name: "real", install_cmd: "npm install real" } } : {}), ...extra };
}

async function withServer(handler, fn) {
  const srv = createServer(handler);
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const url = "http://127.0.0.1:" + srv.address().port;
  try { return await fn(url); } finally { srv.close(); }
}

const bash = (command) => ({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command } });

test("BLOCK verdict denies with exit 2 and prints safe_alternative", async () => {
  await withServer((req, res) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify(verdict("BLOCK"))); }, async (url) => {
    const out = await runHook(bash("npm install lodashh"), { apiUrl: url });
    assert.equal(out.exitCode, 2);
    const j = JSON.parse(out.stdout);
    assert.equal(j.hookSpecificOutput.permissionDecision, "deny");
    assert.match(j.hookSpecificOutput.permissionDecisionReason, /npm install real/);
  });
});

test("WARN verdict allows with warning context", async () => {
  await withServer((req, res) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify(verdict("WARN"))); }, async (url) => {
    const out = await runHook(bash("pip install something"), { apiUrl: url });
    assert.equal(out.exitCode, 0);
    const j = JSON.parse(out.stdout);
    assert.equal(j.hookSpecificOutput.permissionDecision, "allow");
    assert.match(j.hookSpecificOutput.additionalContext, /WARN/);
  });
});

test("ALLOW verdict passes silently; non-install and non-Bash ignored", async () => {
  let hits = 0;
  await withServer((req, res) => { hits++; res.setHeader("content-type", "application/json"); res.end(JSON.stringify(verdict("ALLOW"))); }, async (url) => {
    const out = await runHook(bash("npm install lodash"), { apiUrl: url });
    assert.deepEqual(out, { exitCode: 0, stderr: "", stdout: "" });
    await runHook(bash("ls"), { apiUrl: url });
    await runHook({ tool_name: "Edit", tool_input: { command: "npm install x" } }, { apiUrl: url });
    assert.equal(hits, 1);
  });
});

test("npx falls back from paid verify_mcp_server (402) to free verify_package", async () => {
  const paths = [];
  await withServer((req, res) => {
    paths.push(req.url);
    res.setHeader("content-type", "application/json");
    if (req.url === "/v1/verify_mcp_server") { res.statusCode = 402; res.end("{}"); return; }
    res.end(JSON.stringify(verdict("BLOCK")));
  }, async (url) => {
    const out = await runHook(bash("npx @modelcontextprotcol/server-everything"), { apiUrl: url });
    assert.equal(out.exitCode, 2);
  });
  assert.deepEqual(paths, ["/v1/verify_mcp_server", "/v1/verify_package"]);
});

test("offline/timeout fails open by default and closed in strict mode", async () => {
  const out = await runHook(bash("npm install lodash"), { apiUrl: "http://127.0.0.1:9", timeoutMs: 300 });
  assert.equal(out.exitCode, 0);
  assert.match(JSON.parse(out.stdout).hookSpecificOutput.additionalContext, /fail-open/);
  const strict = await runHook(bash("npm install lodash"), { apiUrl: "http://127.0.0.1:9", timeoutMs: 300, strict: true });
  assert.equal(strict.exitCode, 2);
  assert.match(strict.stderr, /strict mode/);
});

test("free tier exhausted (402) is treated as unavailable", async () => {
  await withServer((req, res) => { res.statusCode = 402; res.end("{}"); }, async (url) => {
    const out = await runHook(bash("uv add httpx"), { apiUrl: url });
    assert.equal(out.exitCode, 0);
    assert.match(JSON.parse(out.stdout).hookSpecificOutput.additionalContext, /free tier exhausted/);
  });
});

test("decide precedence: BLOCK beats WARN", () => {
  const d = decide([{ pkg: { name: "a" }, status: "ok", result: verdict("WARN") }, { pkg: { name: "b" }, status: "ok", result: verdict("BLOCK") }], false);
  assert.equal(d.decision, "deny");
});

test("CLI: stdin JSON -> exit code 2 on BLOCK", async () => {
  await withServer((req, res) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify(verdict("BLOCK"))); }, async (url) => {
    const r = await new Promise((resolve) => {
      const child = spawn(process.execPath, [new URL("../depshield-hook.mjs", import.meta.url).pathname], { env: { ...process.env, DEPSHIELD_API_URL: url } });
      let stderr = "";
      child.stderr.on("data", (d) => (stderr += d));
      child.on("close", (status) => resolve({ status, stderr }));
      child.stdin.end(JSON.stringify(bash("cargo add serdee")));
    });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /BLOCK/);
  });
});
