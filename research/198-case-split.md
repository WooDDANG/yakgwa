# 검토 사례를 참조 사례와 평가 사례로 나누는 방법 조사 (WooDDANG/yakgwa#198)

확인일: 2026-12-06. 결정은 하지 않고 공개 논문과 공식 문서에서 확인한 사실만 모은다. 출처 페이지(주로 arXiv 초록, ACL Anthology, 공식 문서)에서 직접 확인한 내용과, 검색 결과 요약으로만 본 내용은 "확인 수준" 열에 따로 표시했다.

## 답

1. **참조 사례 고르는 방식**: 가장 널리 쓰이는 방식은 입력을 임베딩한 뒤 가장 가까운 예시 k개를 few-shot으로 넣는 kNN 검색이다(KATE). 무작위 선택보다 성능이 높다고 보고됐다. 이 밖에 LM 점수로 학습한 검색기(EPR), 라벨을 붙일 사례 자체를 다양성과 대표성 기준으로 고르는 vote-k가 있다. vote-k는 예산 18건 수준에서도 효과가 보고됐다. 의료 코딩에서는 S-BERT 같은 의미 유사도, 결과(코드) 유사도로 미세조정한 인코더, BM25로 비슷한 환자 문서를 검색해 1·3·5-shot으로 넣는 비교가 있다(CliniBench). 약물명 매핑에서는 예시 대신 표준 용어집(RxNorm)의 후보를 검색해 넣는 RAG가 쓰였다. 예시 선택과 순서에 따라 성능 편차가 크다는 결과가 반복해서 나왔다(Zhao 2021, Liu 2022). 유사도 임계값 아래이면 예시를 넣지 않는 식의 컷오프 기준은 이번 조사에서 공개 근거를 찾지 못했다(미확인).
2. **누수를 막는 분할 방법**: 분할 방법마다 장단점이 있다.
   - **무작위 분할**은 단순하다. 하지만 같은 성분·같은 집단의 사례가 양쪽에 들어가면 일반화 성능을 과대평가할 수 있다(MoleculeNet, DDI-Ben, scikit-learn 문서).
   - **시간 기준 분할**은 "과거로 학습하고 미래로 평가"해 실제 운영 상황을 흉내 낸다. LLM 사전학습 오염도 피할 수 있다(LiveCodeBench). 대신 평가 세트가 작아지고 분포가 치우칠 수 있다.
   - **그룹(성분) 기준 분할**은 같은 그룹이 양쪽에 함께 들어가지 않게 해서 새 그룹에 대한 일반화를 잰다(scikit-learn GroupKFold, 약물 cold-start 분할). 대신 더 어렵고, 그룹 수가 적으면 클래스 분포가 깨질 수 있다.
   - **층화 분할**은 클래스 비율을 유지한다. 다만 scikit-learn 문서는 층화가 통계적 문제가 아니라 공학적 문제를 피하려고 도입됐고, 지표 분산을 인위적으로 줄일 수 있다고 적는다.
   - 사례가 적을 때 참고할 점이 있다. Perez et al.(2021)은 held-out 라벨 데이터로 프롬프트를 고르면 few-shot 성능이 과대평가된다고 보고했다.
3. **채점 지표**: 다음 지표들이 쓰인다.
   - **완전 일치·계층별 정확도**: exact match, 계층 수준별 정확도(ATC Level 4, HS 6자리와 10자리 등).
   - **매크로 F1과 정밀도·재현율**: 희귀 클래스를 반영하려고 쓴다.
   - **비대칭 오류 지표**: 과소판정률과 과대판정률을 따로 보고한다. 응급 triage 연구에서 undertriage와 overtriage, 고위험 재현율, false negative 수를 이렇게 보고한다. 이론적 바탕은 비용 행렬 기반 cost-sensitive 평가(Elkan 2001)다. 다만 표준화된 단일 비대칭 지표는 확인하지 못했다.
   - **사람 보류(deferral) 후 정확도**: 일부 사례를 사람에게 넘긴 뒤 남은 사례의 정확도를 보고한다(ALIGN).
   - **근거 일치율**: ERASER가 정의한 지표를 쓴다. 사람이 표시한 근거와의 일치(IOU F1, token F1, AUPRC)와 충실도(comprehensiveness, sufficiency)다.
