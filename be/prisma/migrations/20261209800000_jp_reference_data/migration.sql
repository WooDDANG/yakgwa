
-- AlterTable
ALTER TABLE `policy_release` ADD COLUMN `jp_reference_set_id` CHAR(36) NULL;

-- CreateTable
CREATE TABLE `jp_reference_set` (
    `id` CHAR(36) NOT NULL,
    `content_sha256` CHAR(64) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `jp_reference_set_content_sha256_key`(`content_sha256`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `jp_source` (
    `reference_set_id` CHAR(36) NOT NULL,
    `source_id` VARCHAR(64) NOT NULL,
    `publisher` VARCHAR(128) NULL,
    `lang` VARCHAR(8) NULL,
    `kind` VARCHAR(64) NULL,
    `url` TEXT NULL,

    PRIMARY KEY (`reference_set_id`, `source_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `jp_source_file` (
    `reference_set_id` CHAR(36) NOT NULL,
    `path` VARCHAR(255) NOT NULL,
    `source_id` VARCHAR(64) NOT NULL,
    `sha256` CHAR(64) NULL,
    `bytes` INTEGER NULL,
    `fetched_at` VARCHAR(40) NULL,

    PRIMARY KEY (`reference_set_id`, `path`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `jp_legal_basis` (
    `reference_set_id` CHAR(36) NOT NULL,
    `basis_id` VARCHAR(32) NOT NULL,
    `origin` VARCHAR(16) NOT NULL,
    `domain` VARCHAR(64) NULL,
    `source_id` VARCHAR(64) NOT NULL,
    `file` VARCHAR(255) NOT NULL,
    `line_start` INTEGER NULL,
    `line_end` INTEGER NULL,
    `locator` VARCHAR(255) NULL,
    `authority` VARCHAR(32) NULL,
    `authority_rank` INTEGER NULL,
    `quote` TEXT NOT NULL,
    `translation_ko` TEXT NULL,
    `quote_verified` BOOLEAN NOT NULL,
    `quote_found_line` INTEGER NULL,
    `verify_note` TEXT NULL,

    PRIMARY KEY (`reference_set_id`, `basis_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `jp_control_category` (
    `reference_set_id` CHAR(36) NOT NULL,
    `category_code` VARCHAR(16) NOT NULL,
    `name_ja` VARCHAR(64) NULL,

    PRIMARY KEY (`reference_set_id`, `category_code`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `jp_schedule` (
    `reference_set_id` CHAR(36) NOT NULL,
    `schedule_code` VARCHAR(8) NOT NULL,
    `name_short_ja` VARCHAR(16) NULL,
    `name_full_ja` VARCHAR(32) NULL,
    `roman` VARCHAR(8) NULL,

    PRIMARY KEY (`reference_set_id`, `schedule_code`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `jp_medical_use_code` (
    `reference_set_id` CHAR(36) NOT NULL,
    `use_code` VARCHAR(8) NOT NULL,
    `text_ja` TEXT NULL,
    `source_row` VARCHAR(64) NULL,

    PRIMARY KEY (`reference_set_id`, `use_code`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `jp_list` (
    `reference_set_id` CHAR(36) NOT NULL,
    `list_id` VARCHAR(64) NOT NULL,
    `kind` VARCHAR(16) NOT NULL,
    `title_ja` VARCHAR(128) NULL,
    `law_basis` VARCHAR(128) NULL,
    `source_id` VARCHAR(64) NULL,
    `traveller_exception` INTEGER NULL,
    `traveller_exception_text` TEXT NULL,
    `registry_spec_json` JSON NULL,

    PRIMARY KEY (`reference_set_id`, `list_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `jp_substance` (
    `reference_set_id` CHAR(36) NOT NULL,
    `substance_id` INTEGER NOT NULL,
    `list_id` VARCHAR(64) NOT NULL,
    `number` VARCHAR(16) NULL,
    `schedule_code` VARCHAR(8) NULL,
    `prohibited` INTEGER NULL,
    `designated_date` VARCHAR(64) NULL,
    `note` TEXT NULL,
    `source_id` VARCHAR(64) NOT NULL,
    `source_path` VARCHAR(255) NULL,
    `source_row` VARCHAR(64) NULL,

    INDEX `jp_substance_reference_set_id_list_id_idx`(`reference_set_id`, `list_id`),
    PRIMARY KEY (`reference_set_id`, `substance_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `jp_substance_name` (
    `reference_set_id` CHAR(36) NOT NULL,
    `substance_id` INTEGER NOT NULL,
    `lang` VARCHAR(8) NOT NULL,
    `name_type` VARCHAR(8) NOT NULL,
    `name` VARCHAR(512) NOT NULL,
    `name_key` VARCHAR(512) NOT NULL,

    INDEX `jp_substance_name_reference_set_id_name_key_idx`(`reference_set_id`, `name_key`(191)),
    PRIMARY KEY (`reference_set_id`, `substance_id`, `lang`, `name_type`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `jp_substance_category` (
    `reference_set_id` CHAR(36) NOT NULL,
    `substance_id` INTEGER NOT NULL,
    `category_code` VARCHAR(16) NOT NULL,

    PRIMARY KEY (`reference_set_id`, `substance_id`, `category_code`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `jp_substance_use` (
    `reference_set_id` CHAR(36) NOT NULL,
    `substance_id` INTEGER NOT NULL,
    `use_code` VARCHAR(8) NOT NULL,
    `partial` INTEGER NOT NULL DEFAULT 0,

    PRIMARY KEY (`reference_set_id`, `substance_id`, `use_code`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `jp_list_clause` (
    `reference_set_id` CHAR(36) NOT NULL,
    `clause_id` INTEGER NOT NULL,
    `list_id` VARCHAR(64) NOT NULL,
    `number` VARCHAR(16) NULL,
    `text_ja` TEXT NULL,
    `note` TEXT NULL,
    `source_id` VARCHAR(64) NULL,
    `source_path` VARCHAR(255) NULL,
    `source_row` VARCHAR(64) NULL,

    PRIMARY KEY (`reference_set_id`, `clause_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `jp_carry_limit_law` (
    `reference_set_id` CHAR(36) NOT NULL,
    `limit_id` INTEGER NOT NULL,
    `schedule_code` VARCHAR(8) NOT NULL,
    `name_ja` VARCHAR(255) NULL,
    `alias_ja` VARCHAR(64) NULL,
    `amount` DECIMAL(20, 8) NULL,
    `unit` VARCHAR(16) NULL,
    `amount_text` VARCHAR(32) NULL,
    `substance_id` INTEGER NULL,
    `source_id` VARCHAR(64) NOT NULL,
    `source_path` VARCHAR(255) NULL,
    `normalized_file` VARCHAR(255) NULL,
    `normalized_line` INTEGER NULL,

    PRIMARY KEY (`reference_set_id`, `limit_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `jp_carry_limit_ncd` (
    `reference_set_id` CHAR(36) NOT NULL,
    `limit_id` INTEGER NOT NULL,
    `schedule_code` VARCHAR(8) NOT NULL,
    `name_en` VARCHAR(255) NULL,
    `amount` DECIMAL(20, 8) NULL,
    `unit` VARCHAR(16) NULL,
    `source_id` VARCHAR(64) NOT NULL,
    `source_path` VARCHAR(255) NULL,

    PRIMARY KEY (`reference_set_id`, `limit_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `jp_no_quantity_item` (
    `reference_set_id` CHAR(36) NOT NULL,
    `item_id` INTEGER NOT NULL,
    `list_id` VARCHAR(64) NOT NULL,
    `number` VARCHAR(16) NOT NULL,
    `name_ja` VARCHAR(255) NULL,
    `name_en` VARCHAR(255) NULL,
    `maker` VARCHAR(255) NULL,
    `appearance` VARCHAR(64) NULL,
    `parse_note` TEXT NULL,
    `source_id` VARCHAR(64) NOT NULL,
    `source_path` VARCHAR(255) NULL,

    UNIQUE INDEX `jp_no_quantity_item_reference_set_id_list_id_number_key`(`reference_set_id`, `list_id`, `number`),
    PRIMARY KEY (`reference_set_id`, `item_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `policy_release` ADD CONSTRAINT `policy_release_jp_reference_set_id_fkey` FOREIGN KEY (`jp_reference_set_id`) REFERENCES `jp_reference_set`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_source` ADD CONSTRAINT `jp_source_reference_set_id_fkey` FOREIGN KEY (`reference_set_id`) REFERENCES `jp_reference_set`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_source_file` ADD CONSTRAINT `jp_source_file_reference_set_id_fkey` FOREIGN KEY (`reference_set_id`) REFERENCES `jp_reference_set`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_source_file` ADD CONSTRAINT `jp_source_file_reference_set_id_source_id_fkey` FOREIGN KEY (`reference_set_id`, `source_id`) REFERENCES `jp_source`(`reference_set_id`, `source_id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_legal_basis` ADD CONSTRAINT `jp_legal_basis_reference_set_id_fkey` FOREIGN KEY (`reference_set_id`) REFERENCES `jp_reference_set`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_legal_basis` ADD CONSTRAINT `jp_legal_basis_reference_set_id_source_id_fkey` FOREIGN KEY (`reference_set_id`, `source_id`) REFERENCES `jp_source`(`reference_set_id`, `source_id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_control_category` ADD CONSTRAINT `jp_control_category_reference_set_id_fkey` FOREIGN KEY (`reference_set_id`) REFERENCES `jp_reference_set`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_schedule` ADD CONSTRAINT `jp_schedule_reference_set_id_fkey` FOREIGN KEY (`reference_set_id`) REFERENCES `jp_reference_set`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_medical_use_code` ADD CONSTRAINT `jp_medical_use_code_reference_set_id_fkey` FOREIGN KEY (`reference_set_id`) REFERENCES `jp_reference_set`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_list` ADD CONSTRAINT `jp_list_reference_set_id_fkey` FOREIGN KEY (`reference_set_id`) REFERENCES `jp_reference_set`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_list` ADD CONSTRAINT `jp_list_reference_set_id_source_id_fkey` FOREIGN KEY (`reference_set_id`, `source_id`) REFERENCES `jp_source`(`reference_set_id`, `source_id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_substance` ADD CONSTRAINT `jp_substance_reference_set_id_fkey` FOREIGN KEY (`reference_set_id`) REFERENCES `jp_reference_set`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_substance` ADD CONSTRAINT `jp_substance_reference_set_id_list_id_fkey` FOREIGN KEY (`reference_set_id`, `list_id`) REFERENCES `jp_list`(`reference_set_id`, `list_id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_substance` ADD CONSTRAINT `jp_substance_reference_set_id_schedule_code_fkey` FOREIGN KEY (`reference_set_id`, `schedule_code`) REFERENCES `jp_schedule`(`reference_set_id`, `schedule_code`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_substance` ADD CONSTRAINT `jp_substance_reference_set_id_source_id_fkey` FOREIGN KEY (`reference_set_id`, `source_id`) REFERENCES `jp_source`(`reference_set_id`, `source_id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_substance_name` ADD CONSTRAINT `jp_substance_name_reference_set_id_fkey` FOREIGN KEY (`reference_set_id`) REFERENCES `jp_reference_set`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_substance_name` ADD CONSTRAINT `jp_substance_name_reference_set_id_substance_id_fkey` FOREIGN KEY (`reference_set_id`, `substance_id`) REFERENCES `jp_substance`(`reference_set_id`, `substance_id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_substance_category` ADD CONSTRAINT `jp_substance_category_reference_set_id_fkey` FOREIGN KEY (`reference_set_id`) REFERENCES `jp_reference_set`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_substance_category` ADD CONSTRAINT `jp_substance_category_reference_set_id_substance_id_fkey` FOREIGN KEY (`reference_set_id`, `substance_id`) REFERENCES `jp_substance`(`reference_set_id`, `substance_id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_substance_category` ADD CONSTRAINT `jp_substance_category_reference_set_id_category_code_fkey` FOREIGN KEY (`reference_set_id`, `category_code`) REFERENCES `jp_control_category`(`reference_set_id`, `category_code`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_substance_use` ADD CONSTRAINT `jp_substance_use_reference_set_id_fkey` FOREIGN KEY (`reference_set_id`) REFERENCES `jp_reference_set`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_substance_use` ADD CONSTRAINT `jp_substance_use_reference_set_id_substance_id_fkey` FOREIGN KEY (`reference_set_id`, `substance_id`) REFERENCES `jp_substance`(`reference_set_id`, `substance_id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_substance_use` ADD CONSTRAINT `jp_substance_use_reference_set_id_use_code_fkey` FOREIGN KEY (`reference_set_id`, `use_code`) REFERENCES `jp_medical_use_code`(`reference_set_id`, `use_code`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_list_clause` ADD CONSTRAINT `jp_list_clause_reference_set_id_fkey` FOREIGN KEY (`reference_set_id`) REFERENCES `jp_reference_set`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_list_clause` ADD CONSTRAINT `jp_list_clause_reference_set_id_list_id_fkey` FOREIGN KEY (`reference_set_id`, `list_id`) REFERENCES `jp_list`(`reference_set_id`, `list_id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_list_clause` ADD CONSTRAINT `jp_list_clause_reference_set_id_source_id_fkey` FOREIGN KEY (`reference_set_id`, `source_id`) REFERENCES `jp_source`(`reference_set_id`, `source_id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_carry_limit_law` ADD CONSTRAINT `jp_carry_limit_law_reference_set_id_fkey` FOREIGN KEY (`reference_set_id`) REFERENCES `jp_reference_set`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_carry_limit_law` ADD CONSTRAINT `jp_carry_limit_law_reference_set_id_schedule_code_fkey` FOREIGN KEY (`reference_set_id`, `schedule_code`) REFERENCES `jp_schedule`(`reference_set_id`, `schedule_code`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_carry_limit_law` ADD CONSTRAINT `jp_carry_limit_law_reference_set_id_substance_id_fkey` FOREIGN KEY (`reference_set_id`, `substance_id`) REFERENCES `jp_substance`(`reference_set_id`, `substance_id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_carry_limit_law` ADD CONSTRAINT `jp_carry_limit_law_reference_set_id_source_id_fkey` FOREIGN KEY (`reference_set_id`, `source_id`) REFERENCES `jp_source`(`reference_set_id`, `source_id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_carry_limit_law` ADD CONSTRAINT `jp_carry_limit_law_reference_set_id_source_path_fkey` FOREIGN KEY (`reference_set_id`, `source_path`) REFERENCES `jp_source_file`(`reference_set_id`, `path`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_carry_limit_ncd` ADD CONSTRAINT `jp_carry_limit_ncd_reference_set_id_fkey` FOREIGN KEY (`reference_set_id`) REFERENCES `jp_reference_set`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_carry_limit_ncd` ADD CONSTRAINT `jp_carry_limit_ncd_reference_set_id_schedule_code_fkey` FOREIGN KEY (`reference_set_id`, `schedule_code`) REFERENCES `jp_schedule`(`reference_set_id`, `schedule_code`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_carry_limit_ncd` ADD CONSTRAINT `jp_carry_limit_ncd_reference_set_id_source_id_fkey` FOREIGN KEY (`reference_set_id`, `source_id`) REFERENCES `jp_source`(`reference_set_id`, `source_id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_carry_limit_ncd` ADD CONSTRAINT `jp_carry_limit_ncd_reference_set_id_source_path_fkey` FOREIGN KEY (`reference_set_id`, `source_path`) REFERENCES `jp_source_file`(`reference_set_id`, `path`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_no_quantity_item` ADD CONSTRAINT `jp_no_quantity_item_reference_set_id_fkey` FOREIGN KEY (`reference_set_id`) REFERENCES `jp_reference_set`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_no_quantity_item` ADD CONSTRAINT `jp_no_quantity_item_reference_set_id_list_id_fkey` FOREIGN KEY (`reference_set_id`, `list_id`) REFERENCES `jp_list`(`reference_set_id`, `list_id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_no_quantity_item` ADD CONSTRAINT `jp_no_quantity_item_reference_set_id_source_id_fkey` FOREIGN KEY (`reference_set_id`, `source_id`) REFERENCES `jp_source`(`reference_set_id`, `source_id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_no_quantity_item` ADD CONSTRAINT `jp_no_quantity_item_reference_set_id_source_path_fkey` FOREIGN KEY (`reference_set_id`, `source_path`) REFERENCES `jp_source_file`(`reference_set_id`, `path`) ON DELETE RESTRICT ON UPDATE RESTRICT;

