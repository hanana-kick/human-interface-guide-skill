export const ROOT = '/design/human-interface-guidelines';
export const ORIGIN = 'https://developer.apple.com';

const SLUG = '[a-z0-9]+(?:-[a-z0-9]+)*';
const ID = new RegExp(`^${SLUG}(?:/${SLUG})*$`, 'i');
const HIG_PATH = new RegExp(`^${ROOT}(?:/(${SLUG}(?:/${SLUG})*))?(?:\\.md)?/?$`, 'i');

/** Normalize identities before constructing URLs or filenames. Never normalize away traversal. */
export function topicId(input = '') {
  if (typeof input !== 'string') throw new Error('Expected a HIG topic ID or official URL');
  const value = input.trim();
  if (!value) return '';
  if (/[\\\s?]/.test(value)) throw new Error(`Invalid HIG topic: ${value}`);
  const path = value.split('#', 1)[0];
  if (ID.test(path)) return path.toLowerCase();
  const officialPath = path.replace(/^https:\/\/developer\.apple\.com(?=\/)/i, '')
    .replace(/^doc:\/\/com\.apple\.HIG(?=\/)/i, '');
  const match = officialPath.match(HIG_PATH);
  if (!match) throw new Error(`Only official Apple HIG topics are accepted: ${value}`);
  return (match[1] || '').toLowerCase();
}

export function topicUrl(id = '') {
  const normalized = topicId(id);
  return `${ORIGIN}${ROOT}${normalized ? `/${normalized}` : ''}`;
}

export function markdownUrl(id = '') { return `${topicUrl(id)}.md`; }
export function dataUrl(id = '') { return `${ORIGIN}/tutorials/data${new URL(topicUrl(id)).pathname}.json`; }

function plainInline(value) {
  if (!Array.isArray(value)) return '';
  return value.map(part => {
    if (typeof part.text === 'string') return part.text;
    if (typeof part.code === 'string') return part.code;
    if (typeof part.title === 'string') return part.title;
    return plainInline(part.inlineContent);
  }).join('').replace(/\s+/g, ' ').trim();
}

function nonempty(value) { return typeof value === 'string' && value.trim().length > 0; }

function assertIdentity(identifier, id, title, role) {
  if (!nonempty(identifier) || topicId(identifier) !== id || !nonempty(title) || !nonempty(role)) {
    throw new Error(`Unexpected Apple HIG document identity: ${topicUrl(id)}`);
  }
}

