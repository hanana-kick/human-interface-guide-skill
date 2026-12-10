import { readFile } from 'node:fs/promises';
import { join,dirname } from 'node:path';
import { createSnapshotClient } from '../lib/snapshot.mjs';
import { hash } from './contract.mjs';

const linesOf=markdown=>markdown.replace(/\r\n?/g,'\n').split('\n');
const compare=(a,b)=>a<b?-1:a>b?1:0;
function kindOf(line){
 if(/^#{1,6}\s/.test(line))return 'heading';
 if(/^\s*(?:[-+*]|\d+[.)])\s+/.test(line))return 'list-item';
 if(/^\s*\|/.test(line))return 'table-row';
 if(/^\s*!\[/.test(line)||/^\s*<video\b/i.test(line))return 'media-reference';
 if(/^\s*(?:---+|\*\*\*+)\s*$/.test(line))return 'separator';
 return 'paragraph';
}
// This deliberately does not filter for keywords such as must/should or bold
// text. Every nonblank authored source line is accounted for exactly once.
export function splitDocument(doc){
 const lines=linesOf(doc.markdown);
 const metadata=doc.markdown.replace(/\r\n?/g,'\n').match(/^\s*<!--\s*\{[\s\S]*?\}\s*-->/);
 const hidden=metadata?metadata[0].split('\n').length-1:0;
 const body=lines.map((line,i)=>i<hidden?'':i===hidden&&metadata?line.slice(metadata[0].split('\n').at(-1).length):line);
 const units=[],assigned=new Set();
 let pending=null,fence=null;
 function flush(){
   if(!pending)return;
   const {start,end,kind}=pending;
   const section=doc.sections?.filter(s=>s.lineStart<=start+1).at(-1);
   const text=lines.slice(start,end+1).join('\n');
   const unit={topic:doc.id,url:section?.url||doc.url,heading:section?.title||doc.title,kind,lineStart:start+1,lineEnd:end+1,sha256:hash(text),sourceSha256:doc.source?.sha256??hash(doc.markdown)};
   unit.id='h-'+hash([doc.id,unit.lineStart,unit.lineEnd,unit.sha256]).slice(0,32);
   for(let i=start;i<=end;i++)if(body[i].trim()){if(assigned.has(i))throw Error('Overlapping source coverage');assigned.add(i);}
   units.push(unit);pending=null;
 }
 for(let i=0;i<body.length;i++){
   const line=body[i];
   const marker=line.match(/^\s*(\x60{3,}|~{3,})/);
   if(fence){
     pending.end=i;
     if(marker&&marker[1][0]===fence[0]&&marker[1].length>=fence.length){fence=null;flush();}
     continue;
   }
   if(marker){flush();fence=marker[1];pending={start:i,end:i,kind:'code-block'};continue;}
   if(!line.trim()){flush();continue;}
   const kind=kindOf(line);
   if(kind!=='paragraph'){
     flush();pending={start:i,end:i,kind};
     if(kind!=='list-item')flush();
   }else if(pending){pending.end=i;}
   else pending={start:i,end:i,kind};
 }
 flush();
 const authoredLines=body.filter(l=>l.trim()).length;
 if(assigned.size!==authoredLines)throw Error('Incomplete source coverage: '+doc.id);
 return {units,authoredLines,coveredLines:assigned.size,metadataLines:metadata?metadata[0].split('\n').length:0};
}

export async function buildCorpus({workspace,client,snapshotId}={}){
 const source=client||createSnapshotClient({...(workspace?{workspace}:{}),...(snapshotId?{snapshotId}:{})});
 const status=await source.status();
 if(!status.initialized)throw Error('Initialize HIG with hig.mjs sync before review');
 const catalog=await source.catalog({limit:1});
 if(status.snapshotId!==catalog.snapshotId)throw Error('HIG snapshot changed; restart corpus review');
 const stored=JSON.parse(await readFile(catalog.catalogPath,'utf8'));
 const ids=[...new Set(['',...stored.topics.map(t=>t.id),...(catalog.linkedDocs||[]).map(t=>t.id)])].sort(compare);
 if(ids.length!==status.documents)throw Error('Snapshot document inventory mismatch');
 const batch=await source.getMany(ids);
 if(!batch.complete||batch.snapshotId!==status.snapshotId||batch.documents.length!==ids.length)throw Error('Cannot build complete corpus inventory: missing documents or changed snapshot');
 const media=JSON.parse(await readFile(join(dirname(catalog.catalogPath),'media-index.json'),'utf8'));
 const docs=[],units=[];
 for(const doc of batch.documents.sort((a,b)=>compare(a.id,b.id))){
   if(!Object.hasOwn(media,doc.id)||!Array.isArray(media[doc.id]))throw Error('Missing media index: '+doc.id);
   const split=splitDocument(doc);
   const d={topic:doc.id,title:doc.title,url:doc.url,path:doc.path,sha256:doc.source?.sha256??hash(doc.markdown),authoredLines:split.authoredLines,coveredLines:split.coveredLines,textUnits:split.units.length,mediaUnits:media[doc.id].length};
   docs.push(d);units.push(...split.units);
   // Include every asset reference, including metadata-only references. The
   // reviewer distinguishes decorative assets from instructive illustrations.
   for(const asset of media[doc.id]){
     const location=asset.locations?.find(l=>l.relation==='body')||asset.locations?.[0];
     const u={topic:doc.id,url:location?.sourceUrl||doc.url,heading:location?.section||doc.title,kind:'source-media',asset,sha256:hash(asset),sourceSha256:d.sha256};
     u.id='m-'+hash([doc.id,asset.id,u.sha256]).slice(0,32);units.push(u);
   }
 }
 const unresolved=status.unresolvedLinks||[];
 for(const link of unresolved){
   const u={topic:link.id,url:link.url,heading:link.section||link.title,kind:'unavailable-source',link,sha256:hash(link),sourceSha256:null};
   u.id='u-'+hash([link.id,link.url,u.sha256]).slice(0,32);units.push(u);
 }
 if(new Set(units.map(u=>u.id)).size!==units.length)throw Error('Duplicate source units');
 const corpusHash=hash({snapshotId:status.snapshotId,docs:docs.map(({path,...d})=>d),units});
 return {version:1,snapshotId:status.snapshotId,syncedAt:status.syncedAt,corpusHash,documents:docs,units,unresolvedLinks:unresolved,counts:{
   documents:docs.length,textUnits:units.filter(u=>u.kind!=='source-media'&&u.kind!=='unavailable-source').length,
   mediaUnits:units.filter(u=>u.kind==='source-media').length,unavailableSources:unresolved.length,totalUnits:units.length,
   authoredLines:docs.reduce((n,d)=>n+d.authoredLines,0),coveredLines:docs.reduce((n,d)=>n+d.coveredLines,0)
 }};
}

export async function materializeUnits(corpus,units,{context=2}={}){
 const docs=new Map(corpus.documents.map(d=>[d.topic,d])),cached=new Map(),out=[];
 for(const u of units){
   if(u.kind==='source-media'||u.kind==='unavailable-source'){out.push(u);continue;}
   const doc=docs.get(u.topic);
   if(!doc)throw Error('Unknown source document');
   if(!cached.has(u.topic)){
     const body=await readFile(doc.path,'utf8');if(hash(body)!==doc.sha256)throw Error('Source changed after review index was built: '+u.topic);
     cached.set(u.topic,linesOf(body));
   }
   const lines=cached.get(u.topic),text=lines.slice(u.lineStart-1,u.lineEnd).join('\n');
   if(hash(text)!==u.sha256)throw Error('Source range changed: '+u.id);
   const start=Math.max(1,u.lineStart-context),end=Math.min(lines.length,u.lineEnd+context);
   out.push({...u,text,context:{lineStart:start,lineEnd:end,text:lines.slice(start-1,end).join('\n')},documentPath:doc.path});
 }
 return out;
}
