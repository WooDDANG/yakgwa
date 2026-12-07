"""AI 하네스 공용 LLM 패키지: 점검기·패치 하네스·평가 실행기가 함께 쓴다.

- `llm.client`: LLM 클라이언트(`LlmClient`)와 조립 함수 `build_llm_client()`. 모든 LLM 호출은
  이 함수가 만든 클라이언트를 거친다. 이 패키지 밖에서 LLM API 주소를 직접 부르면
  `tests/test_llm_harness.py`가 실패한다.
- `llm.nvidia_scheduler`: NVIDIA 키 풀(`NvidiaKeyPool`)과 프로세스 간 FIFO 스케줄러
  (`AiCallScheduler`). 상태 폴더와 무관하게 공용 DB(`data/snapshots/_llm/scheduler.sqlite3`,
  환경 변수 `AI_SCHEDULER_DB`로만 바꾼다)를 써서 모든 프로세스가 RPM·동시성 한도를 나눈다.
- `llm.env`: 저장소 루트 `.env`와 환경 변수 읽기.
"""
