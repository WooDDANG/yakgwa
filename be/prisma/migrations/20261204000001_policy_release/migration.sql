-- CreateTable
CREATE TABLE `country_regulation` (
    `id` VARCHAR(191) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `regulation_version` (
    `id` CHAR(36) NOT NULL,
    `regulation_id` VARCHAR(191) NOT NULL,
    `content_sha256` CHAR(64) NOT NULL,
    `country_code` CHAR(2) NOT NULL,
    `direction` ENUM('IMPORT', 'EXPORT') NOT NULL,
    `effective_from` DATE NOT NULL,
    `effective_to` DATE NULL,
    `target_type` ENUM('ALL', 'MEDICATION_CLASS', 'INGREDIENTS') NOT NULL,
    `target_medication_class` ENUM('PRESCRIPTION', 'OTC') NULL,
    `ingredient_group_name` VARCHAR(191) NULL,
    `rule_type` VARCHAR(191) NOT NULL,
    `parameters` JSON NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `regulation_target_ingredient` (
    `regulation_version_id` CHAR(36) NOT NULL,
    `ingredient_id` VARCHAR(191) NOT NULL,

    PRIMARY KEY (`regulation_version_id`, `ingredient_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `source_document` (
    `id` VARCHAR(191) NOT NULL,
    `authority` VARCHAR(191) NOT NULL,
    `url` TEXT NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `source_snapshot` (
    `id` CHAR(36) NOT NULL,
    `source_document_id` VARCHAR(191) NOT NULL,
    `captured_at` DATETIME(3) NOT NULL,
    `source_location` TEXT NOT NULL,
    `source_sha256` CHAR(64) NOT NULL,

    INDEX `source_snapshot_source_document_id_source_sha256_idx`(`source_document_id`, `source_sha256`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `regulation_evidence` (
    `id` CHAR(36) NOT NULL,
    `regulation_version_id` CHAR(36) NOT NULL,
    `source_snapshot_id` CHAR(36) NOT NULL,
    `locator` TEXT NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `policy_release` (
    `id` CHAR(36) NOT NULL,
    `policy_commit_sha` VARCHAR(64) NOT NULL,
    `reviewed_on` DATE NOT NULL,
    `creation_path` ENUM('INITIAL_SEED') NOT NULL,

    UNIQUE INDEX `policy_release_policy_commit_sha_key`(`policy_commit_sha`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `release_medication` (
    `policy_release_id` CHAR(36) NOT NULL,
    `medication_id` CHAR(36) NOT NULL,
    `medication_version_id` CHAR(36) NOT NULL,

    PRIMARY KEY (`policy_release_id`, `medication_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `release_regulation` (
    `policy_release_id` CHAR(36) NOT NULL,
    `regulation_version_id` CHAR(36) NOT NULL,

    PRIMARY KEY (`policy_release_id`, `regulation_version_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `service_environment` (
    `id` VARCHAR(191) NOT NULL,
    `active_release_id` CHAR(36) NULL,
    `activation_generation` INTEGER UNSIGNED NOT NULL DEFAULT 0,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `regulation_version` ADD CONSTRAINT `regulation_version_regulation_id_fkey` FOREIGN KEY (`regulation_id`) REFERENCES `country_regulation`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `regulation_target_ingredient` ADD CONSTRAINT `regulation_target_ingredient_regulation_version_id_fkey` FOREIGN KEY (`regulation_version_id`) REFERENCES `regulation_version`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `regulation_target_ingredient` ADD CONSTRAINT `regulation_target_ingredient_ingredient_id_fkey` FOREIGN KEY (`ingredient_id`) REFERENCES `ingredient`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `source_snapshot` ADD CONSTRAINT `source_snapshot_source_document_id_fkey` FOREIGN KEY (`source_document_id`) REFERENCES `source_document`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `regulation_evidence` ADD CONSTRAINT `regulation_evidence_regulation_version_id_fkey` FOREIGN KEY (`regulation_version_id`) REFERENCES `regulation_version`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `regulation_evidence` ADD CONSTRAINT `regulation_evidence_source_snapshot_id_fkey` FOREIGN KEY (`source_snapshot_id`) REFERENCES `source_snapshot`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `release_medication` ADD CONSTRAINT `release_medication_policy_release_id_fkey` FOREIGN KEY (`policy_release_id`) REFERENCES `policy_release`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `release_medication` ADD CONSTRAINT `release_medication_medication_id_medication_version_id_fkey` FOREIGN KEY (`medication_id`, `medication_version_id`) REFERENCES `medication_version`(`medication_id`, `id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `release_regulation` ADD CONSTRAINT `release_regulation_policy_release_id_fkey` FOREIGN KEY (`policy_release_id`) REFERENCES `policy_release`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `release_regulation` ADD CONSTRAINT `release_regulation_regulation_version_id_fkey` FOREIGN KEY (`regulation_version_id`) REFERENCES `regulation_version`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `service_environment` ADD CONSTRAINT `service_environment_active_release_id_fkey` FOREIGN KEY (`active_release_id`) REFERENCES `policy_release`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

