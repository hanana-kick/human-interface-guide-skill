import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {run} from '../skills/human-interface-guidelines/scripts/verify.mjs';
import {snapshotFrame} from '../skills/human-interface-guidelines/scripts/verification/browser.mjs';
const path=fileURLToPath(new URL('../skills/human-interface-guidelines/scripts/verify.mjs',import.meta.url));
test('execution problems require concrete retry operations, never a product verdict',async()=>{
 for(const args of [['full-audit','/not-a-real-plan.json','evidence.json','review'],['audit'],['capture','missing-plan.json','out'],['--invalid']]){
   const r=await run(args);assert.equal(r.ready,false);assert.equal(Object.hasOwn(r,'verdict'),false);assert.equal(r.nextActions[0].action,'repair-execution');assert.ok(r.nextActions[0].steps.length);assert.ok(r.nextActions[0].reason);
 }
 const proc=spawnSync(process.execPath,[path,'full-audit','/not-a-real-plan.json','evidence.json','review'],{encoding:'utf8'});
 assert.equal(proc.status,2);const r=JSON.parse(proc.stdout||proc.stderr);assert.equal(Object.hasOwn(r,'verdict'),false);assert.ok(r.nextActions.length);
});
test('paired capture retries unstable observations and succeeds only on a real stable pair',async()=>{
 let samples=0,shots=0;
 const rect={x:0,y:0,width:100,height:100};
 const frame=n=>({viewport:rect,geometryComplete:true,limitations:[],domTree:{version:1,kind:'dom',complete:true,limitations:[],nodes:[{id:'d1',n}]}});
 const page={evaluate:async()=>frame(++samples===1?1:2),locator:()=>({ariaSnapshot:async()=>'- button'})};
 const result=await snapshotFrame(page,{id:'test'},'/tmp','test',{save:async()=>({path:'sample-'+(++shots)+'.png',sha256:'fake'})});
 assert.equal(shots,2);assert.equal(result.frame.captureAttempts,2);assert.equal(result.frame.captureConsistent,true);
 assert.equal(result.frame.captureDiagnostics.length,1);
});
