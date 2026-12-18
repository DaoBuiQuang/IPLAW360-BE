import { QueryTypes } from "sequelize";
import { sequelize } from "../config/db.js";
import { DeNghiThanhToan } from "../models/DeNghiThanhToanModel.js";
import { DeNghiThanhToan_VuViec } from "../models/DeNghiThanhToan_VuViecModel.js";
import { VuViec } from "../models/vuViecModel.js";

export const BILLING_STATUS = {
    UNBILLED: "UNBILLED",
    NEW_WORK_AFTER_DN: "NEW_WORK_AFTER_DN",
    DN_NO_INVOICE: "DN_NO_INVOICE",
    INVOICED_UNPAID: "INVOICED_UNPAID",
    PAID: "PAID",
};

export const BILLING_STATUS_LABELS = {
    [BILLING_STATUS.UNBILLED]: "Chưa xuất Debit Note",
    [BILLING_STATUS.NEW_WORK_AFTER_DN]: "Có việc mới sau DN gần nhất",
    [BILLING_STATUS.DN_NO_INVOICE]: "Đã xuất DN, chưa gửi hóa đơn",
    [BILLING_STATUS.INVOICED_UNPAID]: "Đã gửi HĐ, chưa thanh toán",
    [BILLING_STATUS.PAID]: "Đã thanh toán",
};

export const BILLING_STATUS_PRIORITY = {
    [BILLING_STATUS.UNBILLED]: 1,
    [BILLING_STATUS.NEW_WORK_AFTER_DN]: 2,
    [BILLING_STATUS.DN_NO_INVOICE]: 3,
    [BILLING_STATUS.INVOICED_UNPAID]: 4,
    [BILLING_STATUS.PAID]: 5,
};

export const normalizeCaseCode = (value) => String(value || "").trim().toUpperCase();

/**
 * Format Date / DATEONLY value as local YYYY-MM-DD without UTC shifting.
 */
export const formatDateYmd = (value) => {
    if (value === null || value === undefined || value === "") return null;
    if (typeof value === "string") {
        const trimmed = value.trim();
        if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
            return trimmed.slice(0, 10);
        }
        return null;
    }
    if (value instanceof Date && !Number.isNaN(value.getTime())) {
        const year = value.getFullYear();
        const month = String(value.getMonth() + 1).padStart(2, "0");
        const day = String(value.getDate()).padStart(2, "0");
        return `${year}-${month}-${day}`;
    }
    return null;
};

const roundTwo = (num) => {
    if (num === null || num === undefined || Number.isNaN(Number(num))) return 0;
    return Number(Math.round(Number(num) + "e2") + "e-2");
};

const normalizeDeptText = (text) =>
    String(text || "")
        .trim()
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/đ/g, "d");

export const isAccountingDepartment = (phongBan) => {
    const clean = normalizeDeptText(phongBan);
    if (!clean) return false;
    return clean.includes("ke toan") || clean.includes("accounting");
};

export const isAccountingRoleOrDepartment = (role, phongBan) => {
    const normalizedRole = String(role || "").trim().toLowerCase();
    return normalizedRole === "accountant" || isAccountingDepartment(phongBan);
};

let cachedTableNames = null;

const getFallbackTableName = (model, fallback) => {
    const raw = typeof model?.getTableName === "function" ? model.getTableName() : fallback;
    if (typeof raw === "string") return raw;
    if (raw && typeof raw === "object" && raw.tableName) return raw.tableName;
    return fallback;
};

const resolveActualTableNames = async () => {
    if (cachedTableNames) return cachedTableNames;

    const defaults = {
        dntt: getFallbackTableName(DeNghiThanhToan, "DeNghiThanhToan"),
        dnttVv: getFallbackTableName(DeNghiThanhToan_VuViec, "DeNghiThanhToan_VuViec"),
        vuViec: getFallbackTableName(VuViec, "VuViec"),
    };

    try {
        const rows = await sequelize.query(
            "SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND LOWER(TABLE_NAME) IN ('denghithanhtoan', 'denghithanhtoan_vuviec', 'vuviec')",
            { type: QueryTypes.SELECT }
        );
        const byLower = new Map(rows.map((r) => [String(r.TABLE_NAME).toLowerCase(), String(r.TABLE_NAME)]));
        cachedTableNames = {
            dntt: byLower.get("denghithanhtoan") || defaults.dntt,
            dnttVv: byLower.get("denghithanhtoan_vuviec") || defaults.dnttVv,
            vuViec: byLower.get("vuviec") || defaults.vuViec,
        };
    } catch {
        cachedTableNames = defaults;
    }
    return cachedTableNames;
};

