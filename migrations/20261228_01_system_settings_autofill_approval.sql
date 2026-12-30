-- =============================================================================
-- Migration: Bổ sung bảng SystemSettings & cấu hình bật/tắt phê duyệt AutoFill
-- Date     : 2026-12-28
-- Runner   : src/utils/migrationRunner.js
-- Lưu ý    :
--   - Bọc tên bảng trong backtick.
--   - Truyền tường minh NOW(), NOW() cho createdAt, updatedAt trong INSERT.
--   - Khối -- ROLLBACK ở cuối file được comment hoàn toàn bằng '-- '.
-- =============================================================================

CREATE TABLE IF NOT EXISTS `SystemSettings` (
    `settingKey` VARCHAR(100) NOT NULL PRIMARY KEY,
    `settingValue` JSON NOT NULL,
    `description` VARCHAR(255) NULL,
    `updatedBy` VARCHAR(100) NULL,
    `createdAt` DATETIME NOT NULL,
    `updatedAt` DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO `SystemSettings` (
    `settingKey`,
    `settingValue`,
    `description`,
    `updatedBy`,
    `createdAt`,
    `updatedAt`
) VALUES (
    'AUTOFILL_REQUIRE_APPROVAL',
    JSON_OBJECT('enabled', false),
    'Bật/tắt bước phê duyệt trước khi nhập liệu AutoFill',
    'SYSTEM',
    NOW(),
    NOW()
);

-- =============================================================================
-- ROLLBACK (Chạy thủ công khi cần hoàn tác)
-- =============================================================================
-- DELETE FROM `SystemSettings` WHERE `settingKey` = 'AUTOFILL_REQUIRE_APPROVAL';
-- DROP TABLE IF EXISTS `SystemSettings`;
