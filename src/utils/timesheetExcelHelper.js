import ExcelJS from "exceljs";

const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;

const THIN_BORDER = {
    top: { style: "thin", color: { argb: "FFD1D5DB" } },
    left: { style: "thin", color: { argb: "FFD1D5DB" } },
    bottom: { style: "thin", color: { argb: "FFD1D5DB" } },
    right: { style: "thin", color: { argb: "FFD1D5DB" } },
};

const HEADER_FILL = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF009999" },
};

const HEADER_FONT = {
    name: "Calibri",
    size: 11,
    bold: true,
    color: { argb: "FFFFFFFF" },
};

const TOTAL_FILL = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FFE6F5F5" },
};

const TOTAL_FONT = {
    name: "Calibri",
    size: 11,
    bold: true,
    color: { argb: "FF0F172A" },
};

const BODY_FONT = {
    name: "Calibri",
    size: 11,
    color: { argb: "FF1E293B" },
};

/**
 * Prevent Excel Formula Injection by prefixing dangerous leading characters with `'`.
 */
export const sanitizeExcelCell = (value) => {
    if (value === null || value === undefined) return "";
    if (typeof value === "number" || typeof value === "boolean") return value;
    const str = String(value);
    if (FORMULA_PREFIX_RE.test(str)) {
        return `'${str}`;
    }
    return str;
};

export const formatTimestampForFilename = (date = new Date()) => {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const d = String(date.getDate()).padStart(2, "0");
    const hh = String(date.getHours()).padStart(2, "0");
    const mm = String(date.getMinutes()).padStart(2, "0");
    const ss = String(date.getSeconds()).padStart(2, "0");
    return `${y}${m}${d}_${hh}${mm}${ss}`;
};

export const formatDateTimeDisplay = (date = new Date()) => {
    const d = String(date.getDate()).padStart(2, "0");
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const y = date.getFullYear();
    const hh = String(date.getHours()).padStart(2, "0");
    const mm = String(date.getMinutes()).padStart(2, "0");
    const ss = String(date.getSeconds()).padStart(2, "0");
    return `${d}/${m}/${y} ${hh}:${mm}:${ss}`;
};

const applyBannerRows = (ws, colCount, title, infoLines) => {
    const titleRow = ws.addRow([sanitizeExcelCell(title)]);
    titleRow.height = 28;
    ws.mergeCells(1, 1, 1, colCount);
    const titleCell = titleRow.getCell(1);
    titleCell.font = { name: "Calibri", size: 15, bold: true, color: { argb: "FF006666" } };
    titleCell.alignment = { vertical: "middle", horizontal: "left" };

    for (const line of infoLines) {
        const infoRow = ws.addRow([sanitizeExcelCell(line)]);
        infoRow.height = 20;
        const rIdx = infoRow.number;
        ws.mergeCells(rIdx, 1, rIdx, colCount);
        const cell = infoRow.getCell(1);
        cell.font = { name: "Calibri", size: 10, italic: true, color: { argb: "FF475569" } };
        cell.alignment = { vertical: "middle", horizontal: "left" };
    }

    ws.addRow([]);
};

