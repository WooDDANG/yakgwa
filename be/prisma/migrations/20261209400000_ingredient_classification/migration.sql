-- 정책 버전의 나라별 성분 분류 목록(#452). 목록이 없던 기존 정책 버전은 null(분류 단계 미적용)이다.
ALTER TABLE `policy_release`
    ADD COLUMN `classification_json` JSON NULL;
