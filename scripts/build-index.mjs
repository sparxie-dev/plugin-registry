import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PLUGINS_DIR = path.join(ROOT, "plugins");
const INDEX_PATH = path.join(ROOT, "v1", "index.json");

function compareAscii(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

const args = process.argv.slice(2);
const unknown = args.filter((arg) => arg !== "--check");
if (unknown.length > 0) {
  console.error(`Unknown option: ${unknown.join(", ")}`);
  process.exit(1);
}

const plugins = readdirSync(PLUGINS_DIR, { withFileTypes: true })
  .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
  .map((entry) => {
    const { schemaVersion: _schemaVersion, ...plugin } = JSON.parse(
      readFileSync(path.join(PLUGINS_DIR, entry.name), "utf8"),
    );
    return plugin;
  })
  .sort((a, b) => compareAscii(a.id, b.id));

const expected = `${JSON.stringify({ schemaVersion: 1, plugins }, null, 2)}\n`;

if (args.includes("--check")) {
  let actual = null;
  try {
    actual = readFileSync(INDEX_PATH, "utf8");
  } catch {
    actual = null;
  }
  if (actual !== expected) {
    console.error("v1/index.json is out of date. Run: node scripts/build-index.mjs");
    process.exit(1);
  }
  console.log("OK: v1/index.json is up to date.");
} else {
  mkdirSync(path.dirname(INDEX_PATH), { recursive: true });
  writeFileSync(INDEX_PATH, expected, "utf8");
  console.log("Wrote v1/index.json");
}
