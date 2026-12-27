-- Migration: Bổ sung các non-unique index tối ưu hiệu năng API danh sách đơn đăng ký nhãn hiệu Campuchia (/api/application_kh/list) và các API bộ lọc đi kèm
-- Date: 2026-12-27
-- Runner: src/utils/migrationRunner.js (mỗi CREATE INDEX là 1 câu lệnh độc lập, bọc backtick, tương thích IGNORABLE error 1061)
-- Lưu ý:
--   - Chỉ thêm non-unique index, tuyệt đối không sửa/xóa dữ liệu gốc.
--   - tenNhanHieu là VARCHAR(255) (VARCHAR(500) sau migration 20261211), nên dùng prefix (191) để đảm bảo an toàn độ dài key trên utf8mb4.

-- =============================================================================
-- 1. Bảng DonDangKyNhanHieu_KH
-- =============================================================================
CREATE INDEX `idx_dk_kh_ttvv_hantraloi` ON `DonDangKyNhanHieu_KH` (`trangThaiVuViec`, `hanTraLoi`);
CREATE INDEX `idx_dk_kh_ttvv_hanxuly` ON `DonDangKyNhanHieu_KH` (`trangThaiVuViec`, `hanXuLy`);
CREATE INDEX `idx_dk_kh_dongoc_updated_created` ON `DonDangKyNhanHieu_KH` (`donGoc`, `updatedAt`, `createdAt`);
CREATE INDEX `idx_dk_kh_ngaynopdon` ON `DonDangKyNhanHieu_KH` (`ngayNopDon`);
CREATE INDEX `idx_dk_kh_ht_tailieu` ON `DonDangKyNhanHieu_KH` (`ngayHoanThanhHoSoTaiLieu`);
CREATE INDEX `idx_dk_kh_loaidon` ON `DonDangKyNhanHieu_KH` (`loaiDon`);
CREATE INDEX `idx_dk_kh_trangthaidon` ON `DonDangKyNhanHieu_KH` (`trangThaiDon`);

-- =============================================================================
-- 2. Bảng TaiLieu_KH
-- =============================================================================
CREATE INDEX `idx_tailieu_kh_madon_trangthai` ON `TaiLieu_KH` (`maDonDangKy`, `trangThai`);

-- =============================================================================
-- 3. Bảng NhanHieu
-- =============================================================================
CREATE INDEX `idx_nhanhieu_updated_created` ON `NhanHieu` (`updatedAt`, `createdAt`);
CREATE INDEX `idx_nhanhieu_tennhanhieu` ON `NhanHieu` (`tenNhanHieu`(191));

-- =============================================================================
-- 4. Bảng KhachHangCuoi
-- =============================================================================
CREATE INDEX `idx_khc_daxoa_updated_created` ON `KhachHangCuoi` (`daXoa`, `updatedAt`, `createdAt`);

-- =============================================================================
-- 5. Bảng DoiTac
-- =============================================================================
CREATE INDEX `idx_doitac_updated_created` ON `DoiTac` (`updatedAt`, `createdAt`);

-- =============================================================================
-- ROLLBACK (Chạy thủ công khi cần hoàn tác)
-- DROP INDEX `idx_doitac_updated_created` ON `DoiTac`;
-- DROP INDEX `idx_khc_daxoa_updated_created` ON `KhachHangCuoi`;
-- DROP INDEX `idx_nhanhieu_tennhanhieu` ON `NhanHieu`;
-- DROP INDEX `idx_nhanhieu_updated_created` ON `NhanHieu`;
-- DROP INDEX `idx_tailieu_kh_madon_trangthai` ON `TaiLieu_KH`;
-- DROP INDEX `idx_dk_kh_trangthaidon` ON `DonDangKyNhanHieu_KH`;
-- DROP INDEX `idx_dk_kh_loaidon` ON `DonDangKyNhanHieu_KH`;
-- DROP INDEX `idx_dk_kh_ht_tailieu` ON `DonDangKyNhanHieu_KH`;
-- DROP INDEX `idx_dk_kh_ngaynopdon` ON `DonDangKyNhanHieu_KH`;
-- DROP INDEX `idx_dk_kh_dongoc_updated_created` ON `DonDangKyNhanHieu_KH`;
-- DROP INDEX `idx_dk_kh_ttvv_hanxuly` ON `DonDangKyNhanHieu_KH`;
-- DROP INDEX `idx_dk_kh_ttvv_hantraloi` ON `DonDangKyNhanHieu_KH`;
-- =============================================================================
