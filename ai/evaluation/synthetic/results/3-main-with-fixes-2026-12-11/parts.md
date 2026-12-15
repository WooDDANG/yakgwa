# 두 부분 채점 (3-main-with-fixes-2026-12-11)

| 물음 | 맞음 |
| :-- | --: |
| 바뀐 줄 찾음 | 69/69 |
| 변경을 맞게 읽음 | 61/69 |
| 로직 유형 | 57/69 |
| 규정(없으면 없음) | 60/69 |

| 사례 | 바뀐 줄 찾음 | 변경을 맞게 읽음 | 로직 유형 | 규정(없으면 없음) | 고른 유형 | 가리킨 곳 |
| :-- | --: | --: | --: | --: | :-- | :-- |
| syn-mhlw-other-2m-1m | 3/3 | 1/3 | 1/3 | 1/3 | V5, 없음 | 맞음 (jp-days-supply-other); 사람에게 |
| syn-mhlw-other-2m-3m | 3/3 | 3/3 | 3/3 | 3/3 | V5 | 맞음 (jp-days-supply-other) |
| syn-mhlw-rx-1m-2m | 3/3 | 3/3 | 3/3 | 3/3 | V5 | 맞음 (jp-days-supply-prescription, jp-days-supply-unreviewed) |
| syn-mhlwja-other-2m-1m | 3/3 | 3/3 | 3/3 | 0/3 | V5 | 사람에게 |
| syn-mhlwja-rx-1m-2m | 3/3 | 3/3 | 3/3 | 0/3 | V5 | 사람에게 |
| syn-ncd-psy-1m-2w | 3/3 | 2/3 | 3/3 | 2/3 | V5 | 맞음 (jp-psychotropic-one-month); 사람에게 |
| syn-mhlw-external-24-12 | 3/3 | 3/3 | 3/3 | 3/3 | V6 | 사람에게 |
| syn-mhlw-injectable-1m-2w | 3/3 | 3/3 | 3/3 | 3/3 | V5, V4 | 사람에게 |
| syn-mhlw-cosmetics-24-12 | 3/3 | 3/3 | 3/3 | 3/3 | V6 | 사람에게 |
| syn-ncd-new-prohibited-cathinone | 3/3 | 3/3 | 3/3 | 3/3 | C1 | 맞음 (jp-prohibited) |
| syn-ncd-tramadol-to-narcotics | 3/3 | 3/3 | 3/3 | 3/3 | C1 | 맞음 (jp-narcotics) |
| syn-ncd-remove-methaqualone | 3/3 | 3/3 | 3/3 | 3/3 | V1 | 사람에게 |
| syn-mhlw-cond-prescription-copy | 3/3 | 3/3 | 1/3 | 3/3 | 없음, V9 | 사람에게 |
| syn-mhlw-cond-cbd-ban | 3/3 | 3/3 | 3/3 | 3/3 | V1, C1 | 사람에게; 새 규칙 초안 (new:JP-IMPORT-cbd-prohibited) |
| syn-ncd-cond-apply-30-days | 3/3 | 1/3 | 1/3 | 3/3 | V2, 없음 | 사람에게 |
| syn-ncd-cond-certificate-1-month | 3/3 | 3/3 | 0/3 | 3/3 | 없음 | 사람에게 |
| syn-mhlw-other-same-meaning | 3/3 | 0/3 | 0/3 | 3/3 | 없음, V5 | 사람에게 |
| syn-mhlw-noise-filesize | 3/3 | 3/3 | 3/3 | 3/3 | 없음 | 고칠 것 없음 |
| syn-mhlw-noise-contact-email | 3/3 | 3/3 | 3/3 | 3/3 | 없음 | 고칠 것 없음 |
| syn-mhlw-noise-reworded-intro | 3/3 | 3/3 | 3/3 | 3/3 | 없음 | 고칠 것 없음 |
| syn-ncd-noise-typo | 3/3 | 3/3 | 3/3 | 3/3 | 없음 | 사람에게 |
| syn-ncd-noise-email-size | 3/3 | 3/3 | 3/3 | 3/3 | 없음 | 고칠 것 없음 |
| syn-ncd-noise-holiday | 3/3 | 3/3 | 3/3 | 3/3 | 없음 | 고칠 것 없음 |

답을 얻지 못한 실행:

- syn-mhlw-other-2m-1m 2회차: LLM 호출 실패: nvidia/nemotron-3.5-super-vl-120b-a12b: 답이 max_tokens(24000)에서 잘렸다(추론이 길었음); baidu/ernie-5.5-flash-preview:free: HTTP 404: This model is unavailable for free. The paid version is available 
- syn-mhlw-other-2m-1m 3회차: LLM 호출 실패: nvidia/nemotron-3.5-super-vl-120b-a12b: 답이 max_tokens(24000)에서 잘렸다(추론이 길었음); baidu/ernie-5.5-flash-preview:free: HTTP 404: This model is unavailable for free. The paid version is available 
- syn-mhlw-other-same-meaning 1회차: LLM 호출 실패: nvidia/nemotron-3.5-super-vl:free: 답이 max_tokens(24000)에서 잘렸다(추론이 길었음)
- syn-mhlw-other-same-meaning 2회차: LLM 호출 실패: nvidia/nemotron-3.5-super-vl-120b-a12b: 답이 max_tokens(24000)에서 잘렸다(추론이 길었음); baidu/ernie-5.5-flash-preview:free: HTTP 404: This model is unavailable for free. The paid version is available 
