"use strict";
// 시퀀스의 조건·반복 상자(alt, opt, loop).
// StarUML 5 의 자동화 기능에는 상자를 만드는 함수가 없습니다. 그래서 상자만 든 모델 조각을 만들어 StarUML 의 가져오기로 읽게 하고, 그 위에 메시지를 그립니다.
const crypto = require("crypto");
const OTHER = "그 외", isOther = s => /^(else|그 외|아니면|그렇지 않으면)$/i.test(String(s).trim());

// paths[i]: i 번째 메시지를 감싸는 조건과 반복. 바깥부터 [{ kind: "opt"|"loop", text, key: 상자, op: 갈래 }]
function build(paths) {
  const frames = [], open = [];
  paths.forEach((path, i) => {
    let d = 0;
    while (d < open.length && d < path.length && open[d].key === path[d].key) {
      if (open[d].op === path[d].op) { d++; continue; }
      open.length = d + 1; open[d].op = path[d].op; open[d].frame.operands.push({ guard: path[d].other ? OTHER : path[d].text, first: i + 1, last: i + 1 }); d++; break;
    }
    open.length = d;
    for (const p of path.slice(d)) { const frame = { type: p.kind, operands: [{ guard: p.text, first: i + 1, last: i + 1 }] }; frames.push(frame); open.push({ key: p.key, op: p.op, frame }); }
    for (const o of open) o.frame.operands.at(-1).last = i + 1;
  });
  for (const f of frames) if (f.operands.length > 1) f.type = "alt";
  return frames;
}

const span = f => [f.operands[0].first, f.operands.at(-1).last];
// 호출 단계(project.trace 의 steps)를 감싸는 조건과 반복. 안쪽 호출은 바깥 호출의 것을 물려받습니다.
function pather(fit = x => x) {
  const seen = new Map();
  return function pathOf(s) { if (!seen.has(s)) { const id = s.parent ? s.parent.id : ""; seen.set(s, [...(s.parent ? pathOf(s.parent) : []), ...s.guards.map(k => ({ kind: k.kind, text: fit(k.text), raw: k.raw || k.text, py: k.py, prior: (k.prior || []).map(p => ({ ...p, op: `${id}:${p.at}` })), other: k.other, key: `${id}:${k.chain}`, op: `${id}:${k.at}` }))]); } return seen.get(s); };
}
// 바깥 상자가 먼저 오도록 정리합니다. 범위가 같으면 먼저 적은 것이 바깥입니다.
const outerFirst = list => list.map((f, i) => ({ f, i, s: span(f) })).sort((a, b) => a.s[0] - b.s[0] || b.s[1] - a.s[1] || a.i - b.i).map(x => x.f);

