-- AlterTable
ALTER TABLE `policy_release` ADD COLUMN `origin_change_proposal_version_id` CHAR(36) NULL,
    ADD COLUMN `origin_review_outcome` ENUM('APPROVED', 'REJECTED') NOT NULL DEFAULT 'APPROVED',
    MODIFY `creation_path` ENUM('INITIAL_SEED', 'CHANGE_PROPOSAL') NOT NULL;

-- CreateTable
CREATE TABLE `review_decision` (
    `id` CHAR(36) NOT NULL,
    `change_proposal_version_id` CHAR(36) NOT NULL,
    `reviewer_id` CHAR(36) NOT NULL,
    `baseline_commit_sha` VARCHAR(64) NOT NULL,
    `patch_sha256` CHAR(64) NOT NULL,
    `outcome` ENUM('APPROVED', 'REJECTED') NOT NULL,
    `reason` TEXT NOT NULL,
    `decided_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `review_decision_change_proposal_version_id_key`(`change_proposal_version_id`),
    UNIQUE INDEX `review_decision_change_proposal_version_id_outcome_key`(`change_proposal_version_id`, `outcome`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `deployment_attempt` (
    `id` CHAR(36) NOT NULL,
    `review_decision_id` CHAR(36) NOT NULL,
    `environment_id` VARCHAR(191) NOT NULL,
    `attempt_number` INTEGER UNSIGNED NOT NULL,
    `target_release_id` CHAR(36) NULL,
    `previous_release_id` CHAR(36) NULL,
    `starting_generation` INTEGER UNSIGNED NOT NULL,
    `applied_generation` INTEGER UNSIGNED NULL,
    `pull_request_number` INTEGER UNSIGNED NULL,
    `pull_request_head_sha` VARCHAR(64) NULL,
    `ci_passed` BOOLEAN NULL,
    `merged` BOOLEAN NULL,
    `merge_commit_sha` VARCHAR(64) NULL,
    `status` ENUM('RUNNING', 'COMPLETED', 'FAILED') NOT NULL DEFAULT 'RUNNING',
    `failure_reason` TEXT NULL,
    `recovery` ENUM('RESTORED', 'FAILED', 'STALE') NULL,
    `started_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `finished_at` DATETIME(3) NULL,

    UNIQUE INDEX `deployment_attempt_review_decision_id_attempt_number_key`(`review_decision_id`, `attempt_number`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `policy_operation_lock` (
    `id` INTEGER UNSIGNED NOT NULL,
    `maintenance_run_id` CHAR(36) NULL,
    `deployment_attempt_id` CHAR(36) NULL,

    UNIQUE INDEX `policy_operation_lock_maintenance_run_id_key`(`maintenance_run_id`),
    UNIQUE INDEX `policy_operation_lock_deployment_attempt_id_key`(`deployment_attempt_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE UNIQUE INDEX `policy_release_origin_change_proposal_version_id_key` ON `policy_release`(`origin_change_proposal_version_id`);

-- AddForeignKey
ALTER TABLE `policy_release` ADD CONSTRAINT `policy_release_origin_change_proposal_version_id_fkey` FOREIGN KEY (`origin_change_proposal_version_id`) REFERENCES `change_proposal_version`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `policy_release` ADD CONSTRAINT `policy_release_origin_change_proposal_version_id_origin_rev_fkey` FOREIGN KEY (`origin_change_proposal_version_id`, `origin_review_outcome`) REFERENCES `review_decision`(`change_proposal_version_id`, `outcome`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `review_decision` ADD CONSTRAINT `review_decision_change_proposal_version_id_fkey` FOREIGN KEY (`change_proposal_version_id`) REFERENCES `change_proposal_version`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `review_decision` ADD CONSTRAINT `review_decision_reviewer_id_fkey` FOREIGN KEY (`reviewer_id`) REFERENCES `user_account`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `deployment_attempt` ADD CONSTRAINT `deployment_attempt_review_decision_id_fkey` FOREIGN KEY (`review_decision_id`) REFERENCES `review_decision`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `deployment_attempt` ADD CONSTRAINT `deployment_attempt_environment_id_fkey` FOREIGN KEY (`environment_id`) REFERENCES `service_environment`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `deployment_attempt` ADD CONSTRAINT `deployment_attempt_target_release_id_fkey` FOREIGN KEY (`target_release_id`) REFERENCES `policy_release`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `deployment_attempt` ADD CONSTRAINT `deployment_attempt_previous_release_id_fkey` FOREIGN KEY (`previous_release_id`) REFERENCES `policy_release`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `policy_operation_lock` ADD CONSTRAINT `policy_operation_lock_maintenance_run_id_fkey` FOREIGN KEY (`maintenance_run_id`) REFERENCES `maintenance_run`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `policy_operation_lock` ADD CONSTRAINT `policy_operation_lock_deployment_attempt_id_fkey` FOREIGN KEY (`deployment_attempt_id`) REFERENCES `deployment_attempt`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE `policy_release` ADD CONSTRAINT `policy_release_origin_matches_creation_path`
    CHECK (`origin_review_outcome` = 'APPROVED'
        AND ((`creation_path` = 'INITIAL_SEED' AND `origin_change_proposal_version_id` IS NULL)
        OR (`creation_path` = 'CHANGE_PROPOSAL' AND `origin_change_proposal_version_id` IS NOT NULL)));

ALTER TABLE `policy_operation_lock` ADD CONSTRAINT `policy_operation_lock_singleton`
    CHECK (`id` = 1 AND (`maintenance_run_id` IS NULL OR `deployment_attempt_id` IS NULL));

INSERT INTO `policy_operation_lock` (`id`) VALUES (1);
