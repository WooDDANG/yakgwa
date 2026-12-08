-- AlterTable
ALTER TABLE `catalog_entry` ADD COLUMN `cancel_date` DATE NULL,
    ADD COLUMN `dosage_form_class` VARCHAR(32) NULL,
    ADD COLUMN `dosage_form_method` VARCHAR(64) NULL,
    ADD COLUMN `external_24_candidate` BOOLEAN NULL,
    ADD COLUMN `max_daily_amount` DECIMAL(20, 8) NULL,
    ADD COLUMN `max_daily_method` VARCHAR(64) NULL,
    ADD COLUMN `max_daily_unit` VARCHAR(16) NULL,
    ADD COLUMN `max_daily_units` DECIMAL(20, 8) NULL,
    ADD COLUMN `medication_class` ENUM('PRESCRIPTION', 'OTC') NULL,
    ADD COLUMN `narcotic_kind` VARCHAR(191) NULL,
    ADD COLUMN `permit_date` DATE NULL,
    ADD COLUMN `unit_kind` VARCHAR(16) NULL,
    ADD COLUMN `unit_strength_mg` DECIMAL(20, 8) NULL,
    ADD COLUMN `unit_total_amount` DECIMAL(20, 8) NULL,
    ADD COLUMN `unit_total_method` VARCHAR(32) NULL,
    ADD COLUMN `unit_total_text` TEXT NULL,
    ADD COLUMN `unit_total_unit` VARCHAR(16) NULL;

-- CreateTable
CREATE TABLE `catalog_entry_ingredient` (
    `id` CHAR(36) NOT NULL,
    `catalog_entry_id` CHAR(36) NOT NULL,
    `material_code` VARCHAR(32) NOT NULL,
    `total_amount_sequence` VARCHAR(16) NOT NULL,
    `name_kr` VARCHAR(512) NOT NULL,
    `amount_text` VARCHAR(64) NULL,
    `amount_value` DECIMAL(24, 8) NULL,
    `unit_kr` VARCHAR(32) NULL,
    `unit` VARCHAR(32) NULL,
    `name_en` VARCHAR(512) NULL,
    `base_name_en` VARCHAR(512) NULL,
    `salt_suffix_en` VARCHAR(64) NULL,
    `name_en_method` VARCHAR(32) NOT NULL,

    UNIQUE INDEX `catalog_entry_ingredient_catalog_entry_id_material_code_tota_key`(`catalog_entry_id`, `material_code`, `total_amount_sequence`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `catalog_entry_ingredient` ADD CONSTRAINT `catalog_entry_ingredient_catalog_entry_id_fkey` FOREIGN KEY (`catalog_entry_id`) REFERENCES `catalog_entry`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