// ── branch, loop 로 적은 정의 ──────────────────────────────────────────
// 메시지마다 조건을 적은 글에는 어느 것이 같은 if 의 갈래인지가 없습니다. 확실한 것만 묶고, 나머지는 doubts 로 알립니다.
const AND = " 이고 ", str = v => (typeof v === "string" ? v.trim() : "");
const isNot = (s, t) => s === `not (${t})`; // 3.1.0 이 else 를 적던 방식
const subject = s => (/^([^=!<>]+) = [^=]/.exec(s) || [])[1]; // switch 의 갈래: "결제수단 = 카드"
const isRest = s => isOther(s) || / = 그 외$/.test(s);
// 메시지마다 그 호출이 끝나는 곳. 안쪽 호출은 바깥 호출을 넘지 않습니다.
function reaches(messages) {
  const to = [];
  messages.forEach((m, i) => {
    let end = i; const limit = to.reduce((v, e) => (e >= i ? Math.min(v, e) : v), messages.length - 1);
    if (m.from !== m.to && m.type !== "return") for (let j = i + 1; j <= limit; j++) { const n = messages[j]; if (n.from === m.from) break; end = j; if (n.type === "return" && n.from === m.to && n.to === m.from) break; }
    to.push(end);
  });
  return to;
}
// merge: 갈래인지 모호한 것도 한 상자로 묶음. optFirst: 범위가 같은 조건과 반복에서 조건을 바깥으로
function read(messages, { merge = false, optFirst = false } = {}) {
  const to = reaches(messages), loops = [], opts = [], doubts = [], caller = s => messages[s.from].from;
  const cover = (list, i, text, parent) => { // 앞의 같은 조건에 이어지면 늘리고, 아니면 새로 만듭니다.
    let s = list.find(x => x.text === text && x.parent === parent && x.from <= i && i <= x.to) || list.find(x => x.text === text && x.parent === parent && x.to === i - 1 && caller(x) === messages[i].from);
    if (!s) list.push(s = { text, parent, from: i, to: i });
    s.to = Math.max(s.to, to[i]); return s;
  };
  messages.forEach((m, i) => { if (str(m.loop)) cover(loops, i, str(m.loop), null); });
  messages.forEach((m, i) => { let parent = null; if (str(m.branch)) for (const x of str(m.branch).split(AND)) parent = cover(opts, i, x.trim(), parent); });
  // 반복의 경계에 걸친 조건은 경계에서 나눕니다.
  for (let i = 0; i < opts.length; i++) for (const l of loops) {
    const s = opts[i], cut = s.from < l.from && l.from <= s.to && s.to < l.to ? l.from : l.from < s.from && s.from <= l.to && l.to < s.to ? l.to + 1 : 0;
    if (!cut) continue;
    const rest = { ...s, from: cut }; s.to = cut - 1; opts.push(rest); for (const c of opts) if (c.parent === s && c.from >= cut) c.parent = rest;
  }
  const around = s => loops.filter(l => l.from <= s.from && s.to <= l.to && l.to - l.from > s.to - s.from), units = [];
  opts.sort((x, y) => x.from - y.from || y.to - x.to);
  for (const q of opts) {
    const u = units.find(v => { const p = v.ops.at(-1); return p.to === q.from - 1 && p.parent === q.parent && caller(p) === caller(q) && String(around(p).map(l => loops.indexOf(l))) === String(around(q).map(l => loops.indexOf(l))); }), p = u && u.ops.at(-1);
    const end = isRest(q.text) || (p && isNot(q.text, p.text)), sure = u && !u.closed && (isOther(q.text) || isNot(q.text, p.text) || (subject(q.text) && subject(q.text) === subject(p.text)));
    if (isOther(q.text) && (!u || u.closed)) doubts.push({ kind: "alone", first: q.from + 1, last: q.to + 1, texts: [q.text] });
    if (sure) { u.ops.push(q); if (end) u.closed = true; const d = u.doubt; if (d) { d.last = q.to + 1; d.texts.push(q.text); } continue; }
    if (u && !u.closed) {
      const d = u.doubt || { kind: "chain", first: u.ops[0].from + 1, texts: u.ops.map(o => o.text) }; if (!u.doubt) doubts.push(d); d.last = q.to + 1; d.texts.push(q.text);
      if (merge) { u.ops.push(q); u.doubt = d; if (end) u.closed = true; } else units.push({ ops: [q], doubt: d, closed: false });
    } else units.push({ ops: [q], closed: isOther(q.text) });
  }
  for (const l of loops) for (const u of units) if (u.ops.length === 1 && u.ops[0].from === l.from && u.ops[0].to === l.to) doubts.push({ kind: "order", first: l.from + 1, last: l.to + 1, texts: [u.ops[0].text, l.text] });
  const each = loops.map(l => ({ type: "loop", operands: [{ guard: l.text, first: l.from + 1, last: l.to + 1 }] }));
  const when = units.map(u => ({ type: u.ops.length > 1 ? "alt" : "opt", operands: u.ops.map((o, k) => ({ guard: k && (isOther(o.text) || isNot(o.text, u.ops[k - 1].text)) ? OTHER : o.text, first: o.from + 1, last: o.to + 1 })) }));
  return { frames: outerFirst(optFirst ? [...when, ...each] : [...each, ...when]), doubts };
}
const infer = messages => read(messages).frames;
// 갈래인지, 어느 쪽이 바깥인지 알 수 없는 곳을 고칠 방법과 함께 글로 돌려줍니다.
function unclear(messages) {
  const { frames, doubts } = read(messages); if (!doubts.length) return [];
  const at = d => (d.first === d.last ? `메시지 ${d.first}` : `메시지 ${d.first}~${d.last}`), list = d => d.texts.map(t => `'${t}'`).join(", "), json = f => `"frames": ${JSON.stringify(f)}`, has = k => doubts.some(d => d.kind === k);
  const say = { chain: d => `${at(d)} 의 조건 ${list(d)} 이 한 번에 하나만 실행되는 갈래인지, 서로 무관한 조건인지 알 수 없습니다.`, order: d => `${at(d)} 의 조건 '${d.texts[0]}' 과 반복 '${d.texts[1]}' 가운데 어느 쪽이 바깥인지 알 수 없습니다.`, alone: d => `${at(d)} 의 ${list(d)} 가 어느 조건의 나머지인지 알 수 없습니다. 바로 앞 메시지에 조건이 빠졌는지 확인하세요.` };
  const ways = [...(has("chain") ? [`하나만 실행되는 갈래면 ${json(read(messages, { merge: true }).frames)}`, `서로 무관하면 ${json(frames)}`] : []), ...(has("order") ? [`${has("chain") ? "반복이 안쪽이면 두 상자의 순서를 바꿉니다" : `반복이 바깥이면 ${json(frames)}`}`, ...(has("chain") ? [] : [`조건이 바깥이면 ${json(read(messages, { optFirst: true }).frames)}`])] : [])];
  return [...doubts.map(d => say[d.kind](d)), `메시지의 branch 와 loop 를 모두 지우고 frames 로 적으세요. ${ways.length ? ways.join(" / ") : "여러 갈래는 alt 하나의 operands 에, else 는 '그 외' 로 마지막에 적습니다"}. 앞에 적은 상자가 바깥입니다.`];
}
// frames 가 있으면 branch 와 loop 는 그려지지 않습니다. 상자에 없는 것을 찾아 돌려줍니다.
function dropped(g) {
  const to = reaches(g.messages), same = (guard, t) => str(guard) === t || (isOther(guard) && (isOther(t) || t.startsWith("not (")));
  return g.messages.flatMap((m, i) => [["opt", "branch"], ["loop", "loop"]].flatMap(([type, key]) => (str(m[key]) ? str(m[key]).split(type === "opt" ? AND : "\n") : []).filter(t => !g.frames.some(f => (f.type === "loop") === (type === "loop") && f.operands.some(o => o.first <= i + 1 && i + 1 <= o.last && same(o.guard, t.trim())))).map(t => ({ no: i + 1, key, text: t.trim(), frame: { type, operands: [{ guard: t.trim(), first: i + 1, last: to[i] + 1 }] } }))));
}
const framesOf = g => outerFirst(Array.isArray(g.frames) ? g.frames : infer(g.messages));
// 메시지를 뺀 뒤 번호를 맞춥니다. keep: 메시지마다 남기는지 여부
function renumber(frames, keep) {
  const at = []; let n = 0; keep.forEach((k, i) => { if (k) n++; at[i + 1] = { n, k }; });
  return frames.map(f => {
    const operands = f.operands.map(o => { const from = at[o.first].k ? at[o.first].n : at[o.first].n + 1, to = at[o.last].n; return { ...o, first: from, last: to }; }).filter(o => o.first <= o.last);
    return { ...f, type: f.type === "alt" && operands.length < 2 ? "opt" : f.type, operands };
  }).filter(f => f.operands.length > (["par", "strict", "seq"].includes(f.type) ? 1 : 0));
}

