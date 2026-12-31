---
name: seq-diagram
description: 시퀀스 다이어그램 작성 워크플로. 사용자의 스펙(이미지나 설명)을 최우선으로 따르고, 함수를 주석의 모듈 책임에 따라 기능 블록으로 묶어 StarUML에 그립니다.
argument-hint: "[프로젝트 폴더] [그릴 흐름] (스펙 이미지나 설명을 함께)"
disable-model-invocation: true
---

# 시퀀스 다이어그램 워크플로

사용자가 직접 부른 요청에만 적용합니다. `staruml-diagram` 스킬과 다르면 이 문서를 따릅니다. 그리는 것은 `staruml5` MCP 서버의 도구로만 하고, `.uml` 파일을 직접 만들지 않습니다.

## 우선순위

1. 사용자의 스펙: 참여자, 메시지 순서, 화살표 방향, 문구, 상자 구조
2. 코드의 주석: 함수를 어느 기능 블록에 넣을지
3. 코드의 호출 관계: 스펙의 메시지에 실제 함수와 줄 번호를 붙이는 보강용

스펙과 코드가 다르면 스펙대로 그리고, 다른 점은 그린 뒤에 알립니다. 코드에만 있는 호출을 스펙에 없는 메시지로 끼워 넣지 않습니다.

## 순서

### 1. 스펙을 표로 옮긴다

이미지나 설명에서 다음을 빠짐없이 적습니다.

- 참여자: 왼쪽부터 순서대로, 적힌 이름 그대로
- 메시지: 위에서부터 번호, 보내는 쪽, 받는 쪽, 문구, 실선(호출)인지 점선(응답)인지
- 상자: 종류(alt, opt, loop …), 조건 글자, 감싸는 메시지 번호, 어느 상자 안에 있는지

**질문은 화살표 방향을 읽을 수 없을 때만** 합니다. 읽을 수 없는 화살표를 모두 모아 "5번 '상태 전달': A→B인가요, B→A인가요?"처럼 한 번에 묻습니다. 나머지 애매한 점은 묻지 말고 가장 그럴듯한 쪽으로 정한 뒤 마지막에 알립니다.

스펙이 없으면 `project_trace`의 호출 순서를 스펙 대신 씁니다.

### 2. 함수를 기능 블록에 넣는다

`project_classes`를 부르면 파일의 책임, 구역 제목(`[…]`), 함수마다의 주석이 나옵니다.

- 스펙이 있으면 스펙의 참여자가 기능 블록입니다. 주석에 적힌 책임이 맞는 블록에 함수를 넣습니다.
- 스펙이 없으면 파일의 책임과 구역 제목으로 블록을 정합니다. 이름은 "GPS 수신 처리"처럼 책임이 드러나는 한국어로 짓습니다. 참여자는 10개 이하입니다.
- 함수 이름이 아니라 주석을 기준으로 합니다. 주석이 없으면 구역 제목, 그다음은 부르는 함수가 속한 블록을 따릅니다.
- 한 함수는 한 블록에만 넣습니다.
- 스펙에 없는, 같은 블록 안에서 서로 부르는 호출은 그리지 않습니다.

### 3. 코드 근거를 붙인다

`project_trace`로 호출 순서와 줄 번호를 봅니다. 뜻이 분명하지 않으면 `code: true`로 코드를 읽습니다. 메시지마다 다음 셋 중 하나입니다.

| 경우 | 적는 법 |
|---|---|
| 스펙의 문구가 함수 하나에 해당 | `caption`에 스펙의 문구, `text`에 실제 함수 이름, `source`에 그 함수를 부르거나 정의한 줄 |
| 스펙에만 있고 코드에서 못 찾음 | `caption`에 스펙의 문구, `assumed: true` (`text`는 비움) |
| 스펙이 없음 | `text`에 실제 함수 이름, `source`에 부르는 줄. `caption`에는 주석의 짧은 설명을 써도 됨 |

