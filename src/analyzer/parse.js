"use strict";
// 파일 하나에서 클래스와 함수를 찾습니다. 완전한 파서가 아니라 호출 추적에 필요한 만큼만 읽습니다.
const path = require("path");
const { mask } = require("./mask");

const LANG = {
  ".java": "java", ".kt": "kotlin", ".cs": "csharp", ".py": "python",
  ".js": "js", ".mjs": "js", ".cjs": "js", ".jsx": "js", ".ts": "ts", ".tsx": "ts", ".mts": "ts", ".cts": "ts",
  ".c": "c", ".h": "c", ".cc": "cpp", ".cpp": "cpp", ".cxx": "cpp", ".hpp": "cpp", ".hh": "cpp"
};
const KEYWORDS = new Set(("if for while switch catch synchronized using lock foreach fixed return new else do try sizeof typeof when " +
  "throw await yield assert defined super base function with not and or in is lambda print del raise elif except case constructor").split(" "));
const MODIFIERS = /\b(public|private|protected|internal|static|final|abstract|synchronized|async|virtual|override|sealed|inline|extern|const|default|native|unsafe|partial|new|explicit|friend|constexpr|open|suspend|export|register|volatile)\b/g;

const langOf = file => LANG[path.extname(file).toLowerCase()] || null;

function lineIndex(text) {
  const starts = [0];
  for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
  return pos => {
    let a = 0, b = starts.length - 1;
    while (a < b) { const m = (a + b + 1) >> 1; if (starts[m] <= pos) a = m; else b = m - 1; }
    return a + 1;
  };
}

// 괄호 짝, 중괄호 블록, 세미콜론으로 끝나는 문장을 한 번에 모읍니다.
function scan(m) {
  const root = { open: -1, close: m.length, parent: null, boundary: 0, inParen: false, headerStart: 0 };
  const blocks = [], statements = [], pairs = new Map(), stack = [{ t: "{", block: root }];
  const owner = () => { for (let k = stack.length - 1; ; k--) if (stack[k].block) return stack[k].block; };
  for (let i = 0; i < m.length; i++) {
    const c = m[i], top = stack[stack.length - 1];
    if (c === "{") {
      const inParen = top.t !== "{";
      const b = { open: i, close: m.length, parent: owner(), inParen, headerStart: inParen ? i : top.block.boundary, boundary: i + 1 };
      blocks.push(b); stack.push({ t: "{", block: b });
    } else if (c === "}") {
      let k = stack.length - 1;
      while (k > 0 && stack[k].t !== "{") k--;
      if (k === 0) continue; // 짝 없는 닫는 괄호
      const b = stack[k].block;
      b.close = i; pairs.set(b.open, i); stack.length = k;
      const up = stack[k - 1];
      if (up.t === "{") up.block.boundary = i + 1;
    } else if (c === "(" || c === "[") stack.push({ t: c, at: i });
    else if (c === ")" || c === "]") {
      const want = c === ")" ? "(" : "[";
      if (top.t === want) { pairs.set(top.at, i); stack.pop(); }
    } else if (c === ";" && top.t === "{") {
      statements.push({ block: top.block, start: top.block.boundary, end: i });
      top.block.boundary = i + 1;
    }
  }
  return { root, blocks, statements, pairs };
}

const clean = s => s.replace(/\s+/g, " ").trim();
function stripGenerics(s) {
  let prev;
  do { prev = s; s = s.replace(/<[^<>]*>/g, ""); } while (s !== prev);
  return s;
}

function superTypes(rest, lang) {
  let s = stripGenerics(rest).replace(/\([^()]*(?:\([^()]*\)[^()]*)*\)/g, "");
  if (lang === "java" || lang === "ts" || lang === "js") s = s.replace(/^[^]*?\b(?=extends|implements)/, "").replace(/\b(extends|implements|permits)\b/g, ",");
  else { const k = s.indexOf(":"); s = k < 0 ? "" : s.slice(k + 1).replace(/\bwhere\b[^]*$/, "").replace(/\b(public|private|protected|virtual|by)\b/g, " "); }
  return (/extends|implements|:/.test(rest) ? s.split(",") : []).map(x => x.trim().split(/[.\s]+|::/).filter(Boolean).pop()).filter(x => x && /^[A-Za-z_$][\w$]*$/.test(x));
}

