-- Migration: Bổ sung cột nguoiKy và chucDanh cho bảng GiayUyQuyen
-- Date: 2026-12-07

ALTER TABLE `GiayUyQuyen` ADD COLUMN `nguoiKy` VARCHAR(255) NULL COMMENT 'Người ký giấy ủy quyền';
ALTER TABLE `GiayUyQuyen` ADD COLUMN `chucDanh` VARCHAR(255) NULL COMMENT 'Chức danh người ký giấy ủy quyền';
