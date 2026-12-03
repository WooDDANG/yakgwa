# 규정 패치 수정안 S1-20261203-030559

2026-12-03

- 목표: S1: 신규 의약품 추가
- 상태: **검증 통과(승인 대기)**
- 검증 기준: 커밋되지 않은 대상, 대상 지문 aef247467ed0
- 수정안 해시(patch.diff의 SHA-256): b2c11d9bca68
- 비용: 모델 요청 0회(토큰 0+0), 샌드박스 검증 3회, 15.0초

## 변경과 처리 경로

| 변경 | 내용 | 경로 | 까닭 |
| :-- | :-- | :-- | :-- |
| D1 ADD | bromazolam: 브로마졸람이 통제물질 목록에 새로 올랐다 | DATA | 엔진이 처리하는 조건이라 규칙 행만 더한다 |

## 한 일

- D1 데이터: 규칙 추가 JP-IMPORT-bromazolam-permit

## 바꾼 파일

- `data/policies/jp.json`
- 차이는 `patch.diff`(더한 줄 17, 뺀 줄 0)

## 전체 검증(일회용 컨테이너, 네트워크 없음)

- 타입 검사: 통과
- 시험: 28개 중 실패 0개

## 대표 입력의 판정 변화(Shadow Impact Diff)

대표 입력 14개 중 1개의 판정이 바뀐다.

| 입력 | 전 | 후 | |
| :-- | :-- | :-- | :-- |
| 브로마졸람(목록에 새로 오른 성분), 20일분 | NO_RESTRICTION_FOUND | APPROVAL_REQUIRED |  |

## 독립 정답 검사

모델에게 보여 주지 않은 기대 판정 2개로 반영 뒤 엔진을 검사했다(`S1.json`).

| 입력 | 기대 | 결과 | |
| :-- | :-- | :-- | :-- |
| 브로마졸람, 10일분 | APPROVAL_REQUIRED | APPROVAL_REQUIRED | 맞음 |
| 이부프로펜 10일분(관계없는 성분) | NO_RESTRICTION_FOUND | NO_RESTRICTION_FOUND | 맞음 |

## 검증 기록

| 종류 | 결과 | 시작 | 끝 | 로그 |
| :-- | :-- | :-- | :-- | :-- |
| SANDBOX | 통과 | 2026-12-03T03:06:04Z | 2026-12-03T03:06:10Z | `logs/01-sandbox.json` |
| GROUND_TRUTH | 통과 | 2026-12-03T03:06:10Z | 2026-12-03T03:06:14Z | `logs/02-ground_truth.json` |

## 반영

검토한 뒤 승인하면 대상에 반영한다(Git 커밋은 --commit을 줄 때만).

```bash
uv run python -m patcher approve S1-20261203-030559
```
