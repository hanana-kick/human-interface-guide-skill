import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,mkdir,writeFile,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {splitDocument,buildCorpus} from '../skills/human-interface-guidelines/scripts/verification/corpus.mjs';
import {reviewInit,reviewBatch,fullAudit,validateFullPlan} from '../skills/human-interface-guidelines/scripts/verification/full-review.mjs';
import {loadVerifiedEvidence,frameIndex,verifiedTrace} from '../skills/human-interface-guidelines/scripts/verification/evidence.mjs';
import {hash} from '../skills/human-interface-guidelines/scripts/verification/contract.mjs';
const rect={x:0,y:0,width:1,height:1};
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/w0kAAAAASUVORK5CYII=','base64');
const url='https://developer.apple.com/design/human-interface-guidelines/layout';
const asset={id:'example.png',type:'image',variants:[{url:'https://developer.apple.com/tutorials/images/com.apple.HIG/example.png',traits:['light']}],locations:[{section:'Guidance',anchor:'Guidance',sourceUrl:url+'#Guidance',relation:'body'}]};
const body='<!-- {"framework":"Human Interface Guidelines"} -->\n# Layout\n\n## Guidance\n\nKeep related items aligned. Leave sufficient separation.\n\n- Preserve the reading order.\n  More information.\n- Adapt to available space.\n\n| Size | Value |\n| --- | --- |\n| Minimum | 28 |\n\n![Example](images/example.png)\n\n'+String.fromCharCode(96).repeat(3)+'swift\n# this is code\nlet x = 1\n'+String.fromCharCode(96).repeat(3)+'\n';
const js=(p,v)=>writeFile(p,JSON.stringify(v,null,2));
async function fixture(t){
 const dir=await mkdtemp(join(tmpdir(),'hig-full-review-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const docPath=join(dir,'layout.md'),rootPath=join(dir,'index.md'),catalogPath=join(dir,'catalog.json');
 const rootText='# Human Interface Guidelines\n\n[Layout](/design/human-interface-guidelines/layout)\n';
 await writeFile(docPath,body);await writeFile(rootPath,rootText);
 await js(catalogPath,{topics:[{id:'layout'}]});await js(join(dir,'media-index.json'),{'':[],layout:[asset]});
 const docs=[{id:'',title:'HIG',url:url.replace('/layout',''),markdown:rootText,path:rootPath,source:{sha256:hash(rootText)},sections:[{title:'HIG',url:url.replace('/layout',''),lineStart:1}]},{id:'layout',title:'Layout',url,markdown:body,path:docPath,source:{sha256:hash(body)},sections:[{title:'Layout',url,lineStart:2},{title:'Guidance',url:url+'#Guidance',lineStart:4}]}];
 const client={status:async()=>({initialized:true,snapshotId:'s1',syncedAt:'2026-12-10T00:00:00Z',documents:2,unresolvedLinks:[]}),catalog:async()=>({snapshotId:'s1',catalogPath,linkedDocs:[]}),getMany:async ids=>({complete:true,snapshotId:'s1',documents:docs.filter(d=>ids.includes(d.id))})};
 const plan={version:1,platform:'web',scope:'Synthetic fixture',higSnapshotId:'s1',views:[{id:'main',viewport:{width:1,height:1}}],scenarios:[{id:'toggle',view:'main',rule:'UX-TOGGLE',steps:[{observe:'before',probes:{state:{selector:'#toggle',property:'checked'}}},{action:'click',selector:'#toggle'},{observe:'after',probes:{state:{selector:'#toggle',property:'checked'}}}]}],reviewScope:{features:[{id:'settings',description:'Settings controls',state:'present',views:['main'],scenarios:['toggle']},{id:'spatial',description:'Spatial computing features',state:'absent',reason:'No spatial interface is implemented in this fixture',views:[],scenarios:[]}]}};
 const frame=state=>({id:'main',unit:'css-px',viewport:rect,devicePixelRatio:1,geometryComplete:true,captureConsistent:true,nodes:[{id:'n1',parentId:null,rect}],groups:[],limitations:[],domTree:{version:1,kind:'dom',complete:true,limitations:[],nodes:[{id:'d1',tag:'button',role:'switch',selector:'#toggle',parentId:null,rect,attributes:{'aria-checked':String(state)},style:{paddingLeft:'16px'},state:{checked:state}}]},screenshot:{path:'screen.png',sha256:hash(png),bytes:png.length}});
 await writeFile(join(dir,'screen.png'),png);
 const e={version:1,planHash:hash(plan),views:[frame(false)],scenarios:[{id:'toggle',events:[{index:0,action:'observe',selector:null,ok:true},{index:1,action:'click',selector:'#toggle',ok:true},{index:2,action:'observe',selector:null,ok:true}],checkpoints:[{name:'before',index:0,values:{state:false},screenshot:frame(false).screenshot,frame:frame(false)},{name:'after',index:2,values:{state:true},screenshot:frame(true).screenshot,frame:frame(true)}]}]};
 const evidencePath=join(dir,'evidence.json');await js(evidencePath,e);
 const reviewDir=join(dir,'review');
 const init=await reviewInit(plan,evidencePath,reviewDir,{client}),index=JSON.parse(await readFile(init.indexPath,'utf8'));
 const obs=id=>{const c=index.captures.find(x=>x.id===id);return {captureId:id,visual:{inspected:true,screenshotSha256:c.screenshot.sha256,region:'full',observation:'Synthetic screenshot observation for contract test',status:'OK'},dom:{inspected:true,treeSha256:c.treeSha256,observation:'Fixture switch and actual padding',status:'OK',facts:[{nodeId:'d1',path:'style.paddingLeft',value:'16px'}]}};};
 const chosen=index.corpus.units.find(u=>u.kind==='paragraph'&&u.topic==='layout');
 const positive=()=>({unitId:chosen.id,disposition:'APPLICABLE',reason:'Two independent requirements apply to the fixture',requirements:[{requirement:'Layout separation',mode:'structure',featureIds:['settings'],observations:[obs('view:main')]},{requirement:'Toggle reflects state',mode:'behavior',featureIds:['settings'],scenarioIds:['toggle'],observations:[obs('scenario:toggle:before'),obs('scenario:toggle:after')]}]});
 // These are synthetic review decisions used solely to exercise the gate; they
 // are not actual semantic evaluations of Apple's text or the image.
 const all=()=>index.corpus.units.map(u=>u.id===chosen.id?positive():u.kind==='source-media'?{unitId:u.id,disposition:'NON_GUIDANCE',reason:'Synthetic decorative illustration',basis:{kind:'decorative'},sourceMedia:{inspected:true,url:asset.variants[0].url,observation:'Synthetic source-media attestation'}}:{unitId:u.id,disposition:'NON_GUIDANCE',reason:'Synthetic disposition for gate test',basis:{kind:'descriptive',sourceText:(u.topic==='layout'?body:rootText).split('\n').slice(u.lineStart-1,u.lineEnd).join('\n')}});
 const absence=()=>{const o=obs('view:main');o.dom.absenceChecks=[{path:'role',value:'spatial-window'}];return o;};
 const write=async decisions=>js(join(reviewDir,'reviews','batch.json'),{binding:index.binding,reviewer:'synthetic-test',decisions});
 const audit=()=>fullAudit(plan,evidencePath,reviewDir,{client,baseReport:{verdict:'OK',counts:{OK:1,FAIL:0}}});
 return {dir,client,plan,e,evidencePath,reviewDir,index,init,chosen,obs,positive,all,absence,write,audit};
}
test('source splitter accounts for every authored line, including list continuation, table, media, code and headings',()=>{
 const r=splitDocument({id:'layout',title:'Layout',url,markdown:body,sections:[]});
 assert.equal(r.authoredLines,r.coveredLines);
 assert.equal(r.coveredLines,body.split('\n').filter((l,i)=>i&&l.trim()).length);
 assert.ok(r.units.some(x=>x.kind==='list-item'&&x.lineEnd>x.lineStart));
 assert.equal(r.units.filter(x=>x.kind==='table-row').length,3);
 assert.ok(r.units.some(x=>x.kind==='media-reference'));
 assert.ok(r.units.some(x=>x.kind==='code-block'&&x.lineEnd-x.lineStart===3));
 assert.equal(new Set(r.units.map(x=>x.id)).size,r.units.length);
});
test('every source unit is included and pending units block a final pass',async t=>{
 const f=await fixture(t);
 assert.equal(f.index.corpus.counts.documents,2);
 assert.equal(f.index.corpus.counts.mediaUnits,1);
 assert.equal(f.index.corpus.counts.authoredLines,f.index.corpus.counts.coveredLines);
 const batch=await reviewBatch(f.reviewDir,{topic:'layout',limit:3});
 assert.equal(batch.units.length,3);assert.ok(batch.nextOffset!==null);
 assert.ok(batch.units[0].text);
 const pending=await f.audit();assert.equal(pending.verdict,'FAIL');assert.equal(pending.counts.FAIL,f.index.corpus.units.length);assert.equal(pending.applicability.unreviewedUnits,f.index.corpus.units.length);assert.ok(pending.report.records.every(r=>r.status==='FAIL'&&r.reason));
 await f.write([f.positive()]);const partial=await f.audit();
 assert.equal(partial.verdict,'FAIL');assert.ok(partial.counts.OK===1&&partial.counts.FAIL>0);
 assert.equal((await reviewBatch(f.reviewDir)).submittedUnits,1);
 await f.write(f.all());const complete=await f.audit();assert.equal(complete.verdict,'OK',JSON.stringify(complete.findings));assert.equal(complete.counts.FAIL,0);assert.equal(complete.applicability.unreviewedUnits,0);
});
test('both screenshot observation and exact DOM facts are mandatory; visual/DOM violations cannot be overridden',async t=>{
 const f=await fixture(t);
 let rows=f.all(),r=rows.find(x=>x.unitId===f.chosen.id);
 delete r.requirements[0].observations[0].visual;
 await f.write(rows);assert.equal((await f.audit()).verdict,'FAIL');
 rows=f.all();r=rows.find(x=>x.unitId===f.chosen.id);
 r.requirements[0].observations[0].dom.facts[0].value='99px';
 await f.write(rows);assert.equal((await f.audit()).verdict,'FAIL');
 rows=f.all();r=rows.find(x=>x.unitId===f.chosen.id);
 r.requirements[0].observations[0].visual.status='FAIL';
 await f.write(rows);assert.equal((await f.audit()).verdict,'FAIL');
 rows=f.all();r=rows.find(x=>x.unitId===f.chosen.id);
 r.requirements[0].observations[0].dom.status='FAIL';
 await f.write(rows);assert.equal((await f.audit()).verdict,'FAIL');
});
test('behavior requires complete ordered before/after visual and DOM checkpoints, and all feature views',async t=>{
 const f=await fixture(t);
 const {evidence}=await loadVerifiedEvidence(f.plan,f.evidencePath);
 const frames=frameIndex(f.plan,evidence);assert.ok(verifiedTrace(f.plan,evidence,'toggle',frames));
 const rows=f.all(),r=rows.find(x=>x.unitId===f.chosen.id);
 r.requirements[1].observations.pop();
 await f.write(rows);const report=await f.audit();
 assert.equal(report.verdict,'FAIL');
 assert.ok(report.findings.some(x=>x.problems.some(p=>p.includes('interaction checkpoint'))));
});
test('partial clause coverage, unjustified exclusions, and uninspected source illustrations block pass',async t=>{
 const f=await fixture(t);
 let rows=f.all(),r=rows.find(x=>x.unitId===f.chosen.id);
 r.parts=[{sourceText:'Keep related items aligned.',disposition:'NON_GUIDANCE',basis:{kind:'descriptive'},reason:'Synthetic'}];
 await f.write(rows);assert.equal((await f.audit()).verdict,'FAIL');
 rows=f.all();r=rows.find(x=>x.unitId===f.chosen.id);
 r.disposition='NOT_APPLICABLE';r.basis={kind:'platform',platforms:['web']};
 await f.write(rows);assert.equal((await f.audit()).verdict,'FAIL');
 rows=f.all();delete rows.find(x=>x.disposition==='NON_GUIDANCE'&&x.sourceMedia).sourceMedia;
 await f.write(rows);assert.equal((await f.audit()).verdict,'FAIL');
});
test('missing screenshots, changed evidence, duplicate review units and absent feature inventory cannot pass',async t=>{
 const f=await fixture(t);await f.write(f.all());
 await rm(join(f.dir,'screen.png'));assert.equal((await f.audit()).verdict,'FAIL');
 await writeFile(join(f.dir,'screen.png'),png);
 const dup=f.all();dup.push(dup[0]);await f.write(dup);await assert.rejects(f.audit(),/Duplicate disposition/);
 await f.write(f.all());
 f.e.capturedAt='changed';await js(f.evidencePath,f.e);await assert.rejects(f.audit(),/no longer matches/);
 assert.throws(()=>validateFullPlan({...f.plan,reviewScope:undefined}),/feature inventory/);
});
test('corpus inventory rejects omitted source pages and missing media indexes',async t=>{
 const f=await fixture(t);
 const c=await buildCorpus({client:f.client});assert.equal(c.counts.documents,2);
 await js(join(f.dir,'media-index.json'),{'':[]});
 await assert.rejects(buildCorpus({client:f.client}),/Missing media index/);
});

test('binary failure contract: no unreviewed or explicitly failed source can be hidden as a third verdict',async t=>{
 const f=await fixture(t);
 for(const verdict of ['FAIL','INCONCLUSIVE','PENDING','REVIEW']){
   const rows=f.all(),at=rows.findIndex(x=>x.unitId===f.chosen.id);
   rows[at]={unitId:f.chosen.id,status:verdict,reason:'Screenshot was not available'};
   await f.write(rows);
   const report=await f.audit(),r=report.report.records.find(x=>x.unitId===f.chosen.id);
   assert.equal(report.verdict,'FAIL');assert.equal(r.status,'FAIL');assert.ok(r.reason.includes('Screenshot was not available'));assert.ok(report.reason);
   assert.deepEqual(Object.keys(report.counts).sort(),['FAIL','OK']);
   assert.ok(report.report.records.every(x=>['OK','FAIL'].includes(x.status)&&(x.status!=='FAIL'||x.reason)));
 }
});
test('a fake absent-feature exclusion and an unsupported platform exclusion fail with concrete reasons',async t=>{
 const f=await fixture(t);
 let rows=f.all(),r=rows.find(x=>x.unitId===f.chosen.id);
 r.disposition='NOT_APPLICABLE';r.basis={kind:'feature-absent',featureIds:['spatial'],sourceText:'Keep related items aligned.'};
 await f.write(rows);let report=await f.audit();
 assert.equal(report.verdict,'FAIL');
 assert.match(report.report.records.find(x=>x.unitId===f.chosen.id).reason,/Missing paired evidence establishing feature absence/);
 r.basis.observations=[f.absence()];r.basis.observations[0].dom.absenceChecks=[{path:'role',value:'switch'}];
 await f.write(rows);report=await f.audit();
 assert.match(report.report.records.find(x=>x.unitId===f.chosen.id).reason,/Claimed absent feature is present/);
 r.basis={kind:'platform',platforms:['visionos'],sourceText:'Keep related items aligned.'};
 await f.write(rows);report=await f.audit();
 assert.match(report.report.records.find(x=>x.unitId===f.chosen.id).reason,/exact original platform qualifier/);
 r.basis={kind:'outside-scope',featureIds:['spatial']};
 await f.write(rows);report=await f.audit();
 assert.match(report.report.records.find(x=>x.unitId===f.chosen.id).reason,/omitted from the verification scope/);
});
test('relabeling every source as non-guidance cannot return OK',async t=>{
 const f=await fixture(t),rows=f.all(),at=rows.findIndex(x=>x.unitId===f.chosen.id);
 rows[at]={unitId:f.chosen.id,disposition:'NON_GUIDANCE',reason:'Synthetic exclusion',basis:{kind:'descriptive',sourceText:'Keep related items aligned.'}};
 await f.write(rows);
 const report=await f.audit();
 assert.equal(report.verdict,'FAIL');
 assert.equal(report.applicability.verifiedApplicableUnits,0);
 assert.ok(report.gateFailures.some(x=>x.failureKind==='no-applicable-checks'));
 assert.ok(report.gateFailures.some(x=>x.featureId==='settings'));
 assert.ok(report.gateFailures.some(x=>x.scenario==='toggle'));
});
test('actual visual or DOM failure explains why; a missing failure reason never yields OK',async t=>{
 const f=await fixture(t),rows=f.all(),r=rows.find(x=>x.unitId===f.chosen.id);
 r.requirements[0].observations[0].visual.status='FAIL';
 r.requirements[0].observations[0].visual.observation='Button text overlaps neighboring control';
 r.requirements[0].observations[0].dom.status='FAIL';
 r.requirements[0].observations[0].dom.observation='Required separation is zero';
 await f.write(rows);
 const report=await f.audit(),failure=report.report.records.find(x=>x.unitId===f.chosen.id);
 assert.equal(failure.status,'FAIL');
 assert.match(failure.reason,/Button text overlaps/);
 assert.match(failure.reason,/Required separation is zero/);
 assert.equal(failure.failureKind,'violation');
});
