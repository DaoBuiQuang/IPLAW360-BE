-- Migration: Triển khai Đơn cấp lại Giấy chứng nhận (Văn bằng) VN & dọn các cột thừa trên nhóm GCN
-- Date: 2026-11-28
-- Runner: scripts/migrate.js (idempotent; mỗi DDL là 1 câu lệnh độc lập)

-- =============================================================================
-- 1. Tạo bảng DonCapLaiGCN_NH_VN
-- =============================================================================
CREATE TABLE IF NOT EXISTS `DonCapLaiGCN_NH_VN` (
    `id` INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    `idGCN_NH` INT NOT NULL,
    `soDon` VARCHAR(100) NULL COMMENT 'Số đơn/tờ khai cấp lại (tự xóa về NULL khi trangThaiDuyet = 2)',
    `maHoSoTTHC` VARCHAR(100) NULL,
    `lanCapLai` INT NOT NULL DEFAULT 1,
    `loaiCapLai` VARCHAR(30) NOT NULL DEFAULT 'CAP_LAI' COMMENT 'CAP_LAI | CAP_PHO_BAN',
    `lyDoCapLai` VARCHAR(50) NULL COMMENT 'MAT | HONG | THAO_ROI | PHO_BAN | KHAC',
    `chiTietLyDo` TEXT NULL,
    `ngayNopYeuCau` DATE NULL,
    `trangThaiDuyet` TINYINT NOT NULL DEFAULT 0 COMMENT '0: Chưa chấp thuận, 1: Được chấp thuận, 2: Từ chối cuối cùng',
    `ngayChapThuan` DATE NULL,
    `ngayCapLai` DATE NULL COMMENT 'Ngày cấp lại / nhận bản văn bằng cấp lại',
    `soQuyetDinh` VARCHAR(100) NULL,
    `ngayQuyetDinh` DATE NULL,
    `ngayTuChoi` DATE NULL,
    `lyDoTuChoi` TEXT NULL,
    `hanTraLoi` DATE NULL COMMENT 'Đồng bộ tự động từ vòng phản hồi mới nhất chưa trả lời',
    `tuDongTuChoi` TINYINT(1) NOT NULL DEFAULT 0,
    `giayUyQuyenGoc` TINYINT(1) NULL DEFAULT 0,
    `maUyQuyen` VARCHAR(255) NULL,
    `idGUQ` INT NULL,
    `anhBangCapLai` TEXT NULL COMMENT 'Ảnh scan bản văn bằng cấp lại (FE nén < 61KB)',
    `duLieuToKhai` JSON NULL COMMENT 'Lưu danh sách tài liệu đính kèm (taiLieus) và metadata mở rộng',
    `ghiChu` TEXT NULL,
    `maNhanSuCapNhap` VARCHAR(100) NULL,
    `createdAt` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updatedAt` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT `fk_cl_gcn_vn_gcn` FOREIGN KEY (`idGCN_NH`) REFERENCES `gcn_nh` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT `fk_cl_gcn_vn_guq` FOREIGN KEY (`idGUQ`) REFERENCES `GiayUyQuyen` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4;

CREATE INDEX `idx_cl_gcn_id` ON `DonCapLaiGCN_NH_VN` (`idGCN_NH`, `lanCapLai`);
CREATE INDEX `idx_cl_gcn_filter` ON `DonCapLaiGCN_NH_VN` (`trangThaiDuyet`, `loaiCapLai`, `hanTraLoi`, `ngayNopYeuCau`);
CREATE INDEX `idx_cl_gcn_sodon` ON `DonCapLaiGCN_NH_VN` (`soDon`);

-- =============================================================================
-- 2. Tạo bảng LichSuPhanHoiCapLaiGCN_NH_VN
-- =============================================================================
CREATE TABLE IF NOT EXISTS `LichSuPhanHoiCapLaiGCN_NH_VN` (
    `id` INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    `idDonCapLaiGCN` INT NOT NULL,
    `lanThongBao` INT NOT NULL DEFAULT 1,
    `soThongBao` VARCHAR(100) NULL,
    `ngayThongBao` DATE NULL,
    `soThangGiaHan` INT NOT NULL DEFAULT 2,
    `hanTraLoi` DATE NULL,
    `ngayTraLoi` DATE NULL,
    `noiDungThongBao` TEXT NULL,
    `noiDungTraLoi` TEXT NULL,
    `ketQua` VARCHAR(100) NULL,
    `ghiChu` TEXT NULL,
    `tenFileThongBao` VARCHAR(255) NULL,
    `linkFileThongBao` LONGTEXT NULL,
    `tenFileTraLoi` VARCHAR(255) NULL,
    `linkFileTraLoi` LONGTEXT NULL,
    `maNhanSuCapNhap` VARCHAR(100) NULL,
    `createdAt` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updatedAt` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT `fk_lsph_cl_gcn_vn_don` FOREIGN KEY (`idDonCapLaiGCN`) REFERENCES `DonCapLaiGCN_NH_VN` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4;

CREATE INDEX `idx_lsph_cl_gcn_don_lan` ON `LichSuPhanHoiCapLaiGCN_NH_VN` (`idDonCapLaiGCN`, `lanThongBao`);
CREATE INDEX `idx_lsph_cl_gcn_unanswered` ON `LichSuPhanHoiCapLaiGCN_NH_VN` (`idDonCapLaiGCN`, `ngayTraLoi`, `hanTraLoi`);

-- =============================================================================
-- 3. Dọn cột thừa trên nhóm GCN (KHÔNG đụng tới khongTheoDuoiDonGoc/khongCoDonGocIPAC của Đơn đăng ký)
-- =============================================================================
ALTER TABLE `DonGiaHan_NH_VN` DROP COLUMN `khongTheoDuoiBangGoc`;
ALTER TABLE `DonGiaHan_NH_VN` DROP COLUMN `khongCoBangGocIPAC`;

ALTER TABLE `DonSuaDoiGCN_NH_VN` DROP COLUMN `khongTheoDuoiBangGoc`;
ALTER TABLE `DonSuaDoiGCN_NH_VN` DROP COLUMN `khongCoBangGocIPAC`;

ALTER TABLE `DonCQSH_GCN_VN` DROP COLUMN `khongTheoDuoiBangGoc`;
ALTER TABLE `DonCQSH_GCN_VN` DROP COLUMN `khongCoBangGocIPAC`;

ALTER TABLE `gcn_nh` DROP COLUMN `nguoiYeuCauDichVu`;
ALTER TABLE `GCN_NH_KH` DROP COLUMN `nguoiYeuCauDichVu`;

-- =============================================================================
-- ROLLBACK (Chạy thủ công khi cần khôi phục trạng thái trước migration này)
-- =============================================================================
-- DROP TABLE IF EXISTS `LichSuPhanHoiCapLaiGCN_NH_VN`;
-- DROP TABLE IF EXISTS `DonCapLaiGCN_NH_VN`;
-- ALTER TABLE `DonGiaHan_NH_VN` ADD COLUMN `khongTheoDuoiBangGoc` TINYINT(1) NOT NULL DEFAULT 0;
-- ALTER TABLE `DonGiaHan_NH_VN` ADD COLUMN `khongCoBangGocIPAC` TINYINT(1) NOT NULL DEFAULT 0;
-- ALTER TABLE `DonSuaDoiGCN_NH_VN` ADD COLUMN `khongTheoDuoiBangGoc` TINYINT(1) NOT NULL DEFAULT 0;
-- ALTER TABLE `DonSuaDoiGCN_NH_VN` ADD COLUMN `khongCoBangGocIPAC` TINYINT(1) NOT NULL DEFAULT 0;
-- ALTER TABLE `DonCQSH_GCN_VN` ADD COLUMN `khongTheoDuoiBangGoc` TINYINT(1) NOT NULL DEFAULT 0;
-- ALTER TABLE `DonCQSH_GCN_VN` ADD COLUMN `khongCoBangGocIPAC` TINYINT(1) NOT NULL DEFAULT 0;
-- ALTER TABLE `gcn_nh` ADD COLUMN `nguoiYeuCauDichVu` VARCHAR(255) NULL;
-- ALTER TABLE `GCN_NH_KH` ADD COLUMN `nguoiYeuCauDichVu` VARCHAR(255) NULL;
