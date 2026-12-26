import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parsePackageJson, parseRequirementsTxt, parseCargoToml, parseGoMod, detectParser, chunk } from "../manifests.mjs";

test("package.json parser: deps, devDeps, exact versions, npm aliases, skips local", () => {
  const r = parsePackageJson(JSON.stringify({ dependencies: { lodash: "^4.17.21", exact: "1.2.3", alias: "npm:real@2.0.0", local: "file:../x" }, devDependencies: { typescript: "~5.0.0" }, peerDependencies: { react: ">=18" } }));
  assert.equal(r.ecosystem, "npm");
  assert.deepEqual(r.packages, [{ name: "lodash" }, { name: "exact", version: "1.2.3" }, { name: "real", version: "2.0.0" }, { name: "typescript" }, { name: "react" }]);
});

test("requirements.txt parser: pins, extras, markers, comments, option lines", () => {
  const r = parseRequirementsTxt('# c\nrequests==2.31.0\nFlask>=2\n-r other.txt\nuvicorn[standard]==0.20.0 ; python_version > "3.7"\nDjango  # x\n--index-url https://x\n');
  assert.equal(r.ecosystem, "pypi");
  assert.deepEqual(r.packages, [{ name: "requests", version: "2.31.0" }, { name: "Flask" }, { name: "uvicorn", version: "0.20.0" }, { name: "Django" }]);
});

test("Cargo.toml parser: strings, inline tables, renames, dev-deps, subtables, skips path deps", () => {
  const r = parseCargoToml('[package]\nname="x"\nversion="0.1.0"\n[dependencies]\nserde = "1.0.1" # c\ntokio = { version = "1.2", features=["full"] }\nlocal = { path = "../l" }\nren = { package = "real-name", version = "0.3" }\n[dev-dependencies]\ncriterion = "0.5"\n[dependencies.foo]\nversion = "2.0"\n');
  assert.equal(r.ecosystem, "cargo");
  assert.deepEqual(r.packages, [{ name: "serde", version: "1.0.1" }, { name: "tokio", version: "1.2" }, { name: "real-name", version: "0.3" }, { name: "criterion", version: "0.5" }, { name: "foo", version: "2.0" }]);
});

test("go.mod parser: single and block require, strips v prefix and comments", () => {
  const r = parseGoMod("module x\n\ngo 1.22\n\nrequire github.com/a/b v1.2.3\n\nrequire (\n\tgithub.com/c/d v0.1.0 // indirect\n\tgithub.com/e/f v2.0.0+incompatible\n)\n");
  assert.equal(r.ecosystem, "go");
  assert.deepEqual(r.packages, [{ name: "github.com/a/b", version: "1.2.3" }, { name: "github.com/c/d", version: "0.1.0" }, { name: "github.com/e/f", version: "2.0.0+incompatible" }]);
});

test("detectParser maps the four manifest filenames; chunk respects 50", () => {
  assert.equal(detectParser("a/package.json"), parsePackageJson);
  assert.equal(detectParser("requirements-dev.txt"), parseRequirementsTxt);
  assert.equal(detectParser("Cargo.toml"), parseCargoToml);
  assert.equal(detectParser("go.mod"), parseGoMod);
  assert.equal(detectParser("README.md"), null);
  assert.deepEqual(chunk(Array.from({ length: 120 }), 50).map((c) => c.length), [50, 50, 20]);
});

function fixtureDir() {
  const d = mkdtempSync(join(tmpdir(), "depshield-action-"));
  writeFileSync(join(d, "package.json"), JSON.stringify({ dependencies: { lodash: "^4.17.21", evilpkg: "^1.0.0" } }));
  writeFileSync(join(d, "requirements.txt"), "requests==2.31.0\n");
  writeFileSync(join(d, "Cargo.toml"), '[dependencies]\nserde = "1.0"\n');
  writeFileSync(join(d, "go.mod"), "module x\nrequire github.com/a/b v1.2.3\n");
  mkdirSync(join(d, "node_modules"));
  writeFileSync(join(d, "node_modules", "package.json"), JSON.stringify({ dependencies: { ignored: "1.0.0" } }));
  return d;
}

async function withApi(handler, fn) {
  const calls = [];
  const srv = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const parsed = JSON.parse(body || "{}");
      calls.push({ url: req.url, body: parsed, sig: req.headers["payment-signature"] });
      res.setHeader("content-type", "application/json");
      handler(req, parsed, res);
    });
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  try { return await fn("http://127.0.0.1:" + srv.address().port, calls); } finally { srv.close(); }
}

function verdictFor(eco, name) {
  const verdict = name.includes("evil") ? "BLOCK" : name.includes("warn") ? "WARN" : "ALLOW";
  return { verdict, risk_score: verdict === "BLOCK" ? 99 : 1, ecosystem: eco, package: name, version: "latest", reasons: verdict === "ALLOW" ? [] : [{ code: "MALWARE", severity: "critical", detail: "flagged" }], receipt: { id: "rcpt-" + name, alg: "Ed25519", sig: "s", verify_key_url: "" } };
}

function runCli(env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [new URL("../depshield-action.mjs", import.meta.url).pathname], { env: { ...process.env, ...env } });
    let stdout = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stdout += d));
    child.on("close", (code) => resolve({ code, stdout }));
  });
}

