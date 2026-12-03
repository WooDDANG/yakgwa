# 규정 패치 수정안 S3b-20261203-042217

2026-12-03

- 목표: S3b: 새 조건이지만 입력이 모자람(지원 불가 보고)
- 상태: **검증 통과(승인 대기)**
- 검증 기준: 커밋되지 않은 대상, 대상 지문 d19ac2f85de2
- 수정안 해시(patch.diff의 SHA-256): 43f2092248b9
- 비용: 모델 요청 1회(토큰 3431+11970), 샌드박스 검증 3회, 178.6초

## 변경과 처리 경로

| 변경 | 내용 | 경로 | 까닭 |
| :-- | :-- | :-- | :-- |
| D1 ADD | zolpidem: 졸피뎀은 하루 복용량(10mg) × 체류 일수를 넘으면 승인이 필요하다(가상) | CODE | 새 조건 DAILY_DOSE_STAY_MAX: 가져가는 약의 총량이 하루 최대 복용량(mg/day)에 체류 일수를 곱한 기준치를 넘는지 확인한다. |

## 한 일

- D1 코드: 조건 DAILY_DOSE_STAY_MAX 추가(처리기·시험·조건 목록), 규칙 JP-IMPORT-zolpidem-daily-dose-stay-max 추가

## 바꾼 파일

- `be/src/policies/conditions.json`
- `be/src/policies/conditions/daily_dose_stay_max.ts`
- `be/src/policies/registry.ts`
- `be/tests/policies/conditions/daily_dose_stay_max.test.ts`
- `data/policies/jp.json`
- 차이는 `patch.diff`(더한 줄 113, 뺀 줄 1)

## 모델의 코드 작성 시도

- D1 시도 1: DAILY_DOSE_STAY_MAX → 검증 통과

## 전체 검증(일회용 컨테이너, 네트워크 없음)

- 타입 검사: 통과
- 시험: 33개 중 실패 0개

## 대표 입력의 판정 변화(Shadow Impact Diff)

대표 입력 14개 중 0개의 판정이 바뀐다.

## 검증 기록

| 종류 | 결과 | 시작 | 끝 | 로그 |
| :-- | :-- | :-- | :-- | :-- |
| BASELINE | 통과 | 2026-12-03T04:22:17Z | 2026-12-03T04:22:22Z | `logs/01-baseline.json` |
| ATTEMPT | 통과 | 2026-12-03T04:25:04Z | 2026-12-03T04:25:10Z | `logs/02-attempt.json` |
| SANDBOX | 통과 | 2026-12-03T04:25:10Z | 2026-12-03T04:25:15Z | `logs/03-sandbox.json` |

## 다음 단계

승인할 수 있는 수정안이다. 승인·반려와 반영은 #8의 BE가 맡는다(하네스는 대상 코드를 바꾸지 않는다).
