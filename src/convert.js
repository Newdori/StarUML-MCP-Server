"use strict";
// StarUML 5 의 자동화 기능에 만드는 함수가 없는 도형을 넣습니다.
// 엔진이 비슷한 도형으로 먼저 그린 모델을 StarUML 이 내보낸 조각(.mfg)으로 받아, 도형의 종류만 바꾸거나 항목을 끼워 넣습니다.
// 바꾼 조각은 엔진이 StarUML 의 가져오기로 다시 읽습니다. .uml 파일을 직접 만들지는 않습니다.
const { xml: { guid, attr, ref, obj, box } } = require("./frames");

const STATE = { object: "UMLObjectFlowState", send: "UMLSignalSendState", receive: "UMLSignalAcceptState" };
const wires = g => (g.relations || []).filter(r => r.type === "connector");
const needs = g => (g.type === "usecase" ? Boolean(g.boundary) : g.type === "activity" ? Boolean(g.across) || g.nodes.some(n => STATE[n.kind] || n.kind === "flowend") : g.type === "state" ? g.states.some(s => s.kind === "flowend") : g.type === "collaboration" ? Boolean(g.outline)
  : g.classes || g.elements ? (g.classes || g.elements).some(c => c.kind === "artifact" || (c.ports || []).length || (c.parts || []).length) : false);

const esc = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
class Fragment {
  constructor(text) { this.text = text; }
  // guid 를 가진 항목의 시작 태그 위치와 닫는 태그 위치
  find(id) {
    const at = this.text.indexOf(` guid="${id}">`); if (at < 0) throw new Error("모델 조각에 없는 항목입니다.");
    const start = this.text.lastIndexOf("<XPD:OBJ ", at), re = /<XPD:OBJ |<\/XPD:OBJ>/g; re.lastIndex = at; let depth = 1, m;
    while ((m = re.exec(this.text))) { depth += m[0][1] === "/" ? -1 : 1; if (!depth) return { start, head: this.text.indexOf(">", at) + 1, end: m.index }; }
    throw new Error("모델 조각이 올바르지 않습니다.");
  }
  type(id, from, to) {
    const { start, head } = this.find(id), tag = this.text.slice(start, head); if (!tag.includes(` type="${from}"`)) throw new Error(`${from} 이 아닙니다.`);
    this.text = this.text.slice(0, start) + tag.replace(` type="${from}"`, ` type="${to}"`) + this.text.slice(head);
  }
  body(id, fn) { const { head, end } = this.find(id); this.text = this.text.slice(0, head) + fn(this.text.slice(head, end)) + this.text.slice(end); }
  append(id, lines) { this.body(id, b => b + lines.join("\r\n") + "\r\n"); }
  // 목록 항목 추가. 이미 있으면 뒤에 붙입니다.
  push(id, name, items) {
    if (!items.length) return;
    this.body(id, b => {
      const own = depth0(b, `<XPD:ATTR name="#${name}" type="integer">`); let n = 0;
      if (own >= 0) { const m = />(\d+)</.exec(b.slice(own)); n = Number(m[1]); b = b.slice(0, own) + b.slice(own).replace(/>\d+</, `>${n + items.length}<`); }
      const lines = items.flatMap((make, i) => make(`${name}[${n + i}]`)).join("\r\n") + "\r\n"; if (!n && own < 0) return `${b}${attr(`#${name}`, "integer", items.length)}\r\n${lines}`;
      let at = own + b.slice(own).indexOf("\n") + 1; const re = /<XPD:OBJ |<\/XPD:OBJ>|<XPD:REF name="/g; // 같은 목록의 마지막 항목 뒤
      for (let k = 0; k < n; k++) { re.lastIndex = at; const m = re.exec(b); if (m[0].startsWith("<XPD:REF")) { at = b.indexOf("\n", m.index) + 1; continue; } let d = 1, q; while (d && (q = re.exec(b))) if (!q[0].startsWith("<XPD:REF")) d += q[0][1] === "/" ? -1 : 1; at = b.indexOf("\n", q.index) + 1; }
      return b.slice(0, at) + lines + b.slice(at);
    });
  }
}
function depth0(b, tag) { // 안쪽 항목이 아닌 이 항목의 속성 위치
  const re = /<XPD:OBJ |<\/XPD:OBJ>/g; let depth = 0, from = 0, m;
  do { m = re.exec(b); if (!depth) { const at = b.slice(from, m ? m.index : b.length).indexOf(tag); if (at >= 0) return from + at; } if (m) { depth += m[0][1] === "/" ? -1 : 1; from = m.index; } } while (m);
  return -1;
}