근거를 지어내지 않습니다. 비슷한 함수가 여러 개면 주석이 가장 맞는 것을 고르고, 맞는 것이 없으면 `assumed: true`로 둡니다.

### 4. 상자를 적는다

조건과 반복은 모두 `frames`에 적습니다. 메시지에 `branch`나 `loop`를 적지 않습니다.

- 스펙의 상자 종류, 칸 수, 조건 글자, 겹친 순서를 그대로 옮깁니다.
- 한 번에 하나만 실행되는 갈래는 `alt` 하나의 `operands`에 차례로 넣습니다. else는 `그 외`로 마지막에 넣습니다.
- 서로 무관한 조건은 각각 `opt`입니다.
- 상자가 겹치면 바깥 상자를 먼저 적습니다. "A 이고 B"처럼 한 조건으로 합치지 않습니다.
- `first`와 `last`는 메시지 번호(1부터)이고, 그 갈래에서 일어난 응답까지 넣습니다.

### 5. 그린다

`staruml_draw_custom`으로 그립니다. 참여자의 `role`에는 맡은 책임과 묶은 함수를 적습니다. StarUML의 설명란에 들어갑니다.

```json
{
  "project_root": "C:\\work\\shop",
  "model": "주문 흐름",
  "diagrams": [{
    "type": "sequence",
    "name": "주문 생성",
    "participants": [
      { "id": "u", "name": "고객", "kind": "actor" },
      { "id": "o", "name": "주문 접수", "role": "주문을 검사하고 저장한다. createOrder, validate" },
      { "id": "s", "name": "재고 관리", "role": "재고를 차감한다. decrease" },
      { "id": "p", "name": "결제 연동", "role": "외부 결제사에 결제를 요청한다. pay" }
    ],
    "messages": [
      { "from": "u", "to": "o", "type": "request", "text": "주문 요청", "source": "src/main/java/com/shop/order/OrderController.java:16" },
      { "from": "o", "to": "o", "type": "call", "caption": "주문 항목 검사", "text": "validate", "source": "src/main/java/com/shop/order/OrderServiceImpl.java:20" },
      { "from": "o", "to": "s", "type": "call", "caption": "재고 차감", "text": "decrease", "source": "src/main/java/com/shop/order/OrderServiceImpl.java:22" },
      { "from": "o", "to": "p", "type": "call", "caption": "결제 요청", "text": "pay", "source": "src/main/java/com/shop/order/OrderServiceImpl.java:26" },
      { "from": "p", "to": "o", "type": "return", "text": "결제 결과", "source": "src/main/java/com/shop/pay/PaymentClient.java:7" },
      { "from": "o", "to": "o", "type": "call", "caption": "입금 대기로 표시", "assumed": true },
      { "from": "o", "to": "u", "type": "return", "text": "주문 결과", "source": "src/main/java/com/shop/order/OrderServiceImpl.java:32" }
    ],
    "frames": [
      { "type": "loop", "operands": [{ "guard": "주문 항목마다", "first": 3, "last": 3 }] },
      { "type": "alt", "operands": [{ "guard": "선결제", "first": 4, "last": 5 }, { "guard": "그 외", "first": 6, "last": 6 }] }
    ]
  }]
}
```

오류가 나오면 그 문구대로 고쳐 다시 부릅니다. 스펙의 순서나 상자를 오류를 없애려고 바꾸지 않습니다. 메시지가 30개를 넘으면 스펙의 큰 상자나 단계를 경계로 여러 장으로 나눕니다.

### 6. 알린다

그린 뒤 짧게 적습니다.

- 기능 블록마다 묶은 함수
- 스펙에만 있어서 추정으로 그린 메시지
- 스펙과 코드가 다른 점(순서, 조건, 빠진 호출)
- 묻지 않고 정한 애매한 점

호출 문구 뒤의 `()`는 StarUML 5가 자동으로 붙이는 것이라 없앨 수 없습니다.
