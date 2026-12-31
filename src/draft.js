"use strict";
// 소스 정적 분석으로 다이어그램 정의의 초안을 만듭니다. 이름은 코드에 적힌 그대로이고,
// MCP 클라이언트의 AI(Claude 등)가 소스를 읽고 다듬어 staruml_draw 로 그립니다.
const { open } = require("./analyzer/project");
const flow = require("./analyzer/flow"), classModel = require("./analyzer/model");
const { TYPES, TYPE_LABEL, LIMIT } = require("./schema");
const { check } = require("./validate");
const path = require("path");

const ACTOR = { http: "사용자", ui: "사용자", cli: "사용자", tool: "AI 클라이언트", main: "사용자", api: "호출 프로그램", schedule: "스케줄러", message: "메시지 브로커" };
const list = v => (Array.isArray(v) ? v : []), text = v => (typeof v === "string" ? v.trim() : ""), cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
const describe = e => `${e.id} [${e.kind}] ${e.label} → ${e.fn.cls || e.fn.mod}.${e.fn.name}${e.roles.length ? ` (권한: ${e.roles.join(", ")})` : ""}${e.fn.doc ? ` : ${e.fn.doc}` : ""}`;

class Drafter {
  constructor(project) { Object.assign(this, { project, notes: [], excluded: [] }); }

  // ── 유스케이스 ── 컨트롤러·모듈별로 묶어 한 장에 12개까지
  usecase(entries) {
    const groups = new Map(), batches = [];
    for (const e of entries) { const k = e.fn.cls || e.fn.mod; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(e); }
    for (const [k, l] of groups) for (let i = 0; i < l.length; i += 12) { const part = l.slice(i, i + 12), last = batches[batches.length - 1]; if (last && last.items.length + part.length <= 12) { last.items.push(...part); last.keys.add(k); } else batches.push({ keys: new Set([k]), items: part }); }
    return batches.map(b => {
      const actors = new Map(), names = new Set(), usecases = [], links = [];
      b.items.forEach((e, i) => {
        const who = cut(e.roles[0] || ACTOR[e.kind], 30), base = e.fn.doc ? cut(e.fn.doc.replace(/[.。]$/, ""), 40) : e.label, name = names.has(base) ? `${base} (${e.id})` : base, id = `u${i + 1}`;
        names.add(name); if (!actors.has(who)) actors.set(who, { id: `a${actors.size + 1}`, name: who });
        usecases.push({ id, name, source: e.source });
        links.push({ type: "association", from: actors.get(who).id, to: id, ...(e.roles.length ? { source: e.source } : { assumed: true }) });
      });
      const keys = [...b.keys];
      return { type: "usecase", name: batches.length > 1 ? `${keys.slice(0, 2).join(", ")}${keys.length > 2 ? " 외" : ""}` : "전체", actors: [...actors.values()], usecases, links };
    });
  }

