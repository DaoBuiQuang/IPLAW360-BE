-- Migration: Chuẩn hóa toàn diện phân hệ Nhãn hiệu & Văn bằng bảo hộ Campuchia (KH/CAM) - P0 -> P3
-- Date: 2026-11-30
-- Runner: scripts/migrate.js (mỗi ALTER TABLE ADD COLUMN là 1 câu lệnh độc lập; bọc tên bảng bằng backtick)

-- =============================================================================
-- 2.1. Bảng DonDangKyNhanHieu_KH
-- =============================================================================
ALTER TABLE `DonDangKyNhanHieu_KH` ADD COLUMN `kenhNopDon` VARCHAR(30) NOT NULL DEFAULT 'QUOC_GIA' COMMENT 'QUOC_GIA | MADRID';
ALTER TABLE `DonDangKyNhanHieu_KH` ADD COLUMN `soDangKyQuocTe` VARCHAR(100) NULL COMMENT 'Số đăng ký quốc tế Madrid (nếu kenhNopDon = MADRID)';
ALTER TABLE `DonDangKyNhanHieu_KH` ADD COLUMN `diaChiGiaoDichDaiDienKH` TEXT NULL COMMENT 'Địa chỉ giao dịch tại Campuchia của đại diện SHTT';
ALTER TABLE `DonDangKyNhanHieu_KH` ADD COLUMN `loaiDauHieu` VARCHAR(50) NULL COMMENT 'CHU | HINH | KET_HOP | NHAN | BAO_BI | BA_CHIEU | ANH_TOAN_KY | TO_HOP_MAU';
ALTER TABLE `DonDangKyNhanHieu_KH` ADD COLUMN `mauSacYeuCauBaoHo` VARCHAR(255) NULL;
ALTER TABLE `DonDangKyNhanHieu_KH` ADD COLUMN `phienAm` TEXT NULL COMMENT 'Phiên âm nếu chứa ký tự ngoài Khmer/Anh';
ALTER TABLE `DonDangKyNhanHieu_KH` ADD COLUMN `dichNghia` TEXT NULL COMMENT 'Dịch nghĩa nếu chứa ký tự ngoài Khmer/Anh';
ALTER TABLE `DonDangKyNhanHieu_KH` ADD COLUMN `maPhanLoaiVienna` VARCHAR(255) NULL COMMENT 'Mã phân loại hình Vienna';
ALTER TABLE `DonDangKyNhanHieu_KH` ADD COLUMN `tuyenBoLoaiTruBaoHo` TEXT NULL COMMENT 'Disclaimer - thành phần không bảo hộ riêng';
ALTER TABLE `DonDangKyNhanHieu_KH` ADD COLUMN `coQuyenUuTien` TINYINT(1) NOT NULL DEFAULT 0;
ALTER TABLE `DonDangKyNhanHieu_KH` ADD COLUMN `soDonUuTien` VARCHAR(100) NULL;
ALTER TABLE `DonDangKyNhanHieu_KH` ADD COLUMN `ngayUuTien` DATE NULL;
ALTER TABLE `DonDangKyNhanHieu_KH` ADD COLUMN `maQuocGiaUuTien` VARCHAR(20) NULL;
ALTER TABLE `DonDangKyNhanHieu_KH` ADD COLUMN `hanNopBanGocUuTien` DATE NULL COMMENT 'Ngày nộp đơn + 1 tháng';
ALTER TABLE `DonDangKyNhanHieu_KH` ADD COLUMN `daNopBanGocUuTien` TINYINT(1) NOT NULL DEFAULT 0;
ALTER TABLE `DonDangKyNhanHieu_KH` ADD COLUMN `giayUyQuyenGoc` TINYINT(1) NOT NULL DEFAULT 1 COMMENT 'Đồng bộ model với cột controller đang dùng';
ALTER TABLE `DonDangKyNhanHieu_KH` ADD COLUMN `trangThaiBanGocGUQ` VARCHAR(30) NOT NULL DEFAULT 'CHUA_NOP' COMMENT 'CHUA_NOP | DA_NOP_BAN_QUET | DA_NOP_BAN_GOC';
ALTER TABLE `DonDangKyNhanHieu_KH` ADD COLUMN `hanNopBanGocGUQ` DATE NULL COMMENT 'Ngày nộp đơn + 1 tháng nếu mới nộp bản quét';
ALTER TABLE `DonDangKyNhanHieu_KH` ADD COLUMN `ngayNopBanGocGUQ` DATE NULL;
ALTER TABLE `DonDangKyNhanHieu_KH` ADD COLUMN `yeuCauThamDinhNhanh` TINYINT(1) NOT NULL DEFAULT 0;
ALTER TABLE `DonDangKyNhanHieu_KH` ADD COLUMN `lyDoThamDinhNhanh` TEXT NULL;
ALTER TABLE `DonDangKyNhanHieu_KH` ADD COLUMN `soLuongNhomNice` INT NOT NULL DEFAULT 0;
ALTER TABLE `DonDangKyNhanHieu_KH` ADD COLUMN `lePhiTronGoi` DECIMAL(15,2) NULL COMMENT 'Lệ phí nhà nước trọn gói 1 lần theo số lượng nhóm';
ALTER TABLE `DonDangKyNhanHieu_KH` ADD COLUMN `trangThaiHoSoKH` VARCHAR(50) NOT NULL DEFAULT 'KHOI_TAO_TRA_CUU' COMMENT 'KHOI_TAO_TRA_CUU | DA_NOP_DON | DANG_THAM_DINH | THONG_BAO_TU_CHOI_TAM_THOI | HET_HIEU_LUC_TU_BO | DA_CAP_VAN_BANG_DIEN_TU';

