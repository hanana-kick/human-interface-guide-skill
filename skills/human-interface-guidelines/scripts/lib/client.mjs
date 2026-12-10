import { readdir, readFile, rm } from 'node:fs/promises';
import { homedir, platform } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { createHttpStore, atomicWrite } from './http.mjs';
import { topicId, topicUrl, markdownUrl, dataUrl, parseMarkdown, parseIndex, parseLinks } from './source.mjs';
import { searchDocuments, grepDocuments } from './search.mjs';

export function defaultWorkspace() {
  const home = homedir();
  const cache = platform() === 'darwin' ? join(home, 'Library', 'Caches') : platform() === 'win32' ? (process.env.LOCALAPPDATA || join(home, 'AppData', 'Local')) : (process.env.XDG_CACHE_HOME || join(home, '.cache'));
  return process.env.HIG_WORKSPACE || join(cache, 'apple-hig');
}

function errorDetails(id, error) {
  return { id, url: topicUrl(id), message: error.message || String(error), ...(error.status ? { status: error.status } : {}) };
}

async function mapConcurrent(items, concurrency, work) {
  const output = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(items.length, concurrency) }, async () => {
    while (next < items.length) {
      const index = next++;
      try { output[index] = { value: await work(items[index]) }; }
      catch (error) { output[index] = { error }; }
    }
  }));
  return output;
}

function documentSummary(document) {
  const { markdown, ...summary } = document;
  return summary;
}

export function sourceSummary(sources) {
  const times = sources.map(source => source.checkedAt).filter(Boolean).sort();
  return {
    resources: sources.length,
    downloaded: sources.filter(source => source.cacheStatus === 'downloaded').length,
    revalidated: sources.filter(source => source.cacheStatus === 'revalidated').length,
    offline: sources.filter(source => source.cacheStatus === 'offline').length,
    oldestCheckedAt: times[0] ?? null, newestCheckedAt: times.at(-1) ?? null,
  };
}

