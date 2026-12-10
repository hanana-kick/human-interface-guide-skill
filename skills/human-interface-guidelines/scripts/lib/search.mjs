// Lexical retrieval only. The calling agent expands concepts and follows links.
const FIELDS = [
  { name: "title", weight: 3 },
  { name: "description", weight: 1.5 },
  { name: "body", weight: 1 },
];

function normalize(text) {
  return text.normalize("NFKC").toLowerCase();
}

function tokens(text) {
  return normalize(text).match(/[\p{L}\p{N}]+/gu) || [];
}

function plainText(text) {
  return text
    .replace(/!?\[([^\]]*)\]\([^\s)]*(?:\s+"[^"]*")?\)/g, "$1")
    .replace(/<https?:\/\/[^>]+>/g, "")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/<[^>]+>/g, "")
    .replace(/[*_`#~]/g, "");
}

function bodyLines(markdown = "") {
  // Preserve line numbers while excluding the machine metadata from retrieval.
  const masked = markdown.replace(/\r\n?/g, "\n")
    .replace(/<!--[\s\S]*?-->/g, value => value.replace(/[^\n]/g, ""))
    .split("\n");
  const headings = [];
  let footer = false;
  return masked.map((raw, index) => {
    if (/^Copyright\b.*\bApple\b/i.test(raw.trim())) footer = true;
    if (footer) raw = "";
    const heading = raw.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (heading) {
      headings.length = heading[1].length;
      headings[heading[1].length - 1] = plainText(heading[2]).trim();
    }
    return {
      raw,
      text: plainText(raw),
      line: index + 1,
      section: headings.filter(Boolean).join(" > "),
    };
  });
}

function integerOption(value, fallback, name, minimum, maximum) {
  const number = value === undefined ? fallback : value;
  if (!Number.isSafeInteger(number) || number < minimum || number > maximum) {
    throw new Error(`${name} must be an integer between ${minimum} and ${maximum}`);
  }
  return number;
}

function pagination(options, defaultLimit) {
  return {
    limit: integerOption(options.limit, defaultLimit, "limit", 1, 1000),
    offset: integerOption(options.offset, 0, "offset", 0, Number.MAX_SAFE_INTEGER),
  };
}

function checkDocuments(documents) {
  if (!Array.isArray(documents)) throw new Error("documents must be an array");
  const ids = new Set();
  for (const doc of documents) {
    if (!doc || typeof doc.id !== "string" || typeof doc.title !== "string"
        || typeof doc.url !== "string") {
      throw new Error("Each document requires string id, title, and url fields");
    }
    if (ids.has(doc.id)) throw new Error(`Duplicate document ID: ${doc.id}`);
    ids.add(doc.id);
    for (const field of ["description", "markdown"]) {
      if (doc[field] !== undefined && typeof doc[field] !== "string") {
        throw new Error(`Document ${doc.id}: ${field} must be a string`);
      }
    }
  }
}

function compareId(a, b) {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function frequencies(values) {
  const result = new Map();
  for (const value of values) result.set(value, (result.get(value) || 0) + 1);
  return result;
}

function excerpt(lines, index, context) {
  let start = Math.max(0, index - context);
  let end = Math.min(lines.length - 1, index + context);
  // Do not include masked metadata/footer lines around a genuine hit.
  while (start < index && !lines[start].raw.trim()) start++;
  while (end > index && !lines[end].raw.trim()) end--;
  return {
    section: lines[index].section,
    lineStart: start + 1,
    lineEnd: end + 1,
    text: lines.slice(start, end + 1).map(line => line.raw).join("\n"),
  };
}

function bestSnippet(lines, terms) {
  let bestIndex = -1;
  let bestCount = 0;
  for (let i = 0; i < lines.length; i++) {
    const words = new Set(tokens(lines[i].text));
    const count = terms.reduce((total, term) => total + Number(words.has(term)), 0);
    if (count > bestCount) {
      bestIndex = i;
      bestCount = count;
    }
  }
  return bestIndex < 0 ? null : { ...excerpt(lines, bestIndex, 1), matchLine: lines[bestIndex].line };
}

/** BM25 over title, abstract, and visible Markdown, with field weights 3/1.5/1. */
export function searchDocuments(documents, query, options = {}) {
  checkDocuments(documents);
  if (typeof query !== "string") throw new Error("query must be a string");
  const terms = [...new Set(tokens(query))];
  if (!terms.length) throw new Error("Search requires at least one word or number");
  const { limit, offset } = pagination(options, 20);
  const index = documents.map(doc => {
    const lines = bodyLines(doc.markdown);
    const fields = {
      title: tokens(doc.title),
      description: tokens(doc.description || ""),
      body: tokens(lines.map(line => line.text).join("\n")),
    };
    return {
      doc, lines, fields,
      counts: Object.fromEntries(FIELDS.map(({ name }) => [name, frequencies(fields[name])])),
    };
  });
  const averages = Object.fromEntries(FIELDS.map(({ name }) => [name,
    index.reduce((sum, entry) => sum + entry.fields[name].length, 0) / (index.length || 1) || 1,
  ]));
  const documentFrequency = new Map(terms.map(term => [term,
    index.filter(entry => FIELDS.some(({ name }) => entry.counts[name].has(term))).length,
  ]));
  const ranked = [];
  for (const entry of index) {
    let score = 0;
    const matchedTerms = [];
    for (const term of terms) {
      const df = documentFrequency.get(term);
      const idf = Math.log(1 + (index.length - df + 0.5) / (df + 0.5));
      let termScore = 0;
      for (const { name, weight } of FIELDS) {
        const tf = entry.counts[name].get(term) || 0;
        if (!tf) continue;
        const normalization = 1.2 * (0.25 + 0.75 * entry.fields[name].length / averages[name]);
        termScore += weight * idf * tf * 2.2 / (tf + normalization);
      }
      if (termScore > 0) matchedTerms.push(term);
      score += termScore;
    }
    if (score > 0) ranked.push({ entry, score, matchedTerms, id: entry.doc.id });
  }
  ranked.sort((a, b) => b.score - a.score || compareId(a, b));
  return {
    total: ranked.length,
    results: ranked.slice(offset, offset + limit).map(({ entry, score, matchedTerms }) => ({
      id: entry.doc.id,
      title: entry.doc.title,
      url: entry.doc.url,
      score: Number(score.toFixed(6)),
      matchedTerms,
      snippet: bestSnippet(entry.lines, terms),
    })),
  };
}

/** Search raw Markdown lines, excluding metadata and Apple's copyright footer. */
export function grepDocuments(documents, pattern, options = {}) {
  checkDocuments(documents);
  if (typeof pattern !== "string" || !pattern.trim()) throw new Error("grep requires a nonempty pattern");
  const { limit, offset } = pagination(options, 50);
  const context = integerOption(options.context, 2, "context", 0, 20);
  for (const name of ["regex", "caseSensitive"]) {
    if (options[name] !== undefined && typeof options[name] !== "boolean") {
      throw new Error(`${name} must be a boolean`);
    }
  }
  let matches;
  if (options.regex) {
    let expression;
    try {
      expression = new RegExp(pattern, options.caseSensitive ? "u" : "iu");
    } catch (error) {
      throw new Error(`Invalid regular expression: ${error.message}`);
    }
    matches = value => expression.test(value);
  } else {
    const needle = options.caseSensitive ? pattern.normalize("NFKC") : normalize(pattern);
    matches = value => (options.caseSensitive ? value.normalize("NFKC") : normalize(value)).includes(needle);
  }
  const results = [];
  let total = 0;
  for (const doc of [...documents].sort(compareId)) {
    const lines = bodyLines(doc.markdown);
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i].raw.trim() || !matches(lines[i].raw)) continue;
      if (total >= offset && results.length < limit) {
        results.push({
          id: doc.id, title: doc.title, url: doc.url,
          line: i + 1,
          ...excerpt(lines, i, context),
        });
      }
      total++;
    }
  }
  return { total, results };
}
