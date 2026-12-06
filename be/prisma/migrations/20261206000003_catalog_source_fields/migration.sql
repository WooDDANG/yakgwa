ALTER TABLE `catalog_entry`
    MODIFY `product_name` TEXT NOT NULL,
    ADD COLUMN `permit_status` VARCHAR(191) NULL,
    ADD COLUMN `prescription_class_raw` VARCHAR(191) NULL;
