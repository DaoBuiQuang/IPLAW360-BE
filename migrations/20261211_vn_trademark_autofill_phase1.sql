-- =============================================================================
-- Migration: Chuẩn hóa DB phục vụ Auto-Fill Đơn Nhãn hiệu Việt Nam (Phase 1)
--            (Tờ khai eFiling/Đơn cũ, Công báo A & B, Công văn Cục SHTT)
-- Date     : 2026-12-11
-- DB       : MySQL 8.x
-- Chạy qua : npm run migrate (scripts/migrate.js)
-- Lưu ý    :
--   - Mỗi ALTER TABLE / CREATE INDEX tách thành 1 câu lệnh độc lập kết thúc ';'
--   - Mọi tên bảng sau TABLE/FROM/JOIN/UPDATE/ON/INTO/REFERENCES bọc trong ``
--   - Khối -- ROLLBACK ở cuối file được comment hoàn toàn bằng '-- '
-- =============================================================================

-- =============================================================================
-- PHẦN 1A: TẠO 6 BẢNG MỚI
-- =============================================================================

-- 1. Danh mục Tổ chức đại diện SHCN
CREATE TABLE IF NOT EXISTS `DaiDienSHTT` (
    `id` INT NOT NULL AUTO_INCREMENT,
    `maSoDaiDien` VARCHAR(50) NULL COMMENT 'Mã số đại diện Cục cấp (VD: 261)',
    `tenDaiDien` VARCHAR(500) NOT NULL,
    `diaChi` TEXT NULL,
    `sdt` VARCHAR(100) NULL,
    `email` VARCHAR(255) NULL,
    `maQuocGia` VARCHAR(20) NOT NULL DEFAULT 'VN',
    `laMacDinh` TINYINT(1) NOT NULL DEFAULT 0,
    `ghiChu` TEXT NULL,
    `daXoa` TINYINT(1) NOT NULL DEFAULT 0,
    `createdAt` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updatedAt` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    KEY `idx_daidien_maso_qg` (`maSoDaiDien`, `maQuocGia`),
    KEY `idx_daidien_ten` (`tenDaiDien`(191))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO `DaiDienSHTT` (`maSoDaiDien`, `tenDaiDien`, `diaChi`, `sdt`, `email`, `maQuocGia`, `laMacDinh`)
SELECT
    '261',
    'Công ty Cổ phần Tư vấn Sở hữu trí tuệ IPAC',
    '17-LK3, Khu nhà ở 90 Nguyễn Tuân, số 90 đường Nguyễn Tuân, Phường Thanh Xuân, Thành phố Hà Nội, Việt Nam',
    '024-62868888',
    'bienlai@ipac.vn',
    'VN',
    1
WHERE NOT EXISTS (
    SELECT 1 FROM `DaiDienSHTT` WHERE `maSoDaiDien` = '261' AND `maQuocGia` = 'VN'
);

-- 2. Đồng chủ đơn & snapshot chủ đơn trên tờ khai
CREATE TABLE IF NOT EXISTS `DonDangKy_ChuDon` (
    `id` INT NOT NULL AUTO_INCREMENT,
    `maDonDangKy` VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NOT NULL,
    `idKhachHang` INT NULL,
    `thuTu` INT NOT NULL DEFAULT 1 COMMENT '1 = Chủ đơn chính, >=2 = Đồng chủ đơn',
    `laChuDonChinh` TINYINT(1) NOT NULL DEFAULT 0,
    `tenChuDonTrenDon` VARCHAR(500) NULL,
    `diaChiTrenDon` TEXT NULL,
    `maQuocGiaTrenDon` VARCHAR(20) NULL,
    `maQuocTichTrenDon` VARCHAR(20) NULL,
    `loaiChuDon` VARCHAR(30) NULL COMMENT 'TO_CHUC | CA_NHAN',
    `maSoThueTrenDon` VARCHAR(50) NULL,
    `createdAt` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updatedAt` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_ddk_chudon_don_thutu` (`maDonDangKy`, `thuTu`),
    KEY `idx_ddk_chudon_kh` (`idKhachHang`),
    CONSTRAINT `fk_ddk_chudon_don` FOREIGN KEY (`maDonDangKy`) REFERENCES `DonDangKyNhanHieu` (`maDonDangKy`) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT `fk_ddk_chudon_kh` FOREIGN KEY (`idKhachHang`) REFERENCES `KhachHangCuoi` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. Quyền ưu tiên (1 đơn có thể có nhiều quyền ưu tiên)
CREATE TABLE IF NOT EXISTS `DonDangKy_QuyenUuTien` (
    `id` INT NOT NULL AUTO_INCREMENT,
    `maDonDangKy` VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NOT NULL,
    `thuTu` INT NOT NULL DEFAULT 1,
    `soDonUuTien` VARCHAR(100) NOT NULL,
    `ngayUuTien` DATE NULL,
    `maQuocGiaUuTien` VARCHAR(20) NULL,
    `coSoUuTien` VARCHAR(50) NULL COMMENT 'CONG_UOC_PARIS | THOA_THUAN_KHAC | TRIEN_LAM',
    `hanNopTaiLieuUuTien` DATE NULL,
    `daNopTaiLieuUuTien` TINYINT(1) NOT NULL DEFAULT 0,
    `ngayNopTaiLieuUuTien` DATE NULL,
    `ghiChu` TEXT NULL,
    `createdAt` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updatedAt` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    KEY `idx_ddk_qut_don_so` (`maDonDangKy`, `soDonUuTien`),
    CONSTRAINT `fk_ddk_qut_don` FOREIGN KEY (`maDonDangKy`) REFERENCES `DonDangKyNhanHieu` (`maDonDangKy`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. Chi tiết khoản phí/lệ phí khai trên tờ khai
CREATE TABLE IF NOT EXISTS `DonDangKy_ChiTietPhi` (
    `id` INT NOT NULL AUTO_INCREMENT,
    `maDonDangKy` VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NOT NULL,
    `giaiDoanPhi` VARCHAR(40) NOT NULL DEFAULT 'NOP_DON' COMMENT 'NOP_DON | CAP_BANG | SUA_DOI | GIA_HAN | KHAC',
    `loaiPhi` VARCHAR(80) NULL,
    `tenKhoanPhi` VARCHAR(255) NOT NULL,
    `donViTinh` VARCHAR(50) NULL,
    `soLuong` INT NOT NULL DEFAULT 1,
    `mucThu` DECIMAL(15,2) NULL,
    `soTien` DECIMAL(15,2) NOT NULL DEFAULT 0,
    `loaiTienTe` VARCHAR(10) NOT NULL DEFAULT 'VND',
    `nguonDuLieu` VARCHAR(40) NULL COMMENT 'TO_KHAI | BIEN_LAI | NHAP_TAY',
    `createdAt` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updatedAt` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    KEY `idx_ddk_phi_don_gd` (`maDonDangKy`, `giaiDoanPhi`),
    CONSTRAINT `fk_ddk_phi_don` FOREIGN KEY (`maDonDangKy`) REFERENCES `DonDangKyNhanHieu` (`maDonDangKy`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. Staging Batch cho Auto-Fill
CREATE TABLE IF NOT EXISTS `AutoFillImportBatch` (
    `id` INT NOT NULL AUTO_INCREMENT,
    `maBatch` VARCHAR(64) NOT NULL,
    `maQuocGia` VARCHAR(20) NOT NULL DEFAULT 'VN',
    `loaiDoiTuong` VARCHAR(40) NOT NULL DEFAULT 'NHAN_HIEU',
    `nguonDuLieu` VARCHAR(40) NOT NULL COMMENT 'TO_KHAI_EFILING | TO_KHAI_CU | CONG_BAO_A | CONG_BAO_B | CONG_VAN | EXCEL',
    `tenFileNguon` VARCHAR(500) NOT NULL,
    `duongDanFileNguon` VARCHAR(500) NULL,
    `checksumSha256` CHAR(64) NOT NULL,
    `soCongBao` VARCHAR(50) NULL,
    `ngayCongBao` DATE NULL,
    `tongSoBanGhi` INT NOT NULL DEFAULT 0,
    `soBanGhiHopLe` INT NOT NULL DEFAULT 0,
    `soBanGhiCanTraSoat` INT NOT NULL DEFAULT 0,
    `soBanGhiDaApDung` INT NOT NULL DEFAULT 0,
    `soBanGhiLoi` INT NOT NULL DEFAULT 0,
    `trangThaiBatch` VARCHAR(30) NOT NULL DEFAULT 'NHAP' COMMENT 'NHAP | CHO_DUYET | DA_AP_DUNG_MOT_PHAN | HOAN_TAT | HUY',
    `maNhanSuTao` VARCHAR(100) NULL,
    `maNhanSuDuyet` VARCHAR(100) NULL,
    `appliedAt` DATETIME NULL,
    `ghiChu` TEXT NULL,
    `createdAt` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updatedAt` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_af_batch_ma` (`maBatch`),
    KEY `idx_af_batch_checksum` (`checksumSha256`),
    KEY `idx_af_batch_nguon_status` (`nguonDuLieu`, `trangThaiBatch`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6. Staging Items cho Auto-Fill
CREATE TABLE IF NOT EXISTS `AutoFillImportItem` (
    `id` INT NOT NULL AUTO_INCREMENT,
    `idBatch` INT NOT NULL,
    `dongSo` INT NULL,
    `soDon` VARCHAR(100) NULL,
    `soBang` VARCHAR(100) NULL,
    `soCongVan` VARCHAR(100) NULL,
    `maHoSoTTHC` VARCHAR(100) NULL,
    `maThamChieuToKhai` VARCHAR(150) NULL,
    `maDonDangKyMatched` VARCHAR(255) NULL,
    `idGCNMatched` INT NULL,
    `hanhDongDuKien` VARCHAR(30) NOT NULL DEFAULT 'CHUA_XAC_DINH' COMMENT 'TAO_MOI | CAP_NHAT_BO_SUNG | GHI_DE_CO_CHON_LOC | BO_QUA',
    `trangThaiDoiSoat` VARCHAR(30) NOT NULL DEFAULT 'CHO_DUYET' COMMENT 'CHO_DUYET | CAN_TRA_SOAT | DA_DUYET | DA_AP_DUNG | TU_CHOI | LOI',
    `luuYTraSoat` TEXT NULL,
    `rawExtractedJson` JSON NULL,
    `normalizedPayloadJson` JSON NULL,
    `diffJson` JSON NULL,
    `loiChiTiet` TEXT NULL,
    `appliedAt` DATETIME NULL,
    `appliedBy` VARCHAR(100) NULL,
    `createdAt` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updatedAt` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    KEY `idx_af_item_batch_status` (`idBatch`, `trangThaiDoiSoat`),
    KEY `idx_af_item_sodon` (`soDon`),
    KEY `idx_af_item_sobang` (`soBang`),
    KEY `idx_af_item_madon` (`maDonDangKyMatched`),
    CONSTRAINT `fk_af_item_batch` FOREIGN KEY (`idBatch`) REFERENCES `AutoFillImportBatch` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- =============================================================================
-- PHẦN 1B: NÂNG CẤP CÁC BẢNG HIỆN CÓ
-- =============================================================================

-- 1. Bảng DonDangKyNhanHieu
ALTER TABLE `DonDangKyNhanHieu`
    ADD COLUMN `idDaiDienSHTT` INT NULL;
ALTER TABLE `DonDangKyNhanHieu`
    ADD COLUMN `maHoSoTTHC` VARCHAR(100) NULL COMMENT 'Mã hồ sơ TTHC eFiling (VD: 000.00.19.G06-261105-0934)';
ALTER TABLE `DonDangKyNhanHieu`
    ADD COLUMN `maThamChieuToKhai` VARCHAR(150) NULL COMMENT 'Mã tham chiếu in trên tờ khai (tách biệt với Matter No nội bộ)';
ALTER TABLE `DonDangKyNhanHieu`
    ADD COLUMN `kenhNopDon` VARCHAR(30) NOT NULL DEFAULT 'QUOC_GIA' COMMENT 'QUOC_GIA | MADRID';
ALTER TABLE `DonDangKyNhanHieu`
    ADD COLUMN `soDangKyQuocTe` VARCHAR(100) NULL COMMENT 'Số đăng ký quốc tế nếu là đơn Madrid chỉ định VN';
ALTER TABLE `DonDangKyNhanHieu`
    ADD COLUMN `loaiNhanHieu` VARCHAR(40) NOT NULL DEFAULT 'THONG_THUONG' COMMENT 'THONG_THUONG | TAP_THE | CHUNG_NHAN | LIEN_KET | BA_CHIEU | AM_THANH';
ALTER TABLE `DonDangKyNhanHieu`
    ADD COLUMN `loaiDauHieu` VARCHAR(50) NULL COMMENT 'CHU | HINH | KET_HOP | MAU_SAC | BA_CHIEU | AM_THANH';
ALTER TABLE `DonDangKyNhanHieu`
    ADD COLUMN `mauSacYeuCauBaoHo` VARCHAR(255) NULL;
ALTER TABLE `DonDangKyNhanHieu`
    ADD COLUMN `moTaNhanHieu` TEXT NULL COMMENT 'Mô tả nhãn hiệu riêng trên đơn (tránh xung đột khi dùng chung NhanHieu)';
ALTER TABLE `DonDangKyNhanHieu`
    ADD COLUMN `tuyenBoLoaiTruBaoHo` TEXT NULL COMMENT 'Yếu tố loại trừ / Disclaimer';
ALTER TABLE `DonDangKyNhanHieu`
    ADD COLUMN `phienAm` TEXT NULL;
ALTER TABLE `DonDangKyNhanHieu`
    ADD COLUMN `dichNghia` TEXT NULL;
ALTER TABLE `DonDangKyNhanHieu`
    ADD COLUMN `maPhanLoaiVienna` VARCHAR(255) NULL COMMENT 'Mã phân loại hình Vienna - INID (531)';
ALTER TABLE `DonDangKyNhanHieu`
    ADD COLUMN `coQuyenUuTien` TINYINT(1) NOT NULL DEFAULT 0;
ALTER TABLE `DonDangKyNhanHieu`
    ADD COLUMN `tongLePhiToKhai` DECIMAL(15,2) NULL COMMENT 'Tổng phí/lệ phí khai trên tờ khai (không thay biên lai)';
ALTER TABLE `DonDangKyNhanHieu`
    ADD COLUMN `ngayKyToKhai` DATE NULL COMMENT 'Ngày ghi ở phần cam kết trên tờ khai (khác ngày nộp đơn)';
ALTER TABLE `DonDangKyNhanHieu`
    ADD COLUMN `trangThaiBanGocGUQ` VARCHAR(40) NULL COMMENT 'BAN_GOC_KEM_THEO | BAN_SAO_NOP_GOC_SAU | BAN_GOC_THEO_DON_KHAC | DA_NOP_BO_SUNG_GOC | KHONG_CO';
ALTER TABLE `DonDangKyNhanHieu`
    ADD COLUMN `hanNopBanGocGUQ` DATE NULL;
ALTER TABLE `DonDangKyNhanHieu`
    ADD COLUMN `ngayNopBanGocGUQ` DATE NULL;
ALTER TABLE `DonDangKyNhanHieu`
    ADD COLUMN `soQuyetDinhChapNhanHopLe` VARCHAR(100) NULL COMMENT 'Số QĐ chấp nhận đơn hợp lệ';
ALTER TABLE `DonDangKyNhanHieu`
    ADD COLUMN `soCongBaoDon` VARCHAR(50) NULL COMMENT 'Số tập Công báo A (Công bố đơn)';
ALTER TABLE `DonDangKyNhanHieu`
    ADD COLUMN `soThongBaoCapBang` VARCHAR(100) NULL COMMENT 'Số thông báo dự định cấp văn bằng';

ALTER TABLE `DonDangKyNhanHieu`
    ADD CONSTRAINT `fk_ddk_daidien_shtt` FOREIGN KEY (`idDaiDienSHTT`) REFERENCES `DaiDienSHTT` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- Ghi chú: Index trên (soDon, daXoa, donGoc) đã được tạo bởi 20261206_add_index_soDon_DonDangKyNhanHieu.sql với tên idx_don_dk_vn_sodon_active
CREATE INDEX `idx_ddk_mahosotthc` ON `DonDangKyNhanHieu` (`maHoSoTTHC`);
CREATE INDEX `idx_ddk_daidien` ON `DonDangKyNhanHieu` (`idDaiDienSHTT`);
CREATE INDEX `idx_ddk_socongbao` ON `DonDangKyNhanHieu` (`soCongBaoDon`);

-- 2. Bảng NhanHieu
ALTER TABLE `NhanHieu`
    MODIFY COLUMN `tenNhanHieu` VARCHAR(500) NULL;
ALTER TABLE `NhanHieu`
    MODIFY COLUMN `moTa` TEXT NULL;
ALTER TABLE `NhanHieu`
    ADD COLUMN `phanChuNhanHieu` VARCHAR(500) NULL;
ALTER TABLE `NhanHieu`
    ADD COLUMN `laNhanHinhThuanTuy` TINYINT(1) NOT NULL DEFAULT 0;

-- 3. Bảng KhachHangCuoi
ALTER TABLE `KhachHangCuoi`
    MODIFY COLUMN `tenKhachHang` VARCHAR(500) NOT NULL;
ALTER TABLE `KhachHangCuoi`
    MODIFY COLUMN `diaChi` TEXT NULL;
ALTER TABLE `KhachHangCuoi`
    ADD COLUMN `maQuocTich` VARCHAR(20) NULL;
ALTER TABLE `KhachHangCuoi`
    ADD COLUMN `loaiKhachHang` VARCHAR(30) NULL COMMENT 'TO_CHUC | CA_NHAN';
ALTER TABLE `KhachHangCuoi`
    ADD COLUMN `maSoThue` VARCHAR(50) NULL;
ALTER TABLE `KhachHangCuoi`
    ADD COLUMN `email` VARCHAR(255) NULL;

CREATE INDEX `idx_kh_masothue` ON `KhachHangCuoi` (`maSoThue`);

-- 4. Bảng DonDK_SPDV
ALTER TABLE `DonDK_SPDV`
    ADD COLUMN `danhMucChiTietSPDV` TEXT NULL;
ALTER TABLE `DonDK_SPDV`
    ADD COLUMN `danhMucSPDV_EN` TEXT NULL;
ALTER TABLE `DonDK_SPDV`
    ADD COLUMN `soLuongSPDV` INT NULL COMMENT 'Số mặt hàng/dịch vụ khai theo nhóm (phục vụ đối soát phụ phí từ item thứ 7)';

DELETE t1 FROM `DonDK_SPDV` t1
INNER JOIN `DonDK_SPDV` t2
    ON t1.`maDonDangKy` = t2.`maDonDangKy`
   AND t1.`maSPDV` = t2.`maSPDV`
   AND (
       t1.`updatedAt` < t2.`updatedAt`
       OR (t1.`updatedAt` = t2.`updatedAt` AND t1.`id` < t2.`id`)
   );

CREATE UNIQUE INDEX `uq_dondk_spdv_don_ma` ON `DonDK_SPDV` (`maDonDangKy`, `maSPDV`);

-- 5. Bảng TaiLieu
ALTER TABLE `TaiLieu`
    ADD COLUMN `maLoaiTaiLieu` VARCHAR(50) NULL;
ALTER TABLE `TaiLieu`
    ADD COLUMN `loaiBanNop` VARCHAR(30) NULL COMMENT 'BAN_GOC | BAN_SAO | NOP_SAU | CHUA_NOP';
ALTER TABLE `TaiLieu`
    ADD COLUMN `soTrang` INT NULL;
ALTER TABLE `TaiLieu`
    ADD COLUMN `hanNopBanGoc` DATE NULL;
ALTER TABLE `TaiLieu`
    ADD COLUMN `ngayNopBanGoc` DATE NULL;

-- 6. Bảng LichSuThamDinh
ALTER TABLE `LichSuThamDinh`
    ADD COLUMN `soCongVan` VARCHAR(100) NULL COMMENT 'Số công văn thông báo của Cục SHTT (chống trùng khi import lại)';
ALTER TABLE `LichSuThamDinh`
    ADD COLUMN `ngayCongVan` DATE NULL COMMENT 'Ngày ký công văn trên văn bản Cục';
ALTER TABLE `LichSuThamDinh`
    ADD COLUMN `soQuyetDinhTuChoi` VARCHAR(100) NULL;
ALTER TABLE `LichSuThamDinh`
    ADD COLUMN `ngayQuyetDinhTuChoi` DATE NULL;
ALTER TABLE `LichSuThamDinh`
    ADD COLUMN `loaiThongBao` VARCHAR(50) NULL COMMENT 'THONG_BAO_HINH_THUC | TU_CHOI_NOI_DUNG | QUYET_DINH_TU_CHOI | KHAC';
ALTER TABLE `LichSuThamDinh`
    ADD COLUMN `lyDoTuChoi` VARCHAR(100) NULL;
ALTER TABLE `LichSuThamDinh`
    ADD COLUMN `noiDungTomTat` TEXT NULL;
ALTER TABLE `LichSuThamDinh`
    ADD COLUMN `tenFileCongVan` VARCHAR(255) NULL;
ALTER TABLE `LichSuThamDinh`
    ADD COLUMN `linkFileCongVan` VARCHAR(500) NULL;
ALTER TABLE `LichSuThamDinh`
    ADD COLUMN `soCongVanTraLoi` VARCHAR(100) NULL;
ALTER TABLE `LichSuThamDinh`
    ADD COLUMN `tenFileTraLoi` VARCHAR(255) NULL;
ALTER TABLE `LichSuThamDinh`
    ADD COLUMN `linkFileTraLoi` VARCHAR(500) NULL;

CREATE INDEX `idx_lstd_don_socv` ON `LichSuThamDinh` (`maDonDangKy`, `soCongVan`);

-- 7. Bảng gcn_nh (Văn bằng VN)
ALTER TABLE `gcn_nh`
    ADD COLUMN `idDaiDienSHTT` INT NULL;
ALTER TABLE `gcn_nh`
    ADD COLUMN `soCongBao` VARCHAR(50) NULL COMMENT 'Số tập Công báo B (Công bố văn bằng)';
ALTER TABLE `gcn_nh`
    ADD COLUMN `ngayCongBo` DATE NULL COMMENT 'Ngày Công báo B';
ALTER TABLE `gcn_nh`
    ADD COLUMN `ngayQuyetDinhCapBang` DATE NULL;
ALTER TABLE `gcn_nh`
    ADD COLUMN `kenhNopDon` VARCHAR(30) NOT NULL DEFAULT 'QUOC_GIA';
ALTER TABLE `gcn_nh`
    ADD COLUMN `soDangKyQuocTe` VARCHAR(100) NULL;
ALTER TABLE `gcn_nh`
    ADD COLUMN `loaiNhanHieu` VARCHAR(40) NULL;
ALTER TABLE `gcn_nh`
    ADD COLUMN `moTaNhanHieu` TEXT NULL;
ALTER TABLE `gcn_nh`
    ADD COLUMN `tuyenBoLoaiTruBaoHo` TEXT NULL;
ALTER TABLE `gcn_nh`
    ADD COLUMN `maPhanLoaiVienna` VARCHAR(255) NULL;
ALTER TABLE `gcn_nh`
    ADD COLUMN `thongTinQuyenUuTien` JSON NULL;

ALTER TABLE `gcn_nh`
    ADD CONSTRAINT `fk_gcn_vn_daidien_shtt` FOREIGN KEY (`idDaiDienSHTT`) REFERENCES `DaiDienSHTT` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX `idx_gcn_vn_sodon_active` ON `gcn_nh` (`soDon`, `daXoa`, `bangGoc`);

-- 8. Đồng bộ maHoSoTTHC cho 3 bảng tờ khai đơn VN
ALTER TABLE `DonSuaDoi_NH_VN`
    ADD COLUMN `maHoSoTTHC` VARCHAR(100) NULL;
ALTER TABLE `DonCQSH_VN`
    ADD COLUMN `maHoSoTTHC` VARCHAR(100) NULL;
ALTER TABLE `DonTachNH_VN`
    ADD COLUMN `maHoSoTTHC` VARCHAR(100) NULL;

-- =============================================================================
-- PHẦN 1C: BACKFILL TƯƠNG THÍCH NGƯỢC 100%
-- =============================================================================

-- 1a. Map các bản ghi có daiDienSHTT chứa 'IPAC' về bản ghi IPAC mặc định
UPDATE `DonDangKyNhanHieu` d
INNER JOIN `DaiDienSHTT` dd ON dd.`maSoDaiDien` = '261' AND dd.`maQuocGia` = 'VN'
SET d.`idDaiDienSHTT` = dd.`id`
WHERE d.`idDaiDienSHTT` IS NULL
  AND d.`daiDienSHTT` IS NOT NULL
  AND UPPER(CONVERT(TRIM(d.`daiDienSHTT`) USING utf8mb4)) LIKE '%IPAC%';

UPDATE `gcn_nh` g
INNER JOIN `DaiDienSHTT` dd ON dd.`maSoDaiDien` = '261' AND dd.`maQuocGia` = 'VN'
SET g.`idDaiDienSHTT` = dd.`id`
WHERE g.`idDaiDienSHTT` IS NULL
  AND g.`daiDienSHTT` IS NOT NULL
  AND UPPER(CONVERT(TRIM(g.`daiDienSHTT`) USING utf8mb4)) LIKE '%IPAC%';

-- 1b. Seed các tên đại diện khác (chưa có trong DaiDienSHTT) từ DonDangKyNhanHieu và gcn_nh
INSERT INTO `DaiDienSHTT` (`tenDaiDien`, `maQuocGia`, `laMacDinh`)
SELECT src.`tenDaiDien`, 'VN', 0
FROM (
    SELECT DISTINCT CONVERT(TRIM(`daiDienSHTT`) USING utf8mb4) COLLATE utf8mb4_unicode_ci AS `tenDaiDien`
    FROM `DonDangKyNhanHieu`
    WHERE `idDaiDienSHTT` IS NULL
      AND `daiDienSHTT` IS NOT NULL
      AND TRIM(`daiDienSHTT`) <> ''
    UNION
    SELECT DISTINCT CONVERT(TRIM(`daiDienSHTT`) USING utf8mb4) COLLATE utf8mb4_unicode_ci AS `tenDaiDien`
    FROM `gcn_nh`
    WHERE `idDaiDienSHTT` IS NULL
      AND `daiDienSHTT` IS NOT NULL
      AND TRIM(`daiDienSHTT`) <> ''
) AS src
WHERE NOT EXISTS (
    SELECT 1 FROM `DaiDienSHTT` dd WHERE dd.`tenDaiDien` = src.`tenDaiDien`
);

-- 1c. Gán idDaiDienSHTT cho các dòng còn lại theo exact match tenDaiDien
UPDATE `DonDangKyNhanHieu` d
INNER JOIN `DaiDienSHTT` dd
    ON CONVERT(TRIM(d.`daiDienSHTT`) USING utf8mb4) COLLATE utf8mb4_unicode_ci = dd.`tenDaiDien`
SET d.`idDaiDienSHTT` = dd.`id`
WHERE d.`idDaiDienSHTT` IS NULL
  AND d.`daiDienSHTT` IS NOT NULL
  AND TRIM(d.`daiDienSHTT`) <> '';

UPDATE `gcn_nh` g
INNER JOIN `DaiDienSHTT` dd
    ON CONVERT(TRIM(g.`daiDienSHTT`) USING utf8mb4) COLLATE utf8mb4_unicode_ci = dd.`tenDaiDien`
SET g.`idDaiDienSHTT` = dd.`id`
WHERE g.`idDaiDienSHTT` IS NULL
  AND g.`daiDienSHTT` IS NOT NULL
  AND TRIM(g.`daiDienSHTT`) <> '';

-- 2. Backfill DonDangKy_ChuDon (Chủ đơn chính thuTu = 1) từ DonDangKyNhanHieu + KhachHangCuoi
INSERT INTO `DonDangKy_ChuDon` (
    `maDonDangKy`,
    `idKhachHang`,
    `thuTu`,
    `laChuDonChinh`,
    `tenChuDonTrenDon`,
    `diaChiTrenDon`,
    `maQuocGiaTrenDon`
)
SELECT
    d.`maDonDangKy`,
    d.`idKhachHang`,
    1,
    1,
    kh.`tenKhachHang`,
    kh.`diaChi`,
    kh.`maQuocGia`
FROM `DonDangKyNhanHieu` d
INNER JOIN `KhachHangCuoi` kh ON kh.`id` = d.`idKhachHang`
WHERE d.`idKhachHang` IS NOT NULL
  AND NOT EXISTS (
      SELECT 1
      FROM `DonDangKy_ChuDon` cd
      WHERE cd.`maDonDangKy` = d.`maDonDangKy` AND cd.`thuTu` = 1
  );

-- 3. Backfill trangThaiBanGocGUQ trên DonDangKyNhanHieu
UPDATE `DonDangKyNhanHieu`
SET `trangThaiBanGocGUQ` = 'BAN_GOC_KEM_THEO'
WHERE `trangThaiBanGocGUQ` IS NULL
  AND `giayUyQuyenGoc` = 1;

UPDATE `DonDangKyNhanHieu`
SET `trangThaiBanGocGUQ` = 'BAN_GOC_THEO_DON_KHAC'
WHERE `trangThaiBanGocGUQ` IS NULL
  AND `giayUyQuyenGoc` = 0
  AND `maUyQuyen` IS NOT NULL
  AND TRIM(`maUyQuyen`) <> '';

UPDATE `DonDangKyNhanHieu`
SET `trangThaiBanGocGUQ` = 'BAN_SAO_NOP_GOC_SAU'
WHERE `trangThaiBanGocGUQ` IS NULL
  AND `giayUyQuyenGoc` = 0
  AND (`maUyQuyen` IS NULL OR TRIM(`maUyQuyen`) = '');

-- 4. Backfill NhanHieu.phanChuNhanHieu
UPDATE `NhanHieu`
SET `phanChuNhanHieu` = `tenNhanHieu`
WHERE `phanChuNhanHieu` IS NULL
  AND `tenNhanHieu` IS NOT NULL
  AND TRIM(`tenNhanHieu`) <> '';

-- =============================================================================
-- PHẦN 1D: DỌN CỘT THỪA NHÓM 1 (ĐÃ PRE-CHECK 0 DỮ LIỆU)
-- Lưu ý: KHÔNG DROP DonDangKyNhanHieu.hanExcel vì kết quả pre-check trên DB thực tế
--        có 122/685 dòng đang chứa dữ liệu thật và còn tham chiếu trong uploadController.js.
-- =============================================================================

ALTER TABLE `gcn_nh` DROP COLUMN `performedBy`;
ALTER TABLE `GCN_NH_KH` DROP COLUMN `performedBy`;
ALTER TABLE `VuViec` DROP COLUMN `maDebitNote`;

-- =============================================================================
-- ROLLBACK (Chạy thủ công theo thứ tự ngược lại khi cần hoàn tác)
-- =============================================================================
-- -- Khôi phục cột Nhóm 1 đã xóa:
-- ALTER TABLE `VuViec` ADD COLUMN `maDebitNote` DATE NULL;
-- ALTER TABLE `GCN_NH_KH` ADD COLUMN `performedBy` INT NULL;
-- ALTER TABLE `gcn_nh` ADD COLUMN `performedBy` INT NULL;
--
-- -- Gỡ maHoSoTTHC ở 3 bảng tờ khai VN:
-- ALTER TABLE `DonTachNH_VN` DROP COLUMN `maHoSoTTHC`;
-- ALTER TABLE `DonCQSH_VN` DROP COLUMN `maHoSoTTHC`;
-- ALTER TABLE `DonSuaDoi_NH_VN` DROP COLUMN `maHoSoTTHC`;
--
-- -- Gỡ nâng cấp bảng gcn_nh:
-- DROP INDEX `idx_gcn_vn_sodon_active` ON `gcn_nh`;
-- ALTER TABLE `gcn_nh` DROP FOREIGN KEY `fk_gcn_vn_daidien_shtt`;
-- ALTER TABLE `gcn_nh` DROP COLUMN `thongTinQuyenUuTien`;
-- ALTER TABLE `gcn_nh` DROP COLUMN `maPhanLoaiVienna`;
-- ALTER TABLE `gcn_nh` DROP COLUMN `tuyenBoLoaiTruBaoHo`;
-- ALTER TABLE `gcn_nh` DROP COLUMN `moTaNhanHieu`;
-- ALTER TABLE `gcn_nh` DROP COLUMN `loaiNhanHieu`;
-- ALTER TABLE `gcn_nh` DROP COLUMN `soDangKyQuocTe`;
-- ALTER TABLE `gcn_nh` DROP COLUMN `kenhNopDon`;
-- ALTER TABLE `gcn_nh` DROP COLUMN `ngayQuyetDinhCapBang`;
-- ALTER TABLE `gcn_nh` DROP COLUMN `ngayCongBo`;
-- ALTER TABLE `gcn_nh` DROP COLUMN `soCongBao`;
-- ALTER TABLE `gcn_nh` DROP COLUMN `idDaiDienSHTT`;
--
-- -- Gỡ nâng cấp bảng LichSuThamDinh:
-- DROP INDEX `idx_lstd_don_socv` ON `LichSuThamDinh`;
-- ALTER TABLE `LichSuThamDinh` DROP COLUMN `linkFileTraLoi`;
-- ALTER TABLE `LichSuThamDinh` DROP COLUMN `tenFileTraLoi`;
-- ALTER TABLE `LichSuThamDinh` DROP COLUMN `soCongVanTraLoi`;
-- ALTER TABLE `LichSuThamDinh` DROP COLUMN `linkFileCongVan`;
-- ALTER TABLE `LichSuThamDinh` DROP COLUMN `tenFileCongVan`;
-- ALTER TABLE `LichSuThamDinh` DROP COLUMN `noiDungTomTat`;
-- ALTER TABLE `LichSuThamDinh` DROP COLUMN `lyDoTuChoi`;
-- ALTER TABLE `LichSuThamDinh` DROP COLUMN `loaiThongBao`;
-- ALTER TABLE `LichSuThamDinh` DROP COLUMN `ngayQuyetDinhTuChoi`;
-- ALTER TABLE `LichSuThamDinh` DROP COLUMN `soQuyetDinhTuChoi`;
-- ALTER TABLE `LichSuThamDinh` DROP COLUMN `ngayCongVan`;
-- ALTER TABLE `LichSuThamDinh` DROP COLUMN `soCongVan`;
--
-- -- Gỡ nâng cấp bảng TaiLieu:
-- ALTER TABLE `TaiLieu` DROP COLUMN `ngayNopBanGoc`;
-- ALTER TABLE `TaiLieu` DROP COLUMN `hanNopBanGoc`;
-- ALTER TABLE `TaiLieu` DROP COLUMN `soTrang`;
-- ALTER TABLE `TaiLieu` DROP COLUMN `loaiBanNop`;
-- ALTER TABLE `TaiLieu` DROP COLUMN `maLoaiTaiLieu`;
--
-- -- Gỡ nâng cấp bảng DonDK_SPDV:
-- DROP INDEX `uq_dondk_spdv_don_ma` ON `DonDK_SPDV`;
-- ALTER TABLE `DonDK_SPDV` DROP COLUMN `soLuongSPDV`;
-- ALTER TABLE `DonDK_SPDV` DROP COLUMN `danhMucSPDV_EN`;
-- ALTER TABLE `DonDK_SPDV` DROP COLUMN `danhMucChiTietSPDV`;
--
-- -- Gỡ nâng cấp bảng KhachHangCuoi:
-- DROP INDEX `idx_kh_masothue` ON `KhachHangCuoi`;
-- ALTER TABLE `KhachHangCuoi` DROP COLUMN `email`;
-- ALTER TABLE `KhachHangCuoi` DROP COLUMN `maSoThue`;
-- ALTER TABLE `KhachHangCuoi` DROP COLUMN `loaiKhachHang`;
-- ALTER TABLE `KhachHangCuoi` DROP COLUMN `maQuocTich`;
-- ALTER TABLE `KhachHangCuoi` MODIFY COLUMN `diaChi` VARCHAR(255) NULL;
-- ALTER TABLE `KhachHangCuoi` MODIFY COLUMN `tenKhachHang` VARCHAR(255) NOT NULL;
--
-- -- Gỡ nâng cấp bảng NhanHieu:
-- ALTER TABLE `NhanHieu` DROP COLUMN `laNhanHinhThuanTuy`;
-- ALTER TABLE `NhanHieu` DROP COLUMN `phanChuNhanHieu`;
-- ALTER TABLE `NhanHieu` MODIFY COLUMN `moTa` VARCHAR(255) NULL;
-- ALTER TABLE `NhanHieu` MODIFY COLUMN `tenNhanHieu` VARCHAR(255) NOT NULL;
--
-- -- Gỡ nâng cấp bảng DonDangKyNhanHieu:
-- DROP INDEX `idx_ddk_socongbao` ON `DonDangKyNhanHieu`;
-- DROP INDEX `idx_ddk_daidien` ON `DonDangKyNhanHieu`;
-- DROP INDEX `idx_ddk_mahosotthc` ON `DonDangKyNhanHieu`;
-- ALTER TABLE `DonDangKyNhanHieu` DROP FOREIGN KEY `fk_ddk_daidien_shtt`;
-- ALTER TABLE `DonDangKyNhanHieu` DROP COLUMN `soThongBaoCapBang`;
-- ALTER TABLE `DonDangKyNhanHieu` DROP COLUMN `soCongBaoDon`;
-- ALTER TABLE `DonDangKyNhanHieu` DROP COLUMN `soQuyetDinhChapNhanHopLe`;
-- ALTER TABLE `DonDangKyNhanHieu` DROP COLUMN `ngayNopBanGocGUQ`;
-- ALTER TABLE `DonDangKyNhanHieu` DROP COLUMN `hanNopBanGocGUQ`;
-- ALTER TABLE `DonDangKyNhanHieu` DROP COLUMN `trangThaiBanGocGUQ`;
-- ALTER TABLE `DonDangKyNhanHieu` DROP COLUMN `ngayKyToKhai`;
-- ALTER TABLE `DonDangKyNhanHieu` DROP COLUMN `tongLePhiToKhai`;
-- ALTER TABLE `DonDangKyNhanHieu` DROP COLUMN `coQuyenUuTien`;
-- ALTER TABLE `DonDangKyNhanHieu` DROP COLUMN `maPhanLoaiVienna`;
-- ALTER TABLE `DonDangKyNhanHieu` DROP COLUMN `dichNghia`;
-- ALTER TABLE `DonDangKyNhanHieu` DROP COLUMN `phienAm`;
-- ALTER TABLE `DonDangKyNhanHieu` DROP COLUMN `tuyenBoLoaiTruBaoHo`;
-- ALTER TABLE `DonDangKyNhanHieu` DROP COLUMN `moTaNhanHieu`;
-- ALTER TABLE `DonDangKyNhanHieu` DROP COLUMN `mauSacYeuCauBaoHo`;
-- ALTER TABLE `DonDangKyNhanHieu` DROP COLUMN `loaiDauHieu`;
-- ALTER TABLE `DonDangKyNhanHieu` DROP COLUMN `loaiNhanHieu`;
-- ALTER TABLE `DonDangKyNhanHieu` DROP COLUMN `soDangKyQuocTe`;
-- ALTER TABLE `DonDangKyNhanHieu` DROP COLUMN `kenhNopDon`;
-- ALTER TABLE `DonDangKyNhanHieu` DROP COLUMN `maThamChieuToKhai`;
-- ALTER TABLE `DonDangKyNhanHieu` DROP COLUMN `maHoSoTTHC`;
-- ALTER TABLE `DonDangKyNhanHieu` DROP COLUMN `idDaiDienSHTT`;
--
-- -- Xóa 6 bảng mới theo thứ tự phụ thuộc ngược:
-- DROP TABLE IF EXISTS `AutoFillImportItem`;
-- DROP TABLE IF EXISTS `AutoFillImportBatch`;
-- DROP TABLE IF EXISTS `DonDangKy_ChiTietPhi`;
-- DROP TABLE IF EXISTS `DonDangKy_QuyenUuTien`;
-- DROP TABLE IF EXISTS `DonDangKy_ChuDon`;
-- DROP TABLE IF EXISTS `DaiDienSHTT`;