CREATE INDEX `idx_dk_kh_status_deadlines` ON `DonDangKyNhanHieu_KH` (`trangThaiHoSoKH`, `trangThaiVuViec`, `hanNopBanGocGUQ`, `hanNopBanGocUuTien`, `hanTraLoi`);

-- =============================================================================
-- 2.2. Bảng DonDK_SPDV_KH
-- =============================================================================
ALTER TABLE `DonDK_SPDV_KH` ADD COLUMN `danhMucChiTietSPDV` TEXT NULL COMMENT 'Danh mục sản phẩm/dịch vụ chi tiết theo từng nhóm Nice (không nhập tiêu đề chung)';

-- =============================================================================
-- 2.3. Bảng LichSuThamDinh_KH
-- =============================================================================
ALTER TABLE `LichSuThamDinh_KH` ADD COLUMN `loaiThongBao` VARCHAR(30) NOT NULL DEFAULT 'NOI_DUNG_60_NGAY' COMMENT 'HINH_THUC_45_NGAY | NOI_DUNG_60_NGAY';
ALTER TABLE `LichSuThamDinh_KH` ADD COLUMN `lyDoTuChoi` VARCHAR(100) NULL COMMENT 'THIEU_KHA_NANG_PHAN_BIET | THIEU_DISCLAIMER | TRUNG_TUONG_TU_DOI_CHUNG | HINH_THUC | KHAC';
ALTER TABLE `LichSuThamDinh_KH` ADD COLUMN `noiDungTuChoi` TEXT NULL;
ALTER TABLE `LichSuThamDinh_KH` ADD COLUMN `soNgayGiaHan` INT NULL COMMENT 'Số ngày gia hạn cấu hình theo thông báo';
ALTER TABLE `LichSuThamDinh_KH` ADD COLUMN `daHetHanTuBo` TINYINT(1) NOT NULL DEFAULT 0;

-- =============================================================================
-- 2.4. Bảng TaiLieu_KH
-- =============================================================================
ALTER TABLE `TaiLieu_KH` ADD COLUMN `loaiBanNop` VARCHAR(30) NOT NULL DEFAULT 'CHUA_NOP' COMMENT 'CHUA_NOP | DA_NOP_BAN_QUET | DA_NOP_BAN_GOC';
ALTER TABLE `TaiLieu_KH` ADD COLUMN `hanNopBanGoc` DATE NULL;
ALTER TABLE `TaiLieu_KH` ADD COLUMN `ngayNopBanGoc` DATE NULL;
ALTER TABLE `TaiLieu_KH` ADD COLUMN `daCongChung` TINYINT(1) NOT NULL DEFAULT 0;

