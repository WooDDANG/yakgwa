# AWS 배포 구성안 (단순 구성)

단순함이 목표다. 한 대의 EC2에서 컨테이너를 돌리고, DB만 RDS로 분리한다. 개발 계정에서 먼저 올려 보고, 같은 구성을 운영 계정에 복제한다. 이 문서는 구성안이며 아직 AWS에 올린 것은 없다.

## 구성

```text
사용자 ─HTTPS─ ALB(ACM 인증서)
                 └─ EC2 한 대 (Docker Compose)
                      ├─ nginx   : FE 정적 파일 + /api/ 프록시   (80)
                      ├─ be      : Express API                  (3000, 내부)
                      └─ ai      : 유지보수 실행 API            (8000, 내부)
                 └─ RDS for MySQL 8.4 (프라이빗 서브넷, EC2 보안 그룹에서만 접속)
```

- **FE → BE → AI:** 브라우저는 BE(`/api`)만 부른다. 유지보수 화면의 버튼은 BE가 AI로 넘긴다(`x-internal-token`). AI는 포트를 밖으로 열지 않고 compose 내부망에서 BE만 부른다. 그래서 FE에서 버튼을 눌러도 AI를 공개할 필요가 없다.
- **DB:** RDS `db.t4g.micro` 단일 AZ로 시작한다. 세션도 같은 MySQL(`assessment_session`)에 있어 BE 컨테이너를 바꿔도 로그인이 유지된다.
- **이미지:** `be/Dockerfile`, `ai/Dockerfile`(빌드 컨텍스트는 저장소 루트). ECR에 올린다. FE는 `pnpm --filter fe build` 결과를 nginx 이미지에 넣거나 호스트 볼륨으로 둔다.

## 운영 환경 변수

BE는 운영(`NODE_ENV=production`)에서 아래가 없거나 약하면 시작하지 않는다(`be/src/config/env.ts`). 값은 Secrets Manager(또는 SSM Parameter Store)에 두고 EC2가 읽어서 컨테이너에 넣는다. 저장소에 값을 두지 않는다.

| 변수                        | 값                                                          |
| --------------------------- | ----------------------------------------------------------- |
| `DATABASE_URL`              | RDS 주소 (`mysql://…`)                                      |
| `ASSESSMENT_SESSION_SECRET` | 32자 이상 무작위 값. 바꾸면 모두 로그아웃된다               |
| `AI_INTERNAL_TOKEN`         | 32자 이상 무작위 값. BE와 AI가 같은 값을 쓴다. 예제 값 금지 |
| `AI_SERVICE_URL`            | `http://ai:8000`                                            |
| `BE_INTERNAL_URL` (AI 쪽)   | `http://be:3000`                                            |
| `TRUST_PROXY_HOPS`          | `2` (ALB, nginx). 1 이상이어야 `secure` 쿠키가 발급된다     |

nginx 초안(`infra/nginx/default.conf`)은 `X-Forwarded-Proto`에 `$scheme`을 넣는다. ALB 뒤에서는 nginx가 받는 값이 http라서 로그인 쿠키가 안 붙는다. `$http_x_forwarded_proto`로 바꿔야 한다.

## 무중단 배포

한 대에서 컨테이너를 하나씩 교체하는 방식이다.

1. GitHub Actions가 `main` 병합 뒤 이미지를 빌드해 ECR에 올린다(OIDC 역할, 키 저장 없음).
2. SSM Run Command로 EC2에 배포 스크립트를 실행한다(SSH 포트를 열지 않는다).
3. 스크립트가 **새 BE 컨테이너**를 다른 이름·포트로 먼저 띄우고 건강 검사(`/api/countries`)가 통과할 때까지 기다린다.
4. nginx의 업스트림을 새 컨테이너로 바꾸고 `nginx -s reload`를 한다. reload는 처리 중인 요청을 끝낸 뒤 바뀌어서 끊김이 없다.
5. 옛 컨테이너를 내린다. 3에서 실패하면 옛 컨테이너가 그대로 서비스한다.

**DB 변경은 "추가 먼저, 삭제는 나중"으로 한다.** 새 코드와 옛 코드가 잠깐 같이 돌기 때문이다.

- 배포 순서: ① 마이그레이션(`prisma migrate deploy`, 같은 BE 이미지를 일회성 작업으로 실행) → ② 새 BE 교체.
- 열·표를 추가하는 마이그레이션은 안전하다(`account` 표가 그런 예). 열 삭제·이름 변경은 한 번에 하지 않고, 코드가 안 쓰게 된 다음 배포에서 지운다.
- 마이그레이션이 실패하면 코드 교체를 하지 않는다.

## 처음 데이터 넣기

- **정책 적재(`db:load:policies`)는 컨테이너에서 못 돌린다.** 이 도구는 Git 커밋에서 파일을 읽는데, 이미지에는 `.git`이 없다.
- 그래서 처음 한 번은 **개발 DB에서 덤프해 RDS로 복원**한다: 카탈로그(`catalog_*`), 현재 정책(`current_*`), 일본 참조(`jp_*`) 표만 대상이다. 계정·조회 기록·세션 표는 옮기지 않는다.
- RDS는 프라이빗이라 SSM 포트 포워딩으로 접속해서 복원한다.
- 이후 정책 변경은 현재 승인 정책을 DB에서 직접 갱신하는 방향이다(ADR-0018, 이행 전). 이행 전까지 정책을 바꾸려면 같은 방식으로 다시 복원한다.

## 개발 계정에서 확인할 것

- 이미지 두 개가 빌드되고 시작하는지(확인함: AI는 시작, BE는 운영 모드로 시작하고 DB 연결만 실패).
- ALB → nginx → BE에서 로그인 쿠키가 붙는지(`TRUST_PROXY_HOPS`, `X-Forwarded-Proto`).
- 배포 스크립트가 실패하면 옛 컨테이너가 계속 서비스하는지.
- RDS 복원 뒤 판정 결과가 개발 DB와 같은지(골든 시험 입력으로 대조).

## 한계와 다음 단계

- EC2 한 대라서 이 호스트가 죽으면 서비스가 멈춘다. 배포가 아니라 장애에 대한 무중단은 아니다.
- 사용자가 늘면 ECS Fargate + ALB 롤링 배포로 옮긴다. 이미지는 그대로 쓸 수 있다.
- AI 비용(`OPENAI_API_KEY` 등 외부 키)은 별도로 관리한다. 키는 위와 같은 비밀 저장소에 둔다.
