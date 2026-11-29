-- =============================================================================
-- Migration: Chuẩn hóa module Giấy chứng nhận (BA-TM-CERT-001) &
--            Đồng bộ 3 tờ khai văn bằng VN (Gia hạn Mẫu 01, Sửa đổi Mẫu 02,
--            Chuyển nhượng Mẫu 02) + Bảng lịch sử phản hồi Cục SHTT
-- Date     : 2026-11-28
-- DB       : MySQL 8.x / MariaDB 10.x
-- Chạy qua : npm run migrate
-- Lưu ý    : Mỗi ADD COLUMN tách riêng 1 câu ALTER TABLE để idempotent tối đa.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1.1. Bổ sung cột & index cho bảng gcn_nh và GCN_NH_KH
-- -----------------------------------------------------------------------------
ALTER TABLE `gcn_nh`
    ADD COLUMN `nguoiYeuCauDichVu` VARCHAR(255) NULL COMMENT 'Người/tổ chức yêu cầu dịch vụ';
ALTER TABLE `gcn_nh`
    ADD COLUMN `maNguoiTiepNhan` VARCHAR(100) NULL COMMENT 'Mã nhân sự IPAC tiếp nhận yêu cầu';
ALTER TABLE `gcn_nh`
    ADD COLUMN `tinhTrangPhapLy` VARCHAR(50) NULL DEFAULT 'CON_HIEU_LUC' COMMENT 'Tình trạng pháp lý độc lập của văn bằng';
ALTER TABLE `gcn_nh`
    ADD COLUMN `laBangChiDinhNghiepVu` TINYINT(1) NOT NULL DEFAULT 0 COMMENT '1: Văn bằng được chỉ định nghiệp vụ cho IPAC (không theo đuổi)';

ALTER TABLE `gcn_nh`
    ADD CONSTRAINT `fk_gcn_vn_nguoi_tiep_nhan` FOREIGN KEY (`maNguoiTiepNhan`) REFERENCES `NhanSu` (`maNhanSu`) ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX `idx_gcn_vn_filter` ON `gcn_nh` (`daXoa`, `tinhTrangPhapLy`, `maNguoiTiepNhan`, `ngayHetHanBang`, `hanGiaHan`);

ALTER TABLE `GCN_NH_KH`
    ADD COLUMN `nguoiYeuCauDichVu` VARCHAR(255) NULL COMMENT 'Người/tổ chức yêu cầu dịch vụ';
ALTER TABLE `GCN_NH_KH`
    ADD COLUMN `maNguoiTiepNhan` VARCHAR(100) NULL COMMENT 'Mã nhân sự IPAC tiếp nhận yêu cầu';
ALTER TABLE `GCN_NH_KH`
    ADD COLUMN `tinhTrangPhapLy` VARCHAR(50) NULL DEFAULT 'CON_HIEU_LUC' COMMENT 'Tình trạng pháp lý độc lập của văn bằng';
ALTER TABLE `GCN_NH_KH`
    ADD COLUMN `laBangChiDinhNghiepVu` TINYINT(1) NOT NULL DEFAULT 0 COMMENT '1: Văn bằng được chỉ định nghiệp vụ cho IPAC (không theo đuổi)';
ALTER TABLE `GCN_NH_KH`
    ADD COLUMN `tinhTrangAffidavit` VARCHAR(50) NULL COMMENT 'Trạng thái Affidavit độc lập';

