// StarUML 5.0.2 COM 자동화 엔진 (Windows Script Host용 JScript, ES3 문법)
// 직접 실행하지 않습니다. src/staruml.js 가 UTF-16 으로 바꿔 cscript 로 실행합니다.
//   cscript //nologo //E:jscript 엔진.js 입력.json 기록.txt
// 입력의 action: draw(기본) | swap(고친 모델 조각으로 바꿔 넣기) | export(열려 있는 다이어그램을 BMP로) | status
// 좌표와 라벨 위치는 src/layout.js 가 정해서 넘겨줍니다. 여기서는 그대로 그리기만 합니다.
// 기존 모델은 건드리지 않고 새 모델을 추가만 합니다.

var KIND = { call: 0, async: 0, request: 1, "return": 2, create: 3, destroy: 4 };
var VIS = { "public": 0, "protected": 1, "private": 2, "package": 3 };
var GRAY = "$00808080", BLUE = "$00FFF0DC", ROSE = "$00DCDCFF", PALE = "$00F0F0F0", WHITE = "$00FFFFFF"; // BGR 순서
var logs = [], failed = 0, app = null, refs = [], no = 0; // refs: 다이어그램 번호(no)와 항목 id 로 찾는 guid
function log(s) { logs.push(s); }
function why(e) {
  return (e.message || "설명 없음") + (e.number ? " (0x" + (e.number >>> 0).toString(16) + ")" : "");
}
function attempt(name, fn) {
  try { return fn(); } catch (e) { failed++; log("[실패] " + name + " : " + why(e)); return null; }
}
function bad(msg) { throw new Error(msg); }
function mark(kind, id, el) { refs.push(no + "." + kind + "." + id + "\t" + el.GetGuid()); }

