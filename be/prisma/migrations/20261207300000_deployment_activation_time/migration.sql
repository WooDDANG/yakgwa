-- 반영 작업 시도의 활성화·복구 시각(#295). 감사 기록에 정책 버전을 언제 바꿨는지 남긴다.
ALTER TABLE `deployment_attempt`
    ADD COLUMN `activated_at` DATETIME(3) NULL,
    ADD COLUMN `restored_at` DATETIME(3) NULL;
