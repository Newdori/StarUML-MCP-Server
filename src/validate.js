"use strict";
// 다이어그램 정의가 실제 소스와 맞는지 검사합니다. 오류 문구는 AI가 읽고 고칠 수 있게 씁니다.
const fs = require("fs"), path = require("path");
const { TYPES, MSG, LINK, NODE, CLASS_KIND, RELATION, LIMIT } = require("./schema"), { isFullPath, HINT } = require("./paths");

const isStr = v => typeof v === "string" && v.trim() !== "";
const word = w => new RegExp(`(^|[^\\p{L}\\p{N}_$])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\p{L}\\p{N}_$])`, "u");

function check(a) {
  const errors = [], assumed = [], warnings = [], cache = new Map(), done = () => ({ errors, assumed, warnings });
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
      limit(map.size, LIMIT.participants, w, "참여자가"); limit(g.messages.length, LIMIT.messages, w, "메시지가");
      g.messages.forEach((m, i) => {
        const at = `${w} 메시지 ${i + 1}`;
        if (!ends(m, map, at)) return;
        if (!MSG.includes(m.type)) { errors.push(`${at}: type 은 ${MSG.join(", ")} 중 하나입니다.`); return; }
        if (!isStr(m.text)) { errors.push(`${at}: text 가 없습니다.`); return; }
        const method = m.type === "call" || m.type === "async", name = m.text.trim().replace(/\(.*\)$/, "");
        if (method && !/^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(name)) { errors.push(`${at}: call 과 async 의 text 는 메서드명 하나여야 합니다: ${m.text}`); return; }
        evidence(m, at, method ? name : "");
      });
    },
    usecase(g, w, map) {
      ids(g.actors, "actors", map, w);
      if (ids(g.usecases, "usecases", map, w)) { limit(g.usecases.length, LIMIT.usecases, w, "유스케이스가"); g.usecases.forEach(u => { if (u) evidence(u, `${w} 유스케이스 '${u.name}'`); }); }
      if (!Array.isArray(g.links) || !g.links.length) { errors.push(`${w}: links 가 비어 있습니다.`); return; }
      g.links.forEach((k, i) => {
        const at = `${w} 관계 ${i + 1}`;
        if (!ends(k, map, at)) return;
        const x = map.get(k.from).what, y = map.get(k.to).what;
        if (!LINK.includes(k.type)) errors.push(`${at}: type 은 ${LINK.join(", ")} 중 하나입니다.`);
        else if (k.from === k.to || (k.type === "association" ? x === y : k.type === "generalization" ? x !== y : x !== "usecases" || y !== "usecases")) errors.push(`${at}: ${k.type} 로 이을 수 없는 대상입니다.`);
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
        else if (n.kind === "action" || n.kind === "decision") evidence(n, `${w} '${n.name}'`);
      });
      if (!Array.isArray(g.flows) || !g.flows.length) { errors.push(`${w}: flows 가 비어 있습니다.`); return; }
      const good = g.flows.filter((k, i) => ends(k, map, `${w} 흐름 ${i + 1}`)), start = kinds("start")[0];
      kinds("decision").forEach(n => { const o = good.filter(k => k.from === n.id); if (o.length < 2) errors.push(`${w}: 분기 '${n.name}' 에서 나가는 흐름이 2개 이상이어야 합니다.`); else if (o.some(k => !isStr(k.guard))) errors.push(`${w}: 분기 '${n.name}' 에서 나가는 흐름마다 guard 가 필요합니다.`); });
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
      g.classes.forEach(c => {
        if (!c || !isStr(c.name)) return;
        const at = `${w} 클래스 '${c.name}'`;
        if (c.kind !== undefined && !CLASS_KIND.includes(c.kind)) errors.push(`${at}: kind 는 ${CLASS_KIND.join(", ")} 중 하나입니다.`);
        const L = evidence(c, at, c.kind === "module" ? "" : c.name.replace(/ \(\d+\)$/, ""));
        if (!L) return;
        // C++ 처럼 선언과 정의가 다른 파일이면 구성원의 file 을 봅니다.
        for (const m of [...(c.attributes || []), ...(c.operations || [])]) if (!m || !isStr(m.name)) errors.push(`${at}: 이름 없는 구성원이 있습니다.`); else if (![L, m.file && lines(m.file)].some(t => t && t.some(s => word(m.name).test(s)))) errors.push(`${at}: '${m.name}' 이 이 파일에 없습니다.`);
      });
      (g.relations || []).forEach((k, i) => {
        const at = `${w} 관계 ${i + 1}`;
        if (!ends(k, map, at)) return;
        if (!RELATION.includes(k.type)) errors.push(`${at}: type 은 ${RELATION.join(", ")} 중 하나입니다.`);
        else evidence(k, at, k.type === "generalization" || k.type === "realization" ? map.get(k.to).it.name.replace(/ \(\d+\)$/, "") : "");
      });
    }
  };
  a.diagrams.forEach((g, d) => {
    if (!g || !isStr(g.name)) { errors.push(`다이어그램 ${d + 1}번: name 이 없습니다.`); return; }
    if (!TYPES.includes(g.type)) { errors.push(`${g.name}: type 은 ${TYPES.join(", ")} 중 하나입니다.`); return; }
    CHECK[g.type](g, g.name, new Map());
  });
  outputs(a, errors);
  return done();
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