4. **공개 사례**: 다음 연구들이 있다.
   - **ATC 코딩**: zero-shot 계층 프롬프트(Chen et al. 2024, GPT-4o exact match 78%), ALIGN(임상시험 약물의 ATC와 MedDRA 코딩, deferral 포함), JMIR AI 2025(GPT-4o로 ATC 2단계 분류).
   - **약물명→RxNorm RAG 매핑**: Kimura et al. 2024, 약사 2명이 정답 200건 구축.
   - **ICD 코딩**: Soroush et al. 2024(LLM 단독은 exact match 50% 미만), Retrieve-Rank 2024, CliniBench 2025(학습 분할에서만 유사 환자 검색), Edin et al. 2023(분할과 지표 재검토).
   - **규제 분류**: HS 관세 분류(ATLAS의 CROSS 판례 기반 무작위 분할, HSCodeComp, 결정론적 workflow), 의료기기 등급 분류(arXiv 2505.18695).
   - **미발견 사례**: 사람이 승인한 과거 판정을 참조 사례로 검색하면서 평가 사례를 분리한 공개 사례는 의약품 반입 규제 분야에서 찾지 못했다(미확인).

## 근거 표

### 1. 참조 사례 선택

| 사실 | 출처 | 확인 수준 |
|---|---|---|
| GPT-3의 결과는 in-context 예시 선택에 따라 크게 흔들린다. 문장 인코더 임베딩으로 테스트 입력과 가장 가까운 학습 예시를 고르는 KATE가 무작위 선택보다 성능을 크게 높였다. 검색용 임베딩을 과제 데이터로 미세조정하면 추가 향상이 있었다. | Liu et al., "What Makes Good In-Context Examples for GPT-3?", DeeLIO 2022 (arXiv 2101.06804), https://aclanthology.org/2022.deelio-1.10 | 검색 결과 요약 |
| LM이 정답 출력에 주는 확률로 후보 예시에 양성과 음성 라벨을 붙이고, 이 라벨로 dense retriever를 학습해 프롬프트 예시를 검색한다(EPR). 여러 baseline보다 성능이 높았다. | Rubin, Herzig, Berant, "Learning To Retrieve Prompts for In-Context Learning", NAACL 2022, https://arxiv.org/abs/2112.08633 | 초록 확인 |
| vote-k는 그래프 기반 비지도 방법이다. 라벨을 붙일 예시를 다양성과 대표성 기준으로 미리 고르고, 테스트 시점에는 이 풀에서 예시를 검색한다. 무작위 선택 대비 상대 성능 향상은 라벨 예산 18건에서 12.9%, 100건에서 11.4%였다. | Su et al., "Selective Annotation Makes Language Models Better Few-Shot Learners", 2022, https://arxiv.org/abs/2209.01975 | 초록 확인 |
| 프롬프트 형식, 예시, 예시 순서만 바꿔도 정확도가 우연 수준에서 SOTA 수준까지 변한다. 모델은 프롬프트 끝쪽 답이나 사전학습에 흔한 답을 선호한다. contextual calibration으로 평균 정확도가 최대 30.0%p 올랐다. | Zhao et al., "Calibrate Before Use", ICML 2021, https://arxiv.org/abs/2102.09690 | 초록 확인 |
| 분류 과제에서 시연 예시의 라벨을 무작위로 바꿔도 성능 손실이 작았다. 성능에는 라벨 공간, 입력 분포, 형식이 더 크게 작용했다. | Min et al., "Rethinking the Role of Demonstrations", EMNLP 2022, https://arxiv.org/abs/2202.12837 | 초록 확인 |
| MIMIC-IV 입원 기록을 질의로 삼아 **학습 분할에서만** 비슷한 기록을 검색하고 1·3·5-shot 예시로 넣는다. 비교한 검색 방식은 S-BERT 의미 유사도, 진단 예측용으로 미세조정한 BioMedBERT(결과 유사도), BM25이고, 기준선은 무작위와 정답 코드 기반 oracle이다. 검색 보강은 생성형 LLM의 성능을 높였지만, encoder 분류기가 여전히 더 좋았다. | Grundmann et al., "CliniBench", 2025, https://arxiv.org/html/2509.26136v2 | 본문 일부 확인 |
| BioBERT 임베딩으로 RxNorm과 RxNorm Extension에서 가까운 임상 약물 20개와 성분 1개를 검색해 LLM 프롬프트에 넣는다. LLM 출력은 용어집과 대조해 환각을 걸러낸다. | Kimura et al., "Mapping Drug Terms via Integration of a Retrieval-Augmented Generation Algorithm with a Large Language Model", Healthc Inform Res 2024;30(4):355–363, https://synapse.koreamed.org/articles/1516088909 | 본문 요약 확인 |
| ATC 코딩에서 계층을 한 단계씩 내려가도록 zero-shot 프롬프트를 썼다. 약물 정의로 grounding하면 정확도가 조금 올랐다. | Chen et al., "Zero-Shot ATC Coding with Large Language Models", 2024, https://arxiv.org/abs/2412.07743 | 초록 확인 |

