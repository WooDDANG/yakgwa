-- 검증을 실행하지 않은 수정안의 실행 결과를 더한다. 기존 값과 저장된 실행은 그대로다.
ALTER TABLE `maintenance_run` MODIFY `result` ENUM('UNVALIDATED', 'VALIDATED', 'NO_CHANGE', 'ESCALATED', 'FAILED') NULL;
