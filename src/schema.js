"use strict";
// 다이어그램 정의의 JSON 스키마. MCP 도구 설명에도 그대로 쓰입니다.
const TYPES = ["usecase", "sequence", "activity", "class"];
const TYPE_LABEL = { usecase: "유스케이스", sequence: "시퀀스", activity: "활동", class: "클래스" };
const MSG = ["request", "call", "async", "return", "create", "destroy"];
const LINK = ["association", "include", "extend", "generalization"];
const NODE = ["start", "action", "decision", "end"];
const CLASS_KIND = ["class", "interface", "enum", "module"];
const RELATION = ["association", "aggregation", "composition", "generalization", "realization", "dependency"];
const LIMIT = { participants: 10, messages: 30, usecases: 15, nodes: 35, classes: 20 };

const str = (description, extra) => ({ type: "string", description, ...extra });
const bool = description => ({ type: "boolean", description });
const obj = (properties, required = []) => ({ type: "object", properties, required });
const list = (items, description) => ({ type: "array", items, ...(description ? { description } : {}) });

const SOURCE = str("근거 위치. 프로젝트 루트 기준 '상대경로:줄번호'. 예: src/OrderService.java:42");
const ASSUMED = bool("소스에서 근거를 못 찾은 추정이면 true. source 대신 사용");
const VISIBILITY = str("공개 범위", { enum: ["public", "protected", "private", "package"] });
const ROOT = str("분석할 프로젝트 폴더의 Windows 절대경로. 예: C:\\work\\my-project. 이 서버는 StarUML 이 있는 PC 에서 돌므로 가상 환경의 /sessions/… 경로는 쓸 수 없음");

const DIAGRAM = obj({
  type: str("다이어그램 종류", { enum: TYPES }),
  name: str("다이어그램 이름"),
  participants: list(obj({ id: str("짧은 고유 id"), name: str("실제 클래스명 또는 액터명"), kind: str("종류", { enum: ["actor", "object"] }) }, ["id", "name"]), "sequence 전용. 왼쪽부터 호출 순서대로"),
  messages: list(obj({
    from: str("보내는 id"), to: str("받는 id"),
    type: str("request=액터나 HTTP 요청, call=동기 호출, async=비동기 호출, return=응답", { enum: MSG }),
    text: str("call은 괄호 없는 실제 메서드명, request는 'POST /orders', return은 반환 타입"),
    args: str("인자 이름"), branch: str("실행 조건. 예: 재고 있음"), loop: str("반복 조건"), source: SOURCE, assumed: ASSUMED
  }, ["from", "to", "type", "text"]), "sequence 전용. 실행 순서대로"),
  actors: list(obj({ id: str("짧은 고유 id"), name: str("시스템 밖의 역할 또는 외부 시스템"), side: str("외부 시스템은 right", { enum: ["left", "right"] }), source: SOURCE, assumed: ASSUMED }, ["id", "name"]), "usecase 전용"),
  usecases: list(obj({ id: str("짧은 고유 id"), name: str("사용자 목표. 예: 주문을 취소한다"), source: SOURCE, assumed: ASSUMED }, ["id", "name"]), "usecase 전용"),
  links: list(obj({ type: str("관계", { enum: LINK }), from: str("include는 기본, extend는 확장하는 쪽, generalization은 하위"), to: str("상대 id"), source: SOURCE, assumed: ASSUMED }, ["type", "from", "to"]), "usecase 전용"),
  nodes: list(obj({ id: str("짧은 고유 id"), kind: str("종류. start 하나, end 하나 이상", { enum: NODE }), name: str("작업은 '재고를 차감한다', 분기는 '선결제인가?'"), source: SOURCE, assumed: ASSUMED }, ["id", "kind", "name"]), "activity 전용"),
  flows: list(obj({ from: str("앞 id"), to: str("다음 id"), guard: str("분기에서 나가는 조건. 예: 예, 아니오") }, ["from", "to"]), "activity 전용"),
  detail: str("class 전용. overview=이름과 관계만(개략), full=속성과 메서드까지(상세, 기본)", { enum: ["overview", "full"] }),
  classes: list(obj({
    id: str("짧은 고유 id"), name: str("실제 클래스명"), kind: str("종류", { enum: CLASS_KIND }), source: SOURCE, assumed: ASSUMED,
    attributes: list(obj({ name: str("실제 필드명"), type: str("타입"), visibility: VISIBILITY }, ["name"])),
    operations: list(obj({ name: str("실제 메서드명"), params: str("매개변수 이름. 쉼표로 구분"), returns: str("반환 타입"), visibility: VISIBILITY, file: str("구현이 클래스와 다른 파일에 있을 때 그 상대경로") }, ["name"])),
    role: str("클래스의 책임. StarUML 의 설명란에 들어감")
  }, ["id", "name"]), "class 전용"),
  relations: list(obj({ type: str("관계", { enum: RELATION }), from: str("가진 쪽·하위·사용하는 쪽 id"), to: str("상대 id"), label: str("필드명"), multiplicity: str("예: *"), source: SOURCE, assumed: ASSUMED }, ["type", "from", "to"]), "class 전용")
}, ["type", "name"]);

const SPEC = obj({
  project_root: ROOT, model: str("StarUML에 만들 모델 이름"), diagrams: list(DIAGRAM),
  save_as: str("선택. StarUML 이 저장할 새 .uml 파일의 Windows 절대경로. 새 프로젝트에 그려 저장함. 기존 파일은 덮어쓰지 않음"),
  output_dir: str("선택. PNG 이미지와 다이어그램 정의(JSON)를 저장할 폴더의 Windows 절대경로"),
  new_project: bool("true면 새 StarUML 프로젝트에 그림. 저장하지 않은 변경이 있으면 중단")
}, ["project_root", "model", "diagrams"]);

module.exports = { TYPES, TYPE_LABEL, MSG, LINK, NODE, CLASS_KIND, RELATION, LIMIT, SPEC, ROOT, str, bool, obj, list };
