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

const HELP='HIG complete-corpus verification (Node.js 26+)\n\n'
 +'rules [--workspace path] [--platform ios|web|...]   List deterministic checks and source bindings\n'
 +'corpus [--out index.json]                           Inventory ALL synchronized HIG text and media units\n'
 +'inventory topic [...]                              Discover candidate guidelines in a topic\n'
 +'collector                                          Print full DOM/geometry browser collector\n'
 +'capture plan.json out-dir                          Capture rendered views and actual interaction checkpoints\n'
 +'audit plan.json evidence.json [--out report.json]    Automatic checks only; never final whole-corpus OK\n'
 +'review-init plan.json evidence.json review-dir      Freeze complete corpus, plan and paired runtime captures\n'
 +'review-batch review-dir [--topic topic] [--limit n]  Read pending source units and actual evidence paths\n'
 +'full-audit plan.json evidence.json review-dir       Final gate for every source disposition and paired evidence\n'
 +'run plan.json out-dir                               Capture + automatic checks + initialize complete review\n'
 +'Options: --workspace path, --allow-remote, --browser name, --out path, --topic topic, --limit n, --offset n, --include-reviewed.\n'
 +'Exit: 0 final OK / utility success; 1 every FAIL, including missing evidence, incomplete review and execution errors.\n';
