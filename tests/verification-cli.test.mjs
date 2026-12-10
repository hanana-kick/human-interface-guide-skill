import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {run} from '../skills/human-interface-guidelines/scripts/verify.mjs';
const path=fileURLToPath(new URL('../skills/human-interface-guidelines/scripts/verify.mjs',import.meta.url));
test('verification CLI failures are binary and include a reason',async()=>{
 for(const args of [['full-audit','/not-a-real-plan.json','evidence.json','review'],['audit'],['capture','missing-plan.json','out'],['--invalid']]){
   const r=await run(args);assert.equal(r.verdict,'FAIL');assert.ok(r.reason);assert.ok(r.failureKind);
 }
 const proc=spawnSync(process.execPath,[path,'full-audit','/not-a-real-plan.json','evidence.json','review'],{encoding:'utf8'});
 assert.equal(proc.status,1);const r=JSON.parse(proc.stdout||proc.stderr);assert.equal(r.verdict,'FAIL');assert.ok(r.reason);
});