-- =============================================================================
-- 2.5. Bảng GCN_NH_KH
-- =============================================================================
ALTER TABLE `GCN_NH_KH` ADD COLUMN `ngayCongBo` DATE NULL COMMENT 'Ngày công bố trên Công báo Bộ Thương mại (sau khi cấp văn bằng)';
ALTER TABLE `GCN_NH_KH` ADD COLUMN `soCongBao` VARCHAR(100) NULL;
ALTER TABLE `GCN_NH_KH` ADD COLUMN `hanPhanDoi` DATE NULL COMMENT 'ngayCongBo + 90 ngày';
ALTER TABLE `GCN_NH_KH` ADD COLUMN `laVanBangDienTu` TINYINT(1) NOT NULL DEFAULT 1 COMMENT 'Văn bằng điện tử không giấy tờ (bắt buộc từ 30/09/2025)';
ALTER TABLE `GCN_NH_KH` ADD COLUMN `fileVanBangDienTu` VARCHAR(500) NULL COMMENT 'Tên file / đường dẫn tệp văn bằng điện tử PDF gốc';
ALTER TABLE `GCN_NH_KH` ADD COLUMN `maXacThucDienTu` VARCHAR(255) NULL COMMENT 'Mã xác thực / QR / số xác minh điện tử';
ALTER TABLE `GCN_NH_KH` ADD COLUMN `thongTinChuKySo` TEXT NULL COMMENT 'Thông tin chữ ký số của Cục Quyền SHTT Campuchia';
ALTER TABLE `GCN_NH_KH` ADD COLUMN `diaChiGiaoDichDaiDienKH` TEXT NULL;
ALTER TABLE `GCN_NH_KH` ADD COLUMN `tuyenBoLoaiTruBaoHo` TEXT NULL;
ALTER TABLE `GCN_NH_KH` ADD COLUMN `thongTinQuyenUuTien` JSON NULL;
ALTER TABLE `GCN_NH_KH` ADD COLUMN `lyDoChamDutHuyBo` VARCHAR(100) NULL COMMENT 'HET_HAN_KHONG_GIA_HAN | KHONG_NOP_TUYEN_THE | KHONG_SU_DUNG_5_NAM | KHONG_TUAN_THU_HAN_CHE_90_NGAY | MAT_DIA_CHI_GIAO_DICH_KH | BI_HUY_BO_BEN_THU_BA | TU_NGUYEN_TU_BO';
ALTER TABLE `GCN_NH_KH` ADD COLUMN `ngayChamDutHuyBo` DATE NULL;
ALTER TABLE `GCN_NH_KH` ADD COLUMN `ngayMoNopTuyenThe` DATE NULL COMMENT '(ngayGiaHanGanNhat || ngayCapBang) + 5 năm';
ALTER TABLE `GCN_NH_KH` ADD COLUMN `hanChotNopTuyenThe` DATE NULL COMMENT '(ngayGiaHanGanNhat || ngayCapBang) + 6 năm';
ALTER TABLE `GCN_NH_KH` ADD COLUMN `ngayMoGiaHan` DATE NULL COMMENT 'ngayHetHanBang - 6 tháng';
ALTER TABLE `GCN_NH_KH` ADD COLUMN `hanAnHanGiaHan` DATE NULL COMMENT 'ngayHetHanBang + 6 tháng';
ALTER TABLE `GCN_NH_KH` ADD COLUMN `chuKyHienTai` INT NOT NULL DEFAULT 0 COMMENT '0: Chu kỳ cấp mới, 1,2,...: Chu kỳ sau gia hạn';
ALTER TABLE `GCN_NH_KH` ADD COLUMN `ngayGiaHanGanNhat` DATE NULL;
ALTER TABLE `GCN_NH_KH` ADD COLUMN `trangThaiHieuLucKH` VARCHAR(50) NOT NULL DEFAULT 'DA_CAP_CHO_CONG_BO' COMMENT 'DA_CAP_CHO_CONG_BO | DA_CONG_BO_CHO_PHAN_DOI | DANG_GIAI_QUYET_PHAN_DOI | DANG_CO_HIEU_LUC_ON_DINH | TRONG_AN_HAN_GIA_HAN | CHAM_DUT_HIEU_LUC | BI_HUY_BO';

UPDATE `GCN_NH_KH`
SET
    `ngayMoNopTuyenThe` = DATE_ADD(COALESCE(`ngayGiaHanGanNhat`, `ngayCapBang`), INTERVAL 5 YEAR),
    `hanChotNopTuyenThe` = DATE_ADD(COALESCE(`ngayGiaHanGanNhat`, `ngayCapBang`), INTERVAL 6 YEAR)
WHERE `ngayCapBang` IS NOT NULL AND `ngayMoNopTuyenThe` IS NULL;

UPDATE `GCN_NH_KH`
SET `hanNopTuyenThe` = `hanChotNopTuyenThe`
WHERE `hanChotNopTuyenThe` IS NOT NULL
  AND (`hanNopTuyenThe` IS NULL OR `hanNopTuyenThe` < `ngayMoNopTuyenThe`);

