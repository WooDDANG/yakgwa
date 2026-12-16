# AWS 배포 (EC2 한 대 구성)

개발 계정의 `ap-southeast-2`(시드니)에 EC2 한 대로 올려 두었다. ALB와 RDS는 쓰지 않는다. 같은 구성을 운영 계정에 복제할 수 있다.

## 구성

```text
사용자 ─HTTPS─ Caddy (자동 인증서, sslip.io 주소)   EC2 t3.micro 한 대, Docker Compose
                 ├─ /api/*  → be : Express API            (3000, 내부)
                 └─ 그 밖   → FE 정적 파일
                 be ─ ai : 유지보수 실행 API              (8000, 내부)
                 └─ mysql 8.4 (같은 호스트의 컨테이너, 데이터는 Docker 볼륨)
```

- **파일:** `infra/Caddyfile`, `infra/docker-compose.prod.yml`, `infra/web.Dockerfile`(FE를 빌드해 Caddy 이미지에 넣는다), `infra/deploy.sh`.
- **이미지:** ECR의 `yakgwa-be`·`yakgwa-ai`·`yakgwa-web`. 빌드는 `linux/amd64`다. 태그는 `:latest`와 커밋 SHA.
- **주소:** Elastic IP를 `<ip-with-dashes>.sslip.io`로 쓴다. Caddy가 이 이름으로 인증서를 받는다. IP로 직접 접속하면 인증서가 맞지 않는다.
- **접속:** SSH 포트를 열지 않는다. 서버 명령은 SSM Run Command로 실행한다. 보안 그룹은 80·443만 연다.
- **FE → BE → AI:** 브라우저는 BE(`/api`)만 부른다. 유지보수 화면의 버튼은 BE가 AI로 넘긴다(`x-internal-token`). AI는 포트를 밖으로 열지 않는다.
- **세션:** `assessment_session`이 MySQL에 있어 BE 컨테이너를 바꿔도 로그인이 유지된다.

## 값(비밀)

저장소에 값을 두지 않는다. 서버가 배포할 때마다 SSM Parameter Store `/yakgwa/*`에서 읽어 `prod.vars`를 만든다(`infra/deploy.sh`).

| 이름                        | 설명                                                                        |
| --------------------------- | --------------------------------------------------------------------------- |
| `MYSQL_ROOT_PASSWORD`       | MySQL root 비밀번호                                                         |
| `ASSESSMENT_SESSION_SECRET` | 32자 이상 무작위 값. 바꾸면 모두 로그아웃된다                               |
| `AI_INTERNAL_TOKEN`         | 32자 이상 무작위 값. BE와 AI가 같은 값을 쓴다                               |
| `SITE_ADDRESS`              | Caddy가 받을 사이트 주소(sslip.io 이름)                                     |
| `NVIDIA_API_KEY` 등         | 선택. `OPENROUTER_API_KEY`, `OPENAI_API_KEY`도 같은 곳에 직접 넣는다(AI 쪽) |

BE는 운영(`NODE_ENV=production`)에서 약한 값이면 시작하지 않는다(`be/src/config/env.ts`). `TRUST_PROXY_HOPS=1`(Caddy 한 단)이어야 `secure` 쿠키가 발급된다.

## 자동 배포

`main`에 머지하면 `.github/workflows/deploy.yml`이 배포한다.

1. GitHub OIDC로 AWS 역할 `yakgwa-github-deploy`를 맡는다(장기 키 없음). 역할은 이 저장소의 `main` 브랜치만 맡을 수 있고, 권한은 ECR 푸시 3개 저장소와 이 EC2에 대한 SSM 실행뿐이다.
2. be·ai·web 이미지를 빌드해 ECR에 올린다.
3. SSM으로 `docker-compose.prod.yml`과 `deploy.sh`를 서버에 쓰고 실행한다. 스크립트는 SSM에서 값을 읽고, mysql을 띄우고, `prisma migrate deploy`를 실행하고, `compose up -d`로 교체한다. 마이그레이션이 실패하면 코드 교체까지 가지 않는다.
4. `/api/countries`가 200인지 확인한다.

- OIDC `sub`는 이 저장소의 불변 ID 형식(`repo:<owner>@<id>/<repo>@<id>:ref:refs/heads/main`)이다. 저장소 이름이나 소유자가 바뀌면 역할의 신뢰 조건을 다시 고친다.
- 저장소 변수 `AWS_DEPLOY_ROLE_ARN`에 역할 주소를 둔다.
- 서버는 한 대라서 교체하는 동안 `/api`가 수 초에서 20초쯤 끊긴다. 무중단 배포가 아니다.
- DB 변경은 "추가 먼저, 삭제는 나중"으로 한다. 열 삭제·이름 변경은 코드가 안 쓰게 된 다음 배포에서 한다.
- 문제가 생기면 이전 커밋 SHA 태그 이미지로 `compose`의 이미지를 바꿔 되돌린다.

## 데이터

- 배포는 데이터를 바꾸지 않는다. 마이그레이션만 적용한다. 데이터는 EC2의 Docker 볼륨(`mysql`)에 남는다.
- 처음 한 번 개발 DB의 내용(카탈로그 `catalog_*`, 현재 정책 `current_*`, 일본 참조 `jp_*` 등 계정·조회 기록·세션을 뺀 표)을 SQL 덤프로 옮겼다. `deploy.sh`는 `DATA_URL`(서명 URL)이 있으면 처음 한 번 복원한다.
- `db:load:policies`는 Git 커밋에서 파일을 읽어 컨테이너에서 못 돌린다(이미지에 `.git`이 없다). 정책 파일을 고쳐도 서버 DB는 바뀌지 않으므로, 정책을 바꾸면 개발 DB에서 적재한 뒤 같은 방식으로 다시 옮긴다.
- 서버 DB 백업은 따로 없다. 필요하면 EBS 스냅샷이나 `mysqldump`를 정한다.

## 한계와 다음 단계

- EC2 한 대(t3.micro, 메모리 1GB)라서 이 호스트가 죽으면 서비스가 멈춘다. DB도 같은 호스트에 있다.
- 사용자가 늘면 RDS와 ECS Fargate + ALB 롤링 배포로 옮긴다. 이미지는 그대로 쓸 수 있다.
- AI 비용(`OPENAI_API_KEY` 등 외부 키)은 별도로 관리한다. 키는 SSM에 둔다.