/** The Markdown endpoint carries a JSON comment followed by the authored document. */
export function parseMarkdown(body, id = '') {
  id = topicId(id);
  if (typeof body !== 'string') throw new Error('Expected Apple HIG Markdown text');
  const metadataMatch = body.match(/^\s*<!--\s*(\{[\s\S]*?\})\s*-->/);
  if (!metadataMatch) throw new Error('Apple HIG Markdown metadata is missing');
  let metadata;
  try { metadata = JSON.parse(metadataMatch[1]); }
  catch { throw new Error('Apple HIG Markdown metadata is invalid JSON'); }
  if (metadata.framework !== 'Human Interface Guidelines') throw new Error('Unexpected Apple HIG framework');
  assertIdentity(metadata.identifier, id, metadata.title, metadata.role);
  const content = body.slice(metadataMatch[0].length).replace(/\r\n?/g, '\n');
  const heading = content.match(/^#\s+(.+)$/m);
  if (!heading) throw new Error('Apple HIG document heading is missing');
  const afterHeading = content.slice(heading.index + heading[0].length).trimStart();
  const firstParagraph = afterHeading.split(/\n\s*\n|\n(?=#{1,6}\s)/, 1)[0];
  const description = /^(?:#{1,6}\s|!\[|---)/.test(firstParagraph) ? '' : firstParagraph.replace(/\s+/g, ' ').trim();
  return { id, title: metadata.title, role: metadata.role, description, url: topicUrl(id), markdown: body };
}

function isHigReference(value) {
  return typeof value === 'string' && /^(?:doc:\/\/com\.apple\.hig\/|(?:https:\/\/developer\.apple\.com)?\/design\/human-interface-guidelines(?:[/.#]|$))/i.test(value);
}

function referenceRecord(reference, identifier) {
  const value = reference?.url || identifier;
  if (!isHigReference(value)) return null;
  const id = topicId(value);
  if (!nonempty(reference?.title)) throw new Error(`Missing HIG reference title: ${value}`);
  const fragment = value.includes('#') ? value.slice(value.indexOf('#')) : '';
  return { id, title: reference.title, role: reference.role || 'link', description: plainInline(reference.abstract), url: topicUrl(id) + fragment };
}

/** DocC topicSections define hierarchy; references also contains ancestors and inline links. */
export function parseIndex(body, id = '') {
  id = topicId(id);
  let document;
  try { document = typeof body === 'string' ? JSON.parse(body) : body; }
  catch { throw new Error('Apple HIG catalog response is invalid JSON'); }
  if (!document || Array.isArray(document) || typeof document !== 'object') throw new Error('Invalid Apple HIG catalog response');
  const identifier = document.identifier?.url;
  if (typeof identifier !== 'string' || !/^doc:\/\/com\.apple\.HIG\//i.test(identifier)) throw new Error('Unexpected Apple HIG DocC namespace');
  assertIdentity(identifier, id, document.metadata?.title, document.metadata?.role);
  const references = document.references || {};
  const sections = document.topicSections || [];
  if (!Array.isArray(sections) || typeof references !== 'object' || Array.isArray(references)) throw new Error('Invalid Apple HIG topic sections');
  const topics = [];
  const seenTopics = new Set();
  for (const section of sections) {
    if (!Array.isArray(section.identifiers)) throw new Error('Invalid Apple HIG topic identifiers');
    for (const child of section.identifiers) {
      const reference = references[child];
      if (!reference) {
        if (isHigReference(child)) throw new Error(`Missing HIG topic reference: ${child}`);
        continue;
      }
      const topic = referenceRecord(reference, child);
      if (!topic) continue;
      if (!nonempty(reference.role)) throw new Error(`Missing HIG topic role: ${child}`);
      const sectionName = section.title || section.anchor || 'Topics';
      const key = `${topic.id}\n${sectionName}`;
      if (seenTopics.has(key)) continue;
      seenTopics.add(key);
      topics.push({ ...topic, section: sectionName });
    }
  }
  const topicIds = new Set(topics.map(topic => topic.id));
  const ancestorIds = new Set();
  for (const path of document.hierarchy?.paths || []) {
    for (const ancestor of path) {
      if (isHigReference(ancestor)) ancestorIds.add(topicId(ancestor));
    }
  }
  const links = [];
  const seenLinks = new Set();
  for (const [key, reference] of Object.entries(references)) {
    if (!['topic', 'link'].includes(reference.type)) continue;
    const link = referenceRecord(reference, key);
    if (!link || seenLinks.has(link.url)) continue;
    seenLinks.add(link.url);
    links.push({ ...link, relation: topicIds.has(link.id) ? 'topic' : ancestorIds.has(link.id) ? 'ancestor' : 'related' });
  }
  return { id, title: document.metadata.title, role: document.metadata.role, description: plainInline(document.abstract), url: topicUrl(id), topics, links, ...doccDetails(document, id) };
}

function visibleLines(markdown) {
  let fence = null;
  let comment = false;
  return markdown.replace(/\r\n?/g, '\n').split('\n').map(line => {
    if (comment) { if (line.includes('-->')) comment = false; return ''; }
    if (line.trimStart().startsWith('<!--')) { comment = !line.includes('-->'); return ''; }
    const marker = line.match(/^\s*(`{3,}|~{3,})/);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1][0] === fence[0] && marker[1].length >= fence.length) fence = null;
      return '';
    }
    return fence ? '' : line.replace(/(`+)[^`]*?\1/g, '');
  });
}

/** Extract navigable HIG references, preserving section anchors and ignoring code/images. */
export function parseLinks(markdown, id = '') {
  id = topicId(id);
  const lines = visibleLines(markdown);
  const definitions = new Map();
  for (const line of lines) {
    const match = line.match(/^\s*\[([^\]]+)\]:\s*<?([^\s>]+)>?/);
    if (match) definitions.set(match[1].trim().toLowerCase(), match[2]);
  }
  const links = [];
  const seen = new Set();
  let section = '';
  const add = (title, destination) => {
    if (!destination) return;
    if (destination.startsWith('#')) destination = topicUrl(id) + destination;
    if (!isHigReference(destination)) return;
    let target;
    try { target = topicId(destination); } catch { return; }
    const fragment = destination.includes('#') ? destination.slice(destination.indexOf('#')) : '';
    const url = topicUrl(target) + fragment;
    const key = `${url}\n${section}`;
    if (seen.has(key)) return;
    seen.add(key);
    links.push({ id: target, title: title.trim(), url, section });
  };
  for (const sourceLine of lines) {
    const line = sourceLine.replace(/!\[[^\]\n]*\]\(\s*<?[^\s)>]+>?(?:\s+["'][^"']*["'])?\s*\)/g, '');
    const heading = line.match(/^#{1,6}\s+(.+?)\s*#*$/);
    if (heading) section = heading[1];
    if (/^\s*\[[^\]]+\]:/.test(line)) continue;
    // Apple HIG paths and anchors do not contain whitespace; support optional Markdown titles.
    for (const match of line.matchAll(/(!?)\[([^\]\n]+)\]\(\s*<?([^\s)>]+)>?(?:\s+["'][^"']*["'])?\s*\)/g)) {
      if (!match[1]) add(match[2], match[3]);
    }
    for (const match of line.matchAll(/(!?)\[([^\]\n]+)\]\[([^\]\n]*)\]/g)) {
      if (!match[1]) add(match[2], definitions.get((match[3] || match[2]).trim().toLowerCase()));
    }
    for (const match of line.matchAll(/<((?:https:\/\/|doc:\/\/)[^\s>]+)>/g)) add(match[1], match[1]);
  }
  return links;
}


export function assetUrl(value) {
  if (typeof value !== 'string' || /[\s\\?#]|%2e|%2f|%5c|%00/i.test(value)) return null;
  const path=value.replace(/^https:\/\/developer\.apple\.com(?=\/)/i,'').replace(/^\/?(?:tutorials\/)?(images|videos)\//,'/$1/');
  if(!/^\/(?:images|videos)\/com\.apple\.HIG\/[a-z0-9._~@%+-]+(?:\/[a-z0-9._~@%+-]+)*$/i.test(path) || path.split('/').some(x=>x==='.'||x==='..'))return null;
  return ORIGIN+'/tutorials'+path;
}

export function doccDetails(document,id) {
  const refs=document.references||{},sections=[],assets=new Map();
  let current={title:document.metadata.title,anchor:null,url:topicUrl(id),level:1};
  function add(key,location,relation='body'){
    const ref=refs[key];
    if(!ref||!['image','video'].includes(ref.type))return;
    if(!assets.has(key))assets.set(key,{id:key,type:ref.type,alt:ref.alt??null,poster:ref.poster??null,variants:(ref.variants||[]).filter(v=>typeof v.url==='string').map(v=>({url:assetUrl(v.url),original:v.url,traits:v.traits||[],svgID:v.svgID??null})),locations:[]});
    const entry=assets.get(key),loc={section:location.title,anchor:location.anchor,sourceUrl:location.url,relation};
    if(!entry.locations.some(x=>JSON.stringify(x)===JSON.stringify(loc)))entry.locations.push(loc);
    if(relation!=='poster'&&typeof ref.poster==='string'&&ref.poster!==key)add(ref.poster,location,'poster');
  }
  function visit(node){
    if(Array.isArray(node)){for(const child of node)visit(child);return;}
    if(!node||typeof node!=='object')return;
    if(node.type==='heading'&&typeof node.text==='string'&&typeof node.anchor==='string'&&node.anchor){
      current={title:node.text,anchor:node.anchor,url:topicUrl(id)+'#'+node.anchor,level:node.level||2};sections.push(current);
    }
    if(['image','video'].includes(node.type)&&typeof node.identifier==='string')add(node.identifier,current);
    for(const [key,val] of Object.entries(node))if(!['metadata','identifier','anchor'].includes(key)&&val&&typeof val==='object')visit(val);
  }
  visit(document.primaryContentSections||[]);
  for(const [key,ref] of Object.entries(refs))if(['image','video'].includes(ref?.type)&&!assets.has(key))add(key,{title:document.metadata.title,anchor:null,url:topicUrl(id)},'reference');
  return {sections,media:[...assets.values()]};
}
export function sectionLines(markdown,details){
  const result=[{title:details.title,anchor:null,url:details.url,lineStart:1,level:1}],official=details.sections||[];
  let cursor=0;
  for(const [index,line] of markdown.replace(/\r\n?/g,'\n').split('\n').entries()){
    const h=line.match(/^(#{2,6})\s+(.+?)\s*#*\s*$/);
    if(!h)continue;
    const title=h[2].replace(/[*_\x60]/g,'').trim();
    const n=official.findIndex((s,i)=>i>=cursor&&s.title===title&&s.level===h[1].length);
    if(n>=0){cursor=n+1;result.push({...official[n],lineStart:index+1});}
    else result.push({title,anchor:null,url:details.url,lineStart:index+1,level:h[1].length});
  }
  return result;
}