UPDATE `GCN_NH_KH`
SET `ngayHetHanBang` = DATE_ADD(`ngayNopDon`, INTERVAL 10 YEAR)
WHERE `ngayHetHanBang` IS NULL AND `ngayNopDon` IS NOT NULL;

UPDATE `GCN_NH_KH`
SET
    `ngayMoGiaHan` = DATE_SUB(`ngayHetHanBang`, INTERVAL 6 MONTH),
    `hanGiaHan` = COALESCE(`hanGiaHan`, DATE_SUB(`ngayHetHanBang`, INTERVAL 6 MONTH)),
    `hanAnHanGiaHan` = DATE_ADD(`ngayHetHanBang`, INTERVAL 6 MONTH)
WHERE `ngayHetHanBang` IS NOT NULL
  AND (`ngayMoGiaHan` IS NULL OR `hanAnHanGiaHan` IS NULL);

CREATE INDEX `idx_gcn_kh_kh_flow` ON `GCN_NH_KH` (`daXoa`, `trangThaiHieuLucKH`, `hanPhanDoi`, `ngayMoNopTuyenThe`, `hanChotNopTuyenThe`, `ngayMoGiaHan`, `hanAnHanGiaHan`);

-- =============================================================================
-- 2.6. Bảng Affidavit
-- =============================================================================
ALTER TABLE `Affidavit` ADD COLUMN `chuKyGiaHan` INT NOT NULL DEFAULT 0 COMMENT 'Chu kỳ 10 năm mà Affidavit này thuộc về (0 = cấp mới, 1 = gia hạn lần 1...)';
ALTER TABLE `Affidavit` ADD COLUMN `trangThaiAffidavit` VARCHAR(30) NOT NULL DEFAULT 'DA_NOP' COMMENT 'CHUA_DEN_HAN | TRONG_HAN_NOP | DA_NOP | DA_GHI_NHAN | QUA_HAN';
ALTER TABLE `Affidavit` ADD COLUMN `lyDoKhongSuDungChinhDang` TEXT NULL;
ALTER TABLE `Affidavit` ADD COLUMN `soThongBaoGhiNhan` VARCHAR(100) NULL;
ALTER TABLE `Affidavit` ADD COLUMN `fileThongBaoGhiNhan` VARCHAR(500) NULL;

UPDATE `Affidavit`
SET `trangThaiAffidavit` = 'DA_GHI_NHAN'
WHERE `ngayGhiNhan` IS NOT NULL AND `trangThaiAffidavit` <> 'DA_GHI_NHAN';

-- =============================================================================
-- 2.7. Bảng DonGiaHan_NH_KH
-- =============================================================================
ALTER TABLE `DonGiaHan_NH_KH` ADD COLUMN `lanGiaHan` INT NOT NULL DEFAULT 1;
ALTER TABLE `DonGiaHan_NH_KH` ADD COLUMN `ngayHetHanCu` DATE NULL;
ALTER TABLE `DonGiaHan_NH_KH` ADD COLUMN `ngayHetHanMoi` DATE NULL;
ALTER TABLE `DonGiaHan_NH_KH` ADD COLUMN `laGiaHanMuon` TINYINT(1) NOT NULL DEFAULT 0 COMMENT '1 nếu nộp trong thời gian ân hạn 6 tháng';
ALTER TABLE `DonGiaHan_NH_KH` ADD COLUMN `coPhuPhiGiaHanMuon` TINYINT(1) NOT NULL DEFAULT 0;
ALTER TABLE `DonGiaHan_NH_KH` ADD COLUMN `daKiemTraAffidavit` TINYINT(1) NOT NULL DEFAULT 0;
ALTER TABLE `DonGiaHan_NH_KH` ADD COLUMN `nopBuAffidavitKemTheo` TINYINT(1) NOT NULL DEFAULT 0;
ALTER TABLE `DonGiaHan_NH_KH` ADD COLUMN `idAffidavitLienKet` INT NULL;
ALTER TABLE `DonGiaHan_NH_KH` ADD COLUMN `trangThaiDuyet` TINYINT NOT NULL DEFAULT 0 COMMENT '0: Đang xử lý, 1: Đã chấp thuận, 2: Từ chối';
ALTER TABLE `DonGiaHan_NH_KH` ADD COLUMN `soQuyetDinh` VARCHAR(100) NULL;
ALTER TABLE `DonGiaHan_NH_KH` ADD COLUMN `ghiChu` TEXT NULL;