const populateStyledTable = (ws, columns, dataRows, totalValuesMap, { showBanner = false, title = "", infoLines = [] } = {}) => {
    ws.columns = columns.map((c) => ({ key: c.key, width: c.width || 16 }));

    if (showBanner) {
        applyBannerRows(ws, columns.length, title, infoLines);
    }

    const headerRow = ws.addRow(columns.map((c) => sanitizeExcelCell(c.header)));
    headerRow.height = 26;
    headerRow.eachCell((cell) => {
        cell.fill = HEADER_FILL;
        cell.font = HEADER_FONT;
        cell.border = THIN_BORDER;
        cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
    });

    const headerRowNumber = headerRow.number;
    ws.views = [{ state: "frozen", ySplit: headerRowNumber }];
    ws.autoFilter = {
        from: { row: headerRowNumber, column: 1 },
        to: { row: headerRowNumber, column: columns.length },
    };

    for (const rowObj of dataRows) {
        const values = columns.map((col) => {
            const raw = rowObj[col.key];
            if (col.isNumber) {
                if (raw === null || raw === undefined || raw === "") return null;
                const num = Number(raw);
                return Number.isFinite(num) ? num : null;
            }
            return sanitizeExcelCell(raw);
        });
        const row = ws.addRow(values);
        row.eachCell({ includeEmpty: true }, (cell, colIdx) => {
            const col = columns[colIdx - 1];
            cell.font = BODY_FONT;
            cell.border = THIN_BORDER;
            if (col.numFmt) {
                cell.numFmt = col.numFmt;
            }
            cell.alignment = {
                vertical: "top",
                horizontal: col.align || (col.isNumber ? "right" : "left"),
                wrapText: Boolean(col.wrapText),
            };
        });
    }

    if (totalValuesMap) {
        const totalRowValues = columns.map((col) => {
            if (Object.prototype.hasOwnProperty.call(totalValuesMap, col.key)) {
                const v = totalValuesMap[col.key];
                return typeof v === "number" ? v : sanitizeExcelCell(v);
            }
            return "";
        });
        const totalRow = ws.addRow(totalRowValues);
        totalRow.height = 24;
        totalRow.eachCell({ includeEmpty: true }, (cell, colIdx) => {
            const col = columns[colIdx - 1];
            cell.fill = TOTAL_FILL;
            cell.font = TOTAL_FONT;
            cell.border = THIN_BORDER;
            if (col.numFmt && typeof cell.value === "number") {
                cell.numFmt = col.numFmt;
            }
            cell.alignment = {
                vertical: "middle",
                horizontal: col.align || (typeof cell.value === "number" ? "right" : "left"),
            };
        });
    }
};

