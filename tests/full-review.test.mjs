import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,mkdir,writeFile,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {splitDocument,buildCorpus} from '../skills/human-interface-guidelines/scripts/verification/corpus.mjs';
import {reviewInit,reviewBatch,fullAudit,validateFullPlan} from '../skills/human-interface-guidelines/scripts/verification/full-review.mjs';
import {loadVerifiedEvidence,frameIndex,verifiedTrace} from '../skills/human-interface-guidelines/scripts/verification/evidence.mjs';
import {hash} from '../skills/human-interface-guidelines/scripts/verification/contract.mjs';
import {beginGate,bindGate,recordGateReceipt,runStopHook,gateStatus} from '../skills/human-interface-guidelines/scripts/verification/gate.mjs';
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
function requireWork(result,action,pattern){
 assert.equal(result.ready,false);
 assert.equal(Object.hasOwn(result,'verdict'),false,'An unexecuted operation is not a verification result');
 assert.ok(result.remainingWork>0);
 assert.ok(result.nextActions.some(w=>(!action||w.action===action)&&(!pattern||pattern.test(w.reason))),JSON.stringify(result.nextActions));
}
function assertFinal(result,verdict){
 assert.equal(result.ready,true);
 assert.equal(result.remainingWork,0);
 assert.equal(result.verdict,verdict);
 assert.ok(result.reason);
 assert.ok(result.report.records.every(r=>['OK','FAIL'].includes(r.status)&&(r.status!=='FAIL'||r.reason)));
}
test('all unreviewed units become required operations; the final verdict requires execution',async t=>{
 const f=await fixture(t);
 assert.equal(f.index.corpus.counts.documents,2);
 assert.equal(f.index.corpus.counts.mediaUnits,1);
 assert.equal(f.index.corpus.counts.authoredLines,f.index.corpus.counts.coveredLines);
 const batch=await reviewBatch(f.reviewDir,{topic:'layout',limit:3});
 assert.equal(batch.units.length,3);assert.ok(batch.nextOffset!==null);
 assert.ok(batch.units[0].text);
 const pending=await f.audit();
 requireWork(pending,'inspect-source');
 assert.equal(pending.counts.FAIL,0);
 assert.equal(pending.coverage.completedUnits,0);
 assert.equal(pending.applicability.unreviewedUnits,f.index.corpus.units.length);
 const queue=JSON.parse(await readFile(pending.workPath,'utf8'));
 assert.equal(queue.work.filter(w=>w.unitId).length,f.index.corpus.units.length);
 await f.write([f.positive()]);const partial=await f.audit();
 requireWork(partial,'inspect-source');
 assert.equal(partial.counts.OK,1);assert.equal(partial.counts.FAIL,0);
 assert.equal((await reviewBatch(f.reviewDir)).submittedUnits,1);
 await f.write(f.all());const complete=await f.audit();
 assertFinal(complete,'OK');assert.equal(complete.counts.FAIL,0);assert.equal(complete.coverage.completedUnits,f.index.corpus.units.length);
});
test('missing screenshot or incorrect DOM fact produces a mandatory repair, then succeeds after re-observation',async t=>{
 const f=await fixture(t);
 let rows=f.all(),r=rows.find(x=>x.unitId===f.chosen.id);
 delete r.requirements[0].observations[0].visual;
 await f.write(rows);let report=await f.audit();
 requireWork(report,'inspect-paired-evidence',/actual screenshot/);assert.equal(report.counts.FAIL,0);
 let batch=await reviewBatch(f.reviewDir,{topic:'layout',limit:100});
 assert.ok(batch.units.some(u=>u.id===f.chosen.id&&u.requiredWork),'Rejected submitted source must stay in review queue');
 rows=f.all();r=rows.find(x=>x.unitId===f.chosen.id);
 r.requirements[0].observations[0].dom.facts[0].value='99px';
 await f.write(rows);report=await f.audit();
 requireWork(report,'inspect-paired-evidence',/Read the actual DOM fact again/);
 await f.write(f.all());assertFinal(await f.audit(),'OK');
});
test('missing action observation requires replay; observed behavior violation is a completed check',async t=>{
 const f=await fixture(t);
 const {evidence}=await loadVerifiedEvidence(f.plan,f.evidencePath);
 const frames=frameIndex(f.plan,evidence);assert.ok(verifiedTrace(f.plan,evidence,'toggle',frames));
 let rows=f.all(),r=rows.find(x=>x.unitId===f.chosen.id);
 r.requirements[1].observations.pop();
 await f.write(rows);let report=await f.audit();
 requireWork(report,'replay-scenario',/interaction checkpoint/);
 rows=f.all();r=rows.find(x=>x.unitId===f.chosen.id);
 const obs=r.requirements[1].observations[1];
 obs.dom.facts=[{nodeId:'d1',path:'state.checked',value:true}];
 obs.dom.status='FAIL';obs.dom.observation='Synthetic fixture violates expected state after actual click';
 obs.dom.assertions=[{factIndex:0,op:'eq',expected:false,explanation:'Expected switch state after action'}];
 await f.write(rows);report=await f.audit();
 assertFinal(report,'FAIL');assert.equal(report.coverage.completedUnits,f.index.corpus.units.length);
 assert.equal(report.unreviewedScenarios,undefined);
 assert.match(report.reason,/actual true; expected eq false/);
});
test('partial clauses, unsupported exclusion and uninspected original media require actual source work',async t=>{
 const f=await fixture(t);
 let rows=f.all(),r=rows.find(x=>x.unitId===f.chosen.id);
 r.parts=[{sourceText:'Keep related items aligned.',disposition:'NON_GUIDANCE',basis:{kind:'descriptive'},reason:'Synthetic'}];
 await f.write(rows);requireWork(await f.audit(),'correct-review',/partition leaves/);
 rows=f.all();r=rows.find(x=>x.unitId===f.chosen.id);
 r.disposition='NOT_APPLICABLE';r.basis={kind:'platform',platforms:['web']};
 await f.write(rows);requireWork(await f.audit(),'correct-review',/differing platforms/);
 rows=f.all();delete rows.find(x=>x.disposition==='NON_GUIDANCE'&&x.sourceMedia).sourceMedia;
 await f.write(rows);requireWork(await f.audit(),'correct-review',/Source illustration/);
});
test('missing screenshot returns capture work; malformed binding or duplicate review cannot finish',async t=>{
 const f=await fixture(t);await f.write(f.all());
 await rm(join(f.dir,'screen.png'));const missing=await f.audit();requireWork(missing,'capture-view');
 assert.equal(missing.counts.FAIL,0);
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
test('reason-only FAIL, abstention, external mode and empty requirements never finish a source unit',async t=>{
 const f=await fixture(t);
 for(const status of ['FAIL','INCONCLUSIVE','PENDING','REVIEW','OK']){
   const rows=f.all(),at=rows.findIndex(x=>x.unitId===f.chosen.id);
   rows[at]={unitId:f.chosen.id,status,reason:'Screenshot was not available'};
   await f.write(rows);
   const report=await f.audit();
   requireWork(report,'correct-review');assert.equal(report.counts.FAIL,0);
   assert.ok((await reviewBatch(f.reviewDir,{topic:'layout',limit:100})).units.some(u=>u.id===f.chosen.id&&u.requiredWork));
   assert.deepEqual(Object.keys(report.counts).sort(),['FAIL','OK']);
 }
 let rows=f.all(),r=rows.find(x=>x.unitId===f.chosen.id);r.requirements[0].mode='external';
 await f.write(rows);requireWork(await f.audit(),'measure-rule',/executable/);
 rows=f.all();r=rows.find(x=>x.unitId===f.chosen.id);r.requirements=[];
 await f.write(rows);requireWork(await f.audit(),'inspect-source',/independent requirements/);
 assert.ok((await reviewBatch(f.reviewDir,{topic:'layout',limit:100})).units.some(u=>u.id===f.chosen.id&&u.requiredWork));
 await f.write(f.all());assertFinal(await f.audit(),'OK');
});
test('unsupported absence or platform claim remains a task, including observed presence',async t=>{
 const f=await fixture(t);
 let rows=f.all(),r=rows.find(x=>x.unitId===f.chosen.id);
 r.disposition='NOT_APPLICABLE';r.basis={kind:'feature-absent',featureIds:['spatial'],sourceText:'Keep related items aligned.'};
 await f.write(rows);let report=await f.audit();
 requireWork(report,'correct-review',/Missing paired evidence/);
 r.basis.observations=[f.absence()];r.basis.observations[0].dom.absenceChecks=[{path:'role',value:'switch'}];
 await f.write(rows);report=await f.audit();
 requireWork(report,'correct-review',/Claimed absent feature is present/);
 r.basis={kind:'platform',platforms:['visionos'],sourceText:'Keep related items aligned.'};
 await f.write(rows);report=await f.audit();
 requireWork(report,'correct-review',/exact original platform qualifier/);
 r.basis={kind:'outside-scope',featureIds:['spatial']};
 await f.write(rows);report=await f.audit();
 requireWork(report,'restore-scope',/omitted from the verification scope/);
});
test('classifying every source as irrelevant cannot produce a verification outcome',async t=>{
 const f=await fixture(t),rows=f.all(),at=rows.findIndex(x=>x.unitId===f.chosen.id);
 rows[at]={unitId:f.chosen.id,disposition:'NON_GUIDANCE',reason:'Synthetic exclusion',basis:{kind:'descriptive',sourceText:'Keep related items aligned.'}};
 await f.write(rows);
 const report=await f.audit();
 requireWork(report,'inspect-source',/classifying all units as irrelevant/);
 assert.equal(report.applicability.verifiedApplicableUnits,0);
 assert.ok(report.nextActions.some(x=>x.featureId==='settings'&&x.action==='complete-feature'));
 assert.ok(report.nextActions.some(x=>x.scenario==='toggle'&&x.action==='review-scenario'));
});
test('a final FAIL requires a specific visual difference or a measured DOM assertion violation',async t=>{
 const f=await fixture(t),rows=f.all(),r=rows.find(x=>x.unitId===f.chosen.id),obs=r.requirements[0].observations[0];
 obs.visual.status='FAIL';obs.visual.observation='Button text overlaps neighboring control';
 obs.dom.status='FAIL';obs.dom.observation='Observed padding is below the frozen minimum';
 await f.write(rows);const rejected=await f.audit();
 requireWork(rejected,'inspect-paired-evidence',/expected appearance/);
 obs.visual.expected='Controls and their text are visually separated';
 obs.visual.observed='Button text overlaps neighboring control';
 obs.dom.assertions=[{factIndex:0,op:'eq',expected:'24px',explanation:'Frozen expected padding'}];
 await f.write(rows);
 const report=await f.audit(),failure=report.report.records.find(x=>x.unitId===f.chosen.id);
 assertFinal(report,'FAIL');assert.equal(failure.status,'FAIL');
 assert.match(failure.reason,/Button text overlaps/);
 assert.match(failure.reason,/actual "16px"; expected eq "24px"/);
 assert.equal(report.applicability.verifiedViolationUnits,1);
});

test('completed source review receipt is rechecked; deleting actual screenshot revokes normal stop until restored',async t=>{
 const f=await fixture(t),workspace=join(f.dir,'gate-workspace'),session='full-review-fixture',planPath=join(f.dir,'plan.json');
 await js(planPath,f.plan);
 await beginGate(session,'repair',{workspace});
 const bound=await bindGate(session,f.plan,{workspace,planPath,evidencePath:f.evidencePath,reviewDir:f.reviewDir});
 const options={workspace,check:async()=>f.audit()},payload={hook_event_name:'Stop',session_id:session,stop_hook_active:true};
 await f.write(f.all());
 const complete=await f.audit();assertFinal(complete,'OK');
 await recordGateReceipt(session,bound,complete,{workspace});
 await rm(join(f.dir,'screen.png'));
 const missing=await runStopHook(payload,options);assert.equal(missing.decision,'block');
 assert.equal((await gateStatus(session,workspace)).active,true);
 await writeFile(join(f.dir,'screen.png'),png);
 assert.deepEqual(await runStopHook(payload,options),{});
 assert.equal((await gateStatus(session,workspace)).active,false);
});
