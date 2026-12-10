import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { createSnapshotClient } from './snapshot.mjs';

// A hook is an explicit event, never a time-based refresh. Only the host's
// approved startup/resume matcher schedules it. No transcript or project data
// is read or sent to Apple.
export async function runSessionHook(clientOptions={}){
  const deadline=AbortSignal.timeout(90000),fetcher=clientOptions.fetcher||globalThis.fetch;
  const client=createSnapshotClient({...clientOptions,fetcher:(url,options)=>{
    deadline.throwIfAborted();
    const signals=options?.signal?[deadline,options.signal]:[deadline];
    return fetcher(url,{...options,signal:AbortSignal.any(signals)});
  }});
  let failure;
  try{
    const result=await client.sync();
    if(result.complete)return {continue:true};
    failure=result.errors?.[0]?.message||'Incomplete HIG synchronization';
  }catch(error){failure=error.message||String(error);}
  let status;
  try{status=await client.status();}catch{/* invalid or absent local snapshot */}
  const retained=status?.initialized?'Using the previous HIG snapshot checked at '+status.syncedAt+'.':'No usable HIG snapshot exists. Run sync manually or use official Apple pages.';
  return {continue:true,systemMessage:'HIG session refresh failed: '+String(failure).slice(0,400)+'. '+retained};
}

const posixQuote=value=>"'"+value.replaceAll("'","'\"'\"'")+"'";
const psQuote=value=>"'"+value.replaceAll("'","''")+"'";
export function hookConfig(agent,{scriptPath=fileURLToPath(new URL('../hig.mjs',import.meta.url)),nodePath=process.execPath,platform=process.platform,workspace}={}){
  if(!['codex','claude-code'].includes(agent))throw new Error('Supported hook config targets: codex, claude-code');
  const handler=(arguments_,statusMessage)=>{
    const args=[resolve(scriptPath),...arguments_,...(workspace?['--workspace',resolve(workspace)]:[])];
    const command=[nodePath,...args].map(posixQuote).join(' ');
    return agent==='claude-code'?{type:'command',command:nodePath,args,timeout:120}:{
      type:'command',command,timeout:120,statusMessage,
      ...(platform==='win32'?{commandWindows:'& '+[nodePath,...args].map(psQuote).join(' ')}:{}),
    };
  };
  return {hooks:{
    SessionStart:[
      {matcher:'startup|resume',hooks:[handler(['hook','--session-context'],'Refreshing Apple HIG')]},
      {matcher:'clear|compact',hooks:[handler(['hook','--context-only'],'Restoring HIG verification context')]},
    ],
    Stop:[{hooks:[handler(['stop-hook'],'Checking HIG verification completion')]}],
  }};
}