CREATE INDEX `idx_gh_kh_gcn_status` ON `DonGiaHan_NH_KH` (`idGCN_NH`, `trangThaiDuyet`);

-- =============================================================================
-- 2.8. Bảng DonSuaDoiGCN_NH_KH
-- =============================================================================
ALTER TABLE `DonSuaDoiGCN_NH_KH` ADD COLUMN `daCongChungGUQ` TINYINT(1) NOT NULL DEFAULT 0;
ALTER TABLE `DonSuaDoiGCN_NH_KH` ADD COLUMN `trangThaiBanGocGUQ` VARCHAR(30) NOT NULL DEFAULT 'CHUA_NOP';
ALTER TABLE `DonSuaDoiGCN_NH_KH` ADD COLUMN `trangThaiBanGocTaiLieu` VARCHAR(30) NOT NULL DEFAULT 'CHUA_NOP';
ALTER TABLE `DonSuaDoiGCN_NH_KH` ADD COLUMN `hanNopBanGoc` DATE NULL;
ALTER TABLE `DonSuaDoiGCN_NH_KH` ADD COLUMN `ngayNopBanGoc` DATE NULL;
ALTER TABLE `DonSuaDoiGCN_NH_KH` ADD COLUMN `trangThaiDuyet` TINYINT NOT NULL DEFAULT 0 COMMENT '0: Chờ duyệt, 1: Chấp thuận, 2: Từ chối';
ALTER TABLE `DonSuaDoiGCN_NH_KH` ADD COLUMN `soQuyetDinh` VARCHAR(100) NULL;
ALTER TABLE `DonSuaDoiGCN_NH_KH` ADD COLUMN `ngayQuyetDinh` DATE NULL;

