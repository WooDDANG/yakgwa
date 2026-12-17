/** 조회 기록의 소유 키. 로그인했으면 계정에, 아니면 비회원 세션 ID에 묶는다. */
export function accountOwner(accountId: string) {
  return `account:${accountId}`;
}

/** 화면에 내주는 계정. 비밀번호 해시는 포함하지 않는다. */
export interface Account {
  id: string;
  email: string;
  name: string;
  profileMascot: string | null;
  noticeAcknowledged: boolean;
}
