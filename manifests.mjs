// Manifest parsers for the DepShield Oracle GitHub Action (zero dependencies, Node >= 18).
// Each parser returns { ecosystem, packages: [{ name, version? }] }.

function stripTomlComment(line) {
  let out = "";
  let q = null;
  for (const ch of line) {
    if (q) { out += ch; if (ch === q) q = null; continue; }
    if (ch === '"' || ch === "'") { q = ch; out += ch; continue; }
    if (ch === "#") break;
    out += ch;
  }
  return out;
}

export function parsePackageJson(text) {
  const json = JSON.parse(text);
  const seen = new Map();
  for (const field of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) {
    const deps = json[field];
    if (!deps || typeof deps !== "object") continue;
    for (const [name, range] of Object.entries(deps)) {
      if (seen.has(name)) continue;
      const v = typeof range === "string" ? range.trim() : "";
      const exact = /^\d+\.\d+\.\d+[^\s]*$/.test(v) ? v : undefined;
      // npm aliases: "foo": "npm:bar@1.0.0" -> check the real package bar
      const alias = v.match(/^npm:(@?[^@]+(?:\/[^@]+)?)(?:@(.+))?$/);
      if (alias) seen.set(name, { name: alias[1], ...(alias[2] && /^\d/.test(alias[2]) ? { version: alias[2] } : {}) });
      else if (/^(file:|link:|git|https?:|github:|workspace:|portal:)/.test(v)) continue;
      else seen.set(name, { name, ...(exact ? { version: exact } : {}) });
    }
  }
  return { ecosystem: "npm", packages: [...seen.values()] };
}

export function parseRequirementsTxt(text) {
  const packages = [];
  for (let raw of text.split(/\r?\n/)) {
    let line = raw.replace(/\s+#.*$/, "").trim();
    if (!line || line.startsWith("#")) continue;
    if (line.startsWith("-")) continue; // -r, -c, -e, --index-url, etc.
    if (/^(https?:|git\+)/.test(line)) continue;
    line = line.split(";")[0].trim(); // environment markers
    const m = line.match(/^([A-Za-z0-9][A-Za-z0-9._-]*)\s*(?:\[[^\]]*\])?\s*(?:(==|===)\s*([^\s,]+))?/);
    if (!m) continue;
    const pkg = { name: m[1] };
    if (m[3] && !m[3].includes("*")) pkg.version = m[3];
    packages.push(pkg);
  }
  return { ecosystem: "pypi", packages };
}

export function parseCargoToml(text) {
  const packages = [];
  let section = "";
  let inlineDep = null; // [dependencies.foo]
  for (const raw of text.split(/\r?\n/)) {
    const line = stripTomlComment(raw).trim();
    if (!line) continue;
    const sec = line.match(/^\[([^\]]+)\]$/);
    if (sec) {
      section = sec[1].trim();
      inlineDep = null;
      const sub = section.match(/^(?:target\..+\.)?(?:dev-|build-)?dependencies\.(.+)$/);
      if (sub) {
        inlineDep = sub[1].replace(/^["']|["']$/g, "");
        packages.push({ name: inlineDep });
      }
      continue;
    }
    if (inlineDep) {
      const pm = line.match(/^package\s*=\s*["']([^"']+)["']/);
      if (pm) packages[packages.length - 1].name = pm[1];
      const vm = line.match(/^version\s*=\s*["']([^"']+)["']/);
      if (vm && /^\d/.test(vm[1])) packages[packages.length - 1].version = vm[1];
      continue;
    }
    if (!/^(target\..+\.)?(dev-|build-)?dependencies$/.test(section) && section !== "workspace.dependencies") continue;
    const kv = line.match(/^("[^"]+"|'[^']+'|[A-Za-z0-9_-]+)\s*=\s*(.+)$/);
    if (!kv) continue;
    let name = kv[1].replace(/^["']|["']$/g, "");
    const val = kv[2].trim();
    const entry = { name };
    if (val.startsWith("{")) {
      if (/\b(path|git)\s*=/.test(val)) continue;
      const pm = val.match(/\bpackage\s*=\s*["']([^"']+)["']/);
      if (pm) entry.name = pm[1];
      const vm = val.match(/\bversion\s*=\s*["']([^"']+)["']/);
      if (vm && /^\d/.test(vm[1])) entry.version = vm[1];
    } else {
      const vm = val.match(/^["']([^"']+)["']$/);
      if (vm && /^\d/.test(vm[1])) entry.version = vm[1];
    }
    packages.push(entry);
  }
  return { ecosystem: "cargo", packages };
}

export function parseGoMod(text) {
  const packages = [];
  let inBlock = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\/\/.*$/, "").trim();
    if (!line) continue;
    if (/^require\s*\($/.test(line)) { inBlock = true; continue; }
    if (inBlock && line === ")") { inBlock = false; continue; }
    let spec = null;
    if (inBlock) spec = line;
    else if (line.startsWith("require ")) spec = line.slice("require ".length).trim();
    if (!spec) continue;
    const parts = spec.split(/\s+/);
    if (parts.length < 1 || !parts[0]) continue;
    const pkg = { name: parts[0] };
    if (parts[1]) pkg.version = parts[1].replace(/^v/, "");
    packages.push(pkg);
  }
  return { ecosystem: "go", packages };
}

export function detectParser(filename) {
  const base = filename.split(/[\\/]/).pop();
  if (base === "package.json") return parsePackageJson;
  if (/^requirements.*\.txt$/.test(base)) return parseRequirementsTxt;
  if (base === "Cargo.toml") return parseCargoToml;
  if (base === "go.mod") return parseGoMod;
  return null;
}

export function chunk(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}
