"use strict";
// 함수 본문을 활동 다이어그램용 흐름(작업, 분기, 반복, 종료)으로 바꿉니다. 구조는 모두 소스에서 나옵니다.
const { clean } = require("./parse");
const { shorten } = require("./project");

function flowOf(project, f) {
  const p = project.files.get(f.file), m = p.masked, src = p.src, calls = project.callsOf(f);
  const at = pos => `${f.file}:${p.lineAt(pos)}`;
  const acts = (a, b) => calls.filter(c => c.pos >= a && c.pos < b).map(c => ({ t: "act", call: c, name: `${c.part}.${c.name}`, source: c.source }));
  // 조건식 안의 판별 함수(isPaid, exists 등)는 분기 자체와 뜻이 같으므로 작업으로 따로 그리지 않습니다.
  const tested = (a, b) => acts(a, b).filter(n => !/(^|_)(is|has|can|should|exists?|contains|empty|ready|valid)(_|[A-Z]|$)/.test(n.call.name.replace(/^[A-Z]/, c => c.toLowerCase())));
  const cond = s => shorten(s, 60);
  const finish = (kind, a, b) => [...acts(a, b), { t: "end", kind, text: shorten(src.slice(a, b).replace(/^\s*(return|throw|raise)\b\s*(new\s+)?/, ""), 40), source: at(a) }];

  if (f.lang === "python") {
    const lines = m.split("\n"), starts = []; let pos = 0;
    for (const l of lines) { starts.push(pos); pos += l.length + 1; }
    const ind = i => /^[ \t]*/.exec(lines[i])[0].replace(/\t/g, "    ").length;
    const first = p.lineAt(f.open), last = p.lineAt(f.close - 1) - 1; // first: 본문 첫 줄(0부터)
    const end = i => starts[i] + lines[i].length;
    function range(a, b) { // a..b 줄의 문장들
      const out = [];
      let i = a, base = -1;
      while (i <= b) {
        if (!lines[i].trim()) { i++; continue; }
        if (base < 0) base = ind(i);
        let head = i, d = 0; // 여러 줄에 걸친 문장의 끝
        for (;; head++) { for (const c of lines[head]) { if ("([{".includes(c)) d++; else if (")]}".includes(c)) d--; } if (d <= 0 || head >= b) break; }
        let stop = head + 1;
        while (stop <= b && (!lines[stop].trim() || ind(stop) > base)) stop++;
        const text = lines[i].trim(), raw = src.slice(starts[i], end(head)).trim().replace(/:\s*(#.*)?$/, ""), a0 = starts[i], h1 = end(head) + 1;
        const body = () => (stop > head + 1 ? range(head + 1, stop - 1) : []);
        let k;
        if (/^(async\s+)?def\b|^class\b|^@/.test(text)) { i = stop; continue; }
        if ((k = /^(if|elif)\s+([^]+)/.exec(raw))) {
          const node = { t: "if", cond: cond(k[2]), source: at(a0), yes: body(), no: [] };
          if (k[1] === "elif" && out.tail) out.tail.no = [...tested(a0, h1), node]; else out.push(...tested(a0, h1), node);
          out.tail = node;
        } else if (/^else\b/.test(text)) { if (out.tail) out.tail.no = body(); out.tail = null; }
        else if ((k = /^(?:async\s+)?(for|while)\s+([^]+)/.exec(raw))) { out.push({ t: "loop", cond: cond(k[2]), source: at(a0), pre: tested(a0, h1), body: body() }); out.tail = null; }
        else if ((k = /^except\b\s*([^]*)/.exec(raw))) { out.push({ t: "if", cond: cond(`예외 ${k[1].split(/\s+as\s+/)[0]}`), source: at(a0), yes: body(), no: [] }); out.tail = null; }
        else if (/^(try|finally|with|async\s+with)\b/.test(text)) { out.push(...acts(a0, h1), ...body()); out.tail = null; }
        else if ((k = /^(break|continue)\b/.exec(text))) { out.push({ t: "end", kind: k[1], text: "", source: at(a0) }); out.tail = null; }
        else { out.push(...(/^(return|raise)\b/.test(text) ? finish(text.startsWith("return") ? "return" : "throw", a0, h1) : acts(a0, h1))); out.tail = null; }
        i = stop;
      }
      return out;
    }
    return first <= last ? range(first, last) : [];
  }

  const skip = (i, to) => { while (i < to && /[\s;,]/.test(m[i])) i++; return i; };
  const pair = i => p.pairs.get(i);
  const loose = ["js", "ts", "kotlin"].includes(f.lang);
  function stmtEnd(i, to) {
    while (i < to) {
      const c = m[i];
      if (c === ";") return i;
      if ("([{".includes(c) && pair(i)) { i = pair(i) + 1; continue; }
      if (loose && c === "\n" && !/^\s*[.?:+\-*/&|=,)\]}<>]/.test(m.slice(i, i + 80)) && !/[=+\-*/&|,(?:<>.]\s*$/.test(m.slice(Math.max(0, i - 40), i))) return i;
      i++;
    }
    return to;
  }
  function one(i, to) { // 문장 하나 또는 블록 하나
    i = skip(i, to);
    if (m[i] === "{" && pair(i)) return { nodes: block(i + 1, pair(i)), next: pair(i) + 1 };
    return stmt(i, to);
  }
  function switchBody(a, b, name) {
    const marks = [];
    for (let i = a; i < b; i++) {
      if ("([{".includes(m[i]) && pair(i)) { i = pair(i); continue; }
      const k = /^(?:case\s+([^:]*?)|default|else)\s*(:(?!:)|->|=>)/.exec(m.slice(i, i + 200)) || (f.lang === "kotlin" && /^([^\s;{}][^;{}\n]*?)\s*(->)/.exec(m.slice(i, i + 200)));
      if (k && !/\w/.test(m[i - 1] || "")) { marks.push({ at: i, body: i + k[0].length, label: k[1] ? clean(src.slice(i, i + k[0].length)).replace(/^case\s+|\s*(:|->|=>)$/g, "") : "그 외" }); i += k[0].length - 1; }
    }
    const cases = []; let labels = [];
    marks.forEach((k, n) => {
      labels.push(k.label);
      const to = n + 1 < marks.length ? marks[n + 1].at : b;
      if (!m.slice(k.body, to).trim() && n + 1 < marks.length) return; // 아래 case 와 본문 공유
      const body = block(k.body, to), tail = body[body.length - 1];
      if (tail && tail.kind === "break" && f.lang !== "kotlin") body.pop(); // 갈래 끝의 break 는 흐름에 뜻이 없음
      cases.push({ guard: shorten(labels.join(", "), 30), body }); labels = [];
    });
    return { t: "switch", cond: cond(name), cases, passBreak: f.lang === "kotlin", hasDefault: marks.some(k => k.label === "그 외") };
  }
  function stmt(i, to) {
    const k = /^(if|for|foreach|while|switch|when|try|do|return|throw|break|continue|using|lock|synchronized|else)\b/.exec(m.slice(i, i + 16)), word = k && k[1];
    const po = word ? m.indexOf("(", i) : -1, headed = po >= 0 && !/[^\s\w]/.test(m.slice(i + word.length, po)) && pair(po);
    if (word === "if" && headed) {
      const nodes = tested(po, headed), node = { t: "if", cond: cond(src.slice(po + 1, headed)), source: at(i), yes: [], no: [] };
      const y = one(headed + 1, to); node.yes = y.nodes; nodes.push(node);
      let next = y.next; const e = skip(next, to);
      if (/^else\b/.test(m.slice(e, e + 5))) { const n = one(e + 4, to); node.no = n.nodes; next = n.next; }
      return { nodes, next };
    }
    if ((word === "for" || word === "foreach" || word === "while") && headed) {
      const b = one(headed + 1, to);
      return { nodes: [{ t: "loop", cond: cond(src.slice(po + 1, headed)), source: at(i), pre: word === "while" ? tested(po, headed) : [], body: b.nodes }], next: b.next };
    }
    if ((word === "switch" || word === "when") && headed) {
      const o = skip(headed + 1, to);
      if (m[o] === "{" && pair(o)) return { nodes: [...acts(po, headed), { ...switchBody(o + 1, pair(o), src.slice(po + 1, headed)), source: at(i) }], next: pair(o) + 1 };
    }
    if (word === "when" && m[skip(i + 4, to)] === "{") {
      const o = skip(i + 4, to);
      if (pair(o)) return { nodes: [{ ...switchBody(o + 1, pair(o), "조건"), source: at(i) }], next: pair(o) + 1 };
    }
    if (word === "do") {
      const b = one(i + 2, to), w = m.indexOf("(", b.next), e = w >= 0 && pair(w) ? pair(w) : b.next, text = clean(src.slice(w + 1, e)), next = stmtEnd(e, to) + 1;
      if (e === b.next || /^(0|false)$/.test(text)) return { nodes: b.nodes, next }; // do { } while (0) 은 반복이 아님
      return { nodes: [{ t: "loop", post: true, cond: cond(text), source: at(w), pre: [], body: [...b.nodes, ...tested(w, e)] }], next };
    }
    if (word === "break" || word === "continue") { const e = stmtEnd(i, to); return { nodes: [{ t: "end", kind: word, text: "", source: at(i) }], next: e + 1 }; }
    if (word === "try") {
      let o = i + 3; const nodes = [];
      const q = skip(o, to); if (m[q] === "(" && pair(q)) { nodes.push(...acts(q, pair(q))); o = pair(q) + 1; }
      const b = one(o, to); nodes.push(...b.nodes);
      let next = b.next;
      for (;;) {
        const e = skip(next, to), c = /^(catch|finally)\b\s*(\()?/.exec(m.slice(e, e + 40));
        if (!c) break;
        let from = e + c[1].length, name = "";
        if (c[2]) { const q2 = m.indexOf("(", e); name = src.slice(q2 + 1, pair(q2)); from = pair(q2) + 1; }
        const h = one(from, to); next = h.next;
        if (c[1] === "catch") nodes.push({ t: "if", cond: cond(`예외 ${clean(name).split(/[\s:]+/).filter(x => x !== "final")[0] || ""}`.trim()), source: at(e), yes: h.nodes, no: [] });
        else nodes.push(...h.nodes);
      }
      return { nodes, next };
    }
    if ((word === "using" || word === "lock" || word === "synchronized") && headed) { const b = one(headed + 1, to); return { nodes: [...acts(po, headed), ...b.nodes], next: b.next }; }
    const e = stmtEnd(i, to);
    const each = !word && /^([\w$.()]+?)\s*\??\.\s*(?:forEach|each|ForEach)\s*([({])/.exec(m.slice(i, e)); // 컬렉션 람다 반복
    if (each) {
      const o = i + each[0].length - 1, c = pair(o) || e, k = m.slice(o + 1, c).search(/->|=>/), b = k >= 0 && !/[;{]/.test(m.slice(o + 1, o + 1 + k)) ? o + 3 + k : o + 1;
      return { nodes: [{ t: "loop", cond: cond(`${src.slice(i, i + each[1].length)} 각각`), source: at(i), pre: [], body: block(b, c) }], next: Math.max(e + 1, i + 1) };
    }
    if (word === "return" || word === "throw") return { nodes: finish(word, i, e), next: e + 1 };
    return { nodes: acts(i, e), next: Math.max(e + 1, i + 1) };
  }
  function block(a, b) {
    const out = [];
    for (let i = skip(a, b); i < b; i = skip(i, b)) { const r = m[i] === "{" && pair(i) ? { nodes: block(i + 1, pair(i)), next: pair(i) + 1 } : stmt(i, b); out.push(...r.nodes); i = Math.max(r.next, i + 1); }
    return out;
  }
  let a = f.open + 1;
  if (f.inline) { const o = m.slice(f.open, f.close).search(/(=>|\))\s*\{/); if (o >= 0) a = m.indexOf("{", f.open + o) + 1; }
  return block(a, f.inline && pair(a - 1) ? pair(a - 1) : f.close);
}

const kids = n => (n.t === "if" ? [n.yes, n.no] : n.t === "loop" ? [n.pre, n.body] : n.t === "switch" ? n.cases.map(c => c.body) : n.t === "group" ? [n.body] : []);
const jump = n => n.t === "end" && /^(break|continue)$/.test(n.kind);
const real = list => list.some(n => (n.t === "act" || n.t === "end" ? !jump(n) : kids(n).some(real)));
const count = list => list.reduce((s, n) => s + (n.t === "group" || jump(n) ? 0 : 1) + kids(n).reduce((x, k) => x + count(k), 0), 0);

// 보여 줄 작업이 하나도 없는 분기와 반복은 지웁니다.
function prune(list) {
  return list.map(n => {
    if (n.t === "if") return { ...n, yes: prune(n.yes), no: prune(n.no) };
    if (n.t === "loop") return { ...n, body: prune(n.body) };
    if (n.t === "switch") return { ...n, cases: n.cases.map(c => ({ ...c, body: prune(c.body) })) };
    return n.t === "group" ? { ...n, body: prune(n.body) } : n;
  }).filter(n => !["if", "loop", "switch", "group"].includes(n.t) || kids(n).some(n.t === "if" ? k => k.length : real));
}

// 얇은 함수(컨트롤러 등)는 안쪽 함수의 흐름으로 펼칩니다.
function outline(project, f, max = 22) {
  let tree = prune(flowOf(project, f)), total = count(tree);
  const used = new Set([f]), methods = [f];
  for (let level = 0; level < 3; level++) {
    let changed = false;
    const visit = list => list.map(n => {
      if (n.t === "act" && n.call.fn && !n.call.fn.decl && !used.has(n.call.fn)) {
        const body = prune(flowOf(project, n.call.fn)), size = count(body);
        const rich = body.filter(x => x.t !== "end").length >= 2 || body.some(x => ["if", "loop", "switch"].includes(x.t));
        if (rich && total + size - 1 <= max) { used.add(n.call.fn); methods.push(n.call.fn); total += size - 1; changed = true; return { t: "group", name: n.name, body }; }
      }
      if (n.t === "if") return { ...n, yes: visit(n.yes), no: visit(n.no) };
      if (n.t === "loop") return { ...n, body: visit(n.body) };
      if (n.t === "switch") return { ...n, cases: n.cases.map(c => ({ ...c, body: visit(c.body) })) };
      return n.t === "group" ? { ...n, body: visit(n.body) } : n;
    });
    tree = visit(tree);
    if (!changed) break;
  }
  let a = 0, d = 0;
  const number = list => list.forEach(n => { if (n.t === "act") n.id = `A${++a}`; else if (n.t === "end" && n.kind === "throw") n.id = `A${++a}`; else if (["if", "loop", "switch"].includes(n.t)) n.id = `D${++d}`; if (n.t === "loop") { number(n.pre); number(n.body); } else kids(n).forEach(number); });
  number(tree);
  return { tree, methods, total };
}

// 트리를 다이어그램의 nodes/flows 로 바꿉니다.
function toGraph(tree) {
  const nodes = [{ id: "start", kind: "start", name: "시작" }], flows = [];
  tree = prune(tree);
  const link = (ins, to) => ins.forEach(e => {
    const same = flows.find(x => x.from === e.from && x.to === to);
    if (same) { if (e.guard && same.guard !== e.guard) same.guard = same.guard ? `${same.guard} / ${e.guard}` : e.guard; } else flows.push({ from: e.from, to, ...(e.guard ? { guard: e.guard } : {}) });
  });
  const node = (kind, n, name) => { nodes.push({ id: n.id, kind, name, source: n.source }); return n.id; };
  function build(list, ins, ctx) {
    for (const n of list) {
      if (!ins.length) break; // 앞에서 이미 끝남
      if (n.t === "act") { const id = node("action", n, n.name); link(ins, id); ins = [{ from: id }]; }
      else if (n.t === "end") {
        if (n.kind === "throw") { const id = node("action", n, `예외 발생: ${n.text.replace(/\(.*$/, "")}`); link(ins, id); ctx.ends.push({ from: id }); } else (jump(n) && ctx[n.kind] || ctx.returns).push(...ins);
        ins = [];
      } else if (n.t === "if") {
        const id = node("decision", n, n.cond); link(ins, id);
        const yes = build(n.yes, [{ from: id, guard: "예" }], ctx), no = build(n.no, [{ from: id, guard: "아니오" }], ctx);
        ins = [...yes, ...no];
      } else if (n.t === "switch") {
        const id = node("decision", n, n.cond); link(ins, id); ins = [];
        const inner = n.passBreak ? ctx : { ...ctx, break: [] };
        for (const c of n.cases) ins.push(...build(c.body, [{ from: id, guard: c.guard }], inner));
        if (!n.passBreak) ins.push(...inner.break);
        if (!n.hasDefault) ins.push({ from: id, guard: "그 외" });
      } else if (n.t === "loop" && n.post) { // do-while: 본문을 먼저 하고 조건을 봄
        const inner = { ...ctx, break: [], continue: [] }, k = nodes.length, outs = build(n.body, ins, inner), head = nodes[k];
        const id = node("decision", n, `반복: ${n.cond}`); link([...outs, ...inner.continue], id);
        if (head) link([{ from: id, guard: "반복" }], head.id);
        ins = [{ from: id, guard: "완료" }, ...inner.break];
      } else if (n.t === "loop") {
        const inner = { ...ctx, break: [], continue: [] };
        const pre = build(n.pre, ins, ctx), id = node("decision", n, `반복: ${n.cond}`), head = n.pre.length ? n.pre[0].id : id; link(pre, id);
        link([...build(n.body, [{ from: id, guard: "반복" }], inner), ...inner.continue], head);
        ins = [{ from: id, guard: "완료" }, ...inner.break];
      } else if (n.t === "group") { const inner = { returns: [], ends: ctx.ends }; ins = [...build(n.body, ins, inner), ...inner.returns]; }
    }
    return ins;
  }
  const ctx = { returns: [], ends: [] }, outs = build(tree, [{ from: "start" }], ctx);
  nodes.push({ id: "end", kind: "end", name: "종료" });
  link([...outs, ...ctx.returns, ...ctx.ends], "end");
  // 어느 쪽으로 가도 다음이 같은 분기는 그림에서 뜻이 없으므로 없애고 앞뒤를 바로 잇습니다.
  for (;;) {
    const d = nodes.find(n => n.kind === "decision" && flows.filter(f => f.from === n.id && f.to !== n.id).length < 2);
    if (!d) break;
    const out = flows.find(f => f.from === d.id && f.to !== d.id), ins = flows.filter(f => f.to === d.id && f.from !== d.id);
    for (let i = flows.length - 1; i >= 0; i--) if (flows[i].from === d.id || flows[i].to === d.id) flows.splice(i, 1);
    nodes.splice(nodes.indexOf(d), 1);
    if (out) link(ins.filter(f => f.from !== out.to), out.to);
  }
  return { nodes, flows };
}

function print(tree, level = 0) { // 사람과 AI 가 읽는 개요
  const pad = "  ".repeat(level), out = [];
  for (const n of tree) {
    if (n.t === "act") out.push(`${pad}${n.id} 작업 ${n.name}(${n.call.args}) | ${n.source}`);
    else if (jump(n)) out.push(`${pad}${n.kind === "break" ? "반복/갈래 빠져나감" : "다음 반복으로"} | ${n.source}`);
    else if (n.t === "end") out.push(`${pad}${n.id ? n.id + " 예외 " : "종료 "}${n.text} | ${n.source}`);
    else if (n.t === "if") { out.push(`${pad}${n.id} 분기 (${n.cond}) | ${n.source}`, ...print(n.yes, level + 1)); if (n.no.length) out.push(`${pad}아니면`, ...print(n.no, level + 1)); }
    else if (n.t === "loop") out.push(...print(n.pre, level), `${pad}${n.id} 반복 (${n.cond}) | ${n.source}`, ...print(n.body, level + 1));
    else if (n.t === "switch") { out.push(`${pad}${n.id} 분기 (${n.cond}) | ${n.source}`); n.cases.forEach(c => out.push(`${pad}- ${c.guard}:`, ...print(c.body, level + 1))); }
    else out.push(`${pad}(${n.name} 안)`, ...print(n.body, level + 1));
  }
  return out;
}

module.exports = { outline, toGraph, print };
