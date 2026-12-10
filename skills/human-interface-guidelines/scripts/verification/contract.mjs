import { createHash } from 'node:crypto';
export const finite=x=>typeof x==='number'&&Number.isFinite(x);
export const rectValid=r=>r&&['x','y','width','height'].every(k=>finite(r[k]))&&r.width>=0&&r.height>=0;
export const own=(o,k)=>o!=null&&Object.hasOwn(o,k);
export const stable=value=>JSON.stringify(value,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
export const hash=value=>createHash('sha256').update(typeof value==='string'||Buffer.isBuffer(value)?value:stable(value)).digest('hex');
const id=/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/;
export function validatePlan(plan,ruleMap,platforms){
 if(!plan||plan.version!==1||!platforms.includes(plan.platform))throw Error('Plan requires version:1 and a supported platform');
 if(typeof plan.scope!=='string'||!plan.scope.trim())throw Error('Plan requires an explicit scope');
 if(!Array.isArray(plan.views)||!plan.views.length)throw Error('Plan requires at least one view');
 const ids=new Set(),scenarios=new Set();
 for(const v of plan.views){
   if(typeof v.id!=='string'||!id.test(v.id)||ids.has(v.id))throw Error('Invalid or duplicate view ID: '+v.id);
   ids.add(v.id);
   if(v.viewport&&(!finite(v.viewport.width)||!finite(v.viewport.height)||v.viewport.width<=0||v.viewport.height<=0))throw Error('Invalid viewport: '+v.id);
   const groupIds=new Set();
   for(const g of v.groups||[]){
     if(typeof g.id!=='string'||!id.test(g.id)||groupIds.has(g.id)||!['x','y'].includes(g.axis))throw Error('Invalid or duplicate group: '+g.id);
     groupIds.add(g.id);
     if(!Array.isArray(g.members)||g.members.length<2||g.members.some(x=>typeof x!=='string')||new Set(g.members).size!==g.members.length)throw Error('Group needs distinct members: '+g.id);
     for(const k of ['gap','minGap','inset','tolerance'])if(own(g,k)&&(!finite(g[k])||g[k]<0))throw Error('Invalid group '+k);
     if(own(g,'align')&&!['start','center','end'].includes(g.align))throw Error('Invalid alignment');
     if(own(g,'equalSize')&&!['width','height','both'].includes(g.equalSize))throw Error('Invalid equalSize');
   }
   for(const e of v.exceptions||[])if(!ruleMap.has(e.rule)||!Array.isArray(e.targets)||!e.targets.length||e.targets.some(x=>typeof x!=='string')||typeof e.reason!=='string'||!e.reason.trim())throw Error('Exceptions require a rule, exact targets and reason');
 }
 const ext=new Map();
 for(const x of plan.additionalRules||[]){
   if(typeof x.id!=='string'||!id.test(x.id)||ruleMap.has(x.id)||ext.has(x.id)||!x.topic||!x.heading||!x.requirement)throw Error('Additional rule needs unique ID, HIG topic, heading, requirement');
   ext.set(x.id,x);
 }
 for(const s of plan.scenarios||[]){
   if(typeof s.id!=='string'||!id.test(s.id)||scenarios.has(s.id)||!ids.has(s.view)||(!ruleMap.has(s.rule)&&!ext.has(s.rule)))throw Error('Invalid scenario '+s.id);
   if(!Array.isArray(s.steps)||!s.steps.length)throw Error('Scenario needs steps: '+s.id);
   const names=new Set();
   for(const step of s.steps){
     if(step.observe){
       if(!id.test(step.observe)||names.has(step.observe)||!step.probes||typeof step.probes!=='object')throw Error('Invalid checkpoint in '+s.id);
       names.add(step.observe);
     }else if(!['click','clickAt','fill','press','hover','down','up','scroll','waitVisible','waitHidden'].includes(step.action))throw Error('Unsupported action in '+s.id);
   }
   if(!names.size||!s.steps.some(x=>['click','clickAt','fill','press','down','up','scroll'].includes(x.action)))throw Error('Scenario must include observed checkpoints and real actions: '+s.id);
   for(const step of s.steps)if(step.action==='clickAt'&&(!finite(step.x)||!finite(step.y)||step.x<0||step.y<0||step.selector))throw Error('Coordinate click requires finite nonnegative x/y without selector');
   if(ext.has(s.rule)&&(!Array.isArray(s.assertions)||!s.assertions.length))throw Error('Additional rules require assertions');
   scenarios.add(s.id);
 }
 for(const r of plan.requiredRules||[])if(!ruleMap.has(r)&&!ext.has(r))throw Error('Unknown required rule: '+r);
 if(own(plan,'higSnapshotId')&&(typeof plan.higSnapshotId!=='string'||!plan.higSnapshotId))throw Error('Invalid HIG snapshot ID');
 return plan;
}
export function validateEvidence(plan,evidence){
 if(!evidence||evidence.version!==1||evidence.planHash!==hash(plan))throw Error('Evidence is missing or was not captured against this exact plan');
 if(!Array.isArray(evidence.views)||!Array.isArray(evidence.scenarios))throw Error('Evidence requires views and scenarios');
 for(const collection of [evidence.views,evidence.scenarios])if(new Set(collection.map(x=>x.id)).size!==collection.length)throw Error('Duplicate evidence IDs');
 for(const v of evidence.views){
   if(!plan.views.some(p=>p.id===v.id))throw Error('Unexpected evidence view: '+v.id);
   if(v.error)continue;
   if(!['css-px','pt','px','dp'].includes(v.unit)||!rectValid(v.viewport)||!Array.isArray(v.nodes)||!Array.isArray(v.groups))throw Error('Invalid view observation: '+v.id);
   const nodes=new Map();
   for(const n of v.nodes){if(typeof n.id!=='string'||nodes.has(n.id)||!rectValid(n.rect))throw Error('Invalid node in '+v.id);nodes.set(n.id,n);}
   for(const n of v.nodes){if(n.parentId!=null&&!nodes.has(n.parentId))throw Error('Missing parent for '+n.id);const seen=new Set([n.id]);let p=n.parentId;while(p!=null){if(seen.has(p))throw Error('Cyclic parent chain');seen.add(p);p=nodes.get(p)?.parentId;}}
 }
 for(const s of evidence.scenarios)if(!plan.scenarios?.some(p=>p.id===s.id))throw Error('Unexpected scenario evidence: '+s.id);
 return evidence;
}