export function createClient({
  workspace = defaultWorkspace(), fetcher = globalThis.fetch,
  clock = () => new Date().toISOString(), offline = false, refresh = false,
  concurrency = 4, maxDocuments = 2000, timeoutMs = 20000, httpWorkspace = workspace,
} = {}) {
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 16) throw new Error('Concurrency must be between 1 and 16');
  if (!Number.isInteger(maxDocuments) || maxDocuments < 1) throw new Error('maxDocuments must be positive');
  if (offline && refresh) throw new Error('--offline and --refresh cannot be combined');
  const directory = resolve(workspace);
  const store = createHttpStore({ workspace: resolve(httpWorkspace), fetcher, clock, timeoutMs });
  const request = (url, validate) => store.read(url, { offline, refresh, validate });
  const documentPath = id => join(directory, 'documents', `${id || '_index'}.md`);

  async function savedIds() {
    const root = join(directory, 'documents');
    const files = [];
    async function visit(path) {
      let entries;
      try { entries = await readdir(path, { withFileTypes: true }); }
      catch (error) { if (error.code === 'ENOENT') return; throw error; }
      for (const entry of entries) {
        const child = join(path, entry.name);
        if (entry.isDirectory()) await visit(child);
        else if (entry.isFile() && entry.name.endsWith('.md')) {
          const id = relative(root, child).replaceAll('\\', '/').slice(0, -3);
          files.push(id === '_index' ? '' : topicId(id));
        }
      }
    }
    await visit(root);
    return [...new Set(files)].sort();
  }

  async function coverage(ids) {
    let snapshot;
    try { snapshot = JSON.parse(await readFile(join(directory, 'catalog.json'), 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error; }
    const articles = Array.isArray(snapshot?.topics) ? snapshot.topics.filter(item => item.role === 'article') : null;
    const loaded = new Set(ids);
    return {
      scope: 'workspace', searchedDocuments: ids.length,
      knownCatalogArticles: articles?.length ?? null,
      catalogArticlesInWorkspace: articles?.filter(item => loaded.has(item.id)).length ?? null,
      catalogSnapshotAt: snapshot?.generatedAt ?? null,
      catalogSnapshotComplete: snapshot?.complete ?? null,
      catalogSnapshotFreshness: snapshot?.freshness ?? null,
      catalogSourceCheckedAt: snapshot?.sources?.map(source => source.checkedAt).sort()[0] ?? null,
      note: 'Only downloaded documents are searched. Use sync --all to load the current topic-tree corpus; catalog figures describe the last catalog snapshot.',
    };
  }

  async function loadDocuments(ids) {
    const unique = [...new Set(ids.map(id => topicId(id)))];
    const loaded = await mapConcurrent(unique, concurrency, id => client.get(id));
    return {
      documents: loaded.flatMap(item => item.value ? [item.value] : []),
      errors: loaded.flatMap((item, index) => item.error ? [errorDetails(unique[index], item.error)] : []),
    };
  }

  const client = {
    workspace: directory,

    async get(topic = '') {
      const id = topicId(topic);
      let result;
      try { result = await request(markdownUrl(id), body => parseMarkdown(body, id)); }
      catch (error) {
        if (error.status === 404 || error.status === 410) {
          await rm(documentPath(id), { force: true });
          await rm(`${documentPath(id)}.json`, { force: true });
        }
        throw error;
      }
      const parsed = parseMarkdown(result.body, id);
      const document = { ...parsed, markdownUrl: markdownUrl(id), source: result.source, path: documentPath(id), markdown: result.body };
      await atomicWrite(document.path, result.body);
      await atomicWrite(`${document.path}.json`, JSON.stringify(documentSummary(document), null, 2) + '\n');
      return document;
    },

    async list(topic = '') {
      const id = topicId(topic);
      const result = await request(dataUrl(id), body => parseIndex(body, id));
      const parsed = parseIndex(result.body, id);
      await atomicWrite(join(directory, 'metadata', (id || '_index') + '.json'), JSON.stringify({ ...parsed, source: result.source }, null, 2) + '\n');
      return { source: { ...result.source, id, title: parsed.title, role: parsed.role, description: parsed.description, canonicalUrl: parsed.url }, topics: parsed.topics };
    },

    async catalog() {
      const entries = new Map();
      const edges = new Map();
      const scheduled = new Set(['']);
      const queue = [''];
      const sources = [];
      const errors = [];
      while (queue.length) {
        const batch = queue.splice(0, concurrency);
        const responses = await mapConcurrent(batch, concurrency, id => client.list(id));
        for (let index = 0; index < batch.length; index++) {
          const id = batch[index];
          const response = responses[index];
          if (response.error) {
            if (!id) throw response.error;
            errors.push(errorDetails(id, response.error));
            continue;
          }
          const { source, topics } = response.value;
          sources.push(source);
          if (id && entries.has(id)) {
            Object.assign(entries.get(id), { title: source.title, role: source.role, description: source.description });
          }
          for (const topic of topics) {
            if (!topic.id) continue;
            const entry = entries.get(topic.id) || { ...topic, parents: [] };
            if (!entry.parents.includes(id)) entry.parents.push(id);
            entries.set(topic.id, entry);
            const edge = { parent: id, child: topic.id, section: topic.section || null };
            edges.set(JSON.stringify(edge), edge);
            // Article roles may also acquire children. Read every reachable topic's
            // structural data instead of guessing leaf nodes from titles or roles.
            if (!scheduled.has(topic.id)) {
              if (scheduled.size >= maxDocuments) {
                errors.push({ id: topic.id, url: topic.url, message: 'Topic discovery limit reached; catalog is incomplete' });
                continue;
              }
              scheduled.add(topic.id);
              queue.push(topic.id);
            }
          }
        }
      }
      const result = {
        generatedAt: clock(), scope: 'official-topic-tree', complete: errors.length === 0,
        freshness: offline ? 'unverified' : 'checked',
        topics: [...entries.values()].sort((a, b) => a.id.localeCompare(b.id)),
        edges: [...edges.values()], sources, errors,
      };
      await atomicWrite(join(directory, 'catalog.json'), JSON.stringify(result, null, 2) + '\n');
      return result;
    },

    async getMany(topics) {
      const result = await loadDocuments(topics);
      return { complete: result.errors.length === 0, freshness: offline ? 'unverified' : 'checked', ...result };
    },

    async links(topic) {
      const document = await client.get(topic);
      return { document: documentSummary(document), links: parseLinks(document.markdown, document.id) };
    },

    async sync(topics = [], { all = false } = {}) {
      if (offline) throw new Error('sync requires online access; use get/catalog/search --offline to inspect saved data');
      if (all && topics.length) throw new Error('Use sync --all or explicit topics, not both');
      const catalog = await client.catalog();
      const previous = await savedIds();
      const requested = all
        ? [...new Set([...catalog.topics.filter(topic => topic.role === 'article').map(topic => topic.id), ...previous])]
        : topics.length ? topics : previous;
      const result = await loadDocuments(requested);
      const errors = [...catalog.errors, ...result.errors];
      const documents = result.documents.map(documentSummary);
      return {
        workspace: directory, mode: all ? 'all' : topics.length ? 'selected' : 'saved',
        complete: errors.length === 0, catalogComplete: catalog.complete,
        catalogArticles: catalog.topics.filter(topic => topic.role === 'article').length,
        requestedDocuments: requested.length, downloaded: documents.filter(doc => doc.source.cacheStatus === 'downloaded').length,
        revalidated: documents.filter(doc => doc.source.cacheStatus === 'revalidated').length,
        documents, errors,
      };
    },

    async search(query, { scope = 'catalog', limit = 20, offset = 0 } = {}) {
      if (!['catalog', 'body'].includes(scope)) throw new Error('Search scope must be catalog or body');
      searchDocuments([], query, { limit, offset });
      if (scope === 'catalog') {
        const catalog = await client.catalog();
        const result = searchDocuments(catalog.topics, query, { limit, offset });
        const selected = new Set(result.results.map(hit => hit.id));
        return {
          query, method: 'lexical-bm25', scope, complete: catalog.complete, freshness: catalog.freshness,
          coverage: { scope: catalog.scope, indexedTopics: catalog.topics.length },
          ...result,
          limit, offset, sources: catalog.sources.filter(source => selected.has(source.id)),
          sourceSummary: sourceSummary(catalog.sources), catalogPath: join(directory, 'catalog.json'), errors: catalog.errors,
        };
      }
      const ids = await savedIds();
      if (!ids.length) throw new Error('No downloaded documents. Use get <topics> or sync --all before body search');
      const loaded = await loadDocuments(ids);
      const byId = new Map(loaded.documents.map(doc => [doc.id, doc]));
      const result = searchDocuments(loaded.documents, query, { limit, offset });
      return {
        query, method: 'lexical-bm25', scope, complete: loaded.errors.length === 0, freshness: offline ? 'unverified' : 'checked',
        coverage: await coverage(loaded.documents.map(doc => doc.id)), ...result,
        results: result.results.map(hit => ({ ...hit, source: byId.get(hit.id).source, path: byId.get(hit.id).path })),
        limit, offset, errors: loaded.errors,
      };
    },

    async grep(pattern, options = {}) {
      grepDocuments([], pattern, options);
      const ids = await savedIds();
      if (!ids.length) throw new Error('No downloaded documents. Use get <topics> or sync --all before grep');
      const loaded = await loadDocuments(ids);
      const byId = new Map(loaded.documents.map(doc => [doc.id, doc]));
      const result = grepDocuments(loaded.documents, pattern, options);
      return {
        pattern, method: options.regex ? 'regular-expression' : 'literal', complete: loaded.errors.length === 0, freshness: offline ? 'unverified' : 'checked',
        coverage: await coverage(loaded.documents.map(doc => doc.id)), ...result,
        results: result.results.map(hit => ({ ...hit, source: byId.get(hit.id).source, path: byId.get(hit.id).path })),
        limit: options.limit ?? 50, offset: options.offset ?? 0, errors: loaded.errors,
      };
    },
  };
  return client;
}