export const buildTimeSheetReportWorkbook = async ({ rows, matterRows, activityRows, meta }) => {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = "IPLAW360";
    workbook.created = new Date();

    const sheet1Columns = [
        { header: "STT", key: "stt", width: 7, isNumber: true, numFmt: "#,##0", align: "center" },
        { header: "Ngày làm việc", key: "workDate", width: 14, align: "center" },
        { header: "Mã nhân sự", key: "employeeCode", width: 14 },
        { header: "Họ tên", key: "employeeName", width: 22 },
        { header: "Phòng ban", key: "department", width: 18 },
        { header: "Matter (Mã hồ sơ)", key: "caseCode", width: 18 },
        { header: "Khách hàng", key: "customerName", width: 26, wrapText: true },
        { header: "Đối tác", key: "partnerName", width: 24, wrapText: true },
        { header: "Quốc gia", key: "countryName", width: 16 },
        { header: "Loại việc (Hoạt động)", key: "activity", width: 26, wrapText: true },
        { header: "Nội dung công việc", key: "description", width: 38, wrapText: true },
        { header: "Số giờ", key: "hours", width: 11, isNumber: true, numFmt: "#,##0.00" },
        { header: "% Đóng góp", key: "contributionPercentage", width: 13, isNumber: true, numFmt: "#,##0.00" },
        { header: "Đơn giá/giờ", key: "hourlyRate", width: 15, isNumber: true, numFmt: "#,##0" },
        { header: "Thành tiền", key: "totalAmount", width: 16, isNumber: true, numFmt: "#,##0" },
        { header: "Ghi chú", key: "notes", width: 28, wrapText: true },
    ];

    const totalHours = rows.reduce((sum, r) => sum + (Number(r.hours) || 0), 0);
    const totalAmount = rows.reduce((sum, r) => sum + (Number(r.totalAmount) || 0), 0);

    const ws1 = workbook.addWorksheet("Chi_tiet_cong_viec");
    populateStyledTable(
        ws1,
        sheet1Columns,
        rows,
        {
            stt: "TỔNG CỘNG",
            workDate: `${rows.length} lượt`,
            hours: totalHours,
            totalAmount,
        },
        {
            showBanner: true,
            title: "BÁO CÁO CHI TIẾT TIMESHEET",
            infoLines: [
                `Kỳ báo cáo: ${meta.periodLabel || "Tất cả"} | Điều kiện lọc: ${meta.filterSummary || "Không có"}`,
                `Người xuất: ${meta.exporter || "Hệ thống"} | Thời điểm xuất: ${meta.exportedAt || formatDateTimeDisplay()}`,
            ],
        }
    );

    const sheet2Columns = [
        { header: "STT", key: "stt", width: 7, isNumber: true, numFmt: "#,##0", align: "center" },
        { header: "Matter (Mã hồ sơ)", key: "caseCode", width: 20 },
        { header: "Khách hàng", key: "customerName", width: 26, wrapText: true },
        { header: "Đối tác", key: "partnerName", width: 24, wrapText: true },
        { header: "Quốc gia", key: "countryName", width: 16 },
        { header: "Các loại việc đã thực hiện", key: "activitiesText", width: 32, wrapText: true },
        { header: "Nhân sự tham gia", key: "employeesText", width: 28, wrapText: true },
        { header: "Số lượt", key: "recordCount", width: 11, isNumber: true, numFmt: "#,##0" },
        { header: "Tổng giờ", key: "totalHours", width: 12, isNumber: true, numFmt: "#,##0.00" },
        { header: "Tổng thành tiền", key: "totalAmount", width: 16, isNumber: true, numFmt: "#,##0" },
    ];

    const matterTotals = matterRows.reduce(
        (acc, r) => {
            acc.recordCount += Number(r.recordCount) || 0;
            acc.totalHours += Number(r.totalHours) || 0;
            acc.totalAmount += Number(r.totalAmount) || 0;
            return acc;
        },
        { recordCount: 0, totalHours: 0, totalAmount: 0 }
    );

    const ws2 = workbook.addWorksheet("Tong_hop_theo_Matter");
    populateStyledTable(ws2, sheet2Columns, matterRows, {
        stt: "TỔNG CỘNG",
        recordCount: matterTotals.recordCount,
        totalHours: matterTotals.totalHours,
        totalAmount: matterTotals.totalAmount,
    });

    const sheet3Columns = [
        { header: "STT", key: "stt", width: 7, isNumber: true, numFmt: "#,##0", align: "center" },
        { header: "Loại việc (Hoạt động)", key: "activity", width: 34, wrapText: true },
        { header: "Số lượt", key: "recordCount", width: 12, isNumber: true, numFmt: "#,##0" },
        { header: "Số Matter liên quan", key: "matterCount", width: 18, isNumber: true, numFmt: "#,##0" },
        { header: "Tổng giờ", key: "totalHours", width: 14, isNumber: true, numFmt: "#,##0.00" },
        { header: "Tổng thành tiền", key: "totalAmount", width: 18, isNumber: true, numFmt: "#,##0" },
    ];

    const activityTotals = activityRows.reduce(
        (acc, r) => {
            acc.recordCount += Number(r.recordCount) || 0;
            acc.totalHours += Number(r.totalHours) || 0;
            acc.totalAmount += Number(r.totalAmount) || 0;
            return acc;
        },
        { recordCount: 0, totalHours: 0, totalAmount: 0 }
    );

    const ws3 = workbook.addWorksheet("Tong_hop_theo_Loai_viec");
    populateStyledTable(ws3, sheet3Columns, activityRows, {
        stt: "TỔNG CỘNG",
        recordCount: activityTotals.recordCount,
        totalHours: activityTotals.totalHours,
        totalAmount: activityTotals.totalAmount,
    });

    return workbook.xlsx.writeBuffer();
};