  // ── 시퀀스 ──
  sequence(e) {
    const t = this.project.trace(e), keep = new Set(t.steps.map(s => s.id));
    this.notes.push(...t.notes);
    if (!t.steps.length) { this.excluded.push(`${e.label} (따라갈 호출이 없음)`); return null; }
    // 한도를 넘으면 깊은 호출과 자기 호출부터 뺍니다.
    const parts = () => new Set([t.participants[0].id, ...t.steps.filter(s => keep.has(s.id)).flatMap(s => [s.from, s.to])]);
    const count = () => t.steps.filter(s => keep.has(s.id)).reduce((n, s) => n + 1 + (s.ret && s.from !== s.to ? 1 : 0), 2);
    let removed = 0;
    while (count() > LIMIT.messages || parts().size > LIMIT.participants - 1) {
      const c = t.steps.filter(s => keep.has(s.id)), worst = c.sort((a, b) => b.level - a.level || (b.from === b.to) - (a.from === a.to) || t.steps.indexOf(b) - t.steps.indexOf(a))[0];
      keep.delete(worst.id); removed++;
    }
    if (removed || t.truncated) this.notes.push(`시퀀스 '${e.label}': ${removed ? `한 장에 담기 위해 안쪽 호출 ${removed}개를 뺐습니다.` : "더 깊은 호출은 생략했습니다."}`);
    const used = parts(), people = t.participants.filter(p => used.has(p.id)), names = new Set(people.map(p => p.name));
    let who = e.roles[0] || ACTOR[e.kind]; if (names.has(who)) who += " (액터)";
    const messages = [{ from: "actor", to: people[0].id, type: "request", text: e.label, source: e.source }], stack = [];
    const close = level => { while (stack.length && stack[stack.length - 1].level >= level) { const s = stack.pop(); if (s.ret && s.from !== s.to) messages.push({ from: s.to, to: s.from, type: "return", text: s.ret, source: s.retSource }); } };
    for (const s of t.steps) {
      close(s.level); if (!keep.has(s.id)) continue;
      const m = { from: s.from, to: s.to, type: "call", text: s.method, source: s.source };
      if (s.args) m.args = s.args; if (s.branch) m.branch = cut(s.branch, 30); if (s.loop) m.loop = cut(s.loop, 30);
      messages.push(m); stack.push(s);
    }
    close(0);
    if (t.result.ret || e.kind === "http") messages.push({ from: people[0].id, to: "actor", type: "return", text: t.result.ret || "응답", source: t.result.retSource || e.source });
    return { type: "sequence", name: e.label, participants: [{ id: "actor", name: who, kind: "actor" }, ...people.map(p => ({ id: p.id, name: p.name }))], messages };
  }

  // ── 활동 ──
  activity(e) {
    const g = flow.toGraph(flow.outline(this.project, e.fn).tree);
    if (!g.nodes.some(n => n.kind === "action")) { this.excluded.push(`${e.label} (그릴 작업이 없음)`); return null; }
    return { type: "activity", name: e.label, ...g };
  }

  // ── 클래스 ── want: 그릴 클래스 이름, entries: 이 기능들이 쓰는 클래스만(null 이면 전체)
  classes(want, entries, detail) {
    const m = classModel.build(this.project);
    if (!m.items.length) { this.excluded.push("클래스 다이어그램 (클래스나 모듈이 없음)"); return []; }
    const degree = new Map(m.items.map(i => [i.id, 0])); m.relations.forEach(r => [r.from, r.to].forEach(i => degree.set(i, degree.get(i) + 1)));
    let pool = m.items;
    if (want.length) {
      const names = new Set(want.map(w => text(w).toLowerCase())), missing = want.filter(w => !m.items.some(i => i.name.toLowerCase() === text(w).toLowerCase()));
      if (missing.length) throw new Error(`클래스를 찾지 못했습니다: ${missing.join(", ")}. project_classes 로 이름을 확인하세요.`);
      pool = m.items.filter(i => names.has(i.name.toLowerCase()));
      if (pool.length > LIMIT.classes) throw new Error(`클래스가 ${pool.length}개입니다. ${LIMIT.classes}개 이하로 나누세요.`);
    } else if (entries) {
      const keys = new Set(entries.flatMap(e => this.project.trace(e).participants.map(p => p.name))), seed = new Set(m.items.filter(i => keys.has(i.name)).map(i => i.id));
      const near = new Set(seed); m.relations.forEach(r => { if (seed.has(r.from) && r.type !== "dependency") near.add(r.to); if (seed.has(r.to) && ["realization", "generalization"].includes(r.type)) near.add(r.from); if (seed.has(r.from) && r.type === "realization") near.add(r.to); });
      if (near.size > 1) pool = m.items.filter(i => near.has(i.id));
    }
    const max = want.length || detail === "overview" ? LIMIT.classes : 12, chosen = [...pool].sort((a, b) => degree.get(b.id) - degree.get(a.id)).slice(0, max);
    if (chosen.length < m.items.length) this.notes.push(`클래스: ${m.items.length}개 중 ${chosen.length}개를 골랐습니다.${want.length ? "" : " classes 에 이름을 적으면 직접 고를 수 있습니다."}`);
    const has = new Set(chosen.map(i => i.id)), rels = m.relations.filter(r => has.has(r.from) && has.has(r.to));
    const first = l => [...l].sort((a, b) => (a.visibility === "private") - (b.visibility === "private"));
    const make = d => {
      const solid = rels.filter(r => r.type !== "dependency"), tied = new Set(solid.flatMap(r => [r.from, r.to]));
      return {
        type: "class", detail: d, name: d === "overview" ? "개략" : "상세",
        classes: chosen.map(i => ({ id: i.id, name: i.name, kind: i.kind, source: i.source, ...(d === "overview" ? {} : { attributes: i.attributes.slice(0, 10).map(({ name, type, visibility }) => ({ name, type, visibility })), operations: first(i.operations).slice(0, 12).map(({ name, params, returns, visibility, file }) => ({ name, params, returns, visibility, ...(file && !i.source.startsWith(`${file}:`) ? { file } : {}) })) }) })),
        // 개략형은 의존 관계를 뺍니다. 그것 말고는 이어질 선이 없는 클래스만 예외입니다.
        relations: (d === "overview" ? rels.filter(r => r.type !== "dependency" || !tied.has(r.from) || !tied.has(r.to)) : rels).map(({ id, ...r }) => r)
      };
    };
    return detail === "both" ? [make("full"), make("overview")] : [make(detail)];
  }
}

