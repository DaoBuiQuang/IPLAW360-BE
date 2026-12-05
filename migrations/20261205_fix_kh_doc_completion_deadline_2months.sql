-- Migration: Chuẩn hóa deadline hoàn thành tài liệu bắt buộc đơn Campuchia = ngayNopDon + 2 tháng
-- Date: 2026-12-05
-- Runner: scripts/migrate.js (chỉ tác động lên DonDangKyNhanHieu_KH; không chạm bảng VN)

-- Kiểm tra trước số lượng bản ghi bị ảnh hưởng (chạy thủ công nếu cần đối soát):
-- SELECT COUNT(*) AS total_need_fix_du_kien
-- FROM `DonDangKyNhanHieu_KH`
-- WHERE `ngayNopDon` IS NOT NULL
--   AND `ngayHoanThanhHoSoTaiLieu` IS NULL
--   AND (`ngayHoanThanhHoSoTaiLieu_DuKien` IS NULL OR `ngayHoanThanhHoSoTaiLieu_DuKien` <> DATE_ADD(`ngayNopDon`, INTERVAL 2 MONTH));
--
-- SELECT COUNT(*) AS total_need_sync_han_xu_ly
-- FROM `DonDangKyNhanHieu_KH`
-- WHERE `ngayNopDon` IS NOT NULL
--   AND `ngayHoanThanhHoSoTaiLieu` IS NULL
--   AND (`trangThaiDon` IN ('Hoàn thành hồ sơ tài liệu', 'Đã nộp đơn') OR `trangThaiHoSoKH` = 'DA_NOP_DON')
--   AND (`trangThaiDon` IS NULL OR `trangThaiDon` <> 'Thẩm định')
--   AND (`hanXuLy` IS NULL OR `hanXuLy` <> DATE_ADD(`ngayNopDon`, INTERVAL 2 MONTH));

UPDATE `DonDangKyNhanHieu_KH`
SET `ngayHoanThanhHoSoTaiLieu_DuKien` = DATE_ADD(`ngayNopDon`, INTERVAL 2 MONTH)
WHERE `ngayNopDon` IS NOT NULL
  AND `ngayHoanThanhHoSoTaiLieu` IS NULL
  AND (
      `ngayHoanThanhHoSoTaiLieu_DuKien` IS NULL
      OR `ngayHoanThanhHoSoTaiLieu_DuKien` <> DATE_ADD(`ngayNopDon`, INTERVAL 2 MONTH)
  );

UPDATE `DonDangKyNhanHieu_KH`
SET `hanXuLy` = DATE_ADD(`ngayNopDon`, INTERVAL 2 MONTH)
WHERE `ngayNopDon` IS NOT NULL
  AND `ngayHoanThanhHoSoTaiLieu` IS NULL
  AND (
      `trangThaiDon` IN ('Hoàn thành hồ sơ tài liệu', 'Đã nộp đơn')
      OR `trangThaiHoSoKH` = 'DA_NOP_DON'
  )
  AND (`trangThaiDon` IS NULL OR `trangThaiDon` <> 'Thẩm định')
  AND (
      `hanXuLy` IS NULL
      OR `hanXuLy` <> DATE_ADD(`ngayNopDon`, INTERVAL 2 MONTH)
  );
