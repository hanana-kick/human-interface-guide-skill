import { pathToFileURL } from 'node:url';
import { resolve,dirname,join,relative,isAbsolute } from 'node:path';
import { readFile,writeFile,mkdir,stat,realpath } from 'node:fs/promises';
import { publicRules,bindSources,inventory,ruleMap,platforms } from './verification/rules.mjs';
import { hash,validatePlan } from './verification/contract.mjs';
import { evaluate } from './verification/engine.mjs';
import { capture,collectBrowserView } from './verification/browser.mjs';

const HELP='HIG evidence verifier (Node.js 26+)\n\n'
 +'rules [--workspace path] [--platform ios|web|...]  List rules and local HIG source bindings\n'
 +'inventory topic [...] [--workspace path]          Discover guideline candidates in local documents\n'
 +'collector                                        Print browser-evaluation function source\n'
 +'capture plan.json out-dir [--browser chromium]    Capture rendered views and real scenarios using Playwright\n'
 +'audit plan.json evidence.json [--out report.json] Verify evidence against the pinned plan and local HIG\n'
 +'run plan.json out-dir                             Capture then audit\n'
 +'Options: --workspace <path>, --allow-remote (explicit test target), --browser <name>, --out <path>.\n'
 +'Exit: 0 scoped PASS / successful utility; 1 defect FAIL; 2 INCONCLUSIVE; 3 invalid input or execution error.\n';
const json=async path=>JSON.parse(await readFile(path,'utf8'));
async function verifyShot(s,base){
 if(!s||typeof s.path!=='string'||typeof s.sha256!=='string'||!/^[a-f0-9]{64}$/.test(s.sha256))return {...s,verified:false};
 try{
   const root=await realpath(base),file=await realpath(resolve(base,s.path)),rel=relative(root,file);
   if(rel.startsWith('..')||isAbsolute(rel)||!rel)return {...s,verified:false};
   const st=await stat(file);if(st.size<=0||st.size>50*1024*1024)return {...s,verified:false};
   const b=await readFile(file);
   const png=b.length>=24&&b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))&&b.toString('ascii',12,16)==='IHDR'&&b.readUInt32BE(16)>0&&b.readUInt32BE(20)>0;
   const jpeg=b[0]===255&&b[1]===216&&b.at(-2)===255&&b.at(-1)===217;
   return {...s,path:file,verified:(png||jpeg)&&hash(b)===s.sha256&&(!s.bytes||s.bytes===b.length)};
 }catch{return {...s,verified:false};}
}
export async function audit(plan,evidencePath,{workspace,out,client}={}){
 validatePlan(plan,ruleMap,platforms);
 const evidence=await json(evidencePath),base=dirname(resolve(evidencePath));
 for(const v of evidence.views||[])v.screenshot=await verifyShot(v.screenshot,base);
 for(const s of evidence.scenarios||[])for(const c of s.checkpoints||[])c.screenshot=await verifyShot(c.screenshot,base);
 const sources=await bindSources({workspace,platform:plan.platform,additional:plan.additionalRules||[],client});
 const report=evaluate(plan,evidence,sources),path=resolve(out||join(base,'report.json'));
 await mkdir(dirname(path),{recursive:true,mode:0o700});await writeFile(path,JSON.stringify(report,null,2)+'\n',{mode:0o600});
 return {reportPath:path,verdict:report.verdict,scope:report.scope,scopeLimit:report.scopeLimit,counts:report.counts,higSnapshot:report.higSnapshot,coverage:report.coverage,findings:report.findings.slice(0,40),totalFindings:report.findings.length,report};
}
function parse(argv){
 const args=[],options={};
 for(let i=0;i<argv.length;i++){const x=argv[i];
   if(x==='--allow-remote')options.allowRemote=true;
   else if(['--workspace','--platform','--browser','--out'].includes(x)){const v=argv[++i];if(!v||v.startsWith('--'))throw Error(x+' requires a value');options[x.slice(2)]=v;}
   else if(x.startsWith('--'))throw Error('Unknown option '+x);
   else args.push(x);
 }
 return {args,options};
}
export async function run(argv){
 if(!argv.length||argv.includes('--help')||argv[0]==='help')return {help:HELP};
 const {args,options}=parse(argv),[command,...rest]=args;
 if(command==='collector'&&!rest.length)return {collector:'('+collectBrowserView.toString()+')'};
 if(command==='rules'&&!rest.length)return {rules:publicRules(),sources:await bindSources({workspace:options.workspace,platform:options.platform||'web'})};
 if(command==='inventory'&&rest.length)return inventory(rest,{workspace:options.workspace});
 if(!['capture','audit','run'].includes(command)||rest.length!==2)throw Error(HELP);
 const plan=await json(rest[0]);validatePlan(plan,ruleMap,platforms);
 if(command==='audit')return audit(plan,rest[1],options);
 const result=await capture(plan,{out:rest[1],allowRemote:options.allowRemote,browserName:options.browser});
 if(command==='capture')return {evidencePath:result.path,views:result.evidence.views.map(v=>({id:v.id,error:v.error??null,nodes:v.nodes?.length})),scenarios:result.evidence.scenarios.map(s=>({id:s.id,error:s.error??null,checkpoints:s.checkpoints.length}))};
 return audit(plan,result.path,options);
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
   if(Number(process.versions.node.split('.')[0])<26)throw Error('Use a current supported Node.js 26+ release');
   const result=await run(process.argv.slice(2));
   if(result.help)console.log(result.help);
   else if(result.collector)console.log(result.collector);
   else {const {report,...summary}=result;console.log(JSON.stringify(summary,null,2));}
   if(result.verdict==='FAIL')process.exitCode=1;else if(result.verdict==='INCONCLUSIVE'||result.complete===false||result.views?.some(v=>v.error)||result.scenarios?.some(s=>s.error))process.exitCode=2;
 }catch(e){console.error(JSON.stringify({error:e.message||String(e)}));process.exitCode=3;}
}