/**
 * Batch fetch DeNghiThanhToan and VuViec records by caseCode list (max 2 queries, zero N+1).
 * @param {string[]} caseCodes
 * @returns {Promise<Map<string, { debitNotes: Array, vuViecs: Array }>>}
 */
export const fetchBillingDataByCaseCodes = async (caseCodes) => {
    const uniqueRawCodes = [...new Set((caseCodes || []).map((c) => String(c || "").trim()).filter(Boolean))];
    const result = new Map();
    if (uniqueRawCodes.length === 0) return result;

    const targetNormalizedSet = new Set();
    for (const code of uniqueRawCodes) {
        const norm = normalizeCaseCode(code);
        if (norm) {
            targetNormalizedSet.add(norm);
            if (!result.has(norm)) {
                result.set(norm, { debitNotes: [], vuViecs: [] });
            }
        }
    }

    const queryCodes = [...new Set([...uniqueRawCodes, ...targetNormalizedSet])];
    const tables = await resolveActualTableNames();

    const dnSql = `
        SELECT DISTINCT
            dn.id,
            dn.deBitNoteNo,
            dn.maHoSo AS dnMaHoSo,
            vv.maHoSo AS vvMaHoSo,
            DATE_FORMAT(dn.ngayXuat, '%Y-%m-%d') AS ngayXuat,
            DATE_FORMAT(dn.ngayGui, '%Y-%m-%d') AS ngayGui,
            DATE_FORMAT(dn.ngayGuiHoaDon, '%Y-%m-%d') AS ngayGuiHoaDon,
            DATE_FORMAT(dn.ngayThanhToan, '%Y-%m-%d') AS ngayThanhToan,
            DATE_FORMAT(dn.createdAt, '%Y-%m-%d') AS createdDate,
            dn.tongTienSauThue,
            dn.loaiTienTe
        FROM \`${tables.dntt}\` dn
        LEFT JOIN \`${tables.dnttVv}\` dnv ON dnv.idDeNghiThanhToan = dn.id
        LEFT JOIN \`${tables.vuViec}\` vv ON vv.id = dnv.idVuViec
        WHERE dn.maHoSo IN (:queryCodes) OR vv.maHoSo IN (:queryCodes)
    `;

    const vvSql = `
        SELECT
            id,
            maHoSo,
            tenVuViec,
            xuatBill,
            trangThaiYCTT,
            trangThaiDebitNote,
            DATE_FORMAT(ngayXuatBill, '%Y-%m-%d') AS ngayXuatBill,
            DATE_FORMAT(ngayDebitNote, '%Y-%m-%d') AS ngayDebitNote
        FROM \`${tables.vuViec}\`
        WHERE maHoSo IN (:queryCodes)
    `;

    const [dnRows, vvRows] = await Promise.all([
        sequelize.query(dnSql, { replacements: { queryCodes }, type: QueryTypes.SELECT }),
        sequelize.query(vvSql, { replacements: { queryCodes }, type: QueryTypes.SELECT }),
    ]);

    const seenDnIdsByCase = new Map();
    const attachDebitNote = (normCode, row) => {
        if (!normCode || !targetNormalizedSet.has(normCode)) return;
        let seenIds = seenDnIdsByCase.get(normCode);
        if (!seenIds) {
            seenIds = new Set();
            seenDnIdsByCase.set(normCode, seenIds);
        }
        if (seenIds.has(row.id)) return;
        seenIds.add(row.id);

        result.get(normCode).debitNotes.push({
            id: row.id,
            deBitNoteNo: row.deBitNoteNo,
            maHoSo: row.dnMaHoSo || row.vvMaHoSo || null,
            ngayXuat: formatDateYmd(row.ngayXuat),
            ngayGui: formatDateYmd(row.ngayGui),
            ngayGuiHoaDon: formatDateYmd(row.ngayGuiHoaDon),
            ngayThanhToan: formatDateYmd(row.ngayThanhToan),
            createdDate: formatDateYmd(row.createdDate),
            tongTienSauThue: row.tongTienSauThue !== null && row.tongTienSauThue !== undefined ? Number(row.tongTienSauThue) : 0,
            loaiTienTe: row.loaiTienTe || null,
        });
    };

    for (const row of dnRows) {
        attachDebitNote(normalizeCaseCode(row.dnMaHoSo), row);
        attachDebitNote(normalizeCaseCode(row.vvMaHoSo), row);
    }

    for (const row of vvRows) {
        const norm = normalizeCaseCode(row.maHoSo);
        if (!norm || !targetNormalizedSet.has(norm)) continue;
        result.get(norm).vuViecs.push({
            id: row.id,
            maHoSo: row.maHoSo,
            tenVuViec: row.tenVuViec || null,
            xuatBill: row.xuatBill === null || row.xuatBill === undefined ? null : Boolean(Number(row.xuatBill)),
            trangThaiYCTT: row.trangThaiYCTT !== null && row.trangThaiYCTT !== undefined ? Number(row.trangThaiYCTT) : 0,
            trangThaiDebitNote: row.trangThaiDebitNote === null || row.trangThaiDebitNote === undefined ? null : Boolean(Number(row.trangThaiDebitNote)),
            ngayXuatBill: formatDateYmd(row.ngayXuatBill),
            ngayDebitNote: formatDateYmd(row.ngayDebitNote),
        });
    }

    return result;
};

