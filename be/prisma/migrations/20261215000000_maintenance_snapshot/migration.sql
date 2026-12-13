-- 유지보수 실행이 쓴 원문 스냅샷을 해시로 보관한다. 기존 표는 그대로다.
CREATE TABLE `maintenance_snapshot` (
    `sha256` CHAR(64) NOT NULL,
    `content` LONGBLOB NOT NULL,
    `format` VARCHAR(8) NOT NULL,
    `size_bytes` INTEGER NOT NULL,
    `stored_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`sha256`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