### 2. 누수 방지 분할

| 사실 | 출처 | 확인 수준 |
|---|---|---|
| GroupKFold는 같은 그룹이 학습과 평가 양쪽에 나타나지 않게 한다. 의료 데이터에서 환자 한 명의 여러 샘플을 그룹으로 묶는 예를 든다. 의존적인 샘플 그룹이 있으면 i.i.d. 가정이 깨진다. | scikit-learn User Guide, "Cross-validation", https://scikit-learn.org/stable/modules/cross_validation.html | 공식 문서 확인 |
| 시계열 데이터에 KFold나 ShuffleSplit을 쓰면 학습과 평가 사이에 부당한 상관이 생겨 일반화 오차를 잘못 추정한다. TimeSeriesSplit은 앞쪽 fold로 학습하고 다음 fold로 평가한다. | 같은 문서 | 공식 문서 확인 |
| StratifiedKFold는 각 fold의 클래스 비율을 유지한다. 단, 층화는 통계적 문제가 아니라 공학적 문제를 피하려고 도입됐고, 교차검증 지표의 분산을 인위적으로 줄일 수 있다. | 같은 문서 | 공식 문서 확인 |
| 분자 데이터에 무작위 분할이 항상 최선은 아니다. scaffold 분할은 구조가 다른 분자를 다른 세트로 나눠서 무작위 분할보다 어렵고 일반화를 더 강하게 시험한다. 시간 분할은 오래된 데이터로 학습하고 새 데이터로 평가해 분야의 실제 발전을 흉내 낸다. | Wu et al., "MoleculeNet: A Benchmark for Molecular Machine Learning", arXiv 1703.00564 (Chemical Science 2018), https://arxiv.org/abs/1703.00564 | PDF 본문 확인 |
| 같은 데이터셋에서 무작위 분할이 scaffold 분할보다 훨씬 쉬웠다(ogbg-molhiv). | Hu et al., "Open Graph Benchmark", 2020, https://arxiv.org/abs/2005.00687 | 검색 결과 요약 |
| scaffold 분할이 항상 무작위 분할보다 어려운 것은 아니라는 반론이 있다(8개 중 3개 데이터셋). | Reimer, Do, Green (UMass), https://sage.cs.umass.edu/publication/reimer_chemspace/reimer_chemspace.pdf | 검색 결과 요약 |
| DDI 평가의 i.i.d. 분할은 기존 약물과 새 약물 사이의 분포 변화를 무시해 비현실적이다. 약물 집합을 기준으로 분할하면 기존 방법 대부분의 성능이 크게 떨어졌다. LLM 기반 방법과 약물 텍스트 정보를 쓴 방법은 상대적으로 견고했다. | Shen et al., "Benchmarking drug-drug interaction prediction methods: a perspective of distribution changes", 2024, https://arxiv.org/abs/2410.18583 | 초록 확인 |
| 문제 공개일을 기록해 두고 모델 학습 cutoff 이후에 공개된 문제로만 평가하면 사전학습 오염을 피할 수 있다. | Jain et al., "LiveCodeBench", 2024, https://arxiv.org/abs/2403.07974 | 초록 확인 |
| ML 기반 과학의 누수를 8가지 유형으로 분류한다. 상위 범주는 학습과 평가의 분리 실패, 부당한 특징, 관심 분포가 아닌 평가 세트다. temporal leakage와 학습·평가 샘플 간 비독립성이 여기에 포함된다. 누수를 고치자 성능 우위가 사라진 사례가 있다. | Kapoor & Narayanan, "Leakage and the Reproducibility Crisis in ML-based Science", arXiv 2207.07048 (Patterns 2023), https://arxiv.org/abs/2207.07048, https://reproducible.cs.princeton.edu/ | 초록과 프로젝트 페이지 확인. 유형별 세부 정의는 미확인 |
| 이전 MIMIC 코딩 연구들은 학습·평가 분할을 잘못 표집했고 macro F1도 최적이 아니게 계산했다. 층화 표집과 동일한 실험 설정으로 다시 비교했다. 모든 모델이 희귀 코드에서 고전했다. | Edin et al., "Automated Medical Coding on MIMIC-III and MIMIC-IV: A Critical Review and Replicability Study", SIGIR 2023, https://arxiv.org/abs/2304.10909 | 초록 확인 |
| held-out 라벨 예시로 프롬프트와 모델을 고르면 few-shot 성능이 과대평가된다. 그런 예시가 없을 때 쓰는 교차검증과 MDL은 무작위 선택보다 조금 나은 수준이었다. | Perez, Kiela, Cho, "True Few-Shot Learning with Language Models", 2021, https://arxiv.org/abs/2105.11447 | 초록 확인 |
| ATLAS는 CROSS 판례 18,731건을 무작위로 나눴다(검증 200건, 평가 200건, 나머지 학습). 시간 기준이나 판례 그룹 기준 분할은 하지 않았다. | "ATLAS: Benchmarking and Adapting LLMs for Global Trade via Harmonized Tariff Code Classification", 2025, https://arxiv.org/html/2509.18400v1 | 본문 확인 |
| CliniBench는 70/10/20으로 분할하고 검색 풀은 학습 분할로 한정했다. 환자 단위 분할인지는 확인하지 못했다. | https://arxiv.org/html/2509.26136v2 | 본문 일부 확인 |

