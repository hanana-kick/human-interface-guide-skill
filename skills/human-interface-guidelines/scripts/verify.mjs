import { pathToFileURL } from 'node:url';
import { resolve,dirname,join } from 'node:path';
import { readFile,writeFile,mkdir } from 'node:fs/promises';
import { publicRules,bindSources,inventory,ruleMap,platforms } from './verification/rules.mjs';
import { hash,validatePlan } from './verification/contract.mjs';
import { evaluate } from './verification/engine.mjs';
import { capture,collectBrowserView } from './verification/browser.mjs';
import { loadVerifiedEvidence } from './verification/evidence.mjs';
import { buildCorpus } from './verification/corpus.mjs';
import { reviewInit,reviewBatch,fullAudit,validateFullPlan } from './verification/full-review.mjs';
import { workItem,workSummary } from './verification/work.mjs';
import { createSnapshotClient } from './lib/snapshot.mjs';
import { beginGate,gateStatus,gatePath,bindGate,recordGateReceipt } from './verification/gate.mjs';

const HELP='HIG complete-corpus verification (Node.js 26+)\n\n'
 +'rules [--workspace path] [--platform ios|web|...]   List deterministic checks and source bindings\n'
 +'corpus [--out index.json]                           Inventory ALL synchronized HIG text and media units\n'
 +'inventory topic [...]                              Discover candidate guidelines in a topic\n'
 +'collector                                          Print full DOM/geometry browser collector\n'
 +'capture plan.json out-dir                          Capture rendered views and actual interaction checkpoints\n'
 +'audit plan.json evidence.json [--out report.json]    Automatic checks only; never final whole-corpus OK\n'
 +'review-init plan.json evidence.json review-dir      Freeze complete corpus, plan and paired runtime captures\n'
 +'review-batch review-dir [--topic topic] [--limit n]  Read pending source units and actual evidence paths\n'
 +'next plan.json evidence.json review-dir             Recompute mandatory work queue; execute all returned actions\n'
 +'full-audit plan.json evidence.json review-dir       Return a verdict only after every verification operation is executed\n'
 +'run plan.json out-dir                               Capture + automatic checks + initialize complete review\n'
 +'guard-begin SESSION review|repair                   Activate session-scoped completion guard\n'
 +'guard-status SESSION                               Inspect the active verification guard\n'
 +'Options: --workspace path, --allow-remote, --browser name, --out path, --topic topic, --limit n, --offset n, --include-reviewed, --session id, --revision-reason text, --snapshot id.\n'
 +'Exit: 0 final OK / successful utility; 1 verified product violation; 2 continue required verification work (no verdict).\n';
