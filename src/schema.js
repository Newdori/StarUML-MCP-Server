"use strict";
// 다이어그램 정의의 JSON 스키마. MCP 도구 설명에도 그대로 쓰입니다.
const TYPES = ["usecase", "sequence", "activity", "class", "component", "deployment", "state", "collaboration"];
const DRAFTS = ["usecase", "sequence", "activity", "class", "collaboration"]; // 소스만 보고 초안을 만들 수 있는 종류
const TYPE_LABEL = { usecase: "유스케이스", sequence: "시퀀스", activity: "활동", class: "클래스", component: "컴포넌트", deployment: "배치", state: "상태", collaboration: "협력" };
const MSG = ["request", "call", "async", "return", "create", "destroy"];
const LINK = ["association", "include", "extend", "generalization", "dependency"];
const FRAME = ["alt", "opt", "loop", "par", "break", "critical", "neg", "strict", "seq", "assert", "ignore", "consider"];
const MULTI = ["alt", "par", "strict", "seq"]; // 칸이 둘 이상인 상자
const NODE = ["start", "action", "sub", "decision", "merge", "fork", "join", "object", "send", "receive", "end", "flowend"];
const CLASS_KIND = ["class", "interface", "enum", "module", "signal", "exception", "package", "subsystem", "object"];
const RELATION = ["association", "aggregation", "composition", "generalization", "realization", "dependency", "link", "connector"];
const ELEMENT = ["component", "component_instance", "artifact", "interface", "package", "node", "node_instance"];
const HOLDER = ["package", "node", "node_instance"]; // 다른 항목을 안에 담을 수 있는 것
const WIRING = ["association", "dependency", "realization", "link", "connector"]; // 컴포넌트와 배치의 관계
const STATE = ["state", "submachine", "start", "end", "flowend", "choice", "junction", "fork", "join", "history", "deep_history"];
const LIMIT = { participants: 10, messages: 30, usecases: 15, nodes: 35, classes: 20, elements: 20, states: 25 }; // 초안 한 장에 담는 양
const MOST = { participants: 30, messages: 600 }; // 직접 설계했거나 블록으로 묶은 시퀀스 하나에 담는 양. 화면에 들어가지 않으면 그릴 때 나눕니다(pages.js).

const str = (description, extra) => ({ type: "string", description, ...extra });
const bool = description => ({ type: "boolean", description });
const obj = (properties, required = []) => ({ type: "object", properties, required });
const list = (items, description) => ({ type: "array", items, ...(description ? { description } : {}) });

const SOURCE = str("근거 위치. 프로젝트 루트 기준 '상대경로:줄번호'. 예: src/OrderService.java:42");
const ASSUMED = bool("소스에서 근거를 못 찾은 추정이면 true. source 대신 사용");
const VISIBILITY = str("공개 범위", { enum: ["public", "protected", "private", "package"] });
const ROOT = str("분석할 프로젝트 폴더의 Windows 절대경로. 예: C:\\work\\my-project. 이 서버는 StarUML 이 있는 PC 에서 돌므로 가상 환경의 /sessions/… 경로는 쓸 수 없음");

const PORTS = list(obj({ id: str("짧은 고유 id"), name: str("포트 이름") }, ["id", "name"]), "선택. 테두리에 붙는 포트. connector 하나로 다른 항목의 포트와 이음");
const PARTS = list(obj({ id: str("짧은 고유 id"), name: str("실제 필드명"), type: str("타입") }, ["id", "name"]), "선택. 안에 그리는 내부 구성 요소");

