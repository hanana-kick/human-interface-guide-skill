import { readFile,writeFile,mkdir,readdir } from 'node:fs/promises';
import { resolve,join,dirname } from 'node:path';
import { hash,rectValid,own,stable,validatePlan } from './contract.mjs';
import { platforms,ruleMap } from './rules.mjs';
import { buildCorpus,materializeUnits } from './corpus.mjs';
import { loadVerifiedEvidence,frameIndex,verifiedTrace } from './evidence.mjs';

const json=async p=>JSON.parse(await readFile(p,'utf8'));
const same=(a,b)=>stable(a)===stable(b);
const words=v=>typeof v==='string'&&v.trim().length>0;
const verdicts=new Set(['PASS','FAIL','INCONCLUSIVE']);
const dispositions=new Set(['APPLICABLE','NOT_APPLICABLE','NON_GUIDANCE','INCONCLUSIVE']);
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
function checkObservation(obs,i){
 const f=i.frames.get(obs?.captureId),v=obs?.visual,d=obs?.dom,problems=[];
 if(!f)return {status:'INCONCLUSIVE',problems:['Unknown runtime capture']};
 if(!f.visualValid||!v||v.screenshotSha256!==f.screenshot.sha256||v.inspected!==true||!words(v.observation)||!verdicts.has(v.status)||!validRegion(v.region,f.screenshot.pixelSize))problems.push('Missing screenshot inspection, valid region, or matching screenshot hash');
 if(!f.treeValid||!d||d.treeSha256!==f.treeSha256||d.inspected!==true||!words(d.observation)||!verdicts.has(d.status)||!Array.isArray(d.facts)||!d.facts.length)problems.push('Missing DOM inspection, factual node references, or matching tree hash');
 else for(const fact of d.facts){
   const node=f.treeMap.get(fact.nodeId),observed=node&&readFact(node,fact.path);
   if(!observed?.found||!own(fact,'value')||!same(observed.value,fact.value))problems.push('DOM fact does not match actual capture: '+fact.nodeId+' / '+fact.path);
 }
 if(problems.length)return {status:'INCONCLUSIVE',problems,frame:f};
 if(v.status==='FAIL'||d.status==='FAIL')return {status:'FAIL',problems:[],frame:f};
 if(v.status!=='PASS'||d.status!=='PASS'||!f.complete)return {status:'INCONCLUSIVE',problems:[f.reason||'Unresolved visual/DOM judgment'],frame:f};
 return {status:'PASS',problems:[],frame:f};
}
function checkExclusion(part,i){
 if(!words(part.reason))return 'Missing explicit exclusion reason';
 const b=part.basis;
 if(part.disposition==='NON_GUIDANCE'){
   if(!['structural','descriptive','decorative','reference-only'].includes(b?.kind))return 'Non-guidance requires an explicit classification';
   return null;
 }
 if(!b)return 'Missing applicability basis';
 if(b.kind==='platform'){
   if(!Array.isArray(b.platforms)||!b.platforms.length||b.platforms.some(p=>!platforms.includes(p))||b.platforms.includes(i.plan.platform))return 'Platform exclusion must identify the actual differing platforms';
   return null;
 }
 if(b.kind==='feature-absent'||b.kind==='outside-scope'){
   const expected=b.kind==='feature-absent'?'absent':'outside-scope';
   if(!Array.isArray(b.featureIds)||!b.featureIds.length||b.featureIds.some(id=>i.features.get(id)?.state!==expected))return 'Exclusion must refer to a declared absent or excluded feature';
   return null;
 }
 return 'Unknown applicability basis';
}
function sourceVisual(part,unit){
 if(unit.kind!=='source-media')return true;
 const item=part.sourceMedia;
 return !!(item&&item.inspected===true&&words(item.observation)&&words(item.url)&&unit.asset.variants?.some(v=>v.url===item.url));
}
function judgePart(part,unit,i){
 if(!dispositions.has(part.disposition))return {status:'INCONCLUSIVE',problems:['Missing disposition']};
 if(part.disposition==='INCONCLUSIVE')return {status:'INCONCLUSIVE',problems:[part.reason||'Reviewer marked source as unresolved']};
 if(['NOT_APPLICABLE','NON_GUIDANCE'].includes(part.disposition)){
   const invalid=checkExclusion(part,i);
   if(invalid)return {status:'INCONCLUSIVE',problems:[invalid]};
   if(unit.kind==='unavailable-source'&&part.disposition==='NON_GUIDANCE')return {status:'INCONCLUSIVE',problems:['Unavailable source cannot be classified as non-guidance without its contents']};
   if(unit.kind==='source-media'&&part.disposition==='NON_GUIDANCE'&&unit.asset.locations?.some(l=>l.relation==='body')&&!sourceVisual(part,unit))return {status:'INCONCLUSIVE',problems:['Body illustration must be inspected before declaring it decorative/non-guidance']};
   return {status:part.disposition,problems:[]};
 }
 if(unit.kind==='unavailable-source')return {status:'INCONCLUSIVE',problems:['Official source is unavailable']};
 if(!words(part.reason)||!Array.isArray(part.requirements)||!part.requirements.length)return {status:'INCONCLUSIVE',problems:['Applicable source requires interpretation and independent requirements']};
 if(!sourceVisual(part,unit))return {status:'INCONCLUSIVE',problems:['Applicable source illustration/video has not been inspected using an original indexed URL']};
 const requirements=[];
 for(const r of part.requirements){
   const problems=[];
   if(!words(r.requirement)||!['structure','behavior','external'].includes(r.mode)||!Array.isArray(r.featureIds)||!r.featureIds.length||r.featureIds.some(id=>i.features.get(id)?.state!=='present')){
     requirements.push({status:'INCONCLUSIVE',requirement:r.requirement,problems:['Requirement needs concrete interpretation, mode, and present feature IDs']});continue;
   }
   if(r.mode==='external'){
     requirements.push({status:'INCONCLUSIVE',requirement:r.requirement,problems:['This requirement cannot be fully established from the supplied visual/DOM/action evidence: '+(r.reason||'additional runtime/system evidence required')]});continue;
   }
   const obs=Array.isArray(r.observations)?r.observations:[];
   const ids=new Set();
   if(!obs.length||obs.some(o=>!words(o.captureId)||ids.has(o.captureId)||(ids.add(o.captureId),false))){
     requirements.push({status:'INCONCLUSIVE',requirement:r.requirement,problems:['Missing or duplicate observation captures']});continue;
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
       if(!t){problems.push('Missing or incomplete real action trace: '+scenarioId);continue;}
       for(const checkpoint of t.points)if(!ids.has(checkpoint.frame))problems.push('Missing visual/DOM review of interaction checkpoint '+checkpoint.frame);
     }
   }
   const status=evaluations.some(a=>a.status==='FAIL')?'FAIL':problems.length||evaluations.some(a=>a.status!=='PASS')?'INCONCLUSIVE':'PASS';
   requirements.push({status,requirement:r.requirement,mode:r.mode,featureIds:r.featureIds,problems,observations:obs,scenarioIds:r.scenarioIds||[]});
 }
 const status=requirements.some(r=>r.status==='FAIL')?'FAIL':requirements.some(r=>r.status==='INCONCLUSIVE')?'INCONCLUSIVE':'PASS';
 return {status,requirements,problems:requirements.flatMap(r=>r.problems)};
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
 const submitted=await materializeUnits(i.corpus,i.corpus.units.filter(u=>decisions.has(u.id)),{context:0});
 const byId=new Map(submitted.map(u=>[u.id,u]));
 const records=[],counts={PASS:0,FAIL:0,INCONCLUSIVE:0,NOT_APPLICABLE:0,NON_GUIDANCE:0,PENDING:0};
 const issues=[];
 for(const unit of i.corpus.units){
   const d=decisions.get(unit.id);
   let result;
   if(!d)result={status:'PENDING',problems:['No review disposition submitted']};
   else{
     const {parts,error}=partsFor(d,byId.get(unit.id));
     if(error)result={status:'INCONCLUSIVE',problems:[error]};
     else{
       const judged=parts.map(p=>({...judgePart(p,unit,i),disposition:p.disposition,reason:p.reason,sourceText:p.sourceText}));
       const states=judged.map(p=>p.status);
       const status=states.includes('FAIL')?'FAIL':states.includes('INCONCLUSIVE')?'INCONCLUSIVE':states.includes('PASS')?'PASS':states.every(s=>s==='NON_GUIDANCE')?'NON_GUIDANCE':'NOT_APPLICABLE';
       result={status,parts:judged,problems:judged.flatMap(p=>p.problems||[])};
     }
   }
   counts[result.status]++;
   const record={unitId:unit.id,topic:unit.topic,kind:unit.kind,url:unit.url,heading:unit.heading,lineStart:unit.lineStart??null,lineEnd:unit.lineEnd??null,sourceSha256:unit.sourceSha256,reviewer:d?.reviewer??null,...result};
   records.push(record);
   if(['FAIL','INCONCLUSIVE','PENDING'].includes(record.status))issues.push(record);
 }
 const captures=[...i.frames.values()].map(f=>({id:f.id,complete:f.complete,reason:f.reason}));
 const missingCaptures=plan.views.filter(v=>!i.frames.get('view:'+v.id)?.complete).map(v=>v.id);
 const missingTraces=(plan.scenarios||[]).filter(s=>!verifiedTrace(plan,i.prepared.evidence,s.id,i.frames)).map(s=>s.id);
 const auto=baseReport?.verdict??'INCONCLUSIVE';
 const verdict=auto==='FAIL'||counts.FAIL?'FAIL':auto!=='PASS'||counts.PENDING||counts.INCONCLUSIVE||missingCaptures.length||missingTraces.length||!counts.PASS?'INCONCLUSIVE':'PASS';
 const report={version:1,verdict,scope:plan.scope,platform:plan.platform,binding:i.binding,scopeLimit:'All synchronized HIG source units are accounted for, but verdict applies only to declared features/views/scenarios. Agent visual interpretation and applicability are not independently guaranteed by software. This is not Apple certification.',automaticVerdict:auto,automaticCounts:baseReport?.counts??null,corpus:i.corpus.counts,counts,coverage:{submittedUnits:decisions.size,totalUnits:i.corpus.units.length,pendingUnits:counts.PENDING,inconclusiveUnits:counts.INCONCLUSIVE,allUnitsDisposed:counts.PENDING===0},captures,missingCaptures,missingTraces,reviewFiles:files,unresolvedSourceLinks:i.corpus.unresolvedLinks,records};
 const path=resolve(out||join(dir,'full-report.json'));await mkdir(dirname(path),{recursive:true,mode:0o700});await writeJSON(path,report);
 const ordered=[...issues.filter(r=>r.status==='FAIL'),...issues.filter(r=>r.status==='INCONCLUSIVE'),...issues.filter(r=>r.status==='PENDING')];
 return {reportPath:path,verdict,scope:plan.scope,scopeLimit:report.scopeLimit,binding:i.binding,automaticVerdict:auto,corpus:report.corpus,counts,coverage:report.coverage,missingCaptures,missingTraces,findings:ordered.slice(0,30),totalFindings:issues.length,report};
}
