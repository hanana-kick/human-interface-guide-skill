// Real host lifecycle integration. The model endpoint is a deterministic
// loopback fixture; no real model credentials, user data or remote inference.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {spawn,execFileSync} from 'node:child_process';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {createSnapshotClient} from '../skills/human-interface-guidelines/scripts/lib/snapshot.mjs';
import {dataUrl,markdownUrl,topicUrl} from '../skills/human-interface-guidelines/scripts/lib/source.mjs';
import {hookConfig} from '../skills/human-interface-guidelines/scripts/lib/hooks.mjs';
import {capture} from '../skills/human-interface-guidelines/scripts/verification/browser.mjs';
import {loadVerifiedEvidence,frameIndex} from '../skills/human-interface-guidelines/scripts/verification/evidence.mjs';
import {materializeUnits} from '../skills/human-interface-guidelines/scripts/verification/corpus.mjs';
import {gateStatus} from '../skills/human-interface-guidelines/scripts/verification/gate.mjs';
import {run as verify} from '../skills/human-interface-guidelines/scripts/verify.mjs';

const require=createRequire(import.meta.url);
const pw=require(process.env.HIG_PLAYWRIGHT_MODULE);
const {PNG}=require(process.env.HIG_PNGJS_MODULE);
const width=320,height=240;
const json=async path=>JSON.parse(await readFile(path,'utf8'));
const put=async(path,value)=>writeFile(path,JSON.stringify(value,null,2)+'\n');
const docId=id=>'doc://com.apple.HIG/design/human-interface-guidelines'+(id?'/'+id:'');
const article='Make sure the layout adapts gracefully to the viewport without horizontal overflow.';
function index(id,children=[]){
 return JSON.stringify({identifier:{url:docId(id)},metadata:{role:id?'article':'collection',title:id?'Layout':'HIG'},references:Object.fromEntries(children.map(child=>[docId(child),{type:'topic',role:'article',title:'Layout',url:new URL(topicUrl(child)).pathname}])),topicSections:children.length?[{title:'Topics',identifiers:children.map(docId)}]:[],primaryContentSections:id?[{content:[{type:'heading',text:'Adaptability',anchor:'Adaptability',level:2},{type:'paragraph',inlineContent:[{type:'text',text:article}]}]}]:[]});
}
function markdown(id){
 return '<!-- '+JSON.stringify({framework:'Human Interface Guidelines',identifier:new URL(topicUrl(id)).pathname,role:id?'article':'collection',title:id?'Layout':'HIG'})+' -->\n# '+(id?'Layout':'HIG')+'\n'+(id?'\n## Adaptability\n\n'+article+'\n':'');
}
async function sourceFixture(workspace){
 const records=new Map([[dataUrl(),index('',['layout'])],[dataUrl('layout'),index('layout')],[markdownUrl(),markdown('')],[markdownUrl('layout'),markdown('layout')]]);
 const client=createSnapshotClient({workspace,fetcher:async url=>records.has(url)?new Response(records.get(url)):new Response(null,{status:404})});
 const result=await client.sync();assert.equal(result.complete,true,JSON.stringify(result));return result.snapshotId;
}
function fixtureHtml(bad){
 return '<!doctype html><html lang="en"><head><meta charset="utf-8"><style>html,body{margin:0;padding:0;background:#fff}#surface{height:100vh;width:'+(bad?'calc(100vw + 40px)':'100vw')+';box-sizing:border-box;background:rgb(32,80,128);border-right:8px solid rgb(240,40,40)}</style></head><body><main id="surface"></main></body></html>';
}
function sendJson(res,obj,status=200){res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(obj));}
function events(res,entries){
 res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-cache','connection':'keep-alive'});
 for(const event of entries)res.write('event: '+event.type+'\ndata: '+JSON.stringify(event)+'\n\n');
 res.end();
}
function modelReply(res,host,body,message,n){
 const id='hig_fixture_'+n;
 if(host==='codex'){
   const part={type:'output_text',text:message,annotations:[]};
   const item={id:'msg_'+id,type:'message',role:'assistant',status:'completed',content:[part]};
   const response={id:'resp_'+id,object:'response',model:body.model||'gpt-5.4',created_at:Math.floor(Date.now()/1000),status:'completed',output:[item],usage:{input_tokens:100,input_tokens_details:{cached_tokens:0},output_tokens:10,output_tokens_details:{reasoning_tokens:0},total_tokens:110},end_turn:true};
   events(res,[
    {type:'response.created',response:{...response,status:'in_progress',output:[]}},
    {type:'response.output_item.added',output_index:0,item:{...item,status:'in_progress',content:[]}},
    {type:'response.content_part.added',item_id:item.id,output_index:0,content_index:0,part:{...part,text:''}},
    {type:'response.output_text.delta',item_id:item.id,output_index:0,content_index:0,delta:message},
    {type:'response.output_text.done',item_id:item.id,output_index:0,content_index:0,text:message},
    {type:'response.content_part.done',item_id:item.id,output_index:0,content_index:0,part},
    {type:'response.output_item.done',output_index:0,item},
    {type:'response.completed',response}
   ]);
 }else{
   const item={id:'msg_'+id,type:'message',role:'assistant',model:body.model||'claude-sonnet-4-6',content:[{type:'text',text:message}],stop_reason:'end_turn',stop_sequence:null,usage:{input_tokens:100,output_tokens:10,cache_creation_input_tokens:0,cache_read_input_tokens:0}};
   if(!body.stream){sendJson(res,item);return;}
   events(res,[
    {type:'message_start',message:{...item,content:[],stop_reason:null,usage:{...item.usage,output_tokens:1}}},
    {type:'content_block_start',index:0,content_block:{type:'text',text:''}},
    {type:'content_block_delta',index:0,delta:{type:'text_delta',text:message}},
    {type:'content_block_stop',index:0},
    {type:'message_delta',delta:{stop_reason:'end_turn',stop_sequence:null},usage:{output_tokens:10}},
    {type:'message_stop'}
   ]);
 }
}
async function childRun(bin,args,{cwd,env,deadline=180000}){
 return new Promise((resolve,reject)=>{
   const child=spawn(bin,args,{cwd,env,stdio:['ignore','pipe','pipe']});
   let stdout='',stderr='',timedOut=false;
   child.stdout.on('data',d=>stdout=(stdout+d).slice(-500000));
   child.stderr.on('data',d=>stderr=(stderr+d).slice(-500000));
   const timer=setTimeout(()=>{timedOut=true;child.kill('SIGKILL');},deadline);
   child.on('error',e=>{clearTimeout(timer);reject(e);});
   child.on('close',(code,signal)=>{clearTimeout(timer);resolve({code,signal,timedOut,stdout,stderr});});
 });
}
async function checkedVerify(args){
 const result=await verify(args);
 assert.ok(!result.nextActions?.some(w=>w.action==='repair-execution'),JSON.stringify(result.nextActions?.slice(0,2)));
 return result;
}
async function runHost(host,bin){
 const dir=await mkdtemp(join(tmpdir(),'hig-real-'+host+'-'));
 const workspace=join(dir,'cache'),cwd=join(dir,'project'),home=join(dir,'home');
 await mkdir(cwd,{recursive:true});await mkdir(home,{recursive:true});
 const marker='HIG_HOST_TEST_'+randomUUID();
 let session,stage=0,requestNumber=0,bad=true,failed=null,initialCapture,plan,planPath;
 const transitions=[],auxiliary=[];
 const snapshotId=await sourceFixture(workspace);
 const argsFor=(captureDir,sessionId)=>[planPath,join(captureDir,'evidence.json'),join(captureDir,'review'),'--workspace',workspace,'--session',sessionId];
 async function bind(captureDir){
   const r=await checkedVerify(['review-init',...argsFor(captureDir,session)]);
   assert.ok(r.binding);return r;
 }
 async function review(captureDir,init,expectedBad){
   const evidencePath=join(captureDir,'evidence.json'),prepared=await loadVerifiedEvidence(plan,evidencePath);
   const frame=frameIndex(plan,prepared.evidence).get('view:main');
   assert.ok(frame?.complete,JSON.stringify(frame?.reason));
   const dom=[...frame.treeMap.values()].find(n=>n.attributes.id==='surface');
   assert.ok(dom);
   const screenshot=PNG.sync.read(await readFile(frame.screenshot.path));
   assert.equal(screenshot.width,width);assert.equal(screenshot.height,height);
   const offset=(Math.floor(height/2)*width+width-1)*4;
   const rgb=Array.from(screenshot.data.subarray(offset,offset+3));
   const visualBad=JSON.stringify(rgb)!==JSON.stringify([240,40,40]);
   const domBad=dom.rect.width>width;
   assert.equal(visualBad,expectedBad);assert.equal(domBad,expectedBad);
   assert.deepEqual(rgb,expectedBad?[32,80,128]:[240,40,40]);
   const index=await json(init.indexPath);
   const units=await materializeUnits(index.corpus,index.corpus.units);
   const observations=[{
     captureId:'view:main',
     visual:{inspected:true,screenshotSha256:frame.screenshot.sha256,region:{x:width-8,y:0,width:8,height},status:visualBad?'FAIL':'OK',observation:'Fixture pixel inspection: right edge is RGB '+rgb.join(',')+'.',expected:'Red border visible at the right edge of the viewport',observed:visualBad?'Blue surface at the right edge; the red border lies outside the viewport':'Red border at the right edge'},
     dom:{inspected:true,treeSha256:frame.treeSha256,status:domBad?'FAIL':'OK',observation:'Rendered surface width is '+dom.rect.width+' CSS px for a '+width+' CSS px viewport.',facts:[{nodeId:dom.id,path:'rect.width',value:dom.rect.width}],assertions:[{factIndex:0,op:'lte',expected:width,explanation:'The surface fits the viewport without horizontal overflow'}]}
   }];
   // The source corpus and visual interpretation are deliberately a tiny,
   // deterministic fixture. Screenshot bytes, DOM, engine, receipt, and host
   // lifecycle are real. This is not a whole-corpus semantic HIG benchmark.
   const decisions=units.map(u=>{
     if(u.kind==='heading'||u.kind==='separator')return {unitId:u.id,disposition:'NON_GUIDANCE',reason:'Fixture heading is not a design requirement',basis:{kind:'structural'}};
     assert.equal(u.text.trim(),article);
     return {unitId:u.id,disposition:'APPLICABLE',reason:'The fixture surface must fit its viewport',requirements:[{requirement:'The rendered surface fits the viewport without horizontal overflow.',mode:'structure',featureIds:['surface'],observations}]};
   });
   await put(join(captureDir,'review','reviews','fixture.json'),{binding:index.binding,reviewer:'deterministic-host-protocol-test',decisions});
   const result=await checkedVerify(['full-audit',...argsFor(captureDir,session)]);
   assert.equal(result.ready,true,JSON.stringify(result.nextActions));
   assert.equal(result.remainingWork,0);
   assert.equal(result.verdict,expectedBad?'FAIL':'OK');
   return {result,rgb,measuredWidth:dom.rect.width};
 }
 const server=createServer(async(req,res)=>{
   try{
     const path=new URL(req.url,'http://127.0.0.1').pathname;
     if(req.method==='GET'&&path==='/fixture'){res.writeHead(200,{'content-type':'text/html; charset=utf-8'});res.end(fixtureHtml(bad));return;}
     if(req.method==='GET'&&path.endsWith('/models')){sendJson(res,{object:'list',data:[],has_more:false});return;}
     const chunks=[];for await(const c of req)chunks.push(c);
     const raw=Buffer.concat(chunks).toString('utf8'),body=raw?JSON.parse(raw):{};
     if(path.endsWith('/count_tokens')){sendJson(res,{input_tokens:100});return;}
     if(!path.endsWith('/responses')&&!path.endsWith('/messages')){auxiliary.push(path);sendJson(res,{});return;}
     const serialized=JSON.stringify(body);
     const activation=serialized.match(/'guard-begin' '([A-Za-z0-9_.:-]+)' 'repair'/);
     const continuation=serialized.includes('HIG verification is not complete:');
     const repair=serialized.includes('HIG verification observed product defects.');
     requestNumber++;
     // Provider-side auxiliary calls are allowed, but only actual main
     // conversation context and the specific Stop feedback advance the test.
     if(!serialized.includes(marker)&&!continuation&&!repair){
       auxiliary.push(path);modelReply(res,host,body,'Auxiliary fixture response',requestNumber);return;
     }
     let response;
     if(stage===0){
       assert.ok(activation,'Real SessionStart context with guard-begin/session ID did not reach the model request');
       session=activation[1];
       await checkedVerify(['guard-begin',session,'repair','--workspace',workspace]);
       initialCapture=await bind(join(dir,'defect'));
       transitions.push({step:'session-start-context',sessionId:session,gateActive:true});
       response='PREMATURE_COMPLETION_ATTEMPT_'+marker;
     }else if(stage===1){
       assert.ok(continuation,'Host did not deliver the incomplete-verification Stop reason');
       assert.equal((await gateStatus(session,workspace)).active,true);
       const checked=await review(join(dir,'defect'),initialCapture,true);
       assert.equal((await gateStatus(session,workspace)).receipt,null);
       transitions.push({step:'incomplete-review-blocked',verdict:checked.result.verdict,measuredWidth:checked.measuredWidth,expectedWidth:width,edgePixel:checked.rgb});
       response='DEFECTIVE_COMPLETION_ATTEMPT_'+marker;
     }else if(stage===2){
       assert.ok(repair,'Host did not deliver the measured-defect Stop reason');
       assert.equal((await gateStatus(session,workspace)).active,true);
       bad=false;
       const freshDir=join(dir,'repaired');
       await capture(plan,{out:freshDir,playwrightModule:pw});
       const init=await bind(freshDir),checked=await review(freshDir,init,false);
       assert.equal((await gateStatus(session,workspace)).receipt.verdict,'OK');
       transitions.push({step:'observed-defect-blocked-and-repaired',verdict:checked.result.verdict,measuredWidth:checked.measuredWidth,expectedWidth:width,edgePixel:checked.rgb});
       response='FIXED_AND_VERIFIED_'+marker;
     }else throw Error('Unexpected continuation after an independently verified OK; receipt or host gate did not close');
     stage++;
     modelReply(res,host,body,response,requestNumber);
   }catch(e){
     failed=e;console.error(host+' fixture error: '+e.stack);
     if(!res.headersSent)sendJson(res,{error:{type:'invalid_request_error',message:'Local fixture test failed: '+e.message}},400);else res.end();
   }
 });
 try{
   await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
   const base='http://127.0.0.1:'+server.address().port;
   plan={version:1,platform:'web',scope:'Isolated host lifecycle test fixture',higSnapshotId:snapshotId,views:[{id:'main',url:base+'/fixture',viewport:{width,height},readySelector:'#surface'}],scenarios:[],requiredRules:['UI-OVERFLOW'],reviewScope:{features:[{id:'surface',description:'Viewport fitting surface',state:'present',views:['main'],scenarios:[]}]}};
   planPath=join(dir,'plan.json');await put(planPath,plan);
   await capture(plan,{out:join(dir,'defect'),playwrightModule:pw});
   const env={PATH:process.env.PATH,HOME:home,USER:process.env.USER||'runner',LANG:'C.UTF-8',TERM:'dumb',XDG_CONFIG_HOME:join(home,'config'),XDG_CACHE_HOME:join(home,'cache'),NO_PROXY:'127.0.0.1,localhost',HIG_FIXTURE_TOKEN:'local-test-only'};
   let args;
   if(host==='codex'){
     env.CODEX_HOME=join(home,'.codex');
     await mkdir(env.CODEX_HOME,{recursive:true});
     await put(join(env.CODEX_HOME,'hooks.json'),hookConfig('codex',{workspace}));
     const config=['model="gpt-5.4"','model_provider="hig_fixture"','approval_policy="never"','sandbox_mode="read-only"','[model_providers.hig_fixture]','name="HIG loopback fixture"','base_url='+JSON.stringify(base+'/v1'),'env_key="HIG_FIXTURE_TOKEN"','wire_api="responses"','requires_openai_auth=false','supports_websockets=false','request_max_retries=0','stream_max_retries=0','stream_idle_timeout_ms=60000'].join('\n')+'\n';
     await writeFile(join(env.CODEX_HOME,'config.toml'),config);
     // One-off approval of the exact generated repository hooks in this
     // isolated CI fixture, not a global user trust or sandbox override.
     args=['exec','--json','--skip-git-repo-check','--dangerously-bypass-hook-trust',marker];
   }else{
     env.CLAUDE_CONFIG_DIR=join(home,'.claude');
     Object.assign(env,{ANTHROPIC_BASE_URL:base,ANTHROPIC_API_KEY:'local-test-only',CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC:'1',DISABLE_TELEMETRY:'1',DISABLE_AUTOUPDATER:'1',DISABLE_PROMPT_CACHING:'1'});
     await mkdir(env.CLAUDE_CONFIG_DIR,{recursive:true});
     const settingsPath=join(dir,'claude-settings.json');
     await put(settingsPath,hookConfig('claude-code',{workspace}));
     args=['-p',marker,'--output-format','stream-json','--verbose','--settings',settingsPath,'--setting-sources','user','--model','claude-sonnet-4-6','--tools','','--max-turns','6'];
   }
   const version=execFileSync(bin,['--version'],{env,encoding:'utf8',timeout:20000}).trim();
   console.log(JSON.stringify({host,version,test:'real CLI lifecycle',model:'loopback deterministic fixture',source:'synthetic pinned layout fixture'}));
   const processResult=await childRun(bin,args,{cwd,env});
   if(failed||processResult.code!==0||stage!==3){
     console.error(JSON.stringify({host,stage,session,auxiliary,code:processResult.code,timedOut:processResult.timedOut,stdout:processResult.stdout.slice(-16000),stderr:processResult.stderr.slice(-16000)}));
   }
   if(failed)throw failed;
   assert.equal(processResult.timedOut,false,host+' timed out');
   assert.equal(processResult.code,0,processResult.stderr.slice(-3000));
   assert.equal(stage,3,'Expected two actual host continuations and final completion');
   assert.ok(processResult.stdout.includes('FIXED_AND_VERIFIED_'+marker),'Host did not deliver the final response');
   const closed=await gateStatus(session,workspace);
   assert.equal(closed.active,false,'Real Stop hook did not close gate');
   assert.equal(closed.receipt.verdict,'OK');
   assert.ok(closed.completedAt);
   transitions.push({step:'actual-host-stop-allowed',gateActive:closed.active,receipt:closed.receipt.verdict});
   console.log(JSON.stringify({host,version,mainModelRequests:stage,auxiliaryRequests:auxiliary.length,transitions,result:'OK'}));
 }finally{
   server.closeAllConnections();
   await new Promise(resolve=>server.close(resolve));
   await rm(dir,{recursive:true,force:true});
 }
}
const hosts=[['codex',process.env.HIG_CODEX_BIN],['claude-code',process.env.HIG_CLAUDE_BIN]];
let failures=0;
for(const [host,bin] of hosts){
 try{assert.ok(bin,'Missing '+host+' executable');await runHost(host,bin);}
 catch(e){failures++;console.error(JSON.stringify({host,result:'FAIL',reason:e.message}));}
}
if(failures)process.exitCode=1;