function classHeader(header, lang) {
  if (lang === "c") return null;
  // 매개변수 목록 안의 단어(object sender 등)를 클래스 선언으로 읽지 않도록 괄호 안을 지웁니다.
  let depth = 0;
  header = header.replace(/[^]/g, ch => { if (ch === ")") depth = Math.max(0, depth - 1); const r = depth && !/\s/.test(ch) ? " " : ch; if (ch === "(") depth++; return r; });
  const word = { kotlin: "enum|class|interface|object", java: "class|interface|enum|record", csharp: "class|interface|enum|struct|record", cpp: "enum|class|struct", ts: "class|interface|enum" }[lang] || "class|interface";
  const skip = lang === "cpp" ? "(?:__declspec\\s*\\(\\s*\\)\\s*|[A-Z][A-Z0-9_]{2,}\\s+(?=[A-Za-z_]\\w*\\s*(?:[:{]|final\\b|$)))?" : ""; // 내보내기 매크로
  const re = new RegExp(`\\b(${word})\\s+(?:class\\s+|struct\\s+)?${skip}([A-Za-z_$][\\w$]*)`, "g");
  let m, last = null;
  while ((m = re.exec(header))) if (!/^(extends|implements|where)$/.test(m[2])) last = m;
  if (!last) return null;
  const rest = header.slice(last.index + last[0].length);
  if (/=>|\breturn\b/.test(rest) || /\bfun\s+[\w<]/.test(rest)) return null;
  if (lang === "cpp" && /[=(]/.test(rest)) return null;
  return { kind: last[1], name: last[2], index: last.index, supers: superTypes(rest, lang), abstract: last[1] === "interface" || /\babstract\b/.test(header) };
}

// 블록 앞 문장이 함수 머리인지 보고 이름과 매개변수 위치를 돌려줍니다.
function funcHeader(h, lang) {
  let m, last = null, re;
  const lastOf = r => { let x, y = null; while ((x = r.exec(h))) y = x; return y; };
  if (lang === "kotlin") {
    last = lastOf(/\bfun\s+(?:<[^>]*>\s*)?(?:[\w<>?.]+\.)?(\w+)\s*\(/g);
    return last && { name: last[1], at: last.index + last[0].lastIndexOf(last[1]), paren: last.index + last[0].length - 1 };
  }
  if (lang === "js" || lang === "ts") {
    const t = h.trimEnd();
    if (t.endsWith("=>")) {
      last = lastOf(/([\w$]+)\s*(?::\s*[^=;]+?)?\s*=\s*(?:async\s+)?(?:<[^>(]*>\s*)?\(/g) || lastOf(/([\w$]+)\s*:\s*(?:async\s+)?\(/g);
      if (last) return { name: last[1], at: last.index, paren: last.index + last[0].length - 1 };
      last = lastOf(/([\w$]+)\s*[=:]\s*(?:async\s+)?[\w$]+\s*=>\s*$/g);
      return last && { name: last[1], at: last.index, paren: -1 };
    }
    if (/\bfunction\b/.test(t)) {
      last = lastOf(/\bfunction\s*\*?\s*([\w$]+)\s*(?:<[^(]*>)?\s*\(/g);
      if (last) return { name: last[1], at: last.index + last[0].indexOf(last[1], 8), paren: last.index + last[0].length - 1 };
      last = lastOf(/([\w$]+)\s*[=:]\s*(?:async\s+)?function\s*\*?\s*\(/g);
      return last && { name: last[1], at: last.index, paren: last.index + last[0].length - 1 };
    }
    let depth = 0;
    re = /[()[\]]|([\w$#]+)\s*(?:<[^()<>]*>)?\s*(?=\()/g;
    while ((m = re.exec(t))) {
      if (m[0] === "(" || m[0] === "[") depth++;
      else if (m[0] === ")" || m[0] === "]") depth--;
      else if (m[1] && depth === 0 && t[m.index - 1] !== "@" && t[m.index - 1] !== ".") last = { name: m[1], at: m.index, paren: m.index + m[0].length };
    }
    if (!last || (KEYWORDS.has(last.name) && last.name !== "constructor") || /=\s*[^=]*$/.test(t.slice(0, last.at))) return null;
    return last;
  }
  let depth = 0;
  re = /[()[\]=]|@[\w.]+|((?:\w+(?:<[^<>()]*>)?::)*)(~?[A-Za-z_]\w*)\s*(?:<[^()<>]*>)?\s*(?=\()/g;
  while ((m = re.exec(h))) {
    if (m[0] === "(" || m[0] === "[") depth++;
    else if (m[0] === ")" || m[0] === "]") depth--;
    else if (m[0] === "=") { if (depth === 0) return null; }
    else if (m[0][0] === "@") continue;
    else if (depth === 0) {
      if (/^(__\w+|alignas|decltype|noexcept|Q_[A-Z_]+|(?:DECLARE|IMPLEMENT|BEGIN|END|ON)_[A-Z_]+)$/.test(m[2])) continue;
      if (KEYWORDS.has(m[2])) return null;
      return { name: m[2], at: m.index + m[1].length, paren: m.index + m[0].length, cls: m[1] ? stripGenerics(m[1]).split("::").filter(Boolean).pop() : null };
    }
  }
  return null;
}

function returnType(h, f, paramsEnd, lang) {
  let t;
  if (lang === "ts" || lang === "js" || lang === "kotlin") {
    const m = /^\s*:\s*([^]+?)\s*(?:=>|=|\{)?\s*$/.exec(h.slice(paramsEnd + 1));
    t = m ? m[1] : "";
  } else {
    t = h.slice(0, f.at).replace(/^[^]*\b(public|private|protected|signals|slots|Q_SIGNALS|Q_SLOTS)\s*:(?!:)/, "")
      .replace(/@[\w.]+(\s*\([^()]*(?:\([^()]*\)[^()]*)*\))?/g, " ").replace(/\[[^\]]*\](?!\s*$|\s+\w+\s*$)/g, " ")
      .replace(/\btemplate\s*<[^>]*>/, " ").replace(/(?:\w+(?:<[^<>]*>)?::)+$/, "").replace(MODIFIERS, " ").replace(/^\s*<[^>]*>/, " ");
  }
  t = clean(t);
  const w = /^(?:Task|ValueTask|Promise|CompletableFuture|Mono|ResponseEntity|ActionResult)\s*<(.+)>$/.exec(t);
  if (w) t = clean(w[1]);
  return /^(void|Unit|None|Task|ValueTask|undefined|never|Void|\?)?$/.test(t) ? "" : t.length > 40 ? t.slice(0, 39) + "…" : t;
}

// 파일 맨 앞 주석. 첫 함수의 설명이나 저작권 표시는 파일의 설명이 아닙니다.
function fileDoc(src) {
  const m = /^\uFEFF?(?:#![^\n]*\n)?\s*(\/\*[^]*?\*\/|(?:[ \t]*\/\/[^\n]*\n)+|("""|\'\'\')([^]*?)\2)([^]{0,80})/.exec(src);
  if (!m || /copyright|licen[cs]e|SPDX/i.test(m[1])) return "";
  if (m[3] !== undefined) return clean(m[3].trim().split("\n")[0]).slice(0, 120);
  return /[@\\]file\b/.test(m[1]) || /^[ \t]*\r?\n[ \t]*\r?\n|^\s*(#|import\b|package\b|using\b|["\']use )/.test(m[4]) ? firstLine(m[1]) : "";
}
const COMMENT = /\/\*[^]*?\*\/|(?:^[ \t]*\/\/[^\n]*\n?)+/gm;
const docOf = (src, from, to) => firstLine((src.slice(from, to).match(COMMENT) || []).pop() || ""); // 함수 바로 위 주석의 첫 문장
// 함수 설명 바로 앞에 따로 둔 한 줄 주석은 그 아래 함수들의 묶음 제목입니다. 예: /* GPS 수신과 시계 품질 */
function sectionOf(src, from, to) {
  const s = src.slice(from, to), m = [...s.matchAll(COMMENT)], k = m.length - 2;
  if (k < 0 || s.slice(m[k].index + m[k][0].length, m[k + 1].index).trim() || /[@\\](file|brief)\b/.test(m[k][0])) return "";
  const text = m[k][0].split("\n").map(l => l.replace(/^[\s/*!=#-]+|[\s*/=#-]+$/g, "")).filter(Boolean); return text.length === 1 ? clean(text[0]).slice(0, 80) : "";
}
// 헤더의 함수 원형 바로 위에 적은 설명. 이름 → 설명
function headerDocs(src) {
  const out = new Map();
  for (const m of src.matchAll(/(\/\*(?:(?!\*\/)[^])*\*\/|(?:^[ \t]*\/\/[^\n]*\n)+)[ \t]*\r?\n?((?:[\w*]+[ \t\r\n*]+){1,8})(\w+)\s*\([^;{}]{0,600}\)[^;{}()]{0,80};/gm)) { const d = firstLine(m[1]); if (d && !/^\s*(typedef|return)\b/.test(m[2]) && !out.has(m[3])) out.set(m[3], d); }
  return out;
}
function firstLine(comment) {
  const brief = /[@\\]brief\s+([^\n]+)/.exec(comment); if (brief) return clean(brief[1].replace(/\*\/\s*$/, "")).slice(0, 120); // Doxygen
  const text = comment.replace(/<\/?[a-zA-Z][^>]*>/g, " ").split("\n").map(l => l.replace(/^[\s/*!]+|[\s*/]+$/g, "")).filter(l => l && !/^[@\\]/.test(l) && !/^[-=]+$/.test(l));
  return text.length ? clean(text[0]).slice(0, 120) : "";
}

// 줄바꿈으로 문장이 끝나는 Kotlin 에서, 선언 앞에 붙은 어노테이션과 한정자까지만 거슬러 올라갑니다.
const KT_MODIFIER = /^(public|private|protected|internal|open|override|abstract|final|sealed|data|enum|annotation|value|inner|inline|noinline|crossinline|suspend|operator|infix|tailrec|external|expect|actual|companion|fun)$/;
function kotlinStart(m, at, min, opens) {
  let p = at;
  for (;;) {
    let q = p;
    while (q > min && /\s/.test(m[q - 1])) q--;
    let e = q;
    if (m[q - 1] === ")") { const o = opens.get(q - 1); if (o === undefined || o < min) return p; e = o; while (e > min && /\s/.test(m[e - 1])) e--; }
    let w = e;
    while (w > min && /[\w.:]/.test(m[w - 1])) w--;
    if (m[w - 1] === "@" && w < e) p = w - 1;
    else if (e === q && KT_MODIFIER.test(m.slice(w, e))) p = w;
    else return p;
  }
}

function parseBrace(src, m, lang, file, mod) {
  const { root, blocks, statements, pairs } = scan(m), classes = [], functions = [], info = new Map([[root, { type: "root" }]]);
  const opens = lang === "kotlin" ? new Map([...pairs].map(([a, b]) => [b, a])) : null;
  const startOf = (at, min) => (opens ? kotlinStart(m, at, Math.max(min, 0), opens) : min);

  function add(f, start, end, open, close, cls, nested) {
    const h = m.slice(start, end), paren = f.paren >= 0 ? start + f.paren : -1;
    const pc = paren >= 0 ? pairs.get(paren) ?? -1 : -1;
    const fn = {
      name: f.name, cls: f.cls || (cls ? cls.name : null), mod, file, lang, at: start + f.at, start, open, close, nested: !!nested,
      params: pc > 0 ? src.slice(paren + 1, pc) : "", header: src.slice(start, end), ret: pc > 0 ? returnType(h, f, pc - start, lang) : "",
      doc: docOf(src, start, start + f.at), section: sectionOf(src, start, start + f.at), decl: open < 0
    };
    functions.push(fn);
    if (cls && !f.cls) cls.methods.push(fn);
    return fn;
  }

  for (const b of blocks) {
    const up = info.get(b.parent) || { type: "other" };
    if (b.inParen) { info.set(b, { type: "other" }); continue; }
    const h = m.slice(b.headerStart, b.open), c = classHeader(h, lang);
    if (c) {
      const cls = { ...c, file, lang, mod, at: b.headerStart + c.index, header: src.slice(startOf(b.headerStart + c.index, b.headerStart), b.open), open: b.open, close: b.close, methods: [], stmts: [] };
      classes.push(cls); info.set(b, { type: "class", cls }); continue;
    }
    const js = lang === "js" || lang === "ts", nestedJs = js && up.type === "func";
    if (["root", "container", "class"].includes(up.type) || nestedJs) {
      let f = funcHeader(h, lang), from = b.headerStart;
      if (f && opens) { // fun a() = b() 다음 줄의 다른 블록을 a 의 본문으로 읽지 않도록 확인
        const pc = pairs.get(from + f.paren) ?? b.open;
        if (!/^\s*(?::\s*[^={}\n]+?)?\s*(?:=\s*[^\n]*)?$/.test(m.slice(pc + 1, b.open))) f = null;
        else { const s = startOf(from + h.lastIndexOf("fun", f.at), from), d = s - from; f = { ...f, at: f.at - d, paren: f.paren - d }; from = s; }
      }
      if (f && !(nestedJs && !/=>\s*$|\bfunction\b/.test(h))) {
        info.set(b, { type: "func", fn: add(f, from, b.open, b.open, b.close, up.type === "class" ? up.cls : null, nestedJs) });
        continue;
      }
      if (/\b(namespace|extern|module)\b/.test(h) || (js && /(=|\bdefault)\s*$/.test(h) && !nestedJs)) { info.set(b, { type: "container" }); continue; }
      if (up.type === "class" && /\b(companion\s+object|static)\b/.test(h)) { info.set(b, up); continue; }
    }
    if (up.type === "class" && /\w\s*$/.test(h)) up.cls.stmts.push({ start: b.headerStart, end: b.open, property: true }); // C# 속성
    info.set(b, { type: "other" });
  }

  // 본문이 식 하나인 함수(=>)와 인터페이스의 선언
  for (const s of statements) {
    const up = info.get(s.block);
    if (!up || !["root", "container", "class"].includes(up.type)) continue;
    const text = m.slice(s.start, s.end), arrow = text.indexOf("=>");
    const rec = lang === "csharp" && /\brecord\b/.test(text) && classHeader(text, lang);
    if (rec) { classes.push({ ...rec, file, lang, mod, at: s.start + rec.index, header: src.slice(s.start, s.end), open: s.end, close: s.end, methods: [], stmts: [] }); continue; }
    if (arrow > 0 && lang !== "java") {
      const js = lang === "js" || lang === "ts", h = text.slice(0, js ? arrow + 2 : arrow);
      const f = funcHeader(h, lang);
      if (f && !/\{/.test(h)) add(f, s.start, s.start + h.length, s.start + arrow + 1, s.end, up.type === "class" ? up.cls : null);
    } else if (up.type === "class" && lang !== "js" && lang !== "kotlin") {
      const f = funcHeader(text, lang);
      if (f && (lang !== "ts" || up.cls.abstract)) add(f, s.start, s.end, -1, -1, up.cls);
      else if (!f) up.cls.stmts.push({ start: s.start, end: s.end });
    }
  }
  if (lang === "kotlin") {
    // 본문 없는 클래스: data class A(val x: Int)
    const kc = /\b(class|interface|object)\s+([A-Z]\w*)\s*(?:<[^>{}()]*>)?/g;
    let c;
    while ((c = kc.exec(m))) {
      if (classes.some(x => x.at === c.index)) continue;
      let e = c.index + c[0].length;
      const con = /^\s*(?:(?:@\w+|private|internal|protected|public)\s+)*(?:constructor\s*)?(?=\()/.exec(m.slice(e, e + 120));
      if (con) e = (pairs.get(e + con[0].length) ?? e) + 1;
      const sup = /^\s*:\s*(?=[A-Z])/.exec(m.slice(e, e + 40));
      if (sup) { e += sup[0].length; while (e < m.length && m[e] !== "\n" && m[e] !== "{") e = pairs.has(e) ? pairs.get(e) + 1 : e + 1; }
      if (/^\s*\{/.test(m.slice(e, e + 40))) continue;
      const h = classHeader(m.slice(c.index, e), lang), min = Math.max(0, c.index - 2000);
      if (h) classes.push({ ...h, file, lang, mod, at: c.index, header: src.slice(startOf(c.index, min), e), open: e, close: e, methods: [], stmts: [] });
    }
    const re = /\bfun\s+(?:<[^>]*>\s*)?(?:[\w<>?.]+\.)?(\w+)\s*\(/g;
    let k;
    while ((k = re.exec(m))) {
      const paren = k.index + k[0].length - 1, pc = pairs.get(paren);
      if (!pc || functions.some(f => f.at === k.index + k[0].lastIndexOf(k[1]))) continue;
      const tail = /^\s*(:\s*[\w<>?,. ]+?)?\s*(=(?!=)|\n|$|\}|;)/.exec(m.slice(pc + 1));
      if (!tail) continue;
      let cls = null;
      for (const c of classes) if (c.open < k.index && c.close > k.index && (!cls || c.open > cls.open)) cls = c;
      let open = -1, close = -1;
      if (tail[2] === "=") {
        open = pc + tail[0].length; close = open + 1;
        while (close < m.length) {
          if (pairs.has(close)) { close = pairs.get(close) + 1; continue; }
          if (m[close] === "\n" && !/^\s*(\.|\?[.:])/.test(m.slice(close, close + 60)) && m.slice(open + 1, close).trim()) break;
          close++;
        }
      }
      const start = startOf(k.index, cls ? cls.open + 1 : 0), end = open > 0 ? open + 1 : pc + 1 + (tail[1] ? tail[0].indexOf(tail[1]) + tail[1].length : 0);
      add({ name: k[1], at: k.index + k[0].lastIndexOf(k[1]) - start, paren: paren - start }, start, end, open, close, cls);
    }
  }
  const order = (a, b) => a.at - b.at; // 찾은 방법과 관계없이 소스에 적힌 순서로
  functions.sort(order); classes.sort(order); for (const c of classes) c.methods.sort(order);
  // 순수 가상 함수만 있는 C++ 클래스는 인터페이스로 봅니다.
  if (lang === "cpp") for (const c of classes) {
    const own = c.methods.filter(f => f.name[0] !== "~" && f.name !== c.name), pure = own.filter(f => f.decl && /=\s*0\s*$/.test(f.header));
    if (pure.length) { c.abstract = true; if (pure.length === own.length && !c.stmts.some(s => !/\b(using|typedef|friend)\b|=\s*(default|delete)\s*$/.test(m.slice(s.start, s.end)))) c.kind = "interface"; }
  }
  return { classes, functions, blocks, pairs };
}

function parsePython(src, m, file, mod) {
  const classes = [], functions = [], { pairs } = scan(m), lines = m.split("\n"), starts = [];
  let pos = 0;
  for (const l of lines) { starts.push(pos); pos += l.length + 1; }
  const indentOf = l => /^[ \t]*/.exec(l)[0].replace(/\t/g, "    ").length;
  const blankLine = l => !l.trim();
  const depthAt = []; // 줄 시작이 괄호 안인지
  { let d = 0; for (const l of lines) { depthAt.push(d); for (const c of l) { if ("([{".includes(c)) d++; else if (")]}".includes(c)) d = Math.max(0, d - 1); } } }

  function bodyEnd(i, ind) {
    let k = i + 1, last = i;
    for (; k < lines.length; k++) {
      if (blankLine(lines[k]) || depthAt[k] > 0) { if (!blankLine(lines[k])) last = k; continue; }
      if (indentOf(lines[k]) <= ind) break;
      last = k;
    }
    return starts[last] + lines[last].length;
  }
  for (let i = 0; i < lines.length; i++) {
    if (depthAt[i] > 0) continue;
    const c = /^([ \t]*)class\s+(\w+)\s*(\(([^)]*)\))?/.exec(lines[i]);
    const ind = indentOf(lines[i]), at = starts[i];
    const holder = [...classes].reverse().find(k => k.open < at && k.close > at && k.indent < ind) || null;
    if (c) {
      const supers = (c[4] || "").split(",").map(x => x.trim().split(".").pop()).filter(x => /^\w+$/.test(x));
      classes.push({ kind: supers.some(s => /^(Int|Str)?(Enum|Flag)$/.test(s)) ? "enum" : "class", name: c[2], supers, abstract: supers.includes("ABC") || supers.includes("Protocol"), file, lang: "python", mod, at: at + lines[i].indexOf(c[2], 5), header: lines[i], open: at + lines[i].length, close: bodyEnd(i, ind), indent: ind, methods: [] });
      continue;
    }
    const f = /^([ \t]*)(async\s+)?def\s+(\w+)\s*\(/.exec(lines[i]);
    if (!f) continue;
    const paren = at + f[0].length - 1, pc = pairs.get(paren) ?? paren, colon = m.indexOf(":", pc), end = bodyEnd(i, ind);
    let d = i - 1;
    while (d >= 0 && !blankLine(lines[d]) && (depthAt[d] > 0 || (indentOf(lines[d]) === ind && /^\s*@/.test(lines[d])))) d--;
    const outer = functions.filter(x => x.open < at && x.close > at).pop();
    const cls = holder && !(outer && outer.open > holder.open) ? holder : null;
    const ret = /->\s*([^:]+):/.exec(m.slice(pc, colon + 1)), doc = /^\s*(?:[rRuU]?("""|'''|"|'))\s*([^\n"']+)/.exec(src.slice(colon + 1, colon + 400));
    const fn = {
      name: f[3], cls: cls ? cls.name : null, mod, file, lang: "python", at: at + f[0].lastIndexOf(f[3]), start: starts[d + 1], open: colon, close: end, nested: !!outer,
      params: src.slice(paren + 1, pc), header: src.slice(starts[d + 1], colon), ret: ret && !/^None$/.test(ret[1].trim()) ? clean(ret[1]).slice(0, 40) : "",
      doc: doc ? clean(doc[2]).slice(0, 120) : "", decl: false
    };
    functions.push(fn);
    if (cls) cls.methods.push(fn);
  }
  const main = /^if\s+__name__\s*==/m.exec(m);
  if (main) {
    const i = lines.findIndex((_, k) => starts[k] === main.index);
    functions.push({ name: "__main__", cls: null, mod, file, lang: "python", at: main.index, start: main.index, open: starts[i] + lines[i].length, close: bodyEnd(i, 0), nested: false, params: "", header: lines[i], ret: "", doc: "", decl: false });
  }
  return { classes, functions, blocks: [], pairs };
}

// .h 는 C 와 C++ 이 함께 쓰므로 내용을 보고 정합니다.
const CPP_ONLY = /^\s*(?:class\s+\w|namespace\b|template\s*<)|\b(?:public|private|protected)\s*:|\b\w+::\w/m;

function parseFile(src, file, { cppHeaders = false } = {}) {
  let lang = langOf(file);
  if (!lang) return null;
  if (/\.h$/i.test(file) && (cppHeaders || CPP_ONLY.test(mask(src, "cpp")))) lang = "cpp";
  let mod = path.basename(file).replace(/\.[^.]+$/, "");
  if (/^(index|__init__|mod)$/.test(mod) && path.dirname(file) !== ".") mod = path.basename(path.dirname(file));
  const masked = mask(src, lang), lineAt = lineIndex(src);
  const r = lang === "python" ? parsePython(src, masked, file, mod) : parseBrace(src, masked, lang, file, mod);
  for (const f of r.functions) f.line = lineAt(f.at);
  for (const c of r.classes) c.line = lineAt(c.at);
  const sections = new Map(); // 묶음 제목은 다음 제목이 나올 때까지 이어집니다.
  for (const f of [...r.functions].sort((a, b) => a.at - b.at)) if (!f.nested) { if (f.section) sections.set(f.cls, f.section); f.section = sections.get(f.cls) || ""; }
  return { file, lang, mod, src, masked, lineAt, doc: fileDoc(src), ...r };
}

module.exports = { parseFile, headerDocs, langOf, stripGenerics, KEYWORDS, clean };
