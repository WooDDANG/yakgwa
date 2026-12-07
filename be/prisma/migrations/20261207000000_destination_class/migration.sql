-- 목적지 분류(#208): 품목 버전의 나라별 목적지 분류와 규정의 목적지 분류 대상
ALTER TABLE `medication_version` ADD COLUMN `destination_classes` JSON NULL;

ALTER TABLE `regulation_version`
  MODIFY `target_type` ENUM('ALL', 'MEDICATION_CLASS', 'INGREDIENTS', 'DESTINATION_CLASS') NOT NULL,
  ADD COLUMN `target_destination_class` ENUM('PRESCRIPTION_CATEGORY', 'OTHER', 'UNREVIEWED') NULL;
