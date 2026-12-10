import {RULES,ruleMap,platforms} from './rules.mjs';
import {finite,rectValid,own,stable,hash,validatePlan,validateEvidence} from './contract.mjs';
import {workItem,orderWork,workSummary} from './work.mjs';

const NATIVE=new Set(['ios','ipados','macos','tvos','watchos','visionos']);
const TOL=1; // measurement tolerance in observation units, not an Apple spacing rule
const equal=(a,b)=>stable(a)===stable(b);
const right=r=>r.x+r.width,bottom=r=>r.y+r.height;
const intersection=(a,b)=>({width:Math.min(right(a),right(b))-Math.max(a.x,b.x),height:Math.min(bottom(a),bottom(b))-Math.max(a.y,b.y)});
const extent=(rs)=>({x:Math.min(...rs.map(r=>r.x)),y:Math.min(...rs.map(r=>r.y)),width:Math.max(...rs.map(right))-Math.min(...rs.map(r=>r.x)),height:Math.max(...rs.map(bottom))-Math.min(...rs.map(r=>r.y))});
const outside=(a,b,t=TOL)=>a.x<b.x-t||a.y<b.y-t||right(a)>right(b)+t||bottom(a)>bottom(b)+t;
const edge=(r,axis,align)=>{const x=axis==='x'?r.y:r.x,w=axis==='x'?r.height:r.width;return x+(align==='end'?w:align==='center'?w/2:0);};
const spread=values=>Math.max(...values)-Math.min(...values);
const bool=x=>typeof x==='boolean';
const actual=x=>x!==undefined&&x!==null;
const number=x=>typeof x==='string'&&x.trim()!==''?Number(x):x;
const uiIds=RULES.filter(r=>r.category==='UI').map(r=>r.id);
const staticUX=['UX-ALERT-BUTTONS'];

