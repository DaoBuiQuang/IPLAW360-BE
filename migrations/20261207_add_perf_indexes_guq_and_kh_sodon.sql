-- Migration: Bổ sung các non-unique index tối ưu hiệu năng truy vấn Giấy ủy quyền và tra cứu soDon KH
-- Date: 2026-12-07

CREATE INDEX `idx_don_dk_kh_sodon_dongoc` ON `DonDangKyNhanHieu_KH` (`soDon`, `donGoc`);
CREATE INDEX `idx_guq_ngay_uy_quyen` ON `GiayUyQuyen` (`ngayUyQuyen`);
CREATE INDEX `idx_guq_so_don_goc` ON `GiayUyQuyen` (`soDonGoc`);