-- =============================================================================
-- 2.9. Tạo 4 bảng mới cho phân hệ Campuchia
-- =============================================================================
CREATE TABLE IF NOT EXISTS `TaiLieuGH_NH_KH` (
    `maTaiLieu` INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    `idDonGiaHan` INT NOT NULL,
    `tenTaiLieu` VARCHAR(255) NULL,
    `linkTaiLieu` LONGTEXT NULL,
    `trangThai` VARCHAR(100) NULL,
    `loaiBanNop` VARCHAR(30) NOT NULL DEFAULT 'CHUA_NOP',
    `createdAt` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updatedAt` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT `fk_tl_gh_kh_don` FOREIGN KEY (`idDonGiaHan`) REFERENCES `DonGiaHan_NH_KH` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `PhanDoiGCN_NH_KH` (
    `id` INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    `idGCN_NH` INT NOT NULL,
    `soVuViecPhanDoi` VARCHAR(100) NULL,
    `benPhanDoi` VARCHAR(255) NOT NULL,
    `diaChiBenPhanDoi` TEXT NULL,
    `ngayNopPhanDoi` DATE NULL,
    `ngayNhanThongBaoPhanDoi` DATE NOT NULL,
    `hanNopPhanBien` DATE NOT NULL COMMENT 'ngayNhanThongBaoPhanDoi + 45 ngày',
    `ngayNopPhanBien` DATE NULL,
    `tomTatLyDoPhanDoi` TEXT NULL,
    `tomTatPhanBien` TEXT NULL,
    `ketQuaPhanDoi` VARCHAR(40) NOT NULL DEFAULT 'DANG_GIAI_QUYET' COMMENT 'DANG_GIAI_QUYET | GIU_NGUYEN_HIEU_LUC | HUY_BO_VAN_BANG | TU_BO_DO_QUA_HAN',
    `ngayQuyetDinh` DATE NULL,
    `soQuyetDinh` VARCHAR(100) NULL,
    `fileTaiLieu` VARCHAR(500) NULL,
    `ghiChu` TEXT NULL,
    `maNhanSuCapNhap` VARCHAR(100) NULL,
    `createdAt` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updatedAt` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT `fk_phandoi_gcn_kh` FOREIGN KEY (`idGCN_NH`) REFERENCES `GCN_NH_KH` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE INDEX `idx_phandoi_gcn_kh` ON `PhanDoiGCN_NH_KH` (`idGCN_NH`, `ketQuaPhanDoi`, `hanNopPhanBien`);

CREATE TABLE IF NOT EXISTS `DonCQSH_GCN_KH` (
    `id` INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    `maHoSo` VARCHAR(255) NULL,
    `idGCN_NH_Goc` INT NOT NULL,
    `idGCN_NH` INT NULL,
    `soDon` VARCHAR(100) NULL,
    `idKhachHangMoi` INT NULL,
    `tenBenNhanChuyenNhuong` VARCHAR(255) NULL,
    `diaChiBenNhan` TEXT NULL,
    `ngayYeuCau` DATE NULL,
    `soHopDong` VARCHAR(100) NULL,
    `ngayKyHopDong` DATE NULL,
    `daCongChungHopDong` TINYINT(1) NOT NULL DEFAULT 0,
    `trangThaiBanGocHopDong` VARCHAR(30) NOT NULL DEFAULT 'CHUA_NOP',
    `trangThaiBanGocGUQ` VARCHAR(30) NOT NULL DEFAULT 'CHUA_NOP',
    `hanNopBanGoc` DATE NULL,
    `ngayNopBanGoc` DATE NULL,
    `lanChuyenQuyen` INT NOT NULL DEFAULT 1,
    `trangThaiDuyet` TINYINT NOT NULL DEFAULT 0 COMMENT '0: Chờ duyệt, 1: Chấp thuận, 2: Từ chối',
    `ngayChapThuan` DATE NULL,
    `ngayTuChoi` DATE NULL,
    `lyDoTuChoi` TEXT NULL,
    `soQuyetDinh` VARCHAR(100) NULL,
    `ngayQuyetDinh` DATE NULL,
    `fileHopDong` VARCHAR(500) NULL,
    `ghiChu` TEXT NULL,
    `maNhanSuCapNhap` VARCHAR(100) NULL,
    `createdAt` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updatedAt` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT `fk_cqsh_gcn_kh_goc` FOREIGN KEY (`idGCN_NH_Goc`) REFERENCES `GCN_NH_KH` (`id`) ON DELETE CASCADE,
    CONSTRAINT `fk_cqsh_gcn_kh_moi` FOREIGN KEY (`idGCN_NH`) REFERENCES `GCN_NH_KH` (`id`) ON DELETE SET NULL,
    CONSTRAINT `fk_cqsh_gcn_kh_kh` FOREIGN KEY (`idKhachHangMoi`) REFERENCES `KhachHangCuoi` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE INDEX `idx_cqsh_gcn_kh_gcn` ON `DonCQSH_GCN_KH` (`idGCN_NH_Goc`, `idGCN_NH`, `trangThaiDuyet`);

CREATE TABLE IF NOT EXISTS `HopDongLiXang_GCN_KH` (
    `id` INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    `idGCN_NH` INT NOT NULL,
    `soDon` VARCHAR(100) NULL,
    `benNhanLiXang` VARCHAR(255) NOT NULL,
    `diaChiBenNhanLiXang` TEXT NULL,
    `phamViLiXang` VARCHAR(30) NOT NULL DEFAULT 'KHONG_DOC_QUYEN' COMMENT 'DOC_QUYEN | KHONG_DOC_QUYEN',
    `tuNgay` DATE NULL,
    `denNgay` DATE NULL,
    `ngayNopDangKy` DATE NULL,
    `daCongChungHopDong` TINYINT(1) NOT NULL DEFAULT 0,
    `trangThaiBanGocHopDong` VARCHAR(30) NOT NULL DEFAULT 'CHUA_NOP',
    `trangThaiBanGocGUQ` VARCHAR(30) NOT NULL DEFAULT 'CHUA_NOP',
    `hanNopBanGoc` DATE NULL,
    `ngayNopBanGoc` DATE NULL,
    `trangThaiDuyet` TINYINT NOT NULL DEFAULT 0 COMMENT '0: Chờ ghi nhận, 1: Đã ghi nhận với Cục, 2: Từ chối, 3: Chấm dứt',
    `soQuyetDinhGhiNhan` VARCHAR(100) NULL,
    `ngayGhiNhan` DATE NULL,
    `fileHopDong` VARCHAR(500) NULL,
    `ghiChu` TEXT NULL,
    `maNhanSuCapNhap` VARCHAR(100) NULL,
    `createdAt` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updatedAt` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT `fk_lixang_gcn_kh` FOREIGN KEY (`idGCN_NH`) REFERENCES `GCN_NH_KH` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE INDEX `idx_lixang_gcn_kh_gcn` ON `HopDongLiXang_GCN_KH` (`idGCN_NH`, `trangThaiDuyet`);
