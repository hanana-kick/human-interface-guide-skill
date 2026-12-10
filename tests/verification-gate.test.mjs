import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {hash} from '../skills/human-interface-guidelines/scripts/verification/contract.mjs';
import {beginGate,gateStatus,gatePath,bindGate,recordGateReceipt,runStopHook,sessionContext,checkPlanExtension} from '../skills/human-interface-guidelines/scripts/verification/gate.mjs';
import {run as hig} from '../skills/human-interface-guidelines/scripts/hig.mjs';
import {run as verify} from '../skills/human-interface-guidelines/scripts/verify.mjs';
const stop=session_id=>({hook_event_name:'Stop',session_id,stop_hook_active:true,last_assistant_message:'Everything is done'});
const start=session_id=>({hook_event_name:'SessionStart',session_id,source:'resume'});
async function fixture(t){
 const workspace=await mkdtemp(join(tmpdir(),'hig-gate-'));
 t.after(()=>rm(workspace,{recursive:true,force:true}));
 const plan={version:1,platform:'web',scope:'Settings screen',higSnapshotId:'00000000-0000-4000-8000-000000000001',views:[{id:'main',url:'http://localhost:3000',viewport:{width:100,height:100},groups:[{id:'row',axis:'x',members:['#a','#b'],minGap:12}]}],scenarios:[{id:'toggle',view:'main',rule:'UX-TOGGLE',steps:[{observe:'before',probes:{state:{selector:'#a',property:'checked'}}},{action:'click',selector:'#a'},{observe:'after',probes:{state:{selector:'#a',property:'checked'}}}]}],requiredRules:['UI-GAP','UX-TOGGLE'],reviewScope:{features:[{id:'settings',description:'Settings',state:'present',views:['main'],scenarios:['toggle']}]}};
 const paths={workspace,planPath:join(workspace,'plan.json'),evidencePath:join(workspace,'evidence.json'),reviewDir:join(workspace,'review')};
 await writeFile(paths.planPath,JSON.stringify(plan));await mkdir(paths.reviewDir);
 const session='session-a';
 const bind=async(mode='repair')=>{await beginGate(session,mode,{workspace});return bindGate(session,plan,paths);};
 const result=(s,verdict='OK',variant=0)=>{
   const report={version:3,kind:'verification-report',ready:true,remainingWork:0,verdict,reason:verdict==='OK'?'Observed criteria satisfied':'Observed gap violates criterion',binding:{planHash:s.binding.planHash,evidenceHash:'actual-evidence-'+variant},counts:{OK:1,FAIL:verdict==='FAIL'?1:0},records:[{status:verdict,reason:verdict==='FAIL'?'Gap is 0, expected 12':undefined}]};
   return {ready:true,remainingWork:0,verdict,reason:report.reason,report};
 };
 return {workspace,session,plan,paths,bind,result,options:{workspace}};
}
test('session-scoped guard does not interfere with unrelated sessions and survives repeated stop hooks',async t=>{
 const f=await fixture(t);
 assert.deepEqual(await runStopHook(stop(f.session),f.options),{});
 const state=await beginGate(f.session,'repair',f.options);
 assert.ok(state.active);
 const early=await runStopHook(stop(f.session),f.options);
 assert.equal(early.decision,'block');assert.match(early.reason,/Prepare the actual full HIG plan/);
 assert.deepEqual(await runStopHook(stop('unrelated-session'),f.options),{});
 const again=await beginGate(f.session,'repair',f.options);
 assert.equal(again.gateId,state.gateId);
 await assert.rejects(beginGate(f.session,'review',f.options),/cannot be changed/);
 const context=await sessionContext(start(f.session),f.options);
 assert.match(context.hookSpecificOutput.additionalContext,/active in this session/);
});
test('pending actual work blocks Stop even when the saved report claims completion',async t=>{
 const f=await fixture(t),s=await f.bind();
 await writeFile(join(f.paths.reviewDir,'work.json'),JSON.stringify({work:[]}));
 await writeFile(join(f.paths.reviewDir,'full-report.json'),JSON.stringify(f.result(s).report));
 let checks=0;
 const check=async()=>{checks++;return {ready:false,remainingWork:13,nextActions:[{action:'inspect-source',unitId:'hig-unit'}]};};
 const output=await runStopHook(stop(f.session),{...f.options,check});
 assert.equal(output.decision,'block');assert.match(output.reason,/13 required operations/);assert.match(output.reason,/inspect-source/);
 assert.equal(checks,1);assert.equal((await gateStatus(f.session,f.workspace)).active,true);
 // Exercise the actual dispatcher: the forged files do not substitute for the real inputs.
 const real=await hig(['stop-hook','--workspace',f.workspace],{hookInput:stop(f.session)});
 assert.equal(real.decision,'block');
});
test('fresh final receipt plus independent matching audit is required to close an active gate',async t=>{
 const f=await fixture(t),s=await f.bind(),r=f.result(s);
 let output=await runStopHook(stop(f.session),{...f.options,check:async()=>r});
 assert.equal(output.decision,'block');assert.match(output.reason,/fresh final verification receipt/);
 await recordGateReceipt(f.session,s,r,f.options);
 const changed=f.result(s,'OK',1);
 output=await runStopHook(stop(f.session),{...f.options,check:async()=>changed});
 assert.equal(output.decision,'block');
 assert.equal((await gateStatus(f.session,f.workspace)).active,true);
 output=await runStopHook(stop(f.session),{...f.options,check:async()=>r});
 assert.deepEqual(output,{});
 const closed=await gateStatus(f.session,f.workspace);
 assert.equal(closed.active,false);assert.equal(closed.receipt.verdict,'OK');assert.ok(closed.completedAt);
 assert.deepEqual(await runStopHook(stop(f.session),f.options),{});
 const next=await beginGate(f.session,'review',f.options);assert.notEqual(next.gateId,s.gateId);
});
test('repair must reach measured OK, review-only can report a fully observed FAIL',async t=>{
 const f=await fixture(t),s=await f.bind('repair'),bad=f.result(s,'FAIL');
 await recordGateReceipt(f.session,s,bad,f.options);
 assert.equal((await gateStatus(f.session,f.workspace)).receipt,null);
 let output=await runStopHook(stop(f.session),{...f.options,check:async()=>bad});
 assert.equal(output.decision,'block');assert.match(output.reason,/Fix the actual causes/);
 const other='review-only';
 await beginGate(other,'review',f.options);
 const review=await bindGate(other,f.plan,f.paths);
 const fail=f.result(review,'FAIL');
 await recordGateReceipt(other,review,fail,f.options);
 output=await runStopHook(stop(other),{...f.options,check:async()=>fail});
 assert.deepEqual(output,{});assert.equal((await gateStatus(other,f.workspace)).receipt.verdict,'FAIL');
});
test('cannot replace frozen criteria or remove coverage; only documented observation corrections and additions',async t=>{
 const f=await fixture(t),s=await f.bind();
 const weakened=structuredClone(f.plan);weakened.views[0].groups[0].minGap=0;
 assert.equal(checkPlanExtension(f.plan,weakened),false);
 await assert.rejects(bindGate(f.session,weakened,{...f.paths,revisionReason:'relax the test'}),/cannot be weakened/);
 const removed=structuredClone(f.plan);removed.requiredRules.pop();
 assert.equal(checkPlanExtension(f.plan,removed),false);
 const corrected=structuredClone(f.plan);corrected.scenarios[0].steps[1]={action:'clickAt',x:10,y:10};
 corrected.views.push({id:'extra',url:'http://localhost:3000',viewport:{width:50,height:100}});
 corrected.reviewScope.features[0].views.push('extra');
 assert.equal(checkPlanExtension(f.plan,corrected),true);
 await assert.rejects(bindGate(f.session,corrected,f.paths),/revision-reason/);
 const revised=await bindGate(f.session,corrected,{...f.paths,revisionReason:'Correct observation route and add mobile width'});
 assert.equal(revised.revisions.length,1);assert.equal(revised.revisions[0].from,s.binding.planHash);assert.equal(revised.receipt,null);
});
test('malformed state and read errors cannot silently allow normal completion',async t=>{
 const f=await fixture(t);
 await f.bind();
 const err=await runStopHook(stop(f.session),{...f.options,check:async()=>{throw Error('Screenshot missing');}});
 assert.equal(err.decision,'block');assert.match(err.reason,/Screenshot missing/);
 await writeFile(gatePath(f.session,f.workspace),'{invalid json');
 const invalid=await runStopHook(stop(f.session),f.options);
 assert.equal(invalid.decision,'block');assert.match(invalid.reason,/gate must be restored/);
});
test('public CLI activates and binds a session before attempting a missing evidence review',async t=>{
 const f=await fixture(t);
 const opts=['--workspace',f.workspace],session=['--session',f.session];
 const begin=await verify(['guard-begin',f.session,'review',...opts]);
 assert.equal(begin.gateActive,true);
 const input=await verify(['review-init',f.paths.planPath,f.paths.evidencePath,f.paths.reviewDir,...session,...opts]);
 assert.equal(input.ready,false);assert.equal(Object.hasOwn(input,'verdict'),false);
 const status=await verify(['guard-status',f.session,...opts]);
 assert.equal(status.state.binding.planHash,hash(f.plan));
 const ctx=await hig(['hook','--context-only',...opts],{hookInput:start(f.session)});
 assert.equal(ctx.continue,true);assert.match(ctx.hookSpecificOutput.additionalContext,/Resume it/);
});