const real = (n, v) => attr(n, "real", v);
// 글자는 기준점에서 잰 각도와 거리로 놓습니다.
const around = ([dx, dy]) => [real("Alpha", Math.atan2(-dy, dx)), real("Distance", Math.hypot(dx, dy))];
const text = (name, type, value, at) => obj(name, type, guid(), [...(at ? around(at) : []), ...(value ? [attr("Text", "string", value)] : [])]);

// refs: 엔진이 적어 준 "다이어그램번호.항목" → guid. v=도형, m=모델
function convert(source, diagrams, refs) {
  const F = new Fragment(source), id = k => { if (!refs.has(k)) throw new Error(`항목 번호가 없습니다: ${k}`); return refs.get(k); };
  const ports = new Map(), done = new Set(); // 같은 클래스를 두 장에 그려도 포트 모델은 하나
  diagrams.forEach((g, i) => {
    if (!needs(g)) return;
    if (g.type === "usecase") {
      F.type(id(`${i}.v.@boundary`), "UMLTextView", "UMLSystemBoundaryView");
      F.body(id(`${i}.v.@boundary`), b => b.replace(/<XPD:ATTR name="Text"[^>]*>[^]*?<\/XPD:ATTR>/, () => `<XPD:ATTR name="Caption" type="string">${esc(g.boundary.name)}</XPD:ATTR>`));
    }
    if (g.type === "activity") {
      for (const n of g.nodes) { const [from, to] = STATE[n.kind] ? ["UMLActionState", STATE[n.kind]] : n.kind === "flowend" ? ["UMLFinalState", "UMLFlowFinalState"] : []; if (from) { F.type(id(`${i}.m.${n.id}`), from, to); F.type(id(`${i}.v.${n.id}`), `${from}View`, `${to}View`); } }
      if (g.across) { // 세로 레인으로 그릴 때 StarUML 이 레인 높이를 늘리고 곧은 가로선을 옮겨 놓으므로 좌표도 다시 적습니다.
        g.lanes.forEach((l, k) => F.body(id(`${i}.v.@lane${k}`), b => b.replace(/(<XPD:ATTR name="Height" type="integer">)\d+(<[^\n]*\n)/, `$1${l.h}$2${attr("Direction", "UMLSwimlaneDirectionKind", "slkHorizontal")}\r\n`)));
        g.flows.forEach((f, k) => { if (f.points.length > 1 && refs.has(`${i}.v.@flow${k}`)) F.body(id(`${i}.v.@flow${k}`), b => b.replace(/(<XPD:ATTR name="Points" type="Points">)[^<]*/, `$1${f.points.map(p => p.join(",")).join(";")}`)); });
      }
    }
    if (g.type === "state") for (const n of g.states) if (n.kind === "flowend") { F.type(id(`${i}.m.${n.id}`), "UMLFinalState", "UMLFlowFinalState"); F.type(id(`${i}.v.${n.id}`), "UMLFinalStateView", "UMLFlowFinalStateView"); }
    if (g.type === "collaboration") {
      const view = id(`${i}.v.@frame`), set = id(`${i}.m.@iis`), m = guid(); F.type(view, "UMLTextView", "UMLFrameView");
      F.body(view, b => b.replace(/<XPD:ATTR name="Text"[^>]*>[^]*?<\/XPD:ATTR>\r?\n/, "") + [ref("Model", m), ...text("NameLabel", "LabelView", g.frame), ...text("FrameTypeLabel", "LabelView", "sd")].join("\r\n") + "\r\n");
      F.push(set, "OwnedFrames", [n => obj(n, "UMLFrame", m, [attr("Name", "string", g.frame), attr("FrameKind", "string", "sd"), ref("InteractionInstanceSet", set), attr("#Views", "integer", 1), ref("Views[0]", view)])]);
    }
    for (const e of g.elements || []) if (e.kind === "artifact") { // 두 장에 함께 그린 것은 모델이 하나입니다.
      const m = id(`${i}.m.${e.id}`); if (!done.has(m)) { done.add(m); F.type(m, "UMLSignal", "UMLArtifact"); } F.type(id(`${i}.v.${e.id}`), "UMLSignalView", "UMLArtifactView");
    }
    if (g.classes || g.elements) structure(F, g, i, id, ports);
  });
  return F.text;
}
function structure(F, g, i, id, known) {
  const at = new Map(), views = [], list = g.classes || g.elements, links = wires(g).map(r => ({ r, m: guid(), v: guid(), ends: [guid(), guid()] }));
  for (const c of list) {
    const model = id(`${i}.m.${c.id}`), holder = id(`${i}.v.${c.id}`), fresh = [];
    for (const p of c.ports || []) {
      const key = `${model}|${p.name}`, v = guid(), old = known.get(key), m = old || guid(), [cx, cy] = [p.x + 7, p.y + 7]; at.set(p.id, { m, v });
      if (old) F.push(m, "Views", [n => [ref(n, v)]]);
      else { known.set(key, m); fresh.push(n => obj(n, "UMLPort", m, [attr("Name", "string", p.name), ref("Owner", model), attr("#Views", "integer", 1), ref("Views[0]", v)])); }
      views.push(n => obj(n, "UMLPortView", v, [...box(p.x, p.y, p.w, p.h), ref("Model", m), ref("ContainerView", holder), ...text("NameLabel", "NodeLabelView", p.name, [p.nameAt[0] - cx, p.nameAt[1] - cy]), ...text("StereotypeLabel", "NodeLabelView"), ...text("PropertyLabel", "NodeLabelView")]));
    }
    F.push(model, "OwnedPorts", fresh);
    for (const p of c.parts || []) {
      const m = id(`${i}.m.${p.id}`), v = guid(); at.set(p.id, { m, v }); F.push(m, "Views", [n => [ref(n, v)]]);
      views.push(n => obj(n, "UMLPartView", v, [...box(p.x, p.y, p.w, p.h), ref("Model", m), ref("ContainerView", holder), ...obj("NameCompartment", "UMLNameCompartmentView", guid(), [...text("NameLabel", "LabelView", p.text), ...text("StereotypeLabel", "LabelView"), ...text("PropertyLabel", "LabelView")])]));
    }
  }
  for (const { r, m, v, ends } of links) {
    const a = at.get(r.from), b = at.get(r.to), owner = list.find(c => [...(c.ports || []), ...(c.parts || [])].some(p => p.id === r.from));
    F.push(id(`${i}.m.${owner.id}`), "OwnedConnectors", [n => obj(n, "UMLConnector", m, [...(r.label ? [attr("Name", "string", r.label)] : []), ref("Owner", id(`${i}.m.${owner.id}`)), attr("#Views", "integer", 1), ref("Views[0]", v), attr("#Ends", "integer", 2), ...[a, b].flatMap((e, k) => obj(`Ends[${k}]`, "UMLConnectorEnd", ends[k], [ref("Connector", m), ref("Role", e.m)]))])]);
    [a, b].forEach((e, k) => F.push(e.m, "ConnectorEnds", [n => [ref(n, ends[k])]]));
    const mid = middleOf(r.points);
    views.push(n => obj(n, "UMLConnectorView", v, [attr("LineColor", "string", "clMaroon"), attr("FillColor", "string", "$00B9FFFF"), attr("Points", "Points", r.points.map(p => p.join(",")).join(";")), ref("Model", m), ref("Head", b.v), ref("Tail", a.v),
      ...text("NameLabel", "EdgeLabelView", r.label, r.label && r.labelAt ? mid(r.labelAt) : null), ...["StereotypeLabel", "PropertyLabel", "HeadRoleNameLabel", "TailRoleNameLabel", "HeadMultiplicityLabel", "TailMultiplicityLabel"].flatMap(k => text(k, "EdgeLabelView"))]));
  }
  F.push(id(`${i}.v.@diagram`), "OwnedViews", views);
}
// 선의 이름은 가운데 구간에서, 그 구간이 향하는 쪽을 0 도로 하여 잽니다.
function middleOf(pts) {
  const k = Math.floor((pts.length - 1) / 2), p = pts[k], q = pts[k + 1] || p, c = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], a = Math.atan2(q[1] - p[1], q[0] - p[0]);
  return at => { const dx = at[0] - c[0], dy = at[1] - c[1]; return [dx * Math.cos(a) + dy * Math.sin(a), -dx * Math.sin(a) + dy * Math.cos(a)]; };
}

module.exports = { convert, needs, Fragment };
