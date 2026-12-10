import { createRequire } from 'node:module';
import { mkdir,writeFile,readFile } from 'node:fs/promises';
import { resolve,join } from 'node:path';
import { hash,validatePlan } from './contract.mjs';
import { ruleMap,platforms } from './rules.mjs';

// Executable in a real browser (Playwright page.evaluate or a host's browser
// evaluation tool). No source-code guesses, no network requests by the collector.
export function collectBrowserView(spec){
 const nodes=[],elements=[],elementIds=new Map(),limitations=[],visited=new Set();
 const rect=r=>({x:r.x,y:r.y,width:r.width,height:r.height});
 const parent=e=>e.assignedSlot||e.parentElement||e.getRootNode()?.host||null;
 const within=(a,b)=>{for(let e=b;e;e=parent(e))if(e===a)return true;return false;};
 const bounds={x:0,y:0,width:innerWidth,height:innerHeight};
 const intersect=(a,b)=>Math.min(a.x+a.width,b.x+b.width)>Math.max(a.x,b.x)&&Math.min(a.y+a.height,b.y+b.height)>Math.max(a.y,b.y);
 const selector=e=>{
   if(e.id)return '#'+CSS.escape(e.id);
   const chain=[];for(let p=e;p&&p!==document.body;p=parent(p)){
     if(p.id){chain.unshift('#'+CSS.escape(p.id));break;}
     const tag=p.localName, siblings=Array.from(p.parentNode?.children||[]).filter(x=>x.localName===tag);
     chain.unshift(tag+':nth-of-type('+Math.max(1,siblings.indexOf(p)+1)+')');
     if(p.parentNode instanceof ShadowRoot)chain.unshift('::shadow');
   }
   return chain.join(' > ')||'body';
 };
 const controlRoles=new Set(['button','link','checkbox','radio','switch','tab','menuitem','menuitemcheckbox','menuitemradio','slider','combobox','textbox','searchbox','spinbutton','option']);
 function role(e){
   const explicit=e.getAttribute('role')?.split(/\s+/)[0];if(explicit)return explicit;
   const tag=e.localName;
   if(tag==='button'||(tag==='input'&&['button','submit','reset','image'].includes(e.type)))return 'button';
   if(tag==='a'&&e.hasAttribute('href'))return 'link';
   if(tag==='input')return ['checkbox','radio','range','number','search'].includes(e.type)?({range:'slider',number:'spinbutton',search:'searchbox'}[e.type]||e.type):'textbox';
   if(tag==='textarea')return 'textbox';if(tag==='select')return 'combobox';
   if(tag==='dialog')return 'dialog';return tag;
 }
 function topAt(x,y){
   let t=document.elementFromPoint(x,y);
   while(t?.shadowRoot){const n=t.shadowRoot.elementFromPoint(x,y);if(!n||n===t)break;t=n;}
   return t;
 }
 const color=s=>{
   const m=s.match(/^rgba?\(\s*([\d.]+)[, ]+\s*([\d.]+)[, ]+\s*([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/i);
   return m?[Number(m[1]),Number(m[2]),Number(m[3]),m[4]===undefined?1:Number(m[4])]:null;
 };
 const luminance=c=>c.slice(0,3).map(x=>x/255).map(x=>x<=0.04045?x/12.92:((x+0.055)/1.055)**2.4).reduce((n,x,i)=>n+x*[0.2126,0.7152,0.0722][i],0);
 function contrast(e,style,r){
   const fg=color(style.color);if(!fg||fg[3]!==1)return null;
   let bg=null;
   for(let p=e;p;p=parent(p)){
     const s=getComputedStyle(p),c=color(s.backgroundColor);
     if(s.backgroundImage!=='none'||Number(s.opacity)!==1||s.filter!=='none'||s.mixBlendMode!=='normal'||(s.backdropFilter&&s.backdropFilter!=='none')||!c)return null;
     if(!bg){if(c[3]===1)bg=c;else if(c[3]!==0)return null;}
   }
   if(!bg)return null;
   const cx=r.x+r.width/2,cy=r.y+r.height/2;
   if(cx>=0&&cy>=0&&cx<innerWidth&&cy<innerHeight){const top=topAt(cx,cy);if(top&&!within(e,top)&&!within(top,e))return null;}
   else return null;
   const a=luminance(fg),b=luminance(bg);
   return {ratio:(Math.max(a,b)+0.05)/(Math.min(a,b)+0.05),method:'computed-opaque-srgb',foreground:fg,background:bg};
 }
 function textRects(e){
   const result=[];
   const texts=e.localName==='slot'&&e.assignedNodes().length?e.assignedNodes({flatten:true}):Array.from(e.childNodes);
   for(const t of texts){
     if(t.nodeType!==Node.TEXT_NODE||!t.textContent.trim())continue;
     const range=document.createRange();range.selectNodeContents(t);
     for(const r of range.getClientRects())if(r.width>0&&r.height>0)result.push(rect(r));
     range.detach?.();
   }
   return result;
 }
 function textUnion(rs,fallback){
   if(!rs.length)return fallback;
   const x=Math.min(...rs.map(r=>r.x)),y=Math.min(...rs.map(r=>r.y));
   return {x,y,width:Math.max(...rs.map(r=>r.x+r.width))-x,height:Math.max(...rs.map(r=>r.y+r.height))-y};
 }
 const activeModals=Array.from(document.querySelectorAll('dialog:modal,[role="dialog"][aria-modal="true"],[role="alertdialog"][aria-modal="true"]')).filter(e=>e.getBoundingClientRect().width>0&&getComputedStyle(e).visibility==='visible');
 const modal=activeModals.at(-1);
 function layerOf(e){
   for(let p=e;p;p=parent(p)){
     if(activeModals.includes(p)||p.matches?.(':popover-open')||p.matches?.('[role="menu"],[role="tooltip"]'))return selector(p);
   }
   return 'document';
 }
 function clip(e,rs,frameOnly=false){
   for(const r of rs){
     for(let p=frameOnly?parent(e):e;p&&p!==document.documentElement&&p!==document.body;p=parent(p)){
       const s=getComputedStyle(p),b=p.getBoundingClientRect();
       const left=b.left+p.clientLeft,top=b.top+p.clientTop;
       // Scrollable content may become visible on scroll. Only non-scroll clipping
       // is a defect candidate. Do not infer clipping from the viewport itself.
       const x=['hidden','clip'].includes(s.overflowX),y=['hidden','clip'].includes(s.overflowY);
       if((x&&(r.x<left-1||r.x+r.width>left+p.clientWidth+1))||(y&&(r.y<top-1||r.y+r.height>top+p.clientHeight+1))){
         return {clipped:true,truncation:s.textOverflow==='ellipsis'||s.webkitLineClamp!=='none'&&s.webkitLineClamp!=='0'?'ellipsis':null,clipEvidence:{clipper:selector(p),rect:r,clipRect:{x:left,y:top,width:p.clientWidth,height:p.clientHeight},axis:{x,y}}};
       }
     }
   }
   return {clipped:false};
 }
 function visit(e,pid){
   if(!e||visited.has(e)||!(e instanceof Element))return;
   visited.add(e);
   if(visited.size>5000){if(!limitations.includes('DOM capture exceeded 5000 elements'))limitations.push('DOM capture exceeded 5000 elements');return;}
   const s=getComputedStyle(e);
   if(s.display==='none'||Number(s.opacity)===0)return;
   if(['script','style','template','noscript','head'].includes(e.localName))return;
   const id='n'+nodes.length, r=rect(e.getBoundingClientRect()),tr=textRects(e),ro=role(e);
   elementIds.set(e,id);
   const kind=controlRoles.has(ro)||e.isContentEditable?'control':e.localName==='img'?'image':tr.length?'text':'container';
   const visible=s.visibility==='visible', onScreen=visible&&intersect(r,bounds);
   const enabled=!e.matches(':disabled,[aria-disabled="true"]')&&!e.closest('[inert]');
   const active=!modal||within(modal,e);
   const n={id,parentId:pid,selector:selector(e),role:ro,kind,rect:r,visible,onScreen,enabled,layer:layerOf(e),hasText:tr.length>0,textRects:tr,font:{size:parseFloat(s.fontSize),weight:parseInt(s.fontWeight,10)||400,family:s.fontFamily,lineHeight:s.lineHeight}};
   if(kind==='text'||kind==='control'){
     const textClip=clip(e,tr),frameClip=kind==='control'?clip(e,[r],true):{clipped:false};
     Object.assign(n,textClip.clipped?textClip:frameClip);
     if(tr.length)n.contrast=contrast(e,s,textUnion(tr,r));
   }
   if(kind==='control'&&active&&enabled&&onScreen&&s.pointerEvents!=='none'&&r.width>0&&r.height>0){
     const x=r.x+r.width/2,y=r.y+r.height/2;
     if(x>=0&&y>=0&&x<innerWidth&&y<innerHeight){
       const top=topAt(x,y);n.hitBlocked=!!top&&!within(e,top)&&!within(top,e);n.hitEvidence={point:{x,y},top:top?selector(top):null,method:'center-hit-test'};
     }
   }
   if(kind==='image'){
     const w=Math.max(0,r.width-parseFloat(s.paddingLeft)-parseFloat(s.paddingRight)-parseFloat(s.borderLeftWidth)-parseFloat(s.borderRightWidth));
     const h=Math.max(0,r.height-parseFloat(s.paddingTop)-parseFloat(s.paddingBottom)-parseFloat(s.borderTopWidth)-parseFloat(s.borderBottomWidth));
     n.image={naturalWidth:e.naturalWidth,naturalHeight:e.naturalHeight,fit:s.objectFit,contentRect:{x:r.x,y:r.y,width:w,height:h}};
     n.decorative=e.getAttribute('alt')==='';
   }
   if(onScreen&&['iframe','canvas','object','embed'].includes(e.localName))limitations.push('Uninspected '+e.localName+' surface: '+selector(e));
   if(onScreen&&e.localName.includes('-')&&!e.shadowRoot&&!e.childNodes.length)limitations.push('Potential inaccessible custom-element surface: '+selector(e));
   nodes.push(n);elements.push(e);
   if(e.shadowRoot){for(const child of e.shadowRoot.children)visit(child,id);}
   else if(e.localName==='slot'&&e.assignedElements().length){for(const child of e.assignedElements({flatten:true}))visit(child,id);}
   else if(e.localName!=='svg'){for(const child of e.children)visit(child,id);}
 }
 visit(document.body,null);
 const match=sel=>elements.filter(e=>e.matches(sel));
 const groups=[];
 for(const g of spec.groups||[]){
   const members=g.members.map(sel=>match(sel)).filter(xs=>xs.length===1).map(xs=>elementIds.get(xs[0]));
   const par=g.parent?match(g.parent):[];
   groups.push({id:g.id,members,parentId:par.length===1?elementIds.get(par[0]):null});
 }
 for(const [i,e] of elements.entries()){
   const s=getComputedStyle(e);
   if(!['flex','inline-flex'].includes(s.display)||s.flexWrap!=='nowrap'||e.matches('[role="tablist"],[role="toolbar"],[role="menu"],[role="radiogroup"]'))continue;
   const items=nodes.filter(n=>n.parentId===nodes[i].id&&n.kind==='control'&&n.role==='button'&&n.visible&&n.onScreen);
   if(items.length<2)continue;
   groups.push({id:'inferred-'+nodes[i].id,members:items.map(n=>n.id),axis:s.flexDirection.startsWith('row')?'x':'y',inferred:true,uniformExpected:['normal','start','flex-start'].includes(s.justifyContent)});
 }
 const alerts=[];
 const alertEls=new Set([...match('[role="alertdialog"]'),...(spec.alertSelectors||[]).flatMap(sel=>match(sel))]);
 for(const e of alertEls){
   const n=nodes.find(n=>n.id===elementIds.get(e));if(!n?.onScreen)continue;
   alerts.push({id:n.id,selector:n.selector,buttons:nodes.filter((x,i)=>x.kind==='control'&&x.role==='button'&&x.visible&&within(e,elements[i])).length});
 }
 const prominentCount=Array.isArray(spec.prominentSelectors)?new Set(spec.prominentSelectors.flatMap(sel=>match(sel)).filter(e=>nodes.find(n=>n.id===elementIds.get(e))?.onScreen)).size:undefined;

 // Full logical DOM snapshot, including hidden/inactive nodes and open
 // shadow roots. It complements (does not replace) the geometry collector.
 const domNodes=[],domSeen=new Set(),domLimitations=[];
 const attrs=['id','class','role','type','name','title','alt','placeholder','for','tabindex','disabled','hidden','inert','open','lang','dir','required','readonly','multiple','checked','selected','aria-label','aria-labelledby','aria-describedby','aria-hidden','aria-live','aria-atomic','aria-busy','aria-disabled','aria-checked','aria-selected','aria-expanded','aria-controls','aria-current','aria-pressed','aria-modal','aria-invalid','aria-required','aria-orientation','aria-haspopup','aria-valuemin','aria-valuemax','aria-valuenow','aria-valuetext','aria-level','aria-posinset','aria-setsize','aria-roledescription'];
 const styles=['display','visibility','opacity','position','zIndex','boxSizing','width','height','minWidth','maxWidth','minHeight','maxHeight','paddingTop','paddingRight','paddingBottom','paddingLeft','marginTop','marginRight','marginBottom','marginLeft','rowGap','columnGap','alignItems','alignSelf','justifyContent','flexDirection','flexWrap','gridTemplateColumns','gridTemplateRows','overflowX','overflowY','textAlign','whiteSpace','textOverflow','fontSize','fontWeight','fontFamily','lineHeight','letterSpacing','color','backgroundColor','backgroundImage','borderTopWidth','borderRightWidth','borderBottomWidth','borderLeftWidth','borderRadius','boxShadow','outlineStyle','outlineColor','outlineWidth','transform','objectFit','pointerEvents','cursor','writingMode','direction'];
 function visitDom(e,pid,depth,relation='child'){
   if(!(e instanceof Element)||domSeen.has(e))return;
   if(['script','style','template','noscript','head'].includes(e.localName))return;
   domSeen.add(e);
   if(domNodes.length>=12000){if(!domLimitations.includes('DOM node limit exceeded'))domLimitations.push('DOM node limit exceeded');return;}
   if(depth>128){domLimitations.push('DOM depth limit exceeded at '+selector(e));return;}
   const id='d'+domNodes.length,st=getComputedStyle(e),r=rect(e.getBoundingClientRect());
   const attributes=Object.fromEntries(attrs.filter(k=>e.hasAttribute(k)).map(k=>[k,e.getAttribute(k).slice(0,1000)]));
   const direct=Array.from(e.childNodes).filter(n=>n.nodeType===Node.TEXT_NODE).map(n=>n.textContent).join(' ').replace(/\s+/g,' ').trim();
   if(direct.length>2000)domLimitations.push('Direct text truncated at '+selector(e));
   const state={focused:e.getRootNode().activeElement===e,disabled:e.matches(':disabled,[aria-disabled="true"]')||!!e.closest('[inert]'),visible:st.display!=='none'&&st.visibility==='visible'&&Number(st.opacity)>0&&r.width>0&&r.height>0};
   if(typeof e.checked==='boolean')state.checked=e.checked;
   if(typeof e.selected==='boolean')state.selected=e.selected;
   if(typeof e.open==='boolean')state.open=e.open;
   const n={id,parentId:pid,relation,depth,selector:selector(e),geometryNodeId:elementIds.get(e)??null,tag:e.localName,role:role(e),text:e.matches('input[type="password"]')?'':direct.slice(0,2000),attributes,style:Object.fromEntries(styles.map(k=>[k,st[k]])),rect:r,state,scroll:{x:e.scrollLeft,y:e.scrollTop,width:e.scrollWidth,height:e.scrollHeight,clientWidth:e.clientWidth,clientHeight:e.clientHeight}};
   domNodes.push(n);
   // Preserve logical children AND shadow-root children, instead of dropping
   // light DOM nodes that are not currently assigned to a slot.
   for(const child of e.children)visitDom(child,id,depth+1);
   if(e.shadowRoot)for(const child of e.shadowRoot.children)visitDom(child,id,depth+1,'shadow');
 }
 visitDom(document.documentElement,null,0);
 const domTree={version:1,kind:'dom',nodes:domNodes,limitations:domLimitations,complete:domLimitations.length===0};

 return {id:spec.id,unit:'css-px',viewport:bounds,domTree,geometryComplete:!limitations.includes('DOM capture exceeded 5000 elements'),nodes,groups,alerts,prominentCount,limitations,
   horizontalOverflow:Math.max(0,Math.max(document.documentElement.scrollWidth,document.body.scrollWidth)-document.documentElement.clientWidth),
   capturedAt:new Date().toISOString(),captureMethod:'rendered-dom',devicePixelRatio,scroll:{x:scrollX,y:scrollY}};
}

const req=createRequire(import.meta.url);
function playwright(){
 const cwdRequire=createRequire(join(process.cwd(),'package.json'));
 if(process.env.HIG_PLAYWRIGHT_MODULE)return req(process.env.HIG_PLAYWRIGHT_MODULE);
 try{return cwdRequire('playwright');}catch{try{return cwdRequire('@playwright/test');}catch{throw Error('Playwright not installed in target project. Install playwright and Chromium or set HIG_PLAYWRIGHT_MODULE to its installed module.');}}
}
function safeURL(value,allowRemote){
 const u=new URL(value);
 if(!['http:','https:'].includes(u.protocol)||u.username||u.password)throw Error('Only HTTP(S) test URLs without credentials are allowed');
 if(!allowRemote&&!['localhost','127.0.0.1','[::1]'].includes(u.hostname))throw Error('Remote test target requires explicit --allow-remote; prefer an isolated local fixture');
 return u;
}
async function probe(page,spec){
 if(spec.property==='url')return page.url();
 if(typeof spec.selector!=='string'||!spec.selector)throw Error('Probe requires a selector');
 const l=page.locator(spec.selector);
 if(spec.property==='count')return l.count();
 if(spec.property==='visible'){const count=await l.count();if(count>1)throw Error('Ambiguous visibility probe');return count===1&&await l.isVisible();}
 if(spec.property==='exists'){const n=await l.count();if(n>1)throw Error('Ambiguous existence probe');return n===1;}
 if(spec.property==='enabled'){const count=await l.count();if(count>1)throw Error('Ambiguous enabled probe');return count===1&&await l.isEnabled();}
 if(await l.count()!==1)throw Error('Probe selector must match exactly one element: '+spec.selector);
 switch(spec.property){
  case 'text':return (await l.innerText()).trim();
  case 'value':return l.inputValue();
  case 'attribute':return l.getAttribute(spec.name);
  case 'checked':return l.evaluate(e=>{if(typeof e.checked==='boolean')return e.checked;const v=e.getAttribute('aria-checked')??e.getAttribute('aria-pressed');if(v==='true'||v==='false')return v==='true';throw Error('No observable checked state');});
  case 'selected':return l.evaluate(e=>{if(typeof e.selected==='boolean')return e.selected;const v=e.getAttribute('aria-selected');if(v==='true'||v==='false')return v==='true';throw Error('No observable selected state');});
  case 'focused':return l.evaluate(e=>e.getRootNode().activeElement===e||e.contains(e.getRootNode().activeElement));
  case 'hit':return l.evaluate(e=>{const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;if(r.width<=0||r.height<=0||x<0||y<0||x>=innerWidth||y>=innerHeight)return false;let t=document.elementFromPoint(x,y);while(t?.shadowRoot){const n=t.shadowRoot.elementFromPoint(x,y);if(!n||n===t)break;t=n;}for(;t;t=t.assignedSlot||t.parentElement||t.getRootNode().host)if(t===e)return true;return false;});
  case 'style':return l.evaluate(e=>{const s=getComputedStyle(e);return Object.fromEntries(['color','backgroundColor','borderColor','boxShadow','transform','opacity','outlineColor','outlineWidth','filter'].map(k=>[k,s[k]]));});
  case 'progress':return l.evaluate(e=>{const a=e.getAttribute('aria-valuenow');if(e.localName==='progress'){if(!e.hasAttribute('value'))return null;return e.value/e.max;}const min=Number(e.getAttribute('aria-valuemin')||0),max=Number(e.getAttribute('aria-valuemax')||100);if(a===null||max<=min)return null;return (Number(a)-min)/(max-min);});
  case 'determinate':return l.evaluate(e=>e.localName==='progress'?e.hasAttribute('value'):e.hasAttribute('aria-valuenow'));
  case 'menuDepth':return l.evaluate(e=>{let d=0;for(let p=e;p;p=p.parentElement)if(p.matches('[role="menu"]'))d++;return Math.max(0,d-1);});
  default:throw Error('Unsupported probe property: '+spec.property);
 }
}
async function act(page,step){
 const l=step.selector?page.locator(step.selector):null;
 const timeout=Math.min(15000,Math.max(100,step.timeoutMs??5000));
 if(step.action==='up'){await page.mouse.up();return;}
 if(step.action==='clickAt'){
   const viewport=page.viewportSize();
   if(!Number.isFinite(step.x)||!Number.isFinite(step.y)||step.x<0||step.y<0||!viewport||step.x>=viewport.width||step.y>=viewport.height)throw Error('Coordinate action is outside the actual viewport');
   await page.mouse.click(step.x,step.y);return;
 }
 if(step.action==='scroll'){if(l)await l.scrollIntoViewIfNeeded({timeout});else await page.mouse.wheel(step.dx??0,step.dy??0);return;}
 if(!l&&step.action==='press'){await page.keyboard.press(step.key);return;}
 if(!l)throw Error('Action requires a selector');
 if(step.action==='click')await l.click({timeout});
 else if(step.action==='fill')await l.fill(String(step.value??''),{timeout});
 else if(step.action==='press')await l.press(step.key,{timeout});
 else if(step.action==='hover')await l.hover({timeout});
 else if(step.action==='down'){await l.hover({timeout});await page.mouse.down();}
 else if(step.action==='waitVisible')await l.waitFor({state:'visible',timeout});
 else if(step.action==='waitHidden')await l.waitFor({state:'hidden',timeout});
 else throw Error('Unsupported action '+step.action);
}
// Retry *observation* while holding the same user-visible state. Never
// blindly repeat an action that might mutate server-side data.
export async function snapshotFrame(page,spec,out,name,{probes,attempts=3,observe=collectBrowserView,save=shot}={}){
 const diagnostics=[];
 let last=null;
 async function collectProbes(){
   const values={},errors={};
   for(const [key,p] of Object.entries(probes||{})){try{values[key]=await probe(page,p);}catch(e){errors[key]=e.message;}}
   return {values,errors};
 }
 for(let attempt=1;attempt<=attempts;attempt++){
   try{
     const frame=await page.evaluate(observe,spec);
     const beforeProbes=await collectProbes();
     let ariaSnapshot=null,ariaError=null;
     try{ariaSnapshot=await page.locator('body').ariaSnapshot({timeout:5000});}
     catch(e){ariaError=e.message;}
     const screenshot=await save(page,out,name);
     const afterProbes=await collectProbes();
     const after=await page.evaluate(observe,spec);
     const stable=hash(frame.domTree)===hash(after.domTree)&&hash(frame.viewport)===hash(after.viewport)&&hash(beforeProbes.values)===hash(afterProbes.values)&&!Object.keys(beforeProbes.errors).length&&!Object.keys(afterProbes.errors).length;
     frame.domTree.accessibility=ariaSnapshot;
     if(ariaError)frame.domTree.accessibilityError=ariaError;
     frame.captureConsistent=stable;
     frame.screenshot=screenshot;
     if(!stable)frame.limitations=[...(frame.limitations||[]),'State or probe values changed between the screenshot and DOM observations'];
     const stableGeometry=stable&&frame.geometryComplete===true&&frame.domTree.complete===true&&!(frame.limitations||[]).length;
     last={frame,values:afterProbes.values,probeErrors:{...beforeProbes.errors,...afterProbes.errors}};
     if(stableGeometry){frame.captureAttempts=attempt;frame.captureDiagnostics=diagnostics;return last;}
     diagnostics.push({attempt,reason:[...(frame.limitations||[]),...(frame.domTree.limitations||[]),...Object.values(last.probeErrors)].join('; ')||'Incomplete paired observation'});
     // A permanent unsupported surface needs another inspector, not a blind
     // retry loop. Transient instability and probe errors are retried here.
     if(stable&&(!frame.geometryComplete||!frame.domTree.complete||frame.limitations?.length))break;
   }catch(e){diagnostics.push({attempt,reason:e.message||String(e)});}
 }
 if(!last)throw Error('Paired capture attempts exhausted: '+diagnostics.map(d=>d.reason).join('; '));
 last.frame.captureAttempts=diagnostics.length;last.frame.captureDiagnostics=diagnostics;
 return last;
}
async function shot(page,out,name){
 const path=name+'.png',data=await page.screenshot({path:join(out,path),animations:'allow',timeout:15000});
 return {path,sha256:hash(data),bytes:data.length};
}
export async function capture(plan,{out,allowRemote=false,browserName='chromium',launchOptions={},playwrightModule}={}){
 validatePlan(plan,ruleMap,platforms);
 if(plan.platform!=='web')throw Error('Browser adapter captures web CSS pixels only; native platforms require their own runtime observations in the evidence format');
 const dir=resolve(out),pw=playwrightModule||playwright();
 if(!['chromium','firefox','webkit'].includes(browserName))throw Error('Unsupported browser');
 for(const v of plan.views)safeURL(v.url,allowRemote);
 await mkdir(dir,{recursive:true,mode:0o700});
 const browser=await pw[browserName].launch({headless:true,...launchOptions});
 const evidence={version:1,planHash:hash(plan),adapter:'playwright-'+browserName,views:[],scenarios:[],capturedAt:new Date().toISOString()};
 async function pageFor(v){
   const u=safeURL(v.url,allowRemote);
   const context=await browser.newContext({viewport:v.viewport||{width:1280,height:800},colorScheme:v.appearance||'light',locale:v.locale||'en-US',reducedMotion:v.reducedMotion?'reduce':'no-preference'});
   try{
     await context.route('**/*',route=>{const req=route.request();if(req.isNavigationRequest()&&new URL(req.url()).origin!==u.origin)return route.abort();return route.continue();});
     const page=await context.newPage();
     page.setDefaultTimeout(5000);
     const response=await page.goto(u.href,{waitUntil:'domcontentloaded',timeout:15000});
     if(response&&response.status()>=400)throw Error('Target returned HTTP '+response.status());
     if(v.readySelector)await page.locator(v.readySelector).waitFor({state:'visible',timeout:10000});
     await page.evaluate(()=>Promise.race([document.fonts.ready,new Promise(r=>setTimeout(r,3000))]));
     for(const step of v.setup||[])await act(page,step);
     if(v.scroll)await page.evaluate(({x,y})=>window.scrollTo(x,y),v.scroll);
     return {page,context};
   }catch(e){await context.close();throw e;}
 }
 try{
   for(const v of plan.views){
     let context;
     try{const opened=await pageFor(v);context=opened.context;const page=opened.page;
       const observed=await snapshotFrame(page,v,dir,'view-'+v.id);
       evidence.views.push(observed.frame);
     }catch(e){evidence.views.push({id:v.id,error:e.message});}
     finally{await context?.close();}
   }
   for(const s of plan.scenarios||[]){
     let context;const entry={id:s.id,events:[],checkpoints:[]};evidence.scenarios.push(entry);
     try{const opened=await pageFor(plan.views.find(v=>v.id===s.view));context=opened.context;const page=opened.page;
       for(const [index,step] of s.steps.entries()){
         const event={index,action:step.observe?'observe':step.action,selector:step.selector??null,...(step.action==='clickAt'?{x:step.x,y:step.y}:{}),ok:false,time:new Date().toISOString()};entry.events.push(event);
         if(step.observe){
           const baseView=plan.views.find(v=>v.id===s.view);
           const {frame,values,probeErrors}=await snapshotFrame(page,{...baseView,groups:[]},dir,'scenario-'+s.id+'-'+step.observe,{probes:step.probes});
           entry.checkpoints.push({name:step.observe,index,values,probeErrors,screenshot:frame.screenshot,frame});
         }else await act(page,step);
         event.ok=true;
       }
     }catch(e){entry.error=e.message;}
     finally{await context?.close();}
   }
 }finally{await browser.close();}
 await writeFile(join(dir,'evidence.json'),JSON.stringify(evidence,null,2)+'\n',{mode:0o600});
 return {path:join(dir,'evidence.json'),evidence};
}
