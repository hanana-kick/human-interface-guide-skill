import { createHash,randomUUID } from 'node:crypto';
import { mkdir,readFile,rename,rm,stat } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { join,extname } from 'node:path';
import { Readable,Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { assetUrl } from './source.mjs';
import { atomicWrite } from './http.mjs';

export async function downloadMedia({workspace,snapshotId,asset,variant,fetcher=globalThis.fetch,clock=()=>new Date().toISOString(),refresh=false}){
  const url=assetUrl(variant.url);
  if(!url||url!==variant.url)throw new Error('Only indexed Apple HIG assets may be downloaded');
  const ext=extname(new URL(url).pathname).toLowerCase();
  const types={'.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.gif':'image/gif','.webp':'image/webp','.svg':'image/svg+xml','.avif':'image/avif','.mp4':'video/mp4','.mov':'video/quicktime','.webm':'video/webm'};
  if(!types[ext]||!types[ext].startsWith(asset.type+'/'))throw new Error('Unsupported HIG media format; use official URL');
  const max=asset.type==='video'?256*1024*1024:25*1024*1024,dir=join(workspace,'media',asset.type),path=join(dir,createHash('sha256').update(url).digest('hex')+ext);
  await mkdir(dir,{recursive:true,mode:0o700});
  if(!refresh){try{const r=JSON.parse(await readFile(path+'.json','utf8'));if(r.snapshotId===snapshotId&&r.url===url&&r.bytes>0&&(await stat(path)).size===r.bytes)return {...r,path,cacheStatus:'cached'};}catch{/* no valid asset */}}
  const response=await fetcher(url,{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(120000),headers:{Accept:types[ext]}});
  if(response.status!==200){await response.body?.cancel?.();throw new Error('Media download failed: HTTP '+response.status+' ('+url+')');}
  const type=(response.headers.get('content-type')||'').split(';')[0].trim().toLowerCase(),declared=Number(response.headers.get('content-length')||0);
  if(type!==types[ext]&&type!=='application/octet-stream'){await response.body?.cancel?.();throw new Error('Unexpected media content type: '+type);}
  if(declared>max){await response.body?.cancel?.();throw new Error('Media exceeds size limit: '+max+' bytes; use official URL');}
  const temporary=path+'.'+randomUUID()+'.tmp';let bytes=0;
  try{
    if(!response.body)throw new Error('Empty media response');
    const cap=new Transform({transform(chunk,enc,cb){bytes+=chunk.length;cb(bytes>max?new Error('Media exceeds size limit'):null,chunk);}});
    await pipeline(Readable.fromWeb(response.body),cap,createWriteStream(temporary,{flags:'wx',mode:0o600}));
    if(!bytes||(declared&&bytes!==declared))throw new Error('Incomplete media response');
    await rename(temporary,path);
    const record={url,snapshotId,bytes,contentType:type,downloadedAt:clock(),type:asset.type};
    await atomicWrite(path+'.json',JSON.stringify(record)+'\n');
    return {...record,path,cacheStatus:'downloaded'};
  }finally{await rm(temporary,{force:true});}
}
