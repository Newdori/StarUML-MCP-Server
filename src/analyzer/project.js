"use strict";
// 프로젝트 색인: 파일 목록, 진입점, 호출 추적. 여기서 나온 줄 번호가 다이어그램의 근거가 됩니다.
const fs = require("fs"), path = require("path");
const { parseFile, headerDocs, langOf, KEYWORDS, clean } = require("./parse"), { isFullPath, HINT } = require("../paths"), { plain, faulty } = require("../tidy");

const SKIP_DIR = /^(\..+|node_modules|bower_components|build|dist|out|bin|obj|target|venv|env|__pycache__|site-packages|vendor|third_party|3rdparty|external|coverage|packages|generated|tests?|__tests__|specs?|e2e|mocks?|__mocks__)$/i;
const SKIP_FILE = /(\.min\.js|\.d\.ts|\.designer\.cs|\.g(\.i)?\.cs|\.(test|spec|stories|config)\.[cm]?[jt]sx?|Tests?\.(java|kt|cs)|^test_.*\.py|_test\.(py|c|cc|cpp)|^conftest\.py|AssemblyInfo\.cs)$/i;
const MAX_FILES = 5000, MAX_SIZE = 1024 * 1024;
// 프로젝트 밖 타입이지만 외부 연동으로 볼 만한 이름
const INTEGRATION = /(Template|Client|Producer|Publisher|Sender|Gateway|Repository|Mapper|Dao|DAO|EntityManager|Session|Connection|DbContext|Cursor|Socket)$/;
const EXTERNAL_LIB = /^(axios|requests|httpx|nodemailer|smtplib|subprocess)$/;
const NOISE = /^(log|debug|trace|print|assert|warn|info)(_|[A-Z]|$)|_(log|debug|dbg|trace|print|assert)$/;
const HTTP = "get|post|put|delete|patch";

