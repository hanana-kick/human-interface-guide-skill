import { readFile,writeFile,mkdir,readdir } from 'node:fs/promises';
import { resolve,join,dirname } from 'node:path';
import { hash,rectValid,own,stable,validatePlan } from './contract.mjs';
import { platforms,ruleMap } from './rules.mjs';
import { buildCorpus,materializeUnits } from './corpus.mjs';
import { loadVerifiedEvidence,frameIndex,verifiedTrace } from './evidence.mjs';

const json=async p=>JSON.parse(await readFile(p,'utf8'));
const same=(a,b)=>stable(a)===stable(b);
const words=v=>typeof v==='string'&&v.trim().length>0;
const verdicts=new Set(['OK','FAIL']);
const dispositions=new Set(['APPLICABLE','NOT_APPLICABLE','NON_GUIDANCE']);
const failed=(problems,failureKind='missing-evidence',extra={})=>{const list=problems.filter(words);if(!list.length)list.push('Required verification was not established');return {...extra,status:'FAIL',failureKind,reason:list.join('; '),problems:list};};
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
 const corpus=await buildCorpus({workspace,client});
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
 const selected=corpus.units.filter(u=>(topic===undefined||u.topic===topic)&&(includeReviewed||!decisions.has(u.id)));
 const units=await materializeUnits(corpus,selected.slice(offset,offset+limit));
 return {binding:index.binding,totalUnits:corpus.units.length,submittedUnits:decisions.size,pendingUnits:corpus.units.length-decisions.size,topic:topic??null,total:selected.length,offset,limit,nextOffset:offset+units.length<selected.length?offset+units.length:null,units,captures:index.captures.map(({id,complete,reason,domPath,screenshot,treeSha256})=>({id,complete,reason,domPath,screenshot,treeSha256}))};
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
function checkObservation(obs,i,{proveAbsence=false}={}){
 const f=i.frames.get(obs?.captureId),v=obs?.visual,d=obs?.dom,problems=[];
 if(!f)return failed(['Unknown runtime capture']);
 const visualValid=f.visualValid&&v&&v.screenshotSha256===f.screenshot.sha256&&v.inspected===true&&words(v.observation)&&verdicts.has(v.status)&&validRegion(v.region,f.screenshot.pixelSize);
 if(!visualValid)problems.push('Missing screenshot inspection, valid region, binary verdict, or matching screenshot hash');
 const domValid=f.treeValid&&d&&d.treeSha256===f.treeSha256&&d.inspected===true&&words(d.observation)&&verdicts.has(d.status)&&Array.isArray(d.facts)&&d.facts.length;
 if(!domValid)problems.push('Missing DOM inspection, factual node references, binary verdict, or matching tree hash');
 else for(const fact of d.facts){
   const node=f.treeMap.get(fact.nodeId),observed=node&&readFact(node,fact.path);
   if(!observed?.found||!own(fact,'value')||!same(observed.value,fact.value))problems.push('DOM fact does not match actual capture: '+fact.nodeId+' / '+fact.path);
 }
 if(proveAbsence){
   if(!domValid||!Array.isArray(d.absenceChecks)||!d.absenceChecks.length)problems.push('An absent feature needs at least one checked DOM absence predicate in this capture');
   else for(const check of d.absenceChecks){
     if(!check||!words(check.path)||!(/^(tag|role|selector|text|attributes\.(id|role|aria-[\w-]+))$/.test(check.path))||!words(check.value)){
       problems.push('Invalid DOM absence predicate; use a concrete semantic node attribute and nonempty value');continue;
     }
     if([...f.treeMap.values()].some(node=>{const value=readFact(node,check.path);return value.found&&same(value.value,check.value);}))problems.push('Claimed absent feature is present in DOM: '+check.path+' = '+check.value);
   }
 }
 if(!f.complete)problems.push(f.reason||'Runtime capture is incomplete');
 // Preserve the separate visual/DOM findings even if another piece of evidence
 // is missing. An observation marked FAIL must always carry its actual reason.
 if(visualValid&&v.status==='FAIL')problems.push('Visual check failed: '+v.observation);
 if(domValid&&d.status==='FAIL')problems.push('DOM check failed: '+d.observation);
 if(problems.length)return failed(problems,(visualValid&&v.status==='FAIL'||domValid&&d.status==='FAIL')?'violation':'missing-evidence',{frame:f});
 return {status:'OK',problems:[],frame:f};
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
     if(result.status==='FAIL')problems.push(...result.problems.map(p=>o.captureId+': '+p));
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
 if(!part||typeof part!=='object')return failed(['Missing review decision'],'invalid-review');
 if(part.status==='FAIL')return failed([words(part.reason)?part.reason:'Reviewer reported FAIL without a reason'],'reviewer-failure');
 if(own(part,'status')&&part.status!=='OK')return failed(['Invalid review verdict; only OK or FAIL are permitted',part.reason],'invalid-review');
 if(!dispositions.has(part.disposition))return failed(['No valid applicability decision and verified requirements',part.reason],'invalid-review');
 if(unit.kind==='unavailable-source')return failed(['Official source is unavailable; verification cannot succeed'],'source-unavailable');
 if(['NOT_APPLICABLE','NON_GUIDANCE'].includes(part.disposition)){
   const invalid=checkExclusion(part,unit,i);
   if(invalid.length)return failed(invalid,'unproven-applicability');
   return {status:'OK',applicability:part.disposition==='NON_GUIDANCE'?'non-guidance':'not-applicable',reason:part.reason,problems:[]};
 }
 if(!words(part.reason)||!Array.isArray(part.requirements)||!part.requirements.length)return failed(['Applicable source requires interpretation and independent requirements'],'incomplete-review',{applicability:'applicable'});
 if(!sourceVisual(part,unit))return failed(['Applicable source illustration/video has not been inspected using an original indexed URL'],'missing-evidence',{applicability:'applicable'});
 const requirements=[];
 for(const r of part.requirements){
   const problems=[];
   if(!r||!words(r.requirement)||!['structure','behavior','external'].includes(r.mode)||!Array.isArray(r.featureIds)||!r.featureIds.length||r.featureIds.some(id=>i.features.get(id)?.state!=='present')){
     requirements.push(failed(['Requirement needs concrete interpretation, mode, and present feature IDs'],'invalid-review',{requirement:r?.requirement}));continue;
   }
   if(r.mode==='external'){
     requirements.push(failed(['Required runtime/system verification was not established by the supplied evidence: '+(r.reason||'additional observations are required')],'missing-evidence',{requirement:r.requirement,mode:r.mode,featureIds:r.featureIds}));continue;
   }
   const obs=Array.isArray(r.observations)?r.observations:[];
   const ids=new Set();
   if(!obs.length||obs.some(o=>!words(o?.captureId)||ids.has(o.captureId)||(ids.add(o.captureId),false))){
     requirements.push(failed(['Missing or duplicate observation captures'],'missing-evidence',{requirement:r.requirement,mode:r.mode,featureIds:r.featureIds}));continue;
   }
   const evaluations=obs.map(o=>checkObservation(o,i));
   const allowedViews=new Set(r.featureIds.flatMap(id=>i.features.get(id).views));
   for(const a of evaluations){problems.push(...a.problems);if(a.frame&&!allowedViews.has(a.frame.viewId))problems.push('Evidence is outside declared feature views: '+a.frame.id);}
   for(const view of allowedViews)if(!evaluations.some(a=>a.frame?.viewId===view))problems.push('Missing visual + DOM observation for required feature view '+view);
   if(r.mode==='behavior'){
     const traceIds=Array.isArray(r.scenarioIds)?r.scenarioIds:[];
     if(!traceIds.length||new Set(traceIds).size!==traceIds.length)problems.push('Behavior requires planned interaction scenario IDs');
     const allowed=new Set(r.featureIds.flatMap(id=>i.features.get(id).scenarios));
     for(const featureId of r.featureIds){
       const f=i.features.get(featureId);
       if(!traceIds.some(id=>f.scenarios.includes(id)))problems.push('No behavior trace for feature '+featureId);
     }
     for(const scenarioId of traceIds){
       const t=allowed.has(scenarioId)?verifiedTrace(i.plan,i.prepared.evidence,scenarioId,i.frames):null;
       if(!t){problems.push('Missing or failed real action trace: '+scenarioId);continue;}
       for(const checkpoint of t.points)if(!ids.has(checkpoint.frame))problems.push('Missing visual/DOM review of interaction checkpoint '+checkpoint.frame);
     }
   }
   const info={requirement:r.requirement,mode:r.mode,featureIds:r.featureIds,observations:obs.map((o,j)=>({
     captureId:o.captureId,status:evaluations[j].status,
     ...(evaluations[j].status==='FAIL'?{reason:evaluations[j].reason,failureKind:evaluations[j].failureKind}:{}),
     visual:o.visual?{...o.visual,status:verdicts.has(o.visual.status)?o.visual.status:'FAIL',...(o.visual.status==='OK'?{}:{reason:o.visual.status==='FAIL'?(words(o.visual.observation)?o.visual.observation:'Visual failure has no supporting observation'):'Missing or invalid visual verdict'})}:null,
     dom:o.dom?{...o.dom,status:verdicts.has(o.dom.status)?o.dom.status:'FAIL',...(o.dom.status==='OK'?{}:{reason:o.dom.status==='FAIL'?(words(o.dom.observation)?o.dom.observation:'DOM failure has no supporting observation'):'Missing or invalid DOM verdict'})}:null
   })),scenarioIds:r.scenarioIds||[]};
   if(problems.length||evaluations.some(a=>a.status==='FAIL'))requirements.push(failed(problems,evaluations.some(a=>a.failureKind==='violation')?'violation':'missing-evidence',info));
   else requirements.push({...info,status:'OK',problems:[]});
 }
 const problems=requirements.flatMap(r=>r.problems);
 const info={applicability:'applicable',requirements};
 return requirements.some(r=>r.status==='FAIL')?failed(problems,requirements.some(r=>r.failureKind==='violation')?'violation':'incomplete-review',info):{...info,status:'OK',problems:[]};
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
 if(!same(index.binding,i.binding))throw Error('Review index no longer matches plan, evidence, or HIG corpus; start a new review directory');
 const {decisions,files}=await readDecisions(dir,i.binding,i.corpus.units);
 const submitted=await materializeUnits(i.corpus,i.corpus.units.filter(u=>decisions.has(u.id)),{context:12});
 const byId=new Map(submitted.map(u=>[u.id,u]));
 const records=[],counts={OK:0,FAIL:0},issues=[],coveredFeatures=new Set(),coveredScenarios=new Set();
 const applicability={verifiedApplicableUnits:0,notApplicableUnits:0,nonGuidanceUnits:0,unreviewedUnits:0,failedUnits:0};
 for(const unit of i.corpus.units){
   const d=decisions.get(unit.id);
   let result;
   if(!d){applicability.unreviewedUnits++;result=failed(['HIG source unit was not reviewed; no verification decision submitted'],'source-unreviewed');}
   else{
     const material=byId.get(unit.id),{parts,error}=partsFor(d,material);
     if(error)result=failed([error],'incomplete-review');
     else{
       const judged=parts.map(p=>({...judgePart(p,material,i),disposition:p.disposition,justification:p.reason,sourceText:p.sourceText}));
       const errors=judged.filter(p=>p.status==='FAIL');
       const applicable=judged.some(p=>p.applicability==='applicable');
       if(errors.length)result=failed(errors.flatMap(p=>p.problems),errors.some(p=>p.failureKind==='violation')?'violation':'incomplete-review',{parts:judged,applicability:applicable?'applicable':undefined});
       else{
         const kind=applicable?'applicable':judged.every(p=>p.applicability==='non-guidance')?'non-guidance':'not-applicable';
         result={status:'OK',applicability:kind,parts:judged,problems:[]};
         if(kind==='applicable'){
           applicability.verifiedApplicableUnits++;
           for(const part of judged)if(part.applicability==='applicable')for(const r of part.requirements||[]){
             if(r.status!=='OK')continue;
             for(const id of r.featureIds)coveredFeatures.add(id);
             if(r.mode==='behavior')for(const id of r.scenarioIds)coveredScenarios.add(id);
           }
         }else if(kind==='non-guidance')applicability.nonGuidanceUnits++;
         else applicability.notApplicableUnits++;
       }
     }
   }
   counts[result.status]++;
   if(result.status==='FAIL')applicability.failedUnits++;
   const record={unitId:unit.id,topic:unit.topic,kind:unit.kind,url:unit.url,heading:unit.heading,lineStart:unit.lineStart??null,lineEnd:unit.lineEnd??null,sourceSha256:unit.sourceSha256,reviewer:d?.reviewer??null,...result};
   records.push(record);
   if(record.status==='FAIL')issues.push(record);
 }
 const captures=[...i.frames.values()].map(f=>({id:f.id,status:f.complete?'OK':'FAIL',...(f.complete?{}:{reason:f.reason||'Incomplete runtime capture'})}));
 const missingCaptures=plan.views.filter(v=>!i.frames.get('view:'+v.id)?.complete).map(v=>v.id);
 const missingTraces=(plan.scenarios||[]).filter(s=>!verifiedTrace(plan,i.prepared.evidence,s.id,i.frames)).map(s=>s.id);
 const missingFeatures=[...i.features.values()].filter(f=>f.state==='present'&&!coveredFeatures.has(f.id)).map(f=>f.id);
 const unreviewedScenarios=(plan.scenarios||[]).filter(s=>!coveredScenarios.has(s.id)).map(s=>s.id);
 const omittedFeatures=[...i.features.values()].filter(f=>f.state==='outside-scope').map(f=>f.id);
 const automatic=baseReport?.automaticVerdict??baseReport?.verdict;
 const auto=automatic==='OK'?'OK':'FAIL';
 const gateFailures=[];
 const gate=(failureKind,reason,extra={})=>gateFailures.push({status:'FAIL',failureKind,reason,problems:[reason],...extra});
 if(auto==='FAIL')gate('automatic-checks',baseReport?.automaticReason||baseReport?.reason||'Automatic checks were missing or failed',{details:baseReport?.reasons||[]});
 if(!applicability.verifiedApplicableUnits)gate('no-applicable-checks','No applicable HIG requirement was successfully verified; exclusions alone cannot produce OK');
 for(const id of missingCaptures)gate('missing-evidence','Required screenshot and DOM capture is missing or invalid: '+id,{view:id});
 for(const id of missingTraces)gate('action-failed','Required real action trace was not verified: '+id,{scenario:id});
 for(const id of missingFeatures)gate('incomplete-review','No applicable HIG requirement was successfully verified for present feature: '+id,{featureId:id});
 for(const id of unreviewedScenarios)gate('incomplete-review','No applicable behavioral HIG requirement verified this planned scenario: '+id,{scenario:id});
 for(const id of omittedFeatures)gate('excluded-scope','Feature excluded from full HIG verification: '+id,{featureId:id});
 const verdict=counts.FAIL||gateFailures.length?'FAIL':'OK';
 const reasons=[...gateFailures,...issues.map(r=>({status:'FAIL',unitId:r.unitId,topic:r.topic,url:r.url,reason:r.reason,failureKind:r.failureKind}))];
 const reason=verdict==='OK'?'All source units, applicable requirements, and required runtime checks are verified':counts.FAIL+' failed source unit(s), '+gateFailures.length+' failed coverage gate(s): '+(reasons[0]?.reason||'Verification failed');
 const report={version:2,verdict,reason,reasons,scope:plan.scope,platform:plan.platform,binding:i.binding,scopeLimit:'All synchronized HIG source units are accounted for. Agent visual interpretation and applicability are not independently guaranteed by software. This is not Apple certification.',automaticVerdict:auto,automaticCounts:baseReport?.counts??null,corpus:i.corpus.counts,counts,applicability,coverage:{submittedUnits:decisions.size,totalUnits:i.corpus.units.length,unreviewedUnits:applicability.unreviewedUnits,failedUnits:counts.FAIL,allUnitsDisposed:applicability.unreviewedUnits===0,verifiedApplicableUnits:applicability.verifiedApplicableUnits},gateFailures,captures,missingCaptures,missingTraces,missingFeatures,unreviewedScenarios,omittedFeatures,reviewFiles:files,unresolvedSourceLinks:i.corpus.unresolvedLinks,records};
 const path=resolve(out||join(dir,'full-report.json'));await mkdir(dirname(path),{recursive:true,mode:0o700});await writeJSON(path,report);
 const ordered=[...gateFailures,...issues.filter(r=>r.failureKind==='violation'),...issues.filter(r=>r.failureKind!=='violation')];
 return {reportPath:path,verdict,reason,reasons:reasons.slice(0,30),scope:plan.scope,scopeLimit:report.scopeLimit,binding:i.binding,automaticVerdict:auto,corpus:report.corpus,counts,applicability,coverage:report.coverage,gateFailures,missingCaptures,missingTraces,findings:ordered.slice(0,30),totalFindings:ordered.length,report};
}
