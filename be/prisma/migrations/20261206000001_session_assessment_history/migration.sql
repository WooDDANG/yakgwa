CREATE TABLE `assessment_history` (
    `id` CHAR(36) NOT NULL,
    `session_id` VARCHAR(128) COLLATE utf8mb4_bin NOT NULL,
    `user_id` CHAR(36) NULL,
    `policy_release_id` CHAR(36) NOT NULL,
    `trace_id` VARCHAR(64) NOT NULL,
    `origin` CHAR(2) NOT NULL,
    `destination` CHAR(2) NOT NULL,
    `input` JSON NOT NULL,
    `result` JSON NOT NULL,
    `evidence` JSON NOT NULL,
    `assessed_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `deleted_at` DATETIME(3) NULL,

    PRIMARY KEY (`id`),
    UNIQUE INDEX `assessment_history_trace_id_key` (`trace_id`),
    INDEX `assessment_history_session_id_deleted_at_assessed_at_id_idx` (`session_id`, `deleted_at`, `assessed_at`, `id`),
    INDEX `assessment_history_policy_release_id_idx` (`policy_release_id`),
    CONSTRAINT `assessment_history_policy_release_id_fkey`
      FOREIGN KEY (`policy_release_id`) REFERENCES `policy_release` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `assessment_session` (
    `session_id` VARCHAR(128) COLLATE utf8mb4_bin NOT NULL,
    `expires` INTEGER UNSIGNED NOT NULL,
    `data` MEDIUMTEXT COLLATE utf8mb4_bin NULL,
    PRIMARY KEY (`session_id`),
    INDEX `assessment_session_expires_idx` (`expires`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
