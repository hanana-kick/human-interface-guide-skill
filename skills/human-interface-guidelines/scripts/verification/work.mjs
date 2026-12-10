import {hash} from './contract.mjs';

const STEPS={
 'restore-source':['Read the complete official HIG section and its current conditions.','Repair the local source binding or synchronize the official corpus when explicitly needed; preserve all original requirements.'],
 'resolve-source-link':['Follow the official reference; inspect current official topic names, redirects and change history.','Restore the referenced guideline or establish an official replacement and rebuild the pinned corpus. Do not classify an unread source as non-guidance.'],
 'inspect-source':['Read the entire original source block and surrounding section.','Interpret each independent requirement and its actual applicability; inspect referenced original media on demand.','Collect both visual and structural evidence for applicable requirements and submit a complete bound review.'],
 'correct-review':['Open the original source and the actual referenced screenshot/DOM capture again.','Correct unsupported applicability, missing clauses, or evidence references; add concrete requirements and verify them.','Replace the invalid review entry, then run next again.'],
 'inspect-paired-evidence':['Open the actual image using the host vision tool and inspect the corresponding live structural tree independently.','If either is missing, recapture the same real state; use a suitable browser/native adapter or read-only runtime instrumentation.','Record the exact observations, measured values and expected requirement; do not substitute a guess or a reason-only failure.'],
 'capture-view':['Restore the running app and navigate to the declared screen and state.','Recapture the screenshot and matching DOM/view tree; if unstable, repeat the observation in the same state.','Use another supported runtime inspector or add a read-only observation adapter when the existing collector cannot see the relevant surface.'],
 'replay-scenario':['Restore a disposable test fixture to its declared initial state.','Inspect the actual target control, correct the selector or input route if necessary, and perform the actual action.','Capture paired before/after observations and real outcomes. For a genuinely missing, disabled or obstructed control, verify the observable negative behavior instead of reporting the automation error as a defect.'],
 'measure-rule':['Read the original criterion, locate the exact target in the screenshot and DOM, and obtain the missing measurement.','If the existing automatic rule cannot measure the surface, implement a read-only measurement adapter or a real equivalent check against the same requirement.','Resolve intent or legitimate exceptions using the original requirement; do not waive the check or weaken the frozen criterion.'],
 'complete-feature':['Inspect the actual product feature and enumerate its relevant screens, responsive states, and actions.','Add missing views or scenarios without removing existing scope, capture them, and verify the applicable HIG requirements.'],
 'review-scenario':['Read the actual action trace and all before/after screenshot and DOM captures.','Verify the HIG behavior in the source review and record the observed outcome against the requirement.'],
 'restore-scope':['Restore the omitted feature or state to the verification plan.','Do not classify existing functionality as absent or out of scope; capture and verify it.'],
 'repair-execution':['Fix the command, plan, runtime setup, source binding or missing artifact described in the reason.','Repeat the original verification step using the same product and scope.'],
};
const priority={'repair-execution':0,'restore-source':1,'resolve-source-link':1,'restore-scope':2,'complete-feature':3,'capture-view':4,'replay-scenario':5,'measure-rule':6,'inspect-paired-evidence':7,'correct-review':8,'review-scenario':9,'inspect-source':10};
export function workItem(action,reason,fields={}){
 if(!Object.hasOwn(STEPS,action))throw Error('Unknown verification work action: '+action);
 const item={action,reason:String(reason||'Required verification operation has not been performed'),...fields,steps:STEPS[action]};
 // Tasks are operations to execute, not verification results.
 delete item.status;delete item.verdict;
 return {id:'w-'+hash(item).slice(0,24),...item};
}
export function orderWork(items){
 return [...new Map(items.map(x=>[x.id,x])).values()].sort((a,b)=>(priority[a.action]??100)-(priority[b.action]??100));
}
export function workSummary(items,{limit=30}={}){
 const work=orderWork(items);
 return {ready:work.length===0,remainingWork:work.length,nextActions:work.slice(0,limit)};
}
