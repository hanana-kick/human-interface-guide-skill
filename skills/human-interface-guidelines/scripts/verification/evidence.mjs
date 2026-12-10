import { resolve,dirname,relative,isAbsolute } from 'node:path';
import { readFile,stat,realpath } from 'node:fs/promises';
import { hash,validateEvidence,rectValid } from './contract.mjs';

function imageSize(b){
 if(b.length>=24&&b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))&&b.toString('ascii',12,16)==='IHDR'){
   const width=b.readUInt32BE(16),height=b.readUInt32BE(20);
   return width>0&&height>0?{width,height,format:'png'}:null;
 }
 if(b.length<4||b[0]!==255||b[1]!==216||b.at(-2)!==255||b.at(-1)!==217)return null;
 for(let i=2;i+4<b.length;){
   if(b[i]!==255)break;
   while(b[i]===255)i++;
   const marker=b[i++];if(marker===218||marker===217)break;
   if(marker===1||marker>=208&&marker<=215)continue;
   if(i+2>b.length)break;
   const len=b.readUInt16BE(i);if(len<2||i+len>b.length)break;
   if([192,193,194,195,197,198,199,201,202,203,205,206,207].includes(marker)&&len>=7){
     const height=b.readUInt16BE(i+3),width=b.readUInt16BE(i+5);
     return width&&height?{width,height,format:'jpeg'}:null;
   }
   i+=len;
 }
 return null;
}
export async function verifyShot(s,base){
 if(!s||typeof s.path!=='string'||typeof s.sha256!=='string'||!/^[a-f0-9]{64}$/.test(s.sha256))return {...s,verified:false};
 try{
   const root=await realpath(base),file=await realpath(resolve(base,s.path)),rel=relative(root,file);
   if(rel==='..'||rel.startsWith('..'+(process.platform==='win32'?'\\':'/'))||isAbsolute(rel)||!rel)return {...s,verified:false};
   const st=await stat(file);if(!st.isFile()||st.size<=0||st.size>50*1024*1024)return {...s,verified:false};
   const b=await readFile(file),size=imageSize(b);
   return {...s,path:file,pixelSize:size,verified:!!size&&hash(b)===s.sha256&&(!s.bytes||s.bytes===b.length)};
 }catch{return {...s,verified:false};}
}
export async function loadVerifiedEvidence(plan,evidencePath){
 const file=resolve(evidencePath),raw=await readFile(file),evidence=JSON.parse(raw.toString('utf8')),base=dirname(file);
 validateEvidence(plan,evidence);
 for(const v of evidence.views)v.screenshot=await verifyShot(v.screenshot,base);
 for(const s of evidence.scenarios)for(const c of s.checkpoints||[]){
   const original=c.screenshot;
   c.screenshot=await verifyShot(original,base);
   if(c.frame){
     const same=c.frame.screenshot?.sha256===original?.sha256&&c.frame.screenshot?.path===original?.path;
     c.frame.screenshot=same?c.screenshot:{...c.frame.screenshot,verified:false};
   }
 }
 return {evidence,evidenceHash:hash(raw),evidencePath:file};
}
function inspectTree(tree){
 if(!tree||tree.version!==1||!['dom','native-view-tree'].includes(tree.kind)||!Array.isArray(tree.nodes)||!tree.nodes.length||tree.nodes.length>12000)return {valid:false,reason:'Missing normalized DOM/native view tree'};
 const map=new Map();
 for(const n of tree.nodes){
   if(typeof n.id!=='string'||map.has(n.id)||typeof n.tag!=='string'||typeof n.role!=='string'||!rectValid(n.rect)||!n.attributes||!n.style||!n.state)return {valid:false,reason:'Invalid structural node'};
   map.set(n.id,n);
 }
 let roots=0;
 for(const n of tree.nodes){
   if(n.parentId==null)roots++;
   let id=n.parentId;const seen=new Set([n.id]);
   while(id!=null){
     if(!map.has(id)||seen.has(id))return {valid:false,reason:'Invalid or cyclic structural parent chain'};
     seen.add(id);id=map.get(id).parentId;
   }
 }
 if(roots!==1)return {valid:false,reason:'Expected one root in the structural tree'};
 return {valid:true,complete:tree.complete===true&&!(tree.limitations||[]).length,treeSha256:hash(tree),map};
}
export function frameIndex(plan,evidence){
 const frames=new Map();
 function add(id,viewId,scenarioId,checkpoint,frame){
   if(frames.has(id))throw Error('Duplicate capture ID: '+id);
   const tree=inspectTree(frame?.domTree),screenshot=frame?.screenshot;
   const visualValid=screenshot?.verified===true&&!!screenshot.pixelSize;
   const viewportValid=rectValid(frame?.viewport)&&frame.viewport.width>0&&frame.viewport.height>0;
   const scale=frame?.devicePixelRatio;
   const pixelsMatch=frame?.unit!=='css-px'||typeof scale!=='number'||(viewportValid&&Math.abs(frame.viewport.width*scale-screenshot?.pixelSize?.width)<=1&&Math.abs(frame.viewport.height*scale-screenshot?.pixelSize?.height)<=1);
   const complete=visualValid&&tree.valid&&tree.complete&&viewportValid&&pixelsMatch&&frame.captureConsistent===true&&frame.geometryComplete===true&&!(frame.limitations||[]).length;
   frames.set(id,{id,viewId,scenarioId,checkpoint,visualValid,treeValid:tree.valid,treeSha256:tree.treeSha256??null,complete,reason:complete?null:tree.reason||(!visualValid?'Invalid screenshot':!pixelsMatch?'Screenshot and viewport dimensions differ':'Incomplete or unstable runtime capture'),screenshot,frame,treeMap:tree.map});
 }
 for(const v of evidence.views)if(!v.error)add('view:'+v.id,v.id,null,null,v);
 for(const s of evidence.scenarios){
   const planned=plan.scenarios?.find(p=>p.id===s.id);
   for(const c of s.checkpoints||[])if(c.frame)add('scenario:'+s.id+':'+c.name,planned?.view,s.id,c.name,c.frame);
 }
 return frames;
}
export function verifiedTrace(plan,evidence,scenarioId,frames){
 const p=plan.scenarios?.find(s=>s.id===scenarioId),s=evidence.scenarios.find(x=>x.id===scenarioId);
 if(!p||!s||s.error||!Array.isArray(s.events)||s.events.length!==p.steps.length||!Array.isArray(s.checkpoints))return null;
 if(s.events.some((e,i)=>e.index!==i||e.ok!==true||e.action!==(p.steps[i].observe?'observe':p.steps[i].action)||(!p.steps[i].observe&&e.selector!==(p.steps[i].selector??null))||(e.action==='clickAt'&&(e.x!==p.steps[i].x||e.y!==p.steps[i].y))))return null;
 const points=[];
 for(let i=0;i<p.steps.length;i++){
   const step=p.steps[i];if(!step.observe)continue;
   const c=s.checkpoints.find(x=>x.name===step.observe),f=frames.get('scenario:'+scenarioId+':'+step.observe);
   if(!c||c.index!==i||!f?.complete||Object.keys(step.probes).some(k=>!Object.hasOwn(c.values||{},k)||c.probeErrors?.[k]))return null;
   points.push({frame:f.id,index:i});
 }
 if(points.length<2)return null;
 const actual=new Set(['click','clickAt','fill','press','down','up','scroll']);
 if(!s.events.some(e=>e.index>points[0].index&&e.index<points.at(-1).index&&actual.has(e.action)))return null;
 return {scenarioId,viewId:p.view,points,events:s.events};
}
