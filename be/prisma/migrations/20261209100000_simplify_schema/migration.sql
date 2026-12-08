-- DB 구조 단순화: 34개 테이블(별도 디버깅 DB 포함)을 단일 앱 DB 17개 테이블로 통합한다.
-- 1) 불변 스냅샷 하위 테이블을 부모 JSON 컬럼으로 이관
-- 2) 1컬럼 앵커(country_regulation) 및 미구현 계정·권한·배포·잠금 테이블 제거
-- 3) 별도 디버깅 DB의 debug_trace를 앱 DB로 통합(events_json 포함)

-- 1. 신규 JSON 컬럼 추가 (이관 전 임시 NULL 허용 후 NOT NULL로 변경)
ALTER TABLE `medication_version`
    ADD COLUMN `ingredients_json` JSON NULL;

ALTER TABLE `regulation_version`
    ADD COLUMN `target_ingredients_json` JSON NULL,
    ADD COLUMN `evidence_json` JSON NULL;

ALTER TABLE `policy_release`
    ADD COLUMN `coverage_json` JSON NULL;

ALTER TABLE `maintenance_run`
    ADD COLUMN `events_json` JSON NULL,
    ADD COLUMN `snapshots_json` JSON NULL;

ALTER TABLE `change_proposal_version`
    ADD COLUMN `validations_json` JSON NULL;

-- 2. 기존 데이터 JSON 이관 (기존 행이 있는 환경에서도 무손실 전환)
UPDATE `medication_version` mv
SET mv.`ingredients_json` = COALESCE(
    (
        SELECT JSON_ARRAYAGG(
            JSON_OBJECT(
                'whoInn', i.`who_inn`,
                'amount', IF(mi.`amount` IS NULL, NULL, CAST(mi.`amount` AS CHAR)),
                'amountUnit', mi.`amount_unit`,
                'basisQuantity', CAST(mi.`basis_quantity` AS CHAR),
                'basisUnit', mi.`basis_unit`,
                'percentage', IF(mi.`percentage` IS NULL, NULL, CAST(mi.`percentage` AS CHAR))
            )
        )
        FROM `medication_ingredient` mi
        JOIN `ingredient` i ON i.`id` = mi.`ingredient_id`
        WHERE mi.`medication_version_id` = mv.`id`
    ),
    JSON_ARRAY()
);

UPDATE `regulation_version` rv
SET
    rv.`target_ingredients_json` = COALESCE(
        (
            SELECT JSON_ARRAYAGG(i.`who_inn`)
            FROM `regulation_target_ingredient` rti
            JOIN `ingredient` i ON i.`id` = rti.`ingredient_id`
            WHERE rti.`regulation_version_id` = rv.`id`
        ),
        JSON_ARRAY()
    ),
    rv.`evidence_json` = COALESCE(
        (
            SELECT JSON_ARRAYAGG(
                JSON_OBJECT(
                    'sourceId', ss.`source_document_id`,
                    'sourceSnapshotId', re.`source_snapshot_id`,
                    'locator', re.`locator`
                )
            )
            FROM `regulation_evidence` re
            JOIN `source_snapshot` ss ON ss.`id` = re.`source_snapshot_id`
            WHERE re.`regulation_version_id` = rv.`id`
        ),
        JSON_ARRAY()
    );

UPDATE `policy_release` pr
SET pr.`coverage_json` = COALESCE(
    (
        SELECT JSON_OBJECTAGG(country_code, areas_json)
        FROM (
            SELECT
                rc.`country_code`,
                JSON_OBJECTAGG(rc.`area`, rc.`status`) AS areas_json
            FROM `release_coverage` rc
            WHERE rc.`policy_release_id` = pr.`id`
            GROUP BY rc.`country_code`
        ) grouped
    ),
    JSON_OBJECT()
);

UPDATE `maintenance_run` mr
SET
    mr.`events_json` = COALESCE(
        (
            SELECT JSON_ARRAYAGG(
                JSON_OBJECT(
                    'seq', mre.`seq`,
                    'occurredAt', DATE_FORMAT(mre.`occurred_at`, '%Y-%m-%dT%H:%i:%s.%fZ'),
                    'stage', mre.`stage`,
                    'message', mre.`message`
                )
            )
            FROM `maintenance_run_event` mre
            WHERE mre.`maintenance_run_id` = mr.`id`
        ),
        JSON_ARRAY()
    ),
    mr.`snapshots_json` = COALESCE(
        (
            SELECT JSON_ARRAYAGG(
                JSON_OBJECT(
                    'sourceDocumentId', rs.`source_document_id`,
                    'sourceSnapshotId', rs.`source_snapshot_id`,
                    'role', rs.`role`
                )
            )
            FROM `run_snapshot` rs
            WHERE rs.`maintenance_run_id` = mr.`id`
        ),
        JSON_ARRAY()
    );