### 3. 채점 지표

| 사실 | 출처 | 확인 수준 |
|---|---|---|
| ATC 코딩을 exact match 정확도로 평가했다. GPT-4o 78%, Llama 3.1 70B 60%였다. | Chen et al. 2024, https://arxiv.org/abs/2412.07743 | 초록 확인 |
| 지표로 계층 수준별 정확도(MedDRA HLGT, ATC Level 4), 흔한 약과 드문 약별 정확도, deferral 비율에 따른 정확도, 코드당 비용을 쓴다. ATC Level 4 정확도는 72–73%였고, 30%를 사람에게 넘기면 90%까지 올랐다. | Seedat et al., "ALIGN", 2024, https://arxiv.org/abs/2411.13163 | 초록 확인 |
| HTS 분류를 10자리 완전 일치, 6자리 일치, 평균 일치 자릿수로 평가했다. | ATLAS, https://arxiv.org/html/2509.18400v1 | 본문 확인 |
| HS 분류를 4자리와 6자리의 top-1·top-3 정확도로 평가했다. | Zhang et al., "A Deterministic Agentic Workflow for HS Tariff Classification", 2026, https://arxiv.org/abs/2605.14857 | 초록 확인 |
| 비용 행렬이 합리적인 조건을 규정하고, 경제적으로 일관되지 않은 비용 행렬을 정의하는 실수를 피하는 법을 제시한다. | Elkan, "The Foundations of Cost-Sensitive Learning", IJCAI 2001, https://ijcai.org/proceedings/2001/133 | 초록 확인 |
| 응급 triage LLM 연구는 undertriage(기준보다 낮은 중증도로 판정)와 overtriage를 따로 보고한다. "임상적으로 유의한" 오류를 별도 지표로 둔 연구가 있다. 실제 ED 사례 연구에서 LLM의 overtriage는 6–56%, undertriage는 6–36%였다. | Aljohani et al., "Domain-Adapted Small Language Models for Reliable Clinical Triage", 2026, https://arxiv.org/abs/2604.26766 ; JMIR 2026;e91442, https://www.jmir.org/2026/1/e91442 | 검색 결과 요약. 2604.26766 초록에는 지표 정의가 없어 정의는 미확인 |
| 사람 근거와의 일치 지표: IOU F1(겹침이 0.5를 넘으면 일치로 보고 F1 계산), token-level F1, 연속 점수의 AUPRC. 충실도 지표: comprehensiveness(근거를 제거하면 예측 확률이 얼마나 떨어지는지), sufficiency(근거만 남기면 예측 확률이 얼마나 떨어지는지). | DeYoung et al., "ERASER", ACL 2020, https://arxiv.org/abs/1911.03429 | 본문(ar5iv) 확인 |
| 약물명 매핑을 R-Precision과 hit rate로 평가했다. R-Prec은 BioBERT 23.37%, LLM+RAG 41–50%였고, hit rate는 Mixtral 94.47%였다. | Kimura et al. 2024, https://synapse.koreamed.org/articles/1516088909 | 본문 요약 확인 |
| MIMIC 코딩에서 macro F1을 잘못 계산한 선행 연구가 많았다. 바로잡으면 macro F1이 약 두 배가 된다. decision boundary 조정도 포함해 비교했다. | Edin et al. 2023, https://arxiv.org/abs/2304.10909 | 초록 확인 |

