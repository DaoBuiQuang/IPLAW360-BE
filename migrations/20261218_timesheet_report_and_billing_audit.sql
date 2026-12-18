-- 1. Them cot isBillable vao bang TimeSheets
ALTER TABLE `TimeSheets`
ADD COLUMN `isBillable` TINYINT(1) NOT NULL DEFAULT 1 COMMENT '1=Co tinh phi, 0=Noi bo/Khong tinh phi';

-- 2. Bo sung Index toi uu truy van bao cao & doi chieu Billing
ALTER TABLE `DeNghiThanhToan` ADD INDEX `idx_dntt_maHoSo` (`maHoSo`);
ALTER TABLE `VuViec` ADD INDEX `idx_vuviec_maHoSo` (`maHoSo`);
ALTER TABLE `TimeSheets` ADD INDEX `idx_ts_workDate_caseCode` (`workDate`, `caseCode`);