export function evaluate(plan,evidence,sources={bindings:{},extensions:[],limits:{}}){
 validatePlan(plan,ruleMap,platforms);validateEvidence(plan,evidence);
 const findings=[],results=[],coverage=[],exceptions=[],work=[];
 const extensions=new Map((plan.additionalRules||[]).map(r=>[r.id,r]));
 const sourceFor=id=>sources.bindings?.[id]||sources.extensions?.find(s=>s.id===id)||{state:'unavailable',url:ruleMap.get(id)?.url||('https://developer.apple.com/design/human-interface-guidelines/'+extensions.get(id)?.topic)};
 const ruleFor=id=>ruleMap.get(id)||{id,category:'UX',basis:'project-hig-interpretation',title:extensions.get(id)?.requirement};
 const finding=(id,status,where,message,measured,expected,targets=[],extra={})=>{
   const rule=ruleFor(id);
   const source=sourceFor(id);
   const record={rule:id,category:rule.category,basis:rule.basis,applicability:plan.platform==='web'||!NATIVE.has(plan.platform)?'cross-platform-adaptation':'apple-platform',status,where,message,measured,expected,targets,source,...extra};
   if(status==='FAIL'&&extra.failureKind&&extra.failureKind!=='violation'){
     const action=where.scenario?'replay-scenario':'measure-rule';
     const task=workItem(action,extra.reason||message,{rule:id,where,targets,measured,expected,source});
     work.push(task);return task;
   }
   results.push(record);
   if(!['OK','FAIL'].includes(status))throw Error('Non-binary verification status: '+status);
   if(status==='FAIL'){
     record.reason=extra.reason||message||'Verification requirement was not established';
     record.failureKind=extra.failureKind||'violation';
     findings.push(record);
   }
   return record;
 };
 function issue(v,p,id,status,message,measured,expected,targets=[],extra={}){
   const ex=(p.exceptions||[]).find(e=>e.rule===id&&targets.length&&equal([...e.targets].sort(),[...targets].sort()));
   // An exception is context for diagnosis, not an override of a failed check.
   // A legitimate exception must be represented by the correct applicability
   // and measurement contract before the test, not a waiver after failure.
   if(ex&&status==='FAIL'){
     exceptions.push({view:v.id,rule:id,targets,reason:'Exception note cannot waive a measured violation or incomplete test: '+ex.reason});
     extra={...extra,exceptionRequested:ex.reason};
   }
   return finding(id,status,{view:v.id,screenshot:v.screenshot?.path},message,measured,expected,targets,extra);
 }
 const check=(v,p,id,ok,message,m,e,t=[],extra={})=>issue(v,p,id,ok===true?'OK':'FAIL',message,m,e,t,ok==null?{...extra,failureKind:'missing-evidence',reason:'Required measurement or criterion is missing: '+message}:extra);
 for(const p of plan.views){
   const v=evidence.views.find(x=>x.id===p.id);
   if(!v||v.error){coverage.push({scope:'view',id:p.id,status:'FAIL',reason:v?.error||'Missing runtime view'});continue;}
   if(p.viewport&&(v.viewport.width!==p.viewport.width||v.viewport.height!==p.viewport.height))coverage.push({scope:'view',id:p.id,status:'FAIL',reason:'Captured viewport differs from plan'});
   if(!v.screenshot?.verified)coverage.push({scope:'view',id:p.id,status:'FAIL',reason:'Missing or invalid screenshot evidence'});
   if(!v.nodes.length||v.geometryComplete!==true)coverage.push({scope:'view',id:p.id,status:'FAIL',reason:'Rendered geometry capture incomplete'});
   for(const limitation of v.limitations||[])coverage.push({scope:'surface',id:p.id,status:'FAIL',reason:limitation});
   const byId=new Map(v.nodes.map(n=>[n.id,n]));
   const nodes=v.nodes.filter(n=>n.visible!==false&&n.rect.width>0&&n.rect.height>0&&n.onScreen!==false);
   const native=NATIVE.has(plan.platform),pt=v.unit==='pt';
   if(native&&!pt)coverage.push({scope:'units',id:p.id,status:'FAIL',reason:'Apple point thresholds require measured logical pt, not screen pixels'});
   const relevant=n=>['control','text','image'].includes(n.kind)&&n.decorative!==true;
   const controls=nodes.filter(n=>n.kind==='control');
   const texts=nodes.filter(n=>n.kind==='text'||(n.kind==='control'&&n.hasText));
   const target=n=>n.selector||n.id;
   const ancestor=(a,b)=>{let i=b.parentId;while(i!=null){if(i===a.id)return true;i=byId.get(i)?.parentId;}return false;};
   const boxes=n=>n.kind==='text'&&Array.isArray(n.textRects)&&n.textRects.length?n.textRects.filter(rectValid):[n.rect];
   let pairs=0;
   for(let i=0;i<nodes.length;i++){
     const a=nodes[i];if(!relevant(a)||a.layer==null)continue;
     for(let j=i+1;j<nodes.length;j++){
       const b=nodes[j];if(!relevant(b)||a.layer!==b.layer||ancestor(a,b)||ancestor(b,a))continue;
       if(a.kind==='image'||b.kind==='image')continue; // backgrounds and artwork need semantic review
       pairs++;
       let overlap=null;
       for(const x of boxes(a))for(const y of boxes(b)){const z=intersection(x,y);if(z.width>TOL&&z.height>TOL)overlap=z;}
       if(overlap)issue(v,p,'UI-OVERLAP','FAIL','Independent text/control regions intersect',overlap,{maxIntersection:0,unit:v.unit},[target(a),target(b)]);
     }
   }
   if(pairs&&!results.some(x=>x.rule==='UI-OVERLAP'&&x.where.view===v.id&&x.status==='FAIL'))finding('UI-OVERLAP','OK',{view:v.id},'No intersection among measured independent text/control pairs',{pairs},{maxIntersection:0});
   for(const n of nodes.filter(relevant)){
     const t=[target(n)];
     if(n.kind==='text'||n.kind==='control'){
       if(n.clipped===true&&n.truncation==='ellipsis')issue(v,p,'UI-CLIP','FAIL','Text is truncated; full content availability has not been verified',n.clipEvidence||true,'Intentional truncation with accessible full content',t,{failureKind:'missing-evidence'});
       else check(v,p,'UI-CLIP',bool(n.clipped)?!n.clipped:null,'Text or control clipped by a non-scroll clip region',n.clipEvidence||n.clipped,false,t);
     }
     if(n.kind==='control'&&n.enabled!==false){
       if(n.hitBlocked===true)issue(v,p,'UI-HIT-BLOCKED','FAIL','Control center is covered by another element',n.hitEvidence||true,false,t);
       else if(n.hitBlocked===false)check(v,p,'UI-HIT-BLOCKED',true,'Sampled control center is reachable',false,false,t);
     }
     if(n.kind==='image'&&n.image?.fit==='fill'&&rectValid(n.image.contentRect)&&n.image.naturalWidth>0&&n.image.naturalHeight>0&&n.image.contentRect.height>0){
       const natural=n.image.naturalWidth/n.image.naturalHeight,render=n.image.contentRect.width/n.image.contentRect.height;
       check(v,p,'UI-ASPECT',Math.abs(render/natural-1)<=0.02,'Artwork stretched relative to natural aspect ratio',{natural,render,relativeError:Math.abs(render/natural-1)},{maxRelativeError:0.02,toleranceKind:'measurement-policy'},t);
     }
     if(n.safeAreaRequired===true)check(v,p,'UI-SAFE-AREA',rectValid(v.safeArea)?!outside(n.rect,v.safeArea):null,'Content intersects measured unsafe region',n.rect,v.safeArea??'Measured safe area required',t);
   }
   if(finite(v.horizontalOverflow))check(v,p,'UI-OVERFLOW',p.allowHorizontalScroll===true||v.horizontalOverflow<=TOL,'Root horizontal overflow',v.horizontalOverflow,{max:TOL,unit:v.unit},['viewport']);
   else coverage.push({scope:'geometry',id:v.id,status:'FAIL',reason:'Root overflow not measured; native adapters may use explicit safe-area/containment observations'});
   for(const n of texts){
     const t=[target(n)],font=n.font||{};
     const min=native?(pt?sources.limits?.font:undefined):p.minFontSize;
     if(native||finite(p.minFontSize)){
       check(v,p,'UI-FONT-MIN',finite(min)&&finite(font.size)?font.size>=min:null,'Text size below applicable minimum',font.size??null,{min:min??null,unit:v.unit,kind:native?'Apple recommendation':'project contract'},t);
     }
     const ratio=n.contrast?.ratio;
     // HIG refers to WCAG. For web, use WCAG CSS-size conditions, not Apple pt numbers.
     const large=finite(font.size)&&finite(font.weight)&&(native?(pt&&(font.size>=18||font.weight>=700)):(v.unit==='css-px'&&(font.size>=24||(font.size>=18.6666666667&&font.weight>=700))));
     const minRatio=large?3:4.5;
     if(finite(ratio)&&finite(font.size)&&finite(font.weight))check(v,p,'UI-CONTRAST',ratio+1e-7>=minRatio,'Measured flat-color text contrast',ratio,{min:minRatio,method:n.contrast.method},t);
     else if(p.requireContrast===true)check(v,p,'UI-CONTRAST',null,'Contrast requires measured foreground/background, including rendered imagery or transparency',null,{min:minRatio},t);
   }
   for(const n of controls){
     const t=[target(n)],min=native?(pt?sources.limits?.control:null):p.minControlSize;
     if(native||p.minControlSize)check(v,p,'UI-CONTROL-MIN',min&&finite(min.width)&&finite(min.height)?n.rect.width>=min.width&&n.rect.height>=min.height:null,'Visible control below applicable minimum',n.rect,{...min,unit:v.unit,kind:native?'Apple recommendation':'project contract'},t);
     if(native&&n.role==='button'){
       const minHit=pt?sources.limits?.button:null;
       check(v,p,'UI-HIT-REGION',rectValid(n.hitRect)&&minHit?n.hitRect.width>=minHit.width&&n.hitRect.height>=minHit.height:null,'Button hit region below Apple recommendation (visual frame is not hit region)',n.hitRect??null,minHit??null,t);
     }
   }
   for(const g of p.groups||[]){
     const observed=v.groups.find(x=>x.id===g.id);
     const members=observed?.members?.map(id=>byId.get(id));
     const t=[g.id];
     if(!members||new Set(observed.members).size!==g.members.length||members.length!==g.members.length||members.some(n=>!n||n.visible===false||n.onScreen===false)){coverage.push({scope:'group',id:v.id+'/'+g.id,status:'FAIL',reason:'Not all declared elements were captured and visible'});continue;}
     const r=members.map(n=>n.rect),axis=g.axis,pos=axis==='x'?'x':'y',sz=axis==='x'?'width':'height',tol=g.tolerance??TOL;
     const sorted=[...r].sort((a,b)=>a[pos]-b[pos]);
     const gaps=sorted.slice(1).map((x,i)=>x[pos]-(sorted[i][pos]+sorted[i][sz]));
     if(finite(g.gap)||finite(g.minGap)||g.uniformGap===true){
       const ok=gaps.every(x=>(!finite(g.minGap)||x>=g.minGap-tol)&&(!finite(g.gap)||Math.abs(x-g.gap)<=tol))&&(!g.uniformGap||spread(gaps)<=tol);
       check(v,p,'UI-GAP',ok,'Related element spacing differs from declared layout contract',{gaps,unit:v.unit},{gap:g.gap,minGap:g.minGap,uniformGap:g.uniformGap??false,tolerance:tol},t);
     }
     if(g.align)check(v,p,'UI-ALIGN',spread(r.map(x=>edge(x,axis,g.align)))<=tol,'Related elements depart from the declared alignment axis',{edges:r.map(x=>edge(x,axis,g.align)),unit:v.unit},{align:g.align,tolerance:tol},t);
     if(finite(g.inset)||g.contain===true){
       const parent=byId.get(observed.parentId),inner=extent(r);
       const insets=parent?[inner.x-parent.rect.x,inner.y-parent.rect.y,right(parent.rect)-right(inner),bottom(parent.rect)-bottom(inner)]:null;
       check(v,p,'UI-INSET',insets?insets.every(x=>x>=(g.inset??0)-tol):null,'Child bounds violate declared container inset',{insets,unit:v.unit},{minimum:g.inset??0,tolerance:tol},t);
     }
     if(g.equalSize){const w=spread(r.map(x=>x.width)),h=spread(r.map(x=>x.height));check(v,p,'UI-EQUAL-SIZE',(g.equalSize==='height'||w<=tol)&&(g.equalSize==='width'||h<=tol),'Related controls differ in declared dimensions',{widthSpread:w,heightSpread:h},{axis:g.equalSize,tolerance:tol},t);}
     if(g.sameTextStyle===true){
       const fonts=members.map(n=>n.font);
       check(v,p,'UI-TYPE-STYLE',fonts.every(x=>x&&finite(x.size)&&finite(x.weight))?fonts.every(x=>equal(x,fonts[0])):null,'Same-role text uses inconsistent typography',fonts,'Identical declared typography properties',t);
     }
   }
   // No universal 8/16/24pt gap threshold. Unclassified touching independent
   // siblings are review candidates; joined segmented controls are excluded.
   for(const g of v.groups.filter(x=>x.inferred===true&&Array.isArray(x.members)&&['x','y'].includes(x.axis))){
     if((p.groups||[]).some(x=>v.groups.find(y=>y.id===x.id)?.members?.some(id=>g.members.includes(id))))continue;
     const ms=g.members.map(id=>byId.get(id)).filter(n=>n&&n.onScreen!==false&&n.visible!==false);
     if(ms.length<2)continue;
     const axis=g.axis,pos=axis==='x'?'x':'y',sz=axis==='x'?'width':'height',rs=ms.map(n=>n.rect).sort((a,b)=>a[pos]-b[pos]);
     const gaps=rs.slice(1).map((r,i)=>r[pos]-rs[i][pos]-rs[i][sz]);
     if(gaps.some(x=>x>=-TOL&&x<=TOL)||gaps.length>1&&spread(gaps)>TOL&&g.uniformExpected===true)
       issue(v,p,'UI-GAP','FAIL','Independent controls touch or have inconsistent spacing without an established layout contract',{gaps,unit:v.unit},'Project spacing or intentional joined group',ms.map(target),{failureKind:'unverified-intent'});
   }
   if(Array.isArray(p.prominentSelectors)){
     const matched=v.prominentCount;
     check(v,p,'UI-PROMINENCE',finite(matched)?matched<=2:null,'More than two prominent actions in the declared view',matched??null,{max:2},['prominent-actions']);
   }
   for(const a of v.alerts||[])check(v,p,'UX-ALERT-BUTTONS',finite(a.buttons)?a.buttons<=3:null,'Alert action button count',a.buttons??null,{max:3},[a.selector||a.id]);
   // Require declared review scope for view states; no screenshot-only clean bill.
   if(v.geometryComplete===true&&v.screenshot?.verified&&!coverage.some(c=>c.id===p.id&&c.status==='FAIL'))coverage.push({scope:'view',id:p.id,status:'OK',nodes:nodes.length,unit:v.unit});
 }
 // Behavioral rules operate on ordered runtime checkpoints, not the model's pass/fail labels.
 for(const s of plan.scenarios||[]){
   const e=evidence.scenarios.find(x=>x.id===s.id);
   const where={scenario:s.id,view:s.view};
   if(!e||e.error){finding(s.rule,'FAIL',where,e?.error||'Missing runtime scenario',null,'Executed actions and checkpoints',[],{failureKind:'missing-evidence'});continue;}
   if(!Array.isArray(e.events)||e.events.length!==s.steps.length||e.events.some((event,i)=>event.index!==i||event.ok!==true||event.action!==(s.steps[i].observe?'observe':s.steps[i].action)||(!s.steps[i].observe&&event.selector!==(s.steps[i].selector??null))||(event.action==='clickAt'&&(event.x!==s.steps[i].x||event.y!==s.steps[i].y)))){
     finding(s.rule,'FAIL',where,'Action trace does not match plan or an action failed',e.events,'Successful execution of planned steps',[],{failureKind:'action-failed'});continue;
   }
   const phase=new Map();let traceValid=true;
   for(let i=0;i<s.steps.length;i++){
     const step=s.steps[i];if(!step.observe)continue;
     const c=e.checkpoints?.find(x=>x.name===step.observe);
     if(!c||c.index!==i||!c.screenshot?.verified||Object.keys(step.probes).some(k=>!own(c.values,k)||c.probeErrors?.[k]))traceValid=false;
     else phase.set(step.observe,c);
   }
   if(!traceValid){finding(s.rule,'FAIL',where,'Checkpoint probes or screenshot evidence missing',null,'All planned checkpoints',[],{failureKind:'missing-evidence'});continue;}
   const val=(p,k)=>phase.get(p)?.values?.[k];
   const phases=(...names)=>names.every((x,i)=>phase.has(x)&&(!i||phase.get(x).index>phase.get(names[i-1]).index&&e.events.slice(phase.get(names[i-1]).index+1,phase.get(x).index).some(ev=>['click','clickAt','fill','press','down','up','scroll',...(['UX-PROGRESS','UX-PROGRESS-VALUE'].includes(s.rule)?['waitVisible','waitHidden']:[])].includes(ev.action))));
   let pass=null,message=ruleFor(s.rule).title;
   const all=(...values)=>values.every(actual);
   const b=(p,k)=>bool(val(p,k));
   switch(s.rule){
     case 'UX-PRESS':
       if(phases('before','pressed')&&e.events.slice(phase.get('before').index+1,phase.get('pressed').index).some(x=>x.action==='down')&&e.events.slice(phase.get('pressed').index+1).some(x=>x.action==='up')&&all(val('before','appearance'),val('pressed','appearance')))pass=!equal(val('before','appearance'),val('pressed','appearance'));break;
     case 'UX-TAB-NAV':
       if(phases('before','after')&&all(val('before','destination'),val('after','destination'),val('before','command'),val('after','command'),s.expectedDestination)&&b('after','selected'))pass=!equal(val('before','destination'),val('after','destination'))&&equal(val('after','destination'),s.expectedDestination)&&val('after','selected')&&equal(val('before','command'),val('after','command'));break;
     case 'UX-TAB-STATE':
       if(phases('before','switched','returned')&&all(val('before','destination'),val('switched','destination'),val('returned','destination'),val('before','state'),val('returned','state')))pass=!equal(val('before','destination'),val('switched','destination'))&&equal(val('before','destination'),val('returned','destination'))&&equal(val('before','state'),val('returned','state'));break;
     case 'UX-TAB-AVAILABLE':
       if(phases('before','empty')&&b('empty','unavailable')&&b('empty','visible')&&b('empty','enabled'))pass=val('empty','unavailable')&&val('empty','visible')&&val('empty','enabled');break;
     case 'UX-TOGGLE':
       if(phases('before','after','returned')&&['before','after','returned'].every(p=>b(p,'state')&&b(p,'effect')))pass=val('after','state')!==val('before','state')&&val('returned','state')===val('before','state')&&['before','after','returned'].every(p=>val(p,'state')===val(p,'effect'));break;
     case 'UX-MODAL-DISMISS':
       if(phases('open','closed')&&b('open','modal')&&b('open','dismissVisible')&&b('closed','modal')&&b('closed','parentHit'))pass=val('open','modal')&&val('open','dismissVisible')&&!val('closed','modal')&&val('closed','parentHit');break;
     case 'UX-MODAL-BLOCK':
       if(phases('before','open')&&b('before','parentHit')&&b('open','modal')&&b('open','parentHit')&&b('open','parentFocused'))pass=val('before','parentHit')&&val('open','modal')&&!val('open','parentHit')&&!val('open','parentFocused');break;
     case 'UX-MODAL-DRAFT':
       if(phases('dirty','attempt')&&typeof val('dirty','draft')==='string'&&val('dirty','draft').length>0&&b('attempt','confirmation')){
         const draft=val('dirty','draft');
         if(val('attempt','confirmation')&&actual(val('attempt','draft')))pass=equal(draft,val('attempt','draft'));
         else if(!val('attempt','confirmation')&&actual(val('attempt','persistedDraft')))pass=equal(draft,val('attempt','persistedDraft'));
       }break;
     case 'UX-ALERT-DESTRUCTIVE':
       if(phases('before','attempt','cancelled')&&all(val('before','data'),val('attempt','data'),val('cancelled','data'))&&b('attempt','confirmation')&&b('cancelled','confirmation'))pass=val('attempt','confirmation')&&!val('cancelled','confirmation')&&equal(val('before','data'),val('attempt','data'))&&equal(val('before','data'),val('cancelled','data'));break;
     case 'UX-ALERT-UNDOABLE':
       if(phases('before','after','undone')&&all(val('before','data'),val('after','data'),val('undone','data'))&&b('after','confirmation')&&b('after','undoVisible'))pass=!val('after','confirmation')&&val('after','undoVisible')&&!equal(val('before','data'),val('after','data'))&&equal(val('before','data'),val('undone','data'));break;
     case 'UX-PROGRESS':
       if(phases('before','running','done')&&['before','running','done'].every(p=>b(p,'busy'))&&b('running','feedback')&&b('done','feedback'))pass=!val('before','busy')&&val('running','busy')&&val('running','feedback')&&!val('done','busy')&&!val('done','feedback');break;
     case 'UX-PROGRESS-VALUE':
       if(phases('running','later')&&b('running','determinate')&&b('later','determinate')&&[val('running','progress'),val('later','progress')].every(x=>finite(number(x)))){const a=number(val('running','progress')),b0=number(val('later','progress'));pass=val('running','determinate')&&val('later','determinate')&&a>=0&&b0<=1&&b0>a;}break;
     case 'UX-ERROR':
       if(phases('before','failed')&&b('failed','failed')&&b('failed','visible')&&typeof val('failed','message')==='string'&&typeof s.expectedReason==='string'&&s.expectedReason.length>0)pass=val('failed','failed')&&val('failed','visible')&&val('failed','message').toLowerCase().includes(s.expectedReason.toLowerCase());break;
     case 'UX-SEGMENT-MIX': {
       const names=[...phase.keys()];
       if(names.length>=3&&phases(...names)&&names.every(p=>all(val(p,'selection'),val(p,'command')))){
         const kinds=names.slice(1).map((p,i)=>{const sel=!equal(val(p,'selection'),val(names[i],'selection')),cmd=!equal(val(p,'command'),val(names[i],'command'));return sel&&!cmd?'selection':cmd&&!sel?'command':'ambiguous';});
         pass=kinds.includes('ambiguous')?null:new Set(kinds).size===1;
       }break;
     }
     case 'UX-MENU-DEPTH':
       if(phases('before','deepest')&&finite(val('deepest','depth')))pass=val('deepest','depth')<=1;break;
     default:{
       if(extensions.has(s.rule)){
         const ref=x=>x&&typeof x==='object'&&typeof x.phase==='string'&&typeof x.key==='string'?val(x.phase,x.key):x;
         const checks=(s.assertions||[]).map(a=>{
           const left=ref(a.actual),right=ref(a.expected);
           if(!actual(left)||!actual(right))return null;
           if(a.op==='eq')return equal(left,right);
           if(a.op==='neq')return !equal(left,right);
           if(a.op==='lte'||a.op==='gte')return finite(left)&&finite(right)?(a.op==='lte'?left<=right:left>=right):null;
           if(a.op==='contains')return typeof left==='string'&&typeof right==='string'?left.includes(right):null;
           return null;
         });
         pass=checks.includes(false)?false:checks.includes(null)||!checks.length?null:true;
         if(![...phase.keys()].some((name,i,names)=>i&&phases(names[i-1],name)))pass=null;
       }
     }
   }
   const actualValues=Object.fromEntries([...phase].map(([k,c])=>[k,c.values]));
   finding(s.rule,pass===true?'OK':'FAIL',where,message,actualValues,{scenario:s.id,rule:s.rule,expectedDestination:s.expectedDestination,expectedReason:s.expectedReason},[],{checkpoints:[...phase].map(([name,c])=>({name,screenshot:c.screenshot.path,index:c.index})),actions:e.events.filter(x=>x.action!=='observe'),...(pass===null?{failureKind:'missing-evidence',reason:'Required checkpoint names, action order, or typed probe values do not establish this behavior: '+message}:pass===false?{failureKind:'violation',reason:'Observed action outcomes violate the requirement: '+message}:{})});
 }
 // Sources are independently bound to the synchronized snapshot. A measured
 // defect is still a defect if a source cannot be checked; never certify HIG.
 const used=new Set([...results.map(r=>r.rule),...work.map(r=>r.rule).filter(Boolean)]);
 for(const id of used){
   const src=sourceFor(id);
   if(!['matched','reviewed-by-plan'].includes(src.state))work.push(workItem('restore-source','Current local HIG section not matched: '+src.state,{rule:id,source:src}));
 }
 if(plan.higSnapshotId&&plan.higSnapshotId!==sources.snapshotId)work.push(workItem('restore-source','Pinned HIG snapshot changed; review the changed source and rebuild the binding'));
 for(const id of plan.requiredRules||[])if(!results.some(r=>r.rule===id)&&!work.some(w=>w.rule===id))work.push(workItem('measure-rule','Required automatic rule has no executed measurement',{rule:id,source:sourceFor(id)}));
 if(!(plan.scenarios||[]).length&&evidence.views.some(v=>v.nodes?.some(n=>n.kind==='control'&&n.visible!==false)))work.push(workItem('complete-feature','Interactive controls are present; plan and execute their actual user actions'));
 const coverageGaps=coverage.filter(c=>c.status==='FAIL');
 for(const c of coverageGaps)work.push(workItem(c.scope==='source'?'restore-source':c.scope==='view'||c.scope==='surface'||c.scope==='geometry'||c.scope==='units'?'capture-view':'measure-rule',c.reason,{scope:c.scope,targetId:c.id,url:c.url}));
 const counts={OK:0,FAIL:0};
 for(const r of results)counts[r.status]++;
 if(!results.length&&!work.length)work.push(workItem('measure-rule','No actual automatic observation was evaluated'));
 const ordered=orderWork(work),progress=workSummary(ordered);
 const ruleCoverage=Object.fromEntries([...RULES.map(r=>r.id),...extensions.keys()].map(id=>{
   const measured=results.filter(r=>r.rule===id),tasks=ordered.filter(w=>w.rule===id);
   if(tasks.length)return [id,{checks:measured.length,scheduled:true,remainingWork:tasks.length,nextActions:tasks}];
   if(!measured.length)return [id,{checks:0,scheduled:false,reason:'Automatic catalog entry; applicability is established in the complete source review'}];
   const failures=measured.filter(r=>r.status==='FAIL');
   return [id,{checks:measured.length,scheduled:true,status:failures.length?'FAIL':'OK',...(failures.length?{reason:failures.map(r=>r.reason).join('; ')}:{})}];
 }));
 const reasons=findings.map(r=>({rule:r.rule,where:r.where,reason:r.reason,failureKind:r.failureKind}));
 return {version:3,...progress,...(progress.ready?{verdict:counts.FAIL?'FAIL':'OK',reason:counts.FAIL?counts.FAIL+' observed automatic violation(s): '+reasons[0].reason:'All scheduled automatic measurements were evaluated'}:{}),reasons,work:ordered,scope:plan.scope,scopeLimit:'Automatic measurements only; never final HIG completion.',platform:plan.platform,planHash:hash(plan),higSnapshot:{id:sources.snapshotId??null,syncedAt:sources.syncedAt??null},counts,coverage:coverage.filter(c=>c.status==='OK'),coverageGapCount:coverageGaps.length,ruleCoverage,findings,exceptions,results};
}
