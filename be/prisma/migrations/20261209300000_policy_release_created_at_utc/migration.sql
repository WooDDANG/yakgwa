-- 20261209200000이 추가한 created_at의 기본값(CURRENT_TIMESTAMP)은 DB 서버 시간대로 채워지고, Prisma가
-- 적재할 때 쓰는 값은 UTC라서 시간대가 UTC보다 앞선 DB에서는 기존 행이 새로 적재한 행보다 "최근"이 된다.
-- 지금(UTC)보다 미래인 값은 그렇게 어긋난 값이므로, 검토일 0시로 바로잡아 이후 적재한 정책 버전이
-- 항상 더 최근이 되게 한다.
UPDATE `policy_release`
SET `created_at` = CAST(`reviewed_on` AS DATETIME(3))
WHERE `created_at` > UTC_TIMESTAMP(3);
