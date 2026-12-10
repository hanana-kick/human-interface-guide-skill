import { pathToFileURL } from "node:url";

const ROOT="/design/human-interface-guidelines";
const ORIGIN="https://developer.apple.com";

function topicId(input="") {
  if (typeof input!=="string") throw new Error("Expected a HIG topic or URL");
  const value=input.trim();
  if (!value) return "";
  if (/^[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(value)) return value.toLowerCase();
  const match=value.match(/^(?:https:\/\/developer\.apple\.com)?\/design\/human-interface-guidelines(?:\/([a-z0-9]+(?:-[a-z0-9]+)*))?(?:\.md)?\/?(?:#[^\s]*)?$/i);
  if (!match) throw new Error("Only Apple HIG topic IDs and official HIG URLs are accepted: "+value);
  return (match[1]||"").toLowerCase();
}

function topicUrl(id="") { return ORIGIN+ROOT+(id?"/"+id:""); }

function parseDocument(markdown, id) {
  const metaMatch=markdown.match(/^\s*<!--\s*(\{[\s\S]*?\})\s*-->/);
  if (!metaMatch) throw new Error("Apple HIG Markdown metadata is missing");
  const metadata=JSON.parse(metaMatch[1]);
  if (metadata.framework!=="Human Interface Guidelines" || typeof metadata.identifier!=="string" || topicId(metadata.identifier)!==id || typeof metadata.title!=="string") throw new Error("Unexpected Apple HIG document identity");
  if (!/^# .+$/m.test(markdown)) throw new Error("Apple HIG document body is missing");
  return metadata;
}

function parseTopics(markdown) {
  const lines=markdown.replace(/\r\n/g,"\n").split("\n");
  const start=lines.findIndex(line=>/^## Topics\s*$/.test(line));
  if (start<0) return [];
  const entries=new Map();
  let active=null;
  for (const line of lines.slice(start+1)) {
    if (/^#{1,2}\s|^---\s*$/.test(line)) break;
    const link=line.trim().match(/^\[([^\]]+)\]\(([^)\s]+)\)$/);
    if (link) {
      active=null;
      try {
        // A bare slug is not a document link in this context.
        if (!link[2].startsWith("/") && !link[2].startsWith("https://")) continue;
        const id=topicId(link[2]);
        if (!id) continue;
        if (!entries.has(id)) entries.set(id,{id,title:link[1],description:"",url:topicUrl(id)});
        active=entries.get(id);
      } catch { /* ignore external links */ }
    } else if (active && line.trim()) {
      active.description=(active.description+" "+line.trim()).trim();
    }
  }
  return [...entries.values()];
}

function createClient(fetcher=globalThis.fetch, clock=()=>new Date().toISOString()) {
  return {
    async get(topic="") {
      const id=topicId(topic);
      const url=topicUrl(id);
      const markdownUrl=url+".md";
      const options={headers:{Accept:"text/markdown, text/plain;q=0.9","Cache-Control":"no-cache",Pragma:"no-cache"},redirect:"error",cache:"no-store"};
      if (typeof AbortSignal!=="undefined") options.signal=AbortSignal.timeout(20000);
      const response=await fetcher(markdownUrl,options);
      if (!response.ok) throw new Error(`${markdownUrl}: HTTP ${response.status}`);
      const markdown=await response.text();
      if (markdown.length>4_000_000) throw new Error("HIG document exceeds size limit: "+url);
      const metadata=parseDocument(markdown,id);
      return {id,title:metadata.title,role:metadata.role,url,markdownUrl,retrievedAt:clock(),etag:response.headers?.get("etag")||null,lastModified:response.headers?.get("last-modified")||null,markdown};
    },
    async list(topic="") {
      const {markdown,...source}=await this.get(topic);
      const topics=parseTopics(markdown);
      if (/^collection/i.test(source.role||"") && !topics.length) throw new Error("No topics found in Apple collection: "+source.url);
      return {source,topics};
    },
    async search(query) {
      const terms=query.toLowerCase().match(/[a-z0-9]+/g)||[];
      if (!terms.length) throw new Error("Search requires English topic keywords; use list to browse");
      const root=await this.list();
      const entries=new Map();
      const visited=new Set([""]);
      const sources=[root.source];
      const errors=[];
      let queue=root.topics.map(t=>({...t,expand:true}));
      while(queue.length) {
        const batch=queue.splice(0,4);
        const children=await Promise.all(batch.map(async item=>{
          if (!entries.has(item.id)) entries.set(item.id,{id:item.id,title:item.title,description:item.description,url:item.url});
          if (!item.expand || visited.has(item.id)) return [];
          if (visited.size>=64) { errors.push({id:item.id,message:"Collection discovery limit reached"});return []; }
          visited.add(item.id);
          try {
            const list=await this.list(item.id);
            sources.push(list.source);
            return list.topics.map(t=>({...t,expand:!t.description}));
          } catch(error) { errors.push({id:item.id,message:String(error.message||error)});return []; }
        }));
        queue.push(...children.flat());
      }
      const rank=entry=>{
        const title=(entry.title+" "+entry.id).toLowerCase(),description=entry.description.toLowerCase();
        return terms.reduce((n,t)=>n+(title.includes(t)?5:description.includes(t)?1:0),0);
      };
      const results=[...entries.values()].map(entry=>({...entry,score:rank(entry)})).filter(e=>e.score>0).sort((a,b)=>b.score-a.score||a.id.localeCompare(b.id)).slice(0,25).map(({score,...entry})=>entry);
      return {query,method:"live topic-title and abstract keyword search; not full-text",indexedTopics:entries.size,sources,errors,results};
    }
  };
}

async function run(argv,client=createClient()) {
  const [command,...args]=argv;
  if (command==="list"&&args.length<=1) return client.list(args[0]||"");
  if (command==="get"&&args.length>=1) return {documents:await Promise.all(args.map(id=>client.get(id)))};
  if (command==="search"&&args.length>=1) return client.search(args.join(" "));
  throw new Error("Usage: node scripts/hig.mjs list [topic] | search <English keywords> | get <topic-or-url> [...]");
}

export { topicId, topicUrl, parseDocument, parseTopics, createClient, run };

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { console.log(JSON.stringify(await run(process.argv.slice(2)), null, 2)); }
  catch (error) { console.error("HIG: " + (error.message || error)); process.exitCode = 1; }
}