function rootOf(dir) {
  if (!isFullPath(dir) || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new Error(`project_root 는 실제로 있는 폴더의 절대경로여야 합니다. ${HINT}`);
  return fs.realpathSync(dir);
}

function listFiles(root) {
  const files = [], todo = [""];
  let truncated = false;
  while (todo.length) {
    const rel = todo.shift();
    let items;
    try { items = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch { continue; }
    for (const it of items.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const r = rel ? `${rel}/${it.name}` : it.name;
      if (it.isDirectory()) { if (!SKIP_DIR.test(it.name)) todo.push(r); }
      else if (it.isFile() && langOf(it.name) && !SKIP_FILE.test(it.name)) {
        if (files.length >= MAX_FILES) { truncated = true; todo.length = 0; break; }
        const st = fs.statSync(path.join(root, r));
        if (st.size <= MAX_SIZE) files.push({ rel: r, sig: `${r}|${st.size}|${st.mtimeMs}` });
      }
    }
  }
  return { files, truncated };
}

// 변수 이름 → 타입 이름
function collectTypes(text, lang, into = new Map()) {
  const put = (k, v) => { if (!KEYWORDS.has(k) && k !== v) into.set(k, v); };
  let m;
  const each = (re, fn) => { while ((m = re.exec(text))) fn(m); };
  if (["java", "csharp", "cpp", "c"].includes(lang)) {
    each(/\b(?:unique_ptr|shared_ptr|Lazy|ObjectProvider|Provider|IOptions)\s*<\s*(\w+)\s*>[\s&*]+(\w+)/g, x => put(x[2], x[1]));
    each(/\b([A-Z]\w*)(?:<[^<>;(){}]*(?:<[^<>;(){}]*>[^<>;(){}]*)*>)?[\s*&?]+([A-Za-z_$]\w*)\s*(?=[=;,):{])/g, x => { if (!into.has(x[2]) || !/^(Lazy|ObjectProvider|Provider|IOptions)$/.test(x[1])) put(x[2], x[1]); });
    if (lang === "cpp") each(/(?:^|[;{}])\s*(?:static\s+|const\s+)*(?:\w+::)*([A-Z]\w*)\s+([a-z_]\w*)\s*(?=\()/g, x => { if (!into.has(x[2])) put(x[2], x[1]); });
  } else each(/\b([A-Za-z_]\w*)\s*\??\s*:\s*(?:["']\s*)?(?:\w+\.)*([A-Z]\w*)/g, x => put(x[1], x[2]));
  each(/(?:\b(?:this|self)\s*(?:\.|->)\s*)?\b(\w+)\s*(?::[^=\n]+)?=\s*(?:await\s+)?(?:new\s+)?(?:\w+\.)*([A-Z]\w*)\s*(?:<[^>()]*>)?\s*\(/g, x => put(x[1], x[2]));
  each(/\bnew\s+([A-Z]\w*)\s*\([^()]*\)\s*as\s+(\w+)|\bwith\s+(?:\w+\.)*([A-Z]\w*)\s*\([^()]*\)\s+as\s+(\w+)/g, x => put(x[2] || x[4], x[1] || x[3]));
  each(/\b(?:this|self)\s*(?:\.|->)\s*(\w+)\s*=\s*(\w+)\b(?!\s*[(.\w])/g, x => { if (into.has(x[2])) into.set(x[1], into.get(x[2])); });
  return into;
}

function shorten(s, max) { s = clean(s); return s.length > max ? s.slice(0, max - 1) + "…" : s; }

class Project {
  constructor(root, listing) {
    this.root = root; this.truncated = listing.truncated; this.files = new Map(); this.failed = [];
    this.classes = new Map(); this.byName = new Map(); this.modules = new Map(); this.impls = new Map();
    const has = lang => listing.files.some(f => !/\.h$/i.test(f.rel) && langOf(f.rel) === lang), cppHeaders = has("cpp") && !has("c");
    for (const { rel } of listing.files) {
      try {
        const p = parseFile(fs.readFileSync(path.join(root, rel), "utf8").replace(/^\uFEFF/, " "), rel, { cppHeaders });
        this.files.set(rel, p);
      } catch (e) { this.failed.push(`${rel}: ${e.message}`); }
    }
    const push = (map, k, v) => { if (map.has(k)) map.get(k).push(v); else map.set(k, [v]); };
    for (const p of this.files.values()) {
      push(this.modules, p.mod, p);
      for (const c of p.classes) { push(this.classes, c.name, c); for (const s of c.supers) push(this.impls, s, c); }
      for (const f of p.functions) push(this.byName, f.name, f);
    }
    // C++ 는 선언(.hpp)과 정의(.cpp)가 나뉘므로 정의를 클래스에 다시 붙입니다.
    for (const p of this.files.values()) for (const f of p.functions) {
      if (f.decl || !f.cls) continue;
      for (const c of this.classes.get(f.cls) || []) if (!c.methods.includes(f)) c.methods.push(f);
    }
    // C 와 C++ 는 함수의 설명을 헤더에만 적기도 합니다.
    const said = new Map(); for (const p of this.files.values()) if (/\.(h|hh|hpp|hxx)$/i.test(p.file)) for (const [k, v] of headerDocs(p.src)) if (!said.has(k)) said.set(k, v);
    if (said.size) for (const p of this.files.values()) for (const f of p.functions) if (!f.doc && !f.cls && ["c", "cpp"].includes(f.lang)) f.doc = said.get(f.name) || "";
    this.entries = this.findEntries();
  }

  // 진입점이 아닌 함수에서 시작할 때. 다른 함수가 부르는 공개 함수는 진입점 목록에 없습니다.
  startAt(name) {
    const k = String(name).trim().replace(/\(\s*\)$/, "").toLowerCase(), all = [...this.files.values()].flatMap(p => p.functions.filter(f => !f.decl)), fn = all.find(f => f.name.toLowerCase() === k) || all.find(f => `${f.cls || f.mod}.${f.name}`.toLowerCase() === k);
    return fn ? { id: fn.name, kind: "api", label: fn.name, fn, file: fn.file, source: `${fn.file}:${fn.line}`, roles: [] } : null;
  }

  // ── 진입점 ────────────────────────────────────────────────────────────
  findEntries() {
    const list = [], seen = new Set();
    const add = (kind, label, fn, p, pos, extra = {}) => {
      const key = `${label}|${p.file}|${pos}`;
      if (seen.has(key)) return;
      seen.add(key);
      list.push({ kind, label, fn, file: p.file, line: p.lineAt(pos), roles: [], ...extra });
    };
    const firstStr = s => { const m = /["'`]([^"'`]*)["'`]/.exec(s || ""); return m ? m[1] : ""; };
    const join = (a, b) => ("/" + [a, b].join("/")).replace(/\/+/g, "/").replace(/(.)\/$/, "$1");
    const rolesOf = s => {
      const out = [];
      for (const m of s.matchAll(/(?:hasRole|hasAnyRole|hasAuthority|hasAnyAuthority|Secured|RolesAllowed|Roles)\s*(?:\(|=)\s*([^)\]]*)/g)) for (const r of m[1].matchAll(/["']([^"']+)["']|["']?(?:ROLE_)([A-Z_]+)/g)) out.push(...(r[1] || r[2]).split(",").map(x => x.trim().replace(/^ROLE_/, "")));
      return [...new Set(out.filter(Boolean))];
    };

    for (const p of this.files.values()) {
      const { lang, src, masked } = p;
      for (const f of p.functions) {
        if (f.decl) continue;
        const h = f.header, c = f.cls ? p.classes.find(x => x.name === f.cls) : null, ch = c ? c.header : "", roles = rolesOf(ch + "\n" + h);
        const annoAt = re => { const m = re.exec(h); return f.start + (m ? m.index : 0); };
        if (lang === "java" || lang === "kotlin") {
          let m = /@(Get|Post|Put|Delete|Patch|Request)Mapping\s*(\((?:[^()"]|"[^"]*"|\([^()]*\))*\))?/.exec(h);
          if (m && /Controller\b/.test(ch)) {
            const base = /@RequestMapping\s*(\((?:[^()"]|"[^"]*"|\([^()]*\))*\))?/.exec(ch);
            const verb = m[1] !== "Request" ? m[1].toUpperCase() : (/RequestMethod\.(\w+)/.exec(m[2] || "") || [0, "GET"])[1];
            add("http", `${verb} ${join(firstStr(base && base[1]), firstStr(m[2]))}`, f, p, f.start + m.index, { roles });
          } else if (/@Scheduled\b/.test(h)) add("schedule", `${f.cls || f.mod}.${f.name}`, f, p, annoAt(/@Scheduled/));
          else if ((m = /@(Kafka|Rabbit|Jms|Sqs|Event|TransactionalEvent|Stream)Listener\b\s*(\([^)]*\))?/.exec(h))) add("message", `${m[1]} ${firstStr(m[2]) || f.name}`, f, p, f.start + m.index);
          else if (/^do(Get|Post|Put|Delete)$/.test(f.name) && c && c.supers.some(s => /Servlet$/.test(s))) add("http", `${f.name.slice(2).toUpperCase()} ${firstStr((/@WebServlet\s*(\([^)]*\))/.exec(ch) || [])[1]) || "/" + f.cls}`, f, p, f.at);
          else if (f.name === "main" && (/String/.test(f.params) || lang === "kotlin")) add("main", `${f.cls || f.mod}.main`, f, p, f.at);
        } else if (lang === "csharp") {
          const m = /\[Http(Get|Post|Put|Delete|Patch)\s*(\([^)]*\))?/.exec(h);
          if (m) {
            const rt = /\[Route\s*\(([^)]*)\)/.exec(ch), base = firstStr(rt && rt[1]).replace(/\[controller\]/i, (f.cls || "").replace(/Controller$/, "")), own = firstStr(m[2]) || firstStr((/\[Route\s*\(([^)]*)\)/.exec(h) || [])[1]);
            add("http", `${m[1].toUpperCase()} ${/^[~/]/.test(own) ? own.replace(/^~/, "") : join(base, own)}`, f, p, f.start + m.index, { roles });
          } else if (/\bobject\??\s+\w+\s*,\s*[\w.]*(EventArgs|Args)\b/.test(f.params) && f.close - f.open > 4) add("ui", f.name, f, p, f.at);
          else if (/\[(Relay|Async)?Command\b/.test(h)) add("ui", f.name, f, p, f.at);
          else if (f.name === "Main" && /\bstatic\b/.test(h)) add("main", `${f.cls}.Main`, f, p, f.at);
        } else if (lang === "python") {
          let m = new RegExp(`@([\\w.]+)\\.(${HTTP}|route)\\s*\\(([^]*?)\\)\\s*(?:\\n|$)`).exec(h);
          if (m && /["']/.test(m[3])) {
            const verb = m[2] === "route" ? ((/methods\s*=\s*[[(]([^\])]*)/.exec(m[3]) || [0, "GET"])[1].match(/[A-Z]+/g) || ["GET"]).join("|") : m[2].toUpperCase();
            const pre = new RegExp(`\\b${m[1].split(".").pop()}\\s*=\\s*(?:APIRouter|Blueprint)\\s*\\(([^)]*)`).exec(src);
            add("http", `${verb} ${join(pre ? firstStr((/(?:url_)?prefix\s*=\s*(["'][^"']*["'])/.exec(pre[1]) || [])[1]) : "", firstStr(m[3]))}`, f, p, f.start + m.index, { roles });
          } else if ((m = /@([\w.]+\.)?(tool|call_tool|resource|prompt)\s*\(/.exec(h))) add("tool", `tool ${f.name}`, f, p, f.start + m.index);
          else if (/@(shared_task|[\w.]+\.task)\b/.test(h)) add("message", `task ${f.name}`, f, p, f.at);
          else if (/@([\w.]+\.)?(command|callback)\s*\(/.test(h)) add("cli", `command ${f.name}`, f, p, f.at);
          else if (f.name === "__main__") add("main", `${f.mod} 실행`, f, p, f.at);
        } else if (lang === "ts" || lang === "js") {
          const m = new RegExp(`@(Get|Post|Put|Delete|Patch|Cron|EventPattern|MessagePattern)\\s*\\(([^)]*)\\)`).exec(h);
          if (m && c) {
            if (/Cron/.test(m[1])) add("schedule", `${f.cls}.${f.name}`, f, p, f.start + m.index);
            else if (/Pattern/.test(m[1])) add("message", firstStr(m[2]) || f.name, f, p, f.start + m.index);
            else add("http", `${m[1].toUpperCase()} ${join(firstStr((/@Controller\s*\(([^)]*)\)/.exec(ch) || [])[1]), firstStr(m[2]))}`, f, p, f.start + m.index, { roles });
          } else if (/^(GET|POST|PUT|DELETE|PATCH)$/.test(f.name) && /(^|\/)app\/.*route\.[jt]sx?$/.test(p.file)) add("http", `${f.name} ${p.file.replace(/^.*?(^|\/)app\//, "/").replace(/\/?route\.[jt]sx?$/, "") || "/"}`, f, p, f.at);
        } else if (f.name === "main" && !f.cls) add("main", `${f.mod} main`, f, p, f.at);
      }

      if (lang === "cpp") {
        const ui = (cls, name, pos) => { const c = this.classFor(cls, p.file), fn = c && c.methods.find(f => f.name === name && !f.decl); if (fn && !list.some(e => e.fn === fn)) add("ui", `${cls}.${name}`, fn, this.files.get(fn.file), fn.at); };
        for (const m of masked.matchAll(/\bON_\w+\s*\([^()]*?&?\s*(\w+)::(\w+)\s*\)/g)) ui(m[1], m[2], m.index); // MFC 메시지 맵
        for (const m of masked.matchAll(/\bconnect\s*\(/g)) { // Qt connect(보낸 쪽, 신호, 받는 쪽, &클래스::슬롯 또는 SLOT(슬롯()))
          const s = masked.slice(m.index, p.pairs.get(m.index + m[0].length - 1) || m.index), k = /&\s*(\w+)::(\w+)\s*(?:,[^,&]*)?$/.exec(s), old = /\bSLOT\s*\(\s*(\w+)/.exec(s), own = p.functions.find(f => f.open < m.index && f.close > m.index);
          if (k) ui(k[1], k[2], m.index); else if (old && own && own.cls) ui(own.cls, old[1], m.index);
        }
        for (const f of p.functions) if (!f.decl && f.cls && /^on_\w+_[a-z]\w*$/.test(f.name)) ui(f.cls, f.name, f.at); // Qt 자동 연결 슬롯
      }
      if (lang === "ts" || lang === "js") {
        const re = new RegExp(`\\b(app|server|fastify|api|\\w*[rR]outer|\\w*[rR]outes?)\\s*\\.\\s*(${HTTP})\\s*\\(\\s*(?=["'\`])`, "g");
        let m;
        while ((m = re.exec(masked))) {
          const open = masked.indexOf("(", m.index + m[1].length), close = p.pairs.get(open);
          if (!close) continue;
          const url = /^\(\s*(["'`])([^]*?)\1\s*,/.exec(src.slice(open, close));
          if (!url) continue;
          const bodyAt = open + url[0].length, rest = masked.slice(bodyAt, close), label = `${m[2].toUpperCase()} ${url[2]}`;
          if (/=>|\bfunction\b/.test(rest)) {
            const fn = { name: label, cls: null, mod: p.mod, file: p.file, lang, at: m.index, start: m.index, open: bodyAt, close, nested: true, params: "", header: "", ret: "", doc: "", decl: false, line: p.lineAt(m.index), inline: true };
            add("http", label, fn, p, m.index);
          } else {
            const ref = rest.split(",").pop().trim().replace(/\.bind\s*\([^)]*\)$/, "").split(".");
            const fn = this.resolveRef(p, ref);
            if (fn) add("http", label, fn, p, m.index);
          }
        }
      } else if (lang === "python") {
        let m;
        const dj = /\b(?:re_)?path\s*\(\s*r?(["'])(.*?)\1\s*,\s*([\w.]+)/g;
        while ((m = dj.exec(src))) { const fn = this.resolveRef(p, m[3].split(".")); if (fn) add("http", `ANY /${m[2]}`, fn, p, m.index); }
        const ui = /\.(?:clicked|triggered|activated|returnPressed|pressed)\.connect\s*\(\s*(?:self\.)?(\w+)|\bcommand\s*=\s*(?:self\.)?([a-z_]\w*)\b/g;
        while ((m = ui.exec(masked))) { const fn = p.functions.find(f => f.name === (m[1] || m[2])); if (fn) add("ui", fn.name, fn, p, m.index); }
      }
    }

    if (!list.some(e => e.kind !== "main")) list.push(...this.rootFunctions(list));
    list.forEach((e, i) => { e.id = `E${i + 1}`; e.source = `${e.file}:${e.line}`; });
    return list;
  }

  // 라이브러리처럼 진입점 표시가 없으면, 아무도 부르지 않고 다른 모듈을 부르는 함수를 진입점으로 봅니다.
  // 모듈이 하나뿐이면 그런 함수가 없으므로, 아무도 부르지 않는 공개 함수를 모두 봅니다.
  rootFunctions(known) {
    const called = new Set(), scored = [], own = [];
    const all = [...this.files.values()].flatMap(p => p.functions.filter(f => !f.decl));
    for (const f of all) {
      const calls = this.callsOf(f);
      let out = 0;
      for (const c of calls) { if (c.fn && c.fn !== f) called.add(c.fn); if (c.key !== this.partOf(f).key) out++; }
      if (out) scored.push({ f, out }); else if (!(f.cls ? /(^|\s)(private|protected|internal)\s/ : /(^|\s)static\s/).test(f.header) && !/^_/.test(f.name)) own.push({ f, out: calls.length });
    }
    const free = l => l.filter(s => !called.has(s.f) && !s.f.nested && !known.some(k => k.fn === s.f)), found = free(scored);
    return (found.length || known.length ? found : free(own))
      .sort((a, b) => b.out - a.out).slice(0, 40)
      .map(({ f }) => ({ kind: "api", label: f.cls ? `${f.cls}.${f.name}` : f.name, fn: f, file: f.file, line: f.line, roles: [] }));
  }

  // ── 이름 해석 ─────────────────────────────────────────────────────────
  partOf(f) { return f.cls ? { key: `c:${f.cls}`, name: f.cls } : { key: `m:${f.file}`, name: f.mod }; }

  imports(p) {
    if (p.imports) return p.imports;
    const map = new Map(), src = p.src;
    let m;
    const mods = spec => {
      if (p.lang === "python") {
        const parts = spec.replace(/^\.+/, "").split(".").filter(Boolean), tail = parts.join("/");
        return tail ? [...this.files.values()].find(q => q.lang === "python" && (`/${q.file}`.endsWith(`/${tail}.py`) || `/${q.file}`.endsWith(`/${tail}/__init__.py`))) : null;
      }
      if (!/^[.@~]/.test(spec)) return null;
      const base = spec.startsWith(".") ? path.posix.normalize(path.posix.join(path.posix.dirname(p.file), spec)) : spec.replace(/^[@~]\//, "");
      const stem = base.replace(/\.[cm]?[jt]sx?$/, "");
      return [...this.files.values()].find(q => { const s = q.file.replace(/\.[^.]+$/, ""); return s === stem || s === `${stem}/index` || (!spec.startsWith(".") && (`/${s}`.endsWith(`/${stem}`) || `/${s}`.endsWith(`/${stem}/index`))); }) || null;
    };
    const names = (list, target, sep) => list.split(",").map(x => x.trim()).filter(Boolean).forEach(x => { const [a, b] = x.replace(/^type\s+/, "").split(sep).map(y => y.trim()); map.set(b || a, { mod: target, name: a }); });
    if (p.lang === "python") {
      const re = /^[ \t]*from\s+([.\w]+)\s+import\s+(?:\(([^)]*)\)|([^\n#]+))/gm;
      while ((m = re.exec(src))) {
        for (const x of (m[2] || m[3]).split(",").map(y => y.replace(/#.*$/gm, "").trim()).filter(Boolean)) {
          const [a, b] = x.split(/\s+as\s+/), sub = mods(`${m[1].replace(/\.$/, "")}.${a}`), own = mods(m[1]);
          if (sub) map.set(b || a, { mod: sub }); else if (own) map.set(b || a, { mod: own, name: a });
        }
      }
      const r2 = /^[ \t]*import\s+([\w.]+)(?:\s+as\s+(\w+))?/gm;
      while ((m = r2.exec(src))) { const t = mods(m[1]); if (t) map.set(m[2] || m[1].split(".").pop(), { mod: t }); }
    } else if (p.lang === "js" || p.lang === "ts") {
      const re = /\bimport\s+(?:type\s+)?([^"';]+?)\s+from\s*["']([^"']+)["']|\b(?:const|let|var)\s+(\{[^}]*\}|[\w$]+)\s*=\s*require\s*\(\s*["']([^"']+)["']\s*\)/g;
      while ((m = re.exec(src))) {
        const t = mods(m[2] || m[4]);
        if (!t) continue;
        const spec = m[1] || m[3], braces = /\{([^}]*)\}/.exec(spec);
        if (braces) names(braces[1], t, m[1] ? /\s+as\s+/ : /\s*:\s*/);
        const def = spec.replace(/\{[^}]*\}/, "").replace(/\*\s*as\s+/, "").replace(/,/g, "").trim();
        if (def) map.set(def, { mod: t });
      }
    }
    return (p.imports = map);
  }

  resolveRef(p, parts) {
    parts = parts.map(x => x.trim()).filter(x => x && x !== "this" && x !== "self");
    if (!parts.length || !parts.every(x => /^[\w$]+$/.test(x))) return null;
    const name = parts[parts.length - 1];
    if (parts.length === 1) return p.functions.find(f => f.name === name && !f.decl) || this.imported(p, name);
    const c = this.resolveCall({ recv: parts.slice(0, -1), name }, { file: p.file, cls: null, lang: p.lang, params: "", open: 0, close: 0 }, p);
    return c ? c.fn : null;
  }
  imported(p, name) {
    const im = this.imports(p).get(name);
    return im && im.mod && im.name ? im.mod.functions.find(f => f.name === im.name && !f.cls && !f.decl) || null : null;
  }

  classFor(name, near) {
    if (!name) return null;
    const list = this.classes.get(name) || this.classes.get("I" + name);
    if (!list) return null;
    const dir = near ? path.posix.dirname(near) : "";
    return list.find(c => c.file === near) || list.find(c => path.posix.dirname(c.file) === dir) || list[0];
  }
  fieldTypes(cls) {
    if (cls.fields) return cls.fields;
    cls.fields = new Map();
    for (const s of cls.supers) { const up = this.classFor(s, cls.file); if (up && up !== cls && !up.busy) { cls.busy = true; for (const [k, v] of this.fieldTypes(up)) cls.fields.set(k, v); cls.busy = false; } }
    const p = this.files.get(cls.file);
    let text = "", at = cls.open + 1;
    for (const f of [...cls.methods].filter(x => x.file === cls.file && !x.decl).sort((a, b) => a.start - b.start)) {
      const ctor = f.name === cls.name || f.name === "constructor" || f.name === "__init__";
      if (f.start < at) continue;
      text += p.masked.slice(at, f.start) + "\n";
      if (ctor) text += p.masked.slice(f.at, f.close) + "\n";
      at = f.close + 1;
    }
    text = p.masked.slice(cls.at, cls.open) + ";\n" + text + p.masked.slice(at, cls.close);
    return collectTypes(text, cls.lang, cls.fields);
  }
  moduleTypes(p) { return (p.types ||= collectTypes(p.masked.replace(/\{[^{}]*\}/g, ""), p.lang)); }
  localTypes(f, p) {
    if (f.locals) return f.locals;
    return (f.locals = f.open > 0 ? collectTypes(p.masked.slice(f.at, f.close), f.lang) : new Map());
  }

  // 클래스에서 메서드를 찾고, 인터페이스면 구현체로 바꿉니다.
  method(cls, name, depth = 0) {
    if (!cls || depth > 5) return null;
    const own = cls.methods.filter(f => f.name === name), body = own.find(f => !f.decl);
    if (body) return { cls, fn: body };
    const impls = (this.impls.get(cls.name) || []).filter(c => c !== cls);
    if (own.length || cls.abstract) {
      const hits = impls.map(c => this.method(c, name, depth + 1)).filter(h => h && !h.fn.decl);
      if (hits.length) {
        const best = hits.find(h => h.cls.name === `${cls.name.replace(/^I(?=[A-Z])/, "")}Impl` || h.cls.name === cls.name.replace(/^I(?=[A-Z])/, "")) || hits[0];
        return { ...best, note: hits.length > 1 ? `${cls.name} 구현체 ${hits.length}개 중 ${best.cls.name} 로 추적` : "" };
      }
    }
    if (own.length) return { cls, fn: own[0] };
    for (const s of cls.supers) { const up = this.classFor(s, cls.file); if (up && up !== cls) { const h = this.method(up, name, depth + 1); if (h) return h; } }
    return null;
  }

  resolveCall(call, f, p) {
    const { recv, name } = call;
    const ofClass = (cls, h) => {
      if (h) return { key: `c:${h.cls.name}`, part: h.cls.name, fn: h.fn, note: h.note };
      // 상속으로만 있는 메서드(JpaRepository.save 등)는 저장소·연동 타입일 때만 남김
      return INTEGRATION.test(cls.name) || cls.supers.some(s => INTEGRATION.test(s)) ? { key: `c:${cls.name}`, part: cls.name, fn: null } : null;
    };
    const ofModule = (q, n) => { const fn = q.functions.find(x => x.name === n && !x.decl); return fn ? { key: fn.cls ? `c:${fn.cls}` : `m:${q.file}`, part: fn.cls || q.mod, fn } : null; };
    const own = f.cls ? this.classFor(f.cls, f.file) : null;
    const chain = recv.filter(x => x !== "this" && x !== "self" && x !== "super" && x !== "base" && x !== "cls");

    if (!chain.length) {
      if (own) { const h = this.method(own, name); if (h) return { key: `c:${f.cls}`, part: f.cls, fn: h.fn, note: h.note }; }
      if (recv.length) return null;
      if (["java", "csharp"].includes(f.lang)) return null;
      const here = p.functions.find(x => x.name === name && !x.cls && !x.decl && x !== f);
      if (here) return { key: `m:${p.file}`, part: p.mod, fn: here };
      const im = this.imported(p, name);
      if (im) return { key: `m:${im.file}`, part: im.mod, fn: im };
      if (["c", "cpp", "kotlin"].includes(f.lang)) {
        const all = (this.byName.get(name) || []).filter(x => !x.decl && !x.cls && !/\bstatic\b/.test(x.header));
        if (all.length) { const t = all.find(x => path.posix.dirname(x.file) === path.posix.dirname(p.file)) || all[0]; return { key: `m:${t.file}`, part: t.mod, fn: t }; }
      }
      return null;
    }

    const locals = this.localTypes(f, p);
    if (chain.length === 1 && EXTERNAL_LIB.test(chain[0]) && !this.modules.has(chain[0])) return { key: `x:${chain[0]}`, part: chain[0], fn: null, external: true };
    let type = null, first = chain[0];
    const explicitThis = recv[0] === "this" || recv[0] === "self";
    if (!explicitThis && locals.has(first)) type = locals.get(first);
    else if (own && this.fieldTypes(own).has(first)) type = own.fields.get(first);
    else if (this.classes.has(first)) type = first;
    else {
      const im = this.imports(p).get(first);
      if (im && im.mod) {
        if (chain.length === 1) { const r = ofModule(im.mod, name); if (r) return r; }
        const c = im.mod.classes.find(x => x.name === (im.name || first)) || im.mod.classes.find(x => x.name.toLowerCase() === first.toLowerCase());
        if (c) type = c.name;
        else { const t = this.moduleTypes(im.mod).get(im.name || first); if (t) type = t; }
      } else if (["js", "ts", "python"].includes(f.lang) && !explicitThis) { const t = this.moduleTypes(p).get(first); if (t && this.classes.has(t)) type = t; }
      if (!type) {
        const guess = first.replace(/^(m_|_+)/, "").replace(/_+$/, "").replace(/(?:^|_)(\w)/g, (_, c) => c.toUpperCase());
        type = this.classFor(guess, p.file) || INTEGRATION.test(guess) ? guess : null;
      }
    }
    for (let k = 1; k < chain.length && type; k++) { const c = this.classFor(type, p.file); type = c ? this.fieldTypes(c).get(chain[k]) || null : null; }
    if (!type) return null;
    const cls = this.classFor(type, p.file);
    if (cls) return ofClass(cls, this.method(cls, name));
    return INTEGRATION.test(type) ? { key: `x:${type}`, part: type, fn: null, external: true } : null;
  }

  // ── 함수 안의 호출 ────────────────────────────────────────────────────
  callsOf(f) {
    if (f.calls) return f.calls;
    const out = [], p = this.files.get(f.file);
    f.calls = out;
    if (f.decl || f.open < 0) return out;
    const m = p.masked, from = f.open + 1, to = f.close, body = m.slice(from, to), inner = f.lang === "python" ? p.functions.filter(x => x !== f && x.start > f.open && x.close <= f.close) : [];
    const skip = pos => inner.some(x => pos >= x.start && pos < x.close);
    const found = new Map();
    // -> 는 C/C++ 에서만 멤버 접근이고 다른 언어에서는 람다나 case 의 화살표입니다.
    const re = ["c", "cpp"].includes(f.lang) ? /(?<![\w$.>:])((?:[A-Za-z_$][\w$]*\s*(?:\.|->|::)\s*)*)([A-Za-z_$][\w$]*)\s*(?:<[\w\s,.?[\]]*>)?\s*\(/g : /(?<![\w$.:])((?:[A-Za-z_$][\w$]*\s*(?:\?\.|!\.|\.|::)\s*)*)([A-Za-z_$][\w$]*)\s*(?:<[\w\s,.?[\]]*>)?\s*\(/g;
    let c;
    while ((c = re.exec(body))) {
      const recv = c[1].split(/\?\.|!\.|\.|->|::/).map(x => x.trim()).filter(Boolean), name = c[2], pos = from + c.index + c[1].length;
      if (KEYWORDS.has(name) || /\b(new|def|fun|function|class)\s*$/.test(body.slice(Math.max(0, c.index - 12), c.index))) continue;
      found.set(from + c.index + c[0].length - 1, { recv, name, pos });
    }
    const viaNew = /\b(?:new\s+)?([A-Z]\w*)\s*\(([^()]*)\)\s*(?:\.|->)\s*([A-Za-z_]\w*)\s*\(/g;
    while ((c = viaNew.exec(body))) if (this.classes.has(c[1])) found.set(from + c.index + c[0].length - 1, { recv: [c[1]], name: c[3], pos: from + c.index + c[0].lastIndexOf(c[3]) });

    for (const [paren, call] of [...found].sort((a, b) => a[0] - b[0])) {
      if (skip(call.pos) || NOISE.test(call.name)) continue;
      const t = this.resolveCall(call, f, p);
      if (!t || t.fn === f || this.trivial(t.fn)) continue;
      const pc = p.pairs.get(paren) || paren + 1;
      out.push({ ...t, name: call.name, pos: call.pos, end: pc, args: this.args(p.src.slice(paren + 1, pc)), source: `${f.file}:${p.lineAt(call.pos)}`, ...this.context(p, f, call.pos) });
    }
    // 인자 안의 호출이 먼저 실행됩니다: a(b()) → b, a
    out.sort((a, b) => (a.pos < b.pos && b.pos < a.end ? 1 : b.pos < a.pos && a.pos < b.end ? -1 : a.pos - b.pos));
    return out;
  }
  trivial(fn) { // 필드만 읽고 쓰는 getter/setter
    if (!fn || fn.decl) return false;
    if (!/^(get|set|is|has)[A-Z_]/.test(fn.name)) return false;
    const b = this.files.get(fn.file).masked.slice(fn.open + 1, fn.close);
    return b.trim().length < 80 && !/\w\s*\(/.test(b);
  }
  args(s) {
    s = clean(s);
    if (s.length <= 30 && !/=>|->|\{/.test(s)) return s;
    const parts = []; let d = 0, cur = "";
    for (const ch of s) { if ("([{".includes(ch)) d++; if (")]}".includes(ch)) d--; if (ch === "," && d === 0) { parts.push(cur); cur = ""; } else cur += ch; }
    if (cur.trim()) parts.push(cur);
    const short = x => { const k = /^[\w$.]*?\.(?:get)?([A-Za-z_]\w*)\(\)$/.exec(x); return k ? k[1][0].toLowerCase() + k[1].slice(1) : null; }; // line.getProductId() → productId
    return shorten(parts.map(x => short(x.trim()) || (/^[\w$.&*"' -]+$/.test(x.trim()) ? x.trim() : ((/^\w+/.exec(x.trim()) || [""])[0] + "…"))).join(", "), 30);
  }

  // 호출을 감싸는 조건과 반복. 원본 코드 조각을 그대로 돌려줍니다.
  // guards 는 바깥부터 순서대로이고, 같은 if 의 갈래는 chain 이 같고 at 이 다릅니다.
  context(p, f, pos) {
    const guards = [], m = p.masked, src = p.src;
    const add = (kind, text, at, chain = at, other = false, prior = []) => guards.push({ kind, text, at, chain, other, prior }); // prior: else 앞 갈래들
    // else 가 이어지는 첫 if 의 위치
    const root = b => (/^\s*else\b/.test(m.slice(b.headerStart, b.open)) ? elseRoot(b.headerStart) : b.open);
    const elseRoot = s => {
      while (s > f.open && /\s/.test(m[s - 1])) s--;
      const blk = p.blocks.find(x => x.close === s - 1); if (blk) return root(blk);
      let t = s - 1; while (t > f.open && !";{}".includes(m[t - 1])) t--;
      if (/^\s*else\b/.test(m.slice(t, s))) return elseRoot(t);
      const q = m.slice(t, s).search(/\bif\s*\(/); return q < 0 ? s : t + q;
    };
    // s 에서 시작하는 else 의 앞 갈래들. bad: 오류만 적고 끝나는 갈래. 조건이 성공 확인이면 그 else 가 실패한 흐름이라 아닙니다.
    const priors = s => {
      while (s > f.open && /\s/.test(m[s - 1])) s--;
      const blk = p.blocks.find(x => x.close === s - 1); let t = s - 1; if (blk) t = blk.headerStart; else while (t > f.open && !";{}".includes(m[t - 1])) t--;
      const q = m.slice(t, blk ? blk.open : s).search(/\bif\s*\(/), c = q >= 0 && paren(t + q); if (!c) return [];
      return [...(/^\s*else\b/.test(m.slice(t, s)) ? priors(t) : []), { text: clean(c.text), at: blk ? blk.open : t + q, bad: plain(clean(c.text)) !== "" && faulty(blk ? m.slice(blk.open + 1, blk.close) : m.slice(c.end + 1, s)) }];
    };
    const paren = at => { const o = m.indexOf("(", at); return o >= 0 && p.pairs.has(o) ? { text: src.slice(o + 1, p.pairs.get(o)), end: p.pairs.get(o) } : null; };
    const loopText = t => clean(t).replace(/^(?:final\s+|const\s+|let\s+|var\s+)+/, "");
    if (f.lang === "python") {
      const lines = (p.lines ||= src.split("\n")), ln = p.lineAt(pos) - 1, ind = l => /^[ \t]*/.exec(l)[0].replace(/\t/g, "    ").length, top = p.lineAt(f.at) - 1;
      let cur = ind(lines[ln]);
      for (let i = ln - 1; i > top && cur > 0; i--) {
        if (!lines[i].trim() || /^\s*#/.test(lines[i]) || ind(lines[i]) >= cur) continue;
        cur = ind(lines[i]);
        const t = lines[i].trim().replace(/:\s*(#.*)?$/, "");
        let k;
        const first = () => { for (let j = i; j > top; j--) { if (!lines[j].trim() || ind(lines[j]) > cur) continue; if (ind(lines[j]) < cur) break; if (/^\s*if\b/.test(lines[j])) return j; } return i; };
        const earlier = () => { const out = []; for (let j = i - 1; j > top; j--) { if (!lines[j].trim() || ind(lines[j]) > cur) continue; const q = ind(lines[j]) === cur && /^(if|elif)\s+(.+?):/.exec(lines[j].trim()); if (!q) break; out.unshift({ text: clean(q[2]), at: j, bad: false }); if (q[1] === "if") break; } return out; };
        if ((k = /^(if|elif)\s+(.+)/.exec(t))) add("opt", k[2], i, first(), false, k[1] === "elif" ? earlier() : []);
        else if (/^else$/.test(t)) { for (let j = i - 1; j > top; j--) if (lines[j].trim() && ind(lines[j]) === cur) { const q = /^(?:if|elif)\s+(.+?):/.exec(lines[j].trim()); if (q) add("opt", `not (${q[1]})`, i, first(), true, earlier()); break; } else if (lines[j].trim() && ind(lines[j]) < cur) break; }
        else if ((k = /^except\s*(.*)/.exec(t))) add("opt", `예외 ${k[1]}`.trim(), i);
        else if ((k = /^(?:async\s+)?for\s+(.+)/.exec(t)) || (k = /^while\s+(.+)/.exec(t))) add("loop", k[1], i);
      }
      const inline = /^\s*(?:if|elif)\s+(.+?):\s*\S/.exec(lines[ln]);
      if (inline && pos > m.lastIndexOf("\n", pos) + inline[0].length - 1) add("opt", inline[1], ln);
    } else {
      for (const b of p.blocks) {
        if (b.open < f.open || b.open >= pos || b.close <= pos || b === f.block || b.open === f.open) continue;
        const h = m.slice(b.headerStart, b.open);
        let k;
        if (b.inParen) continue;
        // 세미콜론이 없는 언어는 앞 문장이 함께 들어오므로, 괄호가 블록 바로 앞에서 닫히는 것을 고릅니다.
        k = [...h.matchAll(/\b(if|while|for|foreach|catch|switch|when)\s*(?:await\s*)?\(/g)].find(x => { const e = p.pairs.get(b.headerStart + x.index + x[0].length - 1); return e && !m.slice(e + 1, b.open).trim(); });
        if (k) {
          const c = paren(b.headerStart + k.index);
          if (k[1] === "if") add("opt", c.text, b.open, root(b), false, /^\s*else\b/.test(h) ? priors(b.headerStart) : []);
          else if (k[1] === "catch") add("opt", `예외 ${c.text.trim().split(/\s+/)[0]}`, b.open);
          else if (k[1] === "switch" || k[1] === "when") { const x = this.caseOf(p, f, b, pos); if (x) add("opt", `${clean(c.text)} = ${x.text}`, x.at, b.open); }
          else add("loop", loopText(c.text), b.open);
        } else if (/\bwhen\s*$/.test(h)) { const x = this.caseOf(p, f, b, pos); if (x) add("opt", x.text, x.at, b.open); }
        else if (/^\s*else\s*$/.test(h)) {
          const P = priors(b.headerStart); if (P.length) add("opt", `not (${P[P.length - 1].text})`, b.open, root(b), true, P);
        }
      }
      // 중괄호 없는 if/for
      let s = pos;
      while (s > f.open && !";{}".includes(m[s - 1])) s--;
      for (const k of m.slice(s, pos).matchAll(/\b(if|for|while|foreach)\s*\(/g)) {
        const c = paren(s + k.index), rest = c && c.end < pos ? m.slice(c.end + 1, pos).trimStart() : "\n";
        if (rest.includes("\n") && !/^[\w$.]*\s*\n\s*[.?]/.test(rest)) continue; // 다음 줄은 다른 문장
        if (k[1] !== "if") add("loop", loopText(c.text), s + k.index); else add("opt", /\belse\b/.test(rest) ? `not (${clean(c.text)})` : c.text, s + k.index, ...(/^\s*else\b/.test(m.slice(s, pos)) ? [elseRoot(s), false, priors(s)] : [s + k.index]));
      }
      if (/^\s*else\b(?!\s*if\b)/.test(m.slice(s, pos))) { // 중괄호 없는 else: 바로 앞 if 의 조건을 뒤집음
        const P = priors(s); if (P.length) add("opt", `not (${P[P.length - 1].text})`, s, elseRoot(s), true, P);
      }
      // 컬렉션 람다 반복
      if (!["c", "cpp"].includes(f.lang)) for (const l of (f.lambdas ||= [...m.slice(f.open, f.close).matchAll(/\??\.\s*(?:forEach|each|map|flatMap|ForEach)\s*[({]/g)])) {
        const at = f.open + l.index, o = at + l[0].length - 1;
        if (o >= pos) break;
        if ((p.pairs.get(o) || 0) > pos) add("loop", `${(/[\w$.()]+$/.exec(m.slice(Math.max(f.open, at - 80), at).trimEnd()) || ["목록"])[0]} 각각`, o);
      }
    }
    for (const g of guards) { g.raw = clean(g.text); g.py = f.lang === "python"; g.text = shorten(g.text, 60); }
    guards.sort((a, b) => a.at - b.at);
    const texts = k => guards.filter(g => g.kind === k).map(g => g.text);
    return { branch: texts("opt").join(" 이고 "), loop: texts("loop").join(", "), guards };
  }

  // switch/when 블록 b 안에서 pos 가 속한 갈래의 이름
  caseOf(p, f, b, pos) {
    const re = f.lang === "kotlin" ? /(?<=[\n;{])[ \t]*([^\n;{}]*?)\s*->/g : /\bcase\s+([^:;{}]*?)\s*(?::(?!:)|->|=>)|\bdefault\s*(?::|->|=>)/g;
    const inner = p.blocks.filter(x => x.parent === b);
    const hit = [...p.masked.slice(b.open, pos).matchAll(re)].filter(x => !inner.some(y => y.open < b.open + x.index && y.close > b.open + x.index)).pop();
    if (!hit) return null;
    const text = clean(p.src.slice(b.open + hit.index, b.open + hit.index + hit[0].length)).replace(/^case\s+|\s*(:|->|=>)$/g, "");
    return { text: /^(else|default)$/.test(text) ? "그 외" : text, at: b.open + 1 + hit.index };
  }

  // ── 추적 ──────────────────────────────────────────────────────────────
  trace(entry, { depth = 4, maxSteps = 60 } = {}) {
    const parts = new Map(), steps = [], methods = [], notes = new Set(), open = new Set();
    let truncated = false;
    const part = (key, name, external) => {
      if (!parts.has(key)) {
        let n = name, i = 2;
        while ([...parts.values()].some(x => x.name === n)) n = `${name} (${i++})`;
        parts.set(key, { id: `P${parts.size + 1}`, name: n, external: !!external });
      }
      return parts.get(key);
    };
    const walk = (f, self, level, parent) => {
      if (open.has(f)) return;
      open.add(f); methods.push({ fn: f, level });
      for (const c of this.callsOf(f)) {
        if (steps.length >= maxSteps) { truncated = true; break; }
        const to = part(c.key, c.part, c.external);
        const step = { id: `C${steps.length + 1}`, fn: c.fn || null, from: self.id, to: to.id, fromName: self.name, toName: to.name, method: c.name, args: c.args, branch: c.branch, loop: c.loop, guards: c.guards, doc: c.fn ? c.fn.doc : "", source: c.source, level, parent, ret: "", retSource: "" };
        if (c.fn) Object.assign(step, this.returnOf(c.fn));
        if (c.note) notes.add(c.note);
        steps.push(step);
        if (c.fn && !c.fn.decl) { if (level < depth) walk(c.fn, to, level + 1, step); else if (this.callsOf(c.fn).length) truncated = true; }
      }
      // 이미 펼친 함수는 다시 펼치지 않습니다.
    };
    const o = this.partOf(entry.fn), me = part(o.key, o.name);
    walk(entry.fn, me, 1, null);
    return { entry, participants: [...parts.values()], steps, methods, notes: [...notes], truncated, result: this.returnOf(entry.fn) };
  }

  returnOf(f) {
    const p = this.files.get(f.file);
    if (f.ret) return { ret: f.ret, retSource: `${f.file}:${f.line}` };
    if (f.decl) return { ret: "", retSource: "" };
    const body = p.masked.slice(f.open + 1, f.close);
    const res = /\b(?:res|reply|response|ctx)\s*\.\s*(?:status\s*\([^)]*\)\s*\.\s*)?(?:json|send|render|redirect|end)\s*\(/.exec(body);
    if (res && f.inline) return { ret: "응답", retSource: `${f.file}:${p.lineAt(f.open + 1 + res.index)}` };
    if (["java", "csharp", "kotlin", "c", "cpp"].includes(f.lang)) return { ret: "", retSource: "" };
    const all = [...body.matchAll(/\breturn\b[ \t]+([^\n;}]+)/g)].filter(x => !/^(None|null|undefined)\b/.test(x[1]));
    if (!all.length) return res ? { ret: "응답", retSource: `${f.file}:${p.lineAt(f.open + 1 + res.index)}` } : { ret: "", retSource: "" };
    const last = all[all.length - 1];
    return { ret: /^[\w$]+\s*$/.test(last[1]) && !/^(True|False|true|false|\d+)/.test(last[1]) ? last[1].trim() : "결과", retSource: `${f.file}:${p.lineAt(f.open + 1 + last.index)}` };
  }

  source(f) { // 줄 번호를 붙인 함수 원문
    const p = this.files.get(f.file), a = p.lineAt(f.inline ? f.start : f.at), b = p.lineAt(Math.max(f.at, f.close - (f.lang === "python" ? 1 : 0)));
    return p.src.split(/\r?\n/).slice(a - 1, b).map((l, i) => `${a + i}: ${l}`);
  }
}

const cache = new Map();
function open(dir) {
  const root = rootOf(dir), listing = listFiles(root), sig = listing.files.map(f => f.sig).join("\n"), hit = cache.get(root);
  if (hit && hit.sig === sig) return hit.project;
  const project = new Project(root, listing);
  cache.clear(); cache.set(root, { sig, project });
  return project;
}

module.exports = { open, rootOf, shorten };
