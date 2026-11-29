-- =============================================================================
-- Migration: Bổ sung Số quyết định (soQuyetDinh) & Ngày quyết định (ngayQuyetDinh)
--            cho Đơn Sửa đổi & Đơn Chuyển quyền sở hữu (VN & KH),
--            và cờ laDonChiDinhNghiepVu cho Đơn đăng ký nhãn hiệu (VN & KH)
-- Date     : 2026-11-27
-- DB       : MySQL 8.x / MariaDB 10.x
-- Chạy qua : npm run migrate
-- Lưu ý    : Mỗi ADD COLUMN tách riêng 1 câu ALTER TABLE để idempotent tối đa.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Thêm cờ laDonChiDinhNghiepVu trên DonDangKyNhanHieu & DonDangKyNhanHieu_KH
-- -----------------------------------------------------------------------------
ALTER TABLE `DonDangKyNhanHieu`
    ADD COLUMN `laDonChiDinhNghiepVu` TINYINT(1) NOT NULL DEFAULT 0 COMMENT '1: Đơn được chỉ định nghiệp vụ cho IPAC (không theo đuổi)';

ALTER TABLE `DonDangKyNhanHieu_KH`
    ADD COLUMN `laDonChiDinhNghiepVu` TINYINT(1) NOT NULL DEFAULT 0 COMMENT '1: Đơn được chỉ định nghiệp vụ cho IPAC (không theo đuổi)';

-- -----------------------------------------------------------------------------
-- 2. Thêm soQuyetDinh & ngayQuyetDinh cho 4 bảng Đơn SD & Đơn CQSH (VN & KH)
-- -----------------------------------------------------------------------------
ALTER TABLE `DonSuaDoi_NH_VN`
    ADD COLUMN `soQuyetDinh` VARCHAR(100) NULL COMMENT 'Số quyết định chấp thuận hoặc quyết định từ chối của Cục SHTT';
ALTER TABLE `DonSuaDoi_NH_VN`
    ADD COLUMN `ngayQuyetDinh` DATE NULL COMMENT 'Ngày quyết định chấp thuận hoặc quyết định từ chối của Cục SHTT';

ALTER TABLE `DonSuaDoi_NH_KH`
    ADD COLUMN `soQuyetDinh` VARCHAR(100) NULL COMMENT 'Số quyết định chấp thuận hoặc quyết định từ chối của Cục SHTT';
ALTER TABLE `DonSuaDoi_NH_KH`
    ADD COLUMN `ngayQuyetDinh` DATE NULL COMMENT 'Ngày quyết định chấp thuận hoặc quyết định từ chối của Cục SHTT';

ALTER TABLE `DonCQSH_VN`
    ADD COLUMN `soQuyetDinh` VARCHAR(100) NULL COMMENT 'Số quyết định chấp thuận hoặc quyết định từ chối của Cục SHTT';
ALTER TABLE `DonCQSH_VN`
    ADD COLUMN `ngayQuyetDinh` DATE NULL COMMENT 'Ngày quyết định chấp thuận hoặc quyết định từ chối của Cục SHTT';

ALTER TABLE `DonCQSH_KH`
    ADD COLUMN `soQuyetDinh` VARCHAR(100) NULL COMMENT 'Số quyết định chấp thuận hoặc quyết định từ chối của Cục SHTT';
ALTER TABLE `DonCQSH_KH`
    ADD COLUMN `ngayQuyetDinh` DATE NULL COMMENT 'Ngày quyết định chấp thuận hoặc quyết định từ chối của Cục SHTT';

-- =============================================================================
-- ROLLBACK (chạy thủ công theo thứ tự khi cần hoàn nguyên):
-- =============================================================================
-- ALTER TABLE `DonCQSH_KH`
--     DROP COLUMN `ngayQuyetDinh`,
--     DROP COLUMN `soQuyetDinh`;
-- ALTER TABLE `DonCQSH_VN`
--     DROP COLUMN `ngayQuyetDinh`,
--     DROP COLUMN `soQuyetDinh`;
-- ALTER TABLE `DonSuaDoi_NH_KH`
--     DROP COLUMN `ngayQuyetDinh`,
--     DROP COLUMN `soQuyetDinh`;
-- ALTER TABLE `DonSuaDoi_NH_VN`
--     DROP COLUMN `ngayQuyetDinh`,
--     DROP COLUMN `soQuyetDinh`;
-- ALTER TABLE `DonDangKyNhanHieu_KH`
--     DROP COLUMN `laDonChiDinhNghiepVu`;
-- ALTER TABLE `DonDangKyNhanHieu`
--     DROP COLUMN `laDonChiDinhNghiepVu`;