ALTER TABLE `GCN_NH_KH`
    ADD CONSTRAINT `fk_gcn_kh_nguoi_tiep_nhan` FOREIGN KEY (`maNguoiTiepNhan`) REFERENCES `NhanSu` (`maNhanSu`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `GCN_NH_KH`
    DROP INDEX `soBang`;

CREATE INDEX `idx_gcn_kh_sobang_daxoa` ON `GCN_NH_KH` (`soBang`, `daXoa`);
CREATE INDEX `idx_gcn_kh_filter` ON `GCN_NH_KH` (`daXoa`, `tinhTrangPhapLy`, `tinhTrangAffidavit`, `maNguoiTiepNhan`, `hanNopTuyenThe`, `hanGiaHan`);

-- -----------------------------------------------------------------------------
-- 1.2. Nâng cấp bảng DonGiaHan_NH_VN (Mẫu số 01) & tạo LichSuPhanHoiGiaHan_NH_VN
-- -----------------------------------------------------------------------------
ALTER TABLE `DonGiaHan_NH_VN`
    MODIFY COLUMN `soDon` VARCHAR(255) NULL;

ALTER TABLE `DonGiaHan_NH_VN`
    ADD COLUMN `maHoSoTTHC` VARCHAR(100) NULL COMMENT 'Mã hồ sơ thủ tục hành chính (Mẫu 01)';
ALTER TABLE `DonGiaHan_NH_VN`
    ADD COLUMN `lanGiaHan` INT NOT NULL DEFAULT 1 COMMENT 'Số lần gia hạn trên văn bằng';
ALTER TABLE `DonGiaHan_NH_VN`
    ADD COLUMN `phamViGiaHan` VARCHAR(30) NOT NULL DEFAULT 'TOAN_BO' COMMENT 'TOAN_BO | MOT_PHAN';
ALTER TABLE `DonGiaHan_NH_VN`
    ADD COLUMN `noiDungGiaHanMotPhan` TEXT NULL COMMENT 'Danh mục nhóm/HHDV gia hạn một phần';
ALTER TABLE `DonGiaHan_NH_VN`
    ADD COLUMN `trangThaiDuyet` TINYINT NOT NULL DEFAULT 0 COMMENT '0: Chưa chấp thuận, 1: Được chấp thuận, 2: Từ chối cuối cùng';
ALTER TABLE `DonGiaHan_NH_VN`
    ADD COLUMN `ngayChapThuan` DATE NULL;
ALTER TABLE `DonGiaHan_NH_VN`
    ADD COLUMN `ngayTuChoi` DATE NULL;
ALTER TABLE `DonGiaHan_NH_VN`
    ADD COLUMN `lyDoTuChoi` TEXT NULL;
ALTER TABLE `DonGiaHan_NH_VN`
    ADD COLUMN `soQuyetDinh` VARCHAR(100) NULL;
ALTER TABLE `DonGiaHan_NH_VN`
    ADD COLUMN `ngayQuyetDinh` DATE NULL;
ALTER TABLE `DonGiaHan_NH_VN`
    ADD COLUMN `ngayHetHanCu` DATE NULL COMMENT 'Snapshot ngày hết hạn của GCN trước khi gia hạn';
ALTER TABLE `DonGiaHan_NH_VN`
    ADD COLUMN `ngayHetHanMoi` DATE NULL COMMENT 'Ngày hết hạn mới sau khi chấp thuận gia hạn';
ALTER TABLE `DonGiaHan_NH_VN`
    ADD COLUMN `hanGiaHanCu` DATE NULL;
ALTER TABLE `DonGiaHan_NH_VN`
    ADD COLUMN `hanGiaHanMoi` DATE NULL;
ALTER TABLE `DonGiaHan_NH_VN`
    ADD COLUMN `giayUyQuyenGoc` TINYINT(1) NULL;
ALTER TABLE `DonGiaHan_NH_VN`
    ADD COLUMN `maUyQuyen` VARCHAR(255) NULL;
ALTER TABLE `DonGiaHan_NH_VN`
    ADD COLUMN `idGUQ` INT NULL;
ALTER TABLE `DonGiaHan_NH_VN`
    ADD COLUMN `tuDongTuChoi` TINYINT(1) NOT NULL DEFAULT 0;
ALTER TABLE `DonGiaHan_NH_VN`
    ADD COLUMN `khongTheoDuoiBangGoc` TINYINT(1) NOT NULL DEFAULT 0;
ALTER TABLE `DonGiaHan_NH_VN`
    ADD COLUMN `khongCoBangGocIPAC` TINYINT(1) NOT NULL DEFAULT 0;
ALTER TABLE `DonGiaHan_NH_VN`
    ADD COLUMN `ghiChu` TEXT NULL;
ALTER TABLE `DonGiaHan_NH_VN`
    ADD COLUMN `maNhanSuCapNhap` VARCHAR(100) NULL;
ALTER TABLE `DonGiaHan_NH_VN`
    ADD COLUMN `duLieuToKhai` JSON NULL COMMENT 'Dữ liệu tờ khai Mẫu số 01';

ALTER TABLE `DonGiaHan_NH_VN`
    ADD CONSTRAINT `fk_gh_vn_guq` FOREIGN KEY (`idGUQ`) REFERENCES `GiayUyQuyen` (`id`) ON DELETE SET NULL;

UPDATE `DonGiaHan_NH_VN`
SET `trangThaiDuyet` = 1,
    `ngayChapThuan` = COALESCE(`ngayQuyetDinhGiaHan`, `ngayDangBa`),
    `ngayQuyetDinh` = COALESCE(`ngayQuyetDinh`, `ngayQuyetDinhGiaHan`)
WHERE `trangThaiDuyet` = 0
  AND (`ngayQuyetDinhGiaHan` IS NOT NULL OR `ngayDangBa` IS NOT NULL);

UPDATE `DonGiaHan_NH_VN`
SET `trangThaiDuyet` = 2,
    `ngayTuChoi` = `ngayQuyetDinhTuChoiGiaHan`,
    `ngayQuyetDinh` = COALESCE(`ngayQuyetDinh`, `ngayQuyetDinhTuChoiGiaHan`)
WHERE `trangThaiDuyet` = 0
  AND `ngayQuyetDinhTuChoiGiaHan` IS NOT NULL;

CREATE INDEX `idx_gh_vn_gcn_status` ON `DonGiaHan_NH_VN` (`idGCN_NH`, `trangThaiDuyet`);
CREATE INDEX `idx_gh_vn_status_hantraloi` ON `DonGiaHan_NH_VN` (`trangThaiDuyet`, `hanTraLoi`);

CREATE TABLE IF NOT EXISTS `LichSuPhanHoiGiaHan_NH_VN` (
    `id` INT AUTO_INCREMENT PRIMARY KEY,
    `idDonGiaHan` INT NOT NULL,
    `lanThongBao` INT NOT NULL DEFAULT 1,
    `soThongBao` VARCHAR(255) NULL,
    `ngayNhanThongBao` DATE NOT NULL,
    `hanTraLoi` DATE NOT NULL,
    `noiDungThongBao` TEXT NULL,
    `tenFileThongBao` VARCHAR(255) NULL,
    `linkFileThongBao` LONGTEXT NULL,
    `ngayTraLoi` DATE NULL,
    `noiDungTraLoi` TEXT NULL,
    `tenFileTraLoi` VARCHAR(255) NULL,
    `linkFileTraLoi` LONGTEXT NULL,
    `maNhanSuCapNhap` VARCHAR(255) NULL,
    `createdAt` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updatedAt` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT `fk_ls_ph_gh_vn_don` FOREIGN KEY (`idDonGiaHan`) REFERENCES `DonGiaHan_NH_VN` (`id`) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4;

CREATE INDEX `idx_ls_ph_gh_id` ON `LichSuPhanHoiGiaHan_NH_VN` (`idDonGiaHan`);
CREATE INDEX `idx_ls_ph_gh_han` ON `LichSuPhanHoiGiaHan_NH_VN` (`hanTraLoi`);

-- -----------------------------------------------------------------------------
-- 1.3. Nâng cấp DonSuaDoiGCN_NH_VN (Mẫu 02 - phần Sửa đổi) & tạo LichSuPhanHoiSuaDoiGCN_NH_VN
-- -----------------------------------------------------------------------------
ALTER TABLE `DonSuaDoiGCN_NH_VN`
    ADD COLUMN `maHoSoTTHC` VARCHAR(100) NULL;
ALTER TABLE `DonSuaDoiGCN_NH_VN`
    ADD COLUMN `suaQuyCheNhanHieu` TINYINT(1) NULL DEFAULT 0;
ALTER TABLE `DonSuaDoiGCN_NH_VN`
    ADD COLUMN `ndSuaQuyCheNhanHieu` TEXT NULL;
ALTER TABLE `DonSuaDoiGCN_NH_VN`
    ADD COLUMN `ndSuaDoiNoiDungKhac` TEXT NULL;
ALTER TABLE `DonSuaDoiGCN_NH_VN`
    ADD COLUMN `giayUyQuyenGoc` TINYINT(1) NULL;
ALTER TABLE `DonSuaDoiGCN_NH_VN`
    ADD COLUMN `maUyQuyen` VARCHAR(255) NULL;
ALTER TABLE `DonSuaDoiGCN_NH_VN`
    ADD COLUMN `idGUQ` INT NULL;
ALTER TABLE `DonSuaDoiGCN_NH_VN`
    ADD COLUMN `hanTraLoi` DATE NULL;
ALTER TABLE `DonSuaDoiGCN_NH_VN`
    ADD COLUMN `tuDongTuChoi` TINYINT(1) NOT NULL DEFAULT 0;
ALTER TABLE `DonSuaDoiGCN_NH_VN`
    ADD COLUMN `khongTheoDuoiBangGoc` TINYINT(1) NOT NULL DEFAULT 0;
ALTER TABLE `DonSuaDoiGCN_NH_VN`
    ADD COLUMN `khongCoBangGocIPAC` TINYINT(1) NOT NULL DEFAULT 0;
ALTER TABLE `DonSuaDoiGCN_NH_VN`
    ADD COLUMN `soQuyetDinh` VARCHAR(100) NULL;
ALTER TABLE `DonSuaDoiGCN_NH_VN`
    ADD COLUMN `ngayQuyetDinh` DATE NULL;

ALTER TABLE `DonSuaDoiGCN_NH_VN`
    ADD CONSTRAINT `fk_sd_gcn_vn_guq` FOREIGN KEY (`idGUQ`) REFERENCES `GiayUyQuyen` (`id`) ON DELETE SET NULL;

CREATE INDEX `idx_sd_gcn_vn_gcn` ON `DonSuaDoiGCN_NH_VN` (`idGCN_NH_Goc`, `idGCN_NH`);
CREATE INDEX `idx_sd_gcn_vn_status_han` ON `DonSuaDoiGCN_NH_VN` (`trangThaiDuyet`, `hanTraLoi`);

CREATE TABLE IF NOT EXISTS `LichSuPhanHoiSuaDoiGCN_NH_VN` (
    `id` INT AUTO_INCREMENT PRIMARY KEY,
    `idDonSuaDoiGCN` INT NOT NULL,
    `lanThongBao` INT NOT NULL DEFAULT 1,
    `soThongBao` VARCHAR(255) NULL,
    `ngayNhanThongBao` DATE NOT NULL,
    `hanTraLoi` DATE NOT NULL,
    `noiDungThongBao` TEXT NULL,
    `tenFileThongBao` VARCHAR(255) NULL,
    `linkFileThongBao` LONGTEXT NULL,
    `ngayTraLoi` DATE NULL,
    `noiDungTraLoi` TEXT NULL,
    `tenFileTraLoi` VARCHAR(255) NULL,
    `linkFileTraLoi` LONGTEXT NULL,
    `maNhanSuCapNhap` VARCHAR(255) NULL,
    `createdAt` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updatedAt` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT `fk_ls_ph_sd_gcn_vn_don` FOREIGN KEY (`idDonSuaDoiGCN`) REFERENCES `DonSuaDoiGCN_NH_VN` (`id`) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4;

CREATE INDEX `idx_ls_ph_sd_gcn_id` ON `LichSuPhanHoiSuaDoiGCN_NH_VN` (`idDonSuaDoiGCN`);
CREATE INDEX `idx_ls_ph_sd_gcn_han` ON `LichSuPhanHoiSuaDoiGCN_NH_VN` (`hanTraLoi`);

-- -----------------------------------------------------------------------------
-- 1.4. Nâng cấp DonCQSH_GCN_VN (Mẫu 02 - phần Chuyển nhượng) & tạo LichSuPhanHoiCQSH_GCN_VN
-- -----------------------------------------------------------------------------
ALTER TABLE `DonCQSH_GCN_VN`
    ADD COLUMN `maHoSoTTHC` VARCHAR(100) NULL;
ALTER TABLE `DonCQSH_GCN_VN`
    ADD COLUMN `maHoSo` VARCHAR(255) NULL;
ALTER TABLE `DonCQSH_GCN_VN`
    ADD COLUMN `loaiThayDoi` VARCHAR(50) NOT NULL DEFAULT 'CHUYEN_NHUONG';
ALTER TABLE `DonCQSH_GCN_VN`
    ADD COLUMN `phamViChuyenNhuong` VARCHAR(30) NOT NULL DEFAULT 'TOAN_BO';
ALTER TABLE `DonCQSH_GCN_VN`
    ADD COLUMN `noiDungChuyenNhuongMotPhan` TEXT NULL;
ALTER TABLE `DonCQSH_GCN_VN`
    ADD COLUMN `giayUyQuyenGoc` TINYINT(1) NULL;
ALTER TABLE `DonCQSH_GCN_VN`
    ADD COLUMN `maUyQuyen` VARCHAR(255) NULL;
ALTER TABLE `DonCQSH_GCN_VN`
    ADD COLUMN `idGUQ` INT NULL;
ALTER TABLE `DonCQSH_GCN_VN`
    ADD COLUMN `hanTraLoi` DATE NULL;
ALTER TABLE `DonCQSH_GCN_VN`
    ADD COLUMN `tuDongTuChoi` TINYINT(1) NOT NULL DEFAULT 0;
ALTER TABLE `DonCQSH_GCN_VN`
    ADD COLUMN `khongTheoDuoiBangGoc` TINYINT(1) NOT NULL DEFAULT 0;
ALTER TABLE `DonCQSH_GCN_VN`
    ADD COLUMN `khongCoBangGocIPAC` TINYINT(1) NOT NULL DEFAULT 0;
ALTER TABLE `DonCQSH_GCN_VN`
    ADD COLUMN `soQuyetDinh` VARCHAR(100) NULL;
ALTER TABLE `DonCQSH_GCN_VN`
    ADD COLUMN `ngayQuyetDinh` DATE NULL;

ALTER TABLE `DonCQSH_GCN_VN`
    ADD CONSTRAINT `fk_cq_gcn_vn_guq` FOREIGN KEY (`idGUQ`) REFERENCES `GiayUyQuyen` (`id`) ON DELETE SET NULL;

CREATE INDEX `idx_cq_gcn_vn_gcn` ON `DonCQSH_GCN_VN` (`idGCN_NH_Goc`, `idGCN_NH`);
CREATE INDEX `idx_cq_gcn_vn_status_han` ON `DonCQSH_GCN_VN` (`trangThaiDuyet`, `hanTraLoi`);

CREATE TABLE IF NOT EXISTS `LichSuPhanHoiCQSH_GCN_VN` (
    `id` INT AUTO_INCREMENT PRIMARY KEY,
    `idDonCQSHGCN` INT NOT NULL,
    `lanThongBao` INT NOT NULL DEFAULT 1,
    `soThongBao` VARCHAR(255) NULL,
    `ngayNhanThongBao` DATE NOT NULL,
    `hanTraLoi` DATE NOT NULL,
    `noiDungThongBao` TEXT NULL,
    `tenFileThongBao` VARCHAR(255) NULL,
    `linkFileThongBao` LONGTEXT NULL,
    `ngayTraLoi` DATE NULL,
    `noiDungTraLoi` TEXT NULL,
    `tenFileTraLoi` VARCHAR(255) NULL,
    `linkFileTraLoi` LONGTEXT NULL,
    `maNhanSuCapNhap` VARCHAR(255) NULL,
    `createdAt` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updatedAt` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT `fk_ls_ph_cq_gcn_vn_don` FOREIGN KEY (`idDonCQSHGCN`) REFERENCES `DonCQSH_GCN_VN` (`id`) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4;

CREATE INDEX `idx_ls_ph_cq_gcn_id` ON `LichSuPhanHoiCQSH_GCN_VN` (`idDonCQSHGCN`);
CREATE INDEX `idx_ls_ph_cq_gcn_han` ON `LichSuPhanHoiCQSH_GCN_VN` (`hanTraLoi`);

-- =============================================================================
-- ROLLBACK (chạy thủ công theo thứ tự ngược khi cần hoàn nguyên):
-- =============================================================================
-- DROP INDEX `idx_ls_ph_cq_gcn_han` ON `LichSuPhanHoiCQSH_GCN_VN`;
-- DROP INDEX `idx_ls_ph_cq_gcn_id` ON `LichSuPhanHoiCQSH_GCN_VN`;
-- DROP TABLE IF EXISTS `LichSuPhanHoiCQSH_GCN_VN`;
-- DROP INDEX `idx_cq_gcn_vn_status_han` ON `DonCQSH_GCN_VN`;
-- DROP INDEX `idx_cq_gcn_vn_gcn` ON `DonCQSH_GCN_VN`;
-- ALTER TABLE `DonCQSH_GCN_VN` DROP FOREIGN KEY `fk_cq_gcn_vn_guq`;
-- ALTER TABLE `DonCQSH_GCN_VN`
--     DROP COLUMN `ngayQuyetDinh`,
--     DROP COLUMN `soQuyetDinh`,
--     DROP COLUMN `khongCoBangGocIPAC`,
--     DROP COLUMN `khongTheoDuoiBangGoc`,
--     DROP COLUMN `tuDongTuChoi`,
--     DROP COLUMN `hanTraLoi`,
--     DROP COLUMN `idGUQ`,
--     DROP COLUMN `maUyQuyen`,
--     DROP COLUMN `giayUyQuyenGoc`,
--     DROP COLUMN `noiDungChuyenNhuongMotPhan`,
--     DROP COLUMN `phamViChuyenNhuong`,
--     DROP COLUMN `loaiThayDoi`,
--     DROP COLUMN `maHoSo`,
--     DROP COLUMN `maHoSoTTHC`;
-- DROP INDEX `idx_ls_ph_sd_gcn_han` ON `LichSuPhanHoiSuaDoiGCN_NH_VN`;
-- DROP INDEX `idx_ls_ph_sd_gcn_id` ON `LichSuPhanHoiSuaDoiGCN_NH_VN`;
-- DROP TABLE IF EXISTS `LichSuPhanHoiSuaDoiGCN_NH_VN`;
-- DROP INDEX `idx_sd_gcn_vn_status_han` ON `DonSuaDoiGCN_NH_VN`;
-- DROP INDEX `idx_sd_gcn_vn_gcn` ON `DonSuaDoiGCN_NH_VN`;
-- ALTER TABLE `DonSuaDoiGCN_NH_VN` DROP FOREIGN KEY `fk_sd_gcn_vn_guq`;
-- ALTER TABLE `DonSuaDoiGCN_NH_VN`
--     DROP COLUMN `ngayQuyetDinh`,
--     DROP COLUMN `soQuyetDinh`,
--     DROP COLUMN `khongCoBangGocIPAC`,
--     DROP COLUMN `khongTheoDuoiBangGoc`,
--     DROP COLUMN `tuDongTuChoi`,
--     DROP COLUMN `hanTraLoi`,
--     DROP COLUMN `idGUQ`,
--     DROP COLUMN `maUyQuyen`,
--     DROP COLUMN `giayUyQuyenGoc`,
--     DROP COLUMN `ndSuaDoiNoiDungKhac`,
--     DROP COLUMN `ndSuaQuyCheNhanHieu`,
--     DROP COLUMN `suaQuyCheNhanHieu`,
--     DROP COLUMN `maHoSoTTHC`;
-- DROP INDEX `idx_ls_ph_gh_han` ON `LichSuPhanHoiGiaHan_NH_VN`;
-- DROP INDEX `idx_ls_ph_gh_id` ON `LichSuPhanHoiGiaHan_NH_VN`;
-- DROP TABLE IF EXISTS `LichSuPhanHoiGiaHan_NH_VN`;
-- DROP INDEX `idx_gh_vn_status_hantraloi` ON `DonGiaHan_NH_VN`;
-- DROP INDEX `idx_gh_vn_gcn_status` ON `DonGiaHan_NH_VN`;
-- ALTER TABLE `DonGiaHan_NH_VN` DROP FOREIGN KEY `fk_gh_vn_guq`;
-- ALTER TABLE `DonGiaHan_NH_VN`
--     DROP COLUMN `duLieuToKhai`,
--     DROP COLUMN `maNhanSuCapNhap`,
--     DROP COLUMN `ghiChu`,
--     DROP COLUMN `khongCoBangGocIPAC`,
--     DROP COLUMN `khongTheoDuoiBangGoc`,
--     DROP COLUMN `tuDongTuChoi`,
--     DROP COLUMN `idGUQ`,
--     DROP COLUMN `maUyQuyen`,
--     DROP COLUMN `giayUyQuyenGoc`,
--     DROP COLUMN `hanGiaHanMoi`,
--     DROP COLUMN `hanGiaHanCu`,
--     DROP COLUMN `ngayHetHanMoi`,
--     DROP COLUMN `ngayHetHanCu`,
--     DROP COLUMN `ngayQuyetDinh`,
--     DROP COLUMN `soQuyetDinh`,
--     DROP COLUMN `lyDoTuChoi`,
--     DROP COLUMN `ngayTuChoi`,
--     DROP COLUMN `ngayChapThuan`,
--     DROP COLUMN `trangThaiDuyet`,
--     DROP COLUMN `noiDungGiaHanMotPhan`,
--     DROP COLUMN `phamViGiaHan`,
--     DROP COLUMN `lanGiaHan`,
--     DROP COLUMN `maHoSoTTHC`;
-- DROP INDEX `idx_gcn_kh_filter` ON `GCN_NH_KH`;
-- DROP INDEX `idx_gcn_kh_sobang_daxoa` ON `GCN_NH_KH`;
-- ALTER TABLE `GCN_NH_KH` DROP FOREIGN KEY `fk_gcn_kh_nguoi_tiep_nhan`;
-- ALTER TABLE `GCN_NH_KH`
--     DROP COLUMN `tinhTrangAffidavit`,
--     DROP COLUMN `laBangChiDinhNghiepVu`,
--     DROP COLUMN `tinhTrangPhapLy`,
--     DROP COLUMN `maNguoiTiepNhan`,
--     DROP COLUMN `nguoiYeuCauDichVu`;
-- DROP INDEX `idx_gcn_vn_filter` ON `gcn_nh`;
-- ALTER TABLE `gcn_nh` DROP FOREIGN KEY `fk_gcn_vn_nguoi_tiep_nhan`;
-- ALTER TABLE `gcn_nh`
--     DROP COLUMN `laBangChiDinhNghiepVu`,
--     DROP COLUMN `tinhTrangPhapLy`,
--     DROP COLUMN `maNguoiTiepNhan`,
--     DROP COLUMN `nguoiYeuCauDichVu`;
