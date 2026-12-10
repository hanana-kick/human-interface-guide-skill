import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,readFile,readdir,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSnapshotClient,run,parseArgs } from '../skills/human-interface-guidelines/scripts/hig.mjs';
import { hookConfig } from '../skills/human-interface-guidelines/scripts/lib/hooks.mjs';
import { dataUrl,markdownUrl,topicUrl,assetUrl } from '../skills/human-interface-guidelines/scripts/lib/source.mjs';
const docId=id=>'doc://com.apple.HIG/design/human-interface-guidelines'+(id?'/'+id:'');
const image='/images/com.apple.HIG/example@2x.png',video='/videos/com.apple.HIG/example.mp4';
function index(id,children=[]){
  const refs=Object.fromEntries(children.map(child=>[docId(child),{type:'topic',role:'article',title:child,url:new URL(topicUrl(child)).pathname}]));
  if(id){
    refs['example.png']={type:'image',identifier:'example.png',alt:'Example',variants:[{traits:['2x','light'],url:image}]};
    refs['example.mp4']={type:'video',identifier:'example.mp4',poster:'example.png',variants:[{traits:['1x','light'],url:video}]};
  }
  return JSON.stringify({identifier:{url:docId(id)},metadata:{role:id?'article':'collection',title:id||'HIG'},references:refs,topicSections:[{title:'Topics',identifiers:children.map(docId)}],primaryContentSections:id?[{content:[{type:'heading',text:'Official heading',anchor:'Official-heading',level:2},{type:'paragraph',inlineContent:[{type:'image',identifier:'example.png'}]},{type:'video',identifier:'example.mp4'}]}]:[]});
}
function markdown(id,text='Focus guidance.'){
  return '<!-- '+JSON.stringify({framework:'Human Interface Guidelines',identifier:new URL(topicUrl(id)).pathname,role:id?'article':'collection',title:id||'HIG'})+' -->\n# '+(id||'HIG')+'\n\n## Official heading\n'+text;
}
async function fixture(t){
  const workspace=await mkdtemp(join(tmpdir(),'hig-snapshot-'));
  t.after(()=>rm(workspace,{recursive:true,force:true}));
  let now=Date.parse('2026-12-10T00:00:00Z'),network=true;
  const records=new Map([[dataUrl(),index('', ['layout'])],[dataUrl('layout'),index('layout')],[markdownUrl(),markdown('')],[markdownUrl('layout'),markdown('layout')]]);
  const calls=[];
  const fetcher=async(url,options)=>{
    calls.push(url);
    if(!network)throw new Error('Network disabled');
    if(url.endsWith('.png'))return new Response(new Uint8Array([1,2,3]),{headers:{'content-type':'image/png'}});
    if(url.endsWith('.mp4'))return new Response(new Uint8Array([4,5,6]),{headers:{'content-type':'video/mp4'}});
    if(!records.has(url))return new Response(null,{status:404});
    const value=records.get(url);
    if(value===null)return new Response(null,{status:503});
    return new Response(value,{headers:{etag:'"'+value.length+'"'}});
  };
  const config={workspace,fetcher,clock:()=>new Date(now).toISOString()};
  return {workspace,records,calls,config,client:createSnapshotClient(config),advance:()=>{now+=86400001;},network:value=>{network=value;}};
}
test('sync includes root, all pages, anchors and metadata; local reads make zero requests',async t=>{
  const f=await fixture(t),c=f.client;
  assert.equal((await c.status()).initialized,false);
  const sync=await c.sync();assert.equal(sync.complete,true);assert.equal(sync.documents,2);
  assert.equal(sync.mediaDownloads,0);assert.ok(f.calls.every(x=>/\.(md|json)$/.test(x)));
  const count=f.calls.length;f.network(false);
  assert.equal((await c.catalog()).total,1);
  assert.equal((await c.list()).topics[0].id,'layout');
  const doc=(await c.getMany(['layout#Official-heading'])).documents[0];
  assert.equal(doc.sourceUrl,topicUrl('layout')+'#Official-heading');
  const result=await c.search('focus');assert.equal(result.coverage.searchedDocuments,2);
  assert.ok(result.results.some(x=>x.id==='layout'&&x.sourceUrl.endsWith('#Official-heading')));
  assert.ok((await c.grep('Focus')).results.some(x=>x.sourceUrl.endsWith('#Official-heading')));
  await c.links('layout');
  const media=await c.media('layout#Official-heading');assert.equal(media.media.length,2);
  assert.equal(media.media[0].variants[0].url,'https://developer.apple.com/tutorials'+image);
  assert.equal(f.calls.length,count);
});
test('media is fetched only on request, cached within snapshot, and video works separately',async t=>{
  const f=await fixture(t),c=f.client;
  await c.sync();const n=f.calls.length;
  const i=await c.mediaGet('layout','example.png');
  assert.equal(i.cacheStatus,'downloaded');assert.equal((await readFile(i.path)).length,3);
  assert.equal((await c.mediaGet('layout','example.png')).cacheStatus,'cached');assert.equal(f.calls.length,n+1);
  const v=await c.mediaGet('layout','example.mp4');assert.equal(v.type,'video');assert.equal(f.calls.length,n+2);
  await assert.rejects(c.mediaGet('layout','https://evil.example/x.png'),/not in local/);
  assert.equal(assetUrl('https://evil.example/images/com.apple.HIG/x.png'),null);
});
test('failed sync preserves the published snapshot; changed complete sync publishes new snapshot',async t=>{
  const f=await fixture(t),c=f.client,a=await c.sync();f.advance();
  f.records.set(markdownUrl('layout'),null);
  const failed=await c.sync();assert.equal(failed.complete,false);assert.equal(failed.published,false);
  assert.equal((await c.status()).snapshotId,a.snapshotId);assert.equal((await c.status()).syncedAt,a.syncedAt);
  assert.match((await c.getMany(['layout'])).documents[0].markdown,/Focus guidance/);
  f.records.set(markdownUrl('layout'),markdown('layout','Changed guidance.'));
  const b=await c.sync();assert.notEqual(b.snapshotId,a.snapshotId);
  assert.match((await c.getMany(['layout'])).documents[0].markdown,/Changed guidance/);
  assert.equal((await readdir(join(f.workspace,'snapshots'))).filter(x=>x.startsWith('.stage')).length,0);
});
test('public CLI sync, search, pagination, status and media obey local read contract',async t=>{
  const f=await fixture(t);
  await run(['sync','--all'],f.config);const before=f.calls.length;f.network(false);
  assert.equal((await run(['status'],f.config)).initialized,true);
  assert.equal((await run(['catalog','--limit','1'],f.config)).total,1);
  assert.equal((await run(['search','focus'],f.config)).total,2);
  assert.equal((await run(['media','layout'],f.config)).media.length,2);
  assert.equal(f.calls.length,before);
  await assert.rejects(run(['search','focus','--refresh'],f.config),/not supported/);
});

