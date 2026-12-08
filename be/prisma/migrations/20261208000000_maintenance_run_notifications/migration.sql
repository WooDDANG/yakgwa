-- 유지보수 실행 상태 알림 저장(#387, #390). AI가 알려 준 입력 종류·대상·승인 가능·오류 메시지·시작한 관리자와 단계 이벤트를 남긴다.
-- input_kind와 target은 contracts/maintenance-run.schema.json의 값으로, stage는 같은 계약의 Stage로 검사한다.
ALTER TABLE `maintenance_run`
    ADD COLUMN `input_kind` VARCHAR(32) NULL,
    ADD COLUMN `target` VARCHAR(16) NULL,
    ADD COLUMN `approvable` BOOLEAN NULL,
    ADD COLUMN `error_message` TEXT NULL,
    ADD COLUMN `started_by_id` CHAR(36) NULL,
    ADD CONSTRAINT `maintenance_run_input_kind_check`
        CHECK (`input_kind` IS NULL OR `input_kind` IN ('scenario', 'official_sources', 'check_result', 'deltas', 'deltas_v2')),
    ADD CONSTRAINT `maintenance_run_target_check`
        CHECK (`target` IS NULL OR `target` IN ('backend', 'demo'));

ALTER TABLE `maintenance_run` ADD CONSTRAINT `maintenance_run_started_by_id_fkey` FOREIGN KEY (`started_by_id`) REFERENCES `user_account`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE TABLE `maintenance_run_event` (
    `maintenance_run_id` CHAR(36) NOT NULL,
    `seq` INTEGER UNSIGNED NOT NULL,
    `occurred_at` DATETIME(3) NOT NULL,
    `stage` VARCHAR(32) NOT NULL,
    `message` TEXT NOT NULL,

    PRIMARY KEY (`maintenance_run_id`, `seq`),
    CONSTRAINT `maintenance_run_event_stage_check`
        CHECK (`stage` IN ('CHECKING_SOURCES', 'ROUTING', 'RESEARCHING', 'BASELINE', 'DATA_PATCH', 'CODE_PATCH', 'VALIDATING', 'EVALUATING'))
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `maintenance_run_event` ADD CONSTRAINT `maintenance_run_event_maintenance_run_id_fkey` FOREIGN KEY (`maintenance_run_id`) REFERENCES `maintenance_run`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;
