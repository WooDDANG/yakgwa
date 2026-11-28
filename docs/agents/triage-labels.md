# Triage Labels

스킬은 다섯 가지 표준 triage 역할 기준으로 동작한다. 아래 표는 각 역할을 `WooDDANG/yakgwa` 이슈 트래커의 실제 라벨 문자열에 매핑한다.

| Label in mattpocock/skills | Label in our tracker | 적용 기준                                                         |
| -------------------------- | -------------------- | ----------------------------------------------------------------- |
| `needs-triage`             | `needs-triage`       | 유지보수 담당자의 검토가 필요하다.                                |
| `needs-info`               | `needs-info`         | 제보자의 추가 정보가 필요하다.                                    |
| `ready-for-agent`          | `ready-for-agent`    | 요구사항과 검증 기준이 구체화되어 에이전트가 바로 작업할 수 있다. |
| `ready-for-human`          | `ready-for-human`    | 사람이 직접 작업을 진행해야 한다.                                 |
| `wontfix`                  | `wontfix`            | 처리하지 않기로 결정했다.                                         |

스킬이 특정 역할을 지칭할 때(예: AFK-ready triage label 적용) 이 표의 `Label in our tracker` 값을 사용한다. 라벨 규칙을 바꾸고 싶으면 해당 컬럼만 수정한다.
