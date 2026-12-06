-- Migration: Tạo non-unique index hỗ trợ tra cứu và kiểm tra trùng soDon đang hoạt động trên DonDangKyNhanHieu
-- Date: 2026-12-06
-- Lưu ý:
--   - KHÔNG tạo UNIQUE INDEX vì bảng có thể chứa bản ghi lịch sử (donGoc = 1),
--     bản ghi đã xóa mềm (daXoa = 1), hoặc nhiều bản ghi có soDon NULL / rỗng.
--   - Script idempotent: kiểm tra INFORMATION_SCHEMA.STATISTICS trước khi tạo index.

-- Kiểm tra hiện trạng index trước khi chạy (tùy chọn chạy thủ công):
-- SELECT INDEX_NAME, NON_UNIQUE, SEQ_IN_INDEX, COLUMN_NAME
-- FROM INFORMATION_SCHEMA.STATISTICS
-- WHERE TABLE_SCHEMA = DATABASE()
--   AND LOWER(TABLE_NAME) = 'dondangkynhanhieu'
-- ORDER BY INDEX_NAME, SEQ_IN_INDEX;

SET @target_table := (
    SELECT TABLE_NAME
    FROM INFORMATION_SCHEMA.TABLES
    WHERE TABLE_SCHEMA = DATABASE()
      AND LOWER(TABLE_NAME) = 'dondangkynhanhieu'
    LIMIT 1
);

SET @idx_exists := (
    SELECT COUNT(*)
    FROM INFORMATION_SCHEMA.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = @target_table
      AND INDEX_NAME = 'idx_don_dk_vn_sodon_active'
);

SET @create_idx_sql := IF(
    @target_table IS NOT NULL AND @idx_exists = 0,
    CONCAT('CREATE INDEX `idx_don_dk_vn_sodon_active` ON `', @target_table, '` (`soDon`, `daXoa`, `donGoc`)'),
    'SELECT ''Index idx_don_dk_vn_sodon_active already exists'' AS info'
);

PREPARE stmt_add_idx_sodon FROM @create_idx_sql;
EXECUTE stmt_add_idx_sodon;
DEALLOCATE PREPARE stmt_add_idx_sodon;
