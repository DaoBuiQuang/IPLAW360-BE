-- Bo sung Index toi uu truy van bao cao Timesheet
ALTER TABLE `DeNghiThanhToan` ADD INDEX `idx_dntt_maHoSo` (`maHoSo`);
ALTER TABLE `VuViec` ADD INDEX `idx_vuviec_maHoSo` (`maHoSo`);
ALTER TABLE `TimeSheets` ADD INDEX `idx_ts_workDate_caseCode` (`workDate`, `caseCode`);
