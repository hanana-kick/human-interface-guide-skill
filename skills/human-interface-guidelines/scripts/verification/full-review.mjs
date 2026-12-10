import { readFile,writeFile,mkdir,readdir } from 'node:fs/promises';
import { resolve,join,dirname } from 'node:path';
import { hash,rectValid,own,stable,validatePlan } from './contract.mjs';
import { platforms,ruleMap } from './rules.mjs';
import { buildCorpus,materializeUnits } from './corpus.mjs';
import { loadVerifiedEvidence,frameIndex,verifiedTrace } from './evidence.mjs';
import { workItem,orderWork,workSummary } from './work.mjs';

const json=async p=>JSON.parse(await readFile(p,'utf8'));
const same=(a,b)=>stable(a)===stable(b);
const words=v=>typeof v==='string'&&v.trim().length>0;
const verdicts=new Set(['OK','FAIL']);
const dispositions=new Set(['APPLICABLE','NOT_APPLICABLE','NON_GUIDANCE']);
// A rejected submission is work to execute, never a product test result.
const needs=(problems,action='correct-review',extra={})=>{const list=problems.filter(words);if(!list.length)list.push('Execute the required observation');return {...extra,ready:false,action,reason:list.join('; '),problems:list};};
const violation=(problems,extra={})=>{const list=problems.filter(words);if(!list.length)throw Error('Observed violation requires a reason');return {...extra,ready:true,status:'FAIL',reason:list.join('; '),problems:list};};
const completed=extra=>({...extra,ready:true,status:'OK',problems:[]});
const idOk=s=>typeof s==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/.test(s);
const safePart=s=>hash(s).slice(0,32);
const writeJSON=async(p,v)=>writeFile(p,JSON.stringify(v,null,2)+'\n',{mode:0o600});

