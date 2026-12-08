-- 실행이 공식 출처마다 원문을 어떻게 비교했는지 담은 출처 점검 내역(contracts/source-check-summary.schema.json)을 저장한다.
-- 하네스가 내역을 주지 않은 실행(예전 실행 포함)은 NULL이다.
ALTER TABLE `maintenance_run` ADD COLUMN `source_checks_json` JSON NULL;
