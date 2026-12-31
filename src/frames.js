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

// frames 없이 메시지의 branch, loop 만 있는 정의에서는 호출이 끝나는 곳까지를 상자로 봅니다.
function infer(messages) {
  const paths = messages.map(() => []); let no = 0;
  messages.forEach((m, i) => {
    let end = i;
    if (m.from !== m.to && m.type !== "return") for (let j = i + 1; j < messages.length; j++) { const n = messages[j]; if (n.from === m.from) break; end = j; if (n.type === "return" && n.from === m.to && n.to === m.from) break; }
    for (const [kind, text] of [["loop", m.loop], ["opt", m.branch]]) {
      if (!text || paths[i].some(p => p.kind === kind && p.text === text)) continue;
      const d = paths[i].length, before = i ? paths[i - 1] : [], prev = before[d], beside = prev && prev.kind === kind && paths[i].every((p, k) => p.key === before[k].key) ? prev : null, other = kind === "opt" && isOther(text);
      const it = beside && beside.text === text ? beside : { kind, text, other, key: beside && other ? beside.key : ++no, op: ++no };
      for (let j = i; j <= end; j++) paths[j].push(it);
    }
  });
  return build(paths);
}
// 바깥 상자가 먼저 오도록 정리합니다.
const span = f => [f.operands[0].first, f.operands.at(-1).last];
function framesOf(g) {
  const list = Array.isArray(g.frames) ? g.frames : infer(g.messages);
  return list.map((f, i) => ({ f, i, s: span(f) })).sort((a, b) => a.s[0] - b.s[0] || b.s[1] - a.s[1] || a.i - b.i).map(x => x.f);
}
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

module.exports = { build, infer, framesOf, renumber, skeleton, span, xml: { guid, attr, ref, obj, box, label } };
