-- 정책 버전의 나라별 식약처 성분 → 일본 규제 목록 물질 연결표(#456, ADR-0015). 연결표가 없던 기존 정책 버전은 null이다.
ALTER TABLE `policy_release`
    ADD COLUMN `ingredient_link_json` JSON NULL;
