# 현재 정책 일회성 이행 절차 (#497)

릴리스 경로의 운영 정책을 [ADR-0018](../adr/0018-mysql-current-policy-ssot.md)의 현재 정책(`current_*` 테이블)에 한 번 옮기는 절차였다. 이행 CLI(`db:migrate:current-policy`)는 제거했다. 이행 로직(`be/src/repositories/current-policy-migration.ts`)은 남아 있다. 아직 이행하지 않은 DB가 있으면 CLI가 있던 커밋의 코드와 이 문서를 쓴다.

서버 시작과 정책 수정은 `data/policies/`를 `current_*`에 덮어쓰지 않는다.

## 개발 DB 다시 채우기

현재 정책이 비어 있으면 `db:load:policies`가 방금 적재한 정책 버전으로 채운다. 이미 있으면 바꾸지 않는다. 개발 DB에서 정책 원본을 바꿔 다시 보려면 아래처럼 비운 뒤 적재한다. **서비스 DB에는 쓰지 않는다.** 서비스 정책은 Git에서 덮어쓰지 않는다(ADR-0018).

```sql
DELETE FROM current_regulation;
DELETE FROM current_ingredient_group;
DELETE FROM current_medication;
DELETE FROM current_country_policy;
DELETE FROM current_policy_state;
```
