import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,rm,readFile,writeFile} from 'node:fs/promises';
import {beginGate,bindGate,runStopHook,gateStatus} from '../skills/human-interface-guidelines/scripts/verification/gate.mjs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import {capture} from '../skills/human-interface-guidelines/scripts/verification/browser.mjs';
import {audit} from '../skills/human-interface-guidelines/scripts/verify.mjs';
import {RULES} from '../skills/human-interface-guidelines/scripts/verification/rules.mjs';
import {loadVerifiedEvidence,frameIndex,verifiedTrace} from '../skills/human-interface-guidelines/scripts/verification/evidence.mjs';
import {reviewInit,fullAudit} from '../skills/human-interface-guidelines/scripts/verification/full-review.mjs';
import {createSnapshotClient} from '../skills/human-interface-guidelines/scripts/lib/snapshot.mjs';
const fixture=(bad)=>'<!doctype html><html><head><style>'+
 'html,body{margin:0;background:#fff;color:#111;font:16px Arial} main{margin:20px;padding:16px;border:1px solid #ccc}'+
 '.row{display:flex;gap:16px;align-items:center} button{width:100px;height:44px;background:#eee;color:#111;border:1px solid #999;outline:none}button:active{background:#999}'+
 '#clip{width:250px;overflow:hidden;white-space:nowrap}#tabrow{display:flex;gap:16px;margin-top:20px}.label{margin-top:20px}'+
 (bad?'#b{transform:translateX(-26px);width:60px;height:30px;align-self:flex-start}#clip{width:60px}#low{color:#eee} #press:active{background:#eee}':'')+
 '</style></head><body><main id="frame"><div class="row" id="row"><button id="a">One</button><button id="b">Two</button><button id="c">Three</button></div>'+
 '<p id="clip">A reasonably long text message.</p><p id="low">Contrast sample</p>'+
 '<label class="label"><input type="checkbox" id="toggle"> Toggle</label><p id="effect" hidden>Effect enabled</p>'+
 '<div id="tabrow" role="tablist"><button role="tab" aria-selected="true" id="home">Home</button><button role="tab" aria-selected="false" id="settings">Settings</button></div><p id="destination">home</p><span id="counter">0</span><div><button id="press">Press me</button></div></main>'+
 '<script>const bad='+JSON.stringify(bad)+';const t=document.querySelector("#toggle");t.addEventListener("change",()=>{if(!bad)document.querySelector("#effect").hidden=!t.checked});'+
 'document.querySelector("#settings").addEventListener("click",()=>{if(bad){document.querySelector("#counter").textContent="1";return}document.querySelector("#home").setAttribute("aria-selected","false");document.querySelector("#settings").setAttribute("aria-selected","true");document.querySelector("#destination").textContent="settings"});</script></body></html>';
const observe=(name,probes)=>({observe:name,probes});
const p=(selector,property)=>({selector,property});
const step=(action,selector)=>({action,selector});
const makePlan=url=>({version:1,platform:'web',scope:'Rendered fixture layout and behavior',views:[{id:'screen',url,viewport:{width:850,height:600},groups:[{id:'row',members:['#a','#b','#c'],parent:'#frame',axis:'x',gap:16,minGap:12,align:'center',equalSize:'both',inset:12}],requireContrast:false}],scenarios:[
 {id:'toggle',rule:'UX-TOGGLE',view:'screen',steps:[observe('before',{state:p('#toggle','checked'),effect:p('#effect','visible')}),step('click','#toggle'),observe('after',{state:p('#toggle','checked'),effect:p('#effect','visible')}),step('click','#toggle'),observe('returned',{state:p('#toggle','checked'),effect:p('#effect','visible')})]},
 {id:'tab',rule:'UX-TAB-NAV',view:'screen',expectedDestination:'settings',steps:[observe('before',{destination:p('#destination','text'),command:p('#counter','text')}),step('click','#settings'),observe('after',{destination:p('#destination','text'),command:p('#counter','text'),selected:p('#settings','selected')})]},
 {id:'press',rule:'UX-PRESS',view:'screen',steps:[step('hover','#press'),observe('before',{appearance:p('#press','style')}),step('down','#press'),observe('pressed',{appearance:p('#press','style')}),{action:'up'}]},
 ],requiredRules:['UI-OVERLAP','UI-CLIP','UI-GAP','UI-ALIGN','UI-INSET','UI-EQUAL-SIZE','UI-CONTRAST','UX-TOGGLE','UX-TAB-NAV','UX-PRESS']});
