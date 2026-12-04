-- CreateTable
CREATE TABLE `user_account` (
    `id` CHAR(36) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `login_identity` (
    `id` CHAR(36) NOT NULL,
    `user_id` CHAR(36) NOT NULL,
    `provider` ENUM('KAKAO') NOT NULL,
    `provider_subject` VARCHAR(191) NOT NULL,

    UNIQUE INDEX `login_identity_provider_provider_subject_key`(`provider`, `provider_subject`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `assessment_history` (
    `id` CHAR(36) NOT NULL,
    `user_id` CHAR(36) NOT NULL,
    `policy_release_id` CHAR(36) NOT NULL,
    `trace_id` VARCHAR(64) NOT NULL,
    `input` JSON NOT NULL,
    `result` JSON NOT NULL,
    `evidence` JSON NOT NULL,
    `assessed_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `deleted_at` DATETIME(3) NULL,

    UNIQUE INDEX `assessment_history_trace_id_key`(`trace_id`),
    INDEX `assessment_history_user_id_deleted_at_assessed_at_idx`(`user_id`, `deleted_at`, `assessed_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `access_grant` (
    `user_id` CHAR(36) NOT NULL,
    `granted_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `revoked_at` DATETIME(3) NULL,

    PRIMARY KEY (`user_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `history_access_audit` (
    `id` CHAR(36) NOT NULL,
    `reviewer_id` CHAR(36) NOT NULL,
    `assessment_history_id` CHAR(36) NULL,
    `filter_user_id` CHAR(36) NULL,
    `action` ENUM('LIST', 'DETAIL') NOT NULL,
    `accessed_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `login_identity` ADD CONSTRAINT `login_identity_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `user_account`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `assessment_history` ADD CONSTRAINT `assessment_history_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `user_account`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `assessment_history` ADD CONSTRAINT `assessment_history_policy_release_id_fkey` FOREIGN KEY (`policy_release_id`) REFERENCES `policy_release`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `access_grant` ADD CONSTRAINT `access_grant_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `user_account`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `history_access_audit` ADD CONSTRAINT `history_access_audit_reviewer_id_fkey` FOREIGN KEY (`reviewer_id`) REFERENCES `user_account`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `history_access_audit` ADD CONSTRAINT `history_access_audit_assessment_history_id_fkey` FOREIGN KEY (`assessment_history_id`) REFERENCES `assessment_history`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;
