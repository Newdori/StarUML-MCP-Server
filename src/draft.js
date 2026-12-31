"use strict";
// 소스 정적 분석으로 다이어그램 정의의 초안을 만듭니다. 이름은 코드에 적힌 그대로이고,
// MCP 클라이언트의 AI(Claude 등)는 번호와 새 이름만 보내 다듬습니다. 정의 전체를 다시 쓰게 하면 작은 모델은 중간에 망가뜨리기 때문입니다.
const { open } = require("./analyzer/project");
const { build, pather, renumber } = require("./frames");
const flow = require("./analyzer/flow"), classModel = require("./analyzer/model");
const { arrange } = require("./layout"), { TYPES, DRAFTS, TYPE_LABEL, LIMIT, MOST } = require("./schema"), { pages, tooBig, PAGE } = require("./pages"), { settle } = require("./tidy");
const { check } = require("./validate");
const path = require("path");

const DEEP = { depth: 12, maxSteps: 3000 }; // 호출을 끝까지 따라갈 때
const ACTOR = { http: "사용자", ui: "사용자", cli: "사용자", tool: "AI 클라이언트", main: "사용자", api: "호출 프로그램", schedule: "스케줄러", message: "메시지 브로커" };
// 배열 대신 문자열 하나나 JSON 문자열을 보내는 모델도 있습니다.
const list = v => {
  if (typeof v === "string") { const s = v.trim(); if (/^\[/.test(s)) { try { return list(JSON.parse(s)); } catch { /* 아래에서 처리 */ } } return s ? s.split(",").map(x => x.trim()).filter(Boolean) : []; }
  return Array.isArray(v) ? v : [];
};
const text = v => (typeof v === "string" ? v.trim() : ""), cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
const describe = e => `${e.id} [${e.kind}] ${e.label} → ${e.fn.cls || e.fn.mod}.${e.fn.name}${e.roles.length ? ` (권한: ${e.roles.join(", ")})` : ""}${e.fn.doc ? ` : ${e.fn.doc}` : ""}`;

// ── 기능 블록 ── [{ name, role, items }] 의 items 는 함수, 클래스, 파일, 폴더 이름입니다. 좁은 것이 먼저입니다: 함수 > 클래스 > 파일 > 안쪽 폴더
function blocksOf(v) {
  if (typeof v === "string") { try { v = JSON.parse(v); } catch { throw new Error("blocks 를 읽지 못했습니다. [{\"name\": \"블록 이름\", \"items\": [\"함수나 파일\"]}] 형식으로 넣으세요."); } }
  if (v && !Array.isArray(v)) v = Object.entries(v).map(([name, items]) => ({ name, items })); // {"블록": ["함수"]} 로 보내는 모델 대응
  const out = new Map();
  for (const b of v || []) {
    if (!b || !text(b.name)) throw new Error("blocks 마다 name 이 필요합니다.");
    const name = text(b.name); if (!out.has(name)) out.set(name, { id: `B${out.size + 1}`, name, role: "", items: [], used: new Set() });
    const x = out.get(name); x.role ||= text(b.role); x.items.push(...list(b.items).map(i => ({ raw: String(i), hit: false, key: String(i).trim().replace(/\\/g, "/").replace(/^\.?\/|\/$|\(\s*\)$/g, "").toLowerCase() })).filter(i => i.key));
  }
  return [...out.values()];
}
// 함수나 바깥 라이브러리의 호출이 이름 k 에 맞는지. 앞의 기준이 먼저입니다.
const FIT = [(k, x) => x.names.includes(k), (k, x) => k === x.cls, (k, x) => k === x.file || x.file.endsWith(`/${k}`) || k === x.file.split("/").pop().replace(/\.[^.]+$/, ""), (k, x) => `/${x.file}`.includes(`/${k}/`)];
const traits = fn => ({ names: [fn.name, `${fn.cls || fn.mod}.${fn.name}`].map(s => s.toLowerCase()), cls: (fn.cls || "").toLowerCase(), file: fn.file.toLowerCase() });
function blockFor(blocks, x) {
  const all = blocks.flatMap(b => b.items.map(i => ({ b, i })));
  for (const fit of FIT) { const hit = all.filter(({ i }) => fit(i.key, x)).sort((p, q) => q.i.key.length - p.i.key.length)[0]; if (hit) { hit.i.hit = true; return hit.b; } }
  return null;
}

class Drafter {
  constructor(project, { skip = null, checks = false } = {}) { Object.assign(this, { project, skip, checks, notes: [], excluded: [], gone: 0, skipped: new Map(), often: new Map() }); }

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
      return { type: "usecase", boundary: cut(path.basename(this.project.root), 40), name: batches.length > 1 ? `${keys.slice(0, 2).join(", ")}${keys.length > 2 ? " 외" : ""}` : "전체", actors: [...actors.values()], usecases, links };
    });
  }

  // ── 시퀀스 ──
  sequence(e, blocks) {
    const t = this.project.trace(e, blocks ? DEEP : {}); if (this.skip) this.drop(t);
    const keep = new Set(t.steps.map(s => s.id)), most = blocks ? MOST : LIMIT, home = blocks ? this.regroup(e, t, blocks) : t.participants[0].id;
    this.notes.push(...t.notes);
    if (blocks) for (const s of t.steps) if (s.from === s.to) keep.delete(s.id); // 블록 안의 호출은 그리지 않습니다.
    // 같은 함수 안에서 되풀이되는 자기 호출은 처음 것만 남깁니다. 그대로 두면 C 소스는 같은 줄로 가득 찹니다.
    const seen = new Set(), again = new Set();
    if (!blocks) for (const s of t.steps) { const k = `${s.parent ? s.parent.id : ""}|${s.method}`; if (again.has(s.parent && s.parent.id) || (s.from === s.to && seen.has(k))) { again.add(s.id); keep.delete(s.id); } seen.add(k); }
    if (again.size) this.notes.push(`시퀀스 '${e.label}': 조건만 다르고 되풀이되는 내부 호출 ${again.size}개를 줄였습니다.`);
    if (blocks && t.steps.length && !keep.size) throw new Error(`'${e.label}' 의 호출이 모두 블록 '${t.participants[0].name}' 안에서 일어나 그릴 메시지가 없습니다. 블록을 더 나누세요.`);
    if (!t.steps.length) { this.excluded.push(`${e.label} (따라갈 호출이 없음)`); return null; }
    // 한도를 넘으면 깊은 호출과 자기 호출부터 뺍니다.
    const parts = () => new Set([home, ...t.steps.filter(s => keep.has(s.id)).flatMap(s => [s.from, s.to])]);
    let removed = 0;
    const count = () => t.steps.filter(s => keep.has(s.id)).reduce((n, s) => n + 1 + (s.ret && s.from !== s.to ? 1 : 0), 2);
    while (!blocks && (count() > most.messages || parts().size > most.participants - 1)) {
      const c = t.steps.filter(s => keep.has(s.id)), worst = c.sort((a, b) => b.level - a.level || (b.from === b.to) - (a.from === a.to) || t.steps.indexOf(b) - t.steps.indexOf(a))[0];
      keep.delete(worst.id); removed++;
    }
    if (removed || t.truncated) this.notes.push(`시퀀스 '${e.label}': ${removed ? `한 장에 담기 위해 안쪽 호출 ${removed}개를 뺐습니다.` : "더 깊은 호출은 생략했습니다."}`);
    const used = parts(), people = t.participants.filter(p => used.has(p.id)), first = people.find(p => p.id === home), names = new Set(people.map(p => p.name));
    let who = e.roles[0] || ACTOR[e.kind]; if (names.has(who)) who += " (액터)";
    const messages = [{ from: "actor", to: first.id, type: "request", text: e.label, source: e.source }], paths = [[]], stack = [], pathOf = pather(t => cut(t, 30));
    const close = level => { while (stack.length && stack[stack.length - 1].level >= level) { const s = stack.pop(); if (s.ret && s.from !== s.to) { messages.push({ from: s.to, to: s.from, type: "return", text: s.ret, source: s.retSource }); paths.push(pathOf(s)); } } };
    for (const s of t.steps) {
      close(s.level); if (!keep.has(s.id)) continue;
      const m = { from: s.from, to: s.to, type: "call", text: s.method, source: s.source };
      if (s.args) m.args = s.args;
      messages.push(m); paths.push(pathOf(s)); stack.push(s);
    }
    close(0);
    if (t.result.ret || e.kind === "http") messages.push({ from: first.id, to: "actor", type: "return", text: t.result.ret || "응답", source: t.result.retSource || e.source });
    const told = settle(paths, { checks: this.checks, fit: t => cut(t, 30) }); this.gone += told.gone;
    for (const s of t.steps) if (keep.has(s.id)) { const x = this.often.get(s.method) || { n: 0, doc: s.doc }; x.n++; this.often.set(s.method, x); }
    return { type: "sequence", name: e.label, participants: [{ id: "actor", name: who, kind: "actor" }, ...people.map(p => ({ id: p.id, name: p.name, ...(p.role ? { role: p.role } : {}) }))], messages, frames: build(told.paths) };
  }
  // 그리지 않기로 한 호출과 그 안에서 일어나는 호출을 뺍니다.
  drop(t) {
    const names = new Map(t.participants.map(p => [p.id, p.name])), out = new Set();
    t.steps = t.steps.filter(s => {
      if (out.has(s.parent)) { out.add(s); return false; }
      const p = names.get(s.to); if (!blockFor([this.skip], s.fn ? traits(s.fn) : { names: [s.method, p, `${p}.${s.method}`].map(x => x.toLowerCase()), cls: "", file: "" })) return true;
      out.add(s); this.skipped.set(s.method, (this.skipped.get(s.method) || 0) + 1); return false;
    });
  }
  // 블록으로 묶은 시퀀스는 흐름이 여럿이어도 한 장에 차례로 담습니다.
  onePage(entries, blocks) {
    const people = new Map(), messages = [], frames = [], parts = entries.map(e => this.sequence(e, blocks)).filter(Boolean);
    for (const g of parts) {
      const id = new Map(), n = messages.length, order = p => (p.kind === "actor" ? -1 : blocks.findIndex(b => b.id === p.id));
      for (const p of g.participants) { const has = people.get(p.name); if (!has) people.set(p.name, { ...p, id: /^B/.test(p.id) ? p.id : p.kind === "actor" ? (people.size ? `actor${people.size + 1}` : "actor") : `X${people.size + 1}`, at: order(p) }); else if (p.role) has.role = [...new Set(`${has.role}, ${p.role}`.split(/, |\r\n/))].join(", "); id.set(p.id, people.get(p.name).id); }
      messages.push(...g.messages.map(m => ({ ...m, from: id.get(m.from), to: id.get(m.to) }))); frames.push(...g.frames.map(f => ({ ...f, operands: f.operands.map(o => ({ ...o, first: o.first + n, last: o.last + n })) })));
    }
    const far = p => (p.at < 0 && p.kind !== "actor" ? blocks.length : p.at); // 블록에 넣지 않은 것은 오른쪽 끝에
    if (!messages.length) return null;
    if (messages.length > MOST.messages || people.size > MOST.participants) throw new Error(`한 번에 그리기에는 많습니다: 메시지 ${messages.length}개(최대 ${MOST.messages}), 참여자 ${people.size}개(최대 ${MOST.participants}). 서로 많이 부르는 블록을 합치거나 entries 를 나눠 두 번 그리세요.`);
    return { type: "sequence", name: cut(parts.map(g => g.name).join(", "), 60), participants: [...people.values()].sort((a, b) => far(a) - far(b)).map(({ at, ...p }) => p), messages, frames };
  }
  // 참여자를 파일이나 클래스에서 기능 블록으로 바꿉니다. 처음 함수가 속한 참여자의 id 를 돌려줍니다.
  regroup(e, t, blocks) {
    blocks.forEach(b => b.used.clear());
    const old = new Map(t.participants.map(p => [p.id, p])), parts = new Map(blocks.map(b => [b.id, b])), taken = new Set(blocks.map(b => b.name)), loose = new Map();
    const inner = new Set(), place = (fn, id, method, caller) => {
      const b = blockFor(blocks, fn ? traits(fn) : { names: [old.get(id).name, `${old.get(id).name}.${method}`].map(s => s.toLowerCase()), cls: "", file: "" }); if (b) { b.used.add(fn ? fn.name : method); b.ever = true; return b.id; }
      if (fn && caller && caller.fn.file === fn.file && /^B/.test(caller.at)) { inner.add(fn.name); return caller.at; } // 같은 파일의 보조 함수는 부른 블록이 하는 일로 봅니다.
      const p = old.get(id); if (!parts.has(id)) parts.set(id, { id, name: taken.has(p.name) ? `${p.name} (그 외)` : p.name }); if (!loose.has(p.name)) loose.set(p.name, new Set()); loose.get(p.name).add(fn ? fn.name : method); return id;
    };
    const home = place(e.fn, t.participants[0].id), at = new Map();
    for (const s of t.steps) { s.from = s.parent ? at.get(s.parent) : home; s.to = place(s.fn, s.to, s.method, { fn: s.parent ? s.parent.fn : e.fn, at: s.from }); at.set(s, s.to); }
    t.participants = [...parts.values()].map(b => (b.used ? { id: b.id, name: b.name, role: cut([b.role, [...b.used].join(", ")].filter(Boolean).join("\r\n"), 1000) } : b));
    if (loose.size) this.notes.push(`어느 블록에도 넣지 않은 함수(원래 이름의 참여자로 그림): ${[...loose].map(([k, v]) => `${k}(${[...v].join(", ")})`).join(", ")}`);
    if (inner.size) this.notes.push(`블록을 정하지 않아 부른 블록이 하는 일로 보고 그리지 않은 함수: ${[...inner].join(", ")}`);
    return home;
  }

  // ── 협력 ── 근거가 시퀀스와 같습니다. 번호와 링크만 보는 그림이라 응답과 조건·반복 상자는 뺍니다.
  // both: 같은 흐름을 시퀀스로도 그림. 뺀 호출을 두 번 세지 않습니다.
  collaboration(e, both) {
    const d = new Drafter(this.project, { skip: this.skip, checks: true }), g = d.sequence(e); this.excluded.push(...d.excluded); this.notes.push(...(both ? d.notes : d.notes.map(n => n.replace(/^시퀀스 '/, "협력 '")))); if (!g) return null;
    if (!both) { for (const [k, n] of d.skipped) this.skipped.set(k, (this.skipped.get(k) || 0) + n); for (const [k, x] of d.often) this.often.set(k, { ...x, n: x.n + (this.often.get(k) || { n: 0 }).n }); }
    const { frames, ...rest } = g; this.notes.push(`협력 '${e.label}': ${frames.length ? `응답과 조건·반복 ${frames.length}개는` : "응답은"} 넣지 않았습니다. 필요하면 시퀀스로 그리세요.`);
    return { ...rest, type: "collaboration", messages: g.messages.filter(m => m.type !== "return") };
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
        classes: chosen.map(i => ({ id: i.id, name: i.name, kind: i.kind, source: i.source, ...(d === "overview" ? {} : { ...(i.literals && i.literals.length ? { literals: i.literals.slice(0, 15) } : {}), attributes: i.attributes.slice(0, 10).map(({ name, type, visibility }) => ({ name, type, visibility })), operations: first(i.operations).slice(0, 12).map(({ name, params, returns, visibility, file }) => ({ name, params, returns, visibility, ...(file && !i.source.startsWith(`${file}:`) ? { file } : {}) })) }) })),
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
    const k = String(w).trim().toLowerCase(), hit = project.entries.find(e => e.id.toLowerCase() === k || e.label.toLowerCase() === k || `${e.fn.cls || e.fn.mod}.${e.fn.name}`.toLowerCase() === k) || project.entries.find(e => e.fn.name.toLowerCase() === k) || project.startAt(k);
    if (!hit) throw new Error(`진입점을 찾지 못했습니다: ${w}\n사용 가능:\n${project.entries.slice(0, 30).map(describe).join("\n")}`);
    return hit;
  });
}

function draft(a) {
  const project = open(a.project_root), asked = [...new Set(list(a.types))], types = asked.filter(t => DRAFTS.includes(t)), other = asked.filter(t => TYPES.includes(t) && !DRAFTS.includes(t)), want = list(a.entries), detail = ["overview", "full", "both"].includes(a.detail) ? a.detail : "full";
  if (!types.length) throw new Error(other.length ? `${other.map(t => TYPE_LABEL[t]).join(", ")} 다이어그램은 소스만으로 초안을 만들 수 없습니다. 코드와 사용자의 설명을 보고 직접 설계해 staruml_draw_custom 으로 그리세요.` : `types 에 그릴 종류를 넣으세요: ${DRAFTS.join(", ")}`);
  if (!project.files.size) throw new Error("분석할 소스 파일이 없습니다. 지원 언어: Java, Kotlin, C#, Python, JavaScript, TypeScript, C, C++");
  if (!project.entries.length && types.some(t => t !== "class")) throw new Error("진입점을 찾지 못했습니다. class 다이어그램은 그릴 수 있습니다.");

  const skip = list(a.skip).length ? blocksOf([{ name: "skip", items: a.skip }])[0] : null, d = new Drafter(project, { skip, checks: a.all_checks === true || a.all_checks === "true" }), picked = want.length ? chosenEntries(project, want) : project.entries, blocks = blocksOf(a.blocks), max = blocks.length ? 10 : Math.min(10, Math.max(1, Number(a.max_diagrams) || 3)), diagrams = [], perEntry = t => ["sequence", "collaboration", "activity"].includes(t);
  if (blocks.length && !want.length) throw new Error("blocks 를 쓸 때는 entries 로 그릴 흐름을 고르세요. 여러 개를 넣으면 한 장에 차례로 담습니다.");
  if (other.length) d.excluded.push(`${other.map(t => TYPE_LABEL[t]).join(", ")} (소스만으로 초안을 만들 수 없음. 직접 설계해 staruml_draw_custom 으로 그리세요)`);
  let flows = picked;
  if (types.some(perEntry) && flows.length > max) {
    if (!want.length) { // 고르지 않았으면 호출이 풍부한 기능부터
      const rich = new Map(flows.map(e => { const t = project.trace(e); return [e, new Set(t.steps.map(s => s.to)).size * 3 + t.steps.length]; }));
      flows = flows.filter(e => e.kind !== "main").sort((x, y) => rich.get(y) - rich.get(x));
    }
    d.excluded.push(...flows.slice(max).map(e => `${e.label} (시퀀스·협력·활동은 ${max}개까지. entries 로 고르거나 max_diagrams 를 늘리세요)`)); flows = flows.slice(0, max);
  }
  for (const t of types) {
    if (t === "usecase") diagrams.push(...d.usecase(picked));
    else if (t === "class") diagrams.push(...d.classes(list(a.classes), want.length ? picked : null, detail));
    else if (t === "sequence" && blocks.length) { const g = d.onePage(flows, blocks); if (g) diagrams.push(g); }
    else for (const e of flows) { const g = d[t](e, t === "collaboration" && types.includes("sequence")); if (g) diagrams.push(g); }
  }
  if (!diagrams.length) throw new Error(`그릴 수 있는 다이어그램이 없습니다.\n- ${d.excluded.join("\n- ")}`);
  if (d.gone) d.notes.push(`오류 검사만 하는 상자 ${d.gone}개를 그리지 않았습니다(성공했을 때 이어지는 흐름). 모두 그리려면 all_checks:true`);
  if (d.skipped.size) d.notes.push(`skip 으로 뺀 호출: ${[...d.skipped].map(([k, n]) => `${k} ${n}번`).join(", ")}`);
  const often = [...d.often].filter(([, x]) => x.n >= 4).sort((x, y) => y[1].n - x[1].n).slice(0, 10); if (often.length) d.notes.push(`여러 번 부르는 함수: ${often.map(([k, x]) => `${k} ${x.n}번${x.doc ? `(${cut(x.doc, 30)})` : ""}`).join(", ")}. 이 가운데 로그, 시각 읽기, 메모리 지우기처럼 흐름과 상관없는 것은 skip 에 넣어 다시 만들면 그림이 짧아집니다.`);
  if (skip) { const all = [...project.files.values()].flatMap(p => p.functions.map(traits)), miss = skip.items.filter(i => !i.hit && !all.some(x => FIT.some(f => f(i.key, x)))).map(i => i.raw); if (miss.length) d.notes.push(`skip 에 적었지만 소스에서 찾지 못한 이름: ${miss.join(", ")}`); }
  if (blocks.length) { // 이름을 잘못 적으면 조용히 빠지므로 알려 줍니다.
    const all = [...project.files.values()].flatMap(p => p.functions.map(traits)), miss = blocks.flatMap(b => b.items.filter(i => !i.hit && !all.some(x => FIT.some(f => f(i.key, x)))).map(i => i.raw));
    const idle = blocks.filter(b => !b.ever).map(b => b.name); if (idle.length && types.includes("sequence")) d.notes.push(`이 흐름에 나오지 않아 그리지 않은 블록: ${idle.join(", ")}`);
    if (miss.length) d.notes.push(`blocks 에 적었지만 소스에서 찾지 못한 이름: ${miss.join(", ")}`);
  }
  const names = new Map(); // 같은 이름의 다이어그램 구분
  for (const g of diagrams) { const base = `${TYPE_LABEL[g.type]} - ${g.name}`, n = (names.get(base) || 0) + 1; names.set(base, n); g.name = n > 1 ? `${base} (${n})` : base; }

  const spec = { project_root: a.project_root, model: text(a.model) || `${path.basename(project.root)} 분석`, diagrams }, result = check(spec);
  if (result.errors.length) throw new Error(`초안이 소스와 맞지 않습니다.\n- ${result.errors.slice(0, 10).join("\n- ")}`);
  for (const g of diagrams) { const n = pages(g).length; if (n > 1) d.notes.push(`'${g.name}' 은 StarUML 화면(${PAGE}x${PAGE})에 다 들어가지 않아 그릴 때 ${n}장으로 나눕니다.`); else if (g.type !== "sequence") { const big = tooBig(arrange(g)); if (big) d.notes.push(big); } }
  return { spec, notes: [...new Set(d.notes)], excluded: [...new Set(d.excluded)] };
}

const COUNT = {
  usecase: g => `액터 ${g.actors.length}, 유스케이스 ${g.usecases.length}`, sequence: g => `참여자 ${g.participants.length}, 메시지 ${g.messages.length}`, collaboration: g => `참여자 ${g.participants.length}, 메시지 ${g.messages.length}`,
  activity: g => `노드 ${g.nodes.length}, 흐름 ${g.flows.length}`, class: g => `클래스 ${g.classes.length}, 관계 ${g.relations.length}`
};
const summary = r => [
  ...r.spec.diagrams.map(g => `- ${g.name}: ${COUNT[g.type](g)}`),
  ...[["참고", r.notes], ["제외", r.excluded]].flatMap(([title, l]) => (l.length ? [`\n${title}:`, ...l.slice(0, 15).map(x => `- ${x}`), ...(l.length > 15 ? [`- 외 ${l.length - 15}건`] : [])] : []))
].join("\n");

// ── 다듬기 ── 다이어그램마다 이름을 바꿀 수 있는 항목을 번호로 내놓습니다. 번호는 "다이어그램.항목" 입니다.
function handles(spec) {
  const out = new Map(), put = (id, kind, get, set) => out.set(id.toLowerCase(), { id, kind, get, set });
  const name = (n, it, kind) => put(`${n}.${it.id}`, kind, () => it.name, v => { it.name = v; });
  spec.diagrams.forEach((g, i) => {
    const n = i + 1; put(`${n}.title`, "제목", () => g.name, v => { g.name = v; });
    if (g.type === "usecase") { if (g.boundary) put(`${n}.boundary`, "시스템 경계", () => g.boundary, v => { g.boundary = v; }); g.actors.forEach(x => name(n, x, "액터")); g.usecases.forEach(x => name(n, x, "유스케이스")); }
    if (g.type === "activity") g.nodes.forEach(x => { if (x.kind === "action" || x.kind === "decision") name(n, x, x.kind === "action" ? "작업" : "분기"); });
    if (g.messages) {
      g.participants.filter(p => p.kind === "actor").forEach(x => name(n, x, "액터"));
      let f = 0; for (const x of g.frames || []) for (const o of x.operands) { put(`${n}.f${++f}`, x.type === "loop" ? "반복" : "조건", () => o.guard, v => { o.guard = v; }); Object.assign(out.get(`${n}.f${f}`), { frame: x, operand: o }); }
    }
  });
  return out;
}
// labels: {"1.m7": "선결제 주문"}, remove: ["1.m9", "2.u3"]. 없는 번호는 무시하고 알려 줍니다.
// notes: [{ target: "1.m3", text }], lanes: [{ name: "고객", items: ["2.A1"] }]
function refine(source, labels, remove, { notes, lanes } = {}) {
  const spec = JSON.parse(JSON.stringify(source)), h = handles(spec), ignored = [];
  if (typeof labels === "string") { try { labels = JSON.parse(labels); } catch { labels = {}; ignored.push("labels (JSON 형식이 아님)"); } }
  const pairs = Array.isArray(labels) ? labels.filter(Boolean).map(l => [l.id, l.text || l.name]) : Object.entries(labels || {});
  for (const [id, v] of pairs) { const t = h.get(String(id).trim().toLowerCase()); if (t && text(v)) t.set(cut(text(v).replace(/\s+/g, " "), 45)); else ignored.push(String(id)); }
  const before = spec.diagrams.map(g => g.messages && [...g.messages]), drop = new Set(list(remove).map(x => String(x).trim().toLowerCase()));
  spec.diagrams.forEach((g, i) => {
    const gone = it => { const k = `${i + 1}.${it.id}`.toLowerCase(); return drop.has(k) && drop.delete(k); };
    if (g.messages) {
      const boxes = new Set([...drop].filter(k => k.startsWith(`${i + 1}.f`) && h.has(k) && drop.delete(k)).map(k => h.get(k).frame)); // 상자만 빼고 메시지는 남김
      const keep = g.messages.map((m, k) => !drop.delete(`${i + 1}.m${k + 1}`)); g.messages = g.messages.filter((m, k) => keep[k]); if (g.frames) g.frames = renumber(g.frames.filter(x => !boxes.has(x)), keep);
      const used = new Set(g.messages.flatMap(m => [m.from, m.to])); g.participants = g.participants.filter(p => used.has(p.id));
    } else if (g.type === "usecase") {
      if (drop.delete(`${i + 1}.boundary`)) delete g.boundary;
      g.usecases = g.usecases.filter(u => !gone(u)); const ids = new Set([...g.usecases, ...g.actors].map(x => x.id)); g.links = g.links.filter(l => ids.has(l.from) && ids.has(l.to));
      g.actors = g.actors.filter(a => g.links.some(l => l.from === a.id || l.to === a.id));
    } else if (g.type === "class") { g.classes = g.classes.filter(c => !gone(c)); const ids = new Set(g.classes.map(c => c.id)); g.relations = g.relations.filter(r => ids.has(r.from) && ids.has(r.to)); }
  });
  // 번호 "2.A1" 을 다이어그램과 항목으로 나눕니다. 메시지는 뺀 것이 있으면 번호를 다시 셉니다.
  const locate = v => {
    const k = /^\s*(\d+)(?:\.(\S+))?\s*$/.exec(String(v ?? "")), g = k && spec.diagrams[k[1] - 1]; if (!g) return null; if (!k[2]) return { g };
    const id = k[2].toLowerCase(), m = /^m(\d+)$/.exec(id); if (m && g.messages) { const at = g.messages.indexOf(before[k[1] - 1][m[1] - 1]); return at < 0 ? null : { g, id: `m${at + 1}` }; }
    const it = [g.nodes, g.classes, g.usecases, g.actors, g.participants].flatMap(l => l || []).find(x => x.id.toLowerCase() === id); return it ? { g, id: it.id, it } : null;
  };
  const items = v => { if (typeof v === "string") { try { v = JSON.parse(v); } catch { return []; } } return Array.isArray(v) ? v.filter(x => x && typeof x === "object") : []; };
  for (const n of items(notes)) { const t = locate(n.target || n.id || "1"); if (t && text(n.text)) (t.g.notes ||= []).push({ ...(t.id ? { target: t.id } : {}), text: cut(text(n.text), 300) }); else ignored.push(`메모 ${n.target || n.id || ""}`.trim()); }
  for (const l of items(lanes)) for (const v of list(l.items)) {
    const t = locate(v); if (!t || t.g.type !== "activity" || !t.it || !text(l.name)) { ignored.push(`레인 ${v}`); continue; }
    t.g.lanes ||= []; let lane = t.g.lanes.find(x => x.name === text(l.name)); if (!lane) t.g.lanes.push((lane = { id: `L${t.g.lanes.length + 1}`, name: cut(text(l.name), 30) })); t.it.lane = lane.id;
    if (l.direction === "horizontal") t.g.lane_direction = "horizontal";
  }
  // 레인이 빠진 작업을 앞 작업의 레인에 넣으면 담당자가 틀린 그림이 되므로 알려 줍니다. 분기는 앞 작업을 따라가도 됩니다.
  const missing = spec.diagrams.flatMap((g, i) => (g.lanes ? g.nodes.filter(n => n.kind === "action" && !n.lane).map(n => `${i + 1}.${n.id} ${n.name}`) : []));
  return { spec, ignored: [...ignored, ...drop], missing };
}

const HOW = {
  usecase: "유스케이스는 '주문을 취소한다' 같은 사용자 목표로, 액터는 역할 이름으로", sequence: "조건과 반복(f 번호)은 '선결제 주문'처럼 뜻이 통하는 말로. 그림에서 alt·opt·loop 상자가 됨(함수 이름은 바꿀 수 없음)", collaboration: "협력은 액터만 역할 이름으로(함수 이름은 바꿀 수 없음)",
  activity: "작업은 '재고를 차감한다', 분기는 '선결제 주문인가?', 예외는 '예외: 주문 항목 없음'처럼", class: "클래스는 코드의 이름을 그대로 쓰므로 바꿀 것이 없음"
};
// 초안을 AI 에게 돌려줄 때의 문구. 정의(JSON) 대신 번호와 이름만 보여 줍니다.
function report(r, id) {
  const h = handles(r.spec), out = [`초안 ${id} 을 만들었습니다. 아직 그리지 않았습니다.`, summary(r), ""];
  r.spec.diagrams.forEach((g, i) => {
    const n = i + 1, who = new Map((g.participants || []).map(p => [p.id, p.name])); out.push(`[${n}] ${g.name}`);
    if (g.messages) {
      for (const t of h.values()) if (t.kind === "액터" && t.id.startsWith(`${n}.`)) out.push(`  ${t.id} 액터: ${t.get()}`);
      g.messages.forEach((m, k) => out.push(`  ${n}.m${k + 1} ${who.get(m.from)} → ${who.get(m.to)}: ${m.type === "return" ? "응답 " : ""}${m.text}`));
      for (const t of h.values()) if (t.frame && t.id.startsWith(`${n}.`)) out.push(`  ${t.id} ${t.kind}(${t.frame.type}) m${t.operand.first}~m${t.operand.last}: ${t.get()}`);
    } else if (g.type === "class") out.push(`  ${g.classes.map(c => `${n}.${c.id} ${c.name}`).join(", ")}`);
    else for (const t of h.values()) if (t.kind !== "제목" && t.id.startsWith(`${n}.`)) out.push(`  ${t.id} ${t.kind}: ${t.get()}`);
  });
  const sample = [...h.values()].find(t => !["제목", "시스템 경계"].includes(t.kind)) || [...h.values()][0];
  out.push("", `다음 단계: staruml_draw 를 draft_id="${id}" 로 부르면 StarUML 에 그려집니다. 이름이 코드 그대로인 항목은 labels 에 번호와 새 이름만 넣어 읽기 쉽게 바꾸세요. 예: labels={"${sample.id}": "새 이름"}`,
    ...[...new Set(r.spec.diagrams.map(g => g.type))].map(t => `- ${HOW[t]}`), "- 필요 없는 항목은 remove 에 번호를 넣어 뺍니다. 예: remove=[\"1.m3\"]",
    ...(r.spec.diagrams.some(g => g.type === "activity") ? ["- 활동은 lanes 로 담당자별 스윔레인을 만들 수 있습니다. 사용자가 담당자나 시스템별로 나눠 달라고 할 때 쓰세요."] : []), "- 설명이 필요한 곳에는 notes 로 메모를 붙입니다.", "- .uml 파일을 직접 만들지 마세요. StarUML 에서 열리지 않거나 망가집니다.");
  return out.join("\n");
}

module.exports = { DEEP, draft, report, refine, summary, describe };
