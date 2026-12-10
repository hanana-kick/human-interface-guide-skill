import { pathToFileURL } from 'node:url';
import { createClient } from './lib/client.mjs';
import { createSnapshotClient } from './lib/snapshot.mjs';
import { runSessionHook, hookConfig } from './lib/hooks.mjs';
import { readHookInput,sessionContext,runStopHook } from './verification/gate.mjs';

const HELP = `Apple HIG local snapshot exploration (Node.js 26+)

  sync [--refresh]               Explicitly synchronize text and metadata
  hook                           Refresh on a host lifecycle event (nonblocking on errors)
  stop-hook                      Verify the active session completion gate
  hook-config codex|claude-code  Print registration JSON for SessionStart and Stop
  status                         Inspect snapshot and last successful refresh
  catalog                        Browse saved topic tree
  list [topic]                   Read saved direct children
  search <keywords>              Search all saved text (BM25)
  search <keywords> --scope catalog  Search titles and abstracts
  get <topic-or-url> [...]        Read saved Markdown and original section links
  links <topic-or-url>            Related HIG links
  grep <pattern>                 Search saved lines (optional --regex)
  media <topic[#anchor]>          List asset metadata (optional --all)
  media get <topic> <asset-id>    Fetch one image/video (optional --variant light|dark|URL)

Options: --workspace <path>, --snapshot <id> (read-only pinned source), --limit <n>, --offset <n>, --context <n>,
--regex, --case-sensitive, --scope catalog|body, --variant <trait-or-url>.
Only sync, hook and media get use the network. All other commands are local.
No TTL or polling. Register a SessionStart hook, or run sync manually.
JSON stdout; exit 0 success, 1 fatal/usage error, 2 partial retrieval failure.
`;

const BOOLEAN = new Set(['refresh','all','regex','case-sensitive','help','session-context','context-only']);
const VALUES = new Set(['workspace','snapshot','scope','limit','offset','context','variant']);
const COMMON = ['workspace','help'];
const READ = [...COMMON,'snapshot'];
const ALLOWED = {
  catalog:[...READ,'limit','offset'], list:READ, get:READ, links:READ, status:READ,
  search:[...READ,'scope','limit','offset'], grep:[...READ,'regex','case-sensitive','context','limit','offset'],
  sync:[...COMMON,'all','refresh'], hook:[...COMMON,'session-context','context-only'], 'stop-hook':COMMON, 'hook-config':COMMON, media:[...READ,'all','variant','refresh'],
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
  if (['catalog','status','sync','hook','stop-hook'].includes(command) && args.length || command === 'list' && args.length > 1 || command === 'links' && args.length !== 1) throw new Error(`Invalid arguments for ${command}. Use --help`);
  if (['get','search','grep'].includes(command) && !args.length) throw new Error(`${command} requires an argument`);
  if (command === 'hook-config' && (args.length !== 1 || !['codex','claude-code'].includes(args[0]))) throw new Error('Use hook-config codex or hook-config claude-code');
  if (command === 'media') {
    if (!args.length || (args[0] === 'get' ? args.length !== 3 : args.length !== 1)) throw new Error('Use media <topic> or media get <topic> <asset-id>');
    if (args[0] !== 'get' && (options.variant || options.refresh)) throw new Error('--variant and --refresh require media get');
    if (args[0] === 'get' && options.all) throw new Error('Select a single asset for media get');
  }
  if (options.scope && !['catalog','body'].includes(options.scope)) throw new Error('--scope must be catalog or body');
  return { command, args, options };
}

export async function run(argv,clientOptions={}){
  const parsed=parseArgs(argv);
  if(parsed.help)return parsed;
  const {command,args,options}=parsed;
  const config={...clientOptions,...(options.workspace?{workspace:options.workspace}:{}),...(options.snapshot?{snapshotId:options.snapshot}:{})};
  if(command==='hook-config')return hookConfig(args[0],{workspace:options.workspace});
  if(command==='hook'){
    const refreshed=options['context-only']?{continue:true}:await runSessionHook(config);
    if(!options['session-context']&&!options['context-only'])return refreshed;
    try{return {...refreshed,...await sessionContext(clientOptions.hookInput||await readHookInput(),config)};}
    catch(e){return {...refreshed,systemMessage:[refreshed.systemMessage,'HIG session gate context unavailable: '+e.message].filter(Boolean).join('; ')};}
  }
  if(command==='stop-hook'){
    try{return await runStopHook(clientOptions.hookInput||await readHookInput(),config);}
    catch(e){return {systemMessage:'HIG Stop hook could not read its event: '+e.message};}
  }
  const client=createSnapshotClient(config);
  switch(command){
    case 'status':return client.status();
    case 'sync':return client.sync({refresh:options.refresh});
    case 'catalog':return client.catalog({limit:options.limit,offset:options.offset});
    case 'list':return client.list(args[0]||'');
    case 'get':return client.getMany(args);
    case 'links':return client.links(args[0]);
    case 'search':return client.search(args.join(' '),{scope:options.scope,limit:options.limit,offset:options.offset});
    case 'grep':return client.grep(args.join(' '),{limit:options.limit,offset:options.offset,context:options.context,regex:options.regex,caseSensitive:options['case-sensitive']});
    case 'media':return args[0]==='get'?client.mediaGet(args[1],args[2],{variant:options.variant,refresh:options.refresh}):client.media(args[0],{all:options.all});
  }
}
export { createClient, createSnapshotClient, parseArgs };
export { topicId, topicUrl } from './lib/source.mjs';

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (Number(process.versions.node.split('.')[0]) < 26) throw new Error('Node.js 26 or later is required; use a current supported stable release');
    const result = await run(process.argv.slice(2));
    console.log(result.help || JSON.stringify(result, null, 2));
    if (result.complete === false) process.exitCode = 2;
  } catch (error) {
    console.error(JSON.stringify({ error: error.message || String(error), ...(error.status ? { status: error.status } : {}) }));
    process.exitCode = 1;
  }
}
