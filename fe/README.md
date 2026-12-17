# @yakgwa/fe

React + TypeScript + Tailwind CSS를 사용하는 Vite 프로젝트입니다.
루트 pnpm 워크스페이스의 패키지이며 의존성은 저장소 루트의 `pnpm-lock.yaml` 하나로 관리합니다.

## 디자인 화면과 API 연동

현재 브라우저 진입점은 `src/design/DesignApp.tsx`입니다. 시작 화면에서 비회원으로 시작하거나 실제 계정으로 로그인해 보딩패스·약 봉투 UI를 이용합니다. 로그인·회원가입·의약품 검색·판정·기록·프로필 이름은 기존 API와 연결합니다.

- `/`: 시작·로그인, `/lookup`: 간략 2단계·상세 5단계 티켓 입력과 같은 티켓에서 이어지는 절취·분리·약 봉투 전환, `/results`: 전환 완료 후 약 봉투 결과와 판정 상세. 회원은 `/results/:id`에서 로그인 확인 후 해당 기록을 복원하며, 비회원 결과는 현재 화면의 메모리에만 유지합니다.
- `/history`는 서버 세션을 확인한 회원만 접근합니다. 비회원 상단 메뉴는 조회·내 정보이며, 회원은 조회·기록·내 정보를 봅니다. 시작 화면은 로고와 테마 전환 버튼만 표시하고 상단 메뉴와 로그인 버튼은 숨깁니다. 다른 화면의 로그인 메뉴는 조회·안내와 같은 크기와 hover 배경 효과를 사용합니다. 로그인 버튼은 기존 로그인 모달을 열고, 조회 중 로그인하면 입력과 현재 화면을 보존합니다. PC·모바일 모두 상단 메뉴를 사용합니다.
- 조회 화면은 출발지 및 도착지·소지 예정 약 목록·약 상세 정보의 3단계입니다. 약 이름을 누르면 상세 정보를 확인할 수 있습니다. 담은 약의 긴 이름과 제조사는 PC와 모바일 모두 한 줄로 줄여 표시합니다.
- PC에서는 기존 500px 입력 영역과 검색 드롭다운을 사용합니다. 600px 이하에서는 티켓이 내용에 맞춰 늘어나고 페이지 전체가 스크롤됩니다. 전체 화면 약 검색에서 여러 약을 연속으로 담을 수 있고 검색 결과만 스크롤됩니다. 약 상세 정보는 약 이름 아래에서 수량을 조절합니다. 조회 중에는 티켓 너비를 유지한 채 입력 영역을 접고 제목과 진행률을 함께 표시합니다.
- 결과는 상태 아이콘·은색 약 봉투·판정 요약표를 약마다 한 줄에 표시합니다. 표시 상태는 시안의 반입 금지·확인 필요·반입 가능 3종이며 기존 판단 보류는 확인 필요로 묶되 내부 판정 코드는 유지합니다. 개수도 같은 기준으로 합산하고 금지·확인·가능 순으로 정렬합니다. 주의 상태 강조 설정은 봉투의 약명 색상에 반영하며 기본 상태 아이콘과 배지는 항상 표시합니다.
- 약 봉투와 판정 결과 상세보기는 판정 모달을, 약품 정보 상세보기는 별도 약품 모달을 엽니다. 두 모달은 선택한 약의 동일한 데이터를 사용합니다. 약품 주성분 목록은 기본적으로 약 5줄(116px) 높이에서 내부 스크롤하며, 모바일 조회·결과 화면에서는 모달 본문과 함께 스크롤합니다. 판정 표는 4열 여정 정보와 대분류·사유·설명 열로 구성하며, 펼친 근거의 인용과 원문 링크는 PC에서 같은 행에 표시합니다. 근거는 처음에 모두 펼치고 항목별로 독립적으로 접거나 다시 펼치며 실제 주소가 없는 근거에는 링크를 만들지 않습니다. 약품 정보·규칙별 근거·정책 버전·확인일은 서버 응답에서 가져오고 없는 값은 미제공으로 표시합니다. 목록과 상세 모달에는 판정의 범위와 면책 안내를 유지합니다. 서버가 추가 질문을 반환하면 같은 판정 세션에 답변을 전송합니다.
- 결과 목록은 760px 이하에서 봉투 위·요약표 아래로 배치하고, 600px 이하에서는 판정별 탭과 가로 스와이프로 한 번에 한 약품을 표시하고 모달 표를 세로로 전환합니다. 모달은 좌우 16px 여백과 내부 스크롤·하단 닫기 버튼을 제공하며 배경 클릭·Escape·초점 복원과 모션 감소 설정을 지원합니다. 결과용 정적 봉투·알약·패턴은 개별 SVG와 Tailwind 클래스로 구성합니다.
- 새로고침 시 `/auth/me`로 세션을 복원합니다. 로그인·회원가입·이름 변경·로그아웃과 기록 초기화는 API 성공 후 반영하며 실패 시 오류를 안내합니다. 조회 중 진행률은 화면 전환용이고 실제 처리율이 아닙니다. 결과 이동은 판정 API 성공과 화면 전환 완료 후 수행합니다.
- 기록 화면은 시안의 세로 탑승권을 PC 3열·태블릿 2열로 표시합니다. 모바일(600px 이하)은 좌우 스와이프 한 번에 카드 한 장씩 표시하며 처음·마지막에서 순환하지 않습니다. 카드 아래에는 `현재 번호/불러온 기록 수`만 표시하고 방향키로도 이동할 수 있습니다. 조회일·출발/도착·상태별 수량·검색한 약 목록과 결과 다시 보기를 제공하며, 남색·파란색 패턴 띠는 장식용으로 번갈아 표시합니다. 위아래 가장자리는 일정 간격의 작은 홈과 양 끝 모서리 절취를 사용하며 중앙 점선 양끝은 실제 배경이 비치는 반원형 마스크로 처리합니다. 기록 카드의 표시 문구는 시안의 반입 불가·성분 주의·반입 가능을 사용하고 내부 판정 코드는 유지합니다. 검색한 의약품 목록은 PC에서 3행 높이(111px)로 고정하고, 모바일에서는 화면 높이에 맞춘 세 줄을 위에서부터 채웁니다. 3개 이하는 기존 순서로 모두 표시하고, 4개 이상이면 반입 불가·성분 주의·반입 가능 순서로 우선한 3개만 표시합니다. 같은 상태는 기존 순서를 유지하며 총종수·상태별 개수·전체 결과는 모든 약을 기준으로 합니다. 결과 다시 보기는 서버에 저장된 기록 상세를 조회한 뒤 결과로 이동하며 새로운 판정을 요청하지 않습니다. 상세 조회 실패 시 목록에 남습니다. 약 이름을 누르면 약품 상세 모달이 열립니다. 개별 기록은 카드에서 삭제를 선택하고 확인한 뒤 삭제하며, 전체 초기화는 내 정보에서 확인 후 수행합니다.
- 내 정보는 제공된 마스코트와 위아래로 펼친 여권 디자인을 사용합니다. 회원은 서버의 이름·이메일과 자주 가는 국가·복용약 보관함·지원/약관·계정 메뉴를 봅니다. 국가 통계와 복용약 보관함은 API가 없어 화면에 예시임을 표시합니다. 복용약은 본문에 최대 3개를 표시하고, 총 3개 이상이면 더보기 모달에서 전체 목록을 내부 스크롤로 확인합니다. 프로필 편집은 이름만 변경하며 주의 상태 강조 설정은 표시하지 않습니다. 비회원은 `/profile`에서 비회원 여권 시안과 로그인 버튼을 표시하고 계정 작업을 비활성화합니다. 이 로그인은 완료 후 같은 프로필 화면으로 돌아옵니다. 이름 편집·기록 초기화·로그아웃은 실제 API를 사용합니다. 회원 탈퇴는 서버 기능이 없으므로 준비 중 안내만 표시하며 기록이나 계정을 삭제하지 않습니다.
- 관리자 디자인은 `/admin`(운영 현황), `/admin/usage`(사이트 사용 내역), `/admin/policies`(AI 정책 판단 기록), `/admin/policies/:id`(판단 상세), `/admin/metrics`(시스템 운영 척도)에서 직접 확인합니다. 통계·차트·수정안은 일관된 예시 데이터이며 관리자 API나 실제 권한 인증을 사용하지 않습니다. 필터·기간·페이지 이동·승인/거절·재시도는 데모 화면의 상태로 처리하고, 승인 불가 수정안의 작업은 비활성화합니다. 모바일에서는 메뉴를 접고 차트를 세로 배치하며 넓은 표 내부만 가로 스크롤합니다. 기존 `/maintenance` 읽기 API 화면은 별도로 유지합니다.

