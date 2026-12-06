# @yakgwa/fe

React + TypeScript + Tailwind CSS를 사용하는 Vite 프로젝트입니다.
루트 pnpm 워크스페이스의 패키지이며 의존성은 저장소 루트의 `pnpm-lock.yaml` 하나로 관리합니다.

## 실행

저장소 루트에서 실행합니다.

```sh
pnpm install
pnpm --filter @yakgwa/fe dev
```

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
- 공통 디자인 값은 `src/styles/tokens.css`의 `@theme`에서 관리하며 `bg-teal`, `text-muted`, `font-ticket`처럼 사용합니다.
- 브라우저 기본 설정과 키보드 포커스 스타일만 `src/styles/global.css`의 `@layer base`에 작성합니다.
- 기존 화면 스타일을 유지하기 위해 Preflight(기본 스타일 초기화)는 제외했습니다. 테두리가 필요하면 `border border-solid`처럼 테두리 스타일도 지정합니다.
- 반응형 접두사 `tablet:`, `mobile:`, `compact:`는 각각 최대 760px, 600px, 400px에 적용됩니다. 정의는 `src/styles/tailwind.css`에 있습니다.
- SVG는 개별 파일로 유지하고, 아이콘 크기·색상·마스크 스타일은 `Icon`의 Tailwind 클래스로 적용합니다.

### 공통 그림자

그림자 값은 `src/styles/tokens.css`에서 한 번만 정의합니다.

| Tailwind 클래스     | 사용 영역                |
| ------------------- | ------------------------ |
| `shadow-control`    | 검색 입력·사진 검색 버튼 |
| `shadow-card`       | 메인 조회 카드           |
| `shadow-header`     | 공통 헤더                |
| `shadow-navigation` | 하단 메뉴                |
| `shadow-popover`    | 검색 결과 목록           |
| `shadow-modal`      | 상세보기 모달            |

