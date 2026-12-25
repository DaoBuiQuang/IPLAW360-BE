-- Migration: Chuẩn hóa nghiệp vụ Nhãn hiệu Campuchia (KH)
-- Date: 2026-12-25
-- Runner: scripts/migrate.js (mỗi ALTER TABLE độc lập, tên bảng/cột bọc backtick, an toàn khi chạy lại)

-- =============================================================================
-- 1. Thêm cột soNgayGiaHan vào bảng LichSuGiaHan_KH
-- =============================================================================
ALTER TABLE `LichSuGiaHan_KH` ADD COLUMN `soNgayGiaHan` INT NULL COMMENT 'Số ngày gia hạn của từng lần gia hạn trả lời TB từ chối';

-- =============================================================================
-- 2. Đổi default GCN_NH_KH.laVanBangDienTu sang 0 và chuẩn hóa văn bằng cũ trước 2025-09-30
-- =============================================================================
ALTER TABLE `GCN_NH_KH` MODIFY COLUMN `laVanBangDienTu` TINYINT(1) NOT NULL DEFAULT 0 COMMENT '0: Văn bằng giấy, 1: Văn bằng điện tử (bắt buộc từ 30/09/2025)';

UPDATE `GCN_NH_KH`
SET `laVanBangDienTu` = 0
WHERE `ngayCapBang` IS NOT NULL
  AND `ngayCapBang` < '2025-09-30'
  AND (`fileVanBangDienTu` IS NULL OR TRIM(`fileVanBangDienTu`) = '')
  AND (`maXacThucDienTu` IS NULL OR TRIM(`maXacThucDienTu`) = '')
  AND (`thongTinChuKySo` IS NULL OR TRIM(`thongTinChuKySo`) = '');

-- =============================================================================
-- 3. Backfill DonDangKyNhanHieu_KH.hanTraLoi cho đơn chưa đóng / chưa cấp bằng / chưa đạt thẩm định
-- =============================================================================
UPDATE `DonDangKyNhanHieu_KH` d
INNER JOIN (
    SELECT ls1.`id`, ls1.`maDonDangKy`, ls1.`hanTraLoiGiaHan`, ls1.`hanTraLoi`
    FROM `LichSuThamDinh_KH` ls1
    INNER JOIN (
        SELECT `maDonDangKy`, MAX(`lanThamDinh`) AS `maxLan`
        FROM `LichSuThamDinh_KH`
        GROUP BY `maDonDangKy`
    ) m_lan ON ls1.`maDonDangKy` = m_lan.`maDonDangKy` AND ls1.`lanThamDinh` = m_lan.`maxLan`
    INNER JOIN (
        SELECT `maDonDangKy`, `lanThamDinh`, MAX(`id`) AS `maxId`
        FROM `LichSuThamDinh_KH`
        GROUP BY `maDonDangKy`, `lanThamDinh`
    ) m_id ON ls1.`maDonDangKy` = m_id.`maDonDangKy` AND ls1.`lanThamDinh` = m_id.`lanThamDinh` AND ls1.`id` = m_id.`maxId`
    WHERE ls1.`ngayTraLoiThongBaoTuChoi` IS NULL
) latest_ls ON latest_ls.`maDonDangKy` = d.`maDonDangKy`
LEFT JOIN (
    SELECT gh1.`idLichSuThamDinh`, gh1.`hanTraLoiGiaHan`
    FROM `LichSuGiaHan_KH` gh1
    INNER JOIN (
        SELECT `idLichSuThamDinh`, MAX(COALESCE(`lanGiaHan`, 0)) AS `maxLanGH`
        FROM `LichSuGiaHan_KH`
        GROUP BY `idLichSuThamDinh`
    ) m_gh_lan ON gh1.`idLichSuThamDinh` = m_gh_lan.`idLichSuThamDinh` AND COALESCE(gh1.`lanGiaHan`, 0) = m_gh_lan.`maxLanGH`
    INNER JOIN (
        SELECT `idLichSuThamDinh`, COALESCE(`lanGiaHan`, 0) AS `lanKey`, MAX(`id`) AS `maxGhId`
        FROM `LichSuGiaHan_KH`
        GROUP BY `idLichSuThamDinh`, COALESCE(`lanGiaHan`, 0)
    ) m_gh_id ON gh1.`idLichSuThamDinh` = m_gh_id.`idLichSuThamDinh` AND COALESCE(gh1.`lanGiaHan`, 0) = m_gh_id.`lanKey` AND gh1.`id` = m_gh_id.`maxGhId`
) latest_gh ON latest_gh.`idLichSuThamDinh` = latest_ls.`id`
SET d.`hanTraLoi` = COALESCE(latest_gh.`hanTraLoiGiaHan`, latest_ls.`hanTraLoiGiaHan`, latest_ls.`hanTraLoi`)
WHERE (d.`trangThaiVuViec` IS NULL OR d.`trangThaiVuViec` <> '5')
  AND (d.`soBang` IS NULL OR TRIM(d.`soBang`) = '')
  AND d.`idGCN_NH` IS NULL
  AND d.`ngayKQThamDinh` IS NULL
  AND COALESCE(latest_gh.`hanTraLoiGiaHan`, latest_ls.`hanTraLoiGiaHan`, latest_ls.`hanTraLoi`) IS NOT NULL
  AND (
      d.`hanTraLoi` IS NULL
      OR d.`hanTraLoi` <> COALESCE(latest_gh.`hanTraLoiGiaHan`, latest_ls.`hanTraLoiGiaHan`, latest_ls.`hanTraLoi`)
  );
