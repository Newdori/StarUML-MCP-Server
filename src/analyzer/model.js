"use strict";
// 클래스 다이어그램용 모델: 속성, 메서드, 관계를 소스에서 뽑습니다.
const { clean } = require("./parse");
const { shorten } = require("./project");

const COLLECTION = /\b(List|Set|Map|Collection|Array|ArrayList|Dictionary|IEnumerable|IList|ICollection|Queue|Sequence|Iterable|vector|list|dict|tuple|deque)\b|\[\]/;

function visibility(mods, name, lang, dflt) {
  const m = /\b(public|private|protected|internal)\b/.exec(mods || "");
  if (m) return m[1] === "internal" ? "package" : m[1];
  if (lang === "python") return /^_/.test(name) ? "private" : "public";
  if (lang === "js" && /^[_#]/.test(name)) return "private";
  return dflt || { java: "package", csharp: "private" }[lang] || "public";
}
function cppAccess(p, c, pos) {
  const m = [...p.masked.slice(c.open, pos).matchAll(/\b(?:(public|private|protected)(?:\s+(?:slots|Q_SLOTS))?|signals|Q_SIGNALS)\s*:(?!:)/g)].pop(); // Qt 의 slots, signals 포함
  return m ? m[1] || "public" : c.kind === "struct" ? "public" : "private";
}

function attributes(project, p, c) {
  const out = new Map(), { masked: m, src } = p, lang = c.lang;
  const put = (name, type, pos, mods, extra = {}) => { if (!out.has(name) && !/^(return|new|this|self)$/.test(name)) out.set(name, { name, type: shorten(type || "", 40), visibility: visibility(mods, name, lang, lang === "cpp" ? cppAccess(p, c, pos) : c.kind === "interface" ? "public" : null), line: p.lineAt(pos), ...extra }); };
  const outside = pos => pos > c.open && pos < c.close && !c.methods.some(f => f.file === c.file && pos >= f.start && pos <= Math.max(f.close, f.start)) && !p.classes.some(k => k !== c && k.open > c.open && k.close < c.close && pos >= k.at && pos <= k.close);
  if (["java", "csharp", "cpp"].includes(lang)) {
    if (c.kind === "record") { // record 의 구성 요소
      const o = c.header.indexOf("(", c.header.indexOf(c.name)), a = c.open - c.header.length + o, e = o >= 0 && p.pairs.get(a);
      if (e) for (const x of src.slice(a + 1, e).replace(/@\w+(\([^)]*\))?|\[[^\]]*\](?=\s*\w)/g, y => " ".repeat(y.length)).matchAll(/([A-Za-z_][\w.]*(?:<[^()]*?>)?(?:\[\])?\??)\s+([A-Za-z_]\w*)\s*(?:=[^,]*)?(?=,|$)/g)) put(x[2], clean(x[1]), a + 1 + x.index, lang === "csharp" ? "public" : "private");
    }
    for (const s of c.stmts) {
      let t = m.slice(s.start, s.end), off = 0;
      const eq = t.search(/=(?!=)/); const init = eq >= 0 ? t.slice(eq + 1) : ""; if (eq >= 0) t = t.slice(0, eq);
      const lab = /^[^]*\b(public|private|protected|signals|slots|Q_SIGNALS|Q_SLOTS)\s*:(?!:)/.exec(t); if (lab) { off = lab[0].length; t = t.slice(off); }
      t = t.replace(/@[\w.]+(\s*\([^)]*\))?|\[[^\]]*\](?=\s*[\w[])/g, x => " ".repeat(x.length));
      const k = /^([\s\w]*?\b)??((?:const\s+)?[A-Za-z_][\w.:]*(?:\s*<[^;]*>)?(?:\s*\[[\s,]*\])?[\s*&?]+)([A-Za-z_]\w*)\s*(?:\[[^\]]*\]\s*)?$/.exec(t.trimEnd());
      if (!k || /\b(using|typedef|friend|return|event|delegate|package|import)\b/.test(t)) continue;
      const mods = (k[1] || "") + " " + k[2], type = clean(k[2].replace(/\b(public|private|protected|internal|static|final|readonly|volatile|transient|const|virtual|override|required|sealed|mutable|abstract)\b/g, " "));
      if (!type) continue;
      put(k[3], type, s.start + off + t.trimEnd().lastIndexOf(k[3]), mods, { created: /\bnew\s+([A-Z]\w*)/.exec(init)?.[1] || (lang === "csharp" && /^\s*new\s*\(/.test(init) ? type : null) });
    }
  } else if (lang === "ts" || lang === "kotlin") {
    const re = lang === "ts" ? /(^|[;{\n])([ \t]*(?:(?:public|private|protected|readonly|static|declare|abstract|override)\s+)*)([\w$#]+)[?!]?\s*:\s*([^=;\n]+)/g : /()((?:(?:private|protected|public|internal|override|lateinit|open|const)\s+)*(?:val|var)\s+)(\w+)\s*(?::\s*(\([^()]*\)\s*->\s*[\w.?]+|[\w.]+(?:<[^()=\n]*?>(?![\w>]))?\??)|=\s*(?:\w+\.)*([A-Z]\w*)\s*\()/g;
    let k;
    const text = m.slice(c.at, c.close);
    while ((k = re.exec(text))) { const pos = c.at + k.index + k[0].indexOf(k[3], k[1].length + k[2].length); if (outside(pos) || (lang === "kotlin" && pos < c.open)) put(k[3], clean(k[4] || k[5]).replace(/[,)]\s*$/, ""), pos, k[2]); }
    const ctor = c.methods.find(f => f.name === "constructor");
    if (ctor) for (const x of ctor.params.matchAll(/((?:(?:public|private|protected|readonly)\s+)+)(\w+)\??\s*:\s*([\w<>[\].| ]+)/g)) put(x[2], clean(x[3]), ctor.at + src.slice(ctor.at).indexOf(x[0]) + x[1].length, x[1]);
  } else {
    const types = project.fieldTypes(c);
    if (lang === "python") for (const x of m.slice(c.open, c.close).matchAll(/^[ \t]+(\w+)\s*:\s*([\w[\]., |]+)/gm)) { const pos = c.open + x.index + x[0].indexOf(x[1]); if (outside(pos)) put(x[1], clean(x[2]), pos, ""); }
    const init = c.methods.find(f => f.name === "__init__" || f.name === "constructor");
    if (init) for (const x of m.slice(init.open, init.close).matchAll(/\b(?:self|this)\.([\w$#]+)\s*(?::\s*([\w[\]., |]+?))?\s*=(?!=)\s*(?:new\s+)?(?:\w+\.)*([A-Z]\w*)?/g)) put(x[1], x[2] || types.get(x[1]) || "", init.open + x.index, "", { created: x[3] && project.classes.has(x[3]) ? x[3] : null });
  }
  return [...out.values()];
}

// 열거형의 값
function literals(p, c) {
  const m = p.masked, out = []; if (c.kind !== "enum") return out;
  if (c.lang === "python") { for (const x of m.slice(c.open, c.close).matchAll(/^([ \t]+)([A-Za-z]\w*)\s*=(?!=)/gm)) if (!c.methods.some(f => c.open + x.index > f.start && c.open + x.index < f.close)) out.push(x[2]); return out; }
  let depth = 0, from = c.open + 1; const take = to => { const k = /^\s*(?:@\w+(?:\s*\([^)]*\))?\s*|\[[^\]]*\]\s*)*([A-Za-z_$][\w$]*)/.exec(m.slice(from, to)); if (k) out.push(k[1]); from = to + 1; };
  for (let i = c.open + 1; i <= c.close; i++) { const ch = m[i]; if (i === c.close || (!depth && ch === ";")) { take(i); break; } if ("({[".includes(ch)) depth++; else if (")}]".includes(ch)) depth--; else if (ch === "," && !depth) take(i); }
  return out;
}

function operations(p, c) {
  const seen = new Set(), values = new Set(literals(p, c)); // CREATED("c") 는 메서드가 아니라 값
  return c.methods.filter(f => !values.has(f.name) && !/^(__\w+__|constructor|~.*)$/.test(f.name) && f.name !== c.name && !/^(get|set|is)[A-Z]\w*$/.test(f.name + (f.decl || f.close - f.open > 80 ? "(" : ""))).filter(f => !seen.has(f.name) && seen.add(f.name)).map(f => ({
    name: f.name, returns: f.ret, params: params(f), line: f.line, file: f.file, doc: f.doc, section: f.section,
    visibility: visibility(f.header.replace(/@\w+(\([^)]*\))?/g, ""), f.name, f.lang, c.kind === "interface" ? "public" : c.lang === "cpp" && f.file === c.file ? cppAccess(p, c, f.at) : null)
  }));
}
function params(f) {
  return clean(f.params.replace(/@\w+(\s*\([^)]*\))?\s*/g, "")).split(/,(?![^<([]*[>)\]])/).map(x => x.trim()).filter(x => x && !/^(self|cls|void|\*)$/.test(x)).map(x => {
    if (["ts", "kotlin", "python", "js"].includes(f.lang)) return shorten(x.split(/[:=?]/)[0], 20);
    return (/([A-Za-z_]\w*)\s*(?:\[\])?\s*(?:=.*)?$/.exec(x) || [0, shorten(x, 20)])[1];
  }).join(", ");
}

function build(project) {
  if (project.model) return project.model;
  const items = [], byKey = new Map(), relations = [], seen = new Set();
  const add = (key, it) => { if (!byKey.has(key)) { it.id = `K${items.length + 1}`; items.push(it); byKey.set(key, it); } };
  for (const p of project.files.values()) {
    for (const c of p.classes) add(`c:${c.name}`, { cls: c, p, name: c.name, kind: c.kind === "interface" ? "interface" : c.kind === "enum" ? "enum" : "class", source: `${c.file}:${c.line}`, file: c.file, attributes: attributes(project, p, c), operations: operations(p, c), literals: literals(p, c) });
    const free = p.functions.filter(f => !f.cls && !f.decl && !f.nested && f.name !== "__main__");
    if (free.length && !p.classes.some(c => c.name === p.mod)) add(`m:${p.file}`, { p, name: p.mod, kind: "module", source: `${p.file}:${free[0].line}`, file: p.file, free, attributes: [], doc: p.doc, operations: free.map(f => ({ name: f.name, returns: f.ret, params: params(f), line: f.line, file: f.file, doc: f.doc, section: f.section, visibility: /\bstatic\b/.test(f.header) && f.lang !== "java" || /^_/.test(f.name) ? "private" : "public" })) });
  }
  const names = new Map();
  for (const it of items) { const n = names.get(it.name) || 0; names.set(it.name, n + 1); if (n) it.name = `${it.name} (${n + 1})`; }
  const rel = (type, from, to, source, extra = {}) => {
    if (!from || !to || from === to) return;
    const key = `${from.id}|${to.id}`;
    if (seen.has(key)) return;
    seen.add(key); relations.push({ id: `R${relations.length + 1}`, type, from: from.id, to: to.id, source, ...extra });
  };
  for (const it of items) if (it.cls) for (const s of it.cls.supers) { const t = byKey.get(`c:${s}`); if (t) rel(t.kind === "interface" && it.kind !== "interface" ? "realization" : "generalization", it, t, it.source); }
  for (const it of items) for (const a of it.attributes) for (const n of a.type.match(/[A-Za-z_]\w*/g) || []) {
    const t = byKey.get(`c:${n}`);
    if (t) rel(a.created && (a.created === n || a.created === a.type) ? "composition" : "association", it, t, `${it.file}:${a.line}`, { label: a.name, multiplicity: COLLECTION.test(a.type) ? "*" : "" });
  }
  for (const it of items) for (const f of it.cls ? it.cls.methods : it.free) {
    for (const c of project.callsOf(f)) rel("dependency", it, byKey.get(c.key), c.source);
    for (const n of new Set((f.params + " " + f.ret).match(/\b[A-Z]\w*/g) || [])) rel("dependency", it, byKey.get(`c:${n}`), `${f.file}:${f.line}`);
  }
  // 인터페이스를 통해 쓰는 구현체에는 의존 관계를 겹쳐 그리지 않습니다.
  const via = new Set(relations.filter(r => r.type === "realization").flatMap(r => relations.filter(x => x.to === r.to && /association|composition/.test(x.type)).map(x => `${x.from}|${r.from}`)));
  for (let i = relations.length - 1; i >= 0; i--) if (relations[i].type === "dependency" && via.has(`${relations[i].from}|${relations[i].to}`)) relations.splice(i, 1);
  return (project.model = { items, relations, byId: new Map(items.map(i => [i.id, i])) });
}

module.exports = { build };
