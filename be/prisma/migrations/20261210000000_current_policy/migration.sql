-- CreateTable
CREATE TABLE `current_policy_state` (
    `id` INTEGER NOT NULL,
    `reviewed_on` DATE NOT NULL,

PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `current_country_policy` (
    `country_code` CHAR(2) NOT NULL,
    `coverage_json` JSON NOT NULL,
    `classification_json` JSON NULL,
    `ingredient_link_json` JSON NULL,

PRIMARY KEY (`country_code`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `current_ingredient_group` (
    `name` VARCHAR(191) NOT NULL,
    `ingredients_json` JSON NOT NULL,

PRIMARY KEY (`name`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `current_regulation` (
    `regulation_id` VARCHAR(191) NOT NULL,
    `country_code` CHAR(2) NOT NULL,
    `direction` ENUM('IMPORT', 'EXPORT') NOT NULL,
    `target_type` ENUM('ALL', 'MEDICATION_CLASS', 'INGREDIENTS', 'DESTINATION_CLASS') NOT NULL,
    `target_medication_class` ENUM('PRESCRIPTION', 'OTC') NULL,
    `target_destination_class` ENUM('PRESCRIPTION_CATEGORY', 'OTHER', 'UNREVIEWED') NULL,
    `ingredient_group_name` VARCHAR(191) NULL,
    `target_ingredients_json` JSON NOT NULL,
    `rule_type` VARCHAR(191) NOT NULL,
    `parameters` JSON NOT NULL,
    `next_actions` JSON NULL,
    `evidence_json` JSON NOT NULL,

INDEX `current_regulation_country_code_direction_idx`(`country_code`, `direction`),
    PRIMARY KEY (`regulation_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `current_medication` (
    `medication_id` CHAR(36) NOT NULL,
    `medication_version_id` CHAR(36) NOT NULL,

PRIMARY KEY (`medication_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `policy_change_log` (
    `id` VARCHAR(64) NOT NULL,
    `approved_by` VARCHAR(191) NOT NULL,
    `approved_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `before_json` JSON NOT NULL,
    `after_json` JSON NOT NULL,
    `evidence_sha256` CHAR(64) NOT NULL,
    `validation_json` JSON NOT NULL,

PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `current_regulation` ADD CONSTRAINT `current_regulation_ingredient_group_name_fkey` FOREIGN KEY (`ingredient_group_name`) REFERENCES `current_ingredient_group`(`name`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `current_medication` ADD CONSTRAINT `current_medication_medication_id_medication_version_id_fkey` FOREIGN KEY (`medication_id`, `medication_version_id`) REFERENCES `medication_version`(`medication_id`, `id`) ON DELETE RESTRICT ON UPDATE RESTRICT;