// entries 로 받은 번호나 이름을 진입점으로 바꿉니다.
function chosenEntries(project, want) {
  return want.map(w => {
    const k = String(w).trim().toLowerCase(), hit = project.entries.find(e => e.id.toLowerCase() === k || e.label.toLowerCase() === k || `${e.fn.cls || e.fn.mod}.${e.fn.name}`.toLowerCase() === k) || project.entries.find(e => e.fn.name.toLowerCase() === k);
    if (!hit) throw new Error(`진입점을 찾지 못했습니다: ${w}\n사용 가능:\n${project.entries.slice(0, 30).map(describe).join("\n")}`);
    return hit;
  });
}

function draft(a) {
  const project = open(a.project_root), types = [...new Set(list(a.types))].filter(t => TYPES.includes(t)), want = list(a.entries), detail = ["overview", "full", "both"].includes(a.detail) ? a.detail : "full";
  if (!types.length) throw new Error(`types 에 그릴 종류를 넣으세요: ${TYPES.join(", ")}`);
  if (!project.files.size) throw new Error("분석할 소스 파일이 없습니다. 지원 언어: Java, Kotlin, C#, Python, JavaScript, TypeScript, C, C++");
  if (!project.entries.length && types.some(t => t !== "class")) throw new Error("진입점을 찾지 못했습니다. class 다이어그램은 그릴 수 있습니다.");

  const d = new Drafter(project), picked = want.length ? chosenEntries(project, want) : project.entries, max = Math.min(10, Math.max(1, Number(a.max_diagrams) || 3)), diagrams = [];
  let flows = picked;
  if (types.some(t => t === "sequence" || t === "activity") && flows.length > max) {
    if (!want.length) { // 고르지 않았으면 호출이 풍부한 기능부터
      const rich = new Map(flows.map(e => { const t = project.trace(e); return [e, new Set(t.steps.map(s => s.to)).size * 3 + t.steps.length]; }));
      flows = flows.filter(e => e.kind !== "main").sort((x, y) => rich.get(y) - rich.get(x));
    }
    d.excluded.push(...flows.slice(max).map(e => `${e.label} (시퀀스·활동은 ${max}개까지. entries 로 고르거나 max_diagrams 를 늘리세요)`)); flows = flows.slice(0, max);
  }
  for (const t of types) {
    if (t === "usecase") diagrams.push(...d.usecase(picked));
    else if (t === "class") diagrams.push(...d.classes(list(a.classes), want.length ? picked : null, detail));
    else for (const e of flows) { const g = d[t](e); if (g) diagrams.push(g); }
  }
  if (!diagrams.length) throw new Error(`그릴 수 있는 다이어그램이 없습니다.\n- ${d.excluded.join("\n- ")}`);
  const names = new Map(); // 같은 이름의 다이어그램 구분
  for (const g of diagrams) { const base = `${TYPE_LABEL[g.type]} - ${g.name}`, n = (names.get(base) || 0) + 1; names.set(base, n); g.name = n > 1 ? `${base} (${n})` : base; }

  const spec = { project_root: a.project_root, model: text(a.model) || `${path.basename(project.root)} 분석`, diagrams }, result = check(spec);
  if (result.errors.length) throw new Error(`초안이 소스와 맞지 않습니다.\n- ${result.errors.slice(0, 10).join("\n- ")}`);
  return { spec, notes: [...new Set(d.notes)], excluded: d.excluded };
}