const maxDateString = (dates) => {
    let maxVal = null;
    for (const d of dates) {
        if (!d) continue;
        if (!maxVal || d > maxVal) maxVal = d;
    }
    return maxVal;
};

/**
 * Classify billing status of a matter across 5 levels.
 */
export const classifyMatterBilling = ({ debitNotes = [], vuViecs = [], records = [] }) => {
    const billableRecords = records.filter(
        (r) => r.isBillable !== false && Number(r.isBillable ?? 1) !== 0
    );

    const hasApprovedYctt = vuViecs.some((v) => Number(v.trangThaiYCTT) === 3);
    const hasPendingYctt = vuViecs.some(
        (v) => Boolean(v.xuatBill) || Number(v.trangThaiYCTT) === 1
    );
    const rawYcttStatus = hasApprovedYctt
        ? "Đã duyệt YCTT, chờ xuất DN"
        : hasPendingYctt
            ? "Đã gửi YCTT, chờ duyệt"
            : "Chưa yêu cầu thanh toán";
    const hasVuViecBillRequest = hasApprovedYctt || hasPendingYctt;

    const sortedDebitNotes = [...debitNotes]
        .map((dn) => ({
            ...dn,
            effectiveDate: dn.ngayXuat || dn.ngayGui || dn.createdDate || null,
        }))
        .sort((a, b) => {
            const dateCmp = String(b.effectiveDate || "").localeCompare(String(a.effectiveDate || ""));
            if (dateCmp !== 0) return dateCmp;
            return Number(b.id || 0) - Number(a.id || 0);
        });

    const latestDebitNoteDate = maxDateString(sortedDebitNotes.map((dn) => dn.effectiveDate));
    const latestInvoiceDate = maxDateString(sortedDebitNotes.map((dn) => dn.ngayGuiHoaDon));
    const latestPaymentDate = maxDateString(sortedDebitNotes.map((dn) => dn.ngayThanhToan));

    let billingStatus = BILLING_STATUS.PAID;
    let unbilledHoursAfterLastDN = 0;

    if (sortedDebitNotes.length === 0) {
        billingStatus = BILLING_STATUS.UNBILLED;
    } else {
        const afterDnRecords = latestDebitNoteDate
            ? billableRecords.filter((r) => {
                const wd = formatDateYmd(r.workDate);
                return Boolean(wd && wd > latestDebitNoteDate);
            })
            : [];

        if (afterDnRecords.length > 0) {
            billingStatus = BILLING_STATUS.NEW_WORK_AFTER_DN;
            unbilledHoursAfterLastDN = roundTwo(
                afterDnRecords.reduce((sum, r) => sum + (Number(r.hours) || 0), 0)
            );
        } else if (sortedDebitNotes.some((dn) => !dn.ngayGuiHoaDon)) {
            billingStatus = BILLING_STATUS.DN_NO_INVOICE;
        } else if (sortedDebitNotes.some((dn) => !dn.ngayThanhToan)) {
            billingStatus = BILLING_STATUS.INVOICED_UNPAID;
        } else {
            billingStatus = BILLING_STATUS.PAID;
        }
    }

    return {
        billingStatus,
        billingStatusLabel: BILLING_STATUS_LABELS[billingStatus],
        ycttStatus: billingStatus === BILLING_STATUS.UNBILLED ? rawYcttStatus : null,
        hasVuViecBillRequest,
        debitNotes: sortedDebitNotes.map(({ effectiveDate, ...dn }) => dn),
        latestDebitNoteDate,
        latestInvoiceDate,
        latestPaymentDate,
        unbilledHoursAfterLastDN,
    };
};