### 4. 공개 사례 (의약품 코딩, 규제 분류, 의료 코딩)

| 사례 | 내용 | 출처 | 확인 수준 |
|---|---|---|---|
| Zero-shot ATC 코딩 | Health Canada 제품 데이터, RABBITS, Ontario 임상 기록을 사용했다. 미세조정한 Llama 3.1 8B가 zero-shot 70B와 정확도가 같았다. 분할 방법은 초록에 없다. | https://arxiv.org/abs/2412.07743 | 초록 확인 |
| ALIGN | 면역학 임상시험 22건의 약물과 병력을 ATC와 MedDRA로 코딩했다. zero-shot 조합형 시스템으로, 후보 생성, 자기 평가, 불확실도 기반으로 사람에게 넘기는 단계로 이뤄진다. 분할은 명시되지 않았다. | https://arxiv.org/abs/2411.13163 | 초록 확인 |
| JMIR AI 2025 (Ogorek et al.) | GPT-4o로 실세계 데이터의 1일 용량 문자열을 ATC 2단계로 분류하고 적응증을 매핑했다. 프롬프트는 전문가 의견으로 반복 개선했다. 흔한 오류는 건강기능식품을 약으로 본 것, 약물 오인, 구분자 지시 미준수였다. chain-of-thought를 쓰면 용량에 따라 분류가 바뀌는 경우를 반영할 수 있었다. 프롬프트 개발과 검증 데이터의 분리 방식, 정확도 수치는 미확인이다(본문 접근 실패). | https://ai.jmir.org/2025/1/e65481 | 검색 결과 요약 |
| 일본 약물→RxNorm RAG 매핑 | 일본 건강보험 약가 코드에 있는 브랜드 약 14,711개를 대상으로 했다. 약사 2명이 정답 200건을 표본으로 만들었다. | https://synapse.koreamed.org/articles/1516088909 | 본문 요약 확인 |
| WHO ATC 원칙 (공식) | 의약품은 주 활성성분의 주된 치료 용도로 분류한다. 함량이나 제형에 따라 치료 용도가 분명히 다르면 한 물질에 ATC 코드가 둘 이상 붙을 수 있다. 예로 finasteride(저용량 D11AX, 고용량 G04C)와 prednisolone(제형별 코드)을 든다. | WHOCC, "Structure and principles", https://atcddd.fhi.no/atc/structure_and_principles/ | 공식 문서 확인 |
| LLM 의료 코드 조회 벤치마크 | Mount Sinai의 코드 27,000여 개를 사용했다. GPT-4의 exact match는 ICD-9-CM 45.9%, ICD-10-CM 33.9%, CPT 49.8%였다. | Soroush et al., "Large Language Models Are Poor Medical Coders", NEJM AI 2024, DOI 10.1056/AIdbp2300040 | 보도자료와 검색 결과 요약 |
| Retrieve-Rank ICD-10-CM | 단일 용어 100건에서 정확도 100%였고, 같은 조건의 vanilla GPT-3.5는 6%였다. 입력이 단순화됐다는 한계를 저자가 직접 밝혔다. | Kwan, "Large language models are good medical coders, if provided with tools", 2024, https://arxiv.org/abs/2407.12849 | 초록 확인 |
| CliniBench | 위 1·2절 참조. 유사 환자 검색 예시와 학습 분할 한정 검색 풀을 썼다. | https://arxiv.org/html/2509.26136v2 | 본문 일부 확인 |
| HS 관세 분류 (ATLAS) | CROSS 판례로 LLaMA-3.3-70B를 미세조정했다. 10자리 정확도 40%였다. 검색과 few-shot은 쓰지 않았고 향후 과제로 남겼다. | https://arxiv.org/html/2509.18400v1 | 본문 확인 |
| HSCodeComp | 전자상거래 제품 632개를 관세 전문가 26명이 주석했다. 최고 에이전트 정확도는 46.8%, 사람 전문가는 95.0%였다. | Lan et al., ACL 2026, https://aclanthology.org/2026.acl-long.937/ | 초록 확인 |
| 의료기기 등급 분류 | 규제 맥락에서 AI 모델의 정확도, 해석 가능성, 계산 비용을 비교했다. | Han, Ceross, Bergmann, 2025, https://arxiv.org/abs/2505.18695 | 검색 결과 요약 |

