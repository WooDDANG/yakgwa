-- CreateTable
CREATE TABLE `maintenance_run` (
    `id` CHAR(36) NOT NULL,
    `baseline_release_id` CHAR(36) NOT NULL,
    `status` ENUM('RUNNING', 'COMPLETED', 'FAILED') NOT NULL DEFAULT 'RUNNING',
    `started_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `finished_at` DATETIME(3) NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `run_snapshot` (
    `maintenance_run_id` CHAR(36) NOT NULL,
    `source_document_id` VARCHAR(191) NOT NULL,
    `source_snapshot_id` CHAR(36) NOT NULL,
    `role` ENUM('PREVIOUS', 'CURRENT') NOT NULL,

    PRIMARY KEY (`maintenance_run_id`, `source_document_id`, `role`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `change_proposal_version` (
    `id` CHAR(36) NOT NULL,
    `maintenance_run_id` CHAR(36) NOT NULL,
    `version` INTEGER UNSIGNED NOT NULL,
    `baseline_commit_sha` VARCHAR(64) NOT NULL,
    `patch_location` TEXT NOT NULL,
    `patch_sha256` CHAR(64) NOT NULL,
    `report_location` TEXT NOT NULL,
    `report_sha256` CHAR(64) NOT NULL,

    UNIQUE INDEX `change_proposal_version_maintenance_run_id_version_key`(`maintenance_run_id`, `version`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `validation_attempt` (
    `id` CHAR(36) NOT NULL,
    `change_proposal_version_id` CHAR(36) NOT NULL,
    `kind` VARCHAR(191) NOT NULL,
    `started_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `finished_at` DATETIME(3) NULL,
    `passed` BOOLEAN NULL,
    `result_location` TEXT NULL,
    `result_sha256` CHAR(64) NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE UNIQUE INDEX `source_snapshot_source_document_id_id_key` ON `source_snapshot`(`source_document_id`, `id`);

-- AddForeignKey
ALTER TABLE `maintenance_run` ADD CONSTRAINT `maintenance_run_baseline_release_id_fkey` FOREIGN KEY (`baseline_release_id`) REFERENCES `policy_release`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `run_snapshot` ADD CONSTRAINT `run_snapshot_maintenance_run_id_fkey` FOREIGN KEY (`maintenance_run_id`) REFERENCES `maintenance_run`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `run_snapshot` ADD CONSTRAINT `run_snapshot_source_document_id_fkey` FOREIGN KEY (`source_document_id`) REFERENCES `source_document`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `run_snapshot` ADD CONSTRAINT `run_snapshot_source_document_id_source_snapshot_id_fkey` FOREIGN KEY (`source_document_id`, `source_snapshot_id`) REFERENCES `source_snapshot`(`source_document_id`, `id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `change_proposal_version` ADD CONSTRAINT `change_proposal_version_maintenance_run_id_fkey` FOREIGN KEY (`maintenance_run_id`) REFERENCES `maintenance_run`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `validation_attempt` ADD CONSTRAINT `validation_attempt_change_proposal_version_id_fkey` FOREIGN KEY (`change_proposal_version_id`) REFERENCES `change_proposal_version`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;
