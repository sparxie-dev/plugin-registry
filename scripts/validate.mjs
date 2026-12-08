import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { isIP } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PLUGINS_DIR = path.join(ROOT, "plugins");

// Align limits with Sparxie host (PluginManifest / PluginInstaller / RemoteUrlPolicy).
const MAX_ENTRY_BYTES = 64 * 1024;
const MAX_PACKAGE_BYTES = 256 * 1024 * 1024;
const MAX_URL_LENGTH = 2048;
const REMOTE_TIMEOUT_MS = 30_000;
const SUPPORTED_ABI_MAJOR = 1;
const USER_AGENT = "sparxie-plugin-registry-validator";

const ID_RE = /^ext\.[a-z0-9-]{2,32}\.[a-z0-9-]{2,32}$/;
const VERSION_RE = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
const UTC_ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

const KNOWN_CAPS = new Set(["createsProcess", "injects", "needsArgs", "hotParams", "disableTouchUi"]);
const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp", ".bmp", ".ico"]);
const ENTRY_KEYS = new Set([
  "schemaVersion", "id", "displayName", "summary", "author", "repo", "homepage",
  "license", "abiMajor", "abiMinor", "caps", "iconUrl", "privacyNote", "latest",
]);
const LATEST_KEYS = new Set([
  "version", "publishedAt", "releaseUrl", "downloadUrl", "sizeBytes",
  "zipSha256", "dllSha256", "manifestSha256",
]);
const LOCALE_KEYS = new Set(["zh", "en"]);

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyText(value, maxLength) {
  return typeof value === "string" && value.length >= 1 && value.length <= maxLength && value.trim().length > 0;
}

function isPrivateOrLocalIp(host) {
  const bare = host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
  const family = isIP(bare);
  if (family === 4) {
    const [a, b] = bare.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 169 && b === 254);
  }
  if (family === 6) {
    const lower = bare.toLowerCase();
    return lower === "::" || lower === "::1" || lower.startsWith("fc") || lower.startsWith("fd")
      || lower.startsWith("fe8") || lower.startsWith("fe9") || lower.startsWith("fea") || lower.startsWith("feb")
      || lower.startsWith("::ffff:");
  }
  return false;
}

function isAllowedHttpsUrl(value) {
  if (!isNonEmptyText(value, MAX_URL_LENGTH)) {
    return false;
  }
  let url;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || !url.hostname || url.username || url.password) {
    return false;
  }
  const host = url.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".local")) {
    return false;
  }
  return !isPrivateOrLocalIp(host);
}

function checkUnknownKeys(obj, allowed, prefix, errors) {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      errors.push(`${prefix}${key} is not a recognized field`);
    }
  }
}

function checkLocalized(value, field, maxLength, errors) {
  if (!isPlainObject(value)) {
    errors.push(`${field} must be an object with zh and en strings`);
    return;
  }
  checkUnknownKeys(value, LOCALE_KEYS, `${field}.`, errors);
  for (const lang of LOCALE_KEYS) {
    if (!isNonEmptyText(value[lang], maxLength)) {
      errors.push(`${field}.${lang} must be a non-empty string (<= ${maxLength} chars)`);
    }
  }
}

function isValidUtcIso(value) {
  if (typeof value !== "string" || !UTC_ISO_RE.test(value)) {
    return false;
  }
  const date = new Date(value);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value.slice(0, 19));
}