const json=async path=>JSON.parse(await readFile(path,'utf8'));
export async function audit(plan,evidencePath,{workspace,out,client}={}){
 validatePlan(plan,ruleMap,platforms);
 const {evidence}=await loadVerifiedEvidence(plan,evidencePath),base=dirname(resolve(evidencePath));
 const pinnedClient=client||createSnapshotClient({...(workspace?{workspace}:{}),...(plan.higSnapshotId?{snapshotId:plan.higSnapshotId}:{})});
 const sources=await bindSources({workspace,platform:plan.platform,additional:plan.additionalRules||[],client:pinnedClient});
 const measured=evaluate(plan,evidence,sources),{verdict,reason,...rest}=measured;
 const report={...rest,stage:'automatic-observation',...(measured.ready?{automaticVerdict:verdict,automaticReason:reason}:{}),completion:'Execute the remaining automatic and full-source review operations; only full-audit produces a product verification verdict.'};
 const path=resolve(out||join(base,'automatic-report.json'));
 await mkdir(dirname(path),{recursive:true,mode:0o700});await writeFile(path,JSON.stringify(report,null,2)+'\n',{mode:0o600});
 return {reportPath:path,ready:report.ready,remainingWork:report.remainingWork,nextActions:report.nextActions,automaticVerdict:report.automaticVerdict,automaticReason:report.automaticReason,scope:report.scope,scopeLimit:report.scopeLimit,counts:report.counts,higSnapshot:report.higSnapshot,coverage:report.coverage,findings:report.findings.slice(0,40),totalFindings:report.findings.length,report};
}
function parse(argv){
 const args=[],options={};
 for(let i=0;i<argv.length;i++){const x=argv[i];
   if(x==='--allow-remote')options.allowRemote=true;
   else if(x==='--include-reviewed')options.includeReviewed=true;
   else if(['--workspace','--platform','--browser','--out','--topic','--limit','--offset','--session','--revision-reason','--snapshot'].includes(x)){const v=argv[++i];if(!v||v.startsWith('--'))throw Error(x+' requires a value');options[x.slice(2)]=['--limit','--offset'].includes(x)?Number(v):v;}
   else if(x.startsWith('--'))throw Error('Unknown option '+x);
   else args.push(x);
 }
 return {args,options};
}
async function dispatch(argv){
 if(!argv.length||argv.includes('--help')||argv[0]==='help')return {help:HELP};
 const {args,options}=parse(argv),[command,...rest]=args;
 if(command==='guard-begin'&&rest.length===2){
   const state=await beginGate(rest[0],rest[1],options);
   return {gateActive:state.active,sessionId:state.sessionId,mode:state.mode,statePath:gatePath(rest[0],options.workspace),instruction:'Pass --session '+state.sessionId+' and the same --workspace to run/review-init/next/full-audit. Complete the verification before the normal Stop hook permits termination.'};
 }
 if(command==='guard-status'&&rest.length===1){const state=await gateStatus(rest[0],options.workspace);return {statePath:gatePath(rest[0],options.workspace),state};}
 if(options['revision-reason'])options.revisionReason=options['revision-reason'];
 if(command==='collector'&&!rest.length)return {collector:'('+collectBrowserView.toString()+')'};
 if(command==='rules'&&!rest.length)return {rules:publicRules(),sources:await bindSources({workspace:options.workspace,platform:options.platform||'web',...(options.snapshot?{client:createSnapshotClient({workspace:options.workspace,snapshotId:options.snapshot})}:{})})};
 if(command==='inventory'&&rest.length)return inventory(rest,{workspace:options.workspace});
 if(command==='corpus'&&!rest.length){
   const corpus=await buildCorpus({workspace:options.workspace,snapshotId:options.snapshot});
   if(options.out){const path=resolve(options.out);await mkdir(dirname(path),{recursive:true,mode:0o700});await writeFile(path,JSON.stringify(corpus,null,2)+'\n',{mode:0o600});return {path,snapshotId:corpus.snapshotId,corpusHash:corpus.corpusHash,counts:corpus.counts,unresolvedLinks:corpus.unresolvedLinks};}
   return {snapshotId:corpus.snapshotId,corpusHash:corpus.corpusHash,counts:corpus.counts,documents:corpus.documents,unresolvedLinks:corpus.unresolvedLinks};
 }
 if(command==='review-batch'&&rest.length===1)return reviewBatch(rest[0],options);
 if(['review-init','full-audit','next'].includes(command)&&rest.length===3){
   const plan=await json(rest[0]);validateFullPlan(plan);
   const bound=options.session?await bindGate(options.session,plan,{...options,planPath:rest[0],evidencePath:rest[1],reviewDir:rest[2]}):null;
   if(command==='review-init')return reviewInit(plan,rest[1],rest[2],options);
   const auto=await audit(plan,rest[1],{workspace:options.workspace,out:join(resolve(rest[2]),'automatic-report.json')});
   const result=await fullAudit(plan,rest[1],rest[2],{workspace:options.workspace,out:options.out,baseReport:auto.report});
   if(command==='next'){const {verdict,reason,...progress}=result;return {...progress,...(result.ready?{instruction:'All operations executed. Run full-audit to obtain the final OK/FAIL verdict.'}:{instruction:'Execute the queued actions; do not terminate, skip or convert them into test results.'})};}
   if(bound)await recordGateReceipt(options.session,bound,result,options);
   return result;
 }
 if(!['capture','audit','run'].includes(command)||rest.length!==2)throw Error(HELP);
 const plan=await json(rest[0]);validatePlan(plan,ruleMap,platforms);
 if(command==='audit'){
   const result=await audit(plan,rest[1],options);
   return result;
 }
 if(command==='run'){
   validateFullPlan(plan);
   if(options.session)await bindGate(options.session,plan,{...options,planPath:rest[0],evidencePath:join(resolve(rest[1]),'evidence.json'),reviewDir:join(resolve(rest[1]),'full-review')});
 }
 const captured=await capture(plan,{out:rest[1],allowRemote:options.allowRemote,browserName:options.browser});
 if(command==='capture'){
   const views=captured.evidence.views.map(v=>({id:v.id,captured:!v.error&&v.captureConsistent===true&&v.geometryComplete===true&&v.domTree?.complete===true&&!(v.limitations||[]).length,error:v.error??null,nodes:v.nodes?.length}));
   const scenarios=captured.evidence.scenarios.map(s=>({id:s.id,captured:!s.error&&s.checkpoints.every(c=>c.frame?.captureConsistent===true&&c.frame?.geometryComplete===true&&c.frame?.domTree?.complete===true&&!(c.frame?.limitations||[]).length&&!Object.keys(c.probeErrors||{}).length),error:s.error??null,checkpoints:s.checkpoints.length}));
   const work=[...views.filter(v=>!v.captured).map(v=>workItem('capture-view',v.error||'Recapture the incomplete screenshot and DOM pair',{view:v.id})),...scenarios.filter(s=>!s.captured).map(s=>workItem('replay-scenario',s.error||'Re-execute the incomplete action trace',{scenario:s.id}))];
   return {...workSummary(work),evidencePath:captured.path,views,scenarios};
 }
 const auto=await audit(plan,captured.path,{workspace:options.workspace,out:join(resolve(rest[1]),'automatic-report.json')});
 const review=await reviewInit(plan,captured.path,join(resolve(rest[1]),'full-review'),options);
 const result=await fullAudit(plan,captured.path,review.reviewDir,{workspace:options.workspace,baseReport:auto.report});
 const {verdict,reason,report,...progress}=result;
 return {...progress,reviewDir:review.reviewDir,indexPath:review.indexPath,evidencePath:captured.path,automaticReportPath:auto.reportPath,captures:review.captures,instruction:'Execute the required work in nextActions. Use review-batch to inspect source and actual paired evidence, correct or recapture as needed, and repeat next until all work is executed. Only then use full-audit.'};
}
export async function run(argv){
 try{return await dispatch(argv);}
 catch(e){const item=workItem('repair-execution',e.message||String(e),{command:argv});return {...workSummary([item]),instruction:'Correct the execution problem and repeat the requested operation. No product verdict has been issued.'};}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
   if(Number(process.versions.node.split('.')[0])<26)throw Error('Use a current supported Node.js 26+ release');
   const result=await run(process.argv.slice(2));
   if(result.help)console.log(result.help);
   else if(result.collector)console.log(result.collector);
   else {const {report,...summary}=result;console.log(JSON.stringify(summary,null,2));}
   if(result.verdict==='FAIL')process.exitCode=1;
   else if(result.ready===false||result.complete===false)process.exitCode=2;
 }catch(e){console.error(JSON.stringify({...workSummary([workItem('repair-execution',e.message||String(e))]),instruction:'Correct the execution problem and retry; no verification verdict was issued.'}));process.exitCode=2;}
}