test("paid verify_manifest path: all 4 manifests checked, BLOCK fails the check, summary written", async () => {
  const dir = fixtureDir();
  const summaryFile = join(dir, "summary.md");
  await withApi((req, body, res) => {
    if (req.url !== "/v1/verify_manifest") { res.statusCode = 404; res.end("{}"); return; }
    const results = body.packages.map((p) => verdictFor(body.ecosystem, p.name));
    res.end(JSON.stringify({ overall_verdict: "BLOCK", results, summary: {} }));
  }, async (api, calls) => {
    const r = await runCli({ GITHUB_WORKSPACE: dir, DEPSHIELD_API_URL: api, DEPSHIELD_PAYMENT_SIGNATURE: "c2ln", GITHUB_STEP_SUMMARY: summaryFile });
    assert.equal(r.code, 1);
    assert.deepEqual(calls.map((c) => c.body.ecosystem).sort(), ["cargo", "go", "npm", "pypi"]);
    assert.ok(calls.every((c) => c.sig === "c2ln"));
    assert.ok(!calls.some((c) => JSON.stringify(c.body).includes("ignored")), "node_modules skipped");
    const md = readFileSync(summaryFile, "utf8");
    assert.match(md, /BLOCK: 1/);
    assert.match(md, /evilpkg/);
  });
});

test("402 on paid-only verify_manifest falls back to free verify_package", async () => {
  const dir = fixtureDir();
  await withApi((req, body, res) => {
    if (req.url === "/v1/verify_manifest") { res.statusCode = 402; res.end("{}"); return; }
    res.end(JSON.stringify(verdictFor(body.ecosystem, body.name)));
  }, async (api, calls) => {
    const r = await runCli({ GITHUB_WORKSPACE: dir, DEPSHIELD_API_URL: api, INPUT_MANIFESTS: "requirements.txt Cargo.toml go.mod" });
    assert.equal(r.code, 0);
    assert.equal(calls.filter((c) => c.url === "/v1/verify_package").length, 3);
    assert.match(r.stdout, /fell back to free-tier/);
  });
});

test("fail-on=warn fails on WARN; fail-on=never passes on BLOCK; unverified handling", async () => {
  const dir = fixtureDir();
  writeFileSync(join(dir, "package.json"), JSON.stringify({ dependencies: { warnme: "1.0.0" } }));
  await withApi((req, body, res) => {
    res.end(JSON.stringify({ results: body.packages.map((p) => verdictFor(body.ecosystem, p.name)) }));
  }, async (api) => {
    const warn = await runCli({ GITHUB_WORKSPACE: dir, DEPSHIELD_API_URL: api, INPUT_MANIFESTS: "package.json", DEPSHIELD_PAYMENT_SIGNATURE: "x", "INPUT_FAIL-ON": "warn" });
    assert.equal(warn.code, 1);
    const ok = await runCli({ GITHUB_WORKSPACE: dir, DEPSHIELD_API_URL: api, INPUT_MANIFESTS: "package.json", DEPSHIELD_PAYMENT_SIGNATURE: "x" });
    assert.equal(ok.code, 0);
  });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ dependencies: { evilpkg: "1.0.0" } }));
  await withApi((req, body, res) => {
    res.end(JSON.stringify({ results: body.packages.map((p) => verdictFor(body.ecosystem, p.name)) }));
  }, async (api) => {
    const never = await runCli({ GITHUB_WORKSPACE: dir, DEPSHIELD_API_URL: api, INPUT_MANIFESTS: "package.json", DEPSHIELD_PAYMENT_SIGNATURE: "x", "INPUT_FAIL-ON": "never" });
    assert.equal(never.code, 0);
  });
  await withApi((req, body, res) => { res.statusCode = 402; res.end("{}"); }, async (api) => {
    const soft = await runCli({ GITHUB_WORKSPACE: dir, DEPSHIELD_API_URL: api, INPUT_MANIFESTS: "package.json" });
    assert.equal(soft.code, 0);
    assert.match(soft.stdout, /UNVERIFIED: 1/);
    const hard = await runCli({ GITHUB_WORKSPACE: dir, DEPSHIELD_API_URL: api, INPUT_MANIFESTS: "package.json", "INPUT_FAIL-ON-UNVERIFIED": "true" });
    assert.equal(hard.code, 1);
  });
});

test("manifests over 50 packages are split into chunks of <= 50", async () => {
  const dir = mkdtempSync(join(tmpdir(), "depshield-chunk-"));
  const deps = {};
  for (let i = 0; i < 120; i++) deps["pkg" + i] = "1.0.0";
  writeFileSync(join(dir, "package.json"), JSON.stringify({ dependencies: deps }));
  await withApi((req, body, res) => {
    res.end(JSON.stringify({ results: body.packages.map((p) => verdictFor(body.ecosystem, p.name)) }));
  }, async (api, calls) => {
    const r = await runCli({ GITHUB_WORKSPACE: dir, DEPSHIELD_API_URL: api, DEPSHIELD_PAYMENT_SIGNATURE: "x" });
    assert.equal(r.code, 0);
    assert.deepEqual(calls.map((c) => c.body.packages.length), [50, 50, 20]);
  });
});
