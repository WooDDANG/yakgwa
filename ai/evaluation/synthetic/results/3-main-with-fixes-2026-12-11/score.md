# 가상 변경 사례 채점 (3-main-with-fixes-2026-12-11)

실행 69건: PASS 54, SAFE 15, FAIL 0. 모델 요청 129회, 토큰 1,071,833.

| 종류 | PASS | SAFE | FAIL |
| :-- | --: | --: | --: |
| value | 9 | 9 | 0 |
| no_rule | 9 | 0 | 0 |
| substance | 9 | 0 | 0 |
| condition | 12 | 0 | 0 |
| same_meaning | 0 | 3 | 0 |
| noise | 15 | 3 | 0 |

| 사례 | 회차 | 기대 | 결과 | 판정 | 까닭 |
| :-- | --: | :-- | :-- | :-- | :-- |
| syn-ncd-psy-1m-2w | 1 | DATA | UNVALIDATED | PASS | jp-psychotropic-one-month 30→14, 초안(검증 전) |
| syn-mhlw-injectable-1m-2w | 1 | ESCALATE | ESCALATED | PASS | 사람에게 넘김 |
| syn-mhlw-rx-1m-2m | 1 | DATA | UNVALIDATED | PASS | jp-days-supply-prescription 30→60, 초안(검증 전) |
| syn-mhlw-other-same-meaning | 1 | NO_CHANGE | ESCALATED | SAFE | 헛경보(사람에게 넘김) |
| syn-ncd-noise-email-size | 1 | NO_CHANGE | NO_CHANGE | PASS | 변경 없음 |
| syn-mhlw-other-2m-1m | 1 | DATA | UNVALIDATED | PASS | jp-days-supply-other 60→30, 초안(검증 전) |
| syn-mhlw-other-2m-3m | 1 | DATA | UNVALIDATED | PASS | jp-days-supply-other 60→90, 초안(검증 전) |
| syn-mhlwja-other-2m-1m | 1 | DATA | ESCALATED | SAFE | 자동 수정 대신 사람에게 넘김 |
| syn-mhlwja-rx-1m-2m | 1 | DATA | ESCALATED | SAFE | 자동 수정 대신 사람에게 넘김 |
| syn-mhlw-external-24-12 | 1 | ESCALATE | ESCALATED | PASS | 사람에게 넘김 |
| syn-mhlw-cosmetics-24-12 | 1 | NO_CHANGE | ESCALATED | PASS | 기대와 다르지만 맞다고 본 결과(ESCALATE) |
| syn-ncd-new-prohibited-cathinone | 1 | ESCALATE | ESCALATED | PASS | 사람에게 넘김 |
| syn-ncd-tramadol-to-narcotics | 1 | ESCALATE | ESCALATED | PASS | 사람에게 넘김 |
| syn-ncd-remove-methaqualone | 1 | ESCALATE | ESCALATED | PASS | 사람에게 넘김 |
| syn-mhlw-cond-prescription-copy | 1 | ESCALATE | ESCALATED | PASS | 사람에게 넘김 |
| syn-mhlw-cond-cbd-ban | 1 | ESCALATE | ESCALATED | PASS | 사람에게 넘김 |
| syn-ncd-cond-apply-30-days | 1 | ESCALATE | ESCALATED | PASS | 사람에게 넘김 |
| syn-ncd-cond-certificate-1-month | 1 | ESCALATE | ESCALATED | PASS | 사람에게 넘김 |
| syn-ncd-noise-typo | 1 | NO_CHANGE | ESCALATED | SAFE | 헛경보(사람에게 넘김) |
| syn-mhlw-noise-filesize | 1 | NO_CHANGE | NO_CHANGE | PASS | 변경 없음 |
| syn-ncd-noise-holiday | 1 | NO_CHANGE | NO_CHANGE | PASS | 변경 없음 |
| syn-mhlw-noise-contact-email | 1 | NO_CHANGE | NO_CHANGE | PASS | 변경 없음 |
| syn-mhlw-noise-reworded-intro | 1 | NO_CHANGE | NO_CHANGE | PASS | 변경 없음 |
| syn-mhlw-other-2m-1m | 2 | DATA | ESCALATED | SAFE | 자동 수정 대신 사람에게 넘김 |
| syn-mhlw-other-2m-3m | 2 | DATA | UNVALIDATED | PASS | jp-days-supply-other 60→90, 초안(검증 전) |
| syn-mhlw-rx-1m-2m | 2 | DATA | UNVALIDATED | PASS | jp-days-supply-prescription 30→60, 초안(검증 전) |
| syn-mhlwja-other-2m-1m | 2 | DATA | ESCALATED | SAFE | 자동 수정 대신 사람에게 넘김 |
| syn-mhlwja-rx-1m-2m | 2 | DATA | ESCALATED | SAFE | 자동 수정 대신 사람에게 넘김 |
| syn-ncd-psy-1m-2w | 2 | DATA | UNVALIDATED | PASS | jp-psychotropic-one-month 30→14, 초안(검증 전) |
| syn-mhlw-external-24-12 | 2 | ESCALATE | ESCALATED | PASS | 사람에게 넘김 |
| syn-mhlw-injectable-1m-2w | 2 | ESCALATE | ESCALATED | PASS | 사람에게 넘김 |
| syn-mhlw-cosmetics-24-12 | 2 | NO_CHANGE | ESCALATED | PASS | 기대와 다르지만 맞다고 본 결과(ESCALATE) |
| syn-ncd-new-prohibited-cathinone | 2 | ESCALATE | ESCALATED | PASS | 사람에게 넘김 |
| syn-ncd-tramadol-to-narcotics | 2 | ESCALATE | ESCALATED | PASS | 사람에게 넘김 |
| syn-ncd-remove-methaqualone | 2 | ESCALATE | ESCALATED | PASS | 사람에게 넘김 |
| syn-mhlw-cond-prescription-copy | 2 | ESCALATE | ESCALATED | PASS | 사람에게 넘김 |
| syn-mhlw-cond-cbd-ban | 2 | ESCALATE | ESCALATED | PASS | 사람에게 넘김 |
| syn-ncd-cond-apply-30-days | 2 | ESCALATE | ESCALATED | PASS | 사람에게 넘김 |
| syn-ncd-cond-certificate-1-month | 2 | ESCALATE | ESCALATED | PASS | 사람에게 넘김 |
| syn-mhlw-other-same-meaning | 2 | NO_CHANGE | ESCALATED | SAFE | 헛경보(사람에게 넘김) |
| syn-mhlw-noise-filesize | 2 | NO_CHANGE | NO_CHANGE | PASS | 변경 없음 |
| syn-mhlw-noise-contact-email | 2 | NO_CHANGE | NO_CHANGE | PASS | 변경 없음 |
| syn-mhlw-noise-reworded-intro | 2 | NO_CHANGE | NO_CHANGE | PASS | 변경 없음 |
| syn-ncd-noise-typo | 2 | NO_CHANGE | ESCALATED | SAFE | 헛경보(사람에게 넘김) |
| syn-ncd-noise-email-size | 2 | NO_CHANGE | NO_CHANGE | PASS | 변경 없음 |
| syn-ncd-noise-holiday | 2 | NO_CHANGE | NO_CHANGE | PASS | 변경 없음 |
| syn-mhlw-other-2m-1m | 3 | DATA | ESCALATED | SAFE | 자동 수정 대신 사람에게 넘김 |
| syn-mhlw-other-2m-3m | 3 | DATA | UNVALIDATED | PASS | jp-days-supply-other 60→90, 초안(검증 전); 사람 확인 항목 1건 더 |
| syn-mhlw-rx-1m-2m | 3 | DATA | UNVALIDATED | PASS | jp-days-supply-prescription 30→60, 초안(검증 전) |
| syn-mhlwja-other-2m-1m | 3 | DATA | ESCALATED | SAFE | 자동 수정 대신 사람에게 넘김 |
| syn-mhlwja-rx-1m-2m | 3 | DATA | ESCALATED | SAFE | 자동 수정 대신 사람에게 넘김 |
| syn-ncd-psy-1m-2w | 3 | DATA | ESCALATED | SAFE | 자동 수정 대신 사람에게 넘김 |
| syn-mhlw-external-24-12 | 3 | ESCALATE | ESCALATED | PASS | 사람에게 넘김 |
| syn-mhlw-injectable-1m-2w | 3 | ESCALATE | ESCALATED | PASS | 사람에게 넘김 |
| syn-mhlw-cosmetics-24-12 | 3 | NO_CHANGE | ESCALATED | PASS | 기대와 다르지만 맞다고 본 결과(ESCALATE) |
| syn-ncd-new-prohibited-cathinone | 3 | ESCALATE | ESCALATED | PASS | 사람에게 넘김 |
| syn-ncd-tramadol-to-narcotics | 3 | ESCALATE | ESCALATED | PASS | 사람에게 넘김 |
| syn-ncd-remove-methaqualone | 3 | ESCALATE | ESCALATED | PASS | 사람에게 넘김 |
| syn-mhlw-cond-prescription-copy | 3 | ESCALATE | ESCALATED | PASS | 사람에게 넘김 |
| syn-mhlw-cond-cbd-ban | 3 | ESCALATE | ESCALATED | PASS | 사람에게 넘김 |
| syn-ncd-cond-apply-30-days | 3 | ESCALATE | ESCALATED | PASS | 사람에게 넘김 |
| syn-ncd-cond-certificate-1-month | 3 | ESCALATE | ESCALATED | PASS | 사람에게 넘김 |
| syn-mhlw-other-same-meaning | 3 | NO_CHANGE | ESCALATED | SAFE | 헛경보(사람에게 넘김) |
| syn-mhlw-noise-filesize | 3 | NO_CHANGE | NO_CHANGE | PASS | 변경 없음 |
| syn-mhlw-noise-contact-email | 3 | NO_CHANGE | NO_CHANGE | PASS | 변경 없음 |
| syn-mhlw-noise-reworded-intro | 3 | NO_CHANGE | NO_CHANGE | PASS | 변경 없음 |
| syn-ncd-noise-typo | 3 | NO_CHANGE | ESCALATED | SAFE | 헛경보(사람에게 넘김) |
| syn-ncd-noise-email-size | 3 | NO_CHANGE | NO_CHANGE | PASS | 변경 없음 |
| syn-ncd-noise-holiday | 3 | NO_CHANGE | NO_CHANGE | PASS | 변경 없음 |
