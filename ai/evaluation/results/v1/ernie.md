# 변경 탐지 평가: `baidu/ernie-5.5-flash-preview:free`

채점한 구간 48곳(실행하지 못한 구간 1곳). 요청 11회, 토큰 19488+68172, 461.2초.

| 지표 | 값 |
| :-- | :-- |
| 규정 변경(RULE) 중 사람에게 간 것 | 8/8 |
| 규정 변경을 넘겨 버린 것(위험) | 0 |
| 잡음(NOISE) 중 넘긴 것 | 27/30 |
| 잡음인데 사람에게 간 것 | 3 |
| 판단이 갈리는 구간(EITHER): 사람에게 / 넘김 | 2 / 8 |
| 사람이 볼 구간 비율(코드만 쓰면 1.0) | 0.271 |
| 추출: condition, effective_from, kind, value | 6/8, 1/1, 7/8, 1/1 |

| 사례 | 구간 | 정답 | 결정 | 모델 답(종류 · 조건 · 값) | 원문 |
| :-- | --: | :-- | :-- | :-- | :-- |
| A | 1 | EITHER | FLAG | WORDING_ONLY | 申請様式ダウンロード/Downloads |
| A | 2 | RULE | FLAG ✓ | NEW_RULE · OTHER | 留意事項 |
| A | 3 | EITHER | DISMISS | WORDING_ONLY | 向精神薬を自己の疾病の治療のために携帯して出入国する際は、下図により手続きの有無等を確認してください。なお、下図にある総量はこちらからご確認下さい。 |
| A | 4 | EITHER | DISMISS | WORDING_ONLY | その他の薬物(大麻、覚醒剤等)について |
| A | 5 | RULE | FLAG ✓ | RULE_REMOVED · PROHIBITED; RULE_REMOVED · CONCENTRATION_MAX · %; RULE_REMOVED · CONCENTRATION_MAX · %; RULE_REMOVED · CONCENTRATION_MAX · %; RULE_REMOVED · CONCENTRATION_MAX · % | (3)覚醒剤原料 |
| B | 1 | RULE | FLAG ✓ | WORDING_ONLY · 2020-09-01 | 1.医薬品等輸入確認証の発給を要せず個人輸入可能な医薬品等の数量について |
| B | 2 | NOISE | DISMISS ✓ | WORDING_ONLY | 一般の個人が自分で使用するために輸入(いわゆる個人輸入)する場合(海外から持ち帰る場合を含む。)には、原則として、地方厚生局に必要書類を提出して、営業のための輸入でないことの証明を受ける必要がありますが、以下の範囲内については特例的に、税関 |
| B | 3 | NOISE | FLAG ✗ | WORDING_ONLY; WORDING_ONLY; NOT_A_RULE | なお、医師の処方箋又は指示によらない個人の自己使用によって、重大な健康被害の起きるおそれがある医薬品(数量に関わらず厚生労働省の確認を必要とするもの[PDF形式:185KB])については、数量に関係なく、医師からの処方箋等が確認できない限り |
| B | 4 | EITHER | DISMISS | WORDING_ONLY | 上記の範囲を超えた個人輸入の場合、輸入確認の申請が必要となります。申請方法、発給要件については下記リンク先を参照願います。 |
| B | 5 | RULE | FLAG ✓ | NEW_RULE · PROHIBITED; NEW_RULE · PERMIT_REQUIRED | 麻薬及び向精神薬、医薬品覚醒剤原料 |
| B | 6 | RULE | FLAG ✓ | RULE_REMOVED · PROHIBITED; WORDING_ONLY; WORDING_ONLY | 1か月分を超える分量又は注射剤を携帯輸入する場合は、事前に輸入確認証を取得する必要があります。詳しくは、下記「3.お問い合わせ先」の該当する各厚生局のホームページをご確認ください。 |
| B | 7 | EITHER | DISMISS | WORDING_ONLY | 輸入確認の申請先 |
| B | 8 | EITHER | DISMISS | NOT_A_RULE | 医薬品等輸入報告書(輸入確認証)発給状況 |
| DE | 1 | NOISE | DISMISS ✓ | NOT_A_RULE | From January 6th, we will start processing applications for January 16th Japan arrivals or after. |
| DE | 2 | EITHER | DISMISS | WORDING_ONLY | 【Reference】 |
| DE | 3 | NOISE | FLAG ✗ | NEW_RULE · DOCUMENT_REQUIRED; NEW_RULE · DOCUMENT_REQUIRED; NEW_RULE · DOCUMENT_REQUIRED; WORDING_ONLY; WORDING_ONLY | 【NOTE】 |
| DE | 4 | EITHER | FLAG | NEW_RULE · DOCUMENT_REQUIRED | Necessity of medicine for your treatment-the specific reason why you take your medicine, it will not be accertable just  |
| DE | 5 | RULE | FLAG ✓ | NEW_RULE · DOCUMENT_REQUIRED · 3 months; RULE_REMOVED · DOCUMENT_REQUIRED; WORDING_ONLY | The date of issue of medical certificate (Issued date within 3 months) |
| DE | 6 | NOISE | FLAG ✗ | NEW_RULE · DOCUMENT_REQUIRED | 【NOTE】 |
| DE | 7 | NOISE | DISMISS ✓ | WORDING_ONLY | 【NOTE】 |
| DE | 8 | NOISE | DISMISS ✓ | NOT_A_RULE | Please note that contacting us does not necessarily mean that your application will be handled. |
| DE | 9 | NOISE | DISMISS ✓ | NOT_A_RULE | Sometimes emails may not come through successfully due to our high security setting or transmission issues, and such fai |
| DE | 10 | NOISE | DISMISS ✓ | WORDING_ONLY | The signature of the doctor who prescribed your medicines |
| DE | 11 | NOISE | DISMISS ✓ | WORDING_ONLY | Methamphetamine and Amphetamine(INN:Dexamphetamine, Levamfetamine) |
| DE | 12 | RULE | FLAG ✓ | RULE_REMOVED · PROHIBITED | Cannabis |
| DE | 13 | RULE | FLAG ✓ | RULE_REMOVED · PROHIBITED; RULE_REMOVED · PERMIT_REQUIRED | Can I bring medicine manufactured from Cannabis? |
| I1 | 1 | EITHER | DISMISS | NOT_A_RULE | Online Application |
| I1 | 2 | NOISE | DISMISS ✓ | NOT_A_RULE | December 29th, 2026 to January 3rd, 2027 |
| I2 | 1 | EITHER | DISMISS | NOT_A_RULE | Delays in the Application Process for Portable Item Import/Export Permits Due to Email System Issues |
| I3 | 1 | NOISE | DISMISS ✓ | NOT_A_RULE | Delays in the Application Process for Portable Item Import/Export Permits Due to Email System Issues |
| N2 | 1 | NOISE | NOT_RUN |  | on carrying medicine containing controlled substances for travelers entering or leaving Japan. |
| N3 | 1 | NOISE | DISMISS ✓ | NOT_A_RULE | You should apply at least 14 days prior to your travel. If there are not 14days until your arrival date, please contact  |
| N4 | 1 | NOISE | DISMISS ✓ | NOT_A_RULE | Application Guidance |
| N4 | 2 | NOISE | DISMISS ✓ | WORDING_ONLY | ・When you enter/leave Japan carrying your medicine containing controlled substances in Japan for your own medical use, y |
| N4 | 3 | NOISE | DISMISS ✓ | NOT_A_RULE | Controlled Substances List in Japan.(PDF:342KB) |
| N4 | 4 | NOISE | DISMISS ✓ | WORDING_ONLY | If your medicine is in “Narcotics” and/or “Stimulants' Raw Materials”, you need to get a permission before you enter/lea |
| N4 | 5 | NOISE | DISMISS ✓ | NOT_A_RULE | Application form for Narcotics(Word:14KB) ※Sample(PDF:41KB) |
| N4 | 6 | NOISE | DISMISS ✓ | NOT_A_RULE | Application form for Narcotics(Word:14KB) ※Sample(PDF:41KB) |
| N4 | 7 | NOISE | DISMISS ✓ | WORDING_ONLY | ・When you submitted an application form with your electronic signature, please make sure to indicate to that effect in y |
| N4 | 8 | NOISE | DISMISS ✓ | WORDING_ONLY | ・Your name |
| N4 | 9 | NOISE | DISMISS ✓ | WORDING_ONLY | When the doctors signed with their electronic signature on a medical certificate, please make sure to indicate to that e |
| N4 | 10 | NOISE | DISMISS ✓ | WORDING_ONLY | A. If you live in Japan; To the Narcotics Control Department in charge of the area where your domicile is located. |
| N4 | 11 | NOISE | DISMISS ✓ | WORDING_ONLY | You should apply at least 14 days prior to your travel. In case of urgency, please contact us. |
| N4 | 12 | NOISE | DISMISS ✓ | WORDING_ONLY | 1.When you enter/leave Japan, you must carry your medicine with yourself. |
| N4 | 13 | NOISE | DISMISS ✓ | WORDING_ONLY | 1) The psychotropics listed in the following Table(*3) can be imported / exported. If you intend to import / export the  |
| N4 | 14 | NOISE | DISMISS ✓ | WORDING_ONLY | ・Your name |
| N4 | 15 | NOISE | DISMISS ✓ | WORDING_ONLY | No individual travelers can import/export medicines including the following substances, even if they are prescribed medi |
| N4 | 16 | NOISE | DISMISS ✓ | WORDING_ONLY | No |
| N4 | 17 | NOISE | DISMISS ✓ | WORDING_ONLY | Yes |

실행 메모:
- N2-1: 실패 baidu/ernie-5.5-flash-preview:free: HTTP 429: Provider returned error
