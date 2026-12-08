-- 조회 API와 유지보수 실행이 고르는 "가장 최근 정책 버전"을 적재 시각으로 정한다.
-- 이미 있는 정책 버전은 마이그레이션 시각으로 채워지고, 같은 시각끼리는 ID 순으로 고른다.
ALTER TABLE `policy_release`
    ADD COLUMN `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3);
