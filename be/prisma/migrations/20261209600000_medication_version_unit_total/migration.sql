-- AlterTable
ALTER TABLE `medication_version` ADD COLUMN `unit_total_amount` DECIMAL(20, 8) NULL,
    ADD COLUMN `unit_total_unit` VARCHAR(16) NULL;