export function validateFullPlan(plan){
 validatePlan(plan,ruleMap,platforms);
 if(!words(plan.higSnapshotId))throw Error('Full review requires a pinned higSnapshotId (hig.mjs status)');
 const features=plan.reviewScope?.features;
 if(!Array.isArray(features)||!features.length)throw Error('Full review requires reviewScope.features: an explicit feature inventory');
 const ids=new Set(),views=new Set(plan.views.map(v=>v.id)),scenarios=new Map((plan.scenarios||[]).map(s=>[s.id,s]));
 const assignedViews=new Set(),assignedScenarios=new Set();
 for(const f of features){
   if(!idOk(f.id)||ids.has(f.id)||!words(f.description)||!['present','absent','outside-scope'].includes(f.state))throw Error('Invalid reviewScope feature: '+f.id);
   ids.add(f.id);
   if(!Array.isArray(f.views)||!Array.isArray(f.scenarios)||f.views.some(id=>!views.has(id))||f.scenarios.some(id=>!scenarios.has(id)))throw Error('Unknown feature view/scenario: '+f.id);
   if(f.state==='present'&&!f.views.length)throw Error('Present feature requires observed views: '+f.id);
   if(f.state!=='present'&&!words(f.reason))throw Error('Absent/excluded feature requires explicit reason: '+f.id);
   if(f.state!=='present'&&(f.views.length||f.scenarios.length))throw Error('Absent/excluded feature cannot claim captured views/scenarios: '+f.id);
   for(const id of f.scenarios)if(!f.views.includes(scenarios.get(id).view))throw Error('Scenario view is not assigned to feature: '+f.id);
   if(f.state==='present'){f.views.forEach(id=>assignedViews.add(id));f.scenarios.forEach(id=>assignedScenarios.add(id));}
 }
 if(!features.some(f=>f.state==='present'))throw Error('Full review needs at least one present feature');
 if([...views].some(id=>!assignedViews.has(id))||[...scenarios.keys()].some(id=>!assignedScenarios.has(id)))throw Error('Every planned view/scenario must belong to a present feature');
 return new Map(features.map(f=>[f.id,f]));
}
function bindingFor(plan,corpus,prepared){
 return {version:1,planHash:hash(plan),evidenceHash:prepared.evidenceHash,snapshotId:corpus.snapshotId,corpusHash:corpus.corpusHash};
}
async function inputs(plan,evidencePath,{workspace,client}={}){
 const features=validateFullPlan(plan);
 const corpus=await buildCorpus({workspace,client,snapshotId:plan.higSnapshotId});
 if(plan.higSnapshotId!==corpus.snapshotId)throw Error('Pinned HIG snapshot differs from current snapshot; rebaseline explicitly');
 const prepared=await loadVerifiedEvidence(plan,evidencePath);
 const frames=frameIndex(plan,prepared.evidence),binding=bindingFor(plan,corpus,prepared);
 return {plan,features,corpus,prepared,frames,binding};
}
export async function reviewInit(plan,evidencePath,out,options={}){
 const i=await inputs(plan,evidencePath,options),dir=resolve(out);
 await mkdir(dir,{recursive:true,mode:0o700});
 await mkdir(join(dir,'reviews'),{recursive:true,mode:0o700});
 const indexPath=join(dir,'index.json');
 try{const old=await json(indexPath);if(!same(old.binding,i.binding))throw Error('Review directory is bound to another plan/evidence/snapshot; use a new directory');}
 catch(e){if(e.code!=='ENOENT')throw e;}
 await mkdir(join(dir,'captures'),{recursive:true,mode:0o700});
 const captures=[];
 for(const f of i.frames.values()){
   const domPath=join(dir,'captures',safePart(f.id)+'.json');
   await writeJSON(domPath,{captureId:f.id,viewId:f.viewId,scenarioId:f.scenarioId,checkpoint:f.checkpoint,viewport:f.frame.viewport,unit:f.frame.unit,domTree:f.frame.domTree,nodes:f.frame.nodes,groups:f.frame.groups,limitations:f.frame.limitations,captureConsistent:f.frame.captureConsistent});
   captures.push({id:f.id,viewId:f.viewId,scenarioId:f.scenarioId,checkpoint:f.checkpoint,complete:f.complete,reason:f.reason,screenshot:f.screenshot,domPath,treeSha256:f.treeSha256});
 }
 await writeJSON(indexPath,{binding:i.binding,scope:plan.scope,platform:plan.platform,features:plan.reviewScope.features,corpus:i.corpus,captures,evidencePath:i.prepared.evidencePath});
 const {decisions}=await readDecisions(dir,i.binding,i.corpus.units);
 return {indexPath,reviewDir:dir,binding:i.binding,scope:plan.scope,counts:i.corpus.counts,captures:captures.map(({id,complete,reason,screenshot,domPath,treeSha256})=>({id,complete,reason,screenshot,domPath,treeSha256})),pending:i.corpus.units.length-decisions.size};
}
async function readDecisions(dir,binding,units){
 const known=new Map(units.map(u=>[u.id,u])),decisions=new Map();
 const files=(await readdir(join(dir,'reviews'),{withFileTypes:true})).filter(f=>f.isFile()&&f.name.endsWith('.json')).map(f=>f.name).sort();
 for(const file of files){
   const batch=await json(join(dir,'reviews',file));
   if(!same(batch.binding,binding)||!words(batch.reviewer)||!Array.isArray(batch.decisions)||!batch.decisions.length)throw Error('Review batch is not bound to the exact inputs or lacks reviewer/decisions: '+file);
   for(const decision of batch.decisions){
     const ids=Array.isArray(decision.unitIds)?decision.unitIds:[decision.unitId];
     if(!ids.length||ids.some(id=>!known.has(id))||new Set(ids).size!==ids.length)throw Error('Unknown or duplicate unit in '+file);
     if(ids.length>1&&(decision.parts||decision.disposition==='APPLICABLE'||ids.some(id=>known.get(id).topic!==known.get(ids[0]).topic)))throw Error('Grouped decisions are only for whole non-applicable/non-guidance/inconclusive units in one topic: '+file);
     for(const id of ids){
       if(decisions.has(id))throw Error('Duplicate disposition for '+id);
       decisions.set(id,{...decision,unitId:id,reviewer:batch.reviewer,file});
     }
   }
 }
 return {decisions,files};
}
export async function reviewBatch(dir,{topic,limit=30,offset=0,includeReviewed=false}={}){
 dir=resolve(dir);
 if(!Number.isInteger(limit)||limit<1||limit>200||!Number.isInteger(offset)||offset<0)throw Error('Review batch limit must be 1..200, offset nonnegative');
 const index=await json(join(dir,'index.json')),corpus=index.corpus;
 const {decisions}=await readDecisions(dir,index.binding,corpus.units);
 // A submitted but rejected entry stays in the same review queue. Do not
 // let writing a reason-only decision hide the source from subsequent batches.
 let rejected=new Map();
 try{
   const queue=await json(join(dir,'work.json'));
   if(same(queue.binding,index.binding))rejected=new Map(queue.work.filter(w=>w.unitId&&w.submitted).map(w=>[w.unitId,w]));
 }catch(e){if(e.code!=='ENOENT')throw e;}
 const selected=corpus.units.filter(u=>(topic===undefined||u.topic===topic)&&(includeReviewed||!decisions.has(u.id)||rejected.has(u.id)));
 const units=(await materializeUnits(corpus,selected.slice(offset,offset+limit))).map(u=>rejected.has(u.id)?{...u,requiredWork:rejected.get(u.id)}:u);
 return {binding:index.binding,totalUnits:corpus.units.length,submittedUnits:decisions.size,remainingSourceWork:corpus.units.filter(u=>!decisions.has(u.id)||rejected.has(u.id)).length,topic:topic??null,total:selected.length,offset,limit,nextOffset:offset+units.length<selected.length?offset+units.length:null,units,captures:index.captures.map(({id,complete,reason,domPath,screenshot,treeSha256})=>({id,complete,reason,domPath,screenshot,treeSha256}))};
}
function readFact(node,path){
 if(!words(path))return {found:false};
 let value=node;
 for(const key of path.split('.')){
   if(!key||['__proto__','constructor','prototype'].includes(key)||!own(value,key))return {found:false};
   value=value[key];
 }
 return {found:true,value};
}
function validRegion(r,size){
 return r==='full'||(rectValid(r)&&r.width>0&&r.height>0&&r.x>=0&&r.y>=0&&r.x+r.width<=size.width&&r.y+r.height<=size.height);
}
function compareValue(left,op,right){
 if(op==='eq')return same(left,right);
 if(op==='neq')return !same(left,right);
 if(['lt','lte','gt','gte'].includes(op)){
   if(typeof left!=='number'||typeof right!=='number'||!Number.isFinite(left)||!Number.isFinite(right))return null;
   return op==='lt'?left<right:op==='lte'?left<=right:op==='gt'?left>right:left>=right;
 }
 if(op==='contains')return typeof left==='string'&&typeof right==='string'?left.includes(right):null;
 return null;
}
function checkObservation(obs,i,{proveAbsence=false}={}){
 const f=i.frames.get(obs?.captureId),v=obs?.visual,d=obs?.dom,problems=[],defects=[];
 if(!f)return needs(['Unknown runtime capture'],'capture-view');
 const visualValid=f.visualValid&&v&&v.screenshotSha256===f.screenshot.sha256&&v.inspected===true&&words(v.observation)&&verdicts.has(v.status)&&validRegion(v.region,f.screenshot.pixelSize);
 if(!visualValid)problems.push('Inspect the actual screenshot and bind the observation to its exact digest and region');
 const domValid=f.treeValid&&d&&d.treeSha256===f.treeSha256&&d.inspected===true&&words(d.observation)&&verdicts.has(d.status)&&Array.isArray(d.facts)&&d.facts.length;
 if(!domValid)problems.push('Inspect the actual DOM/view tree and record exact node facts with its digest');
 else for(const fact of d.facts){
   const node=f.treeMap.get(fact.nodeId),observed=node&&readFact(node,fact.path);
   if(!observed?.found||!own(fact,'value')||!same(observed.value,fact.value))problems.push('Read the actual DOM fact again: '+fact.nodeId+' / '+fact.path);
 }
 if(proveAbsence){
   if(!domValid||!Array.isArray(d.absenceChecks)||!d.absenceChecks.length)problems.push('Verify the absent feature using concrete semantic DOM absence predicates');
   else for(const check of d.absenceChecks){
     if(!check||!words(check.path)||!(/^(tag|role|selector|text|attributes\.(id|role|aria-[\w-]+))$/.test(check.path))||!words(check.value)){
       problems.push('Replace invalid absence predicate with a concrete semantic node attribute and nonempty value');continue;
     }
     if([...f.treeMap.values()].some(node=>{const value=readFact(node,check.path);return value.found&&same(value.value,check.value);}))problems.push('Claimed absent feature is present in DOM: '+check.path+' = '+check.value+'; review the applicable requirements instead');
   }
 }
 if(!f.complete)problems.push(f.reason||'Recapture the incomplete runtime state');
 if(visualValid&&v.status==='FAIL'){
   if(!words(v.expected)||!words(v.observed)||v.expected.trim()===v.observed.trim())problems.push('A visual violation needs the expected appearance and the actual conflicting appearance in the inspected region');
   else defects.push('Visual: expected '+v.expected+'; observed '+v.observed+'; '+v.observation);
 }
 if(domValid){
   const assertions=Array.isArray(d.assertions)?d.assertions:[];
   const compared=assertions.map(a=>{
     const fact=d.facts[a?.factIndex];
     if(!fact||!own(a,'expected')||!words(a.explanation))return {valid:false};
     const passes=compareValue(fact.value,a.op,a.expected);
     return {valid:passes!==null,passes,description:a.explanation+'; actual '+JSON.stringify(fact.value)+'; expected '+a.op+' '+JSON.stringify(a.expected)};
   });
   if(compared.some(x=>!x.valid))problems.push('DOM assertions must reference actual fact indexes, valid operators, and concrete expectations');
   const violations=compared.filter(x=>x.valid&&!x.passes);
   if(d.status==='FAIL'){
     if(!violations.length)problems.push('A DOM violation must be demonstrated by at least one actual fact contradicting its expected condition');
     else defects.push('DOM: '+d.observation+'; '+violations.map(x=>x.description).join('; '));
   }else if(violations.length)problems.push('DOM verdict contradicts its own measured assertions; correct the observation verdict');
 }
 if(proveAbsence&&defects.length)problems.push(...defects.map(s=>'Absence claim contradicts observed evidence: '+s));
 // Even an observed defect is not a completed review if required evidence
 // for that same requirement is missing. Preserve it as a lead, not a verdict.
 if(problems.length)return needs(problems,f.complete?'inspect-paired-evidence':'capture-view',{frame:f,observedDefectLeads:defects});
 if(defects.length)return violation(defects,{frame:f});
 return completed({frame:f});
}
function sourceQuote(part,unit){
 const q=part.basis?.sourceTextByUnit?.[unit.id]??part.basis?.sourceText;
 if(!words(q))return null;
 const source=[part.sourceText??unit.text,unit.heading,unit.context?.text,unit.asset?.alt,unit.asset?.id].filter(words);
 return source.some(s=>s.includes(q))?q:null;
}
function checkExclusion(part,unit,i){
 if(!words(part.reason))return ['Missing explicit applicability justification'];
 const b=part.basis;
 // An unavailable source is a failed verification regardless of a guessed
 // platform/feature restriction. Never use applicability to hide missing data.
 if(unit.kind==='unavailable-source')return ['Official source is unavailable; its applicability and requirements cannot be verified'];
 if(part.disposition==='NON_GUIDANCE'){
   if(!['structural','descriptive','decorative','reference-only'].includes(b?.kind))return ['Non-guidance requires an explicit classification'];
   if(unit.kind==='source-media'){
     const referenceOnly=unit.asset.locations?.length&&unit.asset.locations.every(l=>l.relation==='reference');
     if(!(b.kind==='reference-only'&&referenceOnly)&&!sourceVisual(part,unit))return ['Source illustration/video must be inspected before declaring it non-guidance'];
   }else{
     const structural=unit.kind==='heading'||unit.kind==='separator'||(unit.kind==='table-row'&&/^\s*\|[\s:|\-]+\|\s*$/.test(unit.text||''));
     if(b.kind==='structural'&&!structural)return ['Structural exclusion does not match the actual source block type'];
     if(!structural&&!sourceQuote(part,unit))return ['Non-guidance classification requires an exact excerpt from the reviewed source'];
   }
   return [];
 }
 if(!b)return ['Missing applicability basis'];
 if(b.kind==='outside-scope')return ['A feature omitted from the verification scope is a verification failure, not an applicable exclusion'];
 if(b.kind==='platform'){
   if(!Array.isArray(b.platforms)||!b.platforms.length||b.platforms.some(p=>!platforms.includes(p))||b.platforms.includes(i.plan.platform))return ['Platform exclusion must identify the actual differing platforms'];
   const q=sourceQuote(part,unit);
   if(!q||!b.platforms.every(p=>q.toLowerCase().includes(p.toLowerCase())))return ['Platform exclusion needs an exact original platform qualifier naming the excluded platforms'];
   return [];
 }
 if(b.kind==='feature-absent'){
   if(!Array.isArray(b.featureIds)||!b.featureIds.length||b.featureIds.some(id=>i.features.get(id)?.state!=='absent'))return ['Exclusion must refer to a declared absent feature'];
   if(unit.kind!=='source-media'&&!sourceQuote(part,unit))return ['Feature exclusion must identify the exact source instruction'];
   if(unit.kind==='source-media'&&!sourceVisual(part,unit))return ['Source media must be inspected to establish feature-specific applicability'];
   const observations=Array.isArray(b.observations)?b.observations:[];
   const expected=new Set(i.plan.views.map(v=>'view:'+v.id)),seen=new Set(),problems=[];
   for(const o of observations){
     if(!expected.has(o?.captureId)||seen.has(o.captureId)){problems.push('Invalid or duplicate feature-absence capture: '+o?.captureId);continue;}
     seen.add(o.captureId);
     const result=checkObservation(o,i,{proveAbsence:true});
     if(!result.ready||result.status==='FAIL')problems.push(...result.problems.map(p=>o.captureId+': '+p));
   }
   for(const id of expected)if(!seen.has(id))problems.push('Missing paired evidence establishing feature absence in '+id);
   return problems;
 }
 return ['Unknown applicability basis'];
}
function sourceVisual(part,unit){
 if(unit.kind!=='source-media')return true;
 const item=part.sourceMedia;
 return !!(item&&item.inspected===true&&words(item.observation)&&words(item.url)&&unit.asset.variants?.some(v=>v.url===item.url));
}
function judgePart(part,unit,i){
 if(!part||typeof part!=='object')return needs(['Read the source and submit a real review decision']);
 if(unit.kind==='unavailable-source')return needs(['Resolve the referenced official source before interpreting its guidance'],'resolve-source-link');
 // No reason-only FAIL, external/unverifiable mode, or third verdict can
 // complete a source unit. Outcomes are derived from the inspected evidence.
 if(own(part,'status')&&!verdicts.has(part.status))return needs(['Only evidence-backed OK or FAIL may be asserted; execute the requirement']);
 if(!dispositions.has(part.disposition))return needs(['Read the source and provide a supported applicability assessment and verified requirements']);
 if(['NOT_APPLICABLE','NON_GUIDANCE'].includes(part.disposition)){
   if(part.status==='FAIL')return needs(['A reason-only failed applicability claim cannot finish review; establish actual applicability']);
   const invalid=checkExclusion(part,unit,i);
   if(invalid.length)return needs(invalid,part.basis?.kind==='outside-scope'?'restore-scope':'correct-review');
   return completed({applicability:part.disposition==='NON_GUIDANCE'?'non-guidance':'not-applicable',reason:part.reason});
 }
 if(!words(part.reason)||!Array.isArray(part.requirements)||!part.requirements.length)return needs(['Interpret all applicable instructions as independent requirements and execute them'],'inspect-source',{applicability:'applicable'});
 if(!sourceVisual(part,unit))return needs(['Fetch and inspect the actual indexed source illustration/video on demand'],'inspect-source',{applicability:'applicable'});
 const requirements=[];
 for(const r of part.requirements){
   const info={requirement:r?.requirement,mode:r?.mode,featureIds:r?.featureIds,scenarioIds:r?.scenarioIds||[]};
   const problems=[];
   if(!r||!words(r.requirement)||!['structure','behavior'].includes(r.mode)||!Array.isArray(r.featureIds)||!r.featureIds.length||r.featureIds.some(id=>i.features.get(id)?.state!=='present')){
     requirements.push(needs(['Define a concrete, executable structure or behavior check for the present feature. If existing tools cannot measure it, build or use a suitable runtime adapter.'],'measure-rule',info));continue;
   }
   const obs=Array.isArray(r.observations)?r.observations:[];
   const ids=new Set();
   if(!obs.length||obs.some(o=>!words(o?.captureId)||ids.has(o.captureId)||(ids.add(o.captureId),false))){
     requirements.push(needs(['Collect distinct actual screenshot/DOM observation pairs for this requirement'],'inspect-paired-evidence',info));continue;
   }
   const evaluations=obs.map(o=>checkObservation(o,i));
   const allowedViews=new Set(r.featureIds.flatMap(id=>i.features.get(id).views));
   for(const a of evaluations){if(!a.ready)problems.push(...a.problems);if(a.frame&&!allowedViews.has(a.frame.viewId))problems.push('Capture is outside declared feature views: '+a.frame.id);}
   for(const view of allowedViews)if(!evaluations.some(a=>a.frame?.viewId===view))problems.push('Capture and review required feature view '+view);
   if(r.mode==='behavior'){
     const traceIds=Array.isArray(r.scenarioIds)?r.scenarioIds:[];
     if(!traceIds.length||new Set(traceIds).size!==traceIds.length)problems.push('Execute the planned interaction scenarios and identify their traces');
     const allowed=new Set(r.featureIds.flatMap(id=>i.features.get(id).scenarios));
     for(const featureId of r.featureIds){
       const f=i.features.get(featureId);
       if(!traceIds.some(id=>f.scenarios.includes(id)))problems.push('Execute a behavior trace for feature '+featureId);
     }
     for(const scenarioId of traceIds){
       const t=allowed.has(scenarioId)?verifiedTrace(i.plan,i.prepared.evidence,scenarioId,i.frames):null;
       if(!t){problems.push('Replay and verify actual action trace: '+scenarioId);continue;}
       for(const checkpoint of t.points)if(!ids.has(checkpoint.frame))problems.push('Inspect both observations for interaction checkpoint '+checkpoint.frame);
     }
   }
   const observations=obs.map((o,n)=>{
     const ev=evaluations[n];
     return {captureId:o.captureId,visual:o.visual,dom:o.dom,...(ev.ready?{status:ev.status,...(ev.status==='FAIL'?{reason:ev.reason}:{})}:{requiredWork:{action:ev.action,reason:ev.reason}})};
   });
   if(problems.length||evaluations.some(a=>!a.ready)){
     // Do not copy rejected user-supplied verdicts into completed results.
     requirements.push(needs(problems,r.mode==='behavior'?'replay-scenario':'inspect-paired-evidence',info));continue;
   }
   const defects=evaluations.filter(a=>a.status==='FAIL').flatMap(a=>a.problems);
   requirements.push(defects.length?violation(defects,{...info,observations}):completed({...info,observations}));
 }
 const info={applicability:'applicable',requirements};
 const unfinished=requirements.filter(r=>!r.ready);
 if(unfinished.length)return needs(unfinished.flatMap(r=>r.problems),unfinished[0].action,info);
 const defects=requirements.filter(r=>r.status==='FAIL').flatMap(r=>r.problems);
 const result=defects.length?violation(defects,info):completed(info);
 if(part.status&&part.status!==result.status)return needs(['Asserted source verdict contradicts its actual observations; correct the review'],'correct-review',info);
 return result;
}
// A part may cover a whole source block, or partition it into exact literal
// spans. Non-whitespace source characters cannot disappear between parts.
function partsFor(decision,unit){
 if(!decision.parts)return {parts:[decision]};
 if(unit.text===undefined||!Array.isArray(decision.parts)||!decision.parts.length)return {error:'Only text source units can be partitioned'};
 let cursor=0;
 for(const p of decision.parts){
   if(!words(p.sourceText))return {error:'Each part needs an exact source substring'};
   const index=unit.text.indexOf(p.sourceText,cursor);
   if(index<0||unit.text.slice(cursor,index).trim())return {error:'Source partition omits text, overlaps, or is not exact'};
   cursor=index+p.sourceText.length;
 }
 if(unit.text.slice(cursor).trim())return {error:'Source partition leaves unreviewed trailing text'};
 return {parts:decision.parts};
}
export async function fullAudit(plan,evidencePath,dir,{workspace,client,baseReport,out}={}){
 dir=resolve(dir);
 const i=await inputs(plan,evidencePath,{workspace,client});
 const index=await json(join(dir,'index.json'));
 if(!same(index.binding,i.binding))throw Error('Review index no longer matches plan, evidence, or HIG corpus; capture and bind the correct inputs');
 const {decisions,files}=await readDecisions(dir,i.binding,i.corpus.units);
 const submitted=await materializeUnits(i.corpus,i.corpus.units.filter(u=>decisions.has(u.id)),{context:12});
 const byId=new Map(submitted.map(u=>[u.id,u]));
 const records=[],counts={OK:0,FAIL:0},issues=[],work=[],coveredFeatures=new Set(),coveredScenarios=new Set();
 const applicability={verifiedApplicableUnits:0,notApplicableUnits:0,nonGuidanceUnits:0,unreviewedUnits:0,verifiedViolationUnits:0};
 for(const unit of i.corpus.units){
   const d=decisions.get(unit.id);
   const identity={unitId:unit.id,topic:unit.topic,kind:unit.kind,url:unit.url,heading:unit.heading,lineStart:unit.lineStart??null,lineEnd:unit.lineEnd??null,sourceSha256:unit.sourceSha256};
   let result;
   if(!d){applicability.unreviewedUnits++;result=needs(['Read and verify this source unit'],unit.kind==='unavailable-source'?'resolve-source-link':'inspect-source');}
   else{
     const material=byId.get(unit.id),{parts,error}=partsFor(d,material);
     if(error)result=needs([error]);
     else{
       const judged=parts.map(p=>({...judgePart(p,material,i),disposition:p.disposition,justification:p.reason,sourceText:p.sourceText}));
       const unfinished=judged.filter(p=>!p.ready),applicable=judged.some(p=>p.applicability==='applicable');
       if(unfinished.length)result=needs(unfinished.flatMap(p=>p.problems),unfinished[0].action);
       else{
         const kind=applicable?'applicable':judged.every(p=>p.applicability==='non-guidance')?'non-guidance':'not-applicable';
         const defects=judged.filter(p=>p.status==='FAIL').flatMap(p=>p.problems);
         result=defects.length?violation(defects,{applicability:kind,parts:judged}):completed({applicability:kind,parts:judged});
         if(kind==='applicable'){
           applicability.verifiedApplicableUnits++;
           // A measured violation still counts as executed verification.
           // Coverage must not require successful product behavior.
           for(const part of judged)if(part.applicability==='applicable')for(const r of part.requirements||[]){
             if(!r.ready)continue;
             for(const id of r.featureIds)coveredFeatures.add(id);
             if(r.mode==='behavior')for(const id of r.scenarioIds)coveredScenarios.add(id);
           }
         }else if(kind==='non-guidance')applicability.nonGuidanceUnits++;
         else applicability.notApplicableUnits++;
       }
     }
   }
   if(!result.ready){
     work.push(workItem(result.action,result.reason,{...identity,submitted:!!d}));
     continue;
   }
   counts[result.status]++;
   const record={...identity,reviewer:d?.reviewer??null,...result};
   records.push(record);
   if(record.status==='FAIL'){applicability.verifiedViolationUnits++;issues.push(record);}
 }
 const captures=[...i.frames.values()].filter(f=>f.complete).map(f=>({id:f.id,complete:true}));
 const missingCaptures=plan.views.filter(v=>!i.frames.get('view:'+v.id)?.complete).map(v=>v.id);
 const missingTraces=(plan.scenarios||[]).filter(s=>!verifiedTrace(plan,i.prepared.evidence,s.id,i.frames)).map(s=>s.id);
 const missingFeatures=[...i.features.values()].filter(f=>f.state==='present'&&!coveredFeatures.has(f.id)).map(f=>f.id);
 const unreviewedScenarios=(plan.scenarios||[]).filter(s=>!coveredScenarios.has(s.id)).map(s=>s.id);
 const omittedFeatures=[...i.features.values()].filter(f=>f.state==='outside-scope').map(f=>f.id);
 if(!baseReport)work.push(workItem('measure-rule','Execute the deterministic observation stage'));
 else if(Array.isArray(baseReport.work)&&baseReport.work.length)work.push(...baseReport.work);
 else if(!verdicts.has(baseReport.automaticVerdict??baseReport.verdict))work.push(workItem('measure-rule','Complete the deterministic observation stage with actual measurements'));
 else if((baseReport.automaticVerdict??baseReport.verdict)==='FAIL'&&!baseReport.findings?.some(r=>r.status==='FAIL'&&words(r.reason)))work.push(workItem('measure-rule','Reproduce the reported automatic violation with an actual measured finding'));
 if(!applicability.verifiedApplicableUnits)work.push(workItem('inspect-source','Verify applicable HIG requirements; classifying all units as irrelevant cannot complete verification'));
 for(const id of missingCaptures)work.push(workItem('capture-view',i.frames.get('view:'+id)?.reason||'Capture the required screenshot and DOM pair',{view:id}));
 for(const id of missingTraces)work.push(workItem('replay-scenario','Execute and capture the required real action trace',{scenario:id}));
 for(const id of missingFeatures)work.push(workItem('complete-feature','Verify applicable HIG requirements for this present feature',{featureId:id}));
 for(const id of unreviewedScenarios)work.push(workItem('review-scenario','Review the executed user action and every paired checkpoint against applicable HIG requirements',{scenario:id}));
 for(const id of omittedFeatures)work.push(workItem('restore-scope','Restore this feature to the full verification plan',{featureId:id}));
 const ordered=orderWork(work),progress=workSummary(ordered);
 const automatic=baseReport?.automaticVerdict??baseReport?.verdict;
 const auto=verdicts.has(automatic)?{automaticVerdict:automatic}:{};
 const automaticDefects=(baseReport?.findings||[]).filter(x=>x.status==='FAIL'&&words(x.reason));
 const reasons=[...automaticDefects.map(r=>({rule:r.rule,where:r.where,reason:r.reason,source:r.source})),...issues.map(r=>({unitId:r.unitId,topic:r.topic,url:r.url,reason:r.reason}))];
 const outcome=progress.ready?{verdict:counts.FAIL||automatic==='FAIL'?'FAIL':'OK',reason:counts.FAIL||automatic==='FAIL'?(reasons[0]?.reason||baseReport?.reason||'Observed violation of an applicable requirement'):'All required HIG checks were executed and satisfy their criteria'}:{};
 const report={version:3,kind:progress.ready?'verification-report':'verification-work',...progress,...outcome,...auto,reasonedViolations:reasons,scope:plan.scope,platform:plan.platform,binding:i.binding,scopeLimit:'Full synchronized corpus review with actual visual and structural observations. Source applicability and visual semantics still require the reviewing agent.',automaticCounts:baseReport?.counts??null,corpus:i.corpus.counts,counts,applicability,coverage:{submittedUnits:decisions.size,completedUnits:records.length,totalUnits:i.corpus.units.length,unreviewedUnits:applicability.unreviewedUnits,verifiedApplicableUnits:applicability.verifiedApplicableUnits},captures,missingCaptures,missingTraces,missingFeatures,unreviewedScenarios,omittedFeatures,reviewFiles:files,unresolvedSourceLinks:i.corpus.unresolvedLinks,records};
 const queuePath=join(dir,'work.json');
 await writeJSON(queuePath,{binding:i.binding,work:ordered});
 const path=resolve(out||join(dir,'full-report.json'));await mkdir(dirname(path),{recursive:true,mode:0o700});await writeJSON(path,report);
 return {reportPath:path,workPath:queuePath,...progress,...outcome,...auto,scope:plan.scope,binding:i.binding,corpus:report.corpus,counts,applicability,coverage:report.coverage,reasonedViolations:reasons.slice(0,30),findings:issues.slice(0,30),totalFindings:issues.length,report};
}
