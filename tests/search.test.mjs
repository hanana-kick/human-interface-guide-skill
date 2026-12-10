import assert from "node:assert/strict";
import test from "node:test";
import { grepDocuments, searchDocuments } from "../skills/human-interface-guidelines/scripts/lib/search.mjs";

function doc(id, title, markdown, description = "") {
  return { id, title, markdown, description, url: `https://developer.apple.com/design/human-interface-guidelines/${id}` };
}

test("full-text search discovers a concept that is absent from title and abstract", () => {
  const document = doc("feedback", "Status", "<!--\n{\"secret\":\"hiddenword\"}\n-->\n# Status\n\n## Errors\nHelp people recover unsaved changes.\n\n---\nCopyright © 2026 Apple Inc. All rights reserved.");
  const result = searchDocuments([document], "recover unsaved");
  assert.equal(result.total, 1);
  assert.deepEqual(result.results[0].matchedTerms, ["recover", "unsaved"]);
  assert.equal(result.results[0].snippet.section, "Status > Errors");
  assert.equal(result.results[0].snippet.lineStart, 6);
  assert.equal(result.results[0].snippet.lineEnd, 7);
  assert.match(result.results[0].snippet.text, /Help people recover unsaved changes/);
  assert.equal(searchDocuments([document], "hiddenword").total, 0);
  assert.equal(searchDocuments([document], "copyright").total, 0);
});

test("title and abstract weighting provides useful ordering without substring matches", () => {
  const documents = [
    doc("body", "An overview", "# Overview\nNavigation helps people.\nNavigation remains consistent."),
    doc("title", "Navigation", "# Controls\nChoose a destination."),
    doc("substring", "Navigationless", "# An unrelated guide\nSomething else."),
  ];
  const result = searchDocuments(documents, "navigation");
  assert.equal(result.total, 2);
  assert.equal(result.results[0].id, "title");
  assert.ok(result.results[0].score > result.results[1].score);
  assert.equal(searchDocuments([doc("art", "Cart", "Start a cart.")], "art").total, 0);
  const catalog = searchDocuments([{ id: "outline", title: "Structure", description: "Use navigation to organize work.", url: "https://example.test/outline" }], "navigation");
  assert.equal(catalog.total, 1);
  assert.equal(catalog.results[0].snippet, null);
});

test("search ignores link destinations and handles normalized Unicode words", () => {
  const document = doc("unicode", "접근성", "# 접근성\nCafé experience.\n[Visit guidance](https://example.test/unseenword)\nＦｏｃｕｓ controls.");
  assert.equal(searchDocuments([document], "cafe\u0301").total, 1);
  assert.equal(searchDocuments([document], "접근성").total, 1);
  assert.equal(searchDocuments([document], "FOCUS").total, 1);
  assert.equal(searchDocuments([document], "unseenword").total, 0);
});

test("ranking and pagination are deterministic regardless of input order", () => {
  const documents = ["z", "a", "m"].map(id => doc(id, "Layout", "# Layout\nStable grouping."));
  const all = searchDocuments(documents, "grouping");
  assert.deepEqual(all.results.map(result => result.id), ["a", "m", "z"]);
  assert.deepEqual(searchDocuments([...documents].reverse(), "grouping"), all);
  const page = searchDocuments(documents, "grouping", { offset: 1, limit: 1 });
  assert.equal(page.total, 3);
  assert.equal(page.results.length, 1);
  assert.equal(page.results[0].id, "m");
  assert.deepEqual(searchDocuments(documents, "grouping", { offset: 10 }).results, []);
});

test("grep provides literal or regex line evidence with section context", () => {
  const document = doc("errors", "Errors", "<!-- metadata: retry -->\n# Errors\n\n## Recovery\nRetry [A+B] safely.\nKeep work intact.\nretry the request.\n\nCopyright © 2026 Apple Inc. Retry notice.");
  const literal = grepDocuments([document], "[A+B]", { context: 1 });
  assert.equal(literal.total, 1);
  assert.deepEqual(literal.results[0], {
    id: "errors", title: "Errors", url: document.url,
    line: 5, lineStart: 4, lineEnd: 6, section: "Errors > Recovery",
    text: "## Recovery\nRetry [A+B] safely.\nKeep work intact.",
  });
  const regex = grepDocuments([document], "^retry", { regex: true, context: 0 });
  assert.equal(regex.total, 2);
  assert.deepEqual(regex.results.map(result => result.line), [5, 7]);
  assert.equal(grepDocuments([document], "Retry", { caseSensitive: true }).total, 1);
  assert.equal(grepDocuments([document], "metadata").total, 0);
  assert.equal(grepDocuments([document], "Copyright").total, 0);
});

test("grep pages matches by document ID then line and normalizes literal text", () => {
  const documents = [doc("b", "Second", "# Second\nＦＯＣＵＳ here."), doc("a", "First", "# First\nFocus there.\nFocus again.")];
  const result = grepDocuments(documents, "focus", { offset: 1, limit: 1, context: 0 });
  assert.equal(result.total, 3);
  assert.deepEqual(result.results.map(match => [match.id, match.line]), [["a", 3]]);
  assert.equal(grepDocuments(documents, "never").total, 0);
});

test("invalid arguments fail explicitly", () => {
  assert.throws(() => searchDocuments([], ""), /at least one word/);
  assert.throws(() => searchDocuments([], "???"), /at least one word/);
  assert.throws(() => searchDocuments([], "layout", { limit: 0 }), /limit/);
  assert.throws(() => searchDocuments([], "layout", { offset: -1 }), /offset/);
  assert.throws(() => grepDocuments([], ""), /nonempty/);
  assert.throws(() => grepDocuments([], "[", { regex: true }), /Invalid regular expression/);
  assert.throws(() => grepDocuments([], "x", { context: 21 }), /context/);
  assert.throws(() => grepDocuments([], "x", { regex: "true" }), /boolean/);
  assert.throws(() => searchDocuments([{}, {}], "word"), /requires string/);
  assert.throws(() => searchDocuments([doc("one", "One", ""), doc("one", "Again", "")], "word"), /Duplicate document/);
});
