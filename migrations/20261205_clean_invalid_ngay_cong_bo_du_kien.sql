-- Migration: Dọn dữ liệu ngayCongBoDonDuKien bị lưu sai trên đơn đăng ký nhãn hiệu VN
-- Date: 2026-12-05
-- Mục đích:
--   Các đơn chưa có kết quả thẩm định hình thức (ngayKQThamDinhHinhThuc IS NULL)
--   và chưa công bố đơn (ngayCongBoDon IS NULL) không được phép có ngày công bố đơn dự kiến.
--   Script an toàn, có thể chạy lặp lại (idempotent) qua `npm run migrate` hoặc chạy tay trên MySQL.

-- 1. Kiểm tra số lượng bản ghi bị ảnh hưởng trước khi chạy (chạy thủ công nếu cần đối soát):
-- SELECT COUNT(*) AS total_invalid_ngay_cong_bo_du_kien
-- FROM `DonDangKyNhanHieu`
-- WHERE `ngayKQThamDinhHinhThuc` IS NULL
--   AND `ngayCongBoDon` IS NULL
--   AND `ngayCongBoDonDuKien` IS NOT NULL;

-- 2. Dọn các bản ghi có ngayCongBoDonDuKien bị lưu sai về NULL:
UPDATE `DonDangKyNhanHieu`
SET `ngayCongBoDonDuKien` = NULL
WHERE `ngayKQThamDinhHinhThuc` IS NULL
  AND `ngayCongBoDon` IS NULL
  AND `ngayCongBoDonDuKien` IS NOT NULL;

-- 3. (Tùy chọn đối soát) Kiểm tra các đơn đang ở trạng thái 'Thẩm định hình thức' có hanXuLy bị lệch với ngayKQThamDinhHinhThuc_DuKien:
-- SELECT `maDonDangKy`, `maHoSoVuViec`, `soDon`, `ngayKQThamDinhHinhThuc_DuKien`, `hanXuLy`
-- FROM `DonDangKyNhanHieu`
-- WHERE `trangThaiDon` = 'Thẩm định hình thức'
--   AND `ngayKQThamDinhHinhThuc_DuKien` IS NOT NULL
--   AND (`hanXuLy` IS NULL OR `hanXuLy` <> `ngayKQThamDinhHinhThuc_DuKien`);
