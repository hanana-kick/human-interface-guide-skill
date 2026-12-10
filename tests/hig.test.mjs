import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClient, run, parseArgs } from '../skills/human-interface-guidelines/scripts/hig.mjs';
import { topicUrl, dataUrl, markdownUrl } from '../skills/human-interface-guidelines/scripts/lib/source.mjs';

const docId = id => `doc://com.apple.HIG/design/human-interface-guidelines${id ? `/${id}` : ''}`;
const topic = (id, title, role = 'article', description = '') => ({ id, title, role, description });
function indexDocument(id, title, children = [], role = 'collectionGroup') {
  return JSON.stringify({
    identifier: { url: docId(id) }, metadata: { title, role },
    topicSections: [{ title: 'Topics', identifiers: children.map(child => docId(child.id)) }],
    references: Object.fromEntries(children.map(child => [docId(child.id), {
      title: child.title, role: child.role, type: 'topic', url: new URL(topicUrl(child.id)).pathname,
      abstract: [{ type: 'text', text: child.description }],
    }])),
  });
}
function markdown(id, title, content) {
  return `<!--\n${JSON.stringify({ framework: 'Human Interface Guidelines', identifier: new URL(topicUrl(id)).pathname, title, role: 'article' })}\n-->\n\n# ${title}\n\n${content}\n`;
}
async function fixture(t) {
  const workspace = await mkdtemp(join(tmpdir(), 'hig-client-test-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const records = new Map();
  const calls = [];
  let now = 0;
  const set = (url, body, etag = '"v1"') => records.set(url, { body, etag });
  set(dataUrl(), indexDocument('', 'Human Interface Guidelines', [
    topic('foundations', 'Foundations', 'collectionGroup', 'Core design concepts'),
    topic('components', 'Components', 'collectionGroup', 'Controls and navigation'),
  ], 'collection'));
  set(dataUrl('foundations'), indexDocument('foundations', 'Foundations', [
    topic('layout', 'Layout', 'article', 'Arrange information'),
    topic('typography', 'Typography', 'article', 'Text presentation'),
  ]));
  set(dataUrl('components'), indexDocument('components', 'Components', [
    topic('navigation', 'Navigation', 'collectionGroup', 'This nested collection has a nonempty description'),
  ]));
  set(dataUrl('navigation'), indexDocument('navigation', 'Navigation', [
    topic('sidebars', 'Sidebars', 'article', 'Provide navigation'),
    topic('layout', 'Layout', 'article', 'Arrange information'),
    topic('components', 'Components', 'collectionGroup', 'A repeated ancestor'),
  ]));
  for (const [id, title] of [['layout', 'Layout'], ['typography', 'Typography'], ['sidebars', 'Sidebars']]) {
    set(dataUrl(id), indexDocument(id, title, [], 'article'));
  }
  set(markdownUrl('layout'), markdown('layout', 'Layout', 'Arrange content.\n\n## Adaptation\nPreserve context when resizing windows.\nSee [Sidebars](/design/human-interface-guidelines/sidebars#Selection).'));
  set(markdownUrl('typography'), markdown('typography', 'Typography', 'Text presentation.\n\n## Legibility\nSupport larger text.'));
  set(markdownUrl('sidebars'), markdown('sidebars', 'Sidebars', 'Navigate content.\n\n## Selection\nKeep the selected destination visible.'));
  const fetcher = async (url, options) => {
    calls.push({ url, options });
    const record = records.get(url);
    if (!record) return new Response(null, { status: 404 });
    if (record.error) throw new Error(record.error);
    if (record.status) return new Response(null, { status: record.status });
    if (options.headers['If-None-Match'] === record.etag) return new Response(null, { status: 304, headers: { etag: record.etag } });
    return new Response(record.body, { status: 200, headers: { etag: record.etag } });
  };
  const config = { workspace, fetcher, clock: () => new Date(Date.UTC(2026, 11, 10, 0, 0, now++)).toISOString() };
  return { workspace, records, calls, set, config, client: createClient(config) };
}

test('catalog follows declared roles through described groups, cycles, and multiple parents', async t => {
  const { client, calls } = await fixture(t);
  const catalog = await client.catalog();
  assert.equal(catalog.complete, true);
  assert.equal(catalog.topics.length, 6);
  assert.equal(catalog.sources.length, 7);
  assert.deepEqual(catalog.topics.find(item => item.id === 'layout').parents.sort(), ['foundations', 'navigation']);
  assert.equal(calls.filter(call => call.url === dataUrl('components')).length, 1);
  assert.ok(catalog.edges.some(edge => edge.parent === 'navigation' && edge.child === 'sidebars'));
});

test('catalog refresh discovers newly published and removed topics without reinstalling', async t => {
  const { client, set } = await fixture(t);
  await client.catalog();
  set(dataUrl('foundations'), indexDocument('foundations', 'Foundations', [topic('color', 'Color')]), '"v2"');
  set(dataUrl('color'), indexDocument('color', 'Color', [], 'article'));
  const updated = await client.catalog();
  assert.ok(updated.topics.some(item => item.id === 'color'));
  assert.ok(!updated.topics.some(item => item.id === 'typography'));
  assert.ok(updated.sources.some(source => source.httpStatus === 304));
});

test('collection failures and traversal limits explicitly mark incomplete coverage', async t => {
  const { client, records, config } = await fixture(t);
  records.set(dataUrl('components'), { status: 503 });
  const partial = await client.catalog();
  assert.equal(partial.complete, false);
  assert.equal(partial.errors[0].id, 'components');
  assert.ok(partial.topics.some(item => item.id === 'layout'));
  const limited = await createClient({ ...config, maxDocuments: 1 }).catalog();
  assert.equal(limited.complete, false);
  assert.match(limited.errors[0].message, /limit/);
});

test('catalog also discovers children newly introduced under article-role pages', async t => {
  const { client, set } = await fixture(t);
  set(dataUrl('layout'), indexDocument('layout', 'Layout', [topic('resizing', 'Resizing')], 'article'), '"v2"');
  set(dataUrl('resizing'), indexDocument('resizing', 'Resizing', [], 'article'));
  const catalog = await client.catalog();
  assert.equal(catalog.complete, true);
  assert.deepEqual(catalog.topics.find(item => item.id === 'resizing').parents, ['layout']);
});

test('selected retrieval creates readable Markdown and provenance, then finds a body-only concept', async t => {
  const { client } = await fixture(t);
  const result = await client.getMany(['layout', 'typography', 'layout']);
  assert.equal(result.complete, true);
  assert.equal(result.documents.length, 2);
  const document = result.documents[0];
  assert.equal(await readFile(document.path, 'utf8'), document.markdown);
  const proof = JSON.parse(await readFile(`${document.path}.json`, 'utf8'));
  assert.equal(proof.source.sha256, document.source.sha256);
  const search = await client.search('resizing', { scope: 'body' });
  assert.equal(search.total, 1);
  assert.equal(search.results[0].id, 'layout');
  assert.match(search.results[0].snippet.section, /Adaptation/);
  assert.equal(search.results[0].source.httpStatus, 304);
  assert.equal(search.coverage.searchedDocuments, 2);
  const hits = await client.grep('resizing');
  const hit = hits.results[0];
  assert.match(document.markdown.split('\n')[hit.line - 1], /resizing/);
});

test('links exposes anchored related documents that can expand the workspace', async t => {
  const { client } = await fixture(t);
  const linked = await client.links('layout');
  assert.equal(linked.links[0].id, 'sidebars');
  assert.match(linked.links[0].url, /#Selection$/);
  await client.get(linked.links[0].url);
  const result = await client.search('selected', { scope: 'body' });
  assert.equal(result.results[0].id, 'sidebars');
});

test('sync --all loads all articles while sync with no topics revalidates the saved corpus', async t => {
  const { client } = await fixture(t);
  const first = await client.sync([], { all: true });
  assert.equal(first.complete, true);
  assert.equal(first.catalogArticles, 3);
  assert.equal(first.documents.length, 3);
  assert.equal(first.downloaded, 3);
  const second = await client.sync();
  assert.equal(second.requestedDocuments, 3);
  assert.equal(second.revalidated, 3);
  const result = await client.search('selected', { scope: 'body' });
  assert.equal(result.coverage.catalogArticlesInWorkspace, 3);
});

test('failed revalidation returns partial errors without stale evidence and 404 removes deleted documents', async t => {
  const { client, records, workspace } = await fixture(t);
  await client.sync([], { all: true });
  records.set(markdownUrl('layout'), { status: 503 });
  const failed = await client.search('resizing', { scope: 'body' });
  assert.equal(failed.complete, false);
  assert.equal(failed.total, 0);
  assert.equal(failed.errors[0].status, 503);
  records.delete(markdownUrl('layout'));
  const missing = await client.getMany(['layout', 'typography']);
  assert.equal(missing.complete, false);
  assert.equal(missing.documents.length, 1);
  assert.equal(missing.errors[0].status, 404);
  await assert.rejects(readFile(join(workspace, 'documents/layout.md')), { code: 'ENOENT' });
});

test('offline exploration uses saved data, visibly labels provenance, and never calls the network', async t => {
  const { client, config } = await fixture(t);
  await client.sync([], { all: true });
  const offline = createClient({ ...config, offline: true, fetcher: () => { throw new Error('unexpected network'); } });
  const catalog = await offline.catalog();
  assert.equal(catalog.freshness, 'unverified');
  assert.ok(catalog.sources.every(source => source.freshness === 'unverified'));
  const search = await offline.search('resizing', { scope: 'body' });
  assert.equal(search.results[0].source.freshness, 'unverified');
  await assert.rejects(offline.sync(), /online/);
});

test('CLI routes commands, scopes, pagination and literal/regex patterns', async t => {
  const { config } = await fixture(t);
  await run(['sync', '--all'], config);
  const catalog = await run(['catalog', '--limit', '2', '--offset', '1'], config);
  assert.equal(catalog.total, 6);
  assert.equal(catalog.topics.length, 2);
  assert.equal(catalog.nextOffset, 3);
  assert.equal(catalog.sourceSummary.resources, 7);
  assert.equal(JSON.parse(await readFile(catalog.catalogPath, 'utf8')).topics.length, 6);
  const search = await run(['search', 'selected', '--scope', 'body', '--limit', '1', '--offline'], config);
  assert.equal(search.results.length, 1);
  assert.equal(search.results[0].id, 'sidebars');
  const hits = await run(['grep', 'resiz.*window', '--regex', '--context', '0'], config);
  assert.equal(hits.results.length, 1);
  const links = await run(['links', 'layout'], config);
  assert.equal(links.links[0].id, 'sidebars');
  assert.match((await run(['--help'])).help, /sync --all/);
});

test('invalid CLI options fail before retrieval; body search on an empty workspace is actionable', async t => {
  const { client, calls } = await fixture(t);
  for (const args of [
    ['invalid'], ['get'], ['links', 'layout', 'sidebars'], ['sync', '--offline'],
    ['sync', '--all', 'layout'], ['search', 'hello', '--scope', 'vector'],
    ['search', 'hello', '--limit', '0'], ['get', 'layout', '--all'],
    ['catalog', '--offline', '--refresh'], ['grep', 'foo', '--context', '-1'],
  ]) assert.throws(() => parseArgs(args));
  await assert.rejects(client.search('resizing', { scope: 'body' }), /get <topics> or sync --all/);
  await assert.rejects(client.search('!!!'), /at least one word/);
  await assert.rejects(client.grep('(', { regex: true }), /Invalid regular expression/);
  assert.equal(calls.length, 0);
});