const DIAGRAM = obj({
  type: str("다이어그램 종류", { enum: TYPES }),
  name: str("다이어그램 이름"),
  participants: list(obj({ id: str("짧은 고유 id"), name: str("실제 클래스명이나 액터명. 사용자의 스펙이 있으면 스펙의 이름"), kind: str("종류", { enum: ["actor", "object"] }), role: str("선택. 맡은 책임과 묶은 함수들. StarUML 의 설명란에 들어감") }, ["id", "name"]), "sequence, collaboration 전용. 호출 순서대로"),
  messages: list(obj({
    from: str("보내는 id"), to: str("받는 id"),
    type: str("request=액터나 HTTP 요청, call=동기 호출, async=비동기 호출, return=응답", { enum: MSG }),
    text: str("call은 괄호 없는 실제 메서드명, request는 'POST /orders', return은 반환 타입"),
    args: str("인자 이름"), branch: str("collaboration 전용. 실행 조건. 예: 재고 있음"), loop: str("collaboration 전용. 반복 조건"), caption: str("선택. 그림에 보일 문구. 사용자의 스펙에 적힌 표현을 그대로 쓸 때만. text 에는 근거가 되는 실제 메서드명을 적고, 코드에 없으면 text 를 비우고 assumed:true"), source: SOURCE, assumed: ASSUMED
  }, ["from", "to", "type"]), "sequence, collaboration 전용. 실행 순서대로. collaboration 은 같은 두 참여자의 메시지를 링크 하나에 모아 그림"),
  frames: list(obj({
    type: str("alt=여러 갈래, opt=조건 하나, loop=반복, par=동시에, break=중단, critical=끼어들 수 없음, 그 밖은 UML 의미 그대로", { enum: FRAME }),
    operands: list(obj({ guard: str("조건. 예: 선결제 주문, 주문 항목마다, 그 외"), first: { type: "integer", description: "첫 메시지 번호(1부터)" }, last: { type: "integer", description: "마지막 메시지 번호" } }, ["guard", "first", "last"]), "alt, par, strict, seq 는 이어지는 칸 둘 이상, 나머지는 하나")
  }, ["type", "operands"]), "sequence 전용. 조건과 반복은 모두 여기에 적음. 하나만 실행되는 갈래는 alt 하나의 operands 로, else 는 '그 외' 로 마지막에. 서로 무관한 if 는 각각 opt. 겹친 조건은 상자를 겹치고 바깥 상자를 먼저 적음"),
  frame: str("sequence, collaboration 전용. 선택. 전체를 감싸는 sd 프레임의 이름"),
  boundary: str("usecase 전용. 선택. 유스케이스를 감싸는 시스템 경계의 이름"),
  actors: list(obj({ id: str("짧은 고유 id"), name: str("시스템 밖의 역할 또는 외부 시스템"), side: str("외부 시스템은 right", { enum: ["left", "right"] }), source: SOURCE, assumed: ASSUMED }, ["id", "name"]), "usecase 전용"),
  usecases: list(obj({ id: str("짧은 고유 id"), name: str("사용자 목표. 예: 주문을 취소한다"), kind: str("package 는 유스케이스 묶음", { enum: ["usecase", "package"] }), source: SOURCE, assumed: ASSUMED }, ["id", "name"]), "usecase 전용"),
  links: list(obj({ type: str("관계", { enum: LINK }), from: str("include는 기본, extend는 확장하는 쪽, generalization은 하위"), to: str("상대 id"), directed: bool("association 에 화살표를 붙이려면 true"), source: SOURCE, assumed: ASSUMED }, ["type", "from", "to"]), "usecase 전용"),
  nodes: list(obj({ id: str("짧은 고유 id"), kind: str("start 하나와 end 하나 이상. action=작업, sub=하위 활동, decision=분기, merge=갈래가 다시 만남, fork/join=동시에 시작하고 모으는 막대, object=주고받는 데이터, send/receive=신호를 보냄/받음, flowend=이 흐름만 끝남", { enum: NODE }), name: str("작업은 '재고를 차감한다', 분기는 '선결제인가?'. start, end, merge, fork, join, flowend 는 생략 가능"), lane: str("lanes 의 id"), source: SOURCE, assumed: ASSUMED }, ["id", "kind"]), "activity 전용"),
  lanes: list(obj({ id: str("짧은 고유 id"), name: str("담당자나 시스템 이름") }, ["id", "name"]), "activity 전용. 선택. 스윔레인. lane 을 적지 않은 노드는 앞 노드와 같은 레인에 들어감"),
  lane_direction: str("스윔레인 방향(기본 vertical)", { enum: ["vertical", "horizontal"] }),
  flows: list(obj({ from: str("앞 id"), to: str("다음 id"), guard: str("분기에서 나가는 조건. 예: 예, 아니오") }, ["from", "to"]), "activity 전용"),
  detail: str("class 전용. overview=이름과 관계만(개략), full=속성과 메서드까지(상세, 기본)", { enum: ["overview", "full"] }),
  classes: list(obj({
    id: str("짧은 고유 id"), name: str("실제 클래스명"), kind: str("종류", { enum: CLASS_KIND }), source: SOURCE, assumed: ASSUMED,
    attributes: list(obj({ name: str("실제 필드명"), type: str("타입"), visibility: VISIBILITY }, ["name"])),
    operations: list(obj({ name: str("실제 메서드명"), params: str("매개변수 이름. 쉼표로 구분"), returns: str("반환 타입"), visibility: VISIBILITY, file: str("구현이 클래스와 다른 파일에 있을 때 그 상대경로") }, ["name"])),
    literals: list(str("값 이름"), "enum 전용. 열거형의 값"),
    ports: PORTS, parts: PARTS,
    role: str("클래스의 책임. StarUML 의 설명란에 들어감")
  }, ["id", "name"]), "class 전용"),
  elements: list(obj({
    id: str("짧은 고유 id"), kind: str("component=배포 단위나 모듈, artifact=파일(jar, 실행 파일, 설정), node=서버나 장비, *_instance=실제로 떠 있는 하나. node 와 node_instance 는 deployment 에서만", { enum: ELEMENT }), name: str("이름. 인터페이스는 실제 이름"),
    in: str("안에 그릴 때 바깥 항목의 id. package, node, node_instance 만 다른 항목을 담음. 예: 서버 node 안의 artifact"), classifier: str("*_instance 전용. 원형이 되는 component 나 node 의 이름"), ports: PORTS, parts: PARTS, source: SOURCE, assumed: ASSUMED
  }, ["id", "kind", "name"]), "component, deployment 전용"),
  states: list(obj({
    id: str("짧은 고유 id"), kind: str("state=상태(기본), submachine=따로 그린 상태 기계, start/end=시작과 끝, choice=조건으로 갈라짐, junction=갈래가 만나거나 갈라지는 점, fork/join=동시에 시작하고 모으는 막대, history=안쪽의 마지막 상태로 돌아감(deep_history 는 더 안쪽까지), flowend=이 흐름만 끝남", { enum: STATE }),
    name: str("상태 이름. 예: 결제 대기. state 와 submachine 만 필요"), in: str("다른 상태 안에 그릴 때 바깥 state 의 id"), entry: str("들어올 때 하는 일"), do: str("머무는 동안 하는 일"), exit: str("나갈 때 하는 일"), source: SOURCE, assumed: ASSUMED
  }, ["id"]), "state 전용. 한 대상(주문, 연결, 화면 등)이 가질 수 있는 상태"),
  transitions: list(obj({ from: str("앞 id"), to: str("다음 id. from 과 같으면 자기 전이"), event: str("상태를 바꾸는 일. 예: 결제 완료"), guard: str("조건. choice 에서 나갈 때는 필수"), effect: str("바뀔 때 하는 일"), source: SOURCE, assumed: ASSUMED }, ["from", "to"]), "state 전용"),
  relations: list(obj({ type: str("class 는 모두. component 와 deployment 는 association, dependency, realization, link, connector. link=object 나 instance 끼리, connector=포트끼리 또는 같은 항목의 parts 끼리", { enum: RELATION }), from: str("가진 쪽·하위·사용하는 쪽·구현하는 쪽 id"), to: str("상대 id"), label: str("class 는 필드명, component 와 deployment 는 선 위의 설명. 예: HTTP, JDBC"), multiplicity: str("예: *"), directed: bool("연관 계열에서 화살표를 빼려면 false"), via: str("class 전용. 연관 클래스의 id. association 계열만"), source: SOURCE, assumed: ASSUMED }, ["type", "from", "to"]), "class, component, deployment 전용"),
  notes: list(obj({ text: str("메모 내용"), target: str("붙일 대상의 id. sequence 와 collaboration 은 m3 처럼 메시지 번호도 됨. 생략하면 연결선 없이 둠") }, ["text"]), "선택. 메모")
}, ["type", "name"]);

const SPEC = obj({
  project_root: ROOT, model: str("StarUML에 만들 모델 이름"), diagrams: list(DIAGRAM),
  save_as: str("선택. StarUML 이 저장할 새 .uml 파일의 Windows 절대경로. 새 프로젝트에 그려 저장함. 기존 파일은 덮어쓰지 않음"),
  output_dir: str("선택. PNG 이미지와 다이어그램 정의(JSON)를 저장할 폴더의 Windows 절대경로"),
  new_project: bool("true면 새 StarUML 프로젝트에 그림. 저장하지 않은 변경이 있으면 중단")
}, ["project_root", "model", "diagrams"]);

module.exports = { TYPES, DRAFTS, TYPE_LABEL, ELEMENT, HOLDER, WIRING, STATE, MSG, FRAME, MULTI, LINK, NODE, CLASS_KIND, RELATION, LIMIT, MOST, SPEC, ROOT, str, bool, obj, list };
