"use strict";
// 다이어그램 정의가 실제 소스와 맞는지 검사합니다. 오류 문구는 AI가 읽고 고칠 수 있게 씁니다.
const fs = require("fs"), path = require("path");
const { TYPES, ELEMENT, HOLDER, WIRING, STATE, MSG, FRAME, MULTI, LINK, NODE, CLASS_KIND, RELATION, LIMIT, MOST } = require("./schema"), { isFullPath, HINT } = require("./paths");

const { unclear, dropped } = require("./frames");
const NAMELESS = ["start", "end", "merge", "fork", "join", "flowend", "choice", "junction", "history", "deep_history"]; // 이름을 그리지 않는 노드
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
      const point = it && ["nodes", "states"].includes(what) && NAMELESS.includes(it.kind);
      if (point && !isStr(it.name)) it.name = it.kind;
      if (!it || !isStr(it.id) || !isStr(it.name)) { errors.push(`${where} ${what} ${i + 1}번: id 와 name 이 필요합니다.`); return; }
      if (map.has(it.id)) errors.push(`${where}: id '${it.id}' 가 중복됩니다.`);
      if (what !== "nodes" && !point && names.has(it.name)) errors.push(`${where}: 이름 '${it.name}' 이 중복됩니다.`);
      map.set(it.id, { what, it }); names.add(it.name);
    });
    return true;
  }
  const limit = (n, max, w, what) => { if (n > max) errors.push(`${w}: ${what} ${n}개입니다. ${max}개 이하로 나누세요.`); };
  const ends = (k, map, at) => { if (k && map.has(k.from) && map.has(k.to)) return true; errors.push(`${at}: from/to 가 정의된 id 가 아닙니다.`); return false; };

  // 시퀀스와 협력은 같은 참여자와 메시지를 다르게 그린 것입니다.
  function talk(g, w, map, most = LIMIT) {
    if (!Array.isArray(g.messages) || !g.messages.length) { errors.push(`${w}: messages 가 비어 있습니다.`); return false; }
    limit(map.size, most.participants, w, "참여자가"); limit(g.messages.length, most.messages, w, "메시지가");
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
    return true;
  }
  // 포트와 내부 구성 요소의 id 를 모으고, 그것을 잇는 connector 를 검사합니다.
  function innards(w, map) {
    const inner = new Map(), wired = new Set();
    return {
      add(c, at) {
        for (const [list, what] of [[c.ports, "포트"], [c.parts, "구성 요소"]]) for (const p of list || []) {
          if (!p || !isStr(p.id) || !isStr(p.name)) { errors.push(`${at}: ${what}마다 id 와 name 이 필요합니다.`); continue; }
          if (map.has(p.id) || inner.has(p.id)) errors.push(`${w}: id '${p.id}' 가 중복됩니다.`);
          inner.set(p.id, { cls: c.id, port: what === "포트" });
        }
      },
      connect(k, at) {
        const p = inner.get(k.from), q = inner.get(k.to);
        if (!p || !q || k.from === k.to || (p.port ? !q.port || p.cls === q.cls : q.port || p.cls !== q.cls)) { errors.push(`${at}: connector 는 서로 다른 항목의 포트끼리, 또는 한 항목의 parts 끼리 잇습니다.`); return null; }
        for (const id of [k.from, k.to]) if (inner.get(id).port) { if (wired.has(id)) errors.push(`${at}: 포트 '${id}' 에는 connector 를 하나만 이을 수 있습니다. 포트를 나누세요.`); wired.add(id); }
        evidence(k, at); return [p.cls, q.cls];
      }
    };
  }
  // in 으로 담긴 관계. 바깥으로 따라가며 확인합니다.
  function nest(items, map, w, holds, who) {
    const outer = id => { const seen = []; for (let k = id; k !== undefined && map.has(k) && !seen.includes(k); k = map.get(k).it.in) seen.push(k); return seen; };
    items.forEach(n => {
      if (!n || n.in === undefined) return;
      if (!map.has(n.in) || n.in === n.id || !holds(map.get(n.in).it)) errors.push(`${w} '${n.name}': in 에는 ${who}의 id 를 넣습니다: ${n.in}`);
      else if (outer(n.in).includes(n.id)) errors.push(`${w} '${n.name}': in 이 서로를 가리킵니다.`);
    });
    return (a, b) => a !== b && (outer(a).includes(b) || outer(b).includes(a)); // 한쪽이 다른 쪽 안에 있는지
  }

  const CHECK = {
    sequence(g, w, map) {
      ids(g.participants, "participants", map, w); const before = errors.length;
      if (!talk(g, w, map, MOST)) return;
      if (g.frames !== undefined) checkFrames(g, w, errors);
      if (errors.length > before) return;
      if (!g.frames) vague.push(...unclear(g.messages).map(t => `${w}: ${t}`));
      else for (const d of dropped(g)) vague.push(`${w} 메시지 ${d.no}: ${d.key} '${d.text}' 은 frames 에 없어 그려지지 않습니다. ${d.key} 를 지우고 frames 에 적으세요. 예: ${JSON.stringify(d.frame)}`);
    },
    collaboration(g, w, map) {
      ids(g.participants, "participants", map, w); if (!talk(g, w, map)) return;
      if (g.frames !== undefined) errors.push(`${w}: collaboration 에는 조건·반복 상자(frames)가 없습니다. 메시지의 branch, loop 로 적거나 sequence 로 그리세요.`);
      for (const [id, v] of map) if (!g.messages.some(m => m && (m.from === id || m.to === id))) warnings.push(`${w}: '${v.it.name}' 에 연결된 메시지가 없습니다.`);
    },
    state(g, w, map) {
      if (!ids(g.states, "states", map, w)) return;
      limit(g.states.length, LIMIT.states, w, "상태가");
      const kindOf = id => map.get(id).it.kind || "state", within = nest(g.states, map, w, s => (s.kind || "state") === "state", "바깥 state");
      const of = k => g.states.filter(s => s && s.kind === k), rooms = new Set();
      g.states.forEach(s => {
        if (!s || !isStr(s.id)) return;
        if (s.kind !== undefined && !STATE.includes(s.kind)) { errors.push(`${w} '${s.name}': kind 는 ${STATE.join(", ")} 중 하나입니다.`); return; }
        if (s.kind === "start") { if (rooms.has(s.in)) errors.push(`${w}: 같은 자리에 start 가 둘 이상 있습니다.`); rooms.add(s.in); }
        if (["history", "deep_history"].includes(s.kind) && s.in === undefined) errors.push(`${w} '${s.id}': ${s.kind} 는 다른 상태 안에만 둡니다. in 에 바깥 state 의 id 를 넣으세요.`);
        if (!NAMELESS.includes(s.kind)) evidence(s, `${w} 상태 '${s.name}'`);
        else if (s.entry || s.do || s.exit) errors.push(`${w} '${s.id}': entry, do, exit 는 state 에만 적습니다.`);
      });
      if (!rooms.has(undefined)) errors.push(`${w}: 시작 위치(kind 가 start 인 항목)가 필요합니다.`);
      if (!Array.isArray(g.transitions) || !g.transitions.length) { errors.push(`${w}: transitions 가 비어 있습니다.`); return; }
      const good = g.transitions.filter((t, i) => {
        const at = `${w} 전이 ${i + 1}`; if (!ends(t, map, at)) return false;
        const a = kindOf(t.from), b = kindOf(t.to);
        if (within(t.from, t.to)) { errors.push(`${at}: 바깥 상태와 그 안의 상태는 이을 수 없습니다.`); return false; }
        if (b === "start" || a === "end" || a === "flowend" || (t.from === t.to && !["state", "submachine"].includes(a))) { errors.push(`${at}: ${a} 에서 ${b} 로는 이을 수 없습니다.`); return false; }
        for (const k of ["event", "guard", "effect"]) if (t[k] !== undefined && !isStr(t[k])) errors.push(`${at}: ${k} 는 문자열이어야 합니다.`);
        // 상태끼리의 전이는 근거가 있어야 합니다. 시작, 끝, 갈림점은 그림을 잇는 점이라 적지 않아도 됩니다.
        if (t.source !== undefined || t.assumed || (!NAMELESS.includes(a) && !NAMELESS.includes(b))) evidence(t, at);
        return true;
      });
      const count = (id, end) => good.filter(t => t[end] === id).length;
      of("choice").forEach(s => { const o = good.filter(t => t.from === s.id); if (o.length < 2 || o.some(t => !isStr(t.guard))) errors.push(`${w}: choice '${s.id}' 에서 나가는 전이가 2개 이상이고 저마다 guard 가 있어야 합니다.`); });
      for (const [kind, end, what] of [["fork", "from", "나가는"], ["join", "to", "들어오는"]]) of(kind).forEach(s => { if (count(s.id, end) < 2) errors.push(`${w}: ${kind} '${s.id}' 은 ${what} 전이가 2개 이상이어야 합니다.`); });
      of("start").forEach(s => { if (count(s.id, "from") !== 1) errors.push(`${w}: start '${s.id}' 에서 나가는 전이는 하나여야 합니다.`); });
      for (const [id, v] of map) if (!g.states.some(s => s && s.in === id) && !count(id, "from") && !count(id, "to")) warnings.push(`${w}: '${v.it.name}' 에 이어진 전이가 없습니다.`);
    },
    component(g, w, map) { structure(g, w, map); },
    deployment(g, w, map) { structure(g, w, map); },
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
      const inner = innards(w, map), kindOf = id => map.get(id).it.kind || "class";
      g.classes.forEach(c => {
        if (!c || !isStr(c.name)) return;
        const at = `${w} 클래스 '${c.name}'`;
        if (c.kind !== undefined && !CLASS_KIND.includes(c.kind)) errors.push(`${at}: kind 는 ${CLASS_KIND.join(", ")} 중 하나입니다.`);
        inner.add(c, at);
        const L = evidence(c, at, ["module", "package", "subsystem", "object"].includes(c.kind) ? "" : c.name.replace(/ \(\d+\)$/, ""));
        if (!L) return;
        for (const v of c.literals || []) if (!isStr(v) || !L.some(s => word(v).test(s))) errors.push(`${at}: 값 '${v}' 이 이 파일에 없습니다.`);
        // C++ 처럼 선언과 정의가 다른 파일이면 구성원의 file 을 봅니다.
        for (const m of [...(c.attributes || []), ...(c.operations || []), ...(c.parts || [])]) if (!m || !isStr(m.name)) errors.push(`${at}: 이름 없는 구성원이 있습니다.`); else if (![L, m.file && lines(m.file)].some(t => t && t.some(s => word(m.name).test(s)))) errors.push(`${at}: '${m.name}' 이 이 파일에 없습니다.`);
      });
      (g.relations || []).forEach((k, i) => {
        const at = `${w} 관계 ${i + 1}`;
        if (k && k.type === "connector") { inner.connect(k, at); return; }
        if (!ends(k, map, at)) return;
        const kinds = [kindOf(k.from), kindOf(k.to)], solid = ["association", "aggregation", "composition"].includes(k.type);
        if (k.via !== undefined && (!solid || !map.has(k.via) || kindOf(k.via) !== "class" || k.via === k.from || k.via === k.to)) { errors.push(`${at}: via 에는 연관 계열의 관계에서 두 끝이 아닌 다른 class 의 id 를 넣습니다.`); return; }
        if (!RELATION.includes(k.type)) errors.push(`${at}: type 은 ${RELATION.join(", ")} 중 하나입니다.`);
        else if (k.type === "link" ? kinds.some(x => x !== "object") : k.type !== "dependency" && kinds.some(x => x === "object" || x === "package")) errors.push(`${at}: ${k.type} 로 이을 수 없는 대상입니다. link 는 object 끼리만, package 와 object 는 dependency 로 잇습니다.`);
        else evidence(k, at, k.type === "generalization" || k.type === "realization" ? map.get(k.to).it.name.replace(/ \(\d+\)$/, "") : "");
      });
    }
  };
  // 컴포넌트와 배치
  function structure(g, w, map) {
    if (!ids(g.elements, "elements", map, w)) return;
    limit(g.elements.length, LIMIT.elements, w, "항목이");
    const before = errors.length, inner = innards(w, map), kindOf = id => map.get(id).it.kind, holders = new Set(g.elements.map(e => e && e.in)), within = nest(g.elements, map, w, e => HOLDER.includes(e.kind), "package, node, node_instance");
    g.elements.forEach(e => {
      if (!e || !isStr(e.id) || !isStr(e.name)) return;
      const at = `${w} '${e.name}'`;
      if (!ELEMENT.includes(e.kind)) { errors.push(`${at}: kind 는 ${ELEMENT.join(", ")} 중 하나입니다.`); return; }
      if (g.type === "component" && e.kind.startsWith("node")) errors.push(`${at}: ${e.kind} 는 deployment 다이어그램에 그립니다.`);
      if (e.classifier !== undefined && (!e.kind.endsWith("_instance") || !isStr(e.classifier))) errors.push(`${at}: classifier 는 component_instance 와 node_instance 에만 적습니다.`);
      if (((e.ports || []).length || (e.parts || []).length) && !["component", "artifact", "node"].includes(e.kind)) errors.push(`${at}: ports 와 parts 는 component, artifact, node 에만 둡니다.`);
      if ((e.parts || []).length && holders.has(e.id)) errors.push(`${at}: 다른 항목을 담은 node 에는 parts 를 둘 수 없습니다.`);
      inner.add(e, at); evidence(e, at, e.kind === "interface" ? e.name : "");
    });
    if (errors.length > before) return;
    (g.relations || []).forEach((k, i) => {
      const at = `${w} 관계 ${i + 1}`; let pair;
      if (k && k.type === "connector") { pair = inner.connect(k, at); if (!pair) return; }
      else {
        if (!ends(k, map, at)) return;
        const [x, y] = pair = [k.from, k.to], a = kindOf(x), b = kindOf(y), inst = t => t.endsWith("_instance");
        if (!WIRING.includes(k.type)) { errors.push(`${at}: type 은 ${WIRING.join(", ")} 중 하나입니다.`); return; }
        if (x === y || (k.type === "link" ? !inst(a) || !inst(b) : k.type === "realization" ? b !== "interface" || !["component", "artifact", "node"].includes(a) : k.type === "association" && [a, b].some(t => inst(t) || t === "package"))) { errors.push(`${at}: ${k.type} 로 이을 수 없는 대상입니다. link 는 instance 끼리, realization 은 component·artifact·node 에서 interface 로, association 은 package 와 instance 가 아닌 것끼리 잇습니다.`); return; }
        evidence(k, at);
      }
      if (within(...pair)) errors.push(`${at}: 바깥 항목과 그 안의 항목은 이을 수 없습니다.`);
    });
  }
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
    else if (n.target !== undefined && !map.has(n.target) && !(["sequence", "collaboration"].includes(g.type) && /^m\d+$/.test(n.target) && g.messages && g.messages[n.target.slice(1) - 1])) errors.push(`${w} 메모 ${i + 1}: target '${n.target}' 이 없습니다.`);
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
