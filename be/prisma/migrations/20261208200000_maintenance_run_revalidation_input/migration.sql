-- 재검증 입력(#190)을 저장할 수 있게 maintenance_run.input_kind의 CHECK 제약에 'revalidation'을 더한다.
-- 값 목록은 contracts/maintenance-run.schema.json의 input_kind와 같아야 한다(be/tests/maintenance-run.test.ts가 확인한다).
ALTER TABLE `maintenance_run`
    DROP CHECK `maintenance_run_input_kind_check`,
    ADD CONSTRAINT `maintenance_run_input_kind_check`
        CHECK (`input_kind` IS NULL OR `input_kind` IN ('scenario', 'official_sources', 'check_result', 'deltas', 'deltas_v2', 'revalidation'));
