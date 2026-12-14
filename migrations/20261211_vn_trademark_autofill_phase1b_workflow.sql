-- =============================================================================
-- Migration: Phase 1B - Data Import V1.0 Workflow, Maker-Checker & Optimistic Locking
-- Date     : 2026-12-11
-- DB       : MySQL 8.x
-- Chạy qua : npm run migrate (scripts/migrate.js)
-- Lưu ý    :
--   - Mỗi ALTER TABLE / CREATE INDEX tách thành 1 câu lệnh độc lập kết thúc ';'
--   - Mọi tên bảng sau TABLE/FROM/JOIN/UPDATE/ON/INTO/REFERENCES bọc trong ``
--   - Khối -- ROLLBACK ở cuối file được comment hoàn toàn bằng '-- '
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1.1. Bổ sung cột workflow & snapshot locking vào AutoFillImportBatch
-- -----------------------------------------------------------------------------
ALTER TABLE `AutoFillImportBatch`
    ADD COLUMN `loaiImportCode` VARCHAR(20) NULL COMMENT 'Mã quy trình UI: IMP-01 | IMP-02 | IMP-03 | IMP-04';
ALTER TABLE `AutoFillImportBatch`
    ADD COLUMN `revision` INT NOT NULL DEFAULT 1 COMMENT 'Số lần hiệu chỉnh / tái trình duyệt';
ALTER TABLE `AutoFillImportBatch`
    ADD COLUMN `maNhanSuTrinh` VARCHAR(50) NULL COMMENT 'Maker trình duyệt';
ALTER TABLE `AutoFillImportBatch`
    ADD COLUMN `submittedAt` DATETIME NULL COMMENT 'Thời điểm trình duyệt';
ALTER TABLE `AutoFillImportBatch`
    ADD COLUMN `snapshotLockedAt` DATETIME NULL COMMENT 'Thời điểm khóa snapshot (chặn sửa item)';
ALTER TABLE `AutoFillImportBatch`
    ADD COLUMN `lyDoTuChoi` TEXT NULL COMMENT 'Lý do từ chối từ Checker/Admin';
ALTER TABLE `AutoFillImportBatch`
    ADD COLUMN `commitCode` VARCHAR(60) NULL COMMENT 'Mã giao dịch hoàn tất khi Apply thành công';
ALTER TABLE `AutoFillImportBatch`
    ADD COLUMN `headerValidationJson` JSON NULL COMMENT 'Kết quả kiểm tra cấu trúc cột file nguồn';

CREATE UNIQUE INDEX `uq_autofill_batch_commit_code` ON `AutoFillImportBatch` (`commitCode`);
CREATE INDEX `idx_autofill_batch_status_source` ON `AutoFillImportBatch` (`trangThaiBatch`, `nguonDuLieu`, `loaiImportCode`);

-- -----------------------------------------------------------------------------
-- 1.2. Bổ sung cột đối chiếu & Optimistic Locking vào AutoFillImportItem
-- -----------------------------------------------------------------------------
ALTER TABLE `AutoFillImportItem`
    ADD COLUMN `matchStatus` VARCHAR(30) NULL DEFAULT 'CHUA_DOI_CHIEU' COMMENT 'MATCH_EXACT | MATCH_NEW | MATCH_CONFLICT | ROW_ERROR | CHUA_DOI_CHIEU';
ALTER TABLE `AutoFillImportItem`
    ADD COLUMN `selectedForApply` TINYINT(1) NOT NULL DEFAULT 1 COMMENT '1 = chọn áp dụng dòng này, 0 = bỏ qua';
ALTER TABLE `AutoFillImportItem`
    ADD COLUMN `lyDoHieuChinh` TEXT NULL COMMENT 'Ghi chú lý do khi Staff chỉnh sửa tay dữ liệu trích xuất';
ALTER TABLE `AutoFillImportItem`
    ADD COLUMN `expectedUpdatedAt` DATETIME NULL COMMENT 'updatedAt của DonDangKy / GCN_NH tại thời điểm đối chiếu gần nhất';
ALTER TABLE `AutoFillImportItem`
    ADD COLUMN `currentDbSnapshotJson` JSON NULL COMMENT 'Snapshot giá trị DB hiện tại lúc đối chiếu';

-- -----------------------------------------------------------------------------
-- 1.3. Tạo bảng AutoFillAuditLog (append-only)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `AutoFillAuditLog` (
    `id` INT NOT NULL AUTO_INCREMENT,
    `batchId` INT NOT NULL,
    `revision` INT NOT NULL DEFAULT 1,
    `action` VARCHAR(50) NOT NULL COMMENT 'UPLOAD_PARSED | ITEM_REVIEWED | SUBMITTED | REJECTED | REVISED | APPROVED_AND_APPLIED | APPLY_CONFLICT | APPLY_FAILED',
    `actorMaNhanSu` VARCHAR(50) NULL,
    `actorRole` VARCHAR(30) NULL,
    `detailJson` JSON NULL,
    `createdAt` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    KEY `idx_autofill_audit_batch` (`batchId`, `createdAt`),
    CONSTRAINT `fk_af_audit_batch` FOREIGN KEY (`batchId`) REFERENCES `AutoFillImportBatch` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- =============================================================================
-- ROLLBACK (Chạy thủ công theo thứ tự ngược lại khi cần hoàn tác)
-- =============================================================================
-- DROP TABLE IF EXISTS `AutoFillAuditLog`;
-- ALTER TABLE `AutoFillImportItem` DROP COLUMN `currentDbSnapshotJson`;
-- ALTER TABLE `AutoFillImportItem` DROP COLUMN `expectedUpdatedAt`;
-- ALTER TABLE `AutoFillImportItem` DROP COLUMN `lyDoHieuChinh`;
-- ALTER TABLE `AutoFillImportItem` DROP COLUMN `selectedForApply`;
-- ALTER TABLE `AutoFillImportItem` DROP COLUMN `matchStatus`;
-- DROP INDEX `idx_autofill_batch_status_source` ON `AutoFillImportBatch`;
-- DROP INDEX `uq_autofill_batch_commit_code` ON `AutoFillImportBatch`;
-- ALTER TABLE `AutoFillImportBatch` DROP COLUMN `headerValidationJson`;
-- ALTER TABLE `AutoFillImportBatch` DROP COLUMN `commitCode`;
-- ALTER TABLE `AutoFillImportBatch` DROP COLUMN `lyDoTuChoi`;
-- ALTER TABLE `AutoFillImportBatch` DROP COLUMN `snapshotLockedAt`;
-- ALTER TABLE `AutoFillImportBatch` DROP COLUMN `submittedAt`;
-- ALTER TABLE `AutoFillImportBatch` DROP COLUMN `maNhanSuTrinh`;
-- ALTER TABLE `AutoFillImportBatch` DROP COLUMN `revision`;
-- ALTER TABLE `AutoFillImportBatch` DROP COLUMN `loaiImportCode`;
