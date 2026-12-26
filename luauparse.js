// Reads the DATA in a Luau script without running it: tables, strings, numbers, locals, `M.X = ...`
// assignments, `table.insert(list, {...})`, builder calls like `Quest.new({...})` and `return ...`.
// Anything it can't work out (a function, a require, maths on unknowns) becomes an Expr holding the
// source text, so the scanner can still show "Giver = NPCs.Elder". Never throws on odd code: what it
// can't read it skips. Used by scan.js for both plugin scans and project folders on disk.
"use strict";

class Expr { constructor(text) { this.text = text; } toString() { return this.text; } }
const LINE = Symbol("line"); // line number of a table constructor, kept on the object (not enumerable)

const KEYWORDS = new Set(["and", "break", "do", "else", "elseif", "end", "false", "for", "function", "if", "in", "local", "nil", "not", "or", "repeat", "return", "then", "true", "until", "while", "continue", "export", "type"]);
const SYMBOLS = ["...", "..=", "//=", "::", "..", "==", "~=", "<=", ">=", "->", "+=", "-=", "*=", "/=", "%=", "^=", "//", "+", "-", "*", "/", "%", "^", "#", "<", ">", "=", "(", ")", "{", "}", "[", "]", ";", ":", ",", ".", "?", "|", "&", "@"];

function tokenize(src) {
  const out = [];
  let i = 0, line = 1;
  const n = src.length;
  const longBracket = (at) => {
    const m = /^\[(=*)\[/.exec(src.slice(at, at + 64));
    if (!m) return null;
    const close = "]" + m[1] + "]";
    const end = src.indexOf(close, at + m[0].length);
    const stop = end < 0 ? n : end;
    return { body: src.slice(at + m[0].length, stop).replace(/^\r?\n/, ""), next: end < 0 ? n : end + close.length };
  };
  while (i < n) {
    const c = src[i];
    if (c === "\n") { line++; i++; continue; }
    if (c === " " || c === "\t" || c === "\r") { i++; continue; }
    if (c === "-" && src[i + 1] === "-") {
      const lb = src[i + 2] === "[" ? longBracket(i + 2) : null;
      if (lb) { line += (src.slice(i, lb.next).match(/\n/g) || []).length; i = lb.next; continue; }
      while (i < n && src[i] !== "\n") i++;
      continue;
    }
    const start = line;
    if (c === '"' || c === "'" || c === "`") {
      let j = i + 1, s = "";
      while (j < n && src[j] !== c) {
        if (src[j] === "\\" && j + 1 < n) {
          const e = src[j + 1];
          const map = { n: "\n", t: "\t", r: "\r", "\\": "\\", '"': '"', "'": "'", "`": "`", "{": "{", "0": "\0" };
          if (e === "\n") { s += "\n"; line++; j += 2; continue; }
          if (e === "z") { j += 2; while (j < n && /\s/.test(src[j])) { if (src[j] === "\n") line++; j++; } continue; }
          s += e in map ? map[e] : e; j += 2; continue;
        }
        if (src[j] === "\n") { line++; if (c !== "`") break; }
        s += src[j]; j++;
      }
      out.push({ t: c === "`" ? "istr" : "str", v: s, line: start });
      i = j + 1;
      continue;
    }
    if (c === "[" && (src[i + 1] === "[" || src[i + 1] === "=")) {
      const lb = longBracket(i);
      if (lb) { out.push({ t: "str", v: lb.body, line: start }); line += (src.slice(i, lb.next).match(/\n/g) || []).length; i = lb.next; continue; }
    }
    if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(src[i + 1] || ""))) {
      const m = /^(0[xX][0-9a-fA-F_]+|0[bB][01_]+|(\d[\d_]*)?\.?[\d_]*([eE][+-]?\d+)?)/.exec(src.slice(i, i + 64));
      const raw = m[0];
      const clean = raw.replace(/_/g, "");
      const v = /^0[bB]/.test(clean) ? parseInt(clean.slice(2), 2) : Number(clean);
      out.push({ t: "num", v, line: start });
      i += raw.length || 1;
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      let j = i + 1;
      while (j < n && /[A-Za-z0-9_]/.test(src[j])) j++;
      const w = src.slice(i, j);
      out.push({ t: KEYWORDS.has(w) ? "kw" : "name", v: w, line: start });
      i = j;
      continue;
    }
    const sym = SYMBOLS.find((s) => src.startsWith(s, i));
    out.push({ t: "sym", v: sym || c, line: start });
    i += sym ? sym.length : 1;
  }
  out.push({ t: "eof", v: "", line });
  return out;
}

