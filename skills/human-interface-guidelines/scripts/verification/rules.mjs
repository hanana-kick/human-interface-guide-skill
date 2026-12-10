import { createSnapshotClient } from '../lib/snapshot.mjs';
const HIG='https://developer.apple.com/design/human-interface-guidelines/';
const rule=(id,category,title,topic,heading,guard,basis='hig-recommendation')=>({id,category,title,topic,heading,guard,basis,url:HIG+topic});
export const RULES=[
 rule('UI-OVERLAP','UI','Unintended intersection of independent content or controls','layout','Adaptability',/overlap other content/i,'derived'),
 rule('UI-CLIP','UI','Unintended clipping of text or controls','layout','Adaptability',/cropped|clipping/i,'derived'),
 rule('UI-OVERFLOW','UI','Unintended horizontal overflow or inaccessible content','layout','Adaptability',/adapts gracefully/i,'derived'),
 rule('UI-SAFE-AREA','UI','Required content lies inside its measured safe area','layout','Guides and safe areas',/Respecting the safe area/i),
 rule('UI-GAP','UI','Control separation and consistent spacing','accessibility','Mobility',/spacing between controls/i,'derived'),
 rule('UI-ALIGN','UI','Alignment of declared related elements','layout','Visual hierarchy',/Align elements/i,'project-contract'),
 rule('UI-INSET','UI','Declared container insets and containment','layout','Guides and safe areas',/standard margins/i,'project-contract'),
 rule('UI-EQUAL-SIZE','UI','Consistent sizing of a set of choices','buttons','Style',/buttons of the same size/i,'project-contract'),
 rule('UI-TYPE-STYLE','UI','Declared text hierarchy and style consistency','typography','Conveying hierarchy',/relative hierarchy/i,'project-contract'),
 rule('UI-FONT-MIN','UI','Platform recommended minimum font size','typography','Ensuring legibility',/Minimum size/i),
 rule('UI-CONTROL-MIN','UI','Platform recommended minimum control size','accessibility','Mobility',/Minimum control size/i),
 rule('UI-HIT-REGION','UI','Recommended button hit region','buttons','Best practices',/44x44 pt.*60x60 pt/i),
 rule('UI-HIT-BLOCKED','UI','Independent enabled control is obstructed','buttons','Best practices',/select or activate/i,'derived'),
 rule('UI-CONTRAST','UI','Legibility contrast threshold','accessibility','Vision',/color contrast minimum/i),
 rule('UI-ASPECT','UI','Artwork aspect ratio is preserved','layout','Adaptability',/change the aspect ratio/i,'derived'),
 rule('UI-PROMINENCE','UI','At most two prominent actions in a view','buttons','Style',/one or two per view/i),
 rule('UX-PRESS','UX','Custom button provides a press state','buttons','Best practices',/press state/i),
 rule('UX-TAB-NAV','UX','Top-level tab switches destination rather than issuing a command','tab-bars','Best practices',/navigation, not to provide actions/i),
 rule('UX-TAB-STATE','UX','Returning to a tab preserves its navigation state','tab-bars','Discussion',/preserving the current navigation state/i),
 rule('UX-TAB-AVAILABLE','UX','Tab remains available when content is unavailable','tab-bars','Best practices',/disable or hide tab bar buttons/i),
 rule('UX-TOGGLE','UX','Toggle changes a binary setting and reflects the result','toggles','Best practices',/two opposing values/i),
 rule('UX-MODAL-DISMISS','UX','Modal has a usable dismissal path','modality','Best practices',/obvious way to dismiss/i),
 rule('UX-MODAL-BLOCK','UX','Modal prevents interaction with its parent','modality','Discussion',/Modality|modal/i),
 rule('UX-MODAL-DRAFT','UX','Closing a dirty modal does not silently discard content','modality','Best practices',/loss of user-generated content/i),
 rule('UX-ALERT-DESTRUCTIVE','UX','Uncommon irreversible destructive action requires confirmation','alerts','Best practices',/uncommon destructive action/i),
 rule('UX-ALERT-UNDOABLE','UX','Routine undoable action avoids unnecessary alert and can be undone','alerts','Best practices',/common, undoable actions/i),
 rule('UX-ALERT-BUTTONS','UX','Alert has at most three action buttons','alerts','Content',/up to three buttons/i),
 rule('UX-PROGRESS','UX','Lengthy operation communicates progress and completion','progress-indicators','Discussion',/disappearing after it completes/i),
 rule('UX-PROGRESS-VALUE','UX','Known progress uses determinate values','progress-indicators','Best practices',/determinate progress indicator/i),
 rule('UX-ERROR','UX','Failed command communicates reason and outcome','feedback','Best practices',/can.t be carried out/i),
 rule('UX-SEGMENT-MIX','UX','Segmented group does not mix selection and commands','segmented-controls','Best practices',/Keep control types consistent/i),
 rule('UX-MENU-DEPTH','UX','Prefer one submenu level','menus','Submenus',/single level/i),
];
export const ruleMap=new Map(RULES.map(r=>[r.id,r]));
export const publicRules=()=>RULES.map(({guard,...rest})=>rest);
export const platforms=['web','ios','ipados','macos','tvos','watchos','visionos','windows','linux','android','other'];
const platformRow={ios:'iOS, iPadOS',ipados:'iOS, iPadOS',macos:'macOS',tvos:'tvOS',watchos:'watchOS',visionos:'visionOS'};
function sectionText(doc,heading){
 const lines=doc.markdown.replace(/\r\n?/g,'\n').split('\n');
 const idx=lines.findIndex(l=>l.replace(/^#{1,6}\s+/,'').trim()===heading&&/^#{1,6}\s/.test(l));
 if(idx<0)return null;
 const level=lines[idx].match(/^#+/)[0].length;
 let end=idx+1;
 while(end<lines.length){const h=lines[end].match(/^(#{1,6})\s/);if(h&&h[1].length<=level)break;end++;}
 const section=doc.sections?.find(s=>s.lineStart===idx+1&&s.anchor);
 return {text:lines.slice(idx,end).join('\n'),url:section?.url||doc.url,lineStart:idx+1,lineEnd:end};
}
function extractLimits(docs,platform){
 const label=platformRow[platform],limits={};
 if(!label)return limits;
 const parse=(topic,heading,rx)=>{
   const doc=docs.get(topic),part=doc&&sectionText(doc,heading);
   const row=part?.text.split('\n').find(l=>l.split('|')[1]?.trim()===label);
   const m=row?.match(rx);
   return m?m.slice(1).map(Number):null;
 };
 const size=parse('typography','Ensuring legibility',/\|\s*[^|]+\|\s*(\d+)\s*pt\s*\|\s*(\d+)\s*pt\s*\|/i);
 const controls=parse('accessibility','Mobility',/\|\s*[^|]+\|\s*(\d+)x(\d+)\s*pt\s*\|\s*(\d+)x(\d+)\s*pt\s*\|/i);
 if(size)limits.font=size[1];
 if(controls)limits.control={width:controls[2],height:controls[3]};
 const doc=docs.get('buttons'),part=doc&&sectionText(doc,'Best practices');
 const hit=part?.text.match(/(\d+)x(\d+) pt[^.\n]*visionOS, (\d+)x(\d+) pt/i);
 if(hit)limits.button={width:Number(hit[platform==='visionos'?3:1]),height:Number(hit[platform==='visionos'?4:2])};
 return limits;
}
export async function bindSources({workspace,platform='web',additional=[],client}={}){
 const source=client||createSnapshotClient(workspace?{workspace}:{});
 let status,docs=new Map(),error;
 const topics=[...new Set([...RULES.map(r=>r.topic),...additional.map(x=>x.topic)])];
 try{
   status=await source.status();
   if(!status.initialized)throw new Error('No synchronized HIG snapshot; run hig.mjs sync');
   const batch=await source.getMany(topics);
   docs=new Map(batch.documents.map(d=>[d.id,d]));
 }catch(e){error=e.message;}
 const bindings=Object.fromEntries(RULES.map(r=>{
   const doc=docs.get(r.topic),part=doc&&sectionText(doc,r.heading);
   const state=!part?'unavailable':r.guard.test(part.text)?'matched':'review-required';
   return [r.id,{state,topic:r.topic,heading:r.heading,url:part?.url||doc?.url||r.url,sourceLineStart:part?.lineStart??null,sourceLineEnd:part?.lineEnd??null,sourceSha256:doc?.source?.sha256??null}];
 }));
 const extensions=additional.map(r=>{
   const doc=docs.get(r.topic),part=doc&&sectionText(doc,r.heading);
   return {id:r.id,state:part?'reviewed-by-plan':'unavailable',topic:r.topic,heading:r.heading,url:part?.url||doc?.url||HIG+r.topic,sourceLineStart:part?.lineStart??null,sourceLineEnd:part?.lineEnd??null,sourceSha256:doc?.source?.sha256??null};
 });
 return {snapshotId:status?.snapshotId??null,syncedAt:status?.syncedAt??null,bindings,extensions,limits:extractLimits(docs,platform),error};
}
// Inventory is a discovery aid, never a claim that every HIG rule is machine extracted.
export async function inventory(topics,{workspace,client}={}){
 const source=client||createSnapshotClient(workspace?{workspace}:{});
 const batch=await source.getMany(topics);
 return {snapshotId:batch.snapshotId,syncedAt:batch.syncedAt,complete:batch.complete,errors:batch.errors,documents:batch.documents.map(doc=>{
   let heading=doc.title,url=doc.url;
   const candidates=[];
   for(const [i,line] of doc.markdown.split(/\r?\n/).entries()){
     const h=line.match(/^#{1,6}\s+(.+)/);
     if(h){heading=h[1].trim();url=doc.sections?.find(s=>s.lineStart===i+1&&s.anchor)?.url||doc.url;}
     const bold=line.match(/^\*\*([^*]+)\*\*/);
     if(bold)candidates.push({heading,url,line:i+1,instruction:bold[1],automatedRules:RULES.filter(r=>r.topic===doc.id&&r.heading===heading).map(r=>r.id)});
   }
   return {topic:doc.id,url:doc.url,candidates};
 })};
}
