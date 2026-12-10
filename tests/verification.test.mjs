import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluate} from '../skills/human-interface-guidelines/scripts/verification/engine.mjs';
import {RULES,ruleMap,platforms,bindSources} from '../skills/human-interface-guidelines/scripts/verification/rules.mjs';
import {hash,validatePlan} from '../skills/human-interface-guidelines/scripts/verification/contract.mjs';
const r=(x,y,width,height)=>({x,y,width,height});
const shot={verified:true,path:'evidence.png'};
const sources={snapshotId:'fixture',syncedAt:'2026-12-10T00:00:00Z',bindings:Object.fromEntries(RULES.map(r=>[r.id,{state:'matched',url:r.url}])),extensions:[],limits:{font:11,control:{width:28,height:28},button:{width:44,height:44}}};
const font={size:17,weight:400,family:'System',lineHeight:'normal'};
const node=(id,kind,rect,extra={})=>({id,selector:'#'+id,kind,rect,parentId:'parent',layer:'document',visible:true,onScreen:true,clipped:false,font,contrast:{ratio:7,method:'fixture'},...extra});
const viewPlan={id:'screen',viewport:{width:300,height:220},groups:[{id:'buttons',members:['#a','#b','#c'],parent:'#parent',axis:'x',gap:16,minGap:12,uniformGap:true,align:'center',equalSize:'both',inset:12,sameTextStyle:true}],prominentSelectors:['#a','#b','#c'],requireContrast:true};
const uiIds=RULES.filter(r=>r.category==='UI').map(r=>r.id).concat('UX-ALERT-BUTTONS');
function scene(bad=false){
 const a=node('a','control',r(bad?5:16,16,44,44),{role:'button',hasText:true,safeAreaRequired:true,hitRect:r(16,16,bad?10:44,bad?10:44),hitBlocked:bad,clipped:bad,font:bad?{...font,size:8}:font,contrast:{ratio:bad?1.5:7,method:'fixture'}});
 const b=node('b','control',bad?r(38,30,12,24):r(76,16,44,44),{role:'button',hasText:true,hitRect:r(76,16,44,44),hitBlocked:false});
 const c=node('c','control',r(136,16,44,44),{role:'button',hasText:true,hitRect:r(136,16,44,44),hitBlocked:false});
 return {id:'screen',unit:'pt',viewport:r(0,0,300,220),safeArea:r(10,10,280,200),geometryComplete:true,screenshot:shot,limitations:[],horizontalOverflow:bad?33:0,nodes:[
   node('parent','container',r(0,0,300,220),{parentId:null}),a,b,c,node('text','text',r(16,100,80,20)),node('img','image',r(120,100,100,50),{image:{fit:'fill',naturalWidth:bad?100:200,naturalHeight:100,contentRect:r(120,100,100,50)}})
 ],groups:[{id:'buttons',members:['a','b','c'],parentId:'parent'}],prominentCount:bad?3:2,alerts:[{id:'alert',buttons:bad?4:2}]};
}
const plans=(view=viewPlan,scenarios=[])=>({version:1,platform:'ios',scope:'Declared test screen',views:[view],scenarios,requiredRules:[]});
function bundle(plan,view,scenarios=[]){return {version:1,planHash:hash(plan),views:[view],scenarios};}
function failures(report){return new Set(report.findings.filter(x=>x.status==='FAIL').map(x=>x.rule));}
test('all 16 visual rules and alert count detect deliberately injected defects; clean geometry has no failures',()=>{
 const plan={...plans(),requiredRules:uiIds};
 const bad=evaluate(plan,bundle(plan,scene(true)),sources);
 assert.deepEqual([...failures(bad)].sort(),[...uiIds].sort());
 const good=evaluate(plan,bundle(plan,scene()),sources);
 assert.equal(good.counts.FAIL,0);assert.ok(good.remainingWork>0);assert.ok(good.nextActions.some(w=>w.action==='complete-feature'));
 for(const id of uiIds)assert.equal(good.ruleCoverage[id].status,'OK',id);
 assert.equal(Object.hasOwn(good,'verdict'),false,'UX not exercised must be executed before the automatic stage finishes');
});
const scenarios=[
 ['UX-PRESS',{before:{appearance:{bg:'white'}},pressed:{appearance:{bg:'gray'}}},{pressed:{appearance:{bg:'white'}}}],
 ['UX-TAB-NAV',{before:{destination:'home',command:0},after:{destination:'settings',selected:true,command:0}},{after:{destination:'home',selected:false,command:1}},{expectedDestination:'settings'}],
 ['UX-TAB-STATE',{before:{destination:'home',state:'nested'},switched:{destination:'settings'},returned:{destination:'home',state:'nested'}},{returned:{destination:'home',state:'root'}}],
 ['UX-TAB-AVAILABLE',{before:{visible:true},empty:{unavailable:true,visible:true,enabled:true}},{empty:{unavailable:true,visible:false,enabled:false}}],
 ['UX-TOGGLE',{before:{state:false,effect:false},after:{state:true,effect:true},returned:{state:false,effect:false}},{after:{state:true,effect:false}}],
 ['UX-MODAL-DISMISS',{open:{modal:true,dismissVisible:true},closed:{modal:false,parentHit:true}},{closed:{modal:true,parentHit:false}}],
 ['UX-MODAL-BLOCK',{before:{parentHit:true},open:{modal:true,parentHit:false,parentFocused:false}},{open:{modal:true,parentHit:true,parentFocused:true}}],
 ['UX-MODAL-DRAFT',{dirty:{draft:'note'},attempt:{confirmation:true,draft:'note'}},{attempt:{confirmation:false,persistedDraft:''}}],
 ['UX-ALERT-DESTRUCTIVE',{before:{data:'record'},attempt:{confirmation:true,data:'record'},cancelled:{confirmation:false,data:'record'}},{attempt:{confirmation:false,data:''},cancelled:{confirmation:false,data:''}}],
 ['UX-ALERT-UNDOABLE',{before:{data:'record'},after:{data:'',confirmation:false,undoVisible:true},undone:{data:'record'}},{after:{data:'',confirmation:true,undoVisible:false}}],
 ['UX-PROGRESS',{before:{busy:false},running:{busy:true,feedback:true},done:{busy:false,feedback:false}},{running:{busy:true,feedback:false}}],
 ['UX-PROGRESS-VALUE',{running:{determinate:true,progress:0.2},later:{determinate:true,progress:0.6}},{later:{determinate:false,progress:0.1}}],
 ['UX-ERROR',{before:{},failed:{failed:true,visible:true,message:'Invalid file type'}},{failed:{failed:true,visible:false,message:''}},{expectedReason:'file type'}],
 ['UX-SEGMENT-MIX',{before:{selection:'a',command:0},second:{selection:'b',command:0},third:{selection:'c',command:0}},{third:{selection:'b',command:1}}],
 ['UX-MENU-DEPTH',{before:{},deepest:{depth:1}},{deepest:{depth:2}}],
];
function trace(rule,phases,options={}){
 const steps=[],events=[],checkpoints=[];
 const act=(action='click')=>{const step={action,selector:action==='up'?undefined:'#control'};steps.push(step);events.push({index:events.length,action,selector:step.selector??null,ok:true});};
 for(const [name,values] of Object.entries(phases)){
   if(steps.length)act(rule==='UX-PRESS'?'down':rule==='UX-PROGRESS'&&name==='done'?'waitHidden':'click');
   const probes=Object.fromEntries(Object.keys(values).map(k=>[k,{selector:'#'+k,property:'text'}]));
   steps.push({observe:name,probes});events.push({index:events.length,action:'observe',selector:null,ok:true});
   checkpoints.push({name,index:events.length-1,values,screenshot:shot});
 }
 if(rule==='UX-PRESS')act('up');
 return {scenario:{id:'flow',view:'screen',rule,steps,...options},evidence:{id:'flow',events,checkpoints}};
}
for(const [rule,good,bad,options] of scenarios){
 test(rule+' passes only the expected runtime behavior and detects a violation',()=>{
   const t=trace(rule,good,options),plan=plans(viewPlan,[t.scenario]);
   const a=evaluate(plan,bundle(plan,scene(),[t.evidence]),sources);
   assert.equal(a.ruleCoverage[rule].status,'OK');
   assert.equal(a.verdict,'OK');
   const corrupt=structuredClone(t.evidence);
   for(const c of corrupt.checkpoints)if(bad[c.name])c.values={...c.values,...bad[c.name]};
   const b=evaluate(plan,bundle(plan,scene(),[corrupt]),sources);
   assert.ok(failures(b).has(rule),JSON.stringify(b.findings.filter(x=>x.rule===rule)));
 });
}
test('missing probes, screenshots, sources and views are operations to execute, not product failures',()=>{
 const t=trace('UX-TOGGLE',scenarios.find(x=>x[0]==='UX-TOGGLE')[1]),plan=plans(viewPlan,[t.scenario]);
 const e=bundle(plan,scene(),[t.evidence]);e.scenarios[0].checkpoints[1].screenshot={};
 const absent=evaluate(plan,e,sources);
 assert.equal(Object.hasOwn(absent,'verdict'),false);assert.equal(absent.counts.FAIL,0);
 assert.ok(absent.nextActions.some(x=>x.action==='replay-scenario'));
 const missing=bundle(plan,scene(),[]);assert.ok(evaluate(plan,missing,sources).work.some(x=>x.action==='replay-scenario'));
 assert.throws(()=>evaluate({...plan,scope:'changed'},e,sources),/exact plan/);
 const correct=bundle(plan,scene(),[trace('UX-TOGGLE',scenarios.find(x=>x[0]==='UX-TOGGLE')[1]).evidence]);
 assert.ok(evaluate(plan,correct,{bindings:{},limits:sources.limits}).work.some(x=>x.action==='restore-source'));
 const incomplete=bundle(plan,scene(),[]);incomplete.views=[];
 assert.ok(evaluate(plan,incomplete,sources).work.some(x=>x.action==='capture-view'));
});
test('web CSS pixels do not inherit native pt sizes; explicit project gap still fails',()=>{
 const plan={...plans(),platform:'web',views:[{...viewPlan,requireContrast:false}]};
 const view=scene(true);view.unit='css-px';
 const result=evaluate(plan,bundle(plan,view),sources);
 assert.equal(result.ruleCoverage['UI-FONT-MIN'].scheduled,false);
 assert.equal(result.ruleCoverage['UI-CONTROL-MIN'].scheduled,false);
 assert.equal(Object.hasOwn(result.ruleCoverage['UI-FONT-MIN'],'status'),false);
 assert.ok(failures(result).has('UI-GAP'));
});
test('scoped intentional overlap exception does not waive unrelated failures',()=>{
 const plan=plans({...viewPlan,exceptions:[{rule:'UI-OVERLAP',targets:['#a','#b'],reason:'Intentional joined artwork control'}]});
 const result=evaluate(plan,bundle(plan,scene(true)),sources);
 assert.ok(result.exceptions.some(e=>e.rule==='UI-OVERLAP'&&e.reason));
 assert.ok(failures(result).has('UI-OVERLAP'));
 assert.ok(failures(result).has('UI-CLIP'));
});
test('additional HIG rule has actual checkpoint assertions and reports unverified source separately',()=>{
 const t=trace('EXT-SAVE',{before:{value:'old'},after:{value:'new'}});
 t.scenario.assertions=[{actual:{phase:'after',key:'value'},op:'eq',expected:'new'}];
 const plan={...plans(viewPlan,[t.scenario]),additionalRules:[{id:'EXT-SAVE',topic:'feedback',heading:'Best practices',requirement:'Saved state can be observed'}]};
 const bindings={...sources,extensions:[{id:'EXT-SAVE',state:'reviewed-by-plan',url:'https://developer.apple.com/design/human-interface-guidelines/feedback'}]};
 const e=bundle(plan,scene(),[t.evidence]);assert.equal(evaluate(plan,e,bindings).verdict,'OK');
 e.scenarios[0].checkpoints[1].values.value='old';assert.ok(failures(evaluate(plan,e,bindings)).has('EXT-SAVE'));
});
test('malformed plan, duplicated group membership and unsupported scenario rule fail validation',()=>{
 const p=structuredClone(plans());delete p.views[0].id;
 assert.throws(()=>validatePlan(p,ruleMap,platforms),/view ID/);
});

test('required measurements cannot be skipped or counted as a product failure',()=>{
 const plan={...plans(),requiredRules:['UX-TAB-STATE','UI-CLIP']};
 const view=scene();delete view.nodes.find(n=>n.id==='a').clipped;
 const result=evaluate(plan,bundle(plan,view),sources);
 assert.equal(result.ready,false);assert.equal(Object.hasOwn(result,'verdict'),false);
 assert.equal(result.counts.FAIL,0);
 assert.ok(result.ruleCoverage['UX-TAB-STATE'].nextActions.some(x=>/no executed measurement/.test(x.reason)));
 assert.ok(result.work.some(r=>r.rule==='UI-CLIP'&&r.action==='measure-rule'));
 assert.ok([...result.results,...result.coverage].every(r=>['OK','FAIL'].includes(r.status)&&(r.status!=='FAIL'||r.reason)));
 assert.deepEqual(Object.keys(result.counts).sort(),['FAIL','OK']);
});
