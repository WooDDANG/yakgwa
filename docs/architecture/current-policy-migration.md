# 현재 정책 일회성 이행 절차 (#497)

릴리스 경로의 현재 운영 정책을 [ADR-0018](../adr/0018-mysql-current-policy-ssot.md)의 현재 정책(`current_*` 테이블)에 한 번 옮긴다. 사람이 실행한다. 전환(#498) 뒤 판정·검색·상세·목적지 목록은 `current_*`만 읽는다.

## 단일 쓰기 원칙

이행 기간에 Git과 DB에 **동시에 쓰지 않는다**. 2번의 백업을 시작하기 전부터 #498 전환이 끝날 때까지 정책 쓰기를 모두 멈춘다.

- `data/policies/`를 바꾸는 PR을 머지하지 않는다.
- `db:load:policies`와 데모 시드(`db:seed:demo`, `db:seed:demo-runs`)를 서비스 DB에 실행하지 않는다.
- 유지보수 실행을 시작하지 않고, 수정안을 승인·반영하지 않는다. 미반영 수정안은 종료하거나 전환 뒤 새 계약으로 다시 검증한다(ADR-0018).
- `current_*` 테이블은 이행 도구만 쓴다. 손으로 고치지 않는다.

서버 시작과 정책 수정은 `data/policies/`를 `current_*`에 덮어쓰지 않는다. 도구도 이미 적재한 현재 정책은 덮어쓰지 않는다.

정책을 꼭 고쳐야 하면 이행을 [되돌린](#되돌리기) 뒤 기존 방식으로 고치고 처음부터 다시 한다.

## 순서

저장소 루트에서 실행한다. 이행 도구는 환경 변수 파일을 읽지 않으므로 대상 DB의 `DATABASE_URL`을 직접 export한다.

1. 정책 쓰기를 멈추고 팀에 알린다.
2. **DB를 바꾸기 전에 백업한다.** 파일은 저장소 밖에 둔다. 크기가 0이 아니고 마지막 줄이 `Dump completed`인지 확인한다.

   ```bash
   docker exec yakgwa-mysql sh -c 'mysqldump -uroot -p"$MYSQL_ROOT_PASSWORD" --single-transaction --no-tablespaces "$MYSQL_DATABASE"' > ~/yakgwa-before-current-policy.sql
   tail -1 ~/yakgwa-before-current-policy.sql
   ```

3. `DATABASE_URL`을 export하고 마이그레이션을 적용한다: `pnpm --dir be run db:migrate`

4. **현재 적용 집합을 확인한다.** 아무것도 쓰지 않는다.

   ```bash
   pnpm --filter @yakgwa/be db:migrate:current-policy
   ```

   관리자가 출력에서 다음을 확인한다.
   - `policyCommitSha`가 지금 운영 중인 정책 커밋이다.
   - `included`가 지금 적용해야 하는 규정 전부다. 폐지됐거나 아직 시행 전인 규정이 없다. 기준일은 `reviewedOn`(검토일)이며, 검토일 뒤 오늘까지 효력이 바뀐 규정이 없는지 `effectiveFrom`·`effectiveTo`와 공식 출처로 확인한다.
   - `excluded`에 적용해야 하는 규정이 없다.
   - `medicationCount`가 검토 품목 수와 같다.

   목록이 틀리면 적재하지 않는다. 적재 전에 한해 단일 쓰기 원칙을 풀고, `data/policies/`를 고쳐 새 정책 버전을 적재한 뒤 1번부터 다시 한다.

5. 확인한 `releaseId`를 지정해 적재한다.

   ```bash
   pnpm --filter @yakgwa/be db:migrate:current-policy --release <releaseId> --apply
   ```

   한 트랜잭션에서 적재한다. 그 사이 새 정책 버전이 생겼거나 이미 적재했으면 아무것도 남기지 않고 실패한다.

옮기지 않는 것: 과거·미래·폐지 규정, 어느 규정도 쓰지 않는 성분군, 일본 참조 데이터(판정이 읽지 않으며 새 모델에 자리가 없다).

## 개발 DB 다시 채우기

현재 정책이 비어 있으면 `db:load:policies --environment`와 `db:seed:demo`가 방금 적재한 정책 버전으로 채운다. 이미 있으면 바꾸지 않는다. 개발 DB에서 정책 원본을 바꿔 다시 보려면 아래처럼 비운 뒤 적재한다. **서비스 DB에는 쓰지 않는다.** 서비스 정책은 Git에서 덮어쓰지 않는다(ADR-0018).

```sql
DELETE FROM current_regulation;
DELETE FROM current_ingredient_group;
DELETE FROM current_medication;
DELETE FROM current_country_policy;
DELETE FROM current_policy_state;
```

## 되돌리기

전환 뒤에는 `current_*`를 비우면 판정이 503이 된다. 릴리스 경로로 돌아가려면 코드를 #498 이전으로 되돌린다. 마이그레이션 `20261211000000_judged_by_current_policy`를 적용한 DB는 이전 코드에서 읽을 수는 있지만 전환 뒤 기록(상태 해시)이 남아 외래 키를 다시 걸 수 없다.

DB 자체가 손상됐을 때만 2번의 백업을 복원한다. 백업 뒤에 만든 테이블이 남지 않도록 DB를 새로 만들고 복원한다.

```bash
docker exec yakgwa-mysql sh -c 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" -e "DROP DATABASE \`$MYSQL_DATABASE\`; CREATE DATABASE \`$MYSQL_DATABASE\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"'
docker exec -i yakgwa-mysql sh -c 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" "$MYSQL_DATABASE"' < ~/yakgwa-before-current-policy.sql
```
