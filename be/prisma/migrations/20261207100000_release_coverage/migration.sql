-- 정책 버전의 나라·규제 영역별 coverage(#285)
CREATE TABLE `release_coverage` (
    `policy_release_id` CHAR(36) NOT NULL,
    `country_code` CHAR(2) NOT NULL,
    `area` ENUM('CUSTOMS', 'PHARMACEUTICAL', 'CONTROLLED_SUBSTANCE') NOT NULL,
    `status` ENUM('REVIEWED', 'PARTIAL', 'UNSUPPORTED', 'STALE') NOT NULL,

    PRIMARY KEY (`policy_release_id`, `country_code`, `area`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `release_coverage` ADD CONSTRAINT `release_coverage_policy_release_id_fkey` FOREIGN KEY (`policy_release_id`) REFERENCES `policy_release`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;
