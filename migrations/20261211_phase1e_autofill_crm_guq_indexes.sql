-- ============================================================================
-- PHASE 1E: Bổ sung Index phục vụ đối chiếu nhanh CRM & Giấy ủy quyền khi AutoFill
-- Tuân thủ parser của scripts/migrate.js (mỗi lệnh độc lập kết thúc bằng ';')
-- ============================================================================

CREATE INDEX `idx_khachhangcuoi_masothue` ON `KhachHangCuoi` (`maSoThue`, `daXoa`);

CREATE INDEX `idx_giayuyquyen_kh_qg_loai` ON `GiayUyQuyen` (`idKhachHang`, `maQuocGia`, `loaiGUQ`);

CREATE INDEX `idx_giayuyquyen_sodongoc` ON `GiayUyQuyen` (`soDonGoc`);

-- ============================================================================
-- ROLLBACK (Chạy thủ công khi cần hoàn tác)
-- DROP INDEX `idx_giayuyquyen_sodongoc` ON `GiayUyQuyen`;
-- DROP INDEX `idx_giayuyquyen_kh_qg_loai` ON `GiayUyQuyen`;
-- DROP INDEX `idx_khachhangcuoi_masothue` ON `KhachHangCuoi`;
-- ============================================================================