설정 방식은 [Tailwind의 테마 문서](https://tailwindcss.com/docs/theme)와 [Preflight 제외 안내](https://tailwindcss.com/docs/preflight#disabling-preflight)를 참고합니다.

### 원본 디자인 값

- `src/styles/tokens.css`에서 등록 색상 13개, 티켓 그라디언트 2개, 글꼴, 공통 그림자를 관리합니다. 로고·보조 아이콘·구분선의 별도 색상은 컴포넌트에 유지합니다.
- `src/styles/fonts.css`에서 Noto Sans KR과 Source Code Pro의 Fontsource 가변 글꼴을 불러옵니다. 폰트 파일은 빌드에 포함되며 외부 폰트 서버에 요청하지 않습니다.
- Noto Sans KR은 본문·제목·버튼·레이블에 적용하며 서비스 배지의 350 굵기도 가변 글꼴로 표현합니다.
- 티켓 헤더와 국가명은 Source Code Pro를 우선 지정합니다. 해당 글꼴에 없는 한글은 Noto Sans KR로 표시합니다.
- 데스크톱은 전달받은 크기·굵기·줄 높이·자간(px)을 적용합니다. 모바일에서는 제목·국가명·로고·배지를 축소하고 검색 입력은 16px을 유지합니다.
- 헤더 로고는 `public/images/logo.svg` 파일을 이미지로 표시합니다. 워드마크도 SVG에 포함되어 별도 로고 폰트는 필요하지 않습니다.
- 아이콘은 `src/assets/icons/`의 개별 파일로 관리하며, TSX에 SVG 도형을 작성하지 않습니다. `Icon`에서 단색 SVG 아이콘은 CSS 마스크로 현재 글자색을 적용하고 다색 알약 아이콘은 `pill.png` 이미지로 표시합니다. 빌드 결과에도 아이콘은 별도 SVG·PNG 파일로 포함됩니다.

## 페이지

- `/`: 메인 페이지 — 서비스의 주요 화면
- `/records`: 기록 페이지 — 이전 확인 기록
- `/guide`: 안내 페이지 — 서비스 이용 방법
- `/about`: 설명 페이지 — 서비스 소개

하단 공통 메뉴의 조회 / 기록 / 안내 버튼으로 이동합니다. 현재 페이지는 민트색으로 표시됩니다.
서비스 소개 메뉴 버튼은 숨겼으며, `/about` 주소로 직접 접속할 수 있습니다.
기존 `/info` 주소는 `/guide`로 이동합니다.

메인 조회 화면은 첨부 시안을 바탕으로 구성한 반응형 화면입니다.
국가 선택, 실제 의약품 검색·추가·삭제, 최근 검색 불러오기, 초기화를 지원합니다.
약 목록은 빈 상태로 시작합니다.
의약품 검색은 BE의 `GET /api/medications?q=`를 호출합니다. 입력을 멈추고 250ms가 지나면 요청하며, 이전 검색어의 늦은 응답은 버립니다.
검색 결과와 담은 약 목록에는 상품명과 WHO INN 기준 함량, 제형, 업체명을 함께 표시해 이름이 같은 품목을 구분합니다. 담은 약은 제품 사진(`imageUrl`)이 없으면 기본 이미지를 표시합니다.
검색 중, 결과 없음, 입력 오류(400), 정책 버전 사용 불가(503), 서버 연결 실패(연결 오류, 프록시의 502·504)를 각각 다른 문구로 안내합니다.
초기화하면 선택한 약이 비워지고 국가는 대한민국 → 일본으로 돌아갑니다.
상세보기는 선택한 의약품의 상품명·성분·함량·제형·업체와, BE가 제공하면 분류를 모달에 표시합니다. 닫기·확인 버튼, Escape 키 또는 배경 클릭으로 닫을 수 있습니다.
사진 검색은 브라우저 기본 `alert('준비중')`을 표시합니다.
조회 버튼도 선택 조건을 최근 검색에 반영한 뒤 같은 alert를 표시합니다. 약을 선택하지 않으면 추가 안내를 표시합니다.
최근 검색은 하드코딩된 초기 데이터 없이 빈 목록으로 시작합니다. 조회한 조건은 `localStorage`의 `yakgwa:recent-searches:v2` 키에 검색 응답의 품목 정보와 함께 개수 제한 없이 최신순으로 저장하며, 새로고침이나 페이지 이동 후에도 유지합니다. 메인에서는 최근 3개만 표시합니다. 같은 국가·약 목록으로 다시 조회하면 기존 기록을 맨 위로 올립니다.
국가·약의 현재 선택 상태는 메모리에만 보관합니다. 최근 검색을 누르면 저장된 조건을 다시 불러올 수 있으며, 초기화 버튼은 현재 선택만 초기화하고 최근 검색 기록은 유지합니다.
잘못된 저장 데이터는 제외하고, 저장소 접근이 제한된 환경에서는 현재 화면의 메모리에서만 기록을 유지합니다.
이전의 예시 의약품 ID만 담은 `v1` 기록은 읽지 않습니다.
반입 판정 API와 사진 검색은 아직 연결하지 않았으며, 반입 가능 여부를 임의로 생성하지 않습니다.
기록 페이지는 같은 `localStorage`의 전체 검색 기록을 불러와 출발·도착 국가, 약 개수와 이름을 최신순으로 텍스트만 표시합니다. 저장된 기록이 없으면 빈 목록 안내를 표시합니다.
안내 페이지는 기본 화면입니다.
설명 페이지는 소개 제목, 서비스 설명, 메인 이동 링크를 갖추고 있으며 이후 소개 콘텐츠를 확장할 수 있습니다.

## 구조

```text
src/
  api/
    client.ts            # 공통 JSON 요청과 API 실패 종류 분류
  assets/
    icons/               # 개별 SVG·PNG 아이콘 파일
  components/
    Badge/               # 서비스 설명·출입국 팁의 공통 라벨
    Icon/                # 이미지 파일 매핑과 공통 아이콘 표시
    Modal/               # 공통 모달·키보드 포커스·배경 스크롤 처리
    MedicationDetailsModal/ # 의약품 상세 정보
    MedicationList/      # 추가한 약 목록
    MedicationSearch/    # 이름·성분 검색
    PageNavigation/
      PageNavigation.tsx   # 하단 페이지 이동 메뉴
    SiteHeader/          # 로고와 서비스 이름
    TravelTip/           # 이용 안내 연결
    TripTicket/          # 국가 선택과 최근 검색
      CountrySelect.tsx  # 공통 국가 선택 입력
  features/
    medication-search/
      api.ts             # BE 의약품 검색 요청
      countries.ts       # 국가 목록 API(#81) 연결 전까지 쓰는 국가 정의
      format.ts          # 함량·제형·업체 표시 문구
      recentSearchStorage.ts # 최근 검색 저장·불러오기·중복 정리
      types.ts           # 국가·의약품(BE 응답 형태)·검색 조건 타입
      useMedicationResults.ts # 검색어 지연 요청과 검색 결과 상태
      useMedicationSearch.ts # 조회 화면 상태와 동작
  pages/
    MainPage.tsx          # 메인 조회 페이지 조합
    RecordsPage.tsx       # 기록 페이지
    GuidePage.tsx         # 이용 안내 페이지
    AboutPage.tsx         # 서비스 소개 페이지
  styles/
    fonts.css            # 프로젝트에 포함한 웹폰트
    tokens.css           # Tailwind 공통 색상·글꼴·그림자 테마
    global.css           # 브라우저 기본 설정·공통 포커스
    tailwind.css         # Tailwind 진입점·반응형 접두사
  utils/
    showComingSoon.ts    # 공통 준비중 alert
  App.tsx                # 라우트와 공통 레이아웃
  main.tsx               # 진입점과 BrowserRouter
```

## 검증 및 빌드

```sh
pnpm --filter @yakgwa/fe typecheck
pnpm --filter @yakgwa/fe lint
pnpm --filter @yakgwa/fe test
pnpm --filter @yakgwa/fe build
pnpm --filter @yakgwa/fe preview
```

`main` 대상 PR과 `main` 푸시마다 GitHub Actions의 Frontend CI가 `preview`를 제외한 타입체크, 린트(oxlint), 테스트, 빌드를 위 순서로 실행합니다.
`test`는 Vitest와 React Testing Library로 jsdom 환경에서 화면을 렌더링해 검증합니다. 테스트 파일은 대상 옆에 `*.test.tsx`로 둡니다.
`build`는 TypeScript 검사 후 `dist/`에 배포 파일을 생성합니다.
배포 서버에서는 `/records`, `/guide`, `/about` 등의 경로에 직접 접속하거나 새로고침할 때도 `index.html`을 제공하도록 SPA fallback을 설정합니다.
