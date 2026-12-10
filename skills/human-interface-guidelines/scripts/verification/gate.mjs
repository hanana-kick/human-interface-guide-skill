import { readFile,mkdir,rm } from 'node:fs/promises';
import { resolve,join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { defaultWorkspace } from '../lib/client.mjs';
import { atomicWrite } from '../lib/http.mjs';
import { hash,stable } from './contract.mjs';
import { validateFullPlan } from './full-review.mjs';

const modes=new Set(['review','repair']);
const verdicts=new Set(['OK','FAIL']);
const words=x=>typeof x==='string'&&x.trim().length>0;
const same=(a,b)=>stable(a)===stable(b);
const json=async path=>JSON.parse(await readFile(path,'utf8'));
export const sessionIdOk=id=>typeof id==='string'&&/^[A-Za-z0-9_.:-]{1,256}$/.test(id);
const workSpace=w=>resolve(w||defaultWorkspace());
export const gatePath=(session,workspace)=>{if(!sessionIdOk(session))throw Error('Invalid HIG verification session ID');return join(workSpace(workspace),'verification-gates',hash(session),'state.json');};
function validateState(s,session){
 if(!s||s.version!==1||s.sessionId!==session||!modes.has(s.mode)||typeof s.active!=='boolean'||!words(s.gateId))throw Error('Invalid verification gate state');
 if(s.binding&&(!words(s.binding.planPath)||!words(s.binding.evidencePath)||!words(s.binding.reviewDir)||hash(s.plan)!==s.binding.planHash))throw Error('Verification gate binding is damaged');
 return s;
}
export async function gateStatus(session,workspace){
 const path=gatePath(session,workspace);
 try{return validateState(await json(path),session);}catch(e){if(e.code==='ENOENT')return null;throw e;}
}
async function locked(session,workspace,fn){
 const path=gatePath(session,workspace),dir=join(path,'..'),lock=join(dir,'lock');
 await mkdir(dir,{recursive:true,mode:0o700});
 try{await mkdir(lock,{mode:0o700});}catch(e){if(e.code==='EEXIST')throw Error('Another verification gate operation is active; retry. A stale lock may be removed by the operator only after the process exits.');throw e;}
 try{
   const current=await gateStatus(session,workspace);
   return await fn(current,async state=>{await atomicWrite(path,JSON.stringify(state,null,2)+'\n');return state;});
 }finally{await rm(lock,{recursive:true,force:true});}
}
export async function beginGate(session,mode,{workspace}={}){
 if(!modes.has(mode))throw Error('Verification mode must be review or repair');
 return locked(session,workspace,async(s,save)=>{
   if(s?.active){
     if(s.mode!==mode)throw Error('Active verification mode cannot be changed or downgraded');
     return s;
   }
   return save({version:1,sessionId:session,gateId:randomUUID(),active:true,mode,startedAt:new Date().toISOString(),binding:null,plan:null,receipt:null,revisions:[]});
 });
}
function subset(old,next){
 return (old||[]).every(item=>(next||[]).some(x=>same(x,item)));
}
function byId(old,next,check){
 const all=new Map((next||[]).map(x=>[x.id,x]));
 for(const prev of old||[]){
   const n=all.get(prev.id);
   if(!n||!check(prev,n))return false;
 }
 return true;
}
// A revision may repair observation locators and add coverage. It must retain
// every previously declared target, condition and assertion. Changes are logged;
// this is a guardrail against accidental scope reduction, not an adversarial
// security boundary against arbitrary writes by a process running as the user.
function normalizeStep(s){
 const {selector,timeoutMs,x,y,probes,...rest}=s;
 if(s.action==='clickAt')rest.action='click';
 if(probes)rest.probes=Object.fromEntries(Object.entries(probes).map(([k,p])=>{const {selector,...criterion}=p;return [k,criterion];}));
 return rest;
}
function sameScenario(a,b){
 const {steps:as,...ar}=a,{steps:bs,...br}=b;
 return same(ar,br)&&same(as.map(normalizeStep),bs.map(normalizeStep));
}
function sameView(a,b){
 const {readySelector:ar,setup:as,groups:ag,...ac}=a,{readySelector:br,setup:bs,groups:bg,...bc}=b;
 return same(ac,bc)&&same((as||[]).map(normalizeStep),(bs||[]).map(normalizeStep))&&byId(ag,bg,(x,y)=>{
   const {members:am,parent:ap,...ax}=x,{members:bm,parent:bp,...bx}=y;
   return same(ax,bx)&&am.length===bm.length&&!!ap===!!bp;
 });
}
export function checkPlanExtension(old,next){
 const {views:ov,scenarios:os,requiredRules:or,additionalRules:oa,reviewScope:osc,...base}=old;
 const {views:nv,scenarios:ns,requiredRules:nr,additionalRules:na,reviewScope:nsc,...target}=next;
 if(!same(base,target)||!subset(or,nr)||!byId(oa,na,same)||!byId(ov,nv,sameView)||!byId(os,ns,sameScenario))return false;
 const {features:of,...ox}=osc,{features:nf,...nx}=nsc;
 return same(ox,nx)&&byId(of,nf,(a,b)=>{
   const {views:av,scenarios:as,state:ast,reason:ar,...ac}=a,{views:bv,scenarios:bs,state:bst,reason:br,...bc}=b;
   return same(ac,bc)&&(ast===bst&&ar===br||(ast==='absent'||ast==='outside-scope')&&bst==='present')&&subset(av,bv)&&subset(as,bs);
 });
}
export async function bindGate(session,plan,{planPath,evidencePath,reviewDir,workspace,revisionReason}={}){
 validateFullPlan(plan);
 const binding={planPath:resolve(planPath),evidencePath:resolve(evidencePath),reviewDir:resolve(reviewDir),planHash:hash(plan)};
 return locked(session,workspace,async(s,save)=>{
   if(!s?.active)throw Error('Start the session verification gate with guard-begin before binding the plan');
   if(s.binding&&s.binding.planHash!==binding.planHash){
     if(!words(revisionReason)||!checkPlanExtension(s.plan,plan))throw Error('The frozen verification plan cannot be weakened or replaced. Only coverage additions and observation-route corrections with --revision-reason are accepted.');
     s.revisions=[...s.revisions,{from:s.binding.planHash,to:binding.planHash,reason:revisionReason,at:new Date().toISOString()}];
   }
   if(same(s.binding,binding))return s;
   return save({...s,binding,plan,receipt:null});
 });
}
export function accepted(s,result){
 return result?.ready===true&&result.remainingWork===0&&verdicts.has(result.verdict)&&(s.mode==='review'||result.verdict==='OK')&&result.report?.kind==='verification-report'&&result.report.ready===true&&result.report.remainingWork===0&&result.report.verdict===result.verdict&&result.report.binding?.planHash===s.binding?.planHash;
}
export async function recordGateReceipt(session,bound,result,{workspace}={}){
 return locked(session,workspace,async(s,save)=>{
   if(!s?.active||s.gateId!==bound.gateId||!same(s.binding,bound.binding))throw Error('Verification gate changed during the audit; repeat the final audit');
   const receipt=accepted(s,result)?{verdict:result.verdict,reportHash:hash(result.report),binding:result.report.binding,issuedAt:new Date().toISOString()}:null;
   return save({...s,receipt});
 });
}
const script=fileURLToPath(new URL('../verify.mjs',import.meta.url));
function commandLine(args){
 const windows=process.platform==='win32',quote=windows?x=>"'"+x.replaceAll("'","''")+"'":x=>"'"+x.replaceAll("'","'\"'\"'")+"'";
 return (windows?'& ':'')+[process.execPath,script,...args].map(quote).join(' ');
}
const command=(s,verb,workspace)=>{
 const b=s.binding;
 return commandLine([verb,...(b?[b.planPath,b.evidencePath,b.reviewDir]:[]),'--session',s.sessionId,'--workspace',workSpace(workspace)]);
};
function taskText(task){
 // Do not replay arbitrary tool output or UI text as executable instructions.
 const target=task.unitId||task.rule||task.view||task.scenario||task.featureId||task.targetId||'';
 return task.action+(target?' ['+String(target).slice(0,150)+']':'');
}
function block(reason){return {decision:'block',reason};}
async function evaluateBound(s,workspace){
 const plan=await json(s.binding.planPath);
 if(hash(plan)!==s.binding.planHash)throw Error('Frozen plan file changed; restore it or bind an allowed additive revision');
 // Recompute from the original evidence and current review submissions.
 // Never trust a stored verdict, work.json or an agent-written report.
 const {audit}=await import('../verify.mjs');
 const {fullAudit}=await import('./full-review.mjs');
 const base=await audit(plan,s.binding.evidencePath,{workspace,out:join(s.binding.reviewDir,'automatic-report.json')});
 return fullAudit(plan,s.binding.evidencePath,s.binding.reviewDir,{workspace,baseReport:base.report});
}
export async function runStopHook(payload,{workspace,check=evaluateBound}={}){
 if(payload?.hook_event_name!=='Stop'||!sessionIdOk(payload.session_id))return {systemMessage:'HIG Stop hook received an invalid host event; no verification completion was asserted.'};
 let s;
 try{s=await gateStatus(payload.session_id,workspace);}
 catch(e){return block('HIG verification gate must be restored before completion: '+String(e.message).slice(0,300));}
 if(!s?.active)return {};
 // Do not consult stop_hook_active as a shortcut: a repeated normal Stop
 // request is still subject to the same completion criteria.
 if(!s.binding)return block('HIG verification is active ('+s.mode+'). Prepare the actual full HIG plan and capture the running interface using verify.mjs run PLAN OUT --session '+JSON.stringify(s.sessionId)+' --workspace '+JSON.stringify(workSpace(workspace))+' (or review-init for external evidence). Execute all required observations before responding.');
 try{
   const result=await check(s,workspace);
   if(result?.ready!==true||result.remainingWork!==0){
     const tasks=(result?.nextActions||[]).slice(0,6).map(taskText).join(', ');
     return block('HIG verification is not complete: '+(result?.remainingWork??'unknown')+' required operations remain. Execute them, not just describe them. Next: '+command(s,'next',workspace)+'. '+tasks);
   }
   if(!accepted(s,result)){
     if(s.mode==='repair'&&result.verdict==='FAIL')return block('HIG verification observed product defects. Fix the actual causes, recapture the same criteria in a new evidence directory, and execute the full review again. Inspect '+JSON.stringify(result.reportPath||join(s.binding.reviewDir,'full-report.json'))+'. Do not end the repair task before verified OK.');
     return block('HIG verification completion evidence is invalid. Recompute: '+command(s,'full-audit',workspace));
   }
   if(!s.receipt||s.receipt.verdict!==result.verdict||s.receipt.reportHash!==hash(result.report)||!same(s.receipt.binding,result.report.binding)){
     return block('All required operations are executed. Obtain a fresh final verification receipt and report the observed result: '+command(s,'full-audit',workspace));
   }
   // Close only the unchanged active gate after independently rechecking it.
   await locked(s.sessionId,workspace,async(current,save)=>{
     if(!current?.active||current.gateId!==s.gateId||!same(current.binding,s.binding)||!same(current.receipt,s.receipt))throw Error('Gate changed while verifying completion; rerun the final audit');
     await save({...current,active:false,completedAt:new Date().toISOString()});
   });
   return {};
 }catch(e){return block('HIG verification execution needs repair before completion: '+String(e.message||e).slice(0,300)+'. Repeat '+command(s,'next',workspace));}
}
export async function sessionContext(payload,{workspace}={}){
 if(payload?.hook_event_name!=='SessionStart'||!sessionIdOk(payload.session_id))return {};
 const session=payload.session_id;
 const s=await gateStatus(session,workspace);
 const args=' --workspace '+JSON.stringify(workSpace(workspace));
 const instruction=s?.active?
   'An HIG verification task is active in this session ('+s.mode+'). Resume it; do not replace its scope or treat unfinished work as an outcome. '+(s.binding?command(s,'next',workspace):'Build the full plan and run it with --session '+JSON.stringify(session)+args):
   'For a requested HIG UI implementation or review, activate the verification completion gate before preparing the plan. For authorized implementation/fixes: '+commandLine(['guard-begin',session,'repair','--workspace',workSpace(workspace)])+'. For review-only, use mode review instead of repair. Pass --session '+JSON.stringify(session)+args+' to run, review-init, next and full-audit. Do not activate this gate for guidance-only or unrelated tasks.';
 return {hookSpecificOutput:{hookEventName:'SessionStart',additionalContext:instruction}};
}
export async function readHookInput(stream=process.stdin){
 const chunks=[];let n=0;
 for await(const chunk of stream){const b=Buffer.from(chunk);n+=b.length;if(n>4*1024*1024)throw Error('Hook input exceeds 4 MiB');chunks.push(b);}
 return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
