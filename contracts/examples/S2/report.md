# 규정 패치 수정안 S2-20261203-181539

2026-12-03

- 목표: S2: 기존 허용 기준 변경
- 상태: **검증 통과**
- 검증 기준: 커밋 b066ecb02a02, 대상 지문 d19ac2f85de2
- 수정안 해시(patch.diff의 SHA-256): 333c6468a7ad
- 비용: 모델 요청 0회(토큰 0+0), 샌드박스 검증 3회, 12.1초

## 변경과 처리 경로

| 변경 | 내용 | 경로 | 까닭 |
| :-- | :-- | :-- | :-- |
| D1 UPDATE | JP-IMPORT-all-supply-days: 확인 절차 없이 가져갈 수 있는 양이 30일분에서 15일분으로 줄었다(가상) | DATA | 기존 규칙의 값만 바꾼다(코드 변경 없음) |

## 한 일

- D1 데이터: JP-IMPORT-all-supply-days를 2026-12-14까지로 닫고 JP-IMPORT-all-supply-days@2026-12-15 추가(value 30→15)

## 바꾼 파일

- `data/policies/jp.json`
- 차이는 `patch.diff`(더한 줄 18, 뺀 줄 1)

## 전체 검증(일회용 컨테이너, 네트워크 없음)

- 타입 검사: 통과
- 시험: 29개 중 실패 0개

## 대표 입력의 판정 변화(Shadow Impact Diff)

대표 입력 17개 중 7개의 판정이 바뀐다.

| 입력 | 전 | 후 | |
| :-- | :-- | :-- | :-- |
| 졸피뎀 총 200mg, 20일분 | NO_RESTRICTION_FOUND | APPROVAL_REQUIRED |  |
| 디아제팜 총 900mg, 30일분 | NO_RESTRICTION_FOUND | APPROVAL_REQUIRED |  |
| 에티졸람 총 60mg, 20일분, 진단서 2026-08-01 발행 | NO_RESTRICTION_FOUND | APPROVAL_REQUIRED |  |
| 이부프로펜, 20일분 | NO_RESTRICTION_FOUND | APPROVAL_REQUIRED |  |
| 브로마졸람(목록에 새로 오른 성분), 20일분 | NO_RESTRICTION_FOUND | APPROVAL_REQUIRED |  |
| 경계 확인(D1): supplyDays 22 (기준 30 → 15) | NO_RESTRICTION_FOUND | APPROVAL_REQUIRED |  |
| 경계 확인(D1): supplyDays 30 (기준 30 → 15) | NO_RESTRICTION_FOUND | APPROVAL_REQUIRED |  |

## 독립 정답 검사

모델에게 보여 주지 않은 기대 판정 4개로 반영 뒤 엔진을 검사했다(`S2.json`).

| 입력 | 기대 | 결과 | |
| :-- | :-- | :-- | :-- |
| 시행 뒤(12-20) 20일분 | APPROVAL_REQUIRED | APPROVAL_REQUIRED | 맞음 |
| 시행 뒤(12-20) 14일분 | NO_RESTRICTION_FOUND | NO_RESTRICTION_FOUND | 맞음 |
| 시행 전(12-10) 20일분: 옛 30일 기준 | NO_RESTRICTION_FOUND | NO_RESTRICTION_FOUND | 맞음 |
| 시행 전(12-10) 40일분: 옛 30일 기준 | APPROVAL_REQUIRED | APPROVAL_REQUIRED | 맞음 |

## 검증 시도

| 종류 | 결과 | 시작 | 끝 | 로그 |
| :-- | :-- | :-- | :-- | :-- |
| BASELINE | 통과 | 2026-12-03T18:15:39Z | 2026-12-03T18:15:44Z | `logs/01-baseline.json` |
| SANDBOX | 통과 | 2026-12-03T18:15:44Z | 2026-12-03T18:15:50Z | `logs/02-sandbox.json` |
| GROUND_TRUTH | 통과 | 2026-12-03T18:15:50Z | 2026-12-03T18:15:51Z | `logs/03-ground_truth.json` |

## 사람이 볼 것

- 만든 규칙(가상)으로 된 시험 시나리오의 수정안이라 승인할 수 없다(시연·평가용)

## 다음 단계

승인할 수 없는 수정안이다(위의 까닭을 본다). 하네스는 대상 코드를 바꾸지 않았다.
