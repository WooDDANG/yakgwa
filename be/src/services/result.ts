/**
 * 실패와 함께 돌려주는 상세 값(예: 활성 정책 버전). 실패 결과 표가 상세를 정한 실패만
 * 오류 본문에 싣는다.
 */
export type FailureDetail = Readonly<Record<string, string>>;

/**
 * 애플리케이션이 예상한 실패를 이름으로 돌려주는 결과.
 * 실패 이름이 HTTP로 어떻게 보이는지는 `api/failures.ts`의 실패 결과 표가 정한다.
 * 예상하지 못한 오류는 결과로 감싸지 않고 던진다.
 */
export type Result<T, Failure extends string> =
  | { ok: true; value: T }
  | { ok: false; failure: Failure; detail?: FailureDetail };

export const ok = <T>(value: T) => ({ ok: true, value }) as const;

export const fail = <Failure extends string>(failure: Failure) =>
  ({ ok: false, failure }) as const;

/** 상세 값과 함께 실패한다. */
export const failWith = <Failure extends string>(
  failure: Failure,
  detail: FailureDetail
) => ({ ok: false, failure, detail }) as const;
