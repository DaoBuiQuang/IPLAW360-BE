-- Migration: Bổ sung các index idempotent tối ưu hiệu năng đối chiếu AutoFill IMP-04 (VietnamTrademarkNet)
-- Date: 2026-12-25
-- Lưu ý:
--   - gcn_nh đã có idx_gcn_vn_sodon_active (soDon, daXoa, bangGoc)
--   - AutoFillImportItem đã có idx_af_item_batch_status (idBatch, trangThaiDoiSoat)
--   - DonDangKyNhanHieu đã có idx_don_dk_vn_sodon_active (soDon, daXoa, donGoc)
--   - File này bổ sung 3 index còn thiếu theo kiểu idempotent (kiểm tra INFORMATION_SCHEMA.STATISTICS trước khi tạo).

-- 1. Index idx_gcn_nh_sobang trên gcn_nh (soBang, daXoa, bangGoc)
SET @tbl_gcn := (
    SELECT TABLE_NAME
    FROM INFORMATION_SCHEMA.TABLES
    WHERE TABLE_SCHEMA = DATABASE()
      AND LOWER(TABLE_NAME) = 'gcn_nh'
    LIMIT 1
);

SET @idx_gcn_sobang_exists := (
    SELECT COUNT(*)
    FROM INFORMATION_SCHEMA.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = @tbl_gcn
      AND INDEX_NAME = 'idx_gcn_nh_sobang'
);

SET @sql_gcn_sobang := IF(
    @tbl_gcn IS NOT NULL AND @idx_gcn_sobang_exists = 0,
    CONCAT('CREATE INDEX `idx_gcn_nh_sobang` ON `', @tbl_gcn, '` (`soBang`, `daXoa`, `bangGoc`)'),
    'SELECT ''Index idx_gcn_nh_sobang already exists'' AS info'
);

PREPARE stmt_gcn_sobang FROM @sql_gcn_sobang;
EXECUTE stmt_gcn_sobang;
DEALLOCATE PREPARE stmt_gcn_sobang;

-- 2. Index idx_autofill_item_batch_match trên AutoFillImportItem (idBatch, matchStatus, selectedForApply)
SET @tbl_af_item := (
    SELECT TABLE_NAME
    FROM INFORMATION_SCHEMA.TABLES
    WHERE TABLE_SCHEMA = DATABASE()
      AND LOWER(TABLE_NAME) = 'autofillimportitem'
    LIMIT 1
);

SET @idx_af_match_exists := (
    SELECT COUNT(*)
    FROM INFORMATION_SCHEMA.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = @tbl_af_item
      AND INDEX_NAME = 'idx_autofill_item_batch_match'
);

SET @sql_af_match := IF(
    @tbl_af_item IS NOT NULL AND @idx_af_match_exists = 0,
    CONCAT('CREATE INDEX `idx_autofill_item_batch_match` ON `', @tbl_af_item, '` (`idBatch`, `matchStatus`, `selectedForApply`)'),
    'SELECT ''Index idx_autofill_item_batch_match already exists'' AS info'
);

PREPARE stmt_af_match FROM @sql_af_match;
EXECUTE stmt_af_match;
DEALLOCATE PREPARE stmt_af_match;

-- 3. Index idx_khachhangcuoi_makh_daxoa trên KhachHangCuoi (maKhachHang, daXoa)
SET @tbl_kh := (
    SELECT TABLE_NAME
    FROM INFORMATION_SCHEMA.TABLES
    WHERE TABLE_SCHEMA = DATABASE()
      AND LOWER(TABLE_NAME) = 'khachhangcuoi'
    LIMIT 1
);

SET @idx_kh_makh_exists := (
    SELECT COUNT(*)
    FROM INFORMATION_SCHEMA.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = @tbl_kh
      AND INDEX_NAME = 'idx_khachhangcuoi_makh_daxoa'
);

SET @sql_kh_makh := IF(
    @tbl_kh IS NOT NULL AND @idx_kh_makh_exists = 0,
    CONCAT('CREATE INDEX `idx_khachhangcuoi_makh_daxoa` ON `', @tbl_kh, '` (`maKhachHang`, `daXoa`)'),
    'SELECT ''Index idx_khachhangcuoi_makh_daxoa already exists'' AS info'
);

PREPARE stmt_kh_makh FROM @sql_kh_makh;
EXECUTE stmt_kh_makh;
DEALLOCATE PREPARE stmt_kh_makh;

-- ============================================================================
-- ROLLBACK (Chạy thủ công khi cần hoàn tác)
-- DROP INDEX `idx_khachhangcuoi_makh_daxoa` ON `KhachHangCuoi`;
-- DROP INDEX `idx_autofill_item_batch_match` ON `AutoFillImportItem`;
-- DROP INDEX `idx_gcn_nh_sobang` ON `gcn_nh`;
-- ============================================================================
