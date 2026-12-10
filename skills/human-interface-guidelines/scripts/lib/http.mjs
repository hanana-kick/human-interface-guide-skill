import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

const SCHEMA_VERSION = 1;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const ALLOWED_URL = /^https:\/\/developer\.apple\.com\/(?:design\/human-interface-guidelines(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)*\.md|tutorials\/data\/design\/human-interface-guidelines(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)*\.json)$/i;

function digest(value) {
  return createHash("sha256").update(value).digest("hex");
}

function allowedUrl(value) {
  // Check before URL normalization so encoded paths, credentials, ports, queries,
  // and dot-segment escapes cannot become an apparently acceptable URL.
  if (typeof value !== "string" || !ALLOWED_URL.test(value)) {
    throw new Error(`Only official Apple HIG Markdown and DocC JSON URLs are allowed: ${value}`);
  }
  return new URL(value).href;
}

function redirectUrl(location, currentUrl) {
  if (typeof location !== "string" || /[\s\\%?#]|(?:^|\/)\.{1,2}(?:\/|$)/.test(location)) {
    throw new Error(`Unsafe Apple HIG redirect: ${location}`);
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(location)) return allowedUrl(location);
  if (location.startsWith("//")) return allowedUrl(`https:${location}`);
  return allowedUrl(new URL(location, currentUrl).href);
}

function validDate(value) {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function validValidator(value) {
  return value === null || (typeof value === "string" && value.length <= 4096 && !/[\r\n]/.test(value));
}

function header(response, name) {
  return response.headers?.get(name) || null;
}

function responseError(url, status, detail = "") {
  const error = new Error(`${url}: HTTP ${status}${detail ? ` (${detail})` : ""}`);
  error.status = status;
  return error;
}

async function discardBody(response) {
  try {
    await response.body?.cancel?.();
  } catch {
    // Releasing an unused response must not obscure the original HTTP error.
  }
}

async function boundedText(response, maxBytes, url) {
  const declaredLength = header(response, "content-length");
  if (declaredLength !== null && Number(declaredLength) > maxBytes) {
    await discardBody(response);
    throw new Error(`Apple HIG response exceeds ${maxBytes} bytes: ${url}`);
  }
  if (typeof response.body?.getReader !== "function") {
    const body = await response.text();
    if (Buffer.byteLength(body, "utf8") > maxBytes) {
      throw new Error(`Apple HIG response exceeds ${maxBytes} bytes: ${url}`);
    }
    return body;
  }
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new Error(`Apple HIG response exceeds ${maxBytes} bytes: ${url}`);
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, size).toString("utf8");
}

/** Replace a generated file atomically, keeping incomplete writes private. */
export async function atomicWrite(path, content) {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, content, { encoding: "utf8", flag: "wx", mode: 0o600 });
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

/** HTTP validator cache. Online calls always contact Apple; offline is explicit. */
export function createHttpStore({
  workspace,
  fetcher = globalThis.fetch,
  clock = () => new Date().toISOString(),
  timeoutMs = 20_000,
  maxBytes = 5_000_000,
} = {}) {
  if (typeof workspace !== "string" || !workspace.trim()) throw new Error("A workspace path is required");
  if (typeof fetcher !== "function" || typeof clock !== "function") throw new Error("Invalid HTTP store configuration");
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || !Number.isInteger(maxBytes) || maxBytes < 1) {
    throw new Error("HTTP timeout and response size limit must be positive integers");
  }
  const directory = join(resolve(workspace), "http");

  function now() {
    const value = clock();
    if (!validDate(value)) throw new Error("The HTTP store clock must return a valid date string");
    return value;
  }

  async function cachedRecord(path, url, validate) {
    let text;
    try {
      text = await readFile(path, "utf8");
    } catch (error) {
      if (error.code === "ENOENT") return null;
      throw error;
    }
    try {
      const record = JSON.parse(text);
      if (
        record.schemaVersion !== SCHEMA_VERSION || record.url !== url ||
        typeof record.body !== "string" || Buffer.byteLength(record.body, "utf8") > maxBytes ||
        record.sha256 !== digest(record.body) || !validDate(record.retrievedAt) ||
        !validDate(record.checkedAt) || !validValidator(record.etag) ||
        !validValidator(record.lastModified) || allowedUrl(record.finalUrl) !== record.finalUrl
      ) return null;
      await validate(record.body);
      return record;
    } catch {
      return null;
    }
  }

  function result(record, cacheStatus, httpStatus) {
    return {
      body: record.body,
      source: {
        url: record.url,
        retrievedAt: record.retrievedAt,
        checkedAt: record.checkedAt,
        etag: record.etag,
        lastModified: record.lastModified,
        sha256: record.sha256,
        cacheStatus,
        freshness: cacheStatus === "offline" ? "unverified" : "checked",
        httpStatus,
      },
    };
  }

  return {
    async read(inputUrl, { offline = false, refresh = false, validate = () => {} } = {}) {
      if (typeof offline !== "boolean" || typeof refresh !== "boolean" || typeof validate !== "function") {
        throw new Error("Invalid HTTP retrieval options");
      }
      if (offline && refresh) throw new Error("Offline retrieval cannot refresh documents");
      const url = allowedUrl(inputUrl);
      const path = join(directory, `${digest(url)}.json`);
      const cached = await cachedRecord(path, url, validate);
      if (offline) {
        if (!cached) throw new Error(`No valid offline copy of ${url}; retrieve it online first`);
        return result(cached, "offline", null);
      }

      let currentUrl = url;
      const visited = new Set();
      const signal = AbortSignal.timeout(timeoutMs);
      while (true) {
        if (visited.has(currentUrl) || visited.size >= 6) throw new Error(`Apple HIG redirect limit reached: ${url}`);
        visited.add(currentUrl);
        const headers = {
          Accept: currentUrl.endsWith(".json") ? "application/json" : "text/markdown, text/plain;q=0.9",
          "Cache-Control": "no-cache",
          Pragma: "no-cache",
        };
        if (cached && !refresh && currentUrl === cached.finalUrl) {
          if (cached.etag) headers["If-None-Match"] = cached.etag;
          else if (cached.lastModified) headers["If-Modified-Since"] = cached.lastModified;
        }
        let response;
        try {
          response = await fetcher(currentUrl, { headers, redirect: "manual", cache: "no-store", signal });
        } catch (error) {
          throw new Error(`Failed to revalidate ${url}: ${error.message || error}`, { cause: error });
        }

        if (REDIRECT_STATUSES.has(response.status)) {
          const location = header(response, "location");
          await discardBody(response);
          if (!location) throw responseError(currentUrl, response.status, "missing redirect location");
          currentUrl = redirectUrl(location, currentUrl);
          continue;
        }
        if (response.status === 304) {
          await discardBody(response);
          if (!cached || (!headers["If-None-Match"] && !headers["If-Modified-Since"])) {
            throw responseError(currentUrl, 304, "no validated cached representation for this response");
          }
          const record = {
            ...cached,
            checkedAt: now(),
            etag: header(response, "etag") || cached.etag,
            lastModified: header(response, "last-modified") || cached.lastModified,
          };
          await atomicWrite(path, JSON.stringify(record));
          return result(record, "revalidated", 304);
        }
        if (response.status !== 200) {
          await discardBody(response);
          if (response.status === 404 || response.status === 410) await rm(path, { force: true });
          throw responseError(currentUrl, response.status);
        }

        const body = await boundedText(response, maxBytes, currentUrl);
        await validate(body);
        const timestamp = now();
        const record = {
          schemaVersion: SCHEMA_VERSION,
          url,
          finalUrl: currentUrl,
          body,
          retrievedAt: timestamp,
          checkedAt: timestamp,
          etag: header(response, "etag"),
          lastModified: header(response, "last-modified"),
          sha256: digest(body),
        };
        await atomicWrite(path, JSON.stringify(record));
        return result(record, "downloaded", 200);
      }
    },
  };
}
