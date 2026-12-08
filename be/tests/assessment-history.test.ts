import { describe, expect, test, vi } from "vitest";
import type { AssessmentInput } from "../src/entity/assessment.js";
import type {
  HistoryPosition,
  StoredAssessmentSnapshot,
} from "../src/entity/assessment-history.js";
import {
  createAssessmentHistory,
  type AssessmentHistoryRepository,
} from "../src/services/assessment-history.js";

/**
 * 조회 기록 모듈(createAssessmentHistory)의 경계 조건을 Express와 DB 없이 interface로 직접 검증한다(#94).
 * 저장소는 세션별로 기록을 가르는 메모리 구현이다. 운영 저장소의 세션 범위 조회와 같은 규칙을 따른다.
 */

const mine = "session-mine";
const other = "session-other";

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const at = (n: number) => `2026-12-0${n}T00:00:00.000Z`;

/** 목록·상세 조립에 쓰이는 필드만 채운 저장된 스냅샷 */
function stored(n: number): StoredAssessmentSnapshot {
  return {
    historyId: uuid(n),
    origin: "KR",
    destination: "JP",
    assessedAt: at(n),
    policyVersion: "policy-v1",
    medications: [
      {
        medicationId: `med-${n}`,
        productName: `가상약 ${n}`,
        status: "NO_RESTRICTION_FOUND",
        displayLabel: "제한 미발견",
        imageUrl: null,
      },
    ],
  } as unknown as StoredAssessmentSnapshot;
}

const input = {
  destination: "JP",
  medications: [{ medicationId: "med-1", quantity: "3", unit: "tablet" }],
} as unknown as AssessmentInput;

interface Row {
  sessionId: string;
  snapshot: StoredAssessmentSnapshot | null;
  input: AssessmentInput | null;
  position: HistoryPosition;
}

function row(
  sessionId: string,
  n: number,
  overrides: Partial<Pick<Row, "snapshot" | "input">> = {}
): Row {
  return {
    sessionId,
    snapshot: stored(n),
    input,
    position: { historyId: uuid(n), assessedAt: at(n) },
    ...overrides,
  };
}

function fakeRepository(initial: Row[]) {
  const rows = [...initial];
  const repository: AssessmentHistoryRepository = {
    async save() {},
    // 최신순으로 limit건을 돌려주고, after가 있으면 그 위치 다음부터 읽는다.
    list: vi.fn(async (sessionId, limit, after) => {
      const own = rows
        .filter((r) => r.sessionId === sessionId)
        .sort((a, b) =>
          b.position.assessedAt.localeCompare(a.position.assessedAt)
        );
      const start = after
        ? own.findIndex((r) => r.position.historyId === after.historyId) + 1
        : 0;
      return own.slice(start, start + limit).map(({ position, snapshot }) => ({
        position,
        snapshot,
      }));
    }),
    async remove(sessionId, historyId) {
      const i = rows.findIndex(
        (r) => r.sessionId === sessionId && r.position.historyId === historyId
      );
      if (i < 0) return false;
      rows.splice(i, 1);
      return true;
    },
    async find(sessionId, historyId) {
      const r = rows.find(
        (x) => x.sessionId === sessionId && x.position.historyId === historyId
      );
      return r ? { snapshot: r.snapshot, input: r.input } : null;
    },
  };
  return { repository, rows };
}

