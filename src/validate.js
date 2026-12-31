"use strict";
// 다이어그램 정의가 실제 소스와 맞는지 검사합니다. 오류 문구는 AI가 읽고 고칠 수 있게 씁니다.
const fs = require("fs"), path = require("path");
const { TYPES, MSG, FRAME, MULTI, LINK, NODE, CLASS_KIND, RELATION, LIMIT, MOST } = require("./schema"), { isFullPath, HINT } = require("./paths");

const { unclear, dropped } = require("./frames");
const NAMELESS = ["start", "end", "merge", "fork", "join", "flowend"]; // 이름을 그리지 않는 노드
const isStr = v => typeof v === "string" && v.trim() !== "";
const word = w => new RegExp(`(^|[^\\p{L}\\p{N}_$])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\p{L}\\p{N}_$])`, "u");

// saved: 전에 저장한 정의를 다시 그릴 때. 뜻이 모호한 곳도 그리되 확인할 점으로 알립니다.
function check(a, { saved = false } = {}) {
  const errors = [], assumed = [], warnings = [], traced = [], cache = new Map(), done = () => ({ errors, assumed, warnings, traced }), vague = saved ? warnings : errors;
  if (!isFullPath(a.project_root) || !fs.existsSync(a.project_root)) { errors.push(`project_root 는 실제로 있는 절대경로여야 합니다. ${HINT}`); return done(); }
  const root = fs.realpathSync(a.project_root);
  if (!isStr(a.model)) errors.push("model 이름이 없습니다.");
  if (!Array.isArray(a.diagrams) || !a.diagrams.length) { errors.push("diagrams 가 비어 있습니다."); return done(); }

  function lines(rel) {
    if (cache.has(rel)) return cache.get(rel);
    let result = null;
    try {
      const real = fs.realpathSync(path.resolve(root, rel)), inside = path.relative(root, real);
      if (inside && !inside.startsWith("..") && !path.isAbsolute(inside) && fs.statSync(real).size < 5e6) result = fs.readFileSync(real, "utf8").split(/\r?\n/);
    } catch { /* 없는 파일 */ }
    cache.set(rel, result);
    return result;
  }
  // w 가 있으면 근거 줄 앞뒤 3줄 안에 그 이름이 있어야 합니다.
  function evidence(it, where, w) {
    if (it.assumed === true) { assumed.push(where); return null; }
    const m = isStr(it.source) && /^(.+):(\d+)$/.exec(it.source.trim());
    if (!m) { errors.push(`${where}: source('경로:줄번호')가 없습니다. 소스에서 찾거나 assumed:true 로 표시하세요.`); return null; }
    const L = lines(m[1]), n = Number(m[2]);
    if (!L) { errors.push(`${where}: 프로젝트 안에 파일이 없습니다: ${m[1]}`); return null; }
    if (n < 1 || n > L.length) { errors.push(`${where}: ${m[1]} 은 ${L.length}줄인데 ${n}번 줄을 가리킵니다.`); return null; }
    if (w) {
      const re = word(w);
      if (!L.slice(Math.max(0, n - 4), n + 3).some(s => re.test(s))) {
        const hit = L.findIndex(s => re.test(s));
        errors.push(`${where}: ${it.source} 근처에 '${w}' 가 없습니다.` + (hit >= 0 ? ` 같은 파일 ${hit + 1}번 줄에 있습니다.` : " 이 파일에 없는 이름입니다."));
      }
    }
    return L;
  }
  function ids(items, what, map, where) {
    if (!Array.isArray(items) || !items.length) { errors.push(`${where}: ${what} 가 비어 있습니다.`); return false; }
    const names = new Set();
    items.forEach((it, i) => {
      if (it && what === "nodes" && NAMELESS.includes(it.kind) && !isStr(it.name)) it.name = it.kind;
      if (!it || !isStr(it.id) || !isStr(it.name)) { errors.push(`${where} ${what} ${i + 1}번: id 와 name 이 필요합니다.`); return; }
      if (map.has(it.id)) errors.push(`${where}: id '${it.id}' 가 중복됩니다.`);
      if (what !== "nodes" && names.has(it.name)) errors.push(`${where}: 이름 '${it.name}' 이 중복됩니다.`);
      map.set(it.id, { what, it }); names.add(it.name);
    });
    return true;
  }
  const limit = (n, max, w, what) => { if (n > max) errors.push(`${w}: ${what} ${n}개입니다. ${max}개 이하로 나누세요.`); };
  const ends = (k, map, at) => { if (k && map.has(k.from) && map.has(k.to)) return true; errors.push(`${at}: from/to 가 정의된 id 가 아닙니다.`); return false; };

  const CHECK = {
    sequence(g, w, map) {
      ids(g.participants, "participants", map, w);
      if (!Array.isArray(g.messages) || !g.messages.length) { errors.push(`${w}: messages 가 비어 있습니다.`); return; }
      limit(map.size, MOST.participants, w, "참여자가"); limit(g.messages.length, MOST.messages, w, "메시지가");
      const before = errors.length;
      g.messages.forEach((m, i) => {
        const at = `${w} 메시지 ${i + 1}`;
        if (!ends(m, map, at)) return;
        if (m.caption !== undefined && (!isStr(m.caption) || m.caption.length > 80)) { errors.push(`${at}: caption 은 80자 이하의 글이어야 합니다.`); return; }
        if (!MSG.includes(m.type)) { errors.push(`${at}: type 은 ${MSG.join(", ")} 중 하나입니다.`); return; }
        if (isStr(m.caption) && (!isStr(m.text) || m.text.trim() === m.caption.trim())) { m.text = m.caption; evidence(m, `${at} '${m.caption}'`); return; } // 스펙에만 있는 메시지
        if (!isStr(m.text)) { errors.push(`${at}: text 가 없습니다.`); return; }
        const method = m.type === "call" || m.type === "async", name = m.text.trim().replace(/\(.*\)$/, "");
        if (method && !/^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(name)) { errors.push(`${at}: call 과 async 의 text 는 메서드명 하나여야 합니다: ${m.text}`); return; }
        if (evidence(m, at, method ? name : "") && isStr(m.caption)) traced.push(`${at} '${m.caption}' = ${m.text} | ${m.source}`);
      });
      if (g.frame !== undefined && !isStr(g.frame)) errors.push(`${w}: frame 은 이름(문자열)이어야 합니다.`);
      if (g.frames !== undefined) checkFrames(g, w, errors);
      if (errors.length > before) return;
      if (!g.frames) vague.push(...unclear(g.messages).map(t => `${w}: ${t}`));
      else for (const d of dropped(g)) vague.push(`${w} 메시지 ${d.no}: ${d.key} '${d.text}' 은 frames 에 없어 그려지지 않습니다. ${d.key} 를 지우고 frames 에 적으세요. 예: ${JSON.stringify(d.frame)}`);
    },
    usecase(g, w, map) {
      ids(g.actors, "actors", map, w);
      if (ids(g.usecases, "usecases", map, w)) { limit(g.usecases.length, LIMIT.usecases, w, "유스케이스가"); g.usecases.forEach(u => { if (u) evidence(u, `${w} 유스케이스 '${u.name}'`); }); }
      if (!Array.isArray(g.links) || !g.links.length) { errors.push(`${w}: links 가 비어 있습니다.`); return; }
      g.links.forEach((k, i) => {
        const at = `${w} 관계 ${i + 1}`;
        if (!ends(k, map, at)) return;
        const x = map.get(k.from).what, y = map.get(k.to).what, pack = [k.from, k.to].some(id => map.get(id).it.kind === "package");
        if (!LINK.includes(k.type)) errors.push(`${at}: type 은 ${LINK.join(", ")} 중 하나입니다.`);
        else if (k.from === k.to || (pack && k.type !== "dependency") || (k.type === "dependency" ? false : k.type === "association" ? x === y : k.type === "generalization" ? x !== y : x !== "usecases" || y !== "usecases")) errors.push(`${at}: ${k.type} 로 이을 수 없는 대상입니다.`);
        else evidence(k, at);
      });
      for (const [id, v] of map) if (!g.links.some(k => k && (k.from === id || k.to === id))) warnings.push(`${w}: '${v.it.name}' 에 연결된 관계가 없습니다.`);
    },
    activity(g, w, map) {
      if (!ids(g.nodes, "nodes", map, w)) return;
      limit(g.nodes.length, LIMIT.nodes, w, "노드가");
      const kinds = k => g.nodes.filter(n => n && n.kind === k);
      if (kinds("start").length !== 1) errors.push(`${w}: start 노드는 정확히 하나여야 합니다.`);
      if (!kinds("end").length) errors.push(`${w}: end 노드가 하나 이상 필요합니다.`);
      g.nodes.forEach(n => {
        if (!n) return;
        if (!NODE.includes(n.kind)) errors.push(`${w} '${n.name}': kind 는 ${NODE.join(", ")} 중 하나입니다.`);
        else if (!NAMELESS.includes(n.kind)) evidence(n, `${w} '${n.name}'`);
      });
      const lanes = new Set((Array.isArray(g.lanes) ? g.lanes : []).map(l => l && l.id));
      if (g.lanes !== undefined && (!Array.isArray(g.lanes) || g.lanes.some(l => !l || !isStr(l.id) || !isStr(l.name)) || lanes.size !== g.lanes.length)) errors.push(`${w}: lanes 에는 서로 다른 id 와 name 이 필요합니다.`);
      g.nodes.forEach(n => { if (n && n.lane !== undefined && !lanes.has(n.lane)) errors.push(`${w} '${n.name}': lane '${n.lane}' 이 lanes 에 없습니다.`); });
      if (!Array.isArray(g.flows) || !g.flows.length) { errors.push(`${w}: flows 가 비어 있습니다.`); return; }
      const good = g.flows.filter((k, i) => ends(k, map, `${w} 흐름 ${i + 1}`)), start = kinds("start")[0];
      kinds("decision").forEach(n => { const o = good.filter(k => k.from === n.id); if (o.length < 2) errors.push(`${w}: 분기 '${n.name}' 에서 나가는 흐름이 2개 이상이어야 합니다.`); else if (o.some(k => !isStr(k.guard))) errors.push(`${w}: 분기 '${n.name}' 에서 나가는 흐름마다 guard 가 필요합니다.`); });
      for (const [kind, end, what] of [["fork", "from", "나가는"], ["join", "to", "들어오는"], ["merge", "to", "들어오는"]]) kinds(kind).forEach(n => { if (good.filter(k => k[end] === n.id).length < 2) errors.push(`${w}: ${kind} '${n.id}' 은 ${what} 흐름이 2개 이상이어야 합니다.`); });
      const objects = new Set(kinds("object").map(n => n.id)); // 객체를 건네는 흐름은 갈래가 아닙니다.
      g.nodes.forEach(n => { if (n && !["decision", "fork", "object"].includes(n.kind) && good.filter(k => k.from === n.id && !objects.has(k.to)).length > 1) vague.push(`${w}: '${n.name}' 에서 나가는 흐름이 둘 이상이라 뜻이 모호합니다. 조건에 따라 하나만 가면 decision 을, 동시에 가면 fork 를 사이에 넣으세요.`); });
      if (start) {
        const seen = new Set([start.id]), todo = [start.id];
        while (todo.length) { const id = todo.pop(); for (const k of good) if (k.from === id && !seen.has(k.to)) { seen.add(k.to); todo.push(k.to); } }
        g.nodes.forEach(n => { if (n && !seen.has(n.id)) errors.push(`${w}: '${n.name}' 은 시작에서 갈 수 없는 노드입니다.`); });
      }
    },
    class(g, w, map) {
      if (g.detail !== undefined && !["overview", "full"].includes(g.detail)) errors.push(`${w}: detail 은 overview 또는 full 입니다.`);
      if (!ids(g.classes, "classes", map, w)) return;
      limit(g.classes.length, LIMIT.classes, w, "클래스가");
      const inner = new Map(), wired = new Set(), kindOf = id => map.get(id).it.kind || "class";
      g.classes.forEach(c => {
        if (!c || !isStr(c.name)) return;
        const at = `${w} 클래스 '${c.name}'`;
        if (c.kind !== undefined && !CLASS_KIND.includes(c.kind)) errors.push(`${at}: kind 는 ${CLASS_KIND.join(", ")} 중 하나입니다.`);
        for (const [list, what] of [[c.ports, "포트"], [c.parts, "구성 요소"]]) for (const p of list || []) {
          if (!p || !isStr(p.id) || !isStr(p.name)) { errors.push(`${at}: ${what}마다 id 와 name 이 필요합니다.`); continue; }
          if (map.has(p.id) || inner.has(p.id)) errors.push(`${w}: id '${p.id}' 가 중복됩니다.`);
          inner.set(p.id, { cls: c.id, port: what === "포트" });
        }
        const L = evidence(c, at, ["module", "package", "subsystem", "object"].includes(c.kind) ? "" : c.name.replace(/ \(\d+\)$/, ""));
        if (!L) return;
        for (const v of c.literals || []) if (!isStr(v) || !L.some(s => word(v).test(s))) errors.push(`${at}: 값 '${v}' 이 이 파일에 없습니다.`);
        // C++ 처럼 선언과 정의가 다른 파일이면 구성원의 file 을 봅니다.
        for (const m of [...(c.attributes || []), ...(c.operations || []), ...(c.parts || [])]) if (!m || !isStr(m.name)) errors.push(`${at}: 이름 없는 구성원이 있습니다.`); else if (![L, m.file && lines(m.file)].some(t => t && t.some(s => word(m.name).test(s)))) errors.push(`${at}: '${m.name}' 이 이 파일에 없습니다.`);
      });
      (g.relations || []).forEach((k, i) => {
        const at = `${w} 관계 ${i + 1}`;
        if (k && k.type === "connector") {
          const p = inner.get(k.from), q = inner.get(k.to);
          if (!p || !q || k.from === k.to || (p.port ? !q.port || p.cls === q.cls : q.port || p.cls !== q.cls)) { errors.push(`${at}: connector 는 서로 다른 클래스의 포트끼리, 또는 한 클래스의 parts 끼리 잇습니다.`); return; }
          for (const id of [k.from, k.to]) if (inner.get(id).port) { if (wired.has(id)) errors.push(`${at}: 포트 '${id}' 에는 connector 를 하나만 이을 수 있습니다. 포트를 나누세요.`); wired.add(id); }
          evidence(k, at); return;
        }
        if (!ends(k, map, at)) return;
        const kinds = [kindOf(k.from), kindOf(k.to)], solid = ["association", "aggregation", "composition"].includes(k.type);
        if (k.via !== undefined && (!solid || !map.has(k.via) || kindOf(k.via) !== "class" || k.via === k.from || k.via === k.to)) { errors.push(`${at}: via 에는 연관 계열의 관계에서 두 끝이 아닌 다른 class 의 id 를 넣습니다.`); return; }
        if (!RELATION.includes(k.type)) errors.push(`${at}: type 은 ${RELATION.join(", ")} 중 하나입니다.`);
        else if (k.type === "link" ? kinds.some(x => x !== "object") : k.type !== "dependency" && kinds.some(x => x === "object" || x === "package")) errors.push(`${at}: ${k.type} 로 이을 수 없는 대상입니다. link 는 object 끼리만, package 와 object 는 dependency 로 잇습니다.`);
        else evidence(k, at, k.type === "generalization" || k.type === "realization" ? map.get(k.to).it.name.replace(/ \(\d+\)$/, "") : "");
      });
    }
  };
  a.diagrams.forEach((g, d) => {
    if (!g || !isStr(g.name)) { errors.push(`다이어그램 ${d + 1}번: name 이 없습니다.`); return; }
    if (!TYPES.includes(g.type)) { errors.push(`${g.name}: type 은 ${TYPES.join(", ")} 중 하나입니다.`); return; }
    const map = new Map(); CHECK[g.type](g, g.name, map);
    if (g.notes !== undefined) checkNotes(g, g.name, map, errors);
  });
  outputs(a, errors);
  return done();
}