// ── 모델 조각 ──────────────────────────────────────────────────────────
const guid = () => Buffer.concat([crypto.randomBytes(16), Buffer.alloc(2)]).toString("base64");
const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/[\x00-\x1f]/g, " ");
const attr = (n, t, v) => `<XPD:ATTR name="${n}" type="${t}">${esc(v)}</XPD:ATTR>`, ref = (n, v) => `<XPD:REF name="${n}">${v}</XPD:REF>`;
const obj = (n, t, id, body) => [`<XPD:OBJ name="${n}" type="${t}" guid="${id}">`, ...body, "</XPD:OBJ>"];
const many = (n, items, one) => (items.length ? [attr(`#${n}`, "integer", items.length), ...items.flatMap((x, i) => one(x, `${n}[${i}]`))] : []);
const OP = { alt: "iokAlt", opt: "iokOpt", loop: "iokLoop", par: "iokPar", break: "iokBreak", critical: "iokRegion", neg: "iokNeg", strict: "iokStrict", seq: "iokSeq", assert: "iokAssert", ignore: "iokIgnore", consider: "iokConsider" };
const label = (n, text) => obj(n, "LabelView", guid(), text ? [attr("Text", "string", text)] : []);
const box = (x, y, w, h) => [attr("LineColor", "string", "clMaroon"), attr("FillColor", "string", "$00B9FFFF"), attr("Left", "integer", x), attr("Top", "integer", y), attr("Width", "integer", w), attr("Height", "integer", h)];

