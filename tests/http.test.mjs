import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { atomicWrite, createHttpStore } from "../skills/human-interface-guidelines/scripts/lib/http.mjs";

const URL = "https://developer.apple.com/design/human-interface-guidelines/layout.md";
const NEXT_URL = "https://developer.apple.com/design/human-interface-guidelines/typography.md";
const DATE_1 = "2026-12-10T01:00:00.000Z";
const DATE_2 = "2026-12-10T02:00:00.000Z";

async function setup(t, fetcher, options = {}) {
  const workspace = await mkdtemp(join(tmpdir(), "hig-http-test-"));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const path = join(workspace, "http", `${createHash("sha256").update(URL).digest("hex")}.json`);
  const store = createHttpStore({ workspace, fetcher, clock: () => DATE_1, ...options });
  return { store, workspace, path };
}

test("conditional GET reuses a validated body but advances only its checked time", async (t) => {
  const requests = [];
  let tick = 0;
  const { store, path } = await setup(t, async (url, options) => {
    requests.push({ url, options });
    return requests.length === 1
      ? new Response("original", { headers: { etag: '"v1"', "last-modified": "Wed, 09 Dec 2026 00:00:00 GMT" } })
      : new Response(null, { status: 304 });
  }, { clock: () => [DATE_1, DATE_2][tick++] });
  const first = await store.read(URL);
  const second = await store.read(URL);
  assert.equal(first.source.cacheStatus, "downloaded");
  assert.equal(second.body, "original");
  assert.equal(second.source.retrievedAt, DATE_1);
  assert.equal(second.source.checkedAt, DATE_2);
  assert.equal(second.source.httpStatus, 304);
  assert.equal(second.source.cacheStatus, "revalidated");
  assert.equal(second.source.freshness, "checked");
  assert.equal(second.source.sha256, first.source.sha256);
  assert.equal(requests[1].options.headers["If-None-Match"], '"v1"');
  assert.equal(requests[1].options.headers["If-Modified-Since"], undefined);
  assert.equal(requests[1].options.headers["Cache-Control"], "no-cache");
  assert.equal(requests[1].options.cache, "no-store");
  assert.equal(requests[1].options.redirect, "manual");
  assert.equal(JSON.parse(await readFile(path, "utf8")).checkedAt, DATE_2);
});

test("a changed 200 representation replaces the body, hash and download timestamp", async (t) => {
  let count = 0;
  const { store } = await setup(t, async () => {
    count += 1;
    return new Response(`revision ${count}`, { headers: { etag: `"v${count}"` } });
  }, { clock: () => count === 1 ? DATE_1 : DATE_2 });
  const first = await store.read(URL);
  const next = await store.read(URL);
  assert.notEqual(next.source.sha256, first.source.sha256);
  assert.equal(next.source.retrievedAt, DATE_2);
  assert.equal(next.source.etag, '"v2"');
  const offline = await store.read(URL, { offline: true });
  assert.equal(count, 2);
  assert.equal(offline.body, "revision 2");
  assert.equal(offline.source.freshness, "unverified");
  assert.equal(offline.source.cacheStatus, "offline");
  assert.equal(offline.source.httpStatus, null);
});

test("Last-Modified is used when an ETag is unavailable", async (t) => {
  const modified = "Wed, 09 Dec 2026 00:00:00 GMT";
  let count = 0;
  const { store } = await setup(t, async (_url, { headers }) => {
    count += 1;
    if (count === 1) return new Response("doc", { headers: { "last-modified": modified } });
    assert.equal(headers["If-Modified-Since"], modified);
    assert.equal(headers["If-None-Match"], undefined);
    return new Response(null, { status: 304 });
  });
  await store.read(URL);
  assert.equal((await store.read(URL)).source.cacheStatus, "revalidated");
});

test("validator-free responses are downloaded again and refresh omits cached validators", async (t) => {
  let count = 0;
  const { store } = await setup(t, async (_url, { headers }) => {
    count += 1;
    assert.equal(headers["If-Modified-Since"], undefined);
    assert.equal(headers["If-None-Match"], undefined);
    return new Response(`body ${count}`, { headers: count === 2 ? { etag: '"v2"' } : {} });
  });
  await store.read(URL);
  assert.equal((await store.read(URL)).body, "body 2");
  assert.equal((await store.read(URL, { refresh: true })).body, "body 3");
});

test("offline reads require a valid existing document and never issue a request", async (t) => {
  const { store } = await setup(t, () => { throw new Error("Must not reach network"); });
  await assert.rejects(store.read(URL, { offline: true }), /No valid offline copy/);
  await assert.rejects(store.read(URL, { offline: true, refresh: true }), /cannot refresh/);
});

test("HTTP and network failures never silently return an old copy", async (t) => {
  let state = "ok";
  const { store } = await setup(t, async () => {
    if (state === "error") throw new Error("Connection lost");
    if (state === "503") return new Response("unavailable", { status: 503 });
    return new Response("cached", { headers: { etag: '"v1"' } });
  });
  await store.read(URL);
  state = "503";
  await assert.rejects(store.read(URL), error => error.status === 503);
  state = "error";
  await assert.rejects(store.read(URL), /Failed to revalidate.*Connection lost/);
  const offline = await store.read(URL, { offline: true });
  assert.equal(offline.source.checkedAt, DATE_1);
  assert.equal(offline.source.freshness, "unverified");
});

