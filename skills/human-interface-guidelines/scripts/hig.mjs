import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { createClient, sourceSummary } from './lib/client.mjs';

const HELP = `Apple HIG live document exploration (Node.js 20+)

Usage: node scripts/hig.mjs <command> [arguments] [options]

  catalog                         Discover the official topic tree (50 topics/page)
  list [topic]                    Read direct children of a collection
  search <keywords>               Rank catalog titles/abstracts with BM25
  search <keywords> --scope body  Rank downloaded document text with BM25
  get <topic-or-url> [...]         Read and save complete official Markdown
  links <topic-or-url>             Read HIG references in a document
  grep <pattern>                  Find evidence lines in downloaded documents
  sync [topic-or-url ...]          Revalidate catalog and selected/saved documents
  sync --all                      Download/revalidate all topic-tree articles

Options:
  --workspace <path>  Document workspace (HIG_WORKSPACE or a user-specific temp directory)
  --offline           Explicitly read saved data without claiming it is current
  --refresh           Unconditional download instead of HTTP conditional requests
  --limit <n>         Page size for catalog/search/grep (defaults: 50/20/50)
  --offset <n>        Result offset for catalog/search/grep (default: 0)
  --context <n>       grep excerpt lines on each side (default: 2)
  --regex             Interpret grep pattern as a JavaScript regular expression
  --case-sensitive    Match grep pattern with case sensitivity
  --help              Show this help

Online commands revalidate their sources. Body search/grep cover downloaded
documents only; use sync --all to broaden coverage. Search is lexical; the agent
translates and expands concepts, explores categories, and follows references.
JSON stdout; exit 0 success, 1 fatal/usage error, 2 partial retrieval failure.
`;

const BOOLEAN = new Set(['offline', 'refresh', 'all', 'regex', 'case-sensitive', 'help']);
const VALUES = new Set(['workspace', 'scope', 'limit', 'offset', 'context']);
const COMMON = ['workspace', 'offline', 'refresh', 'help'];
const ALLOWED = {
  catalog: [...COMMON, 'limit', 'offset'], list: COMMON, get: COMMON, links: COMMON,
  search: [...COMMON, 'scope', 'limit', 'offset'],
  grep: [...COMMON, 'regex', 'case-sensitive', 'context', 'limit', 'offset'],
  sync: [...COMMON, 'all'],
};

function parseArgs(argv) {
  const options = {};
  const positionals = [];
  let literal = false;
  for (let index = 0; index < argv.length; index++) {
    const value = argv[index];
    if (literal) { positionals.push(value); continue; }
    if (value === '--') { literal = true; continue; }
    if (value === '-h') { options.help = true; continue; }
    if (!value.startsWith('--')) { positionals.push(value); continue; }
    const [key, ...rest] = value.slice(2).split('=');
    if (Object.hasOwn(options, key)) throw new Error(`Duplicate option: --${key}`);
    if (BOOLEAN.has(key)) {
      if (rest.length) throw new Error(`--${key} takes no value`);
      options[key] = true;
    } else if (VALUES.has(key)) {
      const next = rest.length ? rest.join('=') : argv[++index];
      if (!next || next.startsWith('--')) throw new Error(`--${key} requires a value`);
      options[key] = next;
    } else throw new Error(`Unknown option: --${key}`);
  }
  const [command, ...args] = positionals;
  if (options.help || command === 'help' || !command) return { help: HELP };
  if (!ALLOWED[command]) throw new Error(`Unknown command: ${command}. Use --help`);
  for (const key of Object.keys(options)) {
    if (!ALLOWED[command].includes(key)) throw new Error(`--${key} is not supported by ${command}`);
  }
  for (const key of ['limit', 'offset', 'context']) {
    if (options[key] !== undefined) {
      if (!/^\d+$/.test(options[key])) throw new Error(`--${key} must be an integer`);
      options[key] = Number(options[key]);
      const min = key === 'limit' ? 1 : 0;
      const max = key === 'context' ? 20 : key === 'limit' ? 1000 : Number.MAX_SAFE_INTEGER;
      if (!Number.isSafeInteger(options[key]) || options[key] < min || options[key] > max) throw new Error(`--${key} must be between ${min} and ${max}`);
    }
  }
  if (command === 'catalog' && args.length || command === 'list' && args.length > 1 || command === 'links' && args.length !== 1) throw new Error(`Invalid arguments for ${command}. Use --help`);
  if (['get', 'search', 'grep'].includes(command) && !args.length) throw new Error(`${command} requires an argument`);
  if (options.offline && options.refresh) throw new Error('--offline and --refresh cannot be combined');
  if (command === 'sync' && options.offline) throw new Error('sync requires online access');
  if (command === 'sync' && options.all && args.length) throw new Error('Use sync --all or explicit topics, not both');
  if (options.scope && !['catalog', 'body'].includes(options.scope)) throw new Error('--scope must be catalog or body');
  return { command, args, options };
}

export async function run(argv, clientOptions = {}) {
  const parsed = parseArgs(argv);
  if (parsed.help) return parsed;
  const { command, args, options } = parsed;
  const client = createClient({
    ...clientOptions,
    ...(options.workspace ? { workspace: options.workspace } : {}),
    offline: options.offline ?? clientOptions.offline ?? false,
    refresh: options.refresh ?? clientOptions.refresh ?? false,
  });
  switch (command) {
    case 'catalog': {
      const catalog = await client.catalog();
      const limit = options.limit ?? 50;
      const offset = options.offset ?? 0;
      const topics = catalog.topics.slice(offset, offset + limit);
      const selected = new Set(topics.map(topic => topic.id));
      return {
        generatedAt: catalog.generatedAt, scope: catalog.scope, complete: catalog.complete, freshness: catalog.freshness,
        total: catalog.topics.length, limit, offset, nextOffset: offset + topics.length < catalog.topics.length ? offset + topics.length : null,
        topics, edges: catalog.edges.filter(edge => selected.has(edge.child)),
        sourceSummary: sourceSummary(catalog.sources), catalogPath: join(client.workspace, 'catalog.json'), errors: catalog.errors,
      };
    }
    case 'list': return client.list(args[0] || '');
    case 'get': return client.getMany(args);
    case 'links': return client.links(args[0]);
    case 'sync': return client.sync(args, { all: options.all });
    case 'search': return client.search(args.join(' '), { scope: options.scope, limit: options.limit, offset: options.offset });
    case 'grep': return client.grep(args.join(' '), { limit: options.limit, offset: options.offset, context: options.context, regex: options.regex, caseSensitive: options['case-sensitive'] });
  }
}

export { createClient, parseArgs };
export { topicId, topicUrl } from './lib/source.mjs';

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await run(process.argv.slice(2));
    console.log(result.help || JSON.stringify(result, null, 2));
    if (result.complete === false) process.exitCode = 2;
  } catch (error) {
    console.error(JSON.stringify({ error: error.message || String(error), ...(error.status ? { status: error.status } : {}) }));
    process.exitCode = 1;
  }
}
