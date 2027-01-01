-- Migration: Bổ sung cột targetEntityId/targetEntityCode và index tối ưu cho module Import Hệ thống (Đối tác / Khách hàng)
-- Date: 2026-12-30
-- Mục đích:
--   - Thêm cột targetEntityId và targetEntityCode (nullable) vào AutoFillImportItem để lưu ID/mã khớp của DoiTac/KhachHangCuoi.
--   - Thêm index idx_af_batch_type_status_created trên AutoFillImportBatch (loaiDoiTuong, trangThaiBatch, createdAt).
--   - Thêm index idx_af_item_batch_target_code trên AutoFillImportItem (idBatch, targetEntityCode).
--   - Thêm non-unique index idx_kh_maKhachHang_daXoa trên KhachHangCuoi (maKhachHang, daXoa) (không thêm UNIQUE do dữ liệu thực tế có mã trùng).
--   - Script idempotent: kiểm tra INFORMATION_SCHEMA trước khi tạo cột/index.

SET @tbl_af_batch := (
    SELECT TABLE_NAME
    FROM INFORMATION_SCHEMA.TABLES
    WHERE TABLE_SCHEMA = DATABASE()
      AND LOWER(TABLE_NAME) = 'autofillimportbatch'
    LIMIT 1
);

SET @tbl_af_item := (
    SELECT TABLE_NAME
    FROM INFORMATION_SCHEMA.TABLES
    WHERE TABLE_SCHEMA = DATABASE()
      AND LOWER(TABLE_NAME) = 'autofillimportitem'
    LIMIT 1
);

SET @tbl_kh := (
    SELECT TABLE_NAME
    FROM INFORMATION_SCHEMA.TABLES
    WHERE TABLE_SCHEMA = DATABASE()
      AND LOWER(TABLE_NAME) = 'khachhangcuoi'
    LIMIT 1
);

-- 1a. Thêm cột targetEntityId INT NULL vào AutoFillImportItem
SET @col_target_id_exists := (
    SELECT COUNT(*)
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = @tbl_af_item
      AND COLUMN_NAME = 'targetEntityId'
);

SET @sql_add_target_id := IF(
    @tbl_af_item IS NOT NULL AND @col_target_id_exists = 0,
    CONCAT('ALTER TABLE `', @tbl_af_item, '` ADD COLUMN `targetEntityId` INT NULL AFTER `idGCNMatched`'),
    'SELECT ''Column targetEntityId already exists'' AS info'
);

PREPARE stmt_add_target_id FROM @sql_add_target_id;
EXECUTE stmt_add_target_id;
DEALLOCATE PREPARE stmt_add_target_id;

-- 1b. Thêm cột targetEntityCode VARCHAR(100) NULL vào AutoFillImportItem
SET @col_target_code_exists := (
    SELECT COUNT(*)
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = @tbl_af_item
      AND COLUMN_NAME = 'targetEntityCode'
);

SET @sql_add_target_code := IF(
    @tbl_af_item IS NOT NULL AND @col_target_code_exists = 0,
    CONCAT('ALTER TABLE `', @tbl_af_item, '` ADD COLUMN `targetEntityCode` VARCHAR(100) NULL AFTER `targetEntityId`'),
    'SELECT ''Column targetEntityCode already exists'' AS info'
);

PREPARE stmt_add_target_code FROM @sql_add_target_code;
EXECUTE stmt_add_target_code;
DEALLOCATE PREPARE stmt_add_target_code;

-- 2. Thêm index idx_af_batch_type_status_created trên AutoFillImportBatch (loaiDoiTuong, trangThaiBatch, createdAt)
SET @idx_batch_type_exists := (
    SELECT COUNT(*)
    FROM INFORMATION_SCHEMA.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = @tbl_af_batch
      AND INDEX_NAME = 'idx_af_batch_type_status_created'
);

SET @sql_idx_batch_type := IF(
    @tbl_af_batch IS NOT NULL AND @idx_batch_type_exists = 0,
    CONCAT('CREATE INDEX `idx_af_batch_type_status_created` ON `', @tbl_af_batch, '` (`loaiDoiTuong`, `trangThaiBatch`, `createdAt`)'),
    'SELECT ''Index idx_af_batch_type_status_created already exists'' AS info'
);

PREPARE stmt_idx_batch_type FROM @sql_idx_batch_type;
EXECUTE stmt_idx_batch_type;
DEALLOCATE PREPARE stmt_idx_batch_type;

-- 3. Thêm index idx_af_item_batch_target_code trên AutoFillImportItem (idBatch, targetEntityCode)
SET @idx_item_target_exists := (
    SELECT COUNT(*)
    FROM INFORMATION_SCHEMA.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = @tbl_af_item
      AND INDEX_NAME = 'idx_af_item_batch_target_code'
);

SET @sql_idx_item_target := IF(
    @tbl_af_item IS NOT NULL AND @idx_item_target_exists = 0,
    CONCAT('CREATE INDEX `idx_af_item_batch_target_code` ON `', @tbl_af_item, '` (`idBatch`, `targetEntityCode`)'),
    'SELECT ''Index idx_af_item_batch_target_code already exists'' AS info'
);

PREPARE stmt_idx_item_target FROM @sql_idx_item_target;
EXECUTE stmt_idx_item_target;
DEALLOCATE PREPARE stmt_idx_item_target;

-- 4. Thêm non-unique index idx_kh_maKhachHang_daXoa trên KhachHangCuoi (maKhachHang, daXoa)
SET @idx_kh_code_exists := (
    SELECT COUNT(*)
    FROM INFORMATION_SCHEMA.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = @tbl_kh
      AND INDEX_NAME = 'idx_kh_maKhachHang_daXoa'
);

SET @sql_idx_kh_code := IF(
    @tbl_kh IS NOT NULL AND @idx_kh_code_exists = 0,
    CONCAT('CREATE INDEX `idx_kh_maKhachHang_daXoa` ON `', @tbl_kh, '` (`maKhachHang`, `daXoa`)'),
    'SELECT ''Index idx_kh_maKhachHang_daXoa already exists'' AS info'
);

PREPARE stmt_idx_kh_code FROM @sql_idx_kh_code;
EXECUTE stmt_idx_kh_code;
DEALLOCATE PREPARE stmt_idx_kh_code;

-- ============================================================================
-- ROLLBACK (Chạy thủ công khi cần hoàn tác)
-- DROP INDEX `idx_kh_maKhachHang_daXoa` ON `KhachHangCuoi`;
-- DROP INDEX `idx_af_item_batch_target_code` ON `AutoFillImportItem`;
-- DROP INDEX `idx_af_batch_type_status_created` ON `AutoFillImportBatch`;
-- ALTER TABLE `AutoFillImportItem` DROP COLUMN `targetEntityCode`;
-- ALTER TABLE `AutoFillImportItem` DROP COLUMN `targetEntityId`;
-- ============================================================================
