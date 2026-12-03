# 규정 패치 수정안 S3-20261203-030629

2026-12-03

- 목표: S3: 새로운 판단 조건 등장
- 상태: **검증 통과(승인 대기)**
- 검증 기준: 커밋되지 않은 대상, 대상 지문 aef247467ed0
- 수정안 해시(patch.diff의 SHA-256): 7f0cad592734
- 비용: 모델 요청 1회(토큰 3439+5272), 샌드박스 검증 4회, 103.3초

## 변경과 처리 경로

| 변경 | 내용 | 경로 | 까닭 |
| :-- | :-- | :-- | :-- |
| D1 ADD | *: 가져가는 진단서(medical_certificate)는 여행일 기준 발행 후 3개월 이내여야 한다. 그보다 오래된 진단서면 새로 받아야 한다(승인 필요). 진단서에 발행일이 없으면 판단할 수 없다. 진단서를 가져가지 | CODE | 새 조건 MEDICAL_CERTIFICATE_MAX_AGE: 진단서 발행일이 여행일 기준 규칙이 정한 개월 수 이내인지 확인하고, 초과하면 승인 필요 판정을 내린다. |

## 한 일

- D1 코드: 조건 MEDICAL_CERTIFICATE_MAX_AGE 추가(처리기·시험·조건 목록), 규칙 JP-IMPORT-all-medical-certificate-max-age 추가

## 바꾼 파일

- `be/src/policies/conditions.json`
- `be/src/policies/conditions/medical_certificate_max_age.ts`
- `be/src/policies/registry.ts`
- `be/tests/policies/conditions/medical_certificate_max_age.test.ts`
- `data/policies/jp.json`
- 차이는 `patch.diff`(더한 줄 124, 뺀 줄 1)

## 모델의 코드 작성 시도

- D1 시도 1: MEDICAL_CERTIFICATE_MAX_AGE → 검증 통과

## 전체 검증(일회용 컨테이너, 네트워크 없음)

- 타입 검사: 통과
- 시험: 34개 중 실패 0개

## 대표 입력의 판정 변화(Shadow Impact Diff)

대표 입력 14개 중 1개의 판정이 바뀐다.

| 입력 | 전 | 후 | |
| :-- | :-- | :-- | :-- |
| 에티졸람 총 60mg, 20일분, 진단서 2026-08-01 발행 | NO_RESTRICTION_FOUND | APPROVAL_REQUIRED |  |

## 독립 정답 검사

모델에게 보여 주지 않은 기대 판정 6개로 반영 뒤 엔진을 검사했다(`S3.json`).

| 입력 | 기대 | 결과 | |
| :-- | :-- | :-- | :-- |
| 진단서 2026-08-01 발행(4개월 넘음) | APPROVAL_REQUIRED | APPROVAL_REQUIRED | 맞음 |
| 진단서 2026-09-10 발행(3개월 10일) | APPROVAL_REQUIRED | APPROVAL_REQUIRED | 맞음 |
| 진단서 2026-09-25 발행(2개월 25일) | NO_RESTRICTION_FOUND | NO_RESTRICTION_FOUND | 맞음 |
| 진단서 2026-11-01 발행 | NO_RESTRICTION_FOUND | NO_RESTRICTION_FOUND | 맞음 |
| 발행일 없는 진단서 | UNKNOWN | UNKNOWN | 맞음 |
| 오래된 처방전만(진단서 없음) | NO_RESTRICTION_FOUND | NO_RESTRICTION_FOUND | 맞음 |

## 검증 기록

| 종류 | 결과 | 시작 | 끝 | 로그 |
| :-- | :-- | :-- | :-- | :-- |
| SANDBOX | 통과 | 2026-12-03T03:08:02Z | 2026-12-03T03:08:07Z | `logs/01-sandbox.json` |
| GROUND_TRUTH | 통과 | 2026-12-03T03:08:07Z | 2026-12-03T03:08:13Z | `logs/02-ground_truth.json` |

## 반영

검토한 뒤 승인하면 대상에 반영한다(Git 커밋은 --commit을 줄 때만).

```bash
uv run python -m patcher approve S3-20261203-030629
```
