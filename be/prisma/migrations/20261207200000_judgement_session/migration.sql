-- 판정 세션(#283, ADR-0010). 첫 판정의 정책 버전을 고정하고 24시간 뒤 만료한다.
CREATE TABLE `judgement_session` (
    `id` CHAR(36) NOT NULL,
    `policy_release_id` CHAR(36) NOT NULL,
    `issued_question_ids` JSON NOT NULL,
    `last_input` JSON NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `expires_at` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`),
    INDEX `judgement_session_expires_at_idx` (`expires_at`),
    INDEX `judgement_session_policy_release_id_idx` (`policy_release_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `judgement_session` ADD CONSTRAINT `judgement_session_policy_release_id_fkey` FOREIGN KEY (`policy_release_id`) REFERENCES `policy_release`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;
