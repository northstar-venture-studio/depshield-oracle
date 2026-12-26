#!/usr/bin/env node
// DepShield Oracle GitHub Action runner (MIT, zero dependencies, Node >= 18).
// Parses dependency manifests and calls DepShield Oracle verify_manifest (chunks of <= 50 packages).
import { readFileSync, existsSync, appendFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { detectParser, chunk } from "./manifests.mjs";

const MAX = 50;

export function findManifests(root, explicit) {
  if (explicit && explicit.length) return explicit.map((p) => join(root, p)).filter((p) => existsSync(p));
  const out = [];
  const skip = new Set(["node_modules", ".git", "vendor", "target", ".venv", "venv", "dist"]);
  const walk = (dir, depth) => {
    if (depth > 4) return;
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      let st;
      try { st = statSync(p); } catch { continue; }
      if (st.isDirectory()) { if (!skip.has(name)) walk(p, depth + 1); }
      else if (detectParser(name)) out.push(p);
    }
  };
  walk(root, 0);
  return out.sort();
}

async function callManifest(api, body, paymentSignature, fetchImpl) {
  const headers = { "content-type": "application/json", "user-agent": "depshield-github-action/0.1.0" };
  if (paymentSignature) headers["payment-signature"] = paymentSignature;
  const res = await fetchImpl(api.replace(/\/$/, "") + "/v1/verify_manifest", { method: "POST", headers, body: JSON.stringify(body) });
  let json = null;
  try { json = await res.json(); } catch { json = null; }
  return { status: res.status, json };
}

async function callPackage(api, body, fetchImpl) {
  const res = await fetchImpl(api.replace(/\/$/, "") + "/v1/verify_package", { method: "POST", headers: { "content-type": "application/json", "user-agent": "depshield-github-action/0.1.0" }, body: JSON.stringify(body) });
  let json = null;
  try { json = await res.json(); } catch { json = null; }
  return { status: res.status, json };
}

/**
 * Verify one manifest's packages.
 * verify_manifest is paid-only ($0.02). Without a payment signature, falls back to free-tier
 * verify_package calls (10/day/IP) when fallbackFree !== false.
 */
export async function verifyPackages(api, ecosystem, packages, opts = {}) {
  const fetchImpl = opts.fetchImpl || fetch;
  const results = [];
  const notes = [];
  for (const group of chunk(packages, MAX)) {
    const r = await callManifest(api, { ecosystem, packages: group }, opts.paymentSignature, fetchImpl);
    if (r.status === 200 && r.json && Array.isArray(r.json.results)) {
      results.push(...r.json.results);
      continue;
    }
    if ((r.status === 402 || r.status === 503) && !opts.paymentSignature && opts.fallbackFree !== false) {
      notes.push(`verify_manifest returned HTTP ${r.status} (paid-only); fell back to free-tier verify_package`);
      for (const p of group) {
        const s = await callPackage(api, { ecosystem, name: p.name, ...(p.version ? { version: p.version } : {}) }, fetchImpl);
        if (s.status === 200 && s.json && s.json.verdict) results.push(s.json);
        else { notes.push(`${ecosystem}:${p.name} not verified (HTTP ${s.status})`); results.push({ ecosystem, package: p.name, version: p.version ?? "latest", verdict: "UNVERIFIED", reasons: [] }); }
      }
      continue;
    }
    notes.push(`verify_manifest failed for ${ecosystem} (HTTP ${r.status})`);
    for (const p of group) results.push({ ecosystem, package: p.name, version: p.version ?? "latest", verdict: "UNVERIFIED", reasons: [] });
  }
  return { results, notes };
}

export function renderTable(rows) {
  const lines = ["| Manifest | Ecosystem | Package | Version | Verdict | Risk | Reasons | Receipt |", "| --- | --- | --- | --- | --- | --- | --- | --- |"];
  for (const r of rows) {
    const v = r.result;
    const reasons = (v.reasons || []).map((x) => `${x.code}: ${x.detail}`).join("<br>").replace(/\|/g, "\\|");
    lines.push(`| ${r.manifest} | ${v.ecosystem} | ${v.package} | ${v.version ?? ""} | ${v.verdict} | ${v.risk_score ?? ""} | ${reasons} | ${v.receipt?.id ?? ""} |`);
  }
  return lines.join("\n") + "\n";
}

export async function run(env = process.env, fetchImpl = fetch) {
  const root = env.GITHUB_WORKSPACE || process.cwd();
  const api = env.DEPSHIELD_API_URL || env["INPUT_API-URL"] || "https://depshield-oracle.northstarventurestudiohq.workers.dev";
  const explicit = (env["INPUT_MANIFESTS"] || "").split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
  const failOn = (env["INPUT_FAIL-ON"] || "block").toLowerCase(); // block | warn | never
  const failOnUnverified = /^(1|true|yes)$/i.test(env["INPUT_FAIL-ON-UNVERIFIED"] || "false");
  const fallbackFree = !/^(0|false|no)$/i.test(env["INPUT_FALLBACK-FREE"] || "true");
  const paymentSignature = env.DEPSHIELD_PAYMENT_SIGNATURE || env["INPUT_PAYMENT-SIGNATURE"] || "";

  const files = findManifests(root, explicit);
  const rows = [];
  const notes = [];
  for (const file of files) {
    const parser = detectParser(file);
    if (!parser) continue;
    let parsed;
    try { parsed = parser(readFileSync(file, "utf8")); } catch (e) { notes.push(`Could not parse ${relative(root, file)}: ${e.message}`); continue; }
    if (!parsed.packages.length) continue;
    const { results, notes: n } = await verifyPackages(api, parsed.ecosystem, parsed.packages, { paymentSignature, fallbackFree, fetchImpl });
    notes.push(...n);
    for (const result of results) rows.push({ manifest: relative(root, file) || file, result });
  }

  const count = (v) => rows.filter((r) => r.result.verdict === v).length;
  const summary = { manifests: files.length, checked: rows.length, allow: count("ALLOW"), warn: count("WARN"), block: count("BLOCK"), unverified: count("UNVERIFIED") };
  const md = `## DepShield Oracle — dependency pre-install check\n\nManifests: ${summary.manifests} · Checked: ${summary.checked} · ALLOW: ${summary.allow} · WARN: ${summary.warn} · BLOCK: ${summary.block} · UNVERIFIED: ${summary.unverified}\n\n${renderTable(rows)}\n${notes.length ? "Notes:\n" + notes.map((n) => "- " + n).join("\n") + "\n" : ""}\nReceipts are Ed25519-signed; verify at /.well-known/depshield-jwks.json.\n`;
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, md);
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `block=${summary.block}\nwarn=${summary.warn}\nunverified=${summary.unverified}\n`);
  process.stdout.write(md);

  let code = 0;
  if (failOn === "block" && summary.block > 0) code = 1;
  if (failOn === "warn" && (summary.block > 0 || summary.warn > 0)) code = 1;
  if (failOnUnverified && summary.unverified > 0) code = 1;
  return { code, summary, rows, notes };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  run().then((r) => process.exit(r.code)).catch((e) => { console.error("DepShield action error:", e); process.exit(1); });
}