test('refreshes are event driven regardless of age, reuse unchanged snapshot and never download assets',async t=>{
  const f=await fixture(t),c=f.client;
  const a=await c.sync(),n=f.calls.length;
  assert.deepEqual(await run(['hook'],f.config),{continue:true});
  assert.ok(f.calls.length>n);
  const b=await c.status();assert.equal(b.snapshotId,a.snapshotId);
  assert.equal(b.syncPolicy,'hook-or-manual');
  assert.equal(Object.hasOwn(b,'stale'),false);
  assert.equal(Object.hasOwn(b,'nextSyncAt'),false);
  assert.equal((await readdir(join(f.workspace,'snapshots'))).length,1);
  assert.ok(f.calls.every(url=>/\.(md|json)$/.test(url)));
  f.advance();const before=f.calls.length;f.network(false);
  await c.status();await c.catalog();await c.search('focus');await c.getMany(['layout']);await c.media('layout');
  assert.equal(f.calls.length,before);
  assert.throws(()=>parseArgs(['sync','--if-stale']),/Unknown option/);
});
test('hook reports an explicit nonblocking warning on failure and retains prior snapshot',async t=>{
  const f=await fixture(t),c=f.client,a=await c.sync();f.advance();f.network(false);
  const r=await run(['hook'],f.config);
  assert.equal(r.continue,true);assert.match(r.systemMessage,/refresh failed/);
  assert.ok(r.systemMessage.includes(a.syncedAt));
  assert.equal((await c.status()).snapshotId,a.snapshotId);
  assert.equal((await c.status()).syncedAt,a.syncedAt);
  const g=await fixture(t);g.network(false);
  const uninitialized=await run(['hook'],g.config);
  assert.equal(uninitialized.continue,true);assert.match(uninitialized.systemMessage,/No usable HIG snapshot/);
});
test('unchanged refresh preserves media cache, advances check date and repairs damaged files',async t=>{
  const f=await fixture(t),c=f.client,a=await c.sync(),media=await c.mediaGet('layout','example.png');f.advance();
  const b=await c.sync();
  assert.equal(b.unchanged,true);assert.equal(b.published,false);
  assert.equal(a.snapshotId,b.snapshotId);assert.notEqual(a.syncedAt,b.syncedAt);assert.equal(a.publishedAt,b.publishedAt);
  const n=f.calls.length;assert.equal((await c.mediaGet('layout','example.png')).cacheStatus,'cached');assert.equal(n,f.calls.length);
  const doc=(await c.getMany(['layout'])).documents[0];await rm(doc.path);
  const repair=await c.sync();assert.equal(repair.published,true);assert.notEqual(repair.snapshotId,a.snapshotId);
  assert.equal((await c.getMany(['layout'])).complete,true);
});
test('generated hook configurations refresh only on startup/resume and register the completion gate',async t=>{
  const f=await fixture(t),n=f.calls.length;
  const c=await run(['hook-config','codex','--workspace',f.workspace],f.config);
  assert.deepEqual(Object.keys(c.hooks),['SessionStart','Stop']);
  assert.equal(c.hooks.SessionStart[0].matcher,'startup|resume');
  assert.equal(c.hooks.SessionStart[1].matcher,'clear|compact');
  assert.match(c.hooks.SessionStart[1].hooks[0].command,/--context-only/);
  assert.match(c.hooks.Stop[0].hooks[0].command,/stop-hook/);
  assert.match(c.hooks.SessionStart[0].hooks[0].command,/hook.*--workspace/);
  const script=join(f.workspace,"skill with apostrophe's", 'hig.mjs');
  const claude=hookConfig('claude-code',{scriptPath:script,nodePath:process.execPath,workspace:f.workspace});
  assert.deepEqual(claude.hooks.SessionStart[0].hooks[0].args,[script,'hook','--session-context','--workspace',f.workspace]);
  assert.deepEqual(claude.hooks.Stop[0].hooks[0].args,[script,'stop-hook','--workspace',f.workspace]);
  assert.equal(claude.hooks.Stop[0].hooks[0].timeout,120);
  assert.equal(n,f.calls.length);
});

