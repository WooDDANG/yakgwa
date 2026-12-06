# TypeScript + Express 백엔드의 MVC 구조

Express는 HTTP 메서드와 경로를 미들웨어·핸들러에 연결하는 `Router`를 제공한다. 라우트와 애플리케이션 로직을 어떤 파일과 디렉터리에 배치할지는 프로젝트에서 정한다. [Express 라우팅 가이드](https://expressjs.com/en/5x/guide/routing/) · [Express FAQ](https://expressjs.com/en/starter/faq/)

## 요청과 응답에서의 MVC 역할

- **Controller**는 요청을 유스케이스 입력으로 해석하고, 실행 결과를 HTTP 상태 코드와 응답으로 바꾼다. `Router`는 앞단에서 메서드·경로를 매칭하고 어떤 미들웨어와 핸들러를 실행할지 정한다. [Express 라우팅 가이드](https://expressjs.com/en/5x/guide/routing/) · [Apple의 MVC 설명](https://developer.apple.com/library/archive/documentation/General/Conceptual/CocoaEncyclopedia/Model-View-Controller/Model-View-Controller.html)
- **View**는 사용자에게 보여 줄 형태를 만든다. 전통적인 서버 렌더링에서는 컨트롤러가 `res.render(view, locals)`로 템플릿에 데이터를 넘기고 Express가 HTML을 전송한다. [Express 템플릿 엔진 가이드](https://expressjs.com/en/5x/guide/using-template-engines/)
- **JSON API의 표현**은 클라이언트가 소비할 필드와 구조를 정하는 응답 변환이다. 컨트롤러나 응답 미들웨어가 응답 객체를 만들면 `res.json()`이 이를 직렬화한다. 사용자 화면은 클라이언트가 렌더링하며, 백엔드의 JSON 응답 변환은 표현 레이어에 속한다. [Express 응답 API](https://expressjs.com/en/5x/api/response/) · [Presentation Domain Separation](https://martinfowler.com/bliki/PresentationDomainSeparation.html)
- **Model**은 도메인의 상태와 규칙을 표현한다. 영속성 모델은 같은 도메인 데이터를 저장할 때의 테이블·컬럼·관계 구조를 표현한다. Repository나 데이터 매핑 코드가 두 표현 사이의 변환을 맡을 수 있다. [Apple의 MVC 설명](https://developer.apple.com/library/archive/documentation/General/Conceptual/CocoaEncyclopedia/Model-View-Controller/Model-View-Controller.html) · [Repository 패턴](https://martinfowler.com/eaaCatalog/repository.html)

Service는 유스케이스의 실행 순서와 여러 작업의 조율을 맡는다. Repository는 조회·저장과 데이터 매핑을 맡는다. 이 역할을 두면 컨트롤러는 HTTP 처리에 집중하고 도메인 규칙을 저장 방식과 독립적으로 실행할 수 있다. [Service Layer 패턴](https://martinfowler.com/eaaCatalog/serviceLayer.html) · [Repository 패턴](https://martinfowler.com/eaaCatalog/repository.html)

## 공개 TypeScript + Express 코드에서 본 구조

- **Directus v12.7.0**은 `controllers/items.ts`에서 라우트 등록과 핸들러를 함께 정의한다. 단일 항목 조회 핸들러는 `ItemsService.readOne()`의 결과를 `{ data }`로 구성하고, 공통 `respond` 미들웨어가 JSON으로 전송한다. [릴리스](https://github.com/directus/directus/releases/tag/v12.7.0) · [라우트 등록과 핸들러](https://github.com/directus/directus/blob/v12.7.0/api/src/controllers/items.ts#L97-L117) · [응답 미들웨어](https://github.com/directus/directus/blob/v12.7.0/api/src/middleware/respond.ts#L108-L114)
- **Unleash v7.6.5**는 기능 플래그 생성 라우트와 핸들러 메서드를 같은 컨트롤러에 둔다. 핸들러는 트랜잭션을 열어 `FeatureToggleService`를 호출한다. 서비스는 이름 검증, 플래그 저장, 환경 연결을 조율하고 `FeatureToggleStore`가 Knex로 행을 저장하고 반환값을 변환한다. [릴리스](https://github.com/Unleash/unleash/releases/tag/v7.6.5) · [라우트 등록](https://github.com/Unleash/unleash/blob/v7.6.5/src/lib/features/feature-toggle/feature-toggle-controller.ts#L403-L422) · [핸들러](https://github.com/Unleash/unleash/blob/v7.6.5/src/lib/features/feature-toggle/feature-toggle-controller.ts#L642-L665) · [서비스](https://github.com/Unleash/unleash/blob/v7.6.5/src/lib/features/feature-toggle/feature-toggle-service.ts#L1145-L1186) · [저장소](https://github.com/Unleash/unleash/blob/v7.6.5/src/lib/features/feature-toggle/feature-toggle-store.ts#L438-L446)
- **Bulletproof Node.js 예제**는 `routes/auth.ts`에 가입 경로, 요청 검증, 핸들러를 함께 둔다. 핸들러는 `AuthService.SignUp()`을 호출하고 결과를 JSON으로 보낸다. 서비스는 주입받은 영속성 모델 `userModel`로 사용자 레코드를 생성한다. [가입 라우트](https://github.com/santiq/bulletproof-nodejs/blob/master/src/api/routes/auth.ts#L10-L33) · [인증 서비스](https://github.com/santiq/bulletproof-nodejs/blob/master/src/services/auth.ts#L38-L51)

## Yakgwa 적용

현재 `/internal/health`는 라우트와 컨트롤러를 별도 파일에 둔다. 라우트에서 경로, 캐시 헤더 설정, 인증 미들웨어를 연결한다. 컨트롤러는 서비스가 모은 MySQL과 하네스 연결 상태를 받아 HTTP `200` 또는 `503`으로 응답한다. [라우트](../../be/src/api/routes/health.route.ts) · [컨트롤러](../../be/src/api/controllers/health.controller.ts) · [연결 상태 서비스](../../be/src/services/connection-health.ts)

의약품 판단 요청의 설계 흐름을 네 레이어에 대응시키면 다음과 같다. [ADR-0004](../adr/0004-layered-backend-architecture.md)

```text
Router → 요청 검증·Controller → 판단 Service
                                   ├─ Repository → MySQL에서 활성 PolicyRelease 데이터 조회
                                   └─ 결정론적 판단 엔진 → PolicyInput과 정책 데이터로 판단
Controller ← Service 결과
Controller → 응답 객체 변환 → res.json()
```

| 레이어                        | 약과에서 맡는 책임                                                               |
| ----------------------------- | -------------------------------------------------------------------------------- |
| 표현 (`api/`, `review/`)      | 라우팅, Zod 요청 검증, 유스케이스 호출, HTTP 상태 코드와 응답 필드 결정          |
| 애플리케이션 (`services/`)    | 활성 `PolicyRelease`의 데이터 조회와 판단 실행을 순서대로 조율                   |
| 도메인 (`policies/`)          | `PolicyInput`과 정책 데이터를 받아 판정 상태와 근거를 순수 함수로 계산           |
| 데이터 접근 (`repositories/`) | Prisma를 사용해 MySQL 데이터를 조회·저장하고 애플리케이션에서 사용할 형태로 변환 |

**적용 제안.** 의약품 판단 API는 `health`의 파일 구성을 따라 라우트에서 미들웨어를 조합하고 컨트롤러에서 검증된 입력을 서비스에 전달한 뒤 결과를 JSON으로 변환한다. JSON 필드 매핑은 컨트롤러 가까이에 두고 여러 핸들러에서 공유해야 할 때 응답 변환 함수로 추출한다. 판단 규칙은 `policies/`에 두면 HTTP나 DB 없이 동일한 입력과 정책 데이터로 실행할 수 있다. [ADR-0004](../adr/0004-layered-backend-architecture.md)
