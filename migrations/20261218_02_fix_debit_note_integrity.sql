-- 1. Bang DeNghiThanhToan: cho phep idKhachHang NULL, bo sung cot thieu & index
ALTER TABLE `DeNghiThanhToan`
MODIFY COLUMN `idKhachHang` INT NULL;

ALTER TABLE `DeNghiThanhToan`
ADD COLUMN `matterName` TEXT NULL COMMENT 'Ten vu viec / Matter name';

ALTER TABLE `DeNghiThanhToan`
ADD COLUMN `vatRate` DECIMAL(5,2) NOT NULL DEFAULT 5.00 COMMENT 'Thue suat VAT (%)';

ALTER TABLE `DeNghiThanhToan`
ADD COLUMN `maNhanSuCapNhap` VARCHAR(255) NULL COMMENT 'Ma nhan su tao/cap nhat';

-- Ghi chu: maHoSo (idx_dntt_maHoSo), idKhachHang, idDoiTac da co index trong DB
ALTER TABLE `DeNghiThanhToan`
ADD INDEX `idx_dntt_quocGia_updated_created` (`maQuocGia`, `updatedAt`, `createdAt`);

ALTER TABLE `DeNghiThanhToan`
ADD INDEX `idx_dntt_ngayThanhToan` (`ngayThanhToan`);

-- 2. Bang DeNghiThanhToan_VuViec: bo sung soLuong, clientsRef
ALTER TABLE `DeNghiThanhToan_VuViec`
ADD COLUMN `soLuong` INT NOT NULL DEFAULT 1 COMMENT 'So luong item';

ALTER TABLE `DeNghiThanhToan_VuViec`
ADD COLUMN `clientsRef` VARCHAR(255) NULL COMMENT 'Your Ref rieng cho tung vu viec';

-- LUU Y UNIQUE INDEX tren idVuViec:
-- Hien tai trong DB da ton tai du lieu trung lap idVuViec (idVuViec = 369 va 371 xuat hien trong nhieu DN cu),
-- nen khong tu dong tao UNIQUE INDEX hoac xoa du lieu cu trong migration tu dong.
-- Sau khi nghiep vu ra soat va xu ly cac ban ghi trung lap bang cau query ben duoi, chay lenh ALTER TABLE de khoa o cap DB:
--   SELECT idVuViec, COUNT(*) AS cnt, GROUP_CONCAT(idDeNghiThanhToan) AS dnIds FROM `DeNghiThanhToan_VuViec` GROUP BY idVuViec HAVING COUNT(*) > 1;
--   ALTER TABLE `DeNghiThanhToan_VuViec` ADD UNIQUE INDEX `uq_dntt_vuviec_idVuViec` (`idVuViec`);

-- 3. Dong bo du lieu lich su VuViec.trangThaiDebitNote & ngayDebitNote
UPDATE `VuViec` vv
INNER JOIN (
    SELECT
        dnv.idVuViec,
        MAX(COALESCE(dn.ngayXuat, DATE(dn.createdAt))) AS latestNgayDebitNote
    FROM `DeNghiThanhToan_VuViec` dnv
    INNER JOIN `DeNghiThanhToan` dn ON dn.id = dnv.idDeNghiThanhToan
    GROUP BY dnv.idVuViec
) linked ON linked.idVuViec = vv.id
SET
    vv.trangThaiDebitNote = 1,
    vv.ngayDebitNote = COALESCE(vv.ngayDebitNote, linked.latestNgayDebitNote);

UPDATE `VuViec`
SET `trangThaiDebitNote` = 0
WHERE `id` NOT IN (
    SELECT DISTINCT `idVuViec` FROM `DeNghiThanhToan_VuViec`
);
