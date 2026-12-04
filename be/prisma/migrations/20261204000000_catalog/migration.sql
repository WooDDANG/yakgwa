-- CreateTable
CREATE TABLE `catalog_import` (
    `id` CHAR(36) NOT NULL,
    `source_location` TEXT NOT NULL,
    `source_sha256` CHAR(64) NOT NULL,
    `imported_at` DATETIME(3) NOT NULL,
    `provider` VARCHAR(191) NOT NULL,

    UNIQUE INDEX `catalog_import_source_sha256_key`(`source_sha256`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `medication` (
    `id` CHAR(36) NOT NULL,
    `item_code` VARCHAR(32) NOT NULL,

    UNIQUE INDEX `medication_item_code_key`(`item_code`),
    UNIQUE INDEX `medication_id_item_code_key`(`id`, `item_code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `catalog_entry` (
    `id` CHAR(36) NOT NULL,
    `catalog_import_id` CHAR(36) NOT NULL,
    `medication_id` CHAR(36) NOT NULL,
    `item_code` VARCHAR(32) NOT NULL,
    `product_name` VARCHAR(191) NOT NULL,
    `manufacturer` VARCHAR(191) NULL,
    `dosage_form` VARCHAR(191) NULL,
    `approved_dosage` TEXT NULL,
    `ingredient_text` TEXT NULL,

    UNIQUE INDEX `catalog_entry_catalog_import_id_item_code_key`(`catalog_import_id`, `item_code`),
    UNIQUE INDEX `catalog_entry_medication_id_id_key`(`medication_id`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `medication_version` (
    `id` CHAR(36) NOT NULL,
    `medication_id` CHAR(36) NOT NULL,
    `catalog_entry_id` CHAR(36) NOT NULL,
    `content_sha256` CHAR(64) NOT NULL,
    `product_name` VARCHAR(191) NOT NULL,
    `manufacturer` VARCHAR(191) NULL,
    `dosage_form` VARCHAR(191) NULL,
    `medication_class` ENUM('PRESCRIPTION', 'OTC') NOT NULL,
    `max_daily_quantity` DECIMAL(20, 8) NULL,
    `max_daily_unit` VARCHAR(191) NULL,

    UNIQUE INDEX `medication_version_medication_id_id_key`(`medication_id`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ingredient` (
    `id` VARCHAR(191) NOT NULL,
    `who_inn` VARCHAR(191) NOT NULL,

    UNIQUE INDEX `ingredient_who_inn_key`(`who_inn`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `medication_ingredient` (
    `id` CHAR(36) NOT NULL,
    `medication_version_id` CHAR(36) NOT NULL,
    `ingredient_id` VARCHAR(191) NOT NULL,
    `amount` DECIMAL(20, 8) NULL,
    `amount_unit` VARCHAR(191) NULL,
    `basis_quantity` DECIMAL(20, 8) NOT NULL,
    `basis_unit` VARCHAR(191) NOT NULL,
    `percentage` DECIMAL(11, 8) NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `catalog_entry` ADD CONSTRAINT `catalog_entry_catalog_import_id_fkey` FOREIGN KEY (`catalog_import_id`) REFERENCES `catalog_import`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `catalog_entry` ADD CONSTRAINT `catalog_entry_medication_id_item_code_fkey` FOREIGN KEY (`medication_id`, `item_code`) REFERENCES `medication`(`id`, `item_code`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `medication_version` ADD CONSTRAINT `medication_version_medication_id_fkey` FOREIGN KEY (`medication_id`) REFERENCES `medication`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `medication_version` ADD CONSTRAINT `medication_version_medication_id_catalog_entry_id_fkey` FOREIGN KEY (`medication_id`, `catalog_entry_id`) REFERENCES `catalog_entry`(`medication_id`, `id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `medication_ingredient` ADD CONSTRAINT `medication_ingredient_medication_version_id_fkey` FOREIGN KEY (`medication_version_id`) REFERENCES `medication_version`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `medication_ingredient` ADD CONSTRAINT `medication_ingredient_ingredient_id_fkey` FOREIGN KEY (`ingredient_id`) REFERENCES `ingredient`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