UPDATE `change_proposal_version` cpv
SET cpv.`validations_json` = COALESCE(
    (
        SELECT JSON_ARRAYAGG(
            JSON_OBJECT(
                'kind', va.`kind`,
                'startedAt', DATE_FORMAT(va.`started_at`, '%Y-%m-%dT%H:%i:%s.%fZ'),
                'finishedAt', IF(va.`finished_at` IS NULL, NULL, DATE_FORMAT(va.`finished_at`, '%Y-%m-%dT%H:%i:%s.%fZ')),
                'passed', IF(va.`passed` IS NULL, NULL, IF(va.`passed` = 1, CAST(TRUE AS JSON), CAST(FALSE AS JSON))),
                'resultJson', va.`result_json`,
                'resultSha256', va.`result_sha256`
            )
        )
        FROM `validation_attempt` va
        WHERE va.`change_proposal_version_id` = cpv.`id`
    ),
    JSON_ARRAY()
);

-- 3. 신규 JSON 컬럼 NOT NULL 전환
ALTER TABLE `medication_version`
    MODIFY COLUMN `ingredients_json` JSON NOT NULL;

ALTER TABLE `regulation_version`
    MODIFY COLUMN `target_ingredients_json` JSON NOT NULL,
    MODIFY COLUMN `evidence_json` JSON NOT NULL;

ALTER TABLE `policy_release`
    MODIFY COLUMN `coverage_json` JSON NOT NULL;

ALTER TABLE `maintenance_run`
    MODIFY COLUMN `events_json` JSON NOT NULL,
    MODIFY COLUMN `snapshots_json` JSON NOT NULL;

ALTER TABLE `change_proposal_version`
    MODIFY COLUMN `validations_json` JSON NOT NULL;

-- 4. 외래 키 및 CHECK 제약 정리
ALTER TABLE `catalog_entry`
    DROP FOREIGN KEY `catalog_entry_medication_id_item_code_fkey`,
    ADD CONSTRAINT `catalog_entry_medication_id_fkey` FOREIGN KEY (`medication_id`) REFERENCES `medication`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE `medication`
    DROP INDEX `medication_id_item_code_key`;

ALTER TABLE `regulation_version`
    DROP FOREIGN KEY `regulation_version_regulation_id_fkey`;

ALTER TABLE `policy_release`
    DROP CHECK `policy_release_origin_matches_creation_path`,
    DROP FOREIGN KEY `policy_release_origin_change_proposal_version_id_origin_rev_fkey`,
    DROP COLUMN `origin_review_outcome`,
    ADD CONSTRAINT `policy_release_origin_matches_creation_path`
        CHECK ((`creation_path` = 'INITIAL_SEED' AND `origin_change_proposal_version_id` IS NULL)
            OR (`creation_path` = 'CHANGE_PROPOSAL' AND `origin_change_proposal_version_id` IS NOT NULL));

ALTER TABLE `assessment_history`
    DROP FOREIGN KEY `assessment_history_user_id_fkey`,
    DROP INDEX `assessment_history_user_id_deleted_at_assessed_at_idx`,
    DROP COLUMN `user_id`;

ALTER TABLE `maintenance_run`
    DROP FOREIGN KEY `maintenance_run_started_by_id_fkey`,
    DROP COLUMN `started_by_id`;

-- 5. 조회 인덱스 보강
CREATE INDEX `medication_version_medication_id_content_sha256_idx` ON `medication_version`(`medication_id`, `content_sha256`);
CREATE INDEX `regulation_version_regulation_id_content_sha256_idx` ON `regulation_version`(`regulation_id`, `content_sha256`);
CREATE INDEX `regulation_version_country_code_direction_idx` ON `regulation_version`(`country_code`, `direction`);
CREATE INDEX `maintenance_run_status_idx` ON `maintenance_run`(`status`);

-- 6. 제거 대상 16개 테이블 삭제 (참조 역순)
DROP TABLE `policy_operation_lock`;
DROP TABLE `deployment_attempt`;
DROP TABLE `review_decision`;
DROP TABLE `validation_attempt`;
DROP TABLE `run_snapshot`;
DROP TABLE `maintenance_run_event`;
DROP TABLE `history_access_audit`;
DROP TABLE `access_grant`;
DROP TABLE `login_identity`;
DROP TABLE `user_account`;
DROP TABLE `release_coverage`;
DROP TABLE `regulation_evidence`;
DROP TABLE `regulation_target_ingredient`;
DROP TABLE `country_regulation`;
DROP TABLE `medication_ingredient`;
DROP TABLE `ingredient`;

-- 7. 별도 디버깅 DB에서 통합된 debug_trace 생성
CREATE TABLE `debug_trace` (
    `trace_id` VARCHAR(64) NOT NULL,
    `policy_release_id` CHAR(36) NOT NULL,
    `started_at` DATETIME(3) NOT NULL,
    `duration_ms` INTEGER UNSIGNED NOT NULL,
    `outcome` VARCHAR(191) NOT NULL,
    `events_json` JSON NOT NULL,

    PRIMARY KEY (`trace_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