function readUtf8(path) {
  var st = new ActiveXObject("ADODB.Stream");
  st.Type = 2; st.Charset = "utf-8"; st.Open();
  try { st.LoadFromFile(path); return st.ReadText(-1).replace(/^\uFEFF/, ""); }
  finally { st.Close(); }
}
function parseJson(text) {
  // JSON 데이터만 허용하고 코드가 섞여 있으면 거부합니다.
  var t = text.replace(/\\(?:["\\\/bfnrt]|u[0-9a-fA-F]{4})/g, "@")
    .replace(/"[^"\\\n\r]*"|true|false|null|-?\d+(?:\.\d*)?(?:[eE][+\-]?\d+)?/g, "]")
    .replace(/(?:^|:|,)(?:\s*\[)+/g, "");
  if (!/^[\],:{}\s]*$/.test(t)) { bad("JSON 형식이 올바르지 않습니다."); }
  return eval("(" + text + ")");
}

// ── 공통 ────────────────────────────────────────────────────────────────
function box(v, x, y, w, h) {
  v.Left = Math.round(x); v.Top = Math.round(y);
  if (w) { v.Width = Math.round(w); }
  if (h) { v.Height = Math.round(h); }
  return v;
}
function paint(v, fill, line) {
  attempt("색", function () { if (fill) { v.FillColor = fill; } if (line) { v.LineColor = line; } });
}
function route(v, pts, slant) { // 도형 안쪽에 있는 끝부분은 StarUML 이 잘라 줍니다. slant: 한 줄로 이어진 점을 합치지 않는 빗금선으로 둠
  if (!pts || pts.length < 2) { return; }
  var pt = v.Points, k; if (slant) { v.LineStyle = 1; }
  pt.BeginUpdate();
  try { pt.ClearPoints(); for (k = 0; k < pts.length; k++) { pt.AddPoint(pts[k][0], pts[k][1]); } }
  finally { pt.EndUpdate(); }
  if (slant) { return; }
  // 꺾은선은 직각선으로 지정해야 끝부분이 도형 가운데 쪽으로 기울지 않고 화살촉이 바로 섭니다.
  for (k = 1; k < pts.length; k++) { if (pts[k][0] !== pts[k - 1][0] && pts[k][1] !== pts[k - 1][1]) { return; } }
  attempt("선 모양", function () { v.LineStyle = 0; });
}
function reversed(pts) { return (pts || []).slice(0).reverse(); }

// 라벨은 선 위의 기준점에서 잰 각도와 거리로만 옮길 수 있어, 기준점과 방향을 재서 거꾸로 계산합니다.
// 다이어그램이 열려 있어야 값이 갱신되므로 모아 두었다가 연 다음에 처리합니다.
var pending = [], second = [], moves = []; // second: 화살표를 옮긴 다음에 옮길 글자, moves: 바깥 상태에 넣을 도형
function label(v, name, at, after) { if (at) { v[name].Alpha = 0; v[name].Distance = 0; (after ? second : pending).push({ v: v, name: name, at: at }); } }
function arrowAt(v, at) { v.Alpha = 0; v.Distance = 0; pending.push({ v: v, at: at }); }
function center(l) { return { x: l.Left + l.Width / 2, y: l.Top + l.Height / 2 }; }
function placeLabels(app) {
  var i, p, l, T = pending; pending = [];
  if (!T.length) { return; }
  // 속성을 바꿀 때마다 화면 전체를 다시 그려 느리므로 단계별로 한 번씩만 갱신합니다.
  function step(fn) {
    app.BeginUpdate();
    try { for (i = 0; i < T.length; i++) { p = T[i]; l = p.name ? p.v[p.name] : p.v; attempt("라벨 위치", fn); } } finally { app.EndUpdate(); }
  }
  step(function () { p.o = center(l); l.Distance = 100; });
  step(function () {
    var d = center(l), dx = d.x - p.o.x, dy = d.y - p.o.y, n = Math.sqrt(dx * dx + dy * dy);
    if (n < 1) { log("[안내] 라벨 위치를 재지 못했습니다: " + (p.name ? l.Text : "화살표")); return; }
    dx /= n; dy /= n;
    var tx = p.at[0] - p.o.x, ty = p.at[1] - p.o.y;
    l.Alpha = Math.atan2(tx * dy - ty * dx, tx * dx + ty * dy);
    l.Distance = Math.sqrt(tx * tx + ty * ty);
  });
  if (second.length) { pending = second; second = []; placeLabels(app); }
}
function moveInside() { // 바깥 상태 안에 넣기. 다이어그램이 열려 있어야 됩니다.
  var i, M = moves; moves = []; if (!M.length) { return; }
  app.BeginUpdate();
  try { for (i = 0; i < M.length; i++) { attempt("바깥 상태에 넣기", function () { M[i].v.MoveInto(M[i].to); }); } } finally { app.EndUpdate(); }
}

function note(el, it) {
  if (it.source || it.assumed) {
    attempt("근거 기록", function () { el.Documentation = it.source ? "근거: " + it.source : "추정: 소스 근거 없음"; });
  }
}
// StarUML은 한 모델 안에서 액터, 유즈케이스, 클래스 이름이 겹치는 것을 허용하지 않습니다.
// 같은 종류의 같은 이름은 하나를 함께 쓰고, 종류가 다르면 이름 뒤에 번호를 붙입니다.
var used = {}, inner = {}, links = {}; // inner: 컴포넌트와 배치의 항목. 클래스와 이름이 같을 수 있어 따로 둡니다.
function cleanName(s) { return String(s).replace(/::/g, "."); }
function shared(kind, name, create, space) {
  var base = cleanName(name), n = base, i = 2, hit; space = space || used;
  while ((hit = space["$" + n]) && hit.kind !== kind) { n = base + " (" + (i++) + ")"; }
  if (!hit) { hit = { kind: kind, m: create() }; hit.m.Name = n; space["$" + n] = hit; }
  return hit.m;
}

// ── 유스케이스 ──────────────────────────────────────────────────────────
function drawUseCase(f, model, g) {
  var el = {}, i, it, dgm = f.CreateUseCaseDiagram(model);
  dgm.Name = g.name;
  var dv = dgm.DiagramView;
  if (g.boundary) { // 시스템 경계는 만드는 함수가 없어 글자로 자리를 잡아 두고 나중에 바꿉니다.
    var bv = f.CreateTextView(dv); bv.Text = g.boundary.name; box(bv, g.boundary.x, g.boundary.y, g.boundary.w, g.boundary.h); paint(bv, WHITE); mark("v", "@boundary", bv);
  }
  for (i = 0; i < g.usecases.length; i++) {
    it = g.usecases[i];
    var pack = it.kind === "package", u = shared(it.kind || "usecase", it.name, function () { return pack ? f.CreatePackage(model) : f.CreateUseCase(model); }); note(u, it);
    el["$" + it.id] = { m: u, v: box(pack ? f.CreatePackageView(dv, u) : f.CreateUseCaseView(dv, u), it.x, it.y, it.w, it.h) };
  }
  for (i = 0; i < g.actors.length; i++) {
    it = g.actors[i];
    var a = shared("actor", it.name, function () { return f.CreateActor(model); }); note(a, it);
    var av = box(f.CreateActorView(dv, a), it.x, it.y);
    av.Left = Math.round(it.x + it.w / 2 - av.Width / 2);
    el["$" + it.id] = { m: a, v: av };
  }
  for (i = 0; i < g.links.length; i++) {
    attempt(g.name + " 관계 " + (i + 1), function () {
      var L = g.links[i], p = el["$" + L.from], q = el["$" + L.to], r, v;
      if (L.type === "association") { r = f.CreateAssociation(model, p.m, q.m); if (L.directed) { arrow(r, true); } v = f.CreateAssociationView(dv, r, p.v, q.v); route(v, L.points); }
      if (L.type === "dependency") { r = f.CreateDependency(model, p.m, q.m); v = f.CreateDependencyView(dv, r, p.v, q.v); route(v, L.points); }
      if (L.type === "include") { r = f.CreateInclude(model, p.m, q.m); v = f.CreateIncludeView(dv, r, p.v, q.v); route(v, L.points); }
      if (L.type === "extend") { r = f.CreateExtend(model, p.m, q.m); v = f.CreateExtendView(dv, r, q.v, p.v); route(v, reversed(L.points)); }
      if (L.type === "generalization") { r = f.CreateGeneralization(model, q.m, p.m); v = f.CreateGeneralizationView(dv, r, q.v, p.v); route(v, reversed(L.points)); }
      label(v, "StereotypeLabel", L.label); note(r, L);
    });
  }
  memos(f, dv, g, el);
  return dgm;
}
function arrow(r, on) { r.GetConnectionAt(0).IsNavigable = false; r.GetConnectionAt(1).IsNavigable = on; if (!on) { r.GetConnectionAt(0).IsNavigable = true; r.GetConnectionAt(1).IsNavigable = true; } }
// 메모와 연결선
function memos(f, dv, g, el) {
  for (var i = 0; g.notes && i < g.notes.length; i++) {
    attempt("메모 " + (i + 1), function () {
      var n = g.notes[i], v = f.CreateNoteView(dv), t = el["$" + n.target]; v.Text = n.text; box(v, n.x, n.y, n.w, n.h); if (t) { f.CreateNoteLinkView(dv, v, t.v); }
    });
  }
}

// ── 시퀀스 ──────────────────────────────────────────────────────────────
// 조건·반복 상자가 든 모델 조각을 가져옵니다. 실패하면 null 이고, 조건은 메시지 앞에 표시합니다.
function importFrames(model, file) {
  var i, n = model.GetOwnedElementCount(), box = null, c = null;
  try {
    app.ProjectManager.ImportModelFragment(model, file);
    box = model.GetOwnedElementAt(n); c = box.GetOwnedElementAt(0);
    c.RelocateTo(model); app.DeleteModel(box);
    if (model.GetOwnedElementCount() !== n + 1 || model.GetOwnedElementAt(n).GetClassName() !== "UMLClass") { throw new Error("가져온 내용이 올바르지 않습니다."); }
    return model.GetOwnedElementAt(n);
  } catch (e) {
    log("[안내] 조건·반복 상자를 만들지 못해 메시지 앞에 표시했습니다: " + why(e));
    for (i = model.GetOwnedElementCount() - 1; i >= n; i--) { try { app.DeleteModel(model.GetOwnedElementAt(i)); } catch (e1) { } }
    return null;
  }
}
function drawSequence(f, model, g) {
  var P = [], at = {}, i, j, m, Y = [], V = [];
  var title = g.name + " 시나리오", framed = g.skeleton ? importFrames(model, g.skeleton) : null, owner, cis, iis, dgm;
  if (framed) {
    owner = shared("class", title, function () { return framed; });
    if (owner !== framed) { j = 2; while (model.ContainsName(cleanName(title) + " (" + j + ")")) { j++; } framed.Name = cleanName(title) + " (" + j + ")"; }
    cis = framed.GetOwnedCollaborationInstanceSetAt(0); iis = cis.GetInteractionInstanceSetAt(0); dgm = iis.GetOwnedDiagramAt(0);
  } else {
    owner = shared("class", title, function () { return f.CreateClass(model); });
    cis = f.CreateCollaborationInstanceSet(owner); iis = f.CreateInteractionInstanceSet(cis); dgm = f.CreateSequenceDiagram(iis);
  }
  dgm.Name = g.name; dgm.MessageSignature = 1;
  var dv = dgm.DiagramView;
  for (i = 0; i < g.participants.length; i++) {
    var p = g.participants[i], o = f.CreateObject(cis);
    if (p.kind === "actor") { o.Name = ""; o.Classifier = shared("actor", p.name, function () { return f.CreateActor(model); }); }
    else { o.Name = cleanName(p.name); }
    at["$" + p.id] = i;
    if (p.role) { o.Documentation = p.role; }
    P[i] = { m: o, x: p.cx, v: box(f.CreateSeqObjectView(dv, o), p.cx - p.w / 2, 40, p.w, g.bottom - 40) };
  }
  for (i = 0; i < g.messages.length; i++) {
    Y[i] = g.messages[i].y;
    attempt(g.name + " 메시지 " + (i + 1), function () {
      var m = g.messages[i], a = at["$" + m.from], b = at["$" + m.to], x = P[a].x, y = m.y;
      var s = f.CreateStimulus(iis, P[a].m, P[b].m, KIND[m.type]);
      s.Name = cleanName(m.caption || m.text).replace(/\(\s*\)$/, "");
      note(s, m);
      if (m.caption && m.caption !== m.text) { attempt("근거 기록", function () { s.Documentation = "메서드: " + m.text + "\r\n" + s.Documentation; }); }
      if (m.args && !m.caption) { s.Arguments = m.args; }
      if (m.allArgs) { attempt("근거 기록", function () { s.Documentation = "인자: " + m.allArgs + "\r\n" + s.Documentation; }); }
      if (!framed && m.when) { s.Branch = m.when; }
      if (!framed && m.each) { s.Iteration = m.each; }
      if (m.type === "async") { attempt("비동기 표시", function () { s.Action.IsAsynchronous = true; }); }
      var v = f.CreateSeqStimulusView(dv, s, P[a].v, P[b].v);
      route(v, a === b ? [[x, y], [x + 30, y], [x + 30, y + 20], [x, y + 20]] : [[x, y], [P[b].x, y]]);
      label(v, "NameLabel", m.label); label(v, "StereotypeLabel", m.stereo);
      V[i] = v;
    });
  }
  // 활성 막대: 짝이 되는 응답까지, 응답이 없으면 안쪽 호출이 끝나는 곳까지 늘림
  for (i = 0; i < g.messages.length; i++) {
    m = g.messages[i];
    if (!V[i] || m.type === "request" || m.type === "return") { continue; }
    var top = Y[i] + (m.from === m.to ? 20 : 0), end = top + 28, depth = 0;
    if (m.from !== m.to) {
      var last = -1, closed = false;
      for (j = i + 1; j < g.messages.length; j++) {
        var n = g.messages[j];
        if (n.from === m.from && n.to === m.to && n.type !== "return" && n.type !== "request") { depth++; }
        if (n.from === m.to && n.to === m.from && n.type === "return") {
          if (depth === 0) { end = Math.max(end, Y[j] + 5); closed = true; break; }
          depth--;
        }
        if (last === -1 && n.from === m.from) { last = j - 1; }
      }
      if (last === -1) { last = g.messages.length - 1; }
      if (!closed && last > i) { end = Math.max(end, Y[last] + (g.messages[last].from === g.messages[last].to ? 51 : g.messages[last].type === "return" ? 9 : 31)); }
    }
    (function (view, h, no) {
      attempt("활성 막대 " + no, function () { view.Activation.Height = h; });
    })(V[i], end - top, i + 1);
  }
  memos(f, dv, g, {});
  return dgm;
}

// ── 활동 ────────────────────────────────────────────────────────────────
function drawActivity(f, model, g) {
  var ag = f.CreateActivityGraph(model), top = ag.Top, el = {}, i;
  ag.Name = cleanName(g.name);
  var dgm = f.CreateActivityDiagram(ag); dgm.Name = g.name;
  var dv = dgm.DiagramView, lanes = [];
  for (i = 0; g.lanes && i < g.lanes.length; i++) {
    var part = f.CreatePartition(ag), lv; part.Name = cleanName(g.lanes[i].name); lv = f.CreateSwimlaneView(dv, part);
    box(lv, g.lanes[i].x, g.lanes[i].y, g.lanes[i].w, g.lanes[i].h); mark("v", "@lane" + i, lv); lanes[i] = part;
  }
  for (i = 0; i < g.nodes.length; i++) {
    var n = g.nodes[i], m, v;
    // object, send, receive, flowend 는 만드는 함수가 없어 비슷한 도형으로 그리고 나중에 종류를 바꿉니다.
    if (n.kind === "action" || n.kind === "object" || n.kind === "send" || n.kind === "receive") {
      m = f.CreateActionState(top); m.Name = cleanName(n.name); v = f.CreateActionStateView(dv, m);
      if (/^예외/.test(n.name)) { paint(v, ROSE); }
    } else if (n.kind === "sub") {
      m = f.CreateSubactivityState(top); m.Name = cleanName(n.name); v = f.CreateSubactivityStateView(dv, m);
    } else if (n.kind === "end" || n.kind === "flowend") {
      m = f.CreateFinalState(top); v = f.CreateFinalStateView(dv, m);
    } else {
      m = f.CreatePseudostate(top); m.PseudostateKind = n.kind === "start" ? 3 : n.kind === "fork" || n.kind === "join" ? 2 : 6; // pkInitial, pkSynchronization, pkDecision
      if (n.kind === "decision") { m.Name = cleanName(n.name); }
      v = f.CreatePseudostateView(dv, m);
    }
    box(v, n.x, n.y, n.w, n.h); note(m, n);
    // 크기가 고정된 도형도 가운데가 맞도록 다시 맞춤
    v.Left = Math.round(n.x + n.w / 2 - v.Width / 2); v.Top = Math.round(n.y + n.h / 2 - v.Height / 2);
    if (n.text) { // 이 버전은 판단 도형의 이름을 그리지 않아 글자를 옆에 따로 둡니다.
      attempt("조건 표시", function () { var t = f.CreateTextView(dv); t.Text = n.name; box(t, n.text.x, n.text.y, n.text.w, n.text.h); });
    }
    el["$" + n.id] = { m: m, v: v }; mark("m", n.id, m); mark("v", n.id, v);
    if (lanes.length) { inLane(lanes, g.lanes, n, m); }
  }
  for (i = 0; i < g.flows.length; i++) {
    attempt(g.name + " 흐름 " + (i + 1), function () {
      var L = g.flows[i], a = el["$" + L.from], b = el["$" + L.to], t = f.CreateTransition(ag, a.m, b.m);
      if (L.guard) { t.GuardCondition = L.guard; }
      var v = f.CreateTransitionView(dv, t, a.v, b.v); mark("v", "@flow" + i, v);
      route(v, L.points); label(v, "NameLabel", L.label);
    });
  }
  memos(f, dv, g, el);
  return dgm;
}
function inLane(lanes, boxes, n, m) { // 그림에서 가운데가 들어 있는 레인에 모델도 넣습니다.
  var k, b, x = n.x + n.w / 2, y = n.y + n.h / 2;
  for (k = 0; k < lanes.length; k++) { b = boxes[k]; if (x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h) { attempt("레인 소속", function () { lanes[k].AddContent(m); }); return; } }
}

// ── 클래스 ──────────────────────────────────────────────────────────────
function addMembers(f, m, c) {
  var k, j, list = c.kind === "enum" ? [] : c.attributes || []; // 열거형은 속성 대신 값을 가집니다.
  for (k = 0; c.kind === "enum" && c.literals && k < c.literals.length; k++) { f.CreateEnumerationLiteral(m).Name = c.literals[k]; }
  for (k = 0; k < list.length; k++) {
    var a = f.CreateAttribute(m); a.Name = list[k].name; a.TypeExpression = list[k].type || "";
    a.Visibility = VIS[list[k].visibility] || 0;
  }
  list = c.operations || [];
  for (k = 0; k < list.length; k++) {
    var o = f.CreateOperation(m), ps = list[k].params ? list[k].params.split(/\s*,\s*/) : [];
    o.Name = list[k].name; o.Visibility = VIS[list[k].visibility] || 0;
    for (j = 0; j < ps.length; j++) { var p = f.CreateParameter(o); p.Name = ps[j]; }
    if (list[k].returns) { var r = f.CreateParameter(o); r.DirectionKind = 3; r.TypeExpression = list[k].returns; } // pdkReturn
  }
}
var CLASSIFIER = { "class": "Class", module: "Class", "interface": "Interface", "enum": "Enumeration", signal: "Signal", exception: "Exception", subsystem: "Subsystem", "package": "Package", object: "Object" };
function findAttribute(m, p, f) {
  for (var i = 0; i < m.GetAttributeCount(); i++) { if (m.GetAttributeAt(i).Name === p.name) { return m.GetAttributeAt(i); } }
  var a = f.CreateAttribute(m); a.Name = p.name; a.TypeExpression = p.type || ""; a.Visibility = VIS["private"]; return a;
}
// 클래스, 컴포넌트, 배치의 관계. 클래스의 label 은 필드명이고, 나머지에서는 선 위의 설명입니다.
function relate(f, dv, model, g, el) {
  for (var i = 0; g.relations && i < g.relations.length; i++) {
    if (g.relations[i].type === "connector") { continue; } // 포트와 함께 나중에 넣습니다.
    attempt(g.name + " 관계 " + (i + 1), function () {
      var L = g.relations[i], a = el["$" + L.from], b = el["$" + L.to], v, named = g.type !== "class";
      // 상세형과 개략형을 함께 그릴 때 모델 관계가 두 번 생기지 않게 함
      var key = "$" + L.type + "|" + a.m.GetGuid() + "|" + b.m.GetGuid() + "|" + (L.label || ""), r = links[key], isNew = !r;
      if (L.type === "generalization") {
        if (isNew) { r = f.CreateGeneralization(model, b.m, a.m); }
        v = f.CreateGeneralizationView(dv, r, b.v, a.v); route(v, reversed(L.points));
      } else if (L.type === "realization") {
        if (isNew) { r = f.CreateRealization(model, a.m, b.m); }
        v = f.CreateRealizationView(dv, r, a.v, b.v); route(v, L.points);
      } else if (L.type === "dependency") {
        if (isNew) { r = f.CreateDependency(model, a.m, b.m); }
        v = f.CreateDependencyView(dv, r, a.v, b.v); route(v, L.points); if (!named) { paint(v, null, GRAY); }
      } else if (L.type === "link") {
        if (isNew) { r = f.CreateLink2(model, a.m, b.m); if (L.label) { r.Name = L.label; } }
        v = f.CreateLinkView(dv, r, a.v, b.v); route(v, L.points); label(v, "NameLabel", L.labelAt);
      } else {
        if (isNew) {
          r = f.CreateAssociation(model, a.m, b.m);
          var e0 = r.GetConnectionAt(0), e1 = r.GetConnectionAt(1);
          arrow(r, L.directed !== false);
          if (L.type !== "association") { e0.Aggregation = L.type === "composition" ? 2 : 1; }
          if (L.label && !named) { e1.Name = L.label; e1.Visibility = VIS[L.visibility || "private"]; }
          if (L.multiplicity) { e1.Multiplicity = L.multiplicity; }
        }
        v = f.CreateAssociationView(dv, r, a.v, b.v); route(v, L.points);
        if (!named) { label(v, "HeadRoleNameLabel", L.labelAt); } label(v, "HeadMultiplicityLabel", L.multAt);
        if (L.via) {
          var c = el["$" + L.via], name = c.m.Name, ac = r.AssociationClass || f.CreateAssociationClass(model, r, c.m);
          route(f.CreateAssociationClassView(dv, ac, v, c.v), L.viaPoints); if (c.m.Name !== name) { c.m.Name = name; }
        }
      }
      if (named && L.type !== "link" && L.label) { if (isNew) { r.Name = L.label; } label(v, "NameLabel", L.labelAt); }
      if (isNew) { links[key] = r; note(r, L); }
    });
  }
}
function drawClass(f, model, g) {
  var dgm = f.CreateClassDiagram(model), el = {}, i, brief = g.detail === "overview";
  dgm.Name = g.name;
  var dv = dgm.DiagramView; mark("v", "@diagram", dv);
  for (i = 0; i < g.classes.length; i++) {
    var c = g.classes[i], fresh = false, v, kind = CLASSIFIER[c.kind || "class"], plain = c.kind === "package" || c.kind === "object";
    var m = shared(plain ? c.kind : "class", c.name, function () { fresh = true; return c.kind === "object" ? f.CreateObject2(model) : f["Create" + kind](model); });
    if (fresh) {
      if (c.kind === "module") { attempt("스테레오타입", function () { m.SetStereotype("module"); }); }
      note(m, c);
      if (c.role) { m.Documentation = c.role + "\r\n" + m.Documentation; }
    }
    var info = used["$" + m.Name];
    if (!info.filled && (c.attributes || c.operations || c.literals)) { info.filled = true; addMembers(f, m, c); }
    v = f["Create" + kind + "View"](dv, m); mark("m", c.id, m); mark("v", c.id, v);
    for (var k = 0; c.parts && k < c.parts.length; k++) { mark("m", c.parts[k].id, findAttribute(m, c.parts[k], f)); }
    if (c.kind === "interface") { attempt("인터페이스 표시", function () { v.StereotypeDisplay = 0; }); paint(v, BLUE); }
    if (c.kind === "module") { paint(v, PALE); }
    if (!plain) { attempt("표시 수준", function () { // 내용이 없는 칸은 숨깁니다. 종류마다 있는 칸이 다릅니다.
      if (c.kind === "enum") { v.SuppressLiterals = brief || !(c.literals || []).length; } else if (c.kind !== "subsystem") { v.SuppressAttributes = brief || !(c.attributes || []).length; }
      v.SuppressOperations = brief || !(c.operations || []).length;
    }); }
    box(v, c.x, c.y, c.w, c.h);
    el["$" + c.id] = { m: m, v: v };
  }
  relate(f, dv, model, g, el);
  memos(f, dv, g, el);
  return dgm;
}
// ── 컴포넌트, 배치 ──────────────────────────────────────────────────────
// artifact 는 만드는 함수가 없어 신호로 그리고 나중에 종류를 바꿉니다. 칸의 구성이 같습니다.
var ELEMENT = { component: "Component", component_instance: "ComponentInstance", artifact: "Signal", "interface": "Interface", "package": "Package", node: "Node", node_instance: "NodeInstance" };
function drawStructure(f, model, g) {
  var dgm = g.type === "component" ? f.CreateComponentDiagram(model) : f.CreateDeploymentDiagram(model), el = {}, i, k;
  dgm.Name = g.name;
  var dv = dgm.DiagramView, home = shared("space", "구성 요소", function () { return f.CreatePackage(model); }); mark("v", "@diagram", dv);
  function find(kind, name, where) {
    var known = kind === "interface" ? used["$" + cleanName(name)] : null; // 클래스 다이어그램의 인터페이스와 같은 것입니다.
    if (known && known.m.GetClassName() === "UMLInterface") { return known.m; }
    if (kind === "interface" && !known) { return shared("class", name, function () { return f.CreateInterface(model); }); }
    return shared(kind, name, function () { return f["Create" + ELEMENT[kind]](where || home); }, inner);
  }
  for (i = 0; i < g.elements.length; i++) { // 바깥 항목이 먼저 옵니다. StarUML 5 의 노드와 패키지 도형은 다른 도형을 담지 못해 위에 겹쳐 그립니다.
    var e = g.elements[i], kind = ELEMENT[e.kind], out = e["in"] ? el["$" + e["in"]] : null, m = find(e.kind, e.name, out && out.kind === "package" ? out.m : null), v;
    note(m, e);
    if (e.classifier) { m.Classifier = find(e.kind.replace("_instance", ""), e.classifier); }
    if (e.kind === "component_instance" && out && out.kind === "node_instance") { attempt("놓인 곳", function () { m.NodeInstance = out.m; }); }
    v = f["Create" + kind + "View"](dv, m); mark("m", e.id, m); mark("v", e.id, v);
    for (k = 0; e.parts && k < e.parts.length; k++) { mark("m", e.parts[k].id, findAttribute(m, e.parts[k], f)); }
    if (e.kind === "interface") { attempt("인터페이스 표시", function () { v.StereotypeDisplay = 0; }); paint(v, BLUE); }
    if (e.kind === "interface" || e.kind === "artifact") { attempt("표시 수준", function () { v.SuppressAttributes = true; v.SuppressOperations = true; }); }
    box(v, e.x, e.y, e.w, e.h); el["$" + e.id] = { m: m, v: v, kind: e.kind };
  }
  relate(f, dv, home, g, el);
  memos(f, dv, g, el);
  return dgm;
}

// ── 상태 ────────────────────────────────────────────────────────────────
var PSEUDO = { start: 3, fork: 2, join: 2, choice: 0, junction: 4, history: 5, deep_history: 1 };
function drawState(f, model, g) {
  var sm = f.CreateStateMachine(model), el = {}, i; sm.Name = cleanName(g.name);
  var dgm = f.CreateStatechartDiagram(sm); dgm.Name = g.name;
  var dv = dgm.DiagramView;
  for (i = 0; i < g.states.length; i++) { // 바깥 상태가 먼저 옵니다.
    var s = g.states[i], out = s["in"] ? el["$" + s["in"]] : null, top = out ? out.m : sm.Top, m, v;
    if (s.kind === "end" || s.kind === "flowend") { m = f.CreateFinalState(top); v = f.CreateFinalStateView(dv, m); }
    else if (PSEUDO.hasOwnProperty(s.kind)) { m = f.CreatePseudostate(top); m.PseudostateKind = PSEUDO[s.kind]; v = f.CreatePseudostateView(dv, m); }
    else {
      m = s.kind === "submachine" ? f.CreateSubmachineState(top) : f.CreateCompositeState(top); m.Name = cleanName(s.name);
      if (s.entry) { f.CreateEntryAction(m).Name = s.entry; } if (s["do"]) { f.CreateDoAction(m).Name = s["do"]; } if (s.exit) { f.CreateExitAction(m).Name = s.exit; }
      v = s.kind === "submachine" ? f.CreateSubmachineStateView(dv, m) : f.CreateStateView(dv, m);
    }
    box(v, s.x, s.y, s.w, s.h); note(m, s);
    v.Left = Math.round(s.x + s.w / 2 - v.Width / 2); v.Top = Math.round(s.y + s.h / 2 - v.Height / 2);
    el["$" + s.id] = { m: m, v: v }; mark("m", s.id, m); mark("v", s.id, v);
    if (out) { moves.push({ v: v, to: out.v }); }
  }
  for (i = 0; i < g.transitions.length; i++) {
    attempt(g.name + " 전이 " + (i + 1), function () {
      var T = g.transitions[i], a = el["$" + T.from], b = el["$" + T.to], t = f.CreateTransition(sm, a.m, b.m); note(t, T);
      if (T.event) { f.CreateSignalEvent(t).Name = T.event; } if (T.guard) { t.GuardCondition = T.guard; } if (T.effect) { f.CreateEffect(t).Name = T.effect; }
      var v = f.CreateTransitionView(dv, t, a.v, b.v); route(v, T.points); label(v, "NameLabel", T.label);
    });
  }
  memos(f, dv, g, el);
  return dgm;
}

// ── 협력 ────────────────────────────────────────────────────────────────
function drawCollaboration(f, model, g) {
  var owner = shared("class", g.name + " 협력", function () { return f.CreateClass(model); }), cis = f.CreateCollaborationInstanceSet(owner), iis = f.CreateInteractionInstanceSet(cis), dgm = f.CreateCollaborationDiagram(iis), el = {}, L = {}, i, k;
  dgm.Name = g.name; dgm.MessageSignature = 1; mark("m", "@iis", iis);
  var dv = dgm.DiagramView;
  if (g.outline) { // sd 프레임은 만드는 함수가 없어 글자로 자리를 잡아 두고 나중에 바꿉니다.
    var fv = f.CreateTextView(dv); fv.Text = g.frame; box(fv, g.outline.x, g.outline.y, g.outline.w, g.outline.h); paint(fv, "$00B9FFFF"); mark("v", "@frame", fv);
  }
  for (i = 0; i < g.participants.length; i++) {
    var p = g.participants[i], o = f.CreateObject(cis);
    if (p.kind === "actor") { o.Name = ""; o.Classifier = shared("actor", p.name, function () { return f.CreateActor(model); }); } else { o.Name = cleanName(p.name); }
    if (p.role) { o.Documentation = p.role; }
    var ov = box(f.CreateObjectView(dv, o), p.x, p.y, p.w, p.h); el["$" + p.id] = { m: o, v: ov };
    ov.Left = Math.round(p.x + p.w / 2 - ov.Width / 2); ov.Top = Math.round(p.y + p.h / 2 - ov.Height / 2);
  }
  for (i = 0; i < g.links.length; i++) {
    attempt(g.name + " 링크 " + (i + 1), function () {
      var K = g.links[i], a = el["$" + K.from], b = el["$" + K.to], m = f.CreateLink(cis, a.m, b.m), v = f.CreateLinkView(dv, m, a.v, b.v); route(v, K.points, 1);
      for (k = 0; k < K.messages.length; k++) { L["$" + K.messages[k]] = { m: m, v: v }; }
    });
  }
  for (i = 0; i < g.messages.length; i++) { // 번호는 만든 순서대로 붙습니다.
    attempt(g.name + " 메시지 " + (i + 1), function () {
      var M = g.messages[i], on = L["$" + i], s = f.CreateStimulus2(iis, el["$" + M.from].m, el["$" + M.to].m, on.m, KIND[M.type]);
      s.Name = cleanName(M.caption || M.text).replace(/\(\s*\)$/, ""); note(s, M);
      if (M.caption && M.caption !== M.text) { attempt("근거 기록", function () { s.Documentation = "메서드: " + M.text + "\r\n" + s.Documentation; }); }
      if (M.args && !M.caption) { s.Arguments = M.args; } if (M.branch) { s.Branch = M.branch; } if (M.loop) { s.Iteration = M.loop; }
      if (M.type === "async") { attempt("비동기 표시", function () { s.Action.IsAsynchronous = true; }); }
      var v = f.CreateStimulusView(dv, s, on.v); arrowAt(v, M.arrow); label(v, "NameLabel", M.label, true); label(v, "StereotypeLabel", M.stereo, true);
    });
  }
  memos(f, dv, g, el);
  return dgm;
}
var DRAW = { usecase: drawUseCase, sequence: drawSequence, activity: drawActivity, "class": drawClass, component: drawStructure, deployment: drawStructure, state: drawState, collaboration: drawCollaboration };

// ── 실행 ────────────────────────────────────────────────────────────────
function exportOpened(app, spec) {
  var n = app.GetOpenedDiagramCount(), done = 0;
  for (var i = 0; i < n; i++) {
    var d = app.GetOpenedDiagramAt(i), file = spec.dir + "\\" + i + ".bmp";
    if (spec.name && d.Name !== spec.name) { continue; }
    attempt("이미지 " + d.Name, function () { d.DiagramView.ExportDiagramAsBitmap(file); log("[이미지] " + file + "\t" + d.Name); done++; });
  }
  if (!done && !failed) { failed++; log("[실패] 내보낼 다이어그램이 열려 있지 않습니다."); }
}

// StarUML 은 저장이 거부되어도 파일 이름을 바꾸고 '수정됨' 표시를 끕니다. 그대로 닫으면 묻지도 않고 그림이 사라집니다.
function unsaved(pm, fso) { return pm.Modified || pm.UnitsModified || !!(pm.FileName && !fso.FileExists(pm.FileName)); }
function save(app, file, fso) {
  var pm = app.ProjectManager, reason = "";
  try { pm.SaveProjectAs(file); } catch (e) { reason = why(e); }
  if (!reason && fso.FileExists(file) && fso.GetFile(file).Size > 0) { log("[저장] " + file); return; }
  log("[저장 실패] " + file + " : " + (reason || "저장했다고 나왔지만 파일이 없습니다."));
  // 다시 '수정됨' 으로 만들어 StarUML 을 닫을 때 저장할지 묻게 합니다.
  attempt("수정됨 표시", function () { var p = app.GetProject(), t = p.Title; p.Title = t + " "; p.Title = t; });
}

var SIMILAR = "[안내] 일부 도형을 정해진 모양으로 바꾸지 못해 비슷한 도형으로 두었습니다: ";
function picture(g, d) { if (g.image) { attempt("이미지 " + g.name, function () { d.DiagramView.ExportDiagramAsBitmap(g.image); log("[이미지] " + g.image + "\t" + g.name); }); } }
function draw(app, spec, fso) {
  var pm = app.ProjectManager, f = app.UMLFactory, current = null, model, fresh = false, drawn = [], i;
  if (!spec.model || !spec.diagrams || !spec.diagrams.length) { bad("model 또는 diagrams 가 없습니다."); }
  for (i = 0; i < spec.diagrams.length; i++) { if (!DRAW.hasOwnProperty(spec.diagrams[i].type)) { bad("알 수 없는 다이어그램 종류: " + spec.diagrams[i].type); } }
  if (spec.saveAs && fso.FileExists(spec.saveAs)) { bad("saveAs 파일이 이미 있습니다: " + spec.saveAs); }
  try { current = app.GetProject(); } catch (e0) { }
  // 저장할 파일을 받으면 새 프로젝트에 그립니다. 열려 있는 프로젝트에 저장하지 않은 내용이 있으면 건드리지 않습니다.
  if (current && spec.saveAs && !spec.newProject && !unsaved(pm, fso)) { spec.newProject = true; }
  if (current && spec.newProject) {
    if (unsaved(pm, fso)) { bad("StarUML에 저장하지 않은 변경이 있어 새 프로젝트를 열지 않았습니다. 먼저 저장하거나 new_project 없이 실행하세요."); }
    pm.CloseProject(); current = null;
  }
  if (!current) { pm.NewProject(); current = app.GetProject(); fresh = true; log("새 프로젝트를 만들었습니다."); }
  else if (!pm.FileName && !pm.Modified) { fresh = true; }
  var base = cleanName(spec.model), name = base, again = 2;
  while (current.ContainsName(name)) { name = base + " (" + (again++) + ")"; }
  model = f.CreateModel(current); model.Name = name; log("모델: " + name);
  for (i = 0; i < spec.diagrams.length; i++) {
    var g = spec.diagrams[i], dgm;
    pending = []; second = []; moves = []; no = i;
    app.BeginUpdate();
    try { dgm = attempt(g.name, function () { return DRAW[g.type](f, model, g); }); } finally { app.EndUpdate(); }
    if (!dgm) { continue; }
    app.OpenDiagram(dgm); moveInside(); placeLabels(app); log("[성공] " + g.name); mark("d", "", dgm);
    if (spec.later) { drawn.push({ g: g, d: dgm }); } else { picture(g, dgm); }
  }
  if (spec.later) { // 아직 바꿀 도형이 있으면 이미지와 저장은 바꾼 뒤에 합니다.
    var reason = "";
    try { pm.ExportModelFragment(model, spec.later); } catch (e1) { reason = why(e1); }
    if (!reason && fso.FileExists(spec.later) && fso.GetFile(spec.later).Size > 0) { refs.push("model\t" + model.GetGuid()); refs.push("fresh\t" + (fresh ? 1 : 0)); return; }
    log(SIMILAR + (reason || "임시 파일을 만들지 못했습니다.")); // 보안 프로그램이 막은 경우 등. 그린 것은 그대로 두고 계속합니다.
    for (i = 0; i < drawn.length; i++) { picture(drawn[i].g, drawn[i].d); }
  }
  finish(app, spec, fresh, fso);
}
function finish(app, spec, fresh, fso) {
  if (spec.saveAs) {
    if (!fresh) { log("[안내] 이미 열려 있던 프로젝트에 추가했으므로 " + spec.saveAs + " 로 저장하지 않았습니다. 사용자에게 StarUML에서 Ctrl+S로 저장하라고 알리세요. .uml 파일을 직접 만들면 안 됩니다."); }
    else { save(app, spec.saveAs, fso); }
  }
}

// ── 도형 바꾸기 ──────────────────────────────────────────────────────────
// 모델이 가진 다이어그램을 정해진 순서로 모읍니다. 가져온 모델은 guid 가 모두 새로 바뀌므로 순서로 짝을 찾습니다.
function diagramsOf(model) {
  var out = [], i, j, k, e, s;
  function own(x) { for (var n = 0; n < x.GetOwnedDiagramCount(); n++) { out.push(x.GetOwnedDiagramAt(n)); } }
  own(model);
  for (i = 0; i < model.GetBehaviorCount(); i++) { own(model.GetBehaviorAt(i)); }
  for (i = 0; i < model.GetOwnedElementCount(); i++) {
    e = model.GetOwnedElementAt(i); if (e.GetClassName() !== "UMLClass") { continue; }
    for (j = 0; j < e.GetOwnedCollaborationInstanceSetCount(); j++) { s = e.GetOwnedCollaborationInstanceSetAt(j); for (k = 0; k < s.GetInteractionInstanceSetCount(); k++) { own(s.GetInteractionInstanceSetAt(k)); } }
  }
  return out;
}
function dropModel(m) { // 열린 다이어그램이 있는 채로 지우면 StarUML 이 오류 창을 띄우고 멈춥니다.
  var i, D = diagramsOf(m); for (i = 0; i < D.length; i++) { try { app.CloseDiagram(D[i]); } catch (e) { } }
  app.BeginUpdate(); try { app.DeleteModel(m); } finally { app.EndUpdate(); }
}
function swap(app, spec, fso) {
  var pm = app.ProjectManager, project = app.GetProject(), i, k, old = null, now = null, name, n = project.GetOwnedElementCount(), A, B, order = {};
  for (i = 0; i < n; i++) { if (project.GetOwnedElementAt(i).GetGuid() === spec.model) { old = project.GetOwnedElementAt(i); } }
  if (!old) { bad("방금 그린 모델을 찾지 못했습니다."); }
  name = old.Name; A = diagramsOf(old);
  for (i = 0; i < A.length; i++) { order["$" + A[i].GetGuid()] = i; }
  try {
    if (!spec.fragment) { bad(spec.reason || "바꿀 내용이 없습니다."); }
    old.Name = name + " (바꾸는 중)";
    // 갱신을 묶지 않고 가져오면 나중에 그 다이어그램을 지울 때 StarUML 이 오류를 냅니다.
    app.BeginUpdate(); try { pm.ImportModelFragment(project, spec.fragment); } finally { app.EndUpdate(); }
    if (project.GetOwnedElementCount() !== n + 1) { bad("가져온 모델이 없습니다."); }
    now = project.GetOwnedElementAt(n); B = diagramsOf(now); if (B.length !== A.length) { bad("다이어그램 수가 다릅니다."); }
    for (i = 0; i < A.length; i++) { if (A[i].Name !== B[i].Name) { bad("다이어그램 순서가 다릅니다."); } }
  } catch (e) {
    log(SIMILAR + why(e));
    if (now) { attempt("되돌리기", function () { dropModel(now); }); now = null; }
    old.Name = name; B = A;
  }
  if (now) { dropModel(old); if (now.Name !== name) { now.Name = name; } }
  for (k = 0; k < spec.diagrams.length; k++) {
    var g = spec.diagrams[k], d = B[order["$" + g.guid]]; if (!d) { continue; }
    app.OpenDiagram(d);
    picture(g, d);
  }
  finish(app, spec, spec.fresh, fso);
}

function main() {
  var fso = new ActiveXObject("Scripting.FileSystemObject"), args = WScript.Arguments;
  if (args.length < 2) { WScript.Echo("사용법: cscript //nologo //E:jscript 엔진.js 입력.json 기록.txt"); WScript.Quit(2); }
  try {
    var spec = parseJson(readUtf8(args.Item(0))), action = spec.action || "draw";
    app = new ActiveXObject("StarUML.StarUMLApplication");
    app.Visible = true;
    if (action === "draw") { draw(app, spec, fso); }
    else if (action === "swap") { swap(app, spec, fso); }
    else if (action === "export") { exportOpened(app, spec); }
    else if (action === "status") {
      var p = null; try { p = app.GetProject(); } catch (e0) { }
      log(p ? "프로젝트: " + (app.ProjectManager.FileName || "(저장 안 됨)") + (unsaved(app.ProjectManager, fso) ? " *저장하지 않은 내용 있음" : "") : "열린 프로젝트 없음");
      for (var i = 0; p && i < app.GetOpenedDiagramCount(); i++) { log("- " + app.GetOpenedDiagramAt(i).Name); }
    } else { bad("알 수 없는 action: " + action); }
  } catch (e) { failed++; log("[중단] " + why(e)); }
  var out = fso.CreateTextFile(args.Item(1), true, true); out.Write(logs.join("\r\n")); out.Close();
  if (spec && spec.refs) { out = fso.CreateTextFile(spec.refs, true, true); out.Write(refs.join("\r\n")); out.Close(); }
  WScript.Quit(failed ? 1 : 0);
}
main();