function parse(src) {
  const T = tokenize(String(src || ""));
  let p = 0;
  const env = Object.create(null); // locals and globals assigned at the top level
  const result = { returned: undefined, env, functions: [] };
  const peek = (k = 0) => T[Math.min(p + k, T.length - 1)];
  const next = () => T[p++] || T[T.length - 1];
  const is = (t, v) => { const x = peek(); return x.t === t && (v === undefined || x.v === v); };
  const accept = (t, v) => { if (is(t, v)) { return next(); } return null; };
  const textOf = (a, b) => T.slice(a, b).map((x) => (x.t === "str" ? JSON.stringify(x.v) : x.v)).join(" ").replace(/ ([.:,)\]]) ?/g, "$1").replace(/([([{]) /g, "$1").replace(/ \(/g, "(");

  // Skips a block body up to and including its `end` (or `until <expr>`).
  // Depth: if/function/repeat/do open a block; while/for open one and own the `do` that follows them.
  function skipBlock() {
    let depth = 1;
    const owned = new Set();
    while (!is("eof") && depth > 0) {
      const at = p;
      const x = next();
      if (x.t !== "kw") continue;
      if (x.v === "if" || x.v === "function" || x.v === "repeat") depth++;
      else if (x.v === "while" || x.v === "for") {
        depth++;
        let k = at + 1, d = 0;
        for (; k < T.length; k++) {
          const y = T[k];
          if (y.t === "sym" && "({[".includes(y.v)) d++;
          else if (y.t === "sym" && ")}]".includes(y.v)) d--;
          else if (d === 0 && y.t === "kw" && y.v === "do") { owned.add(k); break; }
          if (y.t === "eof") break;
        }
      } else if (x.v === "do") { if (!owned.has(at)) depth++; }
      else if (x.v === "end") depth--;
      else if (x.v === "until") { depth--; if (depth === 0) expr(); }
    }
  }

  // Skips a type annotation after ':' or '::' (balanced brackets, up to a token that can't be in a type).
  function skipType() {
    let d = 0;
    while (!is("eof")) {
      const x = peek();
      if (x.t === "sym" && "({[<".includes(x.v)) d++;
      else if (x.t === "sym" && ")}]>".includes(x.v)) { if (d === 0) return; d--; }
      else if (d === 0 && (x.t === "sym" && (x.v === "=" || x.v === "," || x.v === ";")) ) return;
      else if (d === 0 && x.t === "kw" && x.v !== "nil" && x.v !== "typeof") return;
      else if (d === 0 && x.line !== T[p - 1].line && x.t === "name" && T[p - 1].t !== "sym") return;
      next();
    }
  }

  function resolve(pathParts) {
    let v = env[pathParts[0]];
    for (let k = 1; k < pathParts.length; k++) {
      if (v && typeof v === "object" && !(v instanceof Expr)) v = v[pathParts[k]];
      else return undefined;
    }
    return v;
  }

  function tableCtor() {
    const open = next(); // {
    const arr = [];
    const obj = {};
    let keyed = false;
    while (!is("eof") && !is("sym", "}")) {
      if (is("sym", "[")) {
        next();
        const k = expr();
        accept("sym", "]");
        accept("sym", "=");
        const v = expr();
        obj[k instanceof Expr ? k.text : String(k)] = v; keyed = true;
      } else if ((is("name") || is("kw")) && peek(1).t === "sym" && peek(1).v === "=") {
        const k = next().v; next();
        obj[k] = expr(); keyed = true;
      } else {
        arr.push(expr());
      }
      if (!accept("sym", ",") && !accept("sym", ";")) { if (!is("sym", "}")) next(); }
    }
    accept("sym", "}");
    let out;
    if (!keyed) out = arr;
    else { out = obj; arr.forEach((v, i) => { out[String(i + 1)] = v; }); }
    Object.defineProperty(out, LINE, { value: open.line, enumerable: false });
    return out;
  }

  function funcBody(startAt) {
    // function (params) body end
    accept("sym", "<"); // generic params  function<T>(...)
    let d = 0;
    while (!is("eof")) { const x = next(); if (x.v === "(") d++; if (x.v === ")") { d--; if (d === 0) break; } }
    if (accept("sym", ":")) skipType();
    skipBlock();
    return new Expr("function");
  }

  function primary() {
    const start = p;
    const x = peek();
    if (x.t === "str" || x.t === "istr") { next(); return x.t === "istr" ? (x.v.includes("{") ? new Expr("`" + x.v + "`") : x.v) : x.v; }
    if (x.t === "num") { next(); return x.v; }
    if (x.t === "kw" && (x.v === "true" || x.v === "false")) { next(); return x.v === "true"; }
    if (x.t === "kw" && x.v === "nil") { next(); return null; }
    if (x.t === "sym" && x.v === "...") { next(); return new Expr("..."); }
    if (x.t === "sym" && x.v === "{") return suffixes(tableCtor(), start, null);
    if (x.t === "kw" && x.v === "function") { next(); return funcBody(start); }
    if (x.t === "kw" && x.v === "if") { // if-expression: take the first branch's value as a hint
      next(); expr(); accept("kw", "then"); const v = expr();
      while (accept("kw", "elseif")) { expr(); accept("kw", "then"); expr(); }
      if (accept("kw", "else")) expr();
      return v instanceof Expr ? v : new Expr(textOf(start, p));
    }
    if (x.t === "sym" && x.v === "(") { next(); const v = expr(); accept("sym", ")"); return suffixes(v, start, null); }
    if (x.t === "name" || (x.t === "kw" && (x.v === "type" || x.v === "export" || x.v === "continue"))) {
      next();
      return suffixes(env[x.v] !== undefined ? env[x.v] : new Expr(x.v), start, [x.v]);
    }
    next(); // something unexpected: skip it
    return new Expr(x.v);
  }

  function suffixes(value, start, pathParts) {
    let v = value;
    for (;;) {
      if (is("sym", ".") && (peek(1).t === "name" || peek(1).t === "kw")) {
        next(); const k = next().v;
        if (pathParts) pathParts = [...pathParts, k];
        const r = pathParts ? resolve(pathParts) : (v && typeof v === "object" && !(v instanceof Expr) ? v[k] : undefined);
        v = r !== undefined ? r : new Expr(textOf(start, p));
      } else if (is("sym", "[") && !(peek(1).t === "sym" && (peek(1).v === "[" || peek(1).v === "="))) {
        next(); const k = expr(); accept("sym", "]");
        if (pathParts) pathParts = [...pathParts, String(k instanceof Expr ? k.text : k)];
        const r = v && typeof v === "object" && !(v instanceof Expr) ? v[String(k)] : undefined;
        v = r !== undefined ? r : new Expr(textOf(start, p));
      } else if (is("sym", ":") && peek(1).t === "name" && peek(2).t === "sym" && (peek(2).v === "(" || peek(2).v === "{")) {
        next(); next(); const args = callArgs();
        v = callValue(textOf(start, p), args); pathParts = null;
      } else if (is("sym", "(") || is("sym", "{") || is("str")) {
        const name = textOf(start, p);
        const args = callArgs();
        if (/^table\.insert$/.test(name) && args.length >= 2) {
          const list = args[0], item = args[args.length - 1];
          if (Array.isArray(list)) list.push(item);
          v = null;
        } else v = callValue(name, args);
        pathParts = null;
      } else if (is("sym", "::")) { next(); skipType(); }
      else return v;
    }
  }

  // A call: builder calls with one table argument (Quest.new({...}), Quest {...}) give that table back,
  // tagged with the builder's name. Anything else is an Expr.
  function callValue(name, args) {
    const tbl = args.find((a) => a && typeof a === "object" && !(a instanceof Expr));
    if (tbl && args.length <= 2 && !/^(require|setmetatable|table\.freeze|table\.clone)$/.test(name)) {
      Object.defineProperty(tbl, "__builder", { value: name, enumerable: false });
      if (args.length === 2 && typeof args[0] === "string" && !Array.isArray(tbl) && tbl.Id === undefined && tbl.id === undefined) tbl.__key = args[0];
      return tbl;
    }
    if (/^(setmetatable|table\.freeze|table\.clone)$/.test(name) && tbl) return tbl;
    return new Expr(`${name}(${args.map((a) => (a instanceof Expr ? a.text : typeof a === "string" ? JSON.stringify(a) : typeof a === "object" && a ? "{...}" : String(a))).join(", ")})`);
  }

  function callArgs() {
    if (is("str")) return [next().v];
    if (is("sym", "{")) return [tableCtor()];
    next(); // (
    const args = [];
    while (!is("eof") && !is("sym", ")")) { args.push(expr()); if (!accept("sym", ",")) break; }
    accept("sym", ")");
    return args;
  }

  const BIN = new Set(["..", "+", "-", "*", "/", "//", "%", "^", "==", "~=", "<", ">", "<=", ">=", "and", "or"]);
  function unary() {
    const start = p;
    if (is("sym", "-") || is("kw", "not") || is("sym", "#")) {
      const op = next().v; const v = unary();
      if (op === "-" && typeof v === "number") return -v;
      if (op === "not" && typeof v === "boolean") return !v;
      return new Expr(textOf(start, p));
    }
    return primary();
  }
  function expr() {
    const start = p;
    let v = unary();
    while ((peek().t === "sym" || peek().t === "kw") && BIN.has(peek().v)) {
      const op = next().v; const r = unary();
      if (op === ".." && (typeof v === "string" || typeof v === "number") && (typeof r === "string" || typeof r === "number")) v = String(v) + String(r);
      else if (typeof v === "number" && typeof r === "number" && "+-*/%^".includes(op)) v = op === "+" ? v + r : op === "-" ? v - r : op === "*" ? v * r : op === "/" ? v / r : op === "%" ? v % r : v ** r;
      else if (op === "or" && (v === null || v === false)) v = r;
      else if (op === "or" && !(v instanceof Expr)) { /* keep v */ }
      else v = new Expr(textOf(start, p));
    }
    if (is("sym", "::")) { next(); skipType(); }
    return v;
  }

  // Assigns into env following a path like M.Quests.Wolf
  function assign(parts, value) {
    if (parts.length === 1) { env[parts[0]] = value; return; }
    let o = env[parts[0]];
    if (!o || typeof o !== "object" || o instanceof Expr) { o = {}; env[parts[0]] = o; }
    for (let k = 1; k < parts.length - 1; k++) {
      if (!o[parts[k]] || typeof o[parts[k]] !== "object" || o[parts[k]] instanceof Expr) o[parts[k]] = {};
      o = o[parts[k]];
    }
    const last = parts[parts.length - 1];
    if (Array.isArray(o) && /^\d+$/.test(last) && Number(last) <= o.length + 1) o[Number(last) - 1] = value;
    else if (Array.isArray(o) && /^\d+$/.test(last)) o["#" + last] = value; // sparse id key: kept as a field
    else o[parts[parts.length - 1]] = value;
  }

  function statement() {
    const x = peek();
    if (x.t === "sym" && x.v === ";") { next(); return; }
    if (x.t === "kw" && x.v === "local") {
      next();
      if (accept("kw", "function")) { const name = next().v; env[name] = funcBody(); result.functions.push(name); return; }
      const names = [];
      do { if (is("name") || is("kw")) names.push(next().v); accept("sym", "<"); if (is("name") && (peek().v === "const" || peek().v === "close")) next(); accept("sym", ">"); if (accept("sym", ":")) skipType(); } while (accept("sym", ","));
      if (accept("sym", "=")) {
        const vals = [];
        do { vals.push(expr()); } while (accept("sym", ","));
        names.forEach((nm, i) => { env[nm] = vals[i] !== undefined ? vals[i] : null; });
      } else names.forEach((nm) => { env[nm] = null; });
      return;
    }
    if (x.t === "kw" && x.v === "return") { next(); if (!is("eof") && !is("kw", "end")) result.returned = expr(); return; }
    if (x.t === "kw" && (x.v === "type" || x.v === "export") && (peek(1).t === "name" || (peek(1).t === "kw" && peek(1).v === "type"))) {
      if (x.v === "export") next();
      next(); next(); // type Name
      if (is("sym", "<")) { let d = 0; while (!is("eof")) { const y = next(); if (y.v === "<") d++; if (y.v === ">") { d--; if (d === 0) break; } } }
      accept("sym", "=");
      skipType();
      return;
    }
    if (x.t === "kw" && x.v === "function") {
      next();
      const parts = [next().v];
      while (accept("sym", ".") || accept("sym", ":")) parts.push(next().v);
      result.functions.push(parts.join("."));
      funcBody();
      return;
    }
    if (x.t === "kw" && ["if", "while", "for", "do", "repeat"].includes(x.v)) {
      next();
      if (x.v === "repeat") { skipBlock(); return; }
      // skip to the block opener, then the block
      let d = 0;
      while (!is("eof")) {
        const y = peek();
        if (y.t === "sym" && "({[".includes(y.v)) d++;
        if (y.t === "sym" && ")}]".includes(y.v)) d--;
        if (d === 0 && y.t === "kw" && (y.v === "do" || y.v === "then")) { next(); break; }
        if (x.v === "do") break;
        next();
      }
      skipBlock();
      return;
    }
    if (x.t === "kw" && ["break", "continue", "end", "else", "elseif", "until", "then", "do"].includes(x.v)) { next(); return; }
    // assignment or call
    const start = p;
    if (x.t === "name") {
      const parts = [next().v];
      let simple = true;
      for (;;) {
        if (is("sym", ".") && (peek(1).t === "name" || peek(1).t === "kw")) { next(); parts.push(next().v); }
        else if (is("sym", "[") && !(peek(1).t === "sym" && peek(1).v === "[")) { next(); const k = expr(); accept("sym", "]"); parts.push(String(k instanceof Expr ? k.text : k)); }
        else break;
      }
      if (is("sym", "=") ) { next(); const v = expr(); if (simple) assign(parts, v); while (accept("sym", ",")) expr(); return; }
      if (is("sym", ",")) { // a, b = 1, 2
        const targets = [parts];
        while (accept("sym", ",")) { const q = [next().v]; while (accept("sym", ".")) q.push(next().v); targets.push(q); }
        if (accept("sym", "=")) { const vals = []; do { vals.push(expr()); } while (accept("sym", ",")); targets.forEach((t, i) => assign(t, vals[i] ?? null)); }
        return;
      }
      if (peek().t === "sym" && /^[+\-*/%^]=$|^\.\.=$|^\/\/=$/.test(peek().v)) { next(); expr(); return; }
      p = start;
      expr(); // a call (table.insert etc. are handled inside)
      return;
    }
    next(); // unknown token
  }

  let guard = 0;
  while (!is("eof") && guard++ < 200000) {
    const before = p;
    try { statement(); } catch { p = before + 1; }
    if (p === before) next();
  }
  return result;
}

// Turns a parsed value into plain JSON (Expr -> "‹text›" string marked with expr: true when wanted).
function plain(v, depth = 0) {
  if (v instanceof Expr) return { $expr: v.text };
  if (v === null || v === undefined || typeof v !== "object") return v ?? null;
  if (depth > 12) return { $expr: "{...}" };
  if (Array.isArray(v)) {
    const keys = Object.keys(v);
    const dense = keys.every((k, i) => k === String(i));
    if (dense) return keys.map((k) => plain(v[k], depth + 1));
    const o = {};
    for (const k of keys) o[/^\d+$/.test(k) ? String(Number(k) + 1) : k] = plain(v[k], depth + 1);
    return o;
  }
  const o = {};
  for (const [k, x] of Object.entries(v)) o[k] = plain(x, depth + 1);
  return o;
}

module.exports = { parse, tokenize, plain, Expr, LINE };