function validateEntry(filePath, seenIds) {
  const errors = [];
  const raw = readFileSync(filePath);
  if (raw.length > MAX_ENTRY_BYTES) {
    return { entry: null, errors: ["entry exceeds 64 KB"] };
  }
  if (raw.length >= 3 && raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf) {
    return { entry: null, errors: ["UTF-8 BOM is not allowed"] };
  }

  let data;
  try {
    data = JSON.parse(raw.toString("utf8"));
  } catch (err) {
    return { entry: null, errors: [`invalid JSON: ${err.message}`] };
  }
  if (!isPlainObject(data)) {
    return { entry: null, errors: ["top-level value must be an object"] };
  }

  checkUnknownKeys(data, ENTRY_KEYS, "", errors);

  if (data.schemaVersion !== 1) {
    errors.push("schemaVersion must be 1");
  }

  const expectedId = path.basename(filePath, ".json");
  if (typeof data.id !== "string" || !ID_RE.test(data.id)) {
    errors.push(`id must match ext.<vendor>.<game>: ${data.id}`);
  } else {
    if (data.id !== expectedId) {
      errors.push(`id (${data.id}) must match filename (${expectedId}.json)`);
    }
    if (seenIds.has(data.id)) {
      errors.push(`duplicate plugin id: ${data.id}`);
    }
    seenIds.add(data.id);
  }

  checkLocalized(data.displayName, "displayName", 64, errors);
  checkLocalized(data.summary, "summary", 300, errors);

  if (!isNonEmptyText(data.author, 64)) {
    errors.push("author must be a non-empty string (<= 64 chars)");
  }
  if (!isAllowedHttpsUrl(data.repo)) {
    errors.push("repo must be a public https:// URL");
  }
  if (data.homepage !== undefined && !isAllowedHttpsUrl(data.homepage)) {
    errors.push("homepage must be a public https:// URL");
  }
  if (!isNonEmptyText(data.license, 64)) {
    errors.push("license must be a non-empty string (<= 64 chars)");
  }

  if (data.abiMajor !== SUPPORTED_ABI_MAJOR) {
    errors.push(`abiMajor must be ${SUPPORTED_ABI_MAJOR}`);
  }
  if (!Number.isInteger(data.abiMinor) || data.abiMinor < 0) {
    errors.push("abiMinor must be a non-negative integer");
  }

  if (!Array.isArray(data.caps)) {
    errors.push("caps must be an array");
  } else {
    const seenCaps = new Set();
    for (const cap of data.caps) {
      if (typeof cap !== "string" || !KNOWN_CAPS.has(cap)) {
        errors.push(`unknown cap: ${cap}`);
      } else if (seenCaps.has(cap)) {
        errors.push(`duplicate cap: ${cap}`);
      }
      seenCaps.add(cap);
    }
  }

  if (data.iconUrl !== undefined) {
    if (!isAllowedHttpsUrl(data.iconUrl)) {
      errors.push("iconUrl must be a public https:// URL");
    } else {
      const ext = path.posix.extname(new URL(data.iconUrl).pathname).toLowerCase();
      if (!IMAGE_EXTENSIONS.has(ext)) {
        errors.push(`iconUrl must point to an image (${[...IMAGE_EXTENSIONS].join(", ")})`);
      }
    }
  }

  if (data.privacyNote !== undefined) {
    checkLocalized(data.privacyNote, "privacyNote", 300, errors);
  }

  if (!isPlainObject(data.latest)) {
    errors.push("latest must be an object");
    return { entry: null, errors };
  }

  const latest = data.latest;
  checkUnknownKeys(latest, LATEST_KEYS, "latest.", errors);

  if (typeof latest.version !== "string" || !VERSION_RE.test(latest.version)) {
    errors.push(`latest.version must be semver (e.g. 1.2.3 or 1.2.3-rc.1): ${latest.version}`);
  }
  if (!isValidUtcIso(latest.publishedAt)) {
    errors.push("latest.publishedAt must be an ISO 8601 UTC timestamp (YYYY-MM-DDTHH:MM:SSZ)");
  }
  if (!isAllowedHttpsUrl(latest.releaseUrl)) {
    errors.push("latest.releaseUrl must be a public https:// URL");
  }
  if (!isAllowedHttpsUrl(latest.downloadUrl)) {
    errors.push("latest.downloadUrl must be a public https:// URL");
  } else if (typeof data.id === "string" && typeof latest.version === "string") {
    const expectedAsset = `${data.id}-${latest.version}.zip`;
    const actualAsset = path.posix.basename(new URL(latest.downloadUrl).pathname);
    if (actualAsset !== expectedAsset) {
      errors.push(`latest.downloadUrl asset (${actualAsset}) must be ${expectedAsset}`);
    }
  }
  if (!Number.isInteger(latest.sizeBytes) || latest.sizeBytes < 1 || latest.sizeBytes > MAX_PACKAGE_BYTES) {
    errors.push(`latest.sizeBytes must be an integer in [1, ${MAX_PACKAGE_BYTES}]`);
  }
  for (const field of ["zipSha256", "dllSha256", "manifestSha256"]) {
    if (typeof latest[field] !== "string" || !SHA256_RE.test(latest[field])) {
      errors.push(`latest.${field} must be a 64-char lowercase hex SHA-256`);
    }
  }

  return { entry: data, errors };
}

function parseSha256File(text) {
  const sums = new Map();
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) {
      continue;
    }
    const match = /^([0-9a-f]{64})\s+(.+)$/i.exec(trimmed);
    if (match) {
      sums.set(match[2].trim(), match[1].toLowerCase());
    }
  }
  return sums;
}

async function fetchChecked(url, options = {}) {
  const { headers, ...rest } = options;
  const response = await fetch(url, {
    redirect: "follow",
    signal: AbortSignal.timeout(REMOTE_TIMEOUT_MS),
    ...rest,
    headers: { "user-agent": USER_AGENT, ...headers },
  });
  if (!isAllowedHttpsUrl(response.url)) {
    await response.body?.cancel().catch(() => {});
    throw new Error(`redirected to disallowed URL: ${response.url}`);
  }
  return response;
}

async function checkReachable(url, label, errors) {
  try {
    let res = await fetchChecked(url, { method: "HEAD" });
    if (res.status === 405) {
      await res.body?.cancel().catch(() => {});
      res = await fetchChecked(url, { method: "GET", headers: { range: "bytes=0-0" } });
    }
    await res.body?.cancel().catch(() => {});
    if (!res.ok) {
      errors.push(`${label} returned HTTP ${res.status}`);
    }
  } catch (err) {
    errors.push(`${label} check failed: ${err.message}`);
  }
}

