import { topicId, topicUrl, createClient, run } from "../skills/human-interface-guidelines/scripts/hig.mjs";
import test from "node:test";
const ROOT="/design/human-interface-guidelines";

function fakeDoc(id,title,role,body) {
  return "<!--\n"+JSON.stringify({framework:"Human Interface Guidelines",identifier:ROOT+(id?"/"+id:""),role,title})+"\n-->\n\n# "+title+"\n\n"+body;
}

async function selfTest() {
  const assert=(condition,message)=>{if(!condition)throw new Error(message);};
  const rejects=async(fn,message)=>{let failed=false;try{await fn();}catch{failed=true;}assert(failed,message);};
  const link=(title,id)=>`[${title}](/design/Human-Interface-Guidelines/${id})`;
  let revision=1;
  const docs=new Map([
    ["",fakeDoc("","HIG","collection","## Topics\n"+link("Components","components")+"\n\nComponent guidance\n\n"+link("Foundations","foundations"))],
    ["components",fakeDoc("components","Components","collectionGroup","## Topics\n"+link("Navigation and search","navigation-and-search"))],
    ["navigation-and-search",fakeDoc("navigation-and-search","Navigation and search","collectionGroup","## Topics\n"+link("Sidebars","sidebars")+"\n\nNavigate areas of an app.\n\n---\nFooter")],
    ["foundations",fakeDoc("foundations","Foundations","collectionGroup","## Topics\n"+link("Layout","layout")+"\n\nArrange content.\n"+link("Layout","layout")+"\n\n[External](https://example.com)")]
  ]);
  const requests=[];
  const fetcher=async(url,options)=>{
    requests.push({url,options});
    const id=topicId(url);
    const markdown=id==="sidebars"?fakeDoc(id,"Sidebars","article","Revision "+revision):docs.get(id);
    return {ok:!!markdown,status:markdown?200:404,text:async()=>markdown||"",headers:{get:()=>null}};
  };
  const client=createClient(fetcher,()=>"2026-01-01T00:00:00Z");
  assert(topicId("https://developer.apple.com/design/Human-Interface-Guidelines/Sidebars#Overview")==="sidebars","Canonical URL normalization");
  await rejects(()=>client.get("https://example.com/design/human-interface-guidelines/sidebars"),"Reject external URLs");
  const list=await client.list();
  assert(list.topics.length===2&&list.topics[0].id==="components","Root listing");
  const result=await client.search("sidebar");
  assert(result.results[0]?.id==="sidebars"&&result.errors.length===0,"Nested discovery and keyword search");
  assert((await client.list("foundations")).topics.length===1,"Duplicate and external links excluded");
  const first=await client.get("sidebars");revision=2;const second=await client.get("sidebars");
  assert(first.markdown.includes("Revision 1")&&second.markdown.includes("Revision 2"),"Fresh retrieval on every call");
  assert(requests.every(r=>r.options.cache==="no-store"&&r.options.headers["Cache-Control"]==="no-cache"&&r.options.redirect==="error"),"No stale local cache or cross-origin redirects");
  assert(second.url===topicUrl("sidebars")&&second.retrievedAt==="2026-01-01T00:00:00Z","Source provenance");
  const batch=await run(["get","sidebars","foundations"],client);
  assert(batch.documents.length===2,"Multiple documents");
  await rejects(()=>client.get("missing"),"Missing document must fail");
  await rejects(()=>createClient(async()=>({ok:true,text:async()=>"<html>bad</html>"})).get("sidebars"),"Reject invalid response");
  docs.delete("components");
  const partial=await client.search("layout");
  assert(partial.errors.length===1&&partial.results[0]?.id==="layout","Report partial retrieval without dropping working groups");
  await rejects(()=>run(["invalid"],client),"Invalid command must fail");
  return "12 checks passed (mocked Apple responses; no network)";
}

test("live retrieval contract using synthetic responses", async()=>{console.log(await selfTest());});