const json=async path=>JSON.parse(await readFile(path,'utf8'));
export async function audit(plan,evidencePath,{workspace,out,client}={}){
 validatePlan(plan,ruleMap,platforms);
 const {evidence}=await loadVerifiedEvidence(plan,evidencePath),base=dirname(resolve(evidencePath));
 const sources=await bindSources({workspace,platform:plan.platform,additional:plan.additionalRules||[],client});
 const measured=evaluate(plan,evidence,sources);
 const pendingReason='Full HIG review and paired visual/DOM verification have not been completed; run full-audit after reviewing every source unit';
 const report={...measured,stage:'automatic-checks-only',automaticVerdict:measured.verdict,automaticReason:measured.reason,verdict:'FAIL',finalVerdict:'FAIL',reason:measured.verdict==='FAIL'?measured.reason:pendingReason,reasons:[...measured.reasons,{status:'FAIL',failureKind:'incomplete-review',reason:pendingReason}],completion:pendingReason},path=resolve(out||join(base,'automatic-report.json'));
 await mkdir(dirname(path),{recursive:true,mode:0o700});await writeFile(path,JSON.stringify(report,null,2)+'\n',{mode:0o600});
 return {reportPath:path,verdict:report.verdict,reason:report.reason,reasons:report.reasons.slice(0,40),automaticVerdict:report.automaticVerdict,automaticReason:report.automaticReason,scope:report.scope,scopeLimit:report.scopeLimit,counts:report.counts,higSnapshot:report.higSnapshot,coverage:report.coverage,findings:report.findings.slice(0,40),totalFindings:report.findings.length,report};
}
function parse(argv){
 const args=[],options={};
 for(let i=0;i<argv.length;i++){const x=argv[i];
   if(x==='--allow-remote')options.allowRemote=true;
   else if(x==='--include-reviewed')options.includeReviewed=true;
   else if(['--workspace','--platform','--browser','--out','--topic','--limit','--offset'].includes(x)){const v=argv[++i];if(!v||v.startsWith('--'))throw Error(x+' requires a value');options[x.slice(2)]=['--limit','--offset'].includes(x)?Number(v):v;}
   else if(x.startsWith('--'))throw Error('Unknown option '+x);
   else args.push(x);
 }
 return {args,options};
}
async function dispatch(argv){
 if(!argv.length||argv.includes('--help')||argv[0]==='help')return {help:HELP};
 const {args,options}=parse(argv),[command,...rest]=args;
 if(command==='collector'&&!rest.length)return {collector:'('+collectBrowserView.toString()+')'};
 if(command==='rules'&&!rest.length)return {rules:publicRules(),sources:await bindSources({workspace:options.workspace,platform:options.platform||'web'})};
 if(command==='inventory'&&rest.length)return inventory(rest,{workspace:options.workspace});
 if(command==='corpus'&&!rest.length){
   const corpus=await buildCorpus({workspace:options.workspace});
   if(options.out){const path=resolve(options.out);await mkdir(dirname(path),{recursive:true,mode:0o700});await writeFile(path,JSON.stringify(corpus,null,2)+'\n',{mode:0o600});return {path,snapshotId:corpus.snapshotId,corpusHash:corpus.corpusHash,counts:corpus.counts,unresolvedLinks:corpus.unresolvedLinks};}
   return {snapshotId:corpus.snapshotId,corpusHash:corpus.corpusHash,counts:corpus.counts,documents:corpus.documents,unresolvedLinks:corpus.unresolvedLinks};
 }
 if(command==='review-batch'&&rest.length===1)return reviewBatch(rest[0],options);
 if(['review-init','full-audit'].includes(command)&&rest.length===3){
   const plan=await json(rest[0]);validateFullPlan(plan);
   if(command==='review-init')return reviewInit(plan,rest[1],rest[2],options);
   const auto=await audit(plan,rest[1],{workspace:options.workspace,out:join(resolve(rest[2]),'automatic-report.json')});
   return fullAudit(plan,rest[1],rest[2],{workspace:options.workspace,out:options.out,baseReport:auto.report});
 }
 if(!['capture','audit','run'].includes(command)||rest.length!==2)throw Error(HELP);
 const plan=await json(rest[0]);validatePlan(plan,ruleMap,platforms);
 if(command==='audit'){
   const result=await audit(plan,rest[1],options);
   return result;
 }
 if(command==='run')validateFullPlan(plan);
 const captured=await capture(plan,{out:rest[1],allowRemote:options.allowRemote,browserName:options.browser});
 if(command==='capture'){
   const views=captured.evidence.views.map(v=>({id:v.id,status:v.error?'FAIL':'OK',...(v.error?{reason:v.error}:{}),nodes:v.nodes?.length}));
   const scenarios=captured.evidence.scenarios.map(s=>({id:s.id,status:s.error?'FAIL':'OK',...(s.error?{reason:s.error}:{}),checkpoints:s.checkpoints.length}));
   const errors=[...views,...scenarios].filter(x=>x.status==='FAIL');
   return {captureStatus:errors.length?'FAIL':'OK',...(errors.length?{verdict:'FAIL',reason:errors.map(e=>e.id+': '+e.reason).join('; ')}:{}),evidencePath:captured.path,views,scenarios};
 }
 const auto=await audit(plan,captured.path,{workspace:options.workspace,out:join(resolve(rest[1]),'automatic-report.json')});
 const review=await reviewInit(plan,captured.path,join(resolve(rest[1]),'full-review'),options);
 return {verdict:'FAIL',reason:auto.automaticVerdict==='FAIL'?auto.automaticReason:'Complete HIG source review is required before OK; '+review.pending+' source unit(s) have no submitted review',reasons:auto.reasons,automaticVerdict:auto.automaticVerdict,automaticReportPath:auto.reportPath,automaticCounts:auto.counts,evidencePath:captured.path,...review,completion:'Inspect actual screenshot and DOM evidence, submit complete source review batches, then run full-audit.'};
}
export async function run(argv){
 try{return await dispatch(argv);}
 catch(e){return {verdict:'FAIL',failureKind:'execution-or-input-error',reason:e.message||String(e)};}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
   if(Number(process.versions.node.split('.')[0])<26)throw Error('Use a current supported Node.js 26+ release');
   const result=await run(process.argv.slice(2));
   if(result.help)console.log(result.help);
   else if(result.collector)console.log(result.collector);
   else {const {report,...summary}=result;console.log(JSON.stringify(summary,null,2));}
   if(result.verdict==='FAIL'||result.captureStatus==='FAIL'||result.complete===false)process.exitCode=1;
 }catch(e){console.error(JSON.stringify({verdict:'FAIL',failureKind:'execution-or-input-error',reason:e.message||String(e)}));process.exitCode=1;}
}