## 미확인 목록

- 의약품 반입이나 여행자 휴대 의약품 규제 분류에 LLM을 적용하면서 사람 승인 사례를 참조 사례와 평가 사례로 나눈 공개 사례는 찾지 못했다.
- 사례 수가 수십 건일 때 참조 사례와 평가 사례를 어떤 비율로 나눠야 하는지에 대한 공개 권고는 찾지 못했다. 가까운 근거는 vote-k(예산 18건)와 Perez et al.(held-out 사용 시 과대평가)이다.
- few-shot 예시 검색에 유사도 임계값(컷오프)을 두고, 임계값 아래이면 예시를 넣지 않거나 판정을 보류하는 방식의 공개 근거는 확인하지 못했다.
- 성분(INN) 단위 그룹 분할을 LLM 기반 의약품 코딩 평가에 쓴 공개 사례는 찾지 못했다. 약물 단위 cold-start 분할은 DDI와 DTI 예측 분야에만 확인했다.
- 과소판정 비용을 가중한 단일 표준 지표는 찾지 못했다. 확인한 연구들은 undertriage와 overtriage를 따로 보고하는 방식만 쓴다.
- JMIR AI 2025(Ogorek et al.)의 정확도 수치와 데이터 분리 방식은 본문 접근 실패로 확인하지 못했다.
- Chen et al.(2412.07743), ALIGN, CliniBench(환자 단위 여부)의 분할 세부는 확인하지 못했다.
- Kapoor & Narayanan의 8개 누수 유형별 정확한 정의 문구(L1–L3.x)는 확인하지 못했다.
- "근거 일치율"을 규제나 의약품 분류 LLM 평가에 실제로 적용한 사례는 찾지 못했다. ERASER는 일반 NLP 벤치마크다.
- Perez et al.(2021)과 Su et al.(2022)의 학회 게재처는 arXiv 페이지에 적혀 있지 않아 확인하지 못했다.
