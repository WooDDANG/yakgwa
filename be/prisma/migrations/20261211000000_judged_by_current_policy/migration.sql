-- 판정이 현재 정책(ADR-0018)을 읽어 세션·조회 기록·실행 추적의 정책 버전 값이 상태 해시(64자)가 된다.
-- 상태 해시는 정책 버전이 아니므로 외래 키를 없애고 열을 넓힌다. 기존 값은 그대로 둔다.
ALTER TABLE `assessment_history` DROP FOREIGN KEY `assessment_history_policy_release_id_fkey`;
ALTER TABLE `judgement_session` DROP FOREIGN KEY `judgement_session_policy_release_id_fkey`;
ALTER TABLE `assessment_history` MODIFY `policy_release_id` VARCHAR(64) NOT NULL;
ALTER TABLE `judgement_session` MODIFY `policy_release_id` VARCHAR(64) NOT NULL;
ALTER TABLE `debug_trace` MODIFY `policy_release_id` VARCHAR(64) NOT NULL;
