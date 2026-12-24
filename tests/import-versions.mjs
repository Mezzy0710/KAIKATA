// Guards for the module graph under src/ (docs/app-split-plan.md, section 8):
//  1. every import of one module uses the same specifier (`?v=` cache-buster included), otherwise
//     the browser loads two instances of it and shared state such as `state` is duplicated;
//  2. the relative import graph has no cycles.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const srcDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src");
const files = fs.readdirSync(srcDir).filter((f) => f.endsWith(".mjs")).sort();
const importRe = /(?:^|\n)\s*(?:import|export)\s[^;]*?from\s*["'](\.[^"']+)["']|import\(\s*["'](\.[^"']+)["']\s*\)/g;

const specifiersByTarget = new Map();
const graph = new Map();
for (const file of files) {
  const text = fs.readFileSync(path.join(srcDir, file), "utf8");
  graph.set(file, new Set());
  for (const match of text.matchAll(importRe)) {
    const spec = match[1] || match[2];
    const target = spec.split("?")[0].replace(/^\.\//, "");
    if (!specifiersByTarget.has(target)) specifiersByTarget.set(target, new Map());
    const byFile = specifiersByTarget.get(target);
    if (!byFile.has(spec)) byFile.set(spec, []);
    byFile.get(spec).push(file);
    graph.get(file).add(target);
  }
}

// A worker starts its module graph from a URL. It loads a second instance on purpose, but of the same version.
for (const file of files) {
  for (const [, spec] of fs.readFileSync(path.join(srcDir, file), "utf8").matchAll(/new URL\(\s*["'](\.[^"']+\.mjs[^"']*)["']/g)) {
    const versions = new Set([...specifiersByTarget.values()].flatMap((specs) => [...specs.keys()]).map((other) => other.split("?")[1]));
    assert.ok(versions.has(spec.split("?")[1]) && fs.existsSync(path.join(srcDir, spec.split("?")[0])), `${file}: ${spec} has another version or does not exist`);
  }
}

const mismatches = [];
for (const [target, specs] of specifiersByTarget) {
  if (specs.size > 1) mismatches.push(`${target}: ${[...specs].map(([s, f]) => `${s} (${f.join(", ")})`).join(" vs ")}`);
}
assert.deepEqual(mismatches, [], `one specifier per module:\n${mismatches.join("\n")}`);

const visiting = new Set();
const done = new Set();
function visit(node, trail) {
  if (done.has(node)) return;
  assert.ok(!visiting.has(node), `import cycle: ${[...trail, node].join(" -> ")}`);
  visiting.add(node);
  for (const next of graph.get(node) || []) visit(next, [...trail, node]);
  visiting.delete(node);
  done.add(node);
}
for (const file of files) visit(file, []);

console.log(`✓ import-versions: ${files.length} modules, one specifier per target, no cycles`);
