-- =============================================================================
-- Migration: Hệ thống duyệt yêu cầu Thực tập sinh (trainee_approval_requests),
--            cho phép maNhanHieu NULL cho Đơn chuyển đại diện cho IPAC (VN & KH),
--            và bổ sung cờ Kịch bản A / B cho Đơn SD & Đơn CQSH (VN & KH)
-- Date     : 2026-11-27
-- DB       : MySQL 8.x / MariaDB 10.x
-- Chạy qua : npm run migrate
-- Lưu ý    : Mỗi ADD COLUMN tách riêng 1 câu ALTER TABLE để idempotent tối đa.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Tạo bảng trainee_approval_requests
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `trainee_approval_requests` (
    `id` INT AUTO_INCREMENT PRIMARY KEY,
    `maNhanSu` VARCHAR(255) NOT NULL,
    `actionType` ENUM('DELETE', 'EXPORT') NOT NULL,
    `moduleName` VARCHAR(100) NOT NULL,
    `targetId` VARCHAR(255) NULL,
    `targetLabel` VARCHAR(500) NOT NULL,
    `requestPayload` JSON NULL,
    `reason` TEXT NOT NULL,
    `status` ENUM('PENDING', 'APPROVED', 'REJECTED', 'EXECUTED', 'EXPIRED') NOT NULL DEFAULT 'PENDING',
    `reviewedBy` VARCHAR(255) NULL,
    `reviewedAt` DATETIME NULL,
    `reviewNote` TEXT NULL,
    `expiresAt` DATETIME NULL,
    `executedAt` DATETIME NULL,
    `createdAt` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updatedAt` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT `fk_tar_requester` FOREIGN KEY (`maNhanSu`) REFERENCES `NhanSu` (`maNhanSu`) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT `fk_tar_reviewer` FOREIGN KEY (`reviewedBy`) REFERENCES `NhanSu` (`maNhanSu`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4;

CREATE INDEX `idx_tar_status_createdAt` ON `trainee_approval_requests` (`status`, `createdAt`);
CREATE INDEX `idx_tar_manhansu_status` ON `trainee_approval_requests` (`maNhanSu`, `status`);

-- -----------------------------------------------------------------------------
-- 2. Cho phép maNhanHieu NULL trên DonDangKyNhanHieu & DonDangKyNhanHieu_KH
--    (phục vụ Đơn chuyển đại diện cho IPAC chỉ bắt buộc Số đơn)
-- -----------------------------------------------------------------------------
ALTER TABLE `DonDangKyNhanHieu`
    MODIFY COLUMN `maNhanHieu` INT NULL;

ALTER TABLE `DonDangKyNhanHieu_KH`
    MODIFY COLUMN `maNhanHieu` INT NULL;

-- -----------------------------------------------------------------------------
-- 3. Thêm 2 cờ Kịch bản A (khongTheoDuoiDonGoc) & Kịch bản B (khongCoDonGocIPAC)
--    cho 4 bảng Đơn sửa đổi & Đơn chuyển quyền sở hữu (VN & KH)
-- -----------------------------------------------------------------------------
ALTER TABLE `DonSuaDoi_NH_VN`
    ADD COLUMN `khongTheoDuoiDonGoc` TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'Kịch bản A: Đơn gốc ngừng theo đuổi / không theo đuổi';
ALTER TABLE `DonSuaDoi_NH_VN`
    ADD COLUMN `khongCoDonGocIPAC` TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'Kịch bản B: Không có đơn đăng ký gốc do IPAC quản lý';

ALTER TABLE `DonSuaDoi_NH_KH`
    ADD COLUMN `khongTheoDuoiDonGoc` TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'Kịch bản A: Đơn gốc ngừng theo đuổi / không theo đuổi';
ALTER TABLE `DonSuaDoi_NH_KH`
    ADD COLUMN `khongCoDonGocIPAC` TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'Kịch bản B: Không có đơn đăng ký gốc do IPAC quản lý';

ALTER TABLE `DonCQSH_VN`
    ADD COLUMN `khongTheoDuoiDonGoc` TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'Kịch bản A: Đơn gốc ngừng theo đuổi / không theo đuổi';
ALTER TABLE `DonCQSH_VN`
    ADD COLUMN `khongCoDonGocIPAC` TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'Kịch bản B: Không có đơn đăng ký gốc do IPAC quản lý';

ALTER TABLE `DonCQSH_KH`
    ADD COLUMN `khongTheoDuoiDonGoc` TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'Kịch bản A: Đơn gốc ngừng theo đuổi / không theo đuổi';
ALTER TABLE `DonCQSH_KH`
    ADD COLUMN `khongCoDonGocIPAC` TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'Kịch bản B: Không có đơn đăng ký gốc do IPAC quản lý';

-- =============================================================================
-- ROLLBACK (chạy thủ công theo thứ tự khi cần hoàn nguyên):
-- Lưu ý: Chỉ đổi lại maNhanHieu NOT NULL khi đã chắc chắn không còn bản ghi NULL.
-- =============================================================================
-- ALTER TABLE `DonCQSH_KH`
--     DROP COLUMN `khongCoDonGocIPAC`,
--     DROP COLUMN `khongTheoDuoiDonGoc`;
-- ALTER TABLE `DonCQSH_VN`
--     DROP COLUMN `khongCoDonGocIPAC`,
--     DROP COLUMN `khongTheoDuoiDonGoc`;
-- ALTER TABLE `DonSuaDoi_NH_KH`
--     DROP COLUMN `khongCoDonGocIPAC`,
--     DROP COLUMN `khongTheoDuoiDonGoc`;
-- ALTER TABLE `DonSuaDoi_NH_VN`
--     DROP COLUMN `khongCoDonGocIPAC`,
--     DROP COLUMN `khongTheoDuoiDonGoc`;
-- ALTER TABLE `DonDangKyNhanHieu_KH`
--     MODIFY COLUMN `maNhanHieu` INT NOT NULL;
-- ALTER TABLE `DonDangKyNhanHieu`
--     MODIFY COLUMN `maNhanHieu` INT NOT NULL;
-- DROP INDEX `idx_tar_manhansu_status` ON `trainee_approval_requests`;
-- DROP INDEX `idx_tar_status_createdAt` ON `trainee_approval_requests`;
-- DROP TABLE IF EXISTS `trainee_approval_requests`;