- 텍스트 버튼에는 hover 그림자를 적용하지 않습니다. 결과 요약의 두 상세보기 버튼과 근거 펼치기 버튼은 hover 배경·그림자·이동 효과도 제외하며 클릭과 키보드 초점 동작은 유지합니다.
- 클릭은 최상위 이벤트 처리에서 `console.log("[약과 UI]", { action, screen })`로 기록하고, 이동·모달·선택 상태·안내로 반응합니다. 로그인 입력값은 기록하지 않습니다.
- API 호출과 계약은 기존 `features/`, `api/` 모듈을 재사용합니다. 추가 질문은 BE가 발급한 질문만 표시합니다. 유지보수 직접 경로는 기존 읽기 API 화면을 유지합니다.
- 디자인 헤더는 제공된 투명 PNG 원본 `public/images/design/yakgwa-logo.png`를 사용합니다. 프로필 마스코트 원본은 `public/images/design/profile-mascot.png`입니다. 패턴은 기존 SVG를 공유하며 새로운 계정·관리자 화면도 디자인 컴포넌트별로 분리했습니다.
- 영문·숫자 라벨은 로컬 Montserrat 가변 글꼴을 사용합니다. 원본과 라이선스: [Google Fonts](https://github.com/google/fonts/tree/main/ofl/montserrat), `public/fonts/licenses/montserrat.txt`.
- 제목 Gowun Batang은 `public/fonts/gowun-batang/`의 WOFF2 파일로 제공하며 라이선스는 `public/fonts/licenses/gowun-batang.txt`에 있습니다. 출처: [Google Fonts](https://github.com/google/fonts/tree/main/ofl/gowunbatang). 본문은 기존 Noto Sans KR입니다.
- 시작·로그인 배경의 달·비행기·구름은 제공된 원본을 `public/images/design/sky/`에 보관합니다. 새 `약 (3)` 폴더의 네 구름을 무작위로 골라 240~420초 동안 가로 이동시키고, 화면 밖에서 이미지와 속도를 다시 선택합니다. 구름 하단 일부는 화면 아래에 가려집니다. 비행기는 수정 전과 같은 경로를 26초 주기로 이동하고, 지나간 위치에 고정된 점선 잔상이 4초에 걸쳐 사라집니다. 모션 감소 설정과 비활성 탭에서는 장식을 멈춥니다. 로그인·시작 버튼, 티켓 하단·절취 가장자리, 결과 카드 제목, 두 상세 모달은 제공된 57×56 SVG 원본 `public/images/design/pattern.svg`를 공유합니다. `DesignPattern`의 CSS 마스크로 원본 문양·크기를 유지하며 배경에 맞게 문양 색상과 불투명도만 조절합니다.
- 디자인 아이콘은 `public/images/design/<이름>.svg`의 원형 placeholder입니다. 파일명과 `viewBox="0 0 24 24"`를 유지하고 내부 도형만 교체하면 `DemoIcon`의 모든 사용처에 반영됩니다. CSS 마스크로 글자색을 적용합니다.
- 배경·버튼·입력·모달·아코디언·티켓 전환은 제공된 ani-demo의 움직임을 반영했습니다. 효과는 디자인 화면으로 범위를 제한하며 reduced motion 설정과 화면 이동 시 정리를 지원합니다. 입력 오류와 동작 알림은 하단 고정 알림으로 표시합니다.
- 조회 전환은 원본처럼 목록을 800ms 동안 모으면서 높이를 650ms 동안 접고, 왼쪽부터 절취한 종이를 위아래로 분리한 뒤 약 봉투를 표시합니다. 진행률은 모션 감소 설정에서도 1초마다 20%씩 증가하여 5초에 완료하며, 주황색 절취 가이드는 표시하지 않습니다. 조회 중 제목은 “반입 규정을 조회하고 있어요”로 유지하며 티켓 하단 패턴은 입력·조회 가능·로딩 상태 모두에 표시합니다. 로딩 봉투는 최대 320×380px의 세로형이며 봉투 전환 전후 진행률 위치를 유지합니다. 절취 전 100ms·분리 후 200ms의 짧은 대기와 티켓 퇴장 800ms는 원본 프로토타입에 맞췄습니다. 빈 화면 대기는 없고 봉투 등장은 500ms입니다. 봉투는 단색 회색 표면 위로 흰빛 점무늬 물결이 흐릅니다. 점격자는 표면에 고정하고 흰빛 곡선이 2.6초 동안 위에서 중앙을 지나 아래로 흐릅니다. 모션 감소 설정에서는 정적인 물결을 표시하고 비활성 탭에서는 움직임을 멈춥니다. 로딩 전용 핀·비행기 SVG는 공통 임시 아이콘과 분리했습니다.
- 시작 화면의 움직이는 배경은 [ShaderGradient](https://github.com/ruucm/shadergradient)의 React 렌더러를 지연 로딩합니다. 전달받은 색상·카메라·파동 값을 사용하고 편집기 보조축은 숨깁니다. 화면 비율에 맞춰 평면의 가로·세로 범위를 확장해 넓은 화면에서도 배경 경계가 보이지 않도록 합니다. WebGL 미지원·로딩 실패 시 동일 팔레트의 그라디언트를 표시하며, 모션 감소·비활성 탭에서는 렌더링을 멈춥니다. 설정은 `src/design/motion/shader/gradientSettings.ts`에서 관리합니다. 패키지 셰이더와 호환되는 Three.js 0.169.0을 고정합니다.
- 공통 디자인 값은 `color.css`와 `tokens.css`의 `pass-*` 토큰에 추가했습니다. 기존 반응형 기준·빌드 설정은 유지하고 ShaderGradient와 필수 렌더링 의존성만 추가했습니다.

정적 레이아웃 검증에는 `pnpm --filter @yakgwa/fe build` 후 `pnpm --filter @yakgwa/fe preview`를 사용할 수 있습니다. 인증·검색·판정·기록을 확인하려면 아래 실행 안내에 따라 BE도 실행해야 합니다.

## 실행

저장소 루트에서 실행합니다.

```sh
pnpm install
pnpm --filter @yakgwa/fe dev
```

worktree에서 실행할 때는 루트에서 `pnpm dev:fe`(BE는 `pnpm dev:be`)를 사용합니다([앱 실행 안내](../docs/agents/run-app.md)).

개발 서버가 출력한 주소로 접속하면 됩니다.

FE는 루트 `.env`의 `VITE_API_BASE_URL`(기본값 `/api`)을 기준 경로로 API를 호출합니다. 개발 서버는 `/api/` 요청을 `http://localhost:<BE_PORT>`의 로컬 BE로 넘깁니다. `BE_PORT`도 루트 `.env`에서 읽으며, 없으면 `3000`을 씁니다. 검색을 확인하려면 BE를 먼저 실행합니다(`pnpm --filter @yakgwa/be dev`).
배포 환경에서는 nginx의 `/api/` 프록시가 같은 역할을 합니다.

## 스타일 작성

화면 스타일은 각 컴포넌트의 Tailwind CSS 유틸리티 클래스로 작성합니다.
Tailwind는 `@tailwindcss/vite` 플러그인과 `src/styles/tailwind.css`를 통해 적용됩니다.

```tsx
<div className="flex items-center gap-4 rounded-lg bg-teal p-4 text-white shadow-card">
  Tailwind CSS를 사용할 수 있습니다.
</div>
```

- Tailwind 클래스는 JSX의 `className`에 완성된 문자열로 작성합니다.
- 공통 디자인 값은 `src/styles/color.css`와 `src/styles/tokens.css`의 `@theme`에서 관리하며 `bg-teal`, `text-muted`, `font-ticket`처럼 사용합니다.
- 브라우저 기본 설정과 키보드 포커스 스타일만 `src/styles/global.css`의 `@layer base`에 작성합니다.
- 기존 화면 스타일을 유지하기 위해 Preflight(기본 스타일 초기화)는 제외했습니다. 테두리가 필요하면 `border border-solid`처럼 테두리 스타일도 지정합니다.
- 반응형 접두사 `tablet:`, `mobile:`, `compact:`는 각각 최대 760px, 600px, 400px에 적용됩니다. 정의는 `src/styles/tailwind.css`에 있습니다.
- SVG는 개별 파일로 유지하고, 아이콘 크기·색상·마스크 스타일은 `Icon`의 Tailwind 클래스로 적용합니다.

### 공통 그림자

그림자 값은 `src/styles/tokens.css`에서 한 번만 정의합니다.

| Tailwind 클래스     | 사용 영역        |
| ------------------- | ---------------- |
| `shadow-control`    | 검색 입력 컨트롤 |
| `shadow-card`       | 메인 조회 카드   |
| `shadow-header`     | 공통 헤더        |
| `shadow-navigation` | 하단 메뉴        |
| `shadow-popover`    | 검색 결과 목록   |
| `shadow-modal`      | 상세보기 모달    |

설정 방식은 [Tailwind의 테마 문서](https://tailwindcss.com/docs/theme)와 [Preflight 제외 안내](https://tailwindcss.com/docs/preflight#disabling-preflight)를 참고합니다.

### 원본 디자인 값

- 사용자 화면은 라이트 모드로 시작합니다. 달 버튼으로 선택한 테마는 브라우저의 `yakgwa.theme`에 저장합니다. 관리자·유지보수 화면과 PDF·Excel 파일은 기존 색상을 유지합니다.
- `src/styles/color.css`에서 기본 색상과 다크 모드의 같은 용도별 색상을 관리합니다. 그라디언트와 글꼴, 그림자는 `src/styles/tokens.css`에서 관리합니다.
- `src/main.tsx`에서 Noto Sans KR과 Source Code Pro의 Fontsource 가변 글꼴을 불러옵니다. 폰트 파일은 빌드에 포함되며 외부 폰트 서버에 요청하지 않습니다.
- Noto Sans KR은 본문·제목·버튼·레이블에 적용하며 서비스 배지의 350 굵기도 가변 글꼴로 표현합니다.
- 티켓 헤더와 국가명은 Source Code Pro를 우선 지정합니다. 해당 글꼴에 없는 한글은 Noto Sans KR로 표시합니다.
- 데스크톱은 전달받은 크기·굵기·줄 높이·자간(px)을 적용합니다. 모바일에서는 제목·국가명·로고·배지를 축소하고 검색 입력은 16px을 유지합니다.
- 헤더 로고는 `public/images/logo.svg` 파일을 이미지로 표시합니다. 워드마크도 SVG에 포함되어 별도 로고 폰트는 필요하지 않습니다.
- 아이콘은 `src/assets/icons/`의 개별 파일로 관리하며, TSX에 SVG 도형을 작성하지 않습니다. `Icon`에서 단색 SVG 아이콘은 CSS 마스크로 현재 글자색을 적용하고 다색 알약 아이콘은 `pill.png` 이미지로 표시합니다. 빌드 결과에도 아이콘은 별도 SVG·PNG 파일로 포함됩니다.

## 페이지

- `/`: 메인 페이지 — 서비스의 주요 의약품 반입 조회 화면
- `/history`: 기록 페이지 — 이전 조회 기록
- `/guide`: 안내 페이지 — 서비스 이용 방법
- `/maintenance`: 유지보수 실행 목록 — 읽기 전용 시연 화면
- `/maintenance/:runId`: 유지보수 실행 상세 — 읽기 전용 시연 화면

하단 공통 메뉴(`PageNavigation`)의 **조회(`/`) / 기록(`/history`) / 안내(`/guide`) / 점검(`/maintenance`)** 4개 버튼으로 이동합니다. 현재 페이지는 민트색으로 표시됩니다.
기존 `/info` 주소는 `/guide`로 이동하며, 정의되지 않은 경로는 `/`로 이동합니다.

### 메인 조회 화면

- 출발 국가는 BE `GET /api/countries`의 `origin`(대한민국)으로 고정해 표시합니다. 도착 국가는 같은 응답의 `destinations`에서 고르며 첫 목적지가 기본값입니다. 국가 목록을 불러오는 중이거나 실패하면 조회를 막고 다시 시도 버튼을 안내합니다.
- 의약품 검색은 `GET /api/medications?q=`를 호출합니다. 입력을 멈추고 250ms가 지나면 요청하며, 이전 검색어의 늦은 응답은 버립니다. 검색 결과와 담은 약에는 상품명과 WHO INN 기준 함량, 제형, 업체명을 함께 표시하고, 제품 사진(`imageUrl`)이 없으면 기본 이미지를 표시합니다.
- 검색 중, 결과 없음, 입력 오류(400), 정책 버전 사용 불가(503), 서버 연결 실패(연결 오류, 프록시의 502·504)를 각각 다른 문구로 안내합니다.
- 담은 약마다 소지 수량(양의 정수)과 함량 기준 단위를 입력할 수 있습니다. 비워 두면 수량 없이 판정합니다.
- 상세보기는 `GET /api/medications/{medicationId}`로 기본 정보·전문/일반 구분·허가 용법과 국가별 반입 요약(확인 범위 내 제한 미발견·조건부, 제한, 판단 보류), 최근 업데이트, 정책 버전·면책 고지를 모달에 표시합니다.
- 조회는 `POST /api/assessments`로 담은 약 전체를 판정하고 같은 화면에 결과를 보여 줍니다. 적용 범위·판정 한계 배너(`ScopeBanner`: 적용·제외 범위와 규제 영역별 coverage 칩, 판정 한계 펼침), 검토일·정책 버전·품목 데이터 버전(`medicationDataVersion`), 상태별 개수, 약별 `displayLabel`·이유·다음 행동·**필요 절차(`requiredProcedures`)**·**원문 인용 근거(`EvidenceLinks`)**, WHO INN 성분별 총량·품목별 기여량(확정할 수 없으면 확인된 소계), 참고 자료·면책 고지를 표시합니다. 판정 상태는 색만으로 구분하지 않고 아이콘과 텍스트 라벨을 함께 씁니다. 판정을 기다리는 동안에는 조회를 다시 보낼 수 없고, 결과에서 돌아가면 담은 약·수량·목적지가 그대로 남습니다.
- 결과 화면의 추가 질문은 4종(`quantity`, `boolean`, `enum`, `date`)과 모든 종류 공통 `모름`을 지원합니다. 품목 질문은 해당 품목 카드 안에서, 여행 전체 질문(`medicationId === null`)은 품목 목록 위 `여행 전체 추가 질문` 영역에서 답하며, 계약 밖의 구 `kind`는 입력 없이 확인 필요 안내만 표시합니다.
- 판정 세션(`sessionId`, ADR-0010): 추가 질문에 답해 다시 판정할 때는 직전 응답의 `sessionId`를 함께 보냅니다. 정책 버전이 바뀌었거나 세션이 만료돼 `409`를 받으면 이전 결과를 유지한 채 인라인 경고를 띄우고 `sessionId` 없이 1회 자동 재판정합니다. 재판정이 끝나면 토스트를 띄우고 새로 생긴 질문은 `새 질문` 배지·테두리로 강조하며, 새 결과에 없는 질문의 답은 정리합니다.
- 최근 검색 기록은 BE 조회 기록(`GET /api/assessments/history?limit=2`)의 최근 2개를 표시하며, 판정이 끝나면 다시 불러옵니다. 누르면 기록 상세(`GET /api/assessments/history/{historyId}`)의 당시 요청 입력으로 목적지·약 목록·수량·단위를 다시 채웁니다. 품목 정보는 약 상세 API로 가져옵니다.
- 초기화, 도착 국가 변경, 최근 검색 복원 시 저장해 둔 추가 질문 답도 함께 초기화되며(약을 빼면 해당 약의 질문 답만 제거), 초기화하면 담은 약과 수량이 비워지고 도착 국가는 기본 목적지로 돌아갑니다.

### 기록 화면

- 이 브라우저 세션의 BE 조회 기록을 최신순으로 10개씩 불러오고, 더 보기로 다음 기록을 이어 불러옵니다. 기록이 없으면 빈 목록을 안내합니다.
- 기록 카드는 목적지, 조회 시각, 정책 버전, 대표 제품 사진, 약별 `displayLabel`을 표시합니다.
- 상세보기는 `GET /api/assessments/history/{historyId}`의 조회 당시 스냅샷을 판정 결과와 같은 형태로 보여 주며 스냅샷임을 정책 버전과 함께 밝힙니다. 없는 기록(404)은 안내합니다.
- 재조회는 조회 당시의 목적지·약·수량·단위로 최신 정책 버전 기준 판정을 다시 받아 새 결과를 보여 줍니다. 목록 카드에서 재조회하면 기록 상세에서 당시 요청 입력을 먼저 불러옵니다.
- 삭제는 카드 안에서 한 번 더 확인한 뒤 `DELETE /api/assessments/history/{historyId}`를 요청합니다. 성공(204)하면 카드를 지우고, 이미 없는 기록(404)이나 실패는 안내한 뒤 목록을 새로 불러옵니다.

### 유지보수 실행 시연 화면

- `/maintenance`와 `/maintenance/:runId`는 하단 **점검** 메뉴로 이동하거나 직접 접속해 볼 수 있는 읽기 전용 시연 화면입니다. 실행 시작·승인·반려 동작은 제공하지 않습니다.
- 목록과 상세 화면은 진행 중(`QUEUED`·`RUNNING`)인 실행이 있는 동안 `useApiGet`의 조건부 폴링으로 BE 읽기 API(`/api/maintenance-runs`, `/api/maintenance-runs/:runId`)를 주기적으로 갱신합니다.
- 목록 카드에서는 실행 결과 배지와 함께 점검 내역에서 도출된 반영 방식 배지(`applyModes`: `데이터 수정`·`코드 수정 필요`·`코드 수정안`)를 표시합니다.
- 상세 화면에서는 실행 결과 배지, 입력 종류·대상·시각, 진행 기록, **출처 점검 내역(`SourceChecks`, `WordDiff`: 출처별 버전 라벨 `v3 → v4`, 단어 단위 변경 비교, 한국어 번역, AI 판단 및 분류 이유, 반영 방식)**, 수정안별 기준 커밋·승인 가능 여부·공식 근거와 원문 스냅샷 보기 링크(`/api/maintenance-runs/:runId/snapshots/:sha256`)·정책 diff·대표 입력의 변경 전후 판정·검증 시도·독립 정답 결과·사람 확인 필요 항목·변경 보고서를 표시합니다. 재검증 실행과 원본 수정안 사이를 오가는 양방향 링크도 제공하며, 수정안이 없는 실행은 변경 보고서를 바로 보여 줍니다.

안내 페이지(`/guide`)는 기본 이용 안내 화면입니다.

## 구조

```text
scripts/
  generate-contracts.mjs       # contracts/assessment/*.schema.json에서 FE 타입 생성·검사
src/
  api/
    client.ts                  # 공통 JSON 요청(GET·POST·DELETE), 오류 code 해석, API 실패 종류 분류
    failureMessages.ts         # API 실패 종류별 공통 안내 문구
    useApiGet.ts               # GET 요청 상태(불러오는 중·실패·성공), 조건부 폴링과 다시 시도
  assets/
    icons/                     # 개별 SVG·PNG 아이콘 파일 (checklist, pill, history, info, status-* 등)
  components/
    AssessmentReport/          # 판정 결과·조회 기록 스냅샷 공통 결과 화면
      AssessmentReport.tsx     # 결과 본문·품목 카드·필요 절차·여행 전체 추가 질문 배치
      FollowUpQuestion.tsx     # 추가 질문 카드와 걸린 기준 표시
      followUpFields.tsx       # quantity·boolean·enum·date 입력과 모름·질문 상태 표시
      IngredientTotals.tsx     # WHO INN 성분별 총량·품목별 기여량
      ReassessmentNotice.tsx   # 409 자동 재판정 인라인 경고와 완료 토스트
      ScopeBanner.tsx          # 적용 범위·제외 범위와 규제 영역별 coverage·판정 한계 배너
    EvidenceLinks/             # 판정 근거 공식 원문 링크 및 원문 인용 표시
    History/                   # 조회 기록 카드(HistoryCard)·스냅샷 모달(HistorySnapshot)·시각·안내 문구
    Icon/                      # 이미지 파일 매핑(iconSources.ts)과 공통 아이콘 표시
    MedicationDetailsModal/    # 의약품 상세 정보와 국가별 반입 요약 모달
    MedicationList/            # 추가한 약 목록과 수량 입력
    MedicationSearch/          # 이름·성분 검색
    PageNavigation/
      PageNavigation.tsx       # 하단 4개 페이지 이동 메뉴 (조회 · 기록 · 안내 · 점검)
    ProductImage/              # 제품 사진 또는 기본 이미지
    RunOutcomeBadge/           # 유지보수 실행 상태·결과 배지
    RunProposal/               # 유지보수 수정안 근거·스냅샷·diff·영향·검증·독립 정답 표시
    SiteHeader/                # 로고와 서비스 이름
    SourceChecks/              # 공식 출처별 점검 내역(SourceChecks.tsx)과 단어 단위 비교(WordDiff.tsx)
    StatusBadge/               # 판정 상태의 아이콘·텍스트 라벨
    TravelTip/                 # 이용 안내 연결
    TripTicket/                # 국가 선택(CountrySelect.tsx)과 출발·도착 티켓·최근 검색(TripTicket.tsx)
  contracts/
    assessment.generated.ts    # contracts/assessment/*.schema.json에서 생성된 TS 타입
  features/
    assessment/
      types.ts                 # 판정 상태·근거·판정 요청과 결과 타입
      useAssessment.ts         # 판정·추가 질문 재판정·409 자동 재판정과 오류 안내
    countries/
      useCountries.ts          # 목적지 국가 목록과 국가 이름 조회
    history/
      historyDetail.ts         # 조회 기록 상세(스냅샷·당시 요청 입력)와 재조회 요청
      useHistoryList.ts        # 조회 기록 목록, 이어 불러오기, 다시 불러오기
    maintenance/
      format.ts                # 유지보수 상태·결과·단계·반영 방식·차단 사유 라벨과 폴링 주기
      types.ts                 # 유지보수 실행 목록·상세·출처 점검·수정안 타입
    medication-search/
      format.ts                # 함량·제형·업체 표시 문구와 수량 단위
      types.ts                 # 의약품(BE 응답 형태) 타입
      useMedicationResults.ts  # 검색어 지연 요청과 검색 결과 상태
      useMedicationSearch.ts   # 조회 화면 상태(목적지·담은 약·수량)와 동작
  pages/
    MainPage.tsx               # 메인 조회 페이지 조합
    HistoryPage.tsx            # 기록 페이지(기록 목록·스냅샷·재조회)
    MaintenanceRunsPage.tsx    # 유지보수 실행 목록 페이지(읽기 전용 시연)
    MaintenanceRunPage.tsx     # 유지보수 실행 상세 페이지(출처 점검·수정안·변경 보고서)
    GuidePage.tsx              # 이용 안내 페이지
  styles/
    color.css                  # 라이트·다크 색상
    tokens.css                 # Tailwind 공통 글꼴·그림자·그라디언트
    global.css                 # 브라우저 기본 설정·공통 포커스
    tailwind.css               # Tailwind 진입점·반응형 접두사·공통 버튼 클래스
  test/                        # Vitest 공통 설정, API 목, 판정 fixture, 렌더 헬퍼
  App.tsx                      # 라우트와 공통 레이아웃
  main.tsx                     # 진입점, 웹폰트 로드와 BrowserRouter
```

## 검증 및 빌드

```sh
pnpm --filter @yakgwa/fe contracts:generate
pnpm --filter @yakgwa/fe contracts:check
pnpm --filter @yakgwa/fe typecheck
pnpm --filter @yakgwa/fe lint
pnpm --filter @yakgwa/fe test
pnpm --filter @yakgwa/fe build
pnpm --filter @yakgwa/fe preview
```

모든 `pull_request`와 `main` 푸시마다 GitHub Actions의 Frontend CI가 `contracts:check` → `typecheck` → `lint`(oxlint) → `test`(18개 파일, 143개 테스트) → `build` 순서로 실행합니다(`main`이 아닌 브랜치를 base로 한 PR은 FE·계약 관련 경로가 바뀐 경우에만 실행).
`test`는 Vitest와 React Testing Library로 jsdom 환경에서 화면을 렌더링해 검증합니다. 테스트 파일은 대상 옆에 `*.test.tsx`로 둡니다.
`build`는 TypeScript 검사 후 `dist/`에 배포 파일을 생성합니다.
배포 서버에서는 `/history`, `/maintenance`, `/maintenance/:runId`, `/guide` 등의 경로에 직접 접속하거나 새로고침할 때도 `index.html`을 제공하도록 SPA fallback을 설정합니다.