test('real Chromium renders and operates both clean and defective pages; screenshot evidence is checked', {skip:!process.env.HIG_PLAYWRIGHT_MODULE},async t=>{
 const server=createServer((req,res)=>{res.setHeader('Content-Type','text/html; charset=utf-8');res.end(fixture(req.url.includes('bad=1')));});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
 const base='http://127.0.0.1:'+server.address().port+'/';
 const out=await mkdtemp(join(tmpdir(),'hig-render-test-'));t.after(()=>rm(out,{recursive:true,force:true}));
 const pw=createRequire(import.meta.url)(process.env.HIG_PLAYWRIGHT_MODULE);
 const opts={playwrightModule:pw,launchOptions:process.env.HIG_CHROMIUM_PATH?{executablePath:process.env.HIG_CHROMIUM_PATH}:{}};
 const workspace=process.env.HIG_TEST_WORKSPACE;
 for(const bad of [false,true]){
   const plan=makePlan(base+(bad?'?bad=1':''));
   if(workspace){plan.higSnapshotId=(await createSnapshotClient({workspace}).status()).snapshotId;plan.reviewScope={features:[{id:'fixture',description:'Fixture settings and controls',state:'present',views:['screen'],scenarios:plan.scenarios.map(s=>s.id)}]};}
   const captured=await capture(plan,{out:join(out,bad?'bad':'good'),...opts});
   assert.ok(captured.evidence.views.every(v=>!v.error),JSON.stringify(captured.evidence.views.map(v=>v.error)));
   assert.ok(captured.evidence.scenarios.every(s=>!s.error),JSON.stringify(captured.evidence.scenarios));
   const prepared=await loadVerifiedEvidence(plan,captured.path),frames=frameIndex(plan,prepared.evidence);
   assert.ok([...frames.values()].every(f=>f.complete),JSON.stringify([...frames.values()].filter(f=>!f.complete).map(f=>({id:f.id,reason:f.reason,limitations:f.frame?.limitations}))));
   const view=frames.get('view:screen');
   assert.ok(view.treeMap.size>0);
   assert.ok([...view.treeMap.values()].some(n=>n.attributes.id==='toggle'&&n.state.checked===false));
   assert.ok([...frames.get('scenario:toggle:after').treeMap.values()].some(n=>n.attributes.id==='toggle'&&n.state.checked===true));
   for(const id of ['toggle','tab','press'])assert.ok(verifiedTrace(plan,prepared.evidence,id,frames),id);
   const result=await audit(plan,captured.path,{workspace});
   const report=result.report,failed=new Set(report.findings.filter(x=>x.status==='FAIL').map(x=>x.rule));
   console.log(JSON.stringify({fixture:bad?'defective':'clean',verdict:report.verdict,automaticVerdict:report.automaticVerdict,failed:[...failed],counts:report.counts,coverage:report.coverage.filter(c=>c.status==='FAIL')}));
   if(bad){
     for(const id of ['UI-OVERLAP','UI-CLIP','UI-GAP','UI-ALIGN','UI-EQUAL-SIZE','UI-CONTRAST','UX-TOGGLE','UX-TAB-NAV','UX-PRESS'])assert.ok(failed.has(id),id);
     assert.equal(report.automaticVerdict,'FAIL');
     assert.equal(Object.hasOwn(report,'verdict'),false);
   }else{
     assert.equal(report.counts.FAIL,0,JSON.stringify(report.findings));
     for(const id of plan.requiredRules)assert.equal(report.ruleCoverage[id].status,'OK',id);
     if(workspace){
       assert.equal(report.automaticVerdict,'OK',JSON.stringify(report.coverage));
       assert.equal(Object.hasOwn(report,'verdict'),false);assert.equal(report.ready,true);
       const reviewDir=join(out,'actual-full-review');
       const init=await reviewInit(plan,captured.path,reviewDir,{workspace});
       assert.ok(init.counts.documents>0);
       assert.ok(init.captures.every(c=>c.complete));
       const all=await fullAudit(plan,captured.path,reviewDir,{workspace,baseReport:report});
       assert.equal(all.ready,false);assert.equal(Object.hasOwn(all,'verdict'),false);assert.equal(all.automaticVerdict,'OK');assert.equal(all.counts.FAIL,0);assert.equal(all.applicability.unreviewedUnits,init.counts.totalUnits);assert.equal(all.coverage.completedUnits,0);assert.ok(all.nextActions.every(w=>w.steps.length));
       const session='browser-integration-'+process.pid,planPath=join(out,'guarded-plan.json');
       await writeFile(planPath,JSON.stringify(plan));
       await beginGate(session,'repair',{workspace});
       await bindGate(session,plan,{workspace,planPath,evidencePath:captured.path,reviewDir});
       const stopped=await runStopHook({hook_event_name:'Stop',session_id:session,stop_hook_active:true},{workspace});
       assert.equal(stopped.decision,'block');assert.match(stopped.reason,/required operations remain/);
       assert.equal((await gateStatus(session,workspace)).active,true);
       console.log(JSON.stringify({stopHookBlockedPrematureCompletion:true,realBrowserPairedCaptures:frames.size,fullCorpusReady:all.ready,automaticVerdict:all.automaticVerdict,remainingSourceWork:all.applicability.unreviewedUnits,measuredViolations:all.counts.FAIL,corpus:all.corpus}));
     }
     await rm(join(out,'good',captured.evidence.views[0].screenshot.path));
     const missing=await audit(plan,captured.path,{workspace});
     assert.equal(missing.ready,false);assert.equal(Object.hasOwn(missing,'verdict'),false);assert.equal(missing.counts.FAIL,0);assert.ok(missing.nextActions.some(x=>x.action==='capture-view'&&/Missing or invalid screenshot/.test(x.reason)));
   }
 }
});