function checkNotes(g, w, map, errors) {
  if (!Array.isArray(g.notes) || g.notes.length > 10) { errors.push(`${w}: notes 는 10개 이하의 배열이어야 합니다.`); return; }
  g.notes.forEach((n, i) => {
    if (!n || !isStr(n.text) || n.text.length > 300) errors.push(`${w} 메모 ${i + 1}: 300자 이하의 text 가 필요합니다.`);
    else if (n.target !== undefined && !map.has(n.target) && !(g.type === "sequence" && /^m\d+$/.test(n.target) && g.messages && g.messages[n.target.slice(1) - 1])) errors.push(`${w} 메모 ${i + 1}: target '${n.target}' 이 없습니다.`);
  });
}
// 상자끼리 어긋나게 겹치면 그릴 수 없습니다.
function checkFrames(g, w, errors) {
  if (!Array.isArray(g.frames)) { errors.push(`${w}: frames 는 배열이어야 합니다.`); return; }
  const ok = [], n = g.messages.length;
  g.frames.forEach((f, i) => {
    const at = `${w} 상자 ${i + 1}`, ops = f && f.operands;
    if (!f || !FRAME.includes(f.type)) { errors.push(`${at}: type 은 ${FRAME.join(", ")} 중 하나입니다.`); return; }
    if (!Array.isArray(ops) || (MULTI.includes(f.type) ? ops.length < 2 : ops.length !== 1)) { errors.push(`${at}: operands 는 ${MULTI.includes(f.type) ? "둘 이상이어야" : "하나여야"} 합니다.`); return; }
    if (ops.some(o => !o || !isStr(o.guard) || !Number.isInteger(o.first) || !Number.isInteger(o.last) || o.first < 1 || o.last > n || o.first > o.last)) { errors.push(`${at}: operands 마다 guard 와 1~${n} 사이의 first, last 가 있어야 합니다.`); return; }
    if (ops.some((o, k) => k && o.first !== ops[k - 1].last + 1)) { errors.push(`${at}: 갈래의 메시지 번호가 이어져야 합니다.`); return; }
    ok.push({ at, ops, a: ops[0].first, b: ops[ops.length - 1].last });
  });
  ok.forEach((x, i) => ok.slice(i + 1).forEach(y => {
    const inside = (p, q) => q.ops.some(o => o.first <= p.a && p.b <= o.last);
    if (!(x.b < y.a || y.b < x.a || inside(x, y) || inside(y, x))) errors.push(`${x.at} 와 ${y.at}: 범위가 어긋나게 겹칩니다. 하나가 다른 하나의 한 갈래 안에 들어가야 합니다.`);
  }));
}

function outputs(a, errors) {
  if (a.save_as !== undefined) {
    if (!isFullPath(a.save_as) || !/\.uml$/i.test(a.save_as)) errors.push(`save_as 는 .uml 로 끝나는 절대경로여야 합니다. ${HINT}`);
    else if (fs.existsSync(a.save_as)) errors.push("save_as 파일이 이미 있습니다. 다른 이름을 쓰세요.");
    else if (!fs.existsSync(path.dirname(a.save_as))) errors.push("save_as 폴더가 없습니다.");
  }
  if (a.output_dir !== undefined && !isFullPath(a.output_dir)) errors.push(`output_dir 는 절대경로여야 합니다. ${HINT}`);
}

module.exports = { check, outputs };