async function verifyRemote(entry) {
  const errors = [];
  const { id, latest } = entry;
  const zipName = `${id}-${latest.version}.zip`;
  const sumsUrl = latest.downloadUrl.replace(/\.zip$/i, ".sha256.txt");

  await checkReachable(latest.releaseUrl, "latest.releaseUrl", errors);
  if (entry.iconUrl) {
    await checkReachable(entry.iconUrl, "iconUrl", errors);
  }

  // Verify sibling .sha256.txt generated by sparxie-dev/plugin-tools.
  try {
    const res = await fetchChecked(sumsUrl);
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      errors.push(`checksum file (${sumsUrl}) returned HTTP ${res.status}`);
    } else {
      const sums = parseSha256File(await res.text());
      const expectedPairs = [
        [zipName, latest.zipSha256, "latest.zipSha256"],
        [`${id}/module.dll`, latest.dllSha256, "latest.dllSha256"],
        [`${id}/plugin.json`, latest.manifestSha256, "latest.manifestSha256"],
      ];
      for (const [assetPath, expectedHash, field] of expectedPairs) {
        const remoteHash = sums.get(assetPath);
        if (!remoteHash) {
          errors.push(`${sumsUrl} is missing entry for ${assetPath}`);
        } else if (remoteHash !== expectedHash) {
          errors.push(`${field} (${expectedHash}) does not match ${assetPath} in .sha256.txt (${remoteHash})`);
        }
      }
    }
  } catch (err) {
    errors.push(`checksum file fetch failed: ${err.message}`);
  }

  // Stream the zip asset to verify both exact byte size and SHA-256.
  try {
    const res = await fetchChecked(latest.downloadUrl);
    if (!res.ok || !res.body) {
      await res.body?.cancel().catch(() => {});
      errors.push(`latest.downloadUrl returned HTTP ${res.status}`);
    } else {
      const hash = createHash("sha256");
      let total = 0;
      for await (const chunk of res.body) {
        total += chunk.length;
        if (total > MAX_PACKAGE_BYTES) {
          // Returning from for-await releases the reader lock and cancels the stream.
          errors.push(`latest.downloadUrl exceeds ${MAX_PACKAGE_BYTES} bytes`);
          return errors;
        }
        hash.update(chunk);
      }
      const actualSha = hash.digest("hex");
      if (total !== latest.sizeBytes) {
        errors.push(`latest.sizeBytes (${latest.sizeBytes}) does not match remote zip size (${total})`);
      }
      if (actualSha !== latest.zipSha256) {
        errors.push(`latest.zipSha256 (${latest.zipSha256}) does not match downloaded zip (${actualSha})`);
      }
    }
  } catch (err) {
    errors.push(`zip download check failed: ${err.message}`);
  }

  return errors;
}

function reportError(filePath, message) {
  const rel = path.relative(ROOT, filePath).replaceAll("\\", "/");
  if (process.env.GITHUB_ACTIONS === "true") {
    console.error(`::error file=${rel}::${message}`);
  } else {
    console.error(`${rel}: ${message}`);
  }
}

async function main() {
  const args = process.argv.slice(2);
  const unknown = args.filter((arg) => arg.startsWith("--") && arg !== "--verify-remote");
  if (unknown.length > 0) {
    console.error(`Unknown option: ${unknown.join(", ")}`);
    process.exit(1);
  }
  const verifyRemoteFlag = args.includes("--verify-remote");
  const explicitFiles = args.filter((arg) => !arg.startsWith("--")).map((arg) => path.resolve(arg));

  let files;
  if (explicitFiles.length > 0) {
    files = explicitFiles;
  } else {
    const dirEntries = readdirSync(PLUGINS_DIR, { withFileTypes: true });
    const unexpected = dirEntries.filter((e) => !e.isFile() || !e.name.endsWith(".json"));
    if (unexpected.length > 0) {
      for (const item of unexpected) {
        reportError(path.join(PLUGINS_DIR, item.name), "plugins/ may only contain <id>.json files");
      }
      process.exit(1);
    }
    files = dirEntries
      .map((e) => path.join(PLUGINS_DIR, e.name))
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  }

  const seenIds = new Set();
  let failed = false;

  for (const filePath of files) {
    const { entry, errors } = validateEntry(filePath, seenIds);
    for (const msg of errors) {
      reportError(filePath, msg);
      failed = true;
    }
    if (errors.length === 0 && verifyRemoteFlag && entry) {
      const remoteErrors = await verifyRemote(entry);
      for (const msg of remoteErrors) {
        reportError(filePath, msg);
        failed = true;
      }
    }
  }

  if (failed) {
    process.exit(1);
  }
  console.log(`OK: validated ${files.length} plugin(s)${verifyRemoteFlag ? " (including remote assets)" : ""}.`);
}

await main();