// g: 배치가 끝난 시퀀스. 태그 순서는 StarUML 이 읽는 순서와 같아야 합니다.
function skeleton(g) {
  const pkg = guid(), cls = guid(), cis = guid(), iis = guid(), dgm = guid(), view = guid();
  const F = g.frames.map(f => ({ ...f, id: guid(), view: guid(), operands: f.operands.map(o => ({ ...o, id: guid(), view: guid() })) }));
  const sd = g.outline ? { id: guid(), view: guid(), ...g.outline } : null;
  const outline = n => obj(n, "UMLFrameView", sd.view, [...box(sd.x, sd.y, sd.w, sd.h), ref("Model", sd.id), ...label("NameLabel", g.frame), ...label("FrameTypeLabel", "sd")]);
  const views = many("OwnedViews", sd ? [sd, ...F] : F, (f, n) => f === sd ? outline(n) : obj(n, "UMLCombinedFragmentView", f.view, [...box(f.x, f.y, f.w, f.h), ref("Model", f.id), ...label("NameLabel", ""), ...label("FrameTypeLabel", f.type),
    ...many("ContainedViews", f.operands, (o, k) => obj(k, "UMLInteractionOperandView", o.view, [...box(f.x, o.y, f.w, o.h), ref("Model", o.id), ref("ContainerView", f.view), ...label("GuardLabel", `[${o.guard}]`)]))]));
  const models = many("Fragments", F, (f, n) => obj(n, "UMLCombinedFragment", f.id, [attr("InteractionOperator", "UMLInteractionOperatorKind", OP[f.type]), ref("EnclosingInteractionInstanceSet", iis), attr("#Views", "integer", 1), ref("Views[0]", f.view),
    ...many("Operands", f.operands, (o, k) => obj(k, "UMLInteractionOperand", o.id, [attr("Guard", "string", o.guard), ref("CombinedFragment", f.id), attr("#Views", "integer", 1), ref("Views[0]", o.view)]))]));
  if (sd) models.push(...many("OwnedFrames", [sd], (_, n) => obj(n, "UMLFrame", sd.id, [attr("Name", "string", g.frame), attr("FrameKind", "string", "sd"), ref("InteractionInstanceSet", iis), attr("#Views", "integer", 1), ref("Views[0]", sd.view)])));
  return ['<?xml version="1.0" encoding="UTF-8"?>', '<XPD:MODELFRAGMENT xmlns:XPD="http://www.staruml.com" version="1">', "<XPD:HEADER>", "</XPD:HEADER>", "<XPD:BODY>",
    // 가져올 수 있는 것은 패키지뿐이라 한 겹 감쌉니다. 엔진이 안의 클래스만 옮기고 패키지는 지웁니다.
    ...obj("DocumentElement", "UMLPackage", pkg, [attr("Name", "string", "Frames"), ...many("OwnedElements", [0], (_, e) => obj(e, "UMLClass", cls, [attr("Name", "string", "Frames"), ref("Namespace", pkg), ...many("OwnedCollaborationInstanceSets", [0], (_, a) => obj(a, "UMLCollaborationInstanceSet", cis, [attr("Name", "string", "CollaborationInstanceSet1"), ref("RepresentedClassifier", cls),
      ...many("InteractionInstanceSets", [0], (_, b) => obj(b, "UMLInteractionInstanceSet", iis, [attr("Name", "string", "InteractionInstanceSet1"), ref("Context", cis),
        ...many("OwnedDiagrams", [0], (_, c) => obj(c, "UMLSequenceDiagram", dgm, [attr("Name", "string", "Diagram"), ref("DiagramOwner", iis), ...obj("DiagramView", "UMLSequenceDiagramView", view, [ref("Diagram", dgm), ...views])])), ...models]))]))]))]),
    "</XPD:BODY>", "</XPD:MODELFRAGMENT>", ""].join("\r\n");
}

module.exports = { build, reaches, pather, infer, unclear, dropped, framesOf, renumber, skeleton, span, xml: { guid, attr, ref, obj, box, label } };