test('official renamed topic is resolved from its current change log, not skipped',async t=>{
 const f=await fixture(t);
 f.records.set(dataUrl(),index('', ['layout','nearby-interactions']));
 f.records.set(dataUrl('nearby-interactions'),index('nearby-interactions'));
 f.records.set(markdownUrl('nearby-interactions'),markdown('nearby-interactions','Changed page title from Spatial interactions.'));
 f.records.set(markdownUrl('layout'),markdown('layout','[Spatial interactions](/design/human-interface-guidelines/spatial-interactions)'));
 const sync=await f.client.sync();
 assert.equal(sync.complete,true);assert.equal(sync.aliases['spatial-interactions'],'nearby-interactions');
 assert.equal(sync.unresolvedLinks.length,0);assert.equal(sync.documents,3);
 assert.equal((await f.client.getMany(['spatial-interactions'])).documents[0].id,'nearby-interactions');
});

test('active review can read its immutable snapshot after lifecycle refresh changes current HIG',async t=>{
 const f=await fixture(t),old=await f.client.sync();
 f.records.set(markdownUrl('layout'),markdown('layout','New guidance after review started.'));
 const fresh=await f.client.sync();
 assert.notEqual(old.snapshotId,fresh.snapshotId);
 f.network(false);const n=f.calls.length;
 const pinned=createSnapshotClient({...f.config,snapshotId:old.snapshotId});
 assert.equal((await pinned.status()).snapshotId,old.snapshotId);
 assert.match((await pinned.getMany(['layout'])).documents[0].markdown,/Focus guidance/);
 assert.match((await f.client.getMany(['layout'])).documents[0].markdown,/New guidance/);
 const result=await run(['get','layout','--snapshot',old.snapshotId],f.config);
 assert.match(result.documents[0].markdown,/Focus guidance/);
 await assert.rejects(pinned.sync(),/read-only/);
 assert.throws(()=>parseArgs(['sync','--snapshot',old.snapshotId]),/not supported/);
 assert.equal(f.calls.length,n);
});
