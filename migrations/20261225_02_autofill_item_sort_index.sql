-- Migration: Bổ sung composite index tối ưu sắp xếp AutoFillImportItem theo (idBatch, dongSo, id)
-- Date: 2026-12-25
-- Mục đích:
--   - Loại bỏ Using filesort gây ER_OUT_OF_SORTMEMORY (errno 1038) khi truy vấn lô nhiều dòng kèm cột JSON lớn.
--   - Script idempotent: kiểm tra INFORMATION_SCHEMA.STATISTICS trước khi tạo index.

SET @tbl_af_item := (
    SELECT TABLE_NAME
    FROM INFORMATION_SCHEMA.TABLES
    WHERE TABLE_SCHEMA = DATABASE()
      AND LOWER(TABLE_NAME) = 'autofillimportitem'
    LIMIT 1
);

SET @idx_af_sort_exists := (
    SELECT COUNT(*)
    FROM INFORMATION_SCHEMA.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = @tbl_af_item
      AND INDEX_NAME = 'idx_af_item_batch_dongso_id'
);

SET @sql_af_sort := IF(
    @tbl_af_item IS NOT NULL AND @idx_af_sort_exists = 0,
    CONCAT('CREATE INDEX `idx_af_item_batch_dongso_id` ON `', @tbl_af_item, '` (`idBatch`, `dongSo`, `id`)'),
    'SELECT ''Index idx_af_item_batch_dongso_id already exists'' AS info'
);

PREPARE stmt_af_sort FROM @sql_af_sort;
EXECUTE stmt_af_sort;
DEALLOCATE PREPARE stmt_af_sort;

-- ============================================================================
-- ROLLBACK (Chạy thủ công khi cần hoàn tác)
-- DROP INDEX `idx_af_item_batch_dongso_id` ON `AutoFillImportItem`;
-- ============================================================================
