-- CreateTable
CREATE TABLE `debug_trace` (
    `trace_id` VARCHAR(64) NOT NULL,
    `policy_release_id` CHAR(36) NOT NULL,
    `started_at` DATETIME(3) NOT NULL,
    `duration_ms` INTEGER UNSIGNED NOT NULL,
    `outcome` VARCHAR(191) NOT NULL,

    PRIMARY KEY (`trace_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `debug_event` (
    `id` CHAR(36) NOT NULL,
    `trace_id` VARCHAR(64) NOT NULL,
    `stage` VARCHAR(191) NOT NULL,
    `occurred_at` DATETIME(3) NOT NULL,
    `duration_ms` INTEGER UNSIGNED NOT NULL,
    `error_code` VARCHAR(191) NULL,

    INDEX `debug_event_trace_id_occurred_at_idx`(`trace_id`, `occurred_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `debug_event` ADD CONSTRAINT `debug_event_trace_id_fkey` FOREIGN KEY (`trace_id`) REFERENCES `debug_trace`(`trace_id`) ON DELETE CASCADE ON UPDATE RESTRICT;
