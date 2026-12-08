-- 수정안·변경 보고서·검증 결과를 BE에 본문으로 저장한다(#388, #390). 파일 위치 대신 본문을 담는다.
ALTER TABLE `change_proposal_version`
    CHANGE COLUMN `patch_location` `patch_text` LONGTEXT NOT NULL,
    CHANGE COLUMN `report_location` `report_text` LONGTEXT NOT NULL,
    ADD COLUMN `proposal_json` JSON NOT NULL;

ALTER TABLE `validation_attempt`
    DROP COLUMN `result_location`,
    ADD COLUMN `result_json` JSON NULL;

-- 수정안 버전이 없는 실행 결과(변경 없음·사람 확인 필요)의 보고서와, 재검증 실행이 다시 검증하는 원래 수정안
ALTER TABLE `maintenance_run`
    ADD COLUMN `report_text` LONGTEXT NULL,
    ADD COLUMN `revalidates_proposal_id` CHAR(36) NULL;

ALTER TABLE `maintenance_run` ADD CONSTRAINT `maintenance_run_revalidates_proposal_id_fkey` FOREIGN KEY (`revalidates_proposal_id`) REFERENCES `change_proposal_version`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;