describe("list: 커서와 페이지 경계", () => {
  test.each([
    ["문자열", "not-a-cursor"],
    ["null", null],
    ["historyId가 UUID가 아님", { historyId: "x", assessedAt: at(1) }],
    [
      "assessedAt이 날짜시각이 아님",
      { historyId: uuid(1), assessedAt: "어제" },
    ],
    ["assessedAt이 없음", { historyId: uuid(1) }],
  ])(
    "형식이 맞지 않는 커서(%s)는 invalid_cursor이고 저장소를 읽지 않는다",
    async (_name, cursor) => {
      const { repository } = fakeRepository([row(mine, 1)]);
      const history = createAssessmentHistory(repository);

      await expect(history.list(mine, 10, cursor)).resolves.toBe(
        "invalid_cursor"
      );
      expect(repository.list).not.toHaveBeenCalled();
    }
  );

  test("정확히 limit건이면 nextPosition은 null이다", async () => {
    const { repository } = fakeRepository([row(mine, 1), row(mine, 2)]);
    const history = createAssessmentHistory(repository);

    const page = await history.list(mine, 2);
    if (page === "invalid_cursor") throw new Error("invalid_cursor");

    expect(page.histories).toHaveLength(2);
    expect(page.nextPosition).toBeNull();
    // 다음 페이지 유무를 알려고 limit + 1건을 요청한다.
    expect(repository.list).toHaveBeenCalledWith(mine, 3, undefined);
  });

  test("limit보다 많으면 페이지 마지막 기록의 위치가 nextPosition이고, 그 위치로 이어 읽으면 나머지가 나온다", async () => {
    const { repository } = fakeRepository([
      row(mine, 3),
      row(mine, 2),
      row(mine, 1),
    ]);
    const history = createAssessmentHistory(repository);

    const first = await history.list(mine, 2);
    if (first === "invalid_cursor") throw new Error("invalid_cursor");
    expect(first.histories.map((h) => h.historyId)).toEqual([uuid(3), uuid(2)]);
    expect(first.nextPosition).toEqual({
      historyId: uuid(2),
      assessedAt: at(2),
    });

    const second = await history.list(mine, 2, first.nextPosition);
    if (second === "invalid_cursor") throw new Error("invalid_cursor");
    expect(second.histories.map((h) => h.historyId)).toEqual([uuid(1)]);
    expect(second.nextPosition).toBeNull();
  });

  test("기록이 없으면 빈 목록과 null을 돌려준다", async () => {
    const { repository } = fakeRepository([]);
    const history = createAssessmentHistory(repository);

    await expect(history.list(mine, 10)).resolves.toEqual({
      histories: [],
      nextPosition: null,
    });
  });

  test("다른 세션의 기록은 목록에 나오지 않는다", async () => {
    const { repository } = fakeRepository([row(other, 1), row(mine, 2)]);
    const history = createAssessmentHistory(repository);

    const page = await history.list(mine, 10);
    if (page === "invalid_cursor") throw new Error("invalid_cursor");
    expect(page.histories.map((h) => h.historyId)).toEqual([uuid(2)]);
  });

  test("형식이 깨진 기록은 목록에서 건너뛰되 다음 위치 계산에는 포함한다", async () => {
    const { repository } = fakeRepository([
      row(mine, 3),
      row(mine, 2, { snapshot: null }),
      row(mine, 1),
    ]);
    const history = createAssessmentHistory(repository);

    const page = await history.list(mine, 2);
    if (page === "invalid_cursor") throw new Error("invalid_cursor");
    expect(page.histories.map((h) => h.historyId)).toEqual([uuid(3)]);
    expect(page.nextPosition).toEqual({
      historyId: uuid(2),
      assessedAt: at(2),
    });
  });
});

describe("find", () => {
  test("본인 세션의 기록은 요청 입력에서 목적지를 뺀 채 돌려준다", async () => {
    const { repository } = fakeRepository([row(mine, 1)]);
    const history = createAssessmentHistory(repository);

    const detail = await history.find(mine, uuid(1));

    expect(detail?.historyId).toBe(uuid(1));
    expect(detail?.input).toEqual({ medications: input.medications });
    expect(detail?.input).not.toHaveProperty("destination");
    expect(detail?.input).not.toHaveProperty("answers");
  });

  test("추가 질문 답이 있던 요청은 answers를 함께 돌려준다", async () => {
    const answers = [{ questionId: "q1", value: "1" }];
    const { repository } = fakeRepository([
      row(mine, 1, {
        input: { ...input, answers } as unknown as AssessmentInput,
      }),
    ]);
    const history = createAssessmentHistory(repository);

    expect((await history.find(mine, uuid(1)))?.input.answers).toEqual(answers);
  });

  test("다른 세션의 기록은 없는 기록으로 다룬다", async () => {
    const { repository } = fakeRepository([row(other, 1)]);
    const history = createAssessmentHistory(repository);

    await expect(history.find(mine, uuid(1))).resolves.toBeNull();
  });

  test.each([
    ["스냅샷", { snapshot: null }],
    ["요청 입력", { input: null }],
  ])("형식이 깨진 %s이면 없는 기록으로 다룬다", async (_name, broken) => {
    const { repository } = fakeRepository([row(mine, 1, broken)]);
    const history = createAssessmentHistory(repository);

    await expect(history.find(mine, uuid(1))).resolves.toBeNull();
  });
});

describe("remove: 본인 세션 외 기록 삭제 차단", () => {
  test("다른 세션의 기록은 지워지지 않고 false를 돌려준다", async () => {
    const { repository, rows } = fakeRepository([row(other, 1)]);
    const history = createAssessmentHistory(repository);

    await expect(history.remove(mine, uuid(1))).resolves.toBe(false);
    expect(rows).toHaveLength(1);
    // 주인 세션에서는 여전히 보인다.
    await expect(history.find(other, uuid(1))).resolves.not.toBeNull();
  });

  test("본인 기록은 지워지고, 다시 지우면 false다", async () => {
    const { repository } = fakeRepository([row(mine, 1)]);
    const history = createAssessmentHistory(repository);

    await expect(history.remove(mine, uuid(1))).resolves.toBe(true);
    await expect(history.find(mine, uuid(1))).resolves.toBeNull();
    await expect(history.remove(mine, uuid(1))).resolves.toBe(false);
  });
});
