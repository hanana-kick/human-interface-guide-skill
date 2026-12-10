import test from 'node:test';
import assert from 'node:assert/strict';
import { ROOT, ORIGIN, topicId, topicUrl, markdownUrl, dataUrl, parseMarkdown, parseIndex, parseLinks } from '../skills/human-interface-guidelines/scripts/lib/source.mjs';

const identifier = id => `doc://com.apple.HIG${ROOT}${id ? `/${id}` : ''}`;
const reference = (id, role = 'article') => ({ type: 'topic', identifier: identifier(id), url: `${ROOT}/${id}`, title: id, role, abstract: [{ type: 'text', text: `About ${id}.` }] });
const document = (id = '', topics = []) => ({
  identifier: { url: identifier(id) }, metadata: { title: id || 'HIG', role: 'collectionGroup' },
  abstract: [{ type: 'text', text: 'A synthetic collection.' }],
  topicSections: [{ anchor: 'Topics', identifiers: topics.map(identifier) }],
  references: Object.fromEntries(topics.map(child => [identifier(child), reference(child)])),
});

test('normalizes official topic identities, fragments, Markdown paths and nested IDs', () => {
  for (const input of ['LAYOUT', '/design/Human-Interface-Guidelines/Layout', `${ORIGIN}${ROOT}/Layout.md#Adaptability`, identifier('LAYOUT')]) {
    assert.equal(topicId(input), 'layout');
  }
  assert.equal(topicId(`${ORIGIN}${ROOT}.md`), '');
  assert.equal(topicId('group/new-topic'), 'group/new-topic');
  assert.equal(topicUrl('group/new-topic'), `${ORIGIN}${ROOT}/group/new-topic`);
  assert.equal(markdownUrl('layout'), `${ORIGIN}${ROOT}/layout.md`);
  assert.equal(dataUrl(''), `${ORIGIN}/tutorials/data${ROOT}.json`);
});

test('rejects external hosts, credentials, queries, traversal and encoded paths', () => {
  for (const input of [
    'https://example.com/design/human-interface-guidelines/layout',
    'https://user@developer.apple.com/design/human-interface-guidelines/layout',
    'https://developer.apple.com:8443/design/human-interface-guidelines/layout',
    'https://developer.apple.com/design/human-interface-guidelines/../layout',
    `${ROOT}/%2e%2e/layout`, `${ROOT}/layout?locale=ko-KR`, `${ROOT}\\layout`,
    'group//child', '../layout', 'doc://com.apple.documentation/design/human-interface-guidelines/layout',
  ]) assert.throws(() => topicId(input), input);
});

test('reads real-shaped Markdown metadata and wrapped abstract', () => {
  const text = `<!--\n${JSON.stringify({ framework: 'Human Interface Guidelines', identifier: `${ROOT}/layout`, title: 'Layout', role: 'article' })}\n-->\n\n# Layout\n\nA paragraph\non two lines.\n## Discussion\nBody.`;
  const result = parseMarkdown(text, 'layout');
  assert.equal(result.description, 'A paragraph on two lines.');
  assert.equal(result.markdown, text);
  assert.equal(result.title, 'Layout');
  assert.throws(() => parseMarkdown(text, 'buttons'), /identity/);
  assert.throws(() => parseMarkdown(text.replace('# Layout', 'Layout'), 'layout'), /heading/);
  assert.throws(() => parseMarkdown('<html>unavailable</html>', 'layout'), /metadata/);
});

test('uses explicit roles and topicSections, with related and ancestor refs kept separate', () => {
  const source = document('components', ['nested', 'leaf']);
  source.references[identifier('nested')] = reference('nested', 'collectionGroup');
  source.references[identifier('leaf')].abstract = [];
  source.references[identifier('related')] = reference('related');
  source.references[identifier('')] = { ...reference(''), title: 'HIG', url: ROOT };
  source.hierarchy = { paths: [[identifier('')]] };
  const result = parseIndex(JSON.stringify(source), 'components');
  assert.deepEqual(result.topics.map(t => [t.id, t.role]), [['nested', 'collectionGroup'], ['leaf', 'article']]);
  assert.equal(result.topics[0].description, 'About nested.');
  assert.equal(result.topics[1].description, '');
  assert.equal(result.links.find(l => l.id === '').relation, 'ancestor');
  assert.equal(result.links.find(l => l.id === 'related').relation, 'related');
  assert.equal(result.topics[0].section, 'Topics');
});

test('does not drop article-role nodes that define children', () => {
  const source = document('parent', ['child']);
  source.metadata.role = 'article';
  assert.equal(parseIndex(source, 'parent').topics[0].id, 'child');
});

test('reports missing topic references and malformed catalog identities', () => {
  const source = document('', ['missing']);
  source.references = {};
  assert.throws(() => parseIndex(source), /Missing HIG topic reference/);
  assert.throws(() => parseIndex('{}'), /namespace/);
  assert.throws(() => parseIndex('{'), /invalid JSON/);
  assert.throws(() => parseIndex(document('layout'), 'buttons'), /identity/);
  const missingRole = document('', ['child']);
  delete missingRole.references[identifier('child')].role;
  assert.throws(() => parseIndex(missingRole), /Missing HIG topic role/);
});

test('extracts inline and reference links with case normalization, anchors and sections', () => {
  const text = `# Layout\n## Adaptability\nRead [type](/design/Human-Interface-Guidelines/Typography#Supporting-Dynamic-Type) and [local](#Size-classes).\n[Sidebar][side]\n[side]: ${ORIGIN}${ROOT}/Sidebars\n<doc://com.apple.HIG/design/Human-Interface-Guidelines/buttons>\n`;
  assert.deepEqual(parseLinks(text, 'layout').map(l => [l.id, l.url, l.section]), [
    ['typography', `${ORIGIN}${ROOT}/typography#Supporting-Dynamic-Type`, 'Adaptability'],
    ['layout', `${ORIGIN}${ROOT}/layout#Size-classes`, 'Adaptability'],
    ['sidebars', `${ORIGIN}${ROOT}/sidebars`, 'Adaptability'],
    ['buttons', `${ORIGIN}${ROOT}/buttons`, 'Adaptability'],
  ]);
});

test('ignores images, code examples, metadata and non-HIG links', () => {
  const text = `<!-- [meta](${ROOT}/meta) -->\n![image](${ROOT}/image)\n![image](<${ORIGIN}${ROOT}/image>)\n[external](https://example.com)\n\`[inline](${ROOT}/inline)\`\n\`\`\`md\n[code](${ROOT}/code)\n\`\`\`\n[ok](${ROOT}/layout) [duplicate](${ROOT}/layout)\n`;
  assert.deepEqual(parseLinks(text).map(link => link.id), ['layout']);
});