test("404 and 410 invalidate cached representations", async (t) => {
  for (const status of [404, 410]) {
    let deleted = false;
    const { store } = await setup(t, async () => deleted
      ? new Response("gone", { status })
      : new Response("doc", { headers: { etag: '"v1"' } }));
    await store.read(URL);
    deleted = true;
    await assert.rejects(store.read(URL), error => error.status === status);
    await assert.rejects(store.read(URL, { offline: true }), /No valid offline copy/);
  }
});

test("corrupt cache hashes cannot be used offline or as HTTP validators", async (t) => {
  let count = 0;
  const { store, path } = await setup(t, async (_url, { headers }) => {
    count += 1;
    if (count > 1) assert.equal(headers["If-None-Match"], undefined);
    return new Response("valid document", { headers: { etag: '"v1"' } });
  });
  await store.read(URL);
  const record = JSON.parse(await readFile(path, "utf8"));
  record.body = "tampered document";
  await writeFile(path, JSON.stringify(record));
  await assert.rejects(store.read(URL, { offline: true }), /No valid offline copy/);
  assert.equal((await store.read(URL)).body, "valid document");
  assert.equal(count, 2);
});

test("invalid responses are rejected before persistence and do not replace an older copy", async (t) => {
  let body = "VALID: first";
  const validate = text => { assert.match(text, /^VALID:/); };
  const { store } = await setup(t, async () => new Response(body));
  await store.read(URL, { validate });
  body = "<html>unexpected gateway response</html>";
  await assert.rejects(store.read(URL, { validate }));
  assert.equal((await store.read(URL, { offline: true, validate })).body, "VALID: first");
  await assert.rejects(store.read(NEXT_URL, { validate }));
  await assert.rejects(store.read(NEXT_URL, { offline: true, validate }), /No valid offline copy/);
});

test("an unsolicited 304 cannot create a document or claim refreshed content", async (t) => {
  const { store } = await setup(t, async () => new Response(null, { status: 304 }));
  await assert.rejects(store.read(URL), error => error.status === 304);
  await assert.rejects(store.read(URL, { offline: true }), /No valid offline copy/);
});

test("only scoped Apple HIG URLs can reach the fetcher", async (t) => {
  let count = 0;
  const { store } = await setup(t, async () => { count += 1; return new Response("ok"); });
  const unsafe = [
    "http://developer.apple.com/design/human-interface-guidelines.md",
    "https://developer.apple.com:443/design/human-interface-guidelines.md",
    "https://user@developer.apple.com/design/human-interface-guidelines.md",
    "https://developer.apple.com.evil.test/design/human-interface-guidelines.md",
    "https://developer.apple.com/design/human-interface-guidelines/../secrets.md",
    "https://developer.apple.com/design/human-interface-guidelines/%2e%2e/layout.md",
    "https://developer.apple.com/documentation/swift.json",
    `${URL}?query=1`, `${URL}#part`,
  ];
  for (const url of unsafe) await assert.rejects(store.read(url), /Only official Apple HIG/);
  assert.equal(count, 0);
  const json = "https://developer.apple.com/tutorials/data/design/human-interface-guidelines.json";
  await store.read(json);
  assert.equal(count, 1);
});

test("cross-origin redirects are rejected before the external request", async (t) => {
  const requests = [];
  const { store } = await setup(t, async (url) => {
    requests.push(url);
    return new Response(null, { status: 302, headers: { location: "https://evil.test/stolen.md" } });
  });
  await assert.rejects(store.read(URL), /Only official Apple HIG/);
  assert.deepEqual(requests, [URL]);
});

test("official redirects revalidate only the representation at the final location", async (t) => {
  const requests = [];
  const { store } = await setup(t, async (url, { headers }) => {
    requests.push({ url, headers });
    if (url === URL) {
      assert.equal(headers["If-None-Match"], undefined);
      return new Response(null, { status: 302, headers: { location: NEXT_URL } });
    }
    return headers["If-None-Match"]
      ? new Response(null, { status: 304 })
      : new Response("document", { headers: { etag: '"destination"' } });
  });
  await store.read(URL);
  assert.equal((await store.read(URL)).source.cacheStatus, "revalidated");
  assert.equal(requests[3].headers["If-None-Match"], '"destination"');
});

test("redirect cycles terminate without unbounded requests", async (t) => {
  let count = 0;
  const { store } = await setup(t, async () => {
    count += 1;
    return new Response(null, { status: 302, headers: { location: URL } });
  });
  await assert.rejects(store.read(URL), /redirect limit/);
  assert.equal(count, 1);
});

test("streamed and declared oversize responses are rejected without caching", async (t) => {
  for (const headers of [{}, { "content-length": "1000" }]) {
    const { store } = await setup(t, async () => new Response("0123456789", { headers }), { maxBytes: 5 });
    await assert.rejects(store.read(URL), /exceeds 5 bytes/);
    await assert.rejects(store.read(URL, { offline: true }), /No valid offline copy/);
  }
});

test("atomic writes leave complete replacement content and no temporary files", async (t) => {
  const { workspace } = await setup(t, async () => new Response("unused"));
  const path = join(workspace, "generated", "catalog.json");
  await atomicWrite(path, "first");
  await atomicWrite(path, "second");
  assert.equal(await readFile(path, "utf8"), "second");
  assert.deepEqual(await readdir(join(workspace, "generated")), ["catalog.json"]);
});
