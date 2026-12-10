import { readFile,mkdir,rm,mkdtemp,rename } from 'node:fs/promises';
import { join,resolve } from 'node:path';
import { createHash,randomUUID } from 'node:crypto';
import { createClient as createSyncClient,defaultWorkspace,sourceSummary } from './client.mjs';
import { atomicWrite } from './http.mjs';
import { topicId,topicUrl,parseMarkdown,parseLinks,sectionLines } from './source.mjs';
import { searchDocuments,grepDocuments } from './search.mjs';
import { downloadMedia } from './media.mjs';

const readJson=async path=>JSON.parse(await readFile(path,'utf8'));
const digest=value=>createHash('sha256').update(value).digest('hex');
const fileId=id=>id||'_index';
const unique=items=>[...new Set(items)];
const summary=({markdown,...rest})=>rest;

export function createSnapshotClient({workspace=defaultWorkspace(),fetcher=globalThis.fetch,clock=()=>new Date().toISOString(),snapshotId:pinnedId,...syncOptions}={}){
  const directory=resolve(workspace),pointer=join(directory,'manifest.json'),snapshots=join(directory,'snapshots');
  if(pinnedId!==undefined&&!/^[a-f0-9-]{36}$/.test(pinnedId))throw Error('Invalid pinned HIG snapshot ID');
  const manifestPath=pinnedId?join(snapshots,pinnedId,'snapshot.json'):pointer;
  const age=m=>Math.max(0,Date.parse(clock())-Date.parse(m.syncedAt));
  async function current(optional=false){
    let m;
    try{m=await readJson(manifestPath);}catch(e){if(e.code==='ENOENT'){if(optional)return null;throw new Error(pinnedId?'Pinned HIG snapshot is missing: '+pinnedId:'No HIG snapshot. Run sync first.');}throw e;}
    if(m.version!==1||(pinnedId&&m.snapshotId!==pinnedId)||!/^[a-f0-9-]{36}$/.test(m.snapshotId)||!Number.isFinite(Date.parse(m.syncedAt))||!Array.isArray(m.ids))throw new Error('Invalid manifest; run sync to repair');
    return {manifest:m,path:join(snapshots,m.snapshotId)};
  }
  function info(s){const m=s.manifest;return {snapshotId:m.snapshotId,syncedAt:m.syncedAt,publishedAt:m.publishedAt||m.syncedAt,ageMs:age(m),freshness:'local-snapshot',syncPolicy:'hook-or-manual'};}
  const details=(s,id)=>readJson(join(s.path,'metadata',fileId(id)+'.json'));
  function canonical(s,raw){
    const id=topicId(raw);
    if(s.manifest.ids.includes(id))return id;
    const alias=Object.hasOwn(s.manifest.aliases,id)?s.manifest.aliases[id]:null;
    if(alias&&s.manifest.ids.includes(alias))return alias;
    throw new Error('Topic not in synchronized snapshot: '+id);
  }
  async function getDoc(s,raw){
    const id=canonical(s,raw),path=join(s.path,'documents',fileId(id)+'.md');
    const [markdown,proof,d]=await Promise.all([readFile(path,'utf8'),readJson(path+'.json'),details(s,id)]);
    if(proof.source?.sha256!==digest(markdown))throw new Error('Snapshot document checksum mismatch: '+id);
    const parsed=parseMarkdown(markdown,id),sections=sectionLines(markdown,d);
    const fragment=String(raw).split('#').slice(1).join('#'),target=fragment?d.sections.find(x=>x.anchor===fragment):null;
    return {...parsed,source:proof.source,path,sections,requestedSection:target||null,sourceUrl:target?.url||parsed.url,snapshot:info(s)};
  }
  async function load(s,ids){
    const docs=[],errors=[];
    for(const raw of unique(ids)){try{docs.push(await getDoc(s,raw));}catch(e){errors.push({id:raw,message:e.message});}}
    return {documents:docs,errors,complete:errors.length===0};
  }
  const evidence=(s,hit,doc)=>{
    const line=hit.line??hit.snippet?.matchLine??hit.snippet?.lineStart??1;
    const section=doc?.sections?.filter(x=>x.lineStart<=line).at(-1);
    return {...hit,sourceUrl:section?.url||hit.url,source:doc?.source,path:doc?.path,snapshot:info(s)};
  };
  return {
    workspace:directory,
    async status(){
      const s=await current(true);
      if(!s)return {initialized:false,syncPolicy:'hook-or-manual',workspace:directory,action:'Run sync first or enable the session hook'};
      return {initialized:true,workspace:directory,...info(s),topics:s.manifest.topics,documents:s.manifest.ids.length,media:s.manifest.media,unresolvedLinks:s.manifest.unresolvedLinks};
    },
    async sync({refresh=false}={}){
      if(pinnedId)throw Error('Pinned HIG snapshots are read-only; synchronize the current corpus separately');
      await mkdir(snapshots,{recursive:true,mode:0o700});
      const lock=join(directory,'sync.lock');
      try{await mkdir(lock,{mode:0o700});}catch(e){if(e.code==='EEXIST')throw new Error('Another sync is active. Local reads are unaffected. Remove sync.lock only after checking the prior process has exited.');throw e;}
      let stage;
      try{
        let old;try{old=await current(true);}catch{old=null;}
        stage=await mkdtemp(join(snapshots,'.stage-'));
        const remote=createSyncClient({...syncOptions,workspace:stage,httpWorkspace:directory,fetcher,clock,offline:false,refresh});
        const catalog=await remote.catalog();
        if(!catalog.complete)return {complete:false,published:false,errors:catalog.errors,previousSnapshot:old?info(old):null};
        const ids=unique(['',...catalog.topics.map(t=>t.id)]),batch=await remote.getMany(ids);
        if(!batch.complete)return {complete:false,published:false,errors:batch.errors,previousSnapshot:old?info(old):null};
        const known=new Set(ids),aliases=Object.create(null),unresolvedLinks=[],linkedDocs=[],docs=[...batch.documents],tried=new Set();
        for(let i=0;i<docs.length;i++){
          const doc=docs[i];
          for(const link of parseLinks(doc.markdown,doc.id)){
            if(known.has(link.id)||Object.hasOwn(aliases,link.id)||tried.has(link.id))continue;
            tried.add(link.id);
            const tail=link.id.split('/').at(-1);
            if(link.id.startsWith('components/')&&known.has(tail)){aliases[link.id]=tail;continue;}
            // Apple's current Nearby interactions change log identifies its
            // former title as Spatial interactions. Bind only when the current
            // synchronized canonical article actually contains that evidence.
            if(link.id==='spatial-interactions'&&known.has('nearby-interactions')){
              const canonical=docs.find(d=>d.id==='nearby-interactions');
              if(canonical&&/Changed (?:page )?title from Spatial interactions/i.test(canonical.markdown)){
                aliases[link.id]='nearby-interactions';continue;
              }
            }
            if(tried.size>64){unresolvedLinks.push({...link,from:doc.id,reason:'Linked-topic discovery limit'});continue;}
            try{
              const extra=await remote.list(link.id),result=await remote.getMany([link.id]);
              if(!result.complete)throw new Error(result.errors[0]?.message||'Unreachable linked document');
              known.add(link.id);ids.push(link.id);docs.push(result.documents[0]);linkedDocs.push({id:link.id,title:extra.source.title,role:extra.source.role,url:topicUrl(link.id)});
            }catch(e){unresolvedLinks.push({...link,from:doc.id,reason:e.message});}
          }
        }
        const mediaIndex=Object.create(null),metadataHashes=[];let mediaCount=0;
        for(const id of ids){
          const d=await readJson(join(stage,'metadata',fileId(id)+'.json'));
          mediaIndex[id]=d.media||[];mediaCount+=mediaIndex[id].length;
          metadataHashes.push([id,d.source.sha256]);
        }
        await atomicWrite(join(stage,'media-index.json'),JSON.stringify(mediaIndex,null,2)+'\n');
        const fingerprint=digest(JSON.stringify({
          metadata:metadataHashes.sort((a,b)=>a[0].localeCompare(b[0])),
          markdown:docs.map(d=>[d.id,d.source.sha256]).sort((a,b)=>a[0].localeCompare(b[0])),
          aliases,linkedDocs,unresolvedLinks,
        }));
        // Do not accumulate another identical corpus on every SessionStart.
        // Verify the existing local files before reusing its immutable snapshot.
        let unchanged=old?.manifest.fingerprint===fingerprint;
        if(unchanged){
          try{
            const priorCatalog=await readJson(join(old.path,'catalog.json'));
            if(JSON.stringify(priorCatalog.topics)!==JSON.stringify(catalog.topics)||JSON.stringify(priorCatalog.edges)!==JSON.stringify(catalog.edges))unchanged=false;
            if(JSON.stringify(await readJson(join(old.path,'media-index.json')))!==JSON.stringify(mediaIndex))unchanged=false;
            for(const doc of docs){
              if(!unchanged)break;
              const path=join(old.path,'documents',fileId(doc.id)+'.md');
              const [body,proof,priorMeta,newMeta]=await Promise.all([
                readFile(path,'utf8'),readJson(path+'.json'),details(old,doc.id),readJson(join(stage,'metadata',fileId(doc.id)+'.json'))
              ]);
              const {source:priorSource,...priorContent}=priorMeta;
              const {source:newSource,...newContent}=newMeta;
              if(digest(body)!==doc.source.sha256||proof.source?.sha256!==doc.source.sha256||
                priorSource?.sha256!==newSource.sha256||JSON.stringify(priorContent)!==JSON.stringify(newContent))unchanged=false;
            }
          }catch{unchanged=false;}
        }
        const syncedAt=clock(),snapshotId=unchanged?old.manifest.snapshotId:randomUUID();
        const manifest={version:1,snapshotId,syncedAt,publishedAt:unchanged?(old.manifest.publishedAt||old.manifest.syncedAt):syncedAt,fingerprint,topics:catalog.topics.length,articles:catalog.topics.filter(t=>t.role==='article').length,ids,aliases,linkedDocs,unresolvedLinks,media:mediaCount};
        if(!unchanged){
          await atomicWrite(join(stage,'snapshot.json'),JSON.stringify(manifest,null,2)+'\n');
          await rename(stage,join(snapshots,snapshotId));stage=null;
        }
        await atomicWrite(pointer,JSON.stringify(manifest,null,2)+'\n');
        return {complete:true,published:!unchanged,unchanged,...info({manifest}),topics:manifest.topics,articles:manifest.articles,documents:ids.length,media:mediaCount,unresolvedLinks,aliases,downloaded:docs.filter(d=>d.source.cacheStatus==='downloaded').length,revalidated:docs.filter(d=>d.source.cacheStatus==='revalidated').length,mediaDownloads:0};
      }finally{if(stage)await rm(stage,{recursive:true,force:true});await rm(lock,{recursive:true,force:true});}
    },
    async catalog({limit=50,offset=0}={}){
      const s=await current(),c=await readJson(join(s.path,'catalog.json')),topics=c.topics.slice(offset,offset+limit),selected=new Set(topics.map(t=>t.id));
      return {...info(s),complete:true,total:c.topics.length,limit,offset,nextOffset:offset+topics.length<c.topics.length?offset+topics.length:null,topics,edges:c.edges.filter(e=>selected.has(e.child)),catalogPath:join(s.path,'catalog.json'),sourceSummary:sourceSummary(c.sources),linkedDocs:s.manifest.linkedDocs,unresolvedLinks:s.manifest.unresolvedLinks};
    },
    async list(topic=''){
      const s=await current(),d=await details(s,canonical(s,topic));return {...info(s),source:d.source,sourceUrl:d.url,topics:d.topics};
    },
    async getMany(topics){const s=await current();return {...info(s),...await load(s,topics)};},
    async links(topic){
      const s=await current(),doc=await getDoc(s,topic);
      const links=parseLinks(doc.markdown,doc.id).map(l=>{const id=Object.hasOwn(s.manifest.aliases,l.id)?s.manifest.aliases[l.id]:l.id;return {...l,canonicalId:id,available:s.manifest.ids.includes(id)};});
      return {...info(s),document:summary(doc),links};
    },
    async search(query,{scope='body',limit=20,offset=0}={}){
      const s=await current();
      if(scope==='catalog'){
        const c=await readJson(join(s.path,'catalog.json')),docs=[...c.topics,...s.manifest.linkedDocs],result=searchDocuments(docs,query,{limit,offset});
        return {...info(s),complete:true,query,scope,method:'lexical-bm25',...result,coverage:{topics:docs.length},results:result.results.map(x=>({...x,sourceUrl:x.url}))};
      }
      const loaded=await load(s,s.manifest.ids),byId=new Map(loaded.documents.map(d=>[d.id,d])),result=searchDocuments(loaded.documents,query,{limit,offset});
      return {...info(s),complete:loaded.complete,query,scope,method:'lexical-bm25',...result,coverage:{searchedDocuments:loaded.documents.length,totalDocuments:s.manifest.ids.length},results:result.results.map(x=>evidence(s,x,byId.get(x.id))),errors:loaded.errors};
    },
    async grep(pattern,options={}){
      const s=await current(),loaded=await load(s,s.manifest.ids),byId=new Map(loaded.documents.map(d=>[d.id,d])),result=grepDocuments(loaded.documents,pattern,options);
      return {...info(s),complete:loaded.complete,pattern,...result,coverage:{searchedDocuments:loaded.documents.length,totalDocuments:s.manifest.ids.length},results:result.results.map(x=>evidence(s,x,byId.get(x.id))),errors:loaded.errors};
    },
    async media(topic,{all=false}={}){
      const s=await current(),id=canonical(s,topic),d=await details(s,id),fragment=String(topic).split('#').slice(1).join('#');
      const media=(d.media||[]).filter(m=>(all||m.locations.some(l=>l.relation!=='reference'))&&(!fragment||m.locations.some(l=>l.anchor===fragment)));
      return {...info(s),document:id,sourceUrl:d.sections.find(x=>x.anchor===fragment)?.url||d.url,media};
    },
    async mediaGet(topic,identifier,{variant,refresh=false}={}){
      const s=await current(),id=canonical(s,topic),d=await details(s,id),asset=(d.media||[]).find(m=>m.id===identifier||m.variants.some(v=>v.url===identifier));
      if(!asset)throw new Error('Asset not in local metadata; run media '+topic+' first');
      const selected=variant?asset.variants.find(v=>v.url===variant||v.traits.includes(variant)):asset.variants.find(v=>v.url===identifier)||asset.variants.find(v=>v.traits.includes('light'))||asset.variants[0];
      if(!selected?.url)throw new Error('Unsupported or missing asset URL; use the official page');
      const fragment=String(topic).split('#').slice(1).join('#'),location=asset.locations.find(l=>l.anchor===fragment)||asset.locations[0];
      return {...info(s),document:id,asset,sourceUrl:location?.sourceUrl||d.url,...await downloadMedia({workspace:directory,snapshotId:s.manifest.snapshotId,asset,variant:selected,fetcher,clock,refresh})};
    }
  };
}
