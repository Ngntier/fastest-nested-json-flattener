// Fastest Nested JSON Flattener to Dotted CSV.
// Strategy: one JSON.parse, a path trie so repeated nested keys never
// rebuild or re-hash their full dotted name, sparse per-row cell storage,
// CSV quoting decided once per cell while flattening, and line assembly
// that is dense (reused array + join) for ordinary tables and sparse
// (sorted cells spliced into comma runs) for very wide, mostly-empty ones.
const fs = require('node:fs');
const path = require('node:path');

const inDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const name = fs.readdirSync(inDir)[0];
const rows = JSON.parse(fs.readFileSync(path.join(inDir, name), 'utf8'));

// Column registry: dotted name -> id, plus names by id.
const colIdByName = new Map();
const colNames = [];

// Path trie node: children keyed by a single raw key segment. `id` is the
// column id once this path is seen holding a leaf; -1 while it has only
// been seen holding nested objects (or an empty object, which names no
// column). Two different segment paths can spell the same dotted name
// ({"a.b":1} vs {"a":{"b":2}}); they share a column through colIdByName.
function makeNode(fullName) {
  return { kids: new Map(), fullName, id: -1 };
}
const root = makeNode('');

const NEEDS_QUOTE = /[",\n\r]/;

function quoteCell(s) {
  if (!NEEDS_QUOTE.test(s)) return s;
  return '"' + s.replaceAll('"', '""') + '"';
}

// Array cells are compact JSON: they can contain commas and quotes but
// never a raw LF/CR (JSON.stringify escapes control characters).
function quoteArrayCell(s) {
  if (s.indexOf('"') !== -1) return '"' + s.replaceAll('"', '""') + '"';
  if (s.indexOf(',') !== -1) return '"' + s + '"';
  return s;
}

let ids;   // current row: column ids
let cells; // current row: finished CSV cell text, parallel to ids
let totalCells = 0;

function walk(obj, node) {
  const keys = Object.keys(obj);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    let child = node.kids.get(key);
    if (child === undefined) {
      child = makeNode(node.fullName === '' ? key : node.fullName + '.' + key);
      node.kids.set(key, child);
    }
    const v = obj[key];
    if (v !== null && typeof v === 'object') {
      if (Array.isArray(v)) {
        pushLeaf(child, quoteArrayCell(JSON.stringify(v)));
      } else {
        walk(v, child);
      }
    } else if (typeof v === 'string') {
      pushLeaf(child, quoteCell(v));
    } else if (typeof v === 'number') {
      // String(number) is exactly the JSON.stringify form for finite
      // numbers, including -0 -> "0" and exponent forms.
      pushLeaf(child, String(v));
    } else if (typeof v === 'boolean') {
      pushLeaf(child, v ? 'true' : 'false');
    } else {
      // null: empty cell, but the column exists.
      pushLeaf(child, '');
    }
  }
}

function pushLeaf(node, cell) {
  let id = node.id;
  if (id === -1) {
    id = colIdByName.get(node.fullName);
    if (id === undefined) {
      id = colNames.length;
      colIdByName.set(node.fullName, id);
      colNames.push(node.fullName);
    }
    node.id = id;
  }
  ids.push(id);
  cells.push(cell);
  totalCells++;
}

const rowCount = rows.length;
const rowsIds = new Array(rowCount);
const rowsCells = new Array(rowCount);
for (let r = 0; r < rowCount; r++) {
  ids = [];
  cells = [];
  walk(rows[r], root);
  rowsIds[r] = ids;
  rowsCells[r] = cells;
}

const colCount = colNames.length;
// Default sort: UTF-16 code-unit order over the whole dotted names.
const sortedNames = colNames.slice().sort();
const posOfId = new Int32Array(colCount);
for (let i = 0; i < colCount; i++) {
  posOfId[colIdByName.get(sortedNames[i])] = i;
}

const parts = new Array(rowCount + 1);
const header = new Array(colCount);
for (let i = 0; i < colCount; i++) header[i] = quoteCell(sortedNames[i]);
parts[0] = header.join(',') + '\n';

// Dense assembly wins only for narrow or fairly full tables: joining a
// reused array scans every column slot in native code, while the sparse
// path pays a small sort per row but only touches filled cells plus
// comma-run slices. At the wide, ~1%-full shape this targets, sparse
// assembly measured several times faster than the dense join, so the
// crossover sits at roughly one filled cell in six.
const denseCells = rowCount * colCount;
const useDense = colCount <= 128 || totalCells * 6 >= denseCells;

if (useDense) {
  const line = new Array(colCount).fill('');
  for (let r = 0; r < rowCount; r++) {
    const rIds = rowsIds[r];
    const rCells = rowsCells[r];
    for (let i = 0; i < rIds.length; i++) line[posOfId[rIds[i]]] = rCells[i];
    parts[r + 1] = line.join(',') + '\n';
    for (let i = 0; i < rIds.length; i++) line[posOfId[rIds[i]]] = '';
  }
} else {
  const commas = ','.repeat(colCount);
  const PACK = 1048576; // > any per-row cell count a 4 MiB input can hold
  for (let r = 0; r < rowCount; r++) {
    const rIds = rowsIds[r];
    const rCells = rowsCells[r];
    const n = rIds.length;
    if (n === 0) {
      parts[r + 1] = commas.slice(0, colCount - 1) + '\n';
      continue;
    }
    // Pack (sorted position, original index) into one float so the native
    // typed-array sort orders the cells; skip it if already in order.
    const packed = new Float64Array(n);
    let ordered = true;
    let prevPos = -1;
    for (let i = 0; i < n; i++) {
      const pos = posOfId[rIds[i]];
      if (pos < prevPos) ordered = false;
      prevPos = pos;
      packed[i] = pos * PACK + i;
    }
    if (!ordered) packed.sort();
    const segs = [];
    let cursor = 0; // next column index to emit
    for (let i = 0; i < n; i++) {
      const v = packed[i];
      const pos = Math.floor(v / PACK);
      const gap = pos - cursor; // empty fields before this cell
      // Commas needed: one per empty field, plus the separator after the
      // previous cell when this is not the first filled cell in the row.
      const run = gap + (i > 0 ? 1 : 0);
      if (run > 0) segs.push(commas.slice(0, run));
      segs.push(rCells[v - pos * PACK]);
      cursor = pos + 1;
    }
    const tail = colCount - cursor;
    if (tail > 0) segs.push(commas.slice(0, tail));
    segs.push('\n');
    parts[r + 1] = segs.join('');
  }
}

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, name.replace(/\.in$/, '.out')), parts.join(''));