const GUIDE = {
  usecase: "유스케이스: 이름을 '주문을 취소한다' 같은 사용자 목표로, 액터를 역할 이름으로 고칩니다. 목적이 같은 것은 합치고, 항상 함께 실행되면 include, 조건부면 extend 를 links 에 더합니다.",
  sequence: "시퀀스: 클래스명과 call 의 메서드명은 그대로 두고, 액터 이름과 branch·loop 를 '선결제 주문'처럼 뜻이 통하는 말로 고칩니다. 흐름 이해에 필요 없는 호출은 빼도 됩니다.",
  activity: "활동: 작업은 '재고를 차감한다', 분기는 '선결제 주문인가?', 예외는 '예외: 주문 항목 없음'처럼 고칩니다.",
  class: "클래스: 이름은 실제 코드와 같아야 하므로 고칠 것이 없으면 diagram_draft 를 draw:true 로 다시 불러 바로 그리세요."
};
const COUNT = {
  usecase: g => `액터 ${g.actors.length}, 유스케이스 ${g.usecases.length}`, sequence: g => `참여자 ${g.participants.length}, 메시지 ${g.messages.length}`,
  activity: g => `노드 ${g.nodes.length}, 흐름 ${g.flows.length}`, class: g => `클래스 ${g.classes.length}, 관계 ${g.relations.length}`
};
const summary = r => [
  ...r.spec.diagrams.map(g => `- ${g.name}: ${COUNT[g.type](g)}`),
  ...[["참고", r.notes], ["제외", r.excluded]].flatMap(([title, l]) => (l.length ? [`\n${title}:`, ...l.slice(0, 15).map(x => `- ${x}`), ...(l.length > 15 ? [`- 외 ${l.length - 15}건`] : [])] : []))
].join("\n");

// 초안을 AI 에게 돌려줄 때의 문구. 무엇을 다듬어야 하는지 함께 알려 줍니다.
function report(r) {
  const types = [...new Set(r.spec.diagrams.map(g => g.type))];
  return `다이어그램 정의의 초안입니다. 아직 그리지 않았습니다.\n${summary(r)}

이름이 코드에 적힌 그대로이므로 아래처럼 다듬은 뒤, 정의 전체를 staruml_draw 에 넣어 그리세요. 남긴 항목의 id 와 source 는 바꾸지 않습니다. 뜻이 분명하지 않으면 project_trace 를 code:true 로 불러 코드를 읽고 정하세요.
${types.map(t => `- ${GUIDE[t]}`).join("\n")}

초안:
${JSON.stringify(r.spec)}`;
}

module.exports = { draft, report, summary, describe };
