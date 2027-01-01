import crypto from "crypto";
import fs from "fs";
import path from "path";
import dayjs from "dayjs";
import { Op, Sequelize } from "sequelize";
import { AutoFillImportBatch } from "../models/autoFillImportBatchModel.js";
import { AutoFillImportItem } from "../models/autoFillImportItemModel.js";
import { AutoFillAuditLog } from "../models/autoFillAuditLogModel.js";
import { DonDangKy } from "../models/donDangKyModel.js";
import { DonDangKy_ChuDon } from "../models/donDangKyChuDonModel.js";
import { DonDK_SPDV } from "../models/donDK_SPDVMolel.js";
import { GCN_NH } from "../models/GCN_NHModel.js";
import { KhachHangCuoi } from "../models/khanhHangCuoiModel.js";
import { DoiTac } from "../models/doiTacModel.js";
import { GiayUyQuyen } from "../models/GiayUyQuyenModel.js";
import { DaiDienSHTT } from "../models/daiDienSHTTModel.js";
import { NhanHieu } from "../models/nhanHieuModel.js";
import { LichSuThamDinh } from "../models/lichSuThamDinhModel.js";
import { SanPham_DichVu } from "../models/sanPham_DichVuModel.js";
import { AuditLog } from "../models/auditLogModel.js";
import {
    AUTOFILL_EXTENSIONS,
    ALLOWED_EXTENSIONS,
    IMAGE_EXTENSIONS,
    UPLOAD_ROOT_DIR,
    isBrandImageRefPresent,
    saveBufferToCategory,
} from "../utils/fileStorageHelper.js";
import {
    MAX_EMBEDDED_IMAGE_BYTES,
    extractEmbeddedImagesFromXlsxBuffer,
} from "../utils/autoFillExcelImageHelper.js";
import {
    cleanupSavedBrandImageFiles,
    downloadBatchBrandImages,
    isInternalBrandImagePath,
} from "../utils/remoteBrandImageHelper.js";
import {
    IMPORT_CODE_TO_NGUON,
    NGUON_TO_IMPORT_CODE,
    formatFieldLabelVi,
    formatMissingColumnGroupVi,
    parseAutoFillSpreadsheetBuffer,
    parseFlexibleDateValue,
} from "../utils/autoFillFileParser.js";
import {
    BusinessValidationError,
    buildGCNInheritedPayloadFromDon,
    normalizeGUQFields,
    normalizeNiceClassCode,
    parseNiceClassInput,
    resolveDaiDienSHTT,
    safeUpsertNhanHieuForDon,
    syncDonDangKyChiTietPhi,
    syncDonDangKyChuDon,
    syncDonDangKyQuyenUuTien,
    syncDonDKSPDV,
    validateNiceClassCodes,
} from "../utils/vnTrademarkHelper.js";
import {
    buildBatchResolutionContext,
    buildResolutionPreview,
    computeCompanyNameSimilarity,
    createApplyTxState,
    isImp04Source,
    normalizeCompanyName,
    resolveOrCreateCustomerForApply,
    resolveOrCreateGUQForApply,
    resolveOrGenerateCaseCode,
} from "../utils/autoFillResolutionHelper.js";
import { resolveGCNDatesForSave } from "../utils/gcnDateHelper.js";
import {
    getAutoFillApprovalSetting,
    updateAutoFillApprovalSetting,
} from "../utils/autoFillSettingsHelper.js";

export const SYSTEM_IMPORT_OBJECT_TYPES = ["DOI_TAC", "KHACH_HANG"];
const SYSTEM_IMPORT_REDIRECT_MESSAGE =
    "Lô dữ liệu này thuộc module Import Hệ thống (Đối tác / Khách hàng). Vui lòng thao tác qua /api/system-import/*.";
const isSystemImportBatch = (batch) =>
    SYSTEM_IMPORT_OBJECT_TYPES.includes(String(batch?.loaiDoiTuong || "").trim().toUpperCase());

const VALID_NGUON_DU_LIEU = new Set([
    "TO_KHAI_EFILING",
    "TO_KHAI_CU",
    "CONG_BAO_A",
    "CONG_BAO_B",
    "CONG_VAN",
    "EXCEL",
]);

const VALID_HANH_DONG = new Set([
    "CHUA_XAC_DINH",
    "TAO_MOI",
    "CAP_NHAT_BO_SUNG",
    "GHI_DE_CO_CHON_LOC",
    "BO_QUA",
]);

const VALID_ITEM_STATUS = new Set([
    "CHO_DUYET",
    "CAN_TRA_SOAT",
    "DA_DUYET",
    "DA_AP_DUNG",
    "TU_CHOI",
    "LOI",
]);

const LOCKED_BATCH_STATUSES = new Set(["CHO_PHE_DUYET", "DA_AP_DUNG", "HOAN_TAT"]);
const FINALIZED_BATCH_STATUSES = new Set(["DA_AP_DUNG", "HOAN_TAT"]);
const APPLIED_BATCH_STATUSES_BLOCK_DELETE = new Set([
    "DA_AP_DUNG",
    "HOAN_TAT",
    "MOT_PHAN",
    "DA_AP_DUNG_MOT_PHAN",
    "AP_DUNG_MOT_PHAN",
]);
const ACTIVE_DUPLICATE_CHECKSUM_STATUSES = [
    "MOI_TAO",
    "CHO_DOI_SOAT",
    "CHO_PHE_DUYET",
    "CHO_DUYET",
    "DA_AP_DUNG",
    "HOAN_TAT",
    "DA_AP_DUNG_MOT_PHAN",
    "AP_DUNG_MOT_PHAN",
];

const SPREADSHEET_EXTS = new Set(["xlsx", "xls", "csv"]);

const BATCH_STATUS_LABELS_VI = {
    MOI_TAO: "Mới tạo",
    CHO_DUYET: "Chờ đối soát / duyệt",
    CHO_RA_SOAT: "Đang rà soát",
    CHO_DOI_SOAT: "Đang hiệu chỉnh",
    CHO_PHE_DUYET: "Chờ phê duyệt",
    BI_TU_CHOI: "Bị từ chối",
    DA_DUYET: "Đã duyệt sẵn sàng",
    DA_AP_DUNG: "Đã cập nhật hệ thống",
    HOAN_TAT: "Đã cập nhật hệ thống",
    MOT_PHAN: "Đã cập nhật một phần",
    DA_AP_DUNG_MOT_PHAN: "Đã cập nhật một phần",
    AP_DUNG_MOT_PHAN: "Đã cập nhật một phần",
    LOI: "Lỗi xử lý",
};

const TRANG_THAI_VU_VIEC_LABELS_VI = {
    "1": "Đang giải quyết",
    "2": "Cấp bằng",
    "3": "Từ chối",
    "4": "Rút đơn",
    "5": "Đóng đơn",
    "6": "Không theo đuổi",
};

const formatTrangThaiVuViecLabel = (val) =>
    TRANG_THAI_VU_VIEC_LABELS_VI[String(val ?? "").trim()] || String(val ?? "");

const TERMINAL_TRANG_THAI_VU_VIEC = new Set(["2", "3", "4", "5"]);

const formatBatchStatusVi = (status) =>
    BATCH_STATUS_LABELS_VI[String(status || "").toUpperCase()] || "Đang xử lý";

const normalizeComparableText = (val) =>
    String(val ?? "")
        .replace(/\s+/g, " ")
        .trim()
        .toLowerCase();

const normalizeLooseText = (val) =>
    String(val ?? "")
        .normalize("NFC")
        .replace(/_x000d_/gi, " ")
        .replace(/[\r\n\t]+/g, " ")
        .replace(/[.,;:!?()[\]{}"'\/\\\-–—，。、；：（）［］]+/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .toLowerCase();

const escapeRegExp = (s) => String(s || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const normalizeDaiDienSHTT = (val) => {
    const raw = String(val ?? "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/đ/g, "d")
        .replace(/Đ/g, "D")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, " ")
        .replace(/\s+/g, " ")
        .trim();
    if (!raw) return "";
    return raw
        .replace(/\b(?:so\s+huu\s+tri\s+tue|so\s+huu\s+cong\s+nghiep|dai\s+dien|van\s+phong|trung\s+tam|to\s+chuc|cong\s+ty|co\s+phan|trach\s+nhiem\s+huu\s+han|thuong\s+mai|dich\s+vu|dau\s+tu|tu\s+van|viet\s+nam|law\s+firm)\b/g, " ")
        .replace(/\b(?:cty|ctcp|tnhh|cp|luat|shtt|shcn|va|vn|ip|law|firm|limited|ltd|co|jsc)\b/g, " ")
        .replace(/\s+/g, " ")
        .trim();
};

const areDaiDienSHTTEquivalent = (curText, incText, curId = null, incId = null) => {
    if (curId && incId && Number(curId) === Number(incId)) return true;
    const a = normalizeDaiDienSHTT(curText);
    const b = normalizeDaiDienSHTT(incText);
    if (!a || !b) return false;
    if (a === b) return true;
    const shorter = a.length <= b.length ? a : b;
    const longer = a.length <= b.length ? b : a;
    if (shorter.length >= 3 && new RegExp(`(^| )${escapeRegExp(shorter)}( |$)`).test(longer)) {
        return true;
    }
    return false;
};

const UNAPPROVED_CUSTOMER_STATUSES = new Set([
    "NEEDS_REVIEW_FUZZY",
    "PENDING_NEW_CUSTOMER",
    "CONFLICT_MULTIPLE_NAME",
    "CONFLICT_PREFIX_MISMATCH",
    "INVALID_EXPLICIT_ID",
]);

const parseJsonSafe = (val) => {
    if (!val) return null;
    if (typeof val === "object") return val;
    try {
        return JSON.parse(val);
    } catch {
        return null;
    }
};

const findUnapprovedNewCustomerItems = (batch, items = []) => {
    if (!isImp04Source(batch?.nguonDuLieu)) return [];
    const blocked = [];
    for (const item of items) {
        if (!item?.selectedForApply) continue;
        if (item.hanhDongDuKien !== "TAO_MOI") continue;
        if (item.trangThaiDoiSoat === "TU_CHOI") continue;

        const payload = parseJsonSafe(item.normalizedPayloadJson) || {};
        const snap = parseJsonSafe(item.currentDbSnapshotJson) || {};
        const rp = snap?.resolutionPreview || null;
        const custStatus = cleanStr(rp?.customerStatus);
        const approvedNew = parseBool(payload.approveCreateNewCustomer, false);
        const createEnabled = parseBool(payload.createNewCustomerIfMissing, true);
        const hasManualId = Boolean(cleanInt(payload.idKhachHang ?? payload.chuDon?.idKhachHang));
        const tenChuDon = cleanStr(
            payload.chuDon?.tenKhachHang ?? payload.tenChuDonTrenDon ?? payload.tenKhachHang
        );

        let shouldBlock = false;
        let effectiveStatus = custStatus;

        if (custStatus && UNAPPROVED_CUSTOMER_STATUSES.has(custStatus)) {
            shouldBlock = true;
        } else if (custStatus === "WILL_CREATE_NEW" && !approvedNew) {
            shouldBlock = true;
            effectiveStatus = "PENDING_NEW_CUSTOMER";
        } else if (!custStatus && !hasManualId && createEnabled && tenChuDon && !approvedNew) {
            shouldBlock = true;
            effectiveStatus = "PENDING_NEW_CUSTOMER";
        }

        if (shouldBlock) {
            blocked.push({
                id: item.id,
                dongSo: item.dongSo,
                soDon: item.soDon || payload.soDon || null,
                tenChuDon: tenChuDon || null,
                customerStatus: effectiveStatus,
            });
        }
    }
    return blocked;
};

const formatUnapprovedCustomerMessage = (blockedItems = []) => {
    const sample = blockedItems
        .slice(0, 5)
        .map((b) => `dòng ${b.dongSo ?? "?"}${b.soDon ? ` (${b.soDon})` : ""}${b.tenChuDon ? ` - ${b.tenChuDon}` : ""}`)
        .join("; ");
    const suffix = blockedItems.length > 5 ? ` và ${blockedItems.length - 5} dòng khác` : "";
    return `Còn ${blockedItems.length} dòng tạo đơn mới chưa duyệt khách hàng (${sample}${suffix}). Vui lòng chọn khách hàng có sẵn hoặc duyệt tạo mới trước khi tiếp tục.`;
};

const chunkList = (arr, size = 500) => {
    if (!Array.isArray(arr) || arr.length === 0) return [];
    const out = [];
    for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
    return out;
};

const hasVal = (v) => v !== undefined && v !== null && String(v).trim() !== "";
const cleanStr = (v) => (hasVal(v) ? String(v).trim() : null);
const cleanDate = (v) => {
    if (!hasVal(v)) return null;
    const parsed = parseFlexibleDateValue(v);
    if (!parsed.error && parsed.value) return parsed.value;
    const d = dayjs(v);
    return d.isValid() ? d.format("YYYY-MM-DD") : null;
};
const cleanInt = (v) => {
    if (!hasVal(v)) return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
};
const cleanDecimal = (v) => {
    if (!hasVal(v)) return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
};
const parseBool = (v, def = false) => {
    if (v === undefined || v === null || v === "") return def;
    return v === true || v === "true" || v === 1 || v === "1";
};

const normalizeSoDon = (val) => {
    const s = cleanStr(val);
    if (!s) return null;
    return s.replace(/[\s-]+/g, "").toUpperCase() || null;
};

const toEpochSeconds = (dt) => {
    if (!dt) return null;
    const ms = new Date(dt).getTime();
    return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
};

/**
 * Chuẩn hóa phản hồi lỗi an toàn cho client:
 * - Luôn log chi tiết lỗi ra server.
 * - Tuyệt đối không trả trực tiếp thông báo Sequelize/SQL (tên DB, bảng, constraint) ra client.
 */
export const resolveSafeErrorResponse = (error, context = "") => {
    console.error(`[AutoFill]${context ? ` [${context}]` : ""} Error:`, error);

    if (error instanceof BusinessValidationError || (Number.isInteger(error?.statusCode) && error.statusCode >= 400 && error.statusCode < 500)) {
        return {
            status: error.statusCode || 400,
            message: error.message || "Dữ liệu không hợp lệ, vui lòng kiểm tra lại.",
            errorType: error.name || "BusinessValidationError",
        };
    }

    const errName = error?.name || "";
    const errno = error?.parent?.errno ?? error?.original?.errno ?? null;

    if (errName === "SequelizeForeignKeyConstraintError" || errno === 1452) {
        return {
            status: 400,
            message:
                "Dữ liệu tham chiếu không hợp lệ (ví dụ: nhóm sản phẩm/dịch vụ, quốc gia hoặc hồ sơ liên kết không tồn tại trong danh mục).",
            errorType: "SequelizeForeignKeyConstraintError",
        };
    }

    if (errName === "SequelizeUniqueConstraintError" || errno === 1062) {
        return {
            status: 409,
            message: "Dữ liệu bị trùng lặp, vui lòng kiểm tra lại.",
            errorType: "SequelizeUniqueConstraintError",
        };
    }

    if (errName === "SequelizeValidationError") {
        return {
            status: 400,
            message: "Dữ liệu không hợp lệ theo quy tắc kiểm tra. Vui lòng rà soát lại thông tin trước khi thực hiện.",
            errorType: "SequelizeValidationError",
        };
    }

    return {
        status: 500,
        message: "Không thể cập nhật dữ liệu do lỗi xử lý trên máy chủ. Vui lòng liên hệ quản trị viên.",
        errorType: errName || "InternalServerError",
    };
};

const normalizedSoDonSqlExpr = Sequelize.fn(
    "REPLACE",
    Sequelize.fn(
        "REPLACE",
        Sequelize.fn("UPPER", Sequelize.fn("TRIM", Sequelize.col("soDon"))),
        "-",
        ""
    ),
    " ",
    ""
);

const writeAutoFillAuditLog = async ({ batchId, revision = 1, action, req, detailJson = null, transaction = null }) => {
    return await AutoFillAuditLog.create(
        {
            batchId,
            revision: revision || 1,
            action,
            actorMaNhanSu: req?.user?.maNhanSu || "SYSTEM",
            actorRole: req?.user?.role || null,
            detailJson,
        },
        { transaction }
    );
};

const findActiveDonMatch = async ({ soDon, maHoSoTTHC, maDonDangKy }, transaction = null, lock = false, context = null) => {
    const lockOpt = lock && transaction ? { lock: transaction.LOCK.UPDATE } : {};
    const usePreloaded = !lock && Boolean(context?.donPreloaded);

    if (cleanStr(maDonDangKy)) {
        const cleanCode = cleanStr(maDonDangKy);
        if (usePreloaded && context.donsByMaDon?.has(cleanCode)) {
            return context.donsByMaDon.get(cleanCode);
        }
        const byCode = await DonDangKy.findOne({
            where: { maDonDangKy: cleanCode, daXoa: false, donGoc: 0 },
            transaction,
            ...lockOpt,
        });
        if (byCode) return byCode;
    }

    const norm = normalizeSoDon(soDon);
    const cleanTTHC = cleanStr(maHoSoTTHC);

    if (usePreloaded) {
        if (norm && context.donsByNormSoDon?.has(norm)) {
            return context.donsByNormSoDon.get(norm);
        }
        if (cleanTTHC && context.donsByMaHoSoTTHC?.has(cleanTTHC)) {
            return context.donsByMaHoSoTTHC.get(cleanTTHC);
        }
        return null;
    }

    if (norm) {
        const don = await DonDangKy.findOne({
            where: {
                daXoa: false,
                donGoc: 0,
                [Op.or]: [
                    { soDon: cleanStr(soDon) },
                    Sequelize.where(normalizedSoDonSqlExpr, norm),
                ],
            },
            transaction,
            ...lockOpt,
        });
        if (don) return don;
    }

    if (cleanTTHC) {
        return await DonDangKy.findOne({
            where: {
                daXoa: false,
                donGoc: 0,
                maHoSoTTHC: cleanTTHC,
            },
            transaction,
            ...lockOpt,
        });
    }

    return null;
};

const findActiveGCNMatch = async ({ idGCN, soBang, soDon }, transaction = null, lock = false, context = null) => {
    const lockOpt = lock && transaction ? { lock: transaction.LOCK.UPDATE } : {};
    const usePreloaded = !lock && Boolean(context?.gcnPreloaded);

    if (cleanInt(idGCN)) {
        const cleanId = cleanInt(idGCN);
        if (usePreloaded && context.gcnsById?.has(cleanId)) {
            return context.gcnsById.get(cleanId);
        }
        const byId = await GCN_NH.findOne({
            where: { id: cleanId, daXoa: { [Op.ne]: true } },
            transaction,
            ...lockOpt,
        });
        if (byId) return byId;
    }

    const cleanBang = cleanStr(soBang);
    const norm = normalizeSoDon(soDon);

    if (usePreloaded) {
        if (cleanBang && context.gcnsBySoBang?.has(cleanBang.toUpperCase())) {
            return context.gcnsBySoBang.get(cleanBang.toUpperCase());
        }
        if (norm && context.gcnsByNormSoDon?.has(norm)) {
            return context.gcnsByNormSoDon.get(norm);
        }
        return null;
    }

    if (cleanBang) {
        const gcn = await GCN_NH.findOne({
            where: {
                soBang: cleanBang,
                daXoa: { [Op.ne]: true },
                [Op.or]: [{ bangGoc: null }, { bangGoc: 0 }, { bangGoc: false }],
            },
            transaction,
            ...lockOpt,
        });
        if (gcn) return gcn;
    }

    if (norm) {
        return await GCN_NH.findOne({
            where: {
                daXoa: { [Op.ne]: true },
                [Op.or]: [{ bangGoc: null }, { bangGoc: 0 }, { bangGoc: false }],
                [Op.and]: [
                    {
                        [Op.or]: [
                            { soDon: cleanStr(soDon) },
                            Sequelize.where(normalizedSoDonSqlExpr, norm),
                        ],
                    },
                ],
            },
            transaction,
            ...lockOpt,
        });
    }

    return null;
};

const buildCurrentDbSnapshot = async ({ don, gcn, context = null, transaction = null }) => {
    if (!don && !gcn) {
        return { snapshot: null, expectedUpdatedAt: null, spdvRows: [], chuDonRow: null };
    }

    let kh = null;
    let nh = null;
    let spdvRows = [];
    let chuDonRow = null;
    const idKH = don?.idKhachHang ?? gcn?.idKhachHang;
    const maNH = don?.maNhanHieu ?? gcn?.maNhanHieu;

    if (idKH) {
        if (context?.byId?.has(Number(idKH))) {
            kh = context.byId.get(Number(idKH));
        } else if (!context?.customersPreloaded) {
            kh = await KhachHangCuoi.findByPk(idKH, {
                attributes: ["id", "maKhachHang", "tenKhachHang", "diaChi"],
                raw: true,
                transaction,
            });
        }
    }
    if (maNH) {
        if (context?.nhanHieuById?.has(Number(maNH))) {
            nh = context.nhanHieuById.get(Number(maNH));
        } else if (!context?.donPreloaded) {
            nh = await NhanHieu.findByPk(maNH, {
                attributes: ["maNhanHieu", "tenNhanHieu", "phanChuNhanHieu", "laNhanHinhThuanTuy", "linkAnh"],
                raw: true,
                transaction,
            });
        }
    }
    if (don?.maDonDangKy) {
        if (context?.spdvByMaDon?.has(String(don.maDonDangKy))) {
            spdvRows = context.spdvByMaDon.get(String(don.maDonDangKy));
        } else if (!context?.donPreloaded) {
            spdvRows = await DonDK_SPDV.findAll({
                where: { maDonDangKy: don.maDonDangKy },
                attributes: ["maDonDangKy", "maSPDV", "danhMucChiTietSPDV", "danhMucSPDV_EN", "soLuongSPDV"],
                raw: true,
                transaction,
            });
        }

        if (context?.chuDonByMaDon?.has(String(don.maDonDangKy))) {
            chuDonRow = context.chuDonByMaDon.get(String(don.maDonDangKy));
        } else if (!context?.donPreloaded) {
            chuDonRow = await DonDangKy_ChuDon.findOne({
                where: { maDonDangKy: don.maDonDangKy, thuTu: 1 },
                attributes: ["maDonDangKy", "tenChuDonTrenDon", "diaChiTrenDon"],
                raw: true,
                transaction,
            });
        }
    }

    const sortedSpdvRows = [...spdvRows].sort((a, b) => {
        const na = Number.parseInt(String(a.maSPDV), 10);
        const nb = Number.parseInt(String(b.maSPDV), 10);
        if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
        return String(a.maSPDV).localeCompare(String(b.maSPDV));
    });
    const dsNhomSPDV = sortedSpdvRows
        .map((r) => normalizeNiceClassCode(r.maSPDV))
        .filter(Boolean)
        .join(", ") || null;

    const primaryRecord = don || gcn;
    const snapshot = {
        maDonDangKy: don?.maDonDangKy || null,
        soDon: don?.soDon || gcn?.soDon || null,
        maHoSo: don?.maHoSo || gcn?.maHoSo || null,
        maHoSoTTHC: don?.maHoSoTTHC || null,
        ngayNopDon: don?.ngayNopDon || gcn?.ngayNopDon || null,
        trangThaiDon: don?.trangThaiDon || gcn?.trangThaiDon || null,
        trangThaiVuViec: don?.trangThaiVuViec ?? null,
        soCongBaoDon: don?.soCongBaoDon || null,
        ngayCongBoDon: don?.ngayCongBoDon || null,
        idGCN: gcn?.id || don?.idGCN_NH || null,
        soBang: gcn?.soBang || don?.soBang || null,
        ngayCapBang: gcn?.ngayCapBang || don?.ngayCapBang || null,
        ngayHetHanBang: gcn?.ngayHetHanBang || don?.ngayHetHanBang || null,
        soCongBao: gcn?.soCongBao || null,
        ngayCongBo: gcn?.ngayCongBo || null,
        maNhanHieu: maNH || null,
        tenNhanHieu: nh?.tenNhanHieu || null,
        linkAnh: nh?.linkAnh || null,
        dsNhomSPDV,
        spdvDetails: sortedSpdvRows.map((r) => ({
            maSPDV: normalizeNiceClassCode(r.maSPDV),
            danhMucChiTietSPDV: r.danhMucChiTietSPDV || null,
            soLuongSPDV: r.soLuongSPDV ?? null,
        })),
        idKhachHang: idKH || null,
        maKhachHang: kh?.maKhachHang || null,
        tenKhachHang: kh?.tenKhachHang || null,
        diaChiKhachHang: kh?.diaChi || null,
        tenChuDonTrenDon: chuDonRow?.tenChuDonTrenDon || kh?.tenKhachHang || null,
        diaChiTrenDon: chuDonRow?.diaChiTrenDon || kh?.diaChi || null,
        idDaiDienSHTT: don?.idDaiDienSHTT || gcn?.idDaiDienSHTT || null,
        daiDienSHTT: don?.daiDienSHTT || gcn?.daiDienSHTT || null,
        updatedAt: primaryRecord?.updatedAt || null,
        gcnUpdatedAt: gcn?.updatedAt || null,
    };

    return {
        snapshot,
        expectedUpdatedAt: primaryRecord?.updatedAt || null,
        spdvRows: sortedSpdvRows,
        chuDonRow,
    };
};

/**
 * So sánh chi tiết từng trường giữa dữ liệu DB hiện tại và dữ liệu Excel sau chuẩn hóa (IMP-04).
 * Không bao giờ đề xuất xóa trắng dữ liệu DB khi ô Excel trống.
 */
export const computeImp04FieldDiffs = ({ don, gcn, snapshot = {}, spdvRows = [], chuDonRow = null, normalized = {} }) => {
    const fieldDiffs = [];
    if (!don) {
        return { fieldDiffs, hasValueDiff: false, hasCriticalValueDiff: false, hasOnlyStatusProgressionDiff: false };
    }

    const pushDiff = (field, label, currentValue, incomingValue, kind, severity = "INFO") => {
        fieldDiffs.push({
            field,
            label,
            currentValue: currentValue ?? null,
            incomingValue: incomingValue ?? null,
            kind,
            severity: kind === "VALUE_DIFF" ? severity : "INFO",
        });
    };

    // 1. Tên nhãn hiệu
    const incomingTenNH = cleanStr(normalized.tenNhanHieu ?? normalized.phanChuNhanHieu);
    const currentTenNH = cleanStr(snapshot?.tenNhanHieu);
    if (incomingTenNH) {
        if (!currentTenNH) {
            pushDiff("tenNhanHieu", "Tên nhãn hiệu", null, incomingTenNH, "FILL_EMPTY");
        } else if (normalizeComparableText(currentTenNH) !== normalizeComparableText(incomingTenNH)) {
            pushDiff("tenNhanHieu", "Tên nhãn hiệu", currentTenNH, incomingTenNH, "VALUE_DIFF", "CRITICAL");
        }
    }

    // 2. Ảnh mẫu nhãn (không xem ảnh nội bộ `brands/...` là cần ghi đè mặc định)
    const incomingImg = cleanStr(normalized.linkAnh ?? normalized.linkAnhUrl);
    const currentImg = cleanStr(snapshot?.linkAnh);
    if (incomingImg) {
        if (!isBrandImageRefPresent(currentImg)) {
            pushDiff("linkAnh", "Ảnh mẫu nhãn", null, incomingImg, "FILL_EMPTY");
        } else if (isInternalBrandImagePath(currentImg) || currentImg.startsWith("data:image/")) {
            // Đã có ảnh nội bộ -> mặc định giữ nguyên, không tạo diff
        } else if (currentImg !== incomingImg) {
            pushDiff("linkAnh", "Ảnh mẫu nhãn", currentImg, incomingImg, "VALUE_DIFF", "INFO");
        }
    }

    // 3. Nhóm SP/DV
    const dbSpdvMap = new Map();
    for (const row of spdvRows || []) {
        const code = normalizeNiceClassCode(row.maSPDV);
        if (code) dbSpdvMap.set(code, row);
    }
    const incomingClassSet = new Set();
    if (Array.isArray(normalized.spdvDetails)) {
        for (const d of normalized.spdvDetails) {
            const code = normalizeNiceClassCode(d?.maSPDV);
            if (code) incomingClassSet.add(code);
        }
    }
    if (Array.isArray(normalized.maSPDVList)) {
        for (const c of normalized.maSPDVList) {
            const code = normalizeNiceClassCode(c);
            if (code) incomingClassSet.add(code);
        }
    }
    if (incomingClassSet.size > 0) {
        const sortClasses = (arr) =>
            [...arr].sort((a, b) => (Number.parseInt(a, 10) || 0) - (Number.parseInt(b, 10) || 0));
        const dbSorted = sortClasses(dbSpdvMap.keys());
        const incSorted = sortClasses(incomingClassSet);
        if (dbSorted.join(",") !== incSorted.join(",")) {
            const isSubset = dbSorted.every((c) => incomingClassSet.has(c));
            pushDiff(
                "dsNhomSPDV",
                "Nhóm SP/DV",
                dbSorted.length > 0 ? dbSorted.join(", ") : null,
                incSorted.join(", "),
                dbSorted.length === 0 || isSubset ? "FILL_EMPTY" : "VALUE_DIFF",
                dbSorted.length === 0 || isSubset ? "INFO" : "CRITICAL"
            );
        }
    }

    // 4. Chi tiết nhóm SP/DV (so sánh bỏ dấu câu/khoảng trắng thừa; khác trên đơn cũ -> INFO vì CAP_NHAT_BO_SUNG không ghi đè)
    if (Array.isArray(normalized.spdvDetails) && normalized.spdvDetails.length > 0) {
        const fillEmptyClasses = [];
        const diffClasses = [];
        const currentSummaryParts = [];
        const incomingSummaryParts = [];

        for (const inc of normalized.spdvDetails) {
            const code = normalizeNiceClassCode(inc?.maSPDV);
            const incDesc = cleanStr(inc?.danhMucChiTietSPDV);
            if (!code || !incDesc) continue;
            const dbRow = dbSpdvMap.get(code);
            const dbDesc = cleanStr(dbRow?.danhMucChiTietSPDV);
            if (!dbDesc) {
                fillEmptyClasses.push(code);
                incomingSummaryParts.push(`[${code}: ${incDesc.slice(0, 80)}]`);
            } else if (normalizeLooseText(dbDesc) !== normalizeLooseText(incDesc)) {
                diffClasses.push(code);
                currentSummaryParts.push(`[${code}: ${dbDesc.slice(0, 80)}]`);
                incomingSummaryParts.push(`[${code}: ${incDesc.slice(0, 80)}]`);
            }
        }

        if (fillEmptyClasses.length > 0 || diffClasses.length > 0) {
            pushDiff(
                "spdvDetails",
                "Chi tiết nhóm SP/DV",
                currentSummaryParts.length > 0 ? currentSummaryParts.join("; ") : null,
                incomingSummaryParts.join("; "),
                diffClasses.length > 0 ? "VALUE_DIFF" : "FILL_EMPTY",
                "INFO"
            );
        }
    }

    // 5. Trạng thái vụ việc
    const currentTTVV = cleanStr(don.trangThaiVuViec);
    const incomingTTVV = cleanStr(normalized.trangThaiVuViec);
    let isValidStatusProgression = false;
    if (incomingTTVV) {
        if (!currentTTVV) {
            pushDiff("trangThaiVuViec", "Trạng thái vụ việc", null, incomingTTVV, "FILL_EMPTY");
        } else if (currentTTVV !== incomingTTVV) {
            isValidStatusProgression = currentTTVV === "1" && TERMINAL_TRANG_THAI_VU_VIEC.has(incomingTTVV);
            pushDiff(
                "trangThaiVuViec",
                "Trạng thái vụ việc",
                currentTTVV,
                incomingTTVV,
                "VALUE_DIFF",
                isValidStatusProgression ? "INFO" : "CRITICAL"
            );
        }
    }

    // 6. Ngày nộp đơn
    const currentNgayNop = cleanDate(don.ngayNopDon);
    const incomingNgayNop = cleanDate(normalized.ngayNopDon);
    if (incomingNgayNop) {
        if (!currentNgayNop) {
            pushDiff("ngayNopDon", "Ngày nộp đơn", null, incomingNgayNop, "FILL_EMPTY");
        } else if (currentNgayNop !== incomingNgayNop) {
            pushDiff("ngayNopDon", "Ngày nộp đơn", currentNgayNop, incomingNgayNop, "VALUE_DIFF", "CRITICAL");
        }
    }

    // 7. Số văn bằng & liên kết GCN_NH
    const currentSoBang = cleanStr(gcn?.soBang || don.soBang);
    const incomingSoBang = cleanStr(normalized.soBang);
    if (incomingSoBang) {
        if (!currentSoBang) {
            pushDiff("soBang", "Số văn bằng", null, incomingSoBang, "FILL_EMPTY");
        } else if (normalizeSoDon(currentSoBang) !== normalizeSoDon(incomingSoBang)) {
            pushDiff("soBang", "Số văn bằng", currentSoBang, incomingSoBang, "VALUE_DIFF", "CRITICAL");
        } else if (!gcn && !don.idGCN_NH) {
            pushDiff("idGCN_NH", "Liên kết văn bằng (GCN_NH)", null, incomingSoBang, "FILL_EMPTY");
        }
    }

    // 8. Ngày cấp bằng
    const currentNgayCapBang = cleanDate(gcn?.ngayCapBang || don.ngayCapBang);
    const incomingNgayCapBang = cleanDate(normalized.ngayCapBang);
    if (incomingNgayCapBang) {
        if (!currentNgayCapBang) {
            pushDiff("ngayCapBang", "Ngày cấp bằng", null, incomingNgayCapBang, "FILL_EMPTY");
        } else if (currentNgayCapBang !== incomingNgayCapBang) {
            pushDiff("ngayCapBang", "Ngày cấp bằng", currentNgayCapBang, incomingNgayCapBang, "VALUE_DIFF", "CRITICAL");
        }
    }

    // 9. Ngày hết hạn bằng
    const currentNgayHetHan = cleanDate(gcn?.ngayHetHanBang || don.ngayHetHanBang);
    const incomingNgayHetHan = cleanDate(normalized.ngayHetHanBang);
    if (incomingNgayHetHan) {
        if (!currentNgayHetHan) {
            pushDiff("ngayHetHanBang", "Ngày hết hạn bằng", null, incomingNgayHetHan, "FILL_EMPTY");
        } else if (currentNgayHetHan !== incomingNgayHetHan) {
            pushDiff("ngayHetHanBang", "Ngày hết hạn bằng", currentNgayHetHan, incomingNgayHetHan, "VALUE_DIFF", "CRITICAL");
        }
    }

    // 10. Đại diện SHCN (chuẩn hóa viết tắt như IPAC / SHTT IPAC; khác text trên đơn cũ -> INFO)
    const currentDaiDien = cleanStr(don.daiDienSHTT);
    const incomingDaiDien = cleanStr(normalized.daiDienSHTT);
    if (incomingDaiDien) {
        if (!currentDaiDien) {
            pushDiff("daiDienSHTT", "Đại diện SHCN", null, incomingDaiDien, "FILL_EMPTY");
        } else if (
            !areDaiDienSHTTEquivalent(
                currentDaiDien,
                incomingDaiDien,
                don.idDaiDienSHTT,
                normalized.idDaiDienSHTT
            )
        ) {
            pushDiff("daiDienSHTT", "Đại diện SHCN", currentDaiDien, incomingDaiDien, "VALUE_DIFF", "INFO");
        }
    }

    // 11. Chủ đơn & địa chỉ trên đơn
    const currentChuDon = cleanStr(chuDonRow?.tenChuDonTrenDon || snapshot?.tenKhachHang);
    const incomingChuDon = cleanStr(
        normalized.chuDon?.tenKhachHang ?? normalized.tenChuDonTrenDon ?? normalized.tenKhachHang
    );
    if (incomingChuDon) {
        if (!currentChuDon) {
            pushDiff("tenChuDonTrenDon", "Chủ đơn", null, incomingChuDon, "FILL_EMPTY");
        } else {
            const ownerSim = computeCompanyNameSimilarity(currentChuDon, incomingChuDon);
            if (ownerSim < 90) {
                pushDiff(
                    "tenChuDonTrenDon",
                    "Chủ đơn",
                    currentChuDon,
                    incomingChuDon,
                    "VALUE_DIFF",
                    ownerSim >= 80 ? "INFO" : "CRITICAL"
                );
            }
        }
    }

    const currentDiaChi = cleanStr(chuDonRow?.diaChiTrenDon || snapshot?.diaChiKhachHang);
    const incomingDiaChi = cleanStr(
        normalized.chuDon?.diaChi ?? normalized.diaChiTrenDon ?? normalized.diaChi
    );
    if (incomingDiaChi) {
        if (!currentDiaChi) {
            pushDiff("diaChiTrenDon", "Địa chỉ chủ đơn", null, incomingDiaChi, "FILL_EMPTY");
        } else if (normalizeLooseText(currentDiaChi) !== normalizeLooseText(incomingDiaChi)) {
            pushDiff("diaChiTrenDon", "Địa chỉ chủ đơn", currentDiaChi, incomingDiaChi, "VALUE_DIFF", "INFO");
        }
    }

    const valueDiffs = fieldDiffs.filter((d) => d.kind === "VALUE_DIFF");
    const hasValueDiff = valueDiffs.length > 0;
    const hasCriticalValueDiff = valueDiffs.some((d) => d.severity === "CRITICAL");
    const hasOnlyStatusProgressionDiff =
        valueDiffs.length === 1 && valueDiffs[0].field === "trangThaiVuViec" && isValidStatusProgression;

    return {
        fieldDiffs,
        hasValueDiff,
        hasCriticalValueDiff,
        hasOnlyStatusProgressionDiff,
    };
};

const RESOLUTION_CONTROL_PAYLOAD_KEYS = new Set([
    "idKhachHang",
    "createNewCustomerIfMissing",
    "approveCreateNewCustomer",
    "ignoreRefPrefixForCustomer",
    "autoCreateGUQIfMissing",
    "allowFillEmptyCrmFields",
    "idGUQ",
]);

const SPDV_PAYLOAD_KEYS = new Set([
    "dsNhomSPDV",
    "maSPDVList",
    "spdvDetails",
    "invalidSPDVTokens",
]);

const loadValidSpdvSet = async (validSpdvSet = null, transaction = null) => {
    if (validSpdvSet instanceof Set) return validSpdvSet;
    const rows = await SanPham_DichVu.findAll({
        attributes: ["maSPDV"],
        raw: true,
        transaction,
    });
    return new Set(rows.map((r) => cleanStr(r.maSPDV)).filter(Boolean));
};

const pickDetailMeta = (detail = {}) => ({
    danhMucChiTietSPDV: detail?.danhMucChiTietSPDV ?? null,
    danhMucSPDV_EN: detail?.danhMucSPDV_EN ?? null,
    soLuongSPDV: detail?.soLuongSPDV ?? null,
});

const mergeDetailMeta = (existingMeta, incomingMeta) => ({
    danhMucChiTietSPDV:
        hasVal(incomingMeta?.danhMucChiTietSPDV)
            ? incomingMeta.danhMucChiTietSPDV
            : existingMeta?.danhMucChiTietSPDV ?? null,
    danhMucSPDV_EN:
        hasVal(incomingMeta?.danhMucSPDV_EN)
            ? incomingMeta.danhMucSPDV_EN
            : existingMeta?.danhMucSPDV_EN ?? null,
    soLuongSPDV:
        incomingMeta?.soLuongSPDV !== undefined && incomingMeta?.soLuongSPDV !== null
            ? incomingMeta.soLuongSPDV
            : existingMeta?.soLuongSPDV ?? null,
});

/**
 * Đồng bộ lại `spdvDetails` theo danh sách `validCodes`, bảo toàn `danhMucChiTietSPDV`,
 * `danhMucSPDV_EN`, `soLuongSPDV` (kể cả trường hợp mã cũ là "05 05" khi sửa thành "5").
 */
const syncSpdvDetailsWithCodes = (validCodes = [], sourceDetails = []) => {
    const exactMetaMap = new Map();
    const looseMetaMap = new Map();

    for (const detail of Array.isArray(sourceDetails) ? sourceDetails : []) {
        if (!detail || typeof detail !== "object") continue;
        const meta = pickDetailMeta(detail);
        const exactCode = normalizeNiceClassCode(detail.maSPDV);
        if (exactCode) {
            exactMetaMap.set(
                exactCode,
                exactMetaMap.has(exactCode) ? mergeDetailMeta(exactMetaMap.get(exactCode), meta) : meta
            );
        }
        const parsed = parseNiceClassInput(detail.maSPDV);
        for (const c of parsed.validCodes) {
            looseMetaMap.set(c, looseMetaMap.has(c) ? mergeDetailMeta(looseMetaMap.get(c), meta) : meta);
        }
    }

    return validCodes.map((code) => {
        const meta = exactMetaMap.get(code) || looseMetaMap.get(code) || {
            danhMucChiTietSPDV: null,
            danhMucSPDV_EN: null,
            soLuongSPDV: null,
        };
        return {
            maSPDV: code,
            danhMucChiTietSPDV: meta.danhMucChiTietSPDV,
            danhMucSPDV_EN: meta.danhMucSPDV_EN,
            soLuongSPDV: meta.soLuongSPDV,
        };
    });
};

const addUniqueToken = (target, seen, raw) => {
    const s = cleanStr(raw);
    if (!s || seen.has(s)) return;
    seen.add(s);
    target.push(s);
};

/**
 * Kiểm tra & (tùy chọn) chuẩn hóa nhóm SP/DV của 1 dòng AutoFill.
 * - sanitize = false (dùng cho evaluateItemMatch / submit / apply): KHÔNG tự sửa ngầm payload cũ;
 *   bắt chặt cả "05 05" còn nằm trong DB, `invalidSPDVTokens`, lẫn mã không có trong `SanPham_DichVu`.
 * - sanitize = true (dùng khi nhân viên sửa ở Bước 4): chuẩn hóa qua `parseNiceClassInput`,
 *   đồng bộ `maSPDVList`, `dsNhomSPDV`, `spdvDetails` (bảo toàn mô tả), xóa `invalidSPDVTokens` khi sạch lỗi.
 */
export const inspectAndSanitizeItemSpdv = async (
    payload = {},
    { validSpdvSet = null, transaction = null, sanitize = false, prevPayload = null, changedFields = null } = {}
) => {
    const src = payload && typeof payload === "object" ? payload : {};
    const effectiveSet = await loadValidSpdvSet(validSpdvSet, transaction);

    if (sanitize) {
        const next = { ...src };
        const changed = changedFields && typeof changedFields === "object" ? changedFields : {};
        const hasSourceDetails =
            (Array.isArray(next.spdvDetails) && next.spdvDetails.length > 0) ||
            (Array.isArray(prevPayload?.spdvDetails) && prevPayload.spdvDetails.length > 0);
        const combinedSourceDetails = [
            ...(Array.isArray(prevPayload?.spdvDetails) ? prevPayload.spdvDetails : []),
            ...(Array.isArray(next.spdvDetails) ? next.spdvDetails : []),
        ];

        const parsedValidCodes = [];
        const parsedValidSeen = new Set();
        const parsedInvalidTokens = [];
        const parsedInvalidSeen = new Set();
        let wasAutoCleaned = false;

        const appendParsed = (res) => {
            if (!res) return;
            if (res.wasAutoCleaned) wasAutoCleaned = true;
            for (const c of res.validCodes) {
                if (!parsedValidSeen.has(c)) {
                    parsedValidSeen.add(c);
                    parsedValidCodes.push(c);
                }
            }
            for (const inv of res.invalidTokens) {
                addUniqueToken(parsedInvalidTokens, parsedInvalidSeen, inv);
            }
        };

        let detailMetaOverride = null;
        if (changed.spdvDetails) {
            detailMetaOverride = new Map();
            const incomingDetails = Array.isArray(next.spdvDetails) ? next.spdvDetails : [];
            for (const d of incomingDetails) {
                if (!d || typeof d !== "object") continue;
                const parsedDetail = parseNiceClassInput(d.maSPDV);
                appendParsed(parsedDetail);
                const meta = pickDetailMeta(d);
                for (const c of parsedDetail.validCodes) {
                    detailMetaOverride.set(
                        c,
                        detailMetaOverride.has(c) ? mergeDetailMeta(detailMetaOverride.get(c), meta) : meta
                    );
                }
            }
            if (changed.maSPDVList) {
                appendParsed(parseNiceClassInput(next.maSPDVList));
            }
        } else if (changed.maSPDVList) {
            appendParsed(parseNiceClassInput(next.maSPDVList));
        } else if (changed.dsNhomSPDV) {
            appendParsed(parseNiceClassInput(next.dsNhomSPDV));
        } else if (next.maSPDVList !== undefined) {
            appendParsed(parseNiceClassInput(next.maSPDVList));
        } else if (next.dsNhomSPDV !== undefined) {
            appendParsed(parseNiceClassInput(next.dsNhomSPDV));
        }

        const { validCodes: dbValidCodes, invalidCodes: dbInvalidCodes } = await validateNiceClassCodes(
            parsedValidCodes,
            effectiveSet,
            { transaction }
        );

        const allInvalid = [...parsedInvalidTokens];
        const allInvalidSeen = new Set(parsedInvalidSeen);
        for (const inv of dbInvalidCodes) {
            addUniqueToken(allInvalid, allInvalidSeen, inv);
        }

        next.maSPDVList = dbValidCodes;
        next.dsNhomSPDV = dbValidCodes.join(", ");

        if (changed.spdvDetails || hasSourceDetails) {
            if (detailMetaOverride) {
                next.spdvDetails = dbValidCodes.map((code) => {
                    const meta = detailMetaOverride.get(code) || {
                        danhMucChiTietSPDV: null,
                        danhMucSPDV_EN: null,
                        soLuongSPDV: null,
                    };
                    return {
                        maSPDV: code,
                        danhMucChiTietSPDV: meta.danhMucChiTietSPDV,
                        danhMucSPDV_EN: meta.danhMucSPDV_EN,
                        soLuongSPDV: meta.soLuongSPDV,
                    };
                });
            } else {
                next.spdvDetails = syncSpdvDetailsWithCodes(dbValidCodes, combinedSourceDetails);
            }
        }

        if (allInvalid.length > 0) {
            next.invalidSPDVTokens = allInvalid;
        } else {
            delete next.invalidSPDVTokens;
        }

        return {
            ok: allInvalid.length === 0,
            payload: next,
            validCodes: dbValidCodes,
            invalidCodes: allInvalid,
            dbInvalidCodes,
            storedInvalidTokens: parsedInvalidTokens,
            wasAutoCleaned,
            errorMessage:
                allInvalid.length > 0
                    ? `Mã nhóm hàng hóa/dịch vụ không hợp lệ hoặc không tồn tại trong danh mục: ${allInvalid.join(", ")} (vui lòng kiểm tra lại, chỉ nhập các mã nhóm 1–45 phân tách bằng dấu phẩy).`
                    : null,
        };
    }

    // Chế độ kiểm tra chặt (sanitize = false): không tự sửa ngầm payload cũ
    const storedInvalidTokens = [];
    const storedInvalidSeen = new Set();
    if (Array.isArray(src.invalidSPDVTokens)) {
        for (const tok of src.invalidSPDVTokens) {
            addUniqueToken(storedInvalidTokens, storedInvalidSeen, tok);
        }
    }

    const rawCodes = [];
    const rawCodeSeen = new Set();
    const pushRawCode = (raw) => {
        const norm = normalizeNiceClassCode(raw);
        if (norm && !rawCodeSeen.has(norm)) {
            rawCodeSeen.add(norm);
            rawCodes.push(norm);
        }
    };

    if (Array.isArray(src.maSPDVList)) {
        for (const c of src.maSPDVList) pushRawCode(c);
    }
    if (Array.isArray(src.spdvDetails)) {
        for (const d of src.spdvDetails) {
            if (d && typeof d === "object") pushRawCode(d.maSPDV);
        }
    }

    const hasListOrDetails = rawCodes.length > 0;
    if (typeof src.dsNhomSPDV === "string" && src.dsNhomSPDV.trim() !== "") {
        const parsedDs = parseNiceClassInput(src.dsNhomSPDV);
        for (const tok of parsedDs.invalidTokens) {
            addUniqueToken(storedInvalidTokens, storedInvalidSeen, tok);
        }
        if (!hasListOrDetails) {
            for (const c of parsedDs.validCodes) pushRawCode(c);
        }
    }

    const { validCodes, invalidCodes: dbInvalidCodes } = await validateNiceClassCodes(
        rawCodes,
        effectiveSet,
        { transaction }
    );

    const allInvalid = [...storedInvalidTokens];
    const allInvalidSeen = new Set(storedInvalidSeen);
    for (const inv of dbInvalidCodes) {
        addUniqueToken(allInvalid, allInvalidSeen, inv);
    }

    return {
        ok: allInvalid.length === 0,
        payload: src,
        validCodes,
        invalidCodes: allInvalid,
        dbInvalidCodes,
        storedInvalidTokens,
        wasAutoCleaned: false,
        errorMessage:
            allInvalid.length > 0
                ? `Mã nhóm hàng hóa/dịch vụ không hợp lệ hoặc không tồn tại trong danh mục: ${allInvalid.join(", ")} (vui lòng kiểm tra lại, chỉ nhập các mã nhóm 1–45 phân tách bằng dấu phẩy).`
                : null,
    };
};

const findInvalidSpdvItems = async (items = [], { validSpdvSet = null, transaction = null } = {}) => {
    const effectiveSet = await loadValidSpdvSet(validSpdvSet, transaction);
    const invalidItems = [];
    for (const item of items || []) {
        const payload = parseJsonSafe(item?.normalizedPayloadJson) || {};
        const check = await inspectAndSanitizeItemSpdv(payload, {
            validSpdvSet: effectiveSet,
            transaction,
            sanitize: false,
        });
        if (!check.ok) {
            invalidItems.push({
                id: item?.id ?? null,
                dongSo: item?.dongSo ?? null,
                soDon: item?.soDon || payload.soDon || null,
                invalidCodes: check.invalidCodes,
            });
        }
    }
    return invalidItems;
};

const formatInvalidSpdvMessage = (invalidItems = [], actionLabel = "trình phê duyệt") => {
    const sample = invalidItems
        .slice(0, 5)
        .map(
            (b) =>
                `dòng ${b.dongSo ?? "?"}${b.soDon ? ` (${b.soDon})` : ""}: ${b.invalidCodes.join(", ")}`
        )
        .join("; ");
    const suffix = invalidItems.length > 5 ? ` và ${invalidItems.length - 5} dòng khác` : "";
    return `Còn ${invalidItems.length} dòng có mã nhóm SP/DV không hợp lệ hoặc không tồn tại trong danh mục (${sample}${suffix}). Vui lòng sửa lại ở Bước 4 trước khi ${actionLabel}.`;
};

const evaluateItemMatch = async ({
    nguonDuLieu,
    raw = {},
    normalized = {},
    rowErrors = [],
    forcedMaDonDangKy = null,
    forcedIdGCN = null,
    context = null,
    previewState = null,
    transaction = null,
}) => {
    const soDon = cleanStr(raw.soDon ?? normalized.soDon);
    const soBang = cleanStr(raw.soBang ?? normalized.soBang);
    const soCongVan = cleanStr(raw.soCongVan ?? normalized.soCongVan);
    const maHoSoTTHC = cleanStr(raw.maHoSoTTHC ?? normalized.maHoSoTTHC);
    const maThamChieuToKhai = cleanStr(raw.maThamChieuToKhai ?? normalized.maThamChieuToKhai);

    const matchedDon = await findActiveDonMatch(
        { soDon, maHoSoTTHC, maDonDangKy: forcedMaDonDangKy },
        transaction,
        false,
        context
    );
    const matchedGCN = await findActiveGCNMatch(
        { idGCN: forcedIdGCN, soBang, soDon },
        transaction,
        false,
        context
    );

    const primaryForLock = nguonDuLieu === "CONG_BAO_B" ? (matchedGCN || matchedDon) : matchedDon;
    const { snapshot, expectedUpdatedAt, spdvRows, chuDonRow } = await buildCurrentDbSnapshot({
        don: matchedDon,
        gcn: matchedGCN,
        context,
        transaction,
    });

    const hardErrors = [...rowErrors];
    const warnings = [...rowErrors];
    let hasHardError = rowErrors.length > 0;
    let hasConflict = false;

    const spdvCheck = await inspectAndSanitizeItemSpdv(normalized, {
        validSpdvSet: context?.validSpdvSet,
        transaction,
        sanitize: false,
    });
    if (!spdvCheck.ok) {
        hasHardError = true;
        const alreadyReportedParserSpdvError =
            spdvCheck.dbInvalidCodes.length === 0 &&
            hardErrors.some((msg) => /^Mã nhóm hàng hóa\/dịch vụ không hợp lệ:/i.test(String(msg || "")));
        if (!alreadyReportedParserSpdvError && spdvCheck.errorMessage) {
            hardErrors.push(spdvCheck.errorMessage);
            warnings.push(spdvCheck.errorMessage);
        }
    }

    const parserNote = cleanStr(raw.luuYTraSoat ?? normalized.luuYTraSoat);
    if (parserNote) {
        warnings.push(parserNote);
    }

    if (cleanStr(normalized.loaiThongBao) === "QUYET_DINH_CHAM_DUT") {
        hasConflict = true;
    }

    if (normalized.canTraSoatTrangThai === true) {
        hasConflict = true;
    }

    if ((nguonDuLieu === "CONG_BAO_A" || nguonDuLieu === "CONG_VAN") && !matchedDon) {
        warnings.push("Chưa tìm thấy đơn đăng ký đang theo dõi khớp với số đơn hoặc mã TTHC.");
        hasConflict = true;
    }
    if (nguonDuLieu === "CONG_BAO_B" && !matchedGCN && !matchedDon) {
        warnings.push("Chưa tìm thấy văn bằng hoặc đơn đăng ký đang theo dõi để cập nhật Công báo B.");
        hasConflict = true;
    }

    if (nguonDuLieu === "CONG_VAN" && matchedDon && soCongVan) {
        const dupCV = await LichSuThamDinh.findOne({
            where: { maDonDangKy: matchedDon.maDonDangKy, soCongVan },
            transaction,
        });
        if (dupCV) {
            warnings.push(
                `Công văn số "${soCongVan}" đã có trong lịch sử thẩm định của đơn ${matchedDon.soDon || matchedDon.maDonDangKy}.`
            );
            hasConflict = true;
        }
    }

    // Kiểm tra lệch tên chủ đơn với danh mục khách hàng (dùng điểm tương đồng tổng quát tránh cảnh báo giả viết tắt)
    const incomingChuDonTen = cleanStr(
        normalized.chuDon?.tenKhachHang ?? normalized.tenChuDonTrenDon ?? normalized.tenKhachHang
    );
    if (matchedDon?.idKhachHang && incomingChuDonTen && snapshot?.tenKhachHang) {
        const ownerSim = computeCompanyNameSimilarity(snapshot.tenKhachHang, incomingChuDonTen);
        if (ownerSim < 80) {
            warnings.push(
                `Tên chủ đơn trên tài liệu ("${incomingChuDonTen}") khác với danh mục khách hàng ("${snapshot.tenKhachHang}"). Thông tin khách hàng hiện có sẽ được giữ nguyên không ghi đè.`
            );
            hasConflict = true;
        }
    }

    const guqNormPreview = normalizeGUQFields({
        giayUyQuyenGoc: normalized.giayUyQuyenGoc,
        maUyQuyen: normalized.maUyQuyen,
        trangThaiBanGocGUQ: normalized.trangThaiBanGocGUQ,
        hanNopBanGocGUQ: normalized.hanNopBanGocGUQ,
        ngayNopBanGocGUQ: normalized.ngayNopBanGocGUQ,
        ngayNopDon: normalized.ngayNopDon || matchedDon?.ngayNopDon,
        isRelaxedIPACMode: true,
    });
    const shouldReservePreviewCode =
        !rowErrors.length && cleanStr(raw.hanhDongDuKien) !== "BO_QUA" && raw.selectedForApply !== false;
    const resolutionPreview = await buildResolutionPreview({
        nguonDuLieu,
        payload: normalized,
        matchedDon,
        guqNorm: guqNormPreview,
        context,
        previewState: shouldReservePreviewCode ? previewState : null,
        transaction,
    });
    if (resolutionPreview.hasConflict) {
        hasConflict = true;
    }
    if (Array.isArray(resolutionPreview.warnings) && resolutionPreview.warnings.length > 0) {
        warnings.push(...resolutionPreview.warnings);
    }

    // Field-level diff cho đơn đã tồn tại
    const diffSummary = matchedDon
        ? computeImp04FieldDiffs({
              don: matchedDon,
              gcn: matchedGCN,
              snapshot,
              spdvRows,
              chuDonRow,
              normalized,
          })
        : { fieldDiffs: [], hasValueDiff: false, hasCriticalValueDiff: false, hasOnlyStatusProgressionDiff: false };

    const explicitHanhDong = cleanStr(raw.hanhDongDuKien);
    const hasValidExplicitAction = Boolean(explicitHanhDong && VALID_HANH_DONG.has(explicitHanhDong));
    let hanhDongDuKien = hasValidExplicitAction ? explicitHanhDong : null;
    let matchStatus = "CHUA_DOI_CHIEU";
    let trangThaiDoiSoat = "CHO_DUYET";
    let selectedForApply = true;

    if (isImp04Source(nguonDuLieu) && matchedDon && !hasHardError) {
        if (diffSummary.fieldDiffs.length === 0 && !normalized.canTraSoatTrangThai && !hasConflict) {
            if (!hanhDongDuKien) hanhDongDuKien = "BO_QUA";
            matchStatus = "MATCH_UNCHANGED";
            trangThaiDoiSoat = "TU_CHOI";
            selectedForApply = raw.selectedForApply !== undefined ? parseBool(raw.selectedForApply, false) : false;
        } else {
            if (!hanhDongDuKien) hanhDongDuKien = "CAP_NHAT_BO_SUNG";
            if (diffSummary.hasCriticalValueDiff) {
                const diffLabels = diffSummary.fieldDiffs
                    .filter((d) => d.kind === "VALUE_DIFF" && d.severity === "CRITICAL")
                    .map((d) => d.label)
                    .join(", ");
                warnings.push(`Có sai khác giá trị với dữ liệu hiện tại ở: ${diffLabels}.`);
                hasConflict = true;
            } else if (diffSummary.hasOnlyStatusProgressionDiff) {
                const statusDiff = diffSummary.fieldDiffs.find((d) => d.field === "trangThaiVuViec");
                if (statusDiff) {
                    warnings.push(
                        `Trạng thái vụ việc cập nhật tiến độ từ "${formatTrangThaiVuViecLabel(statusDiff.currentValue)}" sang "${formatTrangThaiVuViecLabel(statusDiff.incomingValue)}".`
                    );
                }
            } else {
                const statusDiff = diffSummary.fieldDiffs.find(
                    (d) => d.field === "trangThaiVuViec" && d.kind === "VALUE_DIFF" && d.severity === "INFO"
                );
                if (statusDiff) {
                    warnings.push(
                        `Trạng thái vụ việc cập nhật tiến độ từ "${formatTrangThaiVuViecLabel(statusDiff.currentValue)}" sang "${formatTrangThaiVuViecLabel(statusDiff.incomingValue)}".`
                    );
                }
            }

            matchStatus = hasConflict ? "MATCH_CONFLICT" : "MATCH_EXACT";
            trangThaiDoiSoat = hasConflict ? "CAN_TRA_SOAT" : "CHO_DUYET";
            selectedForApply = raw.selectedForApply !== undefined ? parseBool(raw.selectedForApply, true) : true;
        }
    } else {
        if (!hanhDongDuKien) {
            if (nguonDuLieu === "CONG_BAO_A" || nguonDuLieu === "CONG_VAN") {
                hanhDongDuKien = matchedDon ? "CAP_NHAT_BO_SUNG" : "CHUA_XAC_DINH";
            } else if (nguonDuLieu === "CONG_BAO_B") {
                hanhDongDuKien = matchedGCN || matchedDon ? "CAP_NHAT_BO_SUNG" : "CHUA_XAC_DINH";
            } else {
                hanhDongDuKien = matchedDon ? "CAP_NHAT_BO_SUNG" : "TAO_MOI";
            }
        }

        if (hasHardError) {
            matchStatus = "ROW_ERROR";
        } else if (hasConflict) {
            matchStatus = "MATCH_CONFLICT";
        } else if (matchedDon || matchedGCN) {
            matchStatus = "MATCH_EXACT";
        } else if (hanhDongDuKien === "TAO_MOI") {
            matchStatus = "MATCH_NEW";
        }

        trangThaiDoiSoat = hasHardError ? "LOI" : hasConflict ? "CAN_TRA_SOAT" : "CHO_DUYET";
        selectedForApply = hasHardError
            ? false
            : raw.selectedForApply !== undefined
            ? parseBool(raw.selectedForApply, true)
            : true;
    }

    const dedupedWarnings = [...new Set(warnings.filter(Boolean))];
    const snapshotWithPreview = {
        ...(snapshot || {}),
        fieldDiffs: diffSummary.fieldDiffs,
        resolutionPreview,
    };

    return {
        soDon,
        soBang,
        soCongVan,
        maHoSoTTHC,
        maThamChieuToKhai,
        maDonDangKyMatched: matchedDon?.maDonDangKy || null,
        idGCNMatched: matchedGCN?.id || null,
        hanhDongDuKien,
        trangThaiDoiSoat,
        matchStatus,
        selectedForApply,
        luuYTraSoat: dedupedWarnings.length > 0 ? dedupedWarnings.join(" | ") : null,
        loiChiTiet: hasHardError ? [...new Set(hardErrors.filter(Boolean))].join(" | ") : null,
        expectedUpdatedAt: primaryForLock ? expectedUpdatedAt : null,
        currentDbSnapshotJson: snapshotWithPreview,
    };
};

const recomputeBatchStats = async (batchId, { keepStatus = false, transaction = null } = {}) => {
    const batch = await AutoFillImportBatch.findByPk(batchId, { transaction });
    if (!batch) return;

    const items = await AutoFillImportItem.findAll({
        where: { idBatch: batchId },
        attributes: ["trangThaiDoiSoat", "matchStatus", "selectedForApply"],
        raw: true,
        transaction,
    });

    const tongSoBanGhi = items.length;
    const soBanGhiCanTraSoat = items.filter(
        (i) => i.trangThaiDoiSoat === "CAN_TRA_SOAT" || i.matchStatus === "MATCH_CONFLICT"
    ).length;
    const soBanGhiDaApDung = items.filter((i) => i.trangThaiDoiSoat === "DA_AP_DUNG").length;
    const soBanGhiLoi = items.filter(
        (i) => i.trangThaiDoiSoat === "LOI" || i.matchStatus === "ROW_ERROR"
    ).length;
    const soBanGhiHopLe = items.filter(
        (i) => i.matchStatus !== "ROW_ERROR" && i.trangThaiDoiSoat !== "LOI"
    ).length;

    const updateFields = {
        tongSoBanGhi,
        soBanGhiHopLe,
        soBanGhiCanTraSoat,
        soBanGhiDaApDung,
        soBanGhiLoi,
    };

    if (!keepStatus && !LOCKED_BATCH_STATUSES.has(batch.trangThaiBatch) && batch.trangThaiBatch !== "BI_TU_CHOI") {
        if (tongSoBanGhi > 0 && soBanGhiDaApDung === tongSoBanGhi) {
            updateFields.trangThaiBatch = "HOAN_TAT";
        } else if (soBanGhiDaApDung > 0) {
            const remainingPending = items.some((i) => ["CHO_DUYET", "CAN_TRA_SOAT", "DA_DUYET"].includes(i.trangThaiDoiSoat));
            updateFields.trangThaiBatch = remainingPending ? "DA_AP_DUNG_MOT_PHAN" : "HOAN_TAT";
        } else if (!batch.trangThaiBatch || batch.trangThaiBatch === "NHAP") {
            updateFields.trangThaiBatch = "CHO_DOI_SOAT";
        }
    }

    await batch.update(updateFields, { transaction });
};

const generateMaBatch = () =>
    `AF_${dayjs().format("YYYYMMDD_HHmmss")}_${crypto.randomBytes(3).toString("hex").toUpperCase()}`;

const generateCommitCode = (batchId) =>
    `AUTOFILL-${dayjs().format("YYYYMMDD")}-${String(batchId).padStart(4, "0")}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;

const sortAutoFillItemsInMemory = (items = []) =>
    [...items].sort((a, b) => {
        const da = a?.dongSo ?? Number.MAX_SAFE_INTEGER;
        const db = b?.dongSo ?? Number.MAX_SAFE_INTEGER;
        if (da !== db) return da - db;
        return (Number(a?.id) || 0) - (Number(b?.id) || 0);
    });

const cleanupSourceFileSafely = (duongDanFileNguon) => {
    const rel = cleanStr(duongDanFileNguon);
    if (!rel || /[\x00-\x1f\x7f]/.test(rel) || path.isAbsolute(rel)) return;
    const rootDir = path.resolve(UPLOAD_ROOT_DIR);
    const resolvedTarget = path.resolve(rootDir, rel);
    if (!resolvedTarget.startsWith(rootDir + path.sep)) {
        console.warn("[AutoFill] Bỏ qua xóa file nguồn nằm ngoài thư mục upload:", rel);
        return;
    }
    try {
        if (fs.existsSync(resolvedTarget) && fs.statSync(resolvedTarget).isFile()) {
            fs.unlinkSync(resolvedTarget);
        }
    } catch (err) {
        console.warn("[AutoFill] Không thể xóa file nguồn sau khi xóa lô:", err?.message || err);
    }
};

const isStagingAutofillImagePath = (value) => {
    if (typeof value !== "string") return false;
    const normalized = value.trim().replace(/\\/g, "/").replace(/^\/?(?:api\/files\/view\/|uploads\/)/i, "");
    return /^(?:autofill_images|autofill)\/[^/]+$/i.test(normalized) && !normalized.includes("..");
};

const resolveStagingImagePathSafely = (rawRef) => {
    const str = cleanStr(rawRef);
    if (!str || /[\x00-\x1f\x7f]/.test(str)) return null;
    const stripped = str.replace(/\\/g, "/").replace(/^\/?(?:api\/files\/view\/|uploads\/)/i, "");
    if (!stripped || path.isAbsolute(stripped) || stripped.includes("..")) return null;

    const rootDir = path.resolve(UPLOAD_ROOT_DIR);
    const stagingImagesDir = path.resolve(rootDir, "autofill_images");
    const stagingDir = path.resolve(rootDir, "autofill");
    const resolvedTarget = path.resolve(rootDir, stripped);

    if (
        !resolvedTarget.startsWith(stagingImagesDir + path.sep) &&
        !resolvedTarget.startsWith(stagingDir + path.sep)
    ) {
        return null;
    }
    return resolvedTarget;
};

const cleanupStagingImageSafely = (rawRef) => {
    const targetPath = resolveStagingImagePathSafely(rawRef);
    if (!targetPath) return;
    try {
        if (fs.existsSync(targetPath) && fs.statSync(targetPath).isFile()) {
            fs.unlinkSync(targetPath);
        }
    } catch (err) {
        console.warn("[AutoFill] Không thể xóa ảnh staging:", err?.message || err);
    }
};

const promoteStagingImageToBrands = (rawRef) => {
    const targetPath = resolveStagingImagePathSafely(rawRef);
    if (!targetPath || !fs.existsSync(targetPath) || !fs.statSync(targetPath).isFile()) {
        throw new Error("Không tìm thấy file ảnh trích xuất tạm trên máy chủ");
    }
    const stat = fs.statSync(targetPath);
    if (stat.size <= 0 || stat.size > MAX_EMBEDDED_IMAGE_BYTES) {
        throw new Error("Kích thước file ảnh trích xuất không hợp lệ");
    }
    const buf = fs.readFileSync(targetPath);
    return saveBufferToCategory(buf, {
        category: "brands",
        allowedExts: IMAGE_EXTENSIONS,
    });
};

const formatBatchResponse = (batchInstance) => {
    const plain = typeof batchInstance?.toJSON === "function" ? batchInstance.toJSON() : { ...batchInstance };
    plain.ngayApDung = plain.appliedAt || null;
    if (Array.isArray(plain.items)) {
        plain.items = sortAutoFillItemsInMemory(plain.items);
    }
    return plain;
};

export const createAutoFillBatch = async (req, res) => {
    const t = await AutoFillImportBatch.sequelize.transaction();
    let savedFileFullPath = null;
    const savedStagingImageFullPaths = [];
    const cleanupUploadedFiles = () => {
        if (savedFileFullPath && fs.existsSync(savedFileFullPath)) {
            try {
                fs.unlinkSync(savedFileFullPath);
            } catch {}
            savedFileFullPath = null;
        }
        while (savedStagingImageFullPaths.length > 0) {
            const imgPath = savedStagingImageFullPaths.pop();
            if (imgPath && fs.existsSync(imgPath)) {
                try {
                    fs.unlinkSync(imgPath);
                } catch {}
            }
        }
        if (req.file?.path && fs.existsSync(req.file.path)) {
            try {
                fs.unlinkSync(req.file.path);
            } catch {}
        }
    };

    try {
        let body = req.body || {};
        if (typeof body.payload === "string") {
            try {
                body = { ...body, ...JSON.parse(body.payload) };
            } catch {
                cleanupUploadedFiles();
                await t.rollback();
                return res.status(400).json({ message: "Dữ liệu gửi lên không đúng định dạng." });
            }
        }

        const rawImportCode = cleanStr(body.loaiImportCode)?.toUpperCase() || null;
        let nguonDuLieu = cleanStr(body.nguonDuLieu)?.toUpperCase() || null;
        if (!nguonDuLieu && rawImportCode && IMPORT_CODE_TO_NGUON[rawImportCode]) {
            nguonDuLieu = IMPORT_CODE_TO_NGUON[rawImportCode];
        }
        const loaiImportCode = rawImportCode || (nguonDuLieu ? NGUON_TO_IMPORT_CODE[nguonDuLieu] || null : null);

        if (!nguonDuLieu || !VALID_NGUON_DU_LIEU.has(nguonDuLieu)) {
            cleanupUploadedFiles();
            await t.rollback();
            return res.status(400).json({
                message: "Loại nguồn nhập liệu không hợp lệ.",
            });
        }

        let duongDanFileNguon = cleanStr(body.duongDanFileNguon);
        let tenFileNguon = cleanStr(body.tenFileNguon);
        let checksumSha256 = cleanStr(body.checksumSha256);
        let headerValidationJson = body.headerValidationJson || null;
        let parsedSpreadsheetItems = null;

        if (req.file) {
            const buffer = req.file.buffer || fs.readFileSync(req.file.path);
            checksumSha256 = checksumSha256 || crypto.createHash("sha256").update(buffer).digest("hex");
            tenFileNguon = tenFileNguon || req.file.originalname;
            const fileExt = path.extname(req.file.originalname || "").toLowerCase().replace(/^\./, "");

            try {
                const saved = saveBufferToCategory(buffer, {
                    category: "autofill",
                    mimeType: req.file.mimetype,
                    originalName: req.file.originalname,
                    allowedExts: new Set([...ALLOWED_EXTENSIONS, ...AUTOFILL_EXTENSIONS]),
                });
                savedFileFullPath = saved.fullPath;
                duongDanFileNguon = saved.relativePath;

                if (SPREADSHEET_EXTS.has(saved.ext) || SPREADSHEET_EXTS.has(fileExt)) {
                    const parsedResult = parseAutoFillSpreadsheetBuffer(buffer, {
                        originalName: req.file.originalname,
                        nguonDuLieu,
                        loaiImportCode,
                    });
                    headerValidationJson = parsedResult.headerValidationJson;
                    if (!headerValidationJson.valid) {
                        cleanupUploadedFiles();
                        await t.rollback();
                        return res.status(400).json({
                            message: `Tệp thiếu cột bắt buộc: ${headerValidationJson.missingRequiredColumns
                                .map(formatMissingColumnGroupVi)
                                .join(", ")}.`,
                            headerValidationJson,
                        });
                    }
                    parsedSpreadsheetItems = parsedResult.parsedItems;

                    // Trích xuất ảnh mẫu nhãn nhúng trực tiếp trong file `.xlsx` (sheet "Mẫu nhãn" hoặc trên dòng dữ liệu)
                    if ((saved.ext === "xlsx" || fileExt === "xlsx") && Array.isArray(parsedSpreadsheetItems) && parsedSpreadsheetItems.length > 0) {
                        const embeddedRes = await extractEmbeddedImagesFromXlsxBuffer(buffer, {
                            primarySheetName: headerValidationJson.sheetName,
                            headerRowNumber: headerValidationJson.headerRowNumber || 1,
                            dataRowNumbers: parsedSpreadsheetItems.map((it) => it.dongSo),
                        });
                        if (embeddedRes.bySoDon.size > 0 || embeddedRes.byRowNumber.size > 0) {
                            const savedByHash = new Map();
                            const persistEmbeddedImage = (imgEntry) => {
                                const hash = crypto.createHash("sha256").update(imgEntry.buffer).digest("hex");
                                if (savedByHash.has(hash)) return savedByHash.get(hash);
                                const savedImg = saveBufferToCategory(imgEntry.buffer, {
                                    category: "autofill_images",
                                    allowedExts: IMAGE_EXTENSIONS,
                                });
                                savedStagingImageFullPaths.push(savedImg.fullPath);
                                savedByHash.set(hash, savedImg.relativePath);
                                return savedImg.relativePath;
                            };

                            for (const parsedItem of parsedSpreadsheetItems) {
                                const normPayload = parsedItem.normalizedPayloadJson;
                                if (!normPayload || normPayload.linkAnh || normPayload.linkAnhUrl) continue;

                                const normSoDonKey = normalizeSoDon(normPayload.soDon);
                                const matchedImg =
                                    (normSoDonKey ? embeddedRes.bySoDon.get(normSoDonKey) : null) ||
                                    embeddedRes.byRowNumber.get(Number(parsedItem.dongSo)) ||
                                    null;
                                if (!matchedImg) continue;

                                try {
                                    const relPath = persistEmbeddedImage(matchedImg);
                                    normPayload.linkAnh = relPath;
                                    if (!normPayload.tenNhanHieu && normPayload.laNhanHinhThuanTuy === undefined) {
                                        normPayload.laNhanHinhThuanTuy = true;
                                    }
                                } catch (imgSaveErr) {
                                    console.warn(
                                        `[AutoFill] Không thể lưu ảnh nhúng dòng ${parsedItem.dongSo}:`,
                                        imgSaveErr?.message || imgSaveErr
                                    );
                                }
                            }
                        }
                    }
                }
            } catch (err) {
                cleanupUploadedFiles();
                await t.rollback();
                return res.status(400).json({ message: err.message });
            }
            if (req.file.path && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
        }

        let itemsInput = parsedSpreadsheetItems;
        if (!itemsInput) {
            itemsInput = body.items;
            if (typeof itemsInput === "string") {
                try {
                    itemsInput = JSON.parse(itemsInput);
                } catch {
                    cleanupUploadedFiles();
                    await t.rollback();
                    return res.status(400).json({ message: "Danh sách dữ liệu đọc từ tệp không đúng định dạng." });
                }
            }
        }

        if (!Array.isArray(itemsInput) || itemsInput.length === 0) {
            cleanupUploadedFiles();
            await t.rollback();
            return res.status(400).json({ message: "Tệp không có dòng dữ liệu nào để nhập." });
        }

        tenFileNguon = tenFileNguon || `manual_${nguonDuLieu}_${dayjs().format("YYYYMMDD_HHmmss")}.json`;
        if (!checksumSha256) {
            checksumSha256 = crypto
                .createHash("sha256")
                .update(JSON.stringify({ nguonDuLieu, loaiImportCode, items: itemsInput }))
                .digest("hex");
        }

        const forceReimport = parseBool(body.forceReimport, false);
        if (!forceReimport) {
            const existingBatch = await AutoFillImportBatch.findOne({
                where: {
                    checksumSha256,
                    trangThaiBatch: { [Op.in]: ACTIVE_DUPLICATE_CHECKSUM_STATUSES },
                },
                transaction: t,
            });
            if (existingBatch) {
                cleanupUploadedFiles();
                await t.rollback();
                return res.status(409).json({
                    message: `Tệp dữ liệu này đã được nhập trước đó ở lô "${existingBatch.maBatch}" (trạng thái: ${formatBatchStatusVi(existingBatch.trangThaiBatch)}).`,
                    existingBatch: {
                        id: existingBatch.id,
                        maBatch: existingBatch.maBatch,
                        trangThaiBatch: existingBatch.trangThaiBatch,
                        commitCode: existingBatch.commitCode || null,
                    },
                });
            }
        }

        const batch = await AutoFillImportBatch.create(
            {
                maBatch: generateMaBatch(),
                loaiImportCode,
                revision: 1,
                maQuocGia: cleanStr(body.maQuocGia)?.toUpperCase() || "VN",
                loaiDoiTuong: cleanStr(body.loaiDoiTuong)?.toUpperCase() || "NHAN_HIEU",
                nguonDuLieu,
                tenFileNguon,
                duongDanFileNguon,
                checksumSha256,
                soCongBao: cleanStr(body.soCongBao),
                ngayCongBao: cleanDate(body.ngayCongBao),
                trangThaiBatch: "CHO_DOI_SOAT",
                maNhanSuTao: req.user?.maNhanSu || null,
                ghiChu: cleanStr(body.ghiChu),
                headerValidationJson,
            },
            { transaction: t }
        );

        const resolutionContext = await buildBatchResolutionContext(itemsInput, { transaction: t });
        const previewState = createApplyTxState();
        const itemsToCreate = [];
        for (let idx = 0; idx < itemsInput.length; idx++) {
            const raw = itemsInput[idx] && typeof itemsInput[idx] === "object" ? itemsInput[idx] : {};
            const normalized =
                raw.normalizedPayloadJson && typeof raw.normalizedPayloadJson === "object"
                    ? { ...raw.normalizedPayloadJson }
                    : { ...raw };
            const rowErrors = Array.isArray(raw.rowErrors) ? [...raw.rowErrors] : [];

            const evaluated = await evaluateItemMatch({
                nguonDuLieu,
                raw,
                normalized,
                rowErrors,
                context: resolutionContext,
                previewState,
                transaction: t,
            });

            itemsToCreate.push({
                idBatch: batch.id,
                dongSo: cleanInt(raw.dongSo) ?? idx + 1,
                ...evaluated,
                rawExtractedJson: raw.rawExtractedJson ?? raw,
                normalizedPayloadJson: normalized,
            });
        }

        for (const chunk of chunkList(itemsToCreate, 500)) {
            await AutoFillImportItem.bulkCreate(chunk, { transaction: t });
        }
        await recomputeBatchStats(batch.id, { keepStatus: true, transaction: t });
        await writeAutoFillAuditLog({
            batchId: batch.id,
            revision: 1,
            action: "UPLOAD_PARSED",
            req,
            detailJson: {
                nguonDuLieu,
                loaiImportCode,
                tenFileNguon,
                checksumSha256,
                tongSoBanGhi: itemsToCreate.length,
                headerValidationJson,
            },
            transaction: t,
        });
        await t.commit();

        const createdBatch = await AutoFillImportBatch.findByPk(batch.id, {
            include: [{ model: AutoFillImportItem, as: "items" }],
        });

        return res.status(201).json({
            message: "Đã tiếp nhận và đối chiếu lô dữ liệu thành công.",
            data: formatBatchResponse(createdBatch),
        });
    } catch (error) {
        cleanupUploadedFiles();
        if (t && !t.finished) await t.rollback();
        const safeErr = resolveSafeErrorResponse(error, "createAutoFillBatch");
        return res.status(safeErr.status).json({ message: safeErr.message });
    }
};

export const getAutoFillBatches = async (req, res) => {
    try {
        const { nguonDuLieu, loaiImportCode, loaiDoiTuong, trangThaiBatch, searchText, pageIndex = 1, pageSize = 20 } = req.query || {};
        const page = Math.max(1, parseInt(pageIndex, 10) || 1);
        const size = Math.min(Math.max(1, parseInt(pageSize, 10) || 20), 100);
        const offset = (page - 1) * size;

        const where = {};
        if (cleanStr(loaiDoiTuong)) {
            const requestedType = cleanStr(loaiDoiTuong).toUpperCase();
            if (SYSTEM_IMPORT_OBJECT_TYPES.includes(requestedType)) {
                return res.status(400).json({
                    message: "Loại đối tượng Đối tác / Khách hàng thuộc module Import Hệ thống. Vui lòng gọi /api/system-import/batches.",
                });
            }
            where.loaiDoiTuong = requestedType;
        } else {
            where.loaiDoiTuong = { [Op.notIn]: SYSTEM_IMPORT_OBJECT_TYPES };
        }
        if (cleanStr(nguonDuLieu)) where.nguonDuLieu = cleanStr(nguonDuLieu).toUpperCase();
        if (cleanStr(loaiImportCode)) where.loaiImportCode = cleanStr(loaiImportCode).toUpperCase();
        if (cleanStr(trangThaiBatch)) where.trangThaiBatch = cleanStr(trangThaiBatch).toUpperCase();
        if (cleanStr(searchText)) {
            const q = cleanStr(searchText);
            where[Op.or] = [
                { maBatch: { [Op.like]: `%${q}%` } },
                { tenFileNguon: { [Op.like]: `%${q}%` } },
                { soCongBao: { [Op.like]: `%${q}%` } },
                { commitCode: { [Op.like]: `%${q}%` } },
            ];
        }

        const { count: totalItems, rows } = await AutoFillImportBatch.findAndCountAll({
            where,
            order: [["createdAt", "DESC"], ["id", "DESC"]],
            limit: size,
            offset,
        });

        return res.status(200).json({
            data: rows.map(formatBatchResponse),
            pagination: {
                totalItems,
                totalPages: Math.ceil(totalItems / size),
                pageIndex: page,
                pageSize: size,
            },
        });
    } catch (error) {
        const safeErr = resolveSafeErrorResponse(error, "getAutoFillBatches");
        return res.status(safeErr.status).json({ message: safeErr.message });
    }
};

export const getAutoFillBatchDetail = async (req, res) => {
    try {
        const { id } = req.params;
        const { trangThaiDoiSoat, matchStatus } = req.query || {};

        const batch = await AutoFillImportBatch.findByPk(id);
        if (!batch) {
            return res.status(404).json({ message: "Không tìm thấy lô nhập liệu này." });
        }
        if (isSystemImportBatch(batch)) {
            return res.status(400).json({ message: SYSTEM_IMPORT_REDIRECT_MESSAGE });
        }

        const itemWhere = { idBatch: batch.id };
        if (cleanStr(trangThaiDoiSoat)) {
            itemWhere.trangThaiDoiSoat = cleanStr(trangThaiDoiSoat).toUpperCase();
        }
        if (cleanStr(matchStatus)) {
            itemWhere.matchStatus = cleanStr(matchStatus).toUpperCase();
        }

        const items = sortAutoFillItemsInMemory(
            await AutoFillImportItem.findAll({
                where: itemWhere,
            })
        );

        return res.status(200).json({
            ...formatBatchResponse(batch),
            items,
        });
    } catch (error) {
        const safeErr = resolveSafeErrorResponse(error, "getAutoFillBatchDetail");
        return res.status(safeErr.status).json({ message: safeErr.message });
    }
};

const computePayloadDiffSummary = (oldObj = {}, newObj = {}) => {
    const changes = {};
    const keys = new Set([...Object.keys(oldObj || {}), ...Object.keys(newObj || {})]);
    for (const k of keys) {
        if (JSON.stringify(oldObj?.[k] ?? null) !== JSON.stringify(newObj?.[k] ?? null)) {
            changes[k] = { before: oldObj?.[k] ?? null, after: newObj?.[k] ?? null };
        }
    }
    return changes;
};

const lockEditableBatchForReview = async (batchId, transaction) => {
    const batch = await AutoFillImportBatch.findByPk(batchId, {
        transaction,
        lock: transaction.LOCK.UPDATE,
    });
    if (!batch) {
        return { error: { status: 404, message: "Không tìm thấy lô nhập liệu này." } };
    }
    if (isSystemImportBatch(batch)) {
        return { error: { status: 400, message: SYSTEM_IMPORT_REDIRECT_MESSAGE } };
    }
    if (batch.snapshotLockedAt || LOCKED_BATCH_STATUSES.has(batch.trangThaiBatch)) {
        return {
            error: {
                status: 409,
                message: `Lô đang bị khóa (${formatBatchStatusVi(batch.trangThaiBatch)}), cần mở hiệu chỉnh lại trước khi sửa dữ liệu.`,
            },
        };
    }
    return { batch };
};

const seedPreviewStateFromSiblingItems = async (batchId, excludedItemIds = [], transaction = null) => {
    const where = { idBatch: batchId };
    const cleanExcluded = [...new Set((excludedItemIds || []).map(cleanInt).filter(Boolean))];
    if (cleanExcluded.length > 0) {
        where.id = { [Op.notIn]: cleanExcluded };
    }
    const siblings = await AutoFillImportItem.findAll({
        where,
        attributes: [
            "id",
            "hanhDongDuKien",
            "selectedForApply",
            "trangThaiDoiSoat",
            "matchStatus",
            "currentDbSnapshotJson",
        ],
        raw: true,
        transaction,
    });
    const previewState = createApplyTxState();
    for (const s of siblings) {
        if (
            s.selectedForApply === false ||
            s.selectedForApply === 0 ||
            s.hanhDongDuKien === "BO_QUA" ||
            s.trangThaiDoiSoat === "TU_CHOI" ||
            s.matchStatus === "ROW_ERROR"
        ) {
            continue;
        }
        const snap =
            typeof s.currentDbSnapshotJson === "string"
                ? (() => {
                      try {
                          return JSON.parse(s.currentDbSnapshotJson);
                      } catch {
                          return null;
                      }
                  })()
                : s.currentDbSnapshotJson;
        const proposedCode = cleanStr(snap?.resolutionPreview?.proposedMaHoSoVuViec);
        if (proposedCode) {
            previewState.reservedCaseCodes.add(proposedCode.toUpperCase());
        }
    }
    return previewState;
};

const buildNextNormalizedPayload = (currentPayload, incomingPayload, { mergePayload = false } = {}) => {
    const base = currentPayload && typeof currentPayload === "object" ? currentPayload : {};
    const nextPayload = mergePayload ? { ...base, ...incomingPayload } : { ...incomingPayload };
    const hasIncomingKhIdKey = Object.prototype.hasOwnProperty.call(incomingPayload, "idKhachHang");
    const incomingKhIdNum = hasIncomingKhIdKey ? cleanInt(incomingPayload.idKhachHang) : null;

    if (hasIncomingKhIdKey && incomingPayload.idKhachHang === null && nextPayload.chuDon && typeof nextPayload.chuDon === "object") {
        nextPayload.chuDon = { ...nextPayload.chuDon, idKhachHang: null };
    }

    // Chọn khách hàng có sẵn -> tự tắt cờ duyệt tạo mới
    if (incomingKhIdNum && incomingKhIdNum > 0) {
        nextPayload.approveCreateNewCustomer = false;
    } else if (
        Object.prototype.hasOwnProperty.call(incomingPayload, "approveCreateNewCustomer") &&
        parseBool(incomingPayload.approveCreateNewCustomer, false) === true
    ) {
        // Bật duyệt tạo khách hàng mới mà không chọn idKhachHang -> xóa idKhachHang cũ (nếu có)
        nextPayload.approveCreateNewCustomer = true;
        nextPayload.idKhachHang = null;
        if (nextPayload.chuDon && typeof nextPayload.chuDon === "object") {
            nextPayload.chuDon = { ...nextPayload.chuDon, idKhachHang: null };
        }
    }
    return nextPayload;
};

const applyReviewPatchAndReevaluateItem = async ({
    batch,
    item,
    patchInput = {},
    req,
    context = null,
    previewState = null,
    mergePayload = false,
    defaultLyDoHieuChinh = undefined,
    transaction,
}) => {
    if (item.trangThaiDoiSoat === "DA_AP_DUNG") {
        return {
            error: {
                status: 400,
                message: "Dòng dữ liệu này đã được cập nhật vào hệ thống, không thể sửa lại.",
            },
        };
    }

    const {
        normalizedPayloadJson,
        hanhDongDuKien,
        trangThaiDoiSoat,
        selectedForApply,
        lyDoHieuChinh,
        luuYTraSoat,
        maDonDangKyMatched,
        idGCNMatched,
    } = patchInput || {};

    if (hanhDongDuKien !== undefined && !VALID_HANH_DONG.has(hanhDongDuKien)) {
        return { error: { status: 400, message: "Hướng xử lý được chọn không hợp lệ." } };
    }
    if (
        trangThaiDoiSoat !== undefined &&
        (!VALID_ITEM_STATUS.has(trangThaiDoiSoat) || trangThaiDoiSoat === "DA_AP_DUNG")
    ) {
        return { error: { status: 400, message: "Trạng thái rà soát được chọn không hợp lệ." } };
    }

    const fieldChanges = {};
    let payloadEdited = false;
    let effectiveValidSpdvSet = context?.validSpdvSet instanceof Set ? context.validSpdvSet : null;
    const prevWasRowError = item.matchStatus === "ROW_ERROR" || item.trangThaiDoiSoat === "LOI";
    const effectiveReason = lyDoHieuChinh !== undefined ? lyDoHieuChinh : defaultLyDoHieuChinh;

    if (normalizedPayloadJson !== undefined) {
        if (
            !normalizedPayloadJson ||
            typeof normalizedPayloadJson !== "object" ||
            Array.isArray(normalizedPayloadJson)
        ) {
            return { error: { status: 400, message: "Dữ liệu chỉnh sửa gửi lên không hợp lệ." } };
        }
        const prevPayload = parseJsonSafe(item.normalizedPayloadJson) || {};
        let nextPayload = buildNextNormalizedPayload(prevPayload, normalizedPayloadJson, {
            mergePayload,
        });
        const preSanitizeDiff = computePayloadDiffSummary(prevPayload, nextPayload);
        const spdvChanged = Object.keys(preSanitizeDiff).some((k) => SPDV_PAYLOAD_KEYS.has(k));
        if (spdvChanged) {
            effectiveValidSpdvSet = await loadValidSpdvSet(effectiveValidSpdvSet, transaction);
            const spdvRes = await inspectAndSanitizeItemSpdv(nextPayload, {
                validSpdvSet: effectiveValidSpdvSet,
                transaction,
                sanitize: true,
                prevPayload,
                changedFields: preSanitizeDiff,
            });
            nextPayload = { ...spdvRes.payload };
        }
        const payloadDiff = computePayloadDiffSummary(prevPayload, nextPayload);
        const changedKeys = Object.keys(payloadDiff);
        if (changedKeys.length > 0) {
            payloadEdited = true;
            fieldChanges.normalizedPayloadJson = payloadDiff;
            const role = String(req?.user?.role || "").toLowerCase().trim();
            const hasExtractedDataChange = changedKeys.some((k) => !RESOLUTION_CONTROL_PAYLOAD_KEYS.has(k));
            if (
                hasExtractedDataChange &&
                role === "staff" &&
                !cleanStr(effectiveReason) &&
                !cleanStr(item.lyDoHieuChinh)
            ) {
                return {
                    error: {
                        status: 400,
                        message: "Vui lòng nhập lý do khi chỉnh sửa dữ liệu trích xuất.",
                    },
                };
            }
        }
        item.normalizedPayloadJson = nextPayload;
        if (Object.prototype.hasOwnProperty.call(nextPayload, "soDon")) item.soDon = cleanStr(nextPayload.soDon);
        if (Object.prototype.hasOwnProperty.call(nextPayload, "soBang")) item.soBang = cleanStr(nextPayload.soBang);
        if (Object.prototype.hasOwnProperty.call(nextPayload, "soCongVan")) {
            item.soCongVan = cleanStr(nextPayload.soCongVan);
        }
        if (Object.prototype.hasOwnProperty.call(nextPayload, "maHoSoTTHC")) {
            item.maHoSoTTHC = cleanStr(nextPayload.maHoSoTTHC);
        }
        if (Object.prototype.hasOwnProperty.call(nextPayload, "maThamChieuToKhai")) {
            item.maThamChieuToKhai = cleanStr(nextPayload.maThamChieuToKhai);
        }
    }

    if (effectiveReason !== undefined) {
        fieldChanges.lyDoHieuChinh = { before: item.lyDoHieuChinh, after: cleanStr(effectiveReason) };
        item.lyDoHieuChinh = cleanStr(effectiveReason);
    }

    if (selectedForApply !== undefined) {
        const nextSel = parseBool(selectedForApply, true);
        if (nextSel !== Boolean(item.selectedForApply)) {
            fieldChanges.selectedForApply = { before: Boolean(item.selectedForApply), after: nextSel };
        }
        item.selectedForApply = nextSel;
    }

    if (hanhDongDuKien !== undefined) {
        if (hanhDongDuKien !== item.hanhDongDuKien) {
            fieldChanges.hanhDongDuKien = { before: item.hanhDongDuKien, after: hanhDongDuKien };
        }
        item.hanhDongDuKien = hanhDongDuKien;
    }

    if (maDonDangKyMatched !== undefined) item.maDonDangKyMatched = cleanStr(maDonDangKyMatched);
    if (idGCNMatched !== undefined) item.idGCNMatched = cleanInt(idGCNMatched);

    let reevaluated = false;
    if (payloadEdited || maDonDangKyMatched !== undefined || idGCNMatched !== undefined) {
        reevaluated = true;
        const payloadObj = item.normalizedPayloadJson || {};
        const actionForReEval =
            payloadEdited && hanhDongDuKien === undefined && item.hanhDongDuKien === "BO_QUA"
                ? undefined
                : item.hanhDongDuKien;
        const selectedForReEval =
            payloadEdited && selectedForApply === undefined && (item.hanhDongDuKien === "BO_QUA" || prevWasRowError)
                ? undefined
                : item.selectedForApply;
        const evalContext = context || (effectiveValidSpdvSet ? { validSpdvSet: effectiveValidSpdvSet } : null);
        const reEval = await evaluateItemMatch({
            nguonDuLieu: batch.nguonDuLieu,
            raw: {
                hanhDongDuKien: actionForReEval,
                selectedForApply: selectedForReEval,
                luuYTraSoat: luuYTraSoat !== undefined ? luuYTraSoat : cleanStr(payloadObj.luuYTraSoat),
            },
            normalized: payloadObj,
            rowErrors: [],
            forcedMaDonDangKy: item.maDonDangKyMatched,
            forcedIdGCN: item.idGCNMatched,
            context: evalContext,
            previewState,
            transaction,
        });
        item.maDonDangKyMatched = reEval.maDonDangKyMatched;
        item.idGCNMatched = reEval.idGCNMatched;
        item.matchStatus = reEval.matchStatus;
        item.expectedUpdatedAt = reEval.expectedUpdatedAt;
        item.currentDbSnapshotJson = reEval.currentDbSnapshotJson;
        item.loiChiTiet = reEval.loiChiTiet;
        if (hanhDongDuKien === undefined && actionForReEval === undefined) {
            item.hanhDongDuKien = reEval.hanhDongDuKien;
        }
        if (selectedForApply === undefined && selectedForReEval === undefined) {
            item.selectedForApply = reEval.selectedForApply;
        }
        if (trangThaiDoiSoat === undefined) {
            item.trangThaiDoiSoat = reEval.trangThaiDoiSoat;
        }
        if (luuYTraSoat === undefined) {
            item.luuYTraSoat = reEval.luuYTraSoat;
        }
        if (reEval.matchStatus === "ROW_ERROR") {
            item.selectedForApply = false;
            if (trangThaiDoiSoat === undefined || trangThaiDoiSoat !== "TU_CHOI") {
                item.trangThaiDoiSoat = "LOI";
            }
        }
    }

    if (trangThaiDoiSoat !== undefined) {
        if (trangThaiDoiSoat !== item.trangThaiDoiSoat) {
            fieldChanges.trangThaiDoiSoat = { before: item.trangThaiDoiSoat, after: trangThaiDoiSoat };
        }
        item.trangThaiDoiSoat = trangThaiDoiSoat;
    }
    if (luuYTraSoat !== undefined) {
        item.luuYTraSoat = cleanStr(luuYTraSoat);
    }

    await item.save({ transaction });
    return { item, fieldChanges, payloadEdited, reevaluated };
};

export const reviewAutoFillItem = async (req, res) => {
    const t = await AutoFillImportItem.sequelize.transaction();
    try {
        const { id } = req.params;
        const patchInput = req.body || {};

        const item = await AutoFillImportItem.findByPk(id, { transaction: t });
        if (!item) {
            await t.rollback();
            return res.status(404).json({ message: "Không tìm thấy dòng dữ liệu này." });
        }

        const lockRes = await lockEditableBatchForReview(item.idBatch, t);
        if (lockRes.error) {
            await t.rollback();
            return res.status(lockRes.error.status).json({ message: lockRes.error.message });
        }
        const { batch } = lockRes;

        const needsReEval =
            patchInput.normalizedPayloadJson !== undefined ||
            patchInput.maDonDangKyMatched !== undefined ||
            patchInput.idGCNMatched !== undefined;
        let previewState = null;
        if (needsReEval) {
            previewState = await seedPreviewStateFromSiblingItems(batch.id, [item.id], t);
        }

        const reviewRes = await applyReviewPatchAndReevaluateItem({
            batch,
            item,
            patchInput,
            req,
            previewState,
            mergePayload: false,
            transaction: t,
        });
        if (reviewRes.error) {
            await t.rollback();
            return res.status(reviewRes.error.status).json({ message: reviewRes.error.message });
        }

        await recomputeBatchStats(item.idBatch, { keepStatus: true, transaction: t });

        await writeAutoFillAuditLog({
            batchId: batch.id,
            revision: batch.revision || 1,
            action: "ITEM_REVIEWED",
            req,
            detailJson: {
                itemId: item.id,
                dongSo: item.dongSo,
                soDon: item.soDon,
                reevaluated: reviewRes.reevaluated,
                changes: reviewRes.fieldChanges,
            },
            transaction: t,
        });

        await t.commit();

        return res.status(200).json({ message: "Đã lưu thông tin hiệu chỉnh.", data: item });
    } catch (error) {
        if (t && !t.finished) await t.rollback();
        const safeErr = resolveSafeErrorResponse(error, "reviewAutoFillItem");
        return res.status(safeErr.status).json({ message: safeErr.message });
    }
};

export const bulkReviewAutoFillItems = async (req, res) => {
    const t = await AutoFillImportBatch.sequelize.transaction();
    try {
        const { id } = req.params;
        const { items: rawItems, filter, updates } = req.body || {};

        const lockRes = await lockEditableBatchForReview(id, t);
        if (lockRes.error) {
            await t.rollback();
            return res.status(lockRes.error.status).json({ message: lockRes.error.message });
        }
        const { batch } = lockRes;

        const validateBasicFields = (patch = {}) => {
            if (patch.hanhDongDuKien !== undefined && !VALID_HANH_DONG.has(patch.hanhDongDuKien)) {
                return "Hướng xử lý được chọn không hợp lệ.";
            }
            if (
                patch.trangThaiDoiSoat !== undefined &&
                (!VALID_ITEM_STATUS.has(patch.trangThaiDoiSoat) || patch.trangThaiDoiSoat === "DA_AP_DUNG")
            ) {
                return "Trạng thái rà soát được chọn không hợp lệ.";
            }
            if (
                patch.normalizedPayloadJson !== undefined &&
                (!patch.normalizedPayloadJson ||
                    typeof patch.normalizedPayloadJson !== "object" ||
                    Array.isArray(patch.normalizedPayloadJson))
            ) {
                return "Dữ liệu chỉnh sửa gửi lên không hợp lệ.";
            }
            return null;
        };

        let updatedCount = 0;
        let reevaluatedCount = 0;
        let updatedItems = [];
        let auditDetail = {};

        if (Array.isArray(rawItems) && rawItems.length > 0) {
            const ids = [...new Set(rawItems.map((x) => cleanInt(x?.id)).filter(Boolean))];
            if (ids.length === 0) {
                await t.rollback();
                return res.status(400).json({ message: "Danh sách dòng cần cập nhật không hợp lệ." });
            }

            for (const entry of rawItems) {
                const errMsg = validateBasicFields(entry || {});
                if (errMsg) {
                    await t.rollback();
                    return res.status(400).json({ message: errMsg });
                }
            }

            const dbItems = sortAutoFillItemsInMemory(
                await AutoFillImportItem.findAll({
                    where: { idBatch: batch.id, id: { [Op.in]: ids } },
                    transaction: t,
                })
            );
            const entryById = new Map();
            for (const entry of rawItems) {
                const itemId = cleanInt(entry?.id);
                if (itemId) entryById.set(itemId, entry);
            }

            const editableItems = dbItems.filter((row) => row.trangThaiDoiSoat !== "DA_AP_DUNG");
            const needsReEval = rawItems.some(
                (entry) =>
                    entry?.normalizedPayloadJson !== undefined ||
                    entry?.maDonDangKyMatched !== undefined ||
                    entry?.idGCNMatched !== undefined
            );

            let resolutionContext = null;
            let previewState = null;
            if (needsReEval && editableItems.length > 0) {
                const preloadItems = editableItems.map((row) => {
                    const entry = entryById.get(Number(row.id)) || {};
                    const nextPayload =
                        entry.normalizedPayloadJson !== undefined
                            ? buildNextNormalizedPayload(row.normalizedPayloadJson, entry.normalizedPayloadJson, {
                                  mergePayload: true,
                              })
                            : row.normalizedPayloadJson || {};
                    return {
                        soDon: nextPayload.soDon ?? row.soDon,
                        soBang: nextPayload.soBang ?? row.soBang,
                        maHoSoTTHC: nextPayload.maHoSoTTHC ?? row.maHoSoTTHC,
                        maDonDangKyMatched:
                            entry.maDonDangKyMatched !== undefined ? entry.maDonDangKyMatched : row.maDonDangKyMatched,
                        idGCNMatched: entry.idGCNMatched !== undefined ? entry.idGCNMatched : row.idGCNMatched,
                        normalizedPayloadJson: nextPayload,
                    };
                });
                resolutionContext = await buildBatchResolutionContext(preloadItems, { transaction: t });
                previewState = await seedPreviewStateFromSiblingItems(
                    batch.id,
                    editableItems.map((r) => r.id),
                    t
                );
            }

            const updatedIds = [];
            const sampleChanges = [];
            for (const row of editableItems) {
                const entry = entryById.get(Number(row.id));
                if (!entry) continue;

                const reviewRes = await applyReviewPatchAndReevaluateItem({
                    batch,
                    item: row,
                    patchInput: entry,
                    req,
                    context: resolutionContext,
                    previewState,
                    mergePayload: true,
                    transaction: t,
                });
                if (reviewRes.error) {
                    await t.rollback();
                    return res.status(reviewRes.error.status).json({ message: reviewRes.error.message });
                }
                updatedCount += 1;
                if (reviewRes.reevaluated) reevaluatedCount += 1;
                updatedIds.push(row.id);
                updatedItems.push(reviewRes.item);
                if (sampleChanges.length < 20) {
                    sampleChanges.push({
                        itemId: row.id,
                        dongSo: row.dongSo,
                        soDon: row.soDon,
                        reevaluated: reviewRes.reevaluated,
                        changes: reviewRes.fieldChanges,
                    });
                }
            }

            auditDetail = {
                mode: "ITEMS_LIST",
                requestedCount: rawItems.length,
                updatedCount,
                reevaluatedCount,
                sampleIds: updatedIds.slice(0, 50),
                sampleChanges,
            };
        } else if (filter && typeof filter === "object" && updates && typeof updates === "object") {
            const errMsg = validateBasicFields(updates);
            if (errMsg) {
                await t.rollback();
                return res.status(400).json({ message: errMsg });
            }

            const where = {
                idBatch: batch.id,
                trangThaiDoiSoat: { [Op.ne]: "DA_AP_DUNG" },
            };
            if (Array.isArray(filter.ids) && filter.ids.length > 0) {
                const cleanIds = filter.ids.map(cleanInt).filter(Boolean);
                if (cleanIds.length > 0) where.id = { [Op.in]: cleanIds };
            }
            if (cleanStr(filter.matchStatus)) {
                where.matchStatus = cleanStr(filter.matchStatus).toUpperCase();
            }
            if (cleanStr(filter.trangThaiDoiSoat)) {
                const requestedStatus = cleanStr(filter.trangThaiDoiSoat).toUpperCase();
                if (requestedStatus !== "DA_AP_DUNG") {
                    where.trangThaiDoiSoat = requestedStatus;
                }
            }
            if (cleanStr(filter.hanhDongDuKien)) {
                where.hanhDongDuKien = cleanStr(filter.hanhDongDuKien).toUpperCase();
            }

            const needsReEval =
                updates.normalizedPayloadJson !== undefined ||
                updates.maDonDangKyMatched !== undefined ||
                updates.idGCNMatched !== undefined;

            if (needsReEval) {
                const matchedRows = sortAutoFillItemsInMemory(
                    await AutoFillImportItem.findAll({
                        where,
                        transaction: t,
                    })
                );
                const preloadItems = matchedRows.map((row) => {
                    const nextPayload =
                        updates.normalizedPayloadJson !== undefined
                            ? buildNextNormalizedPayload(row.normalizedPayloadJson, updates.normalizedPayloadJson, {
                                  mergePayload: true,
                              })
                            : row.normalizedPayloadJson || {};
                    return {
                        soDon: nextPayload.soDon ?? row.soDon,
                        soBang: nextPayload.soBang ?? row.soBang,
                        maHoSoTTHC: nextPayload.maHoSoTTHC ?? row.maHoSoTTHC,
                        maDonDangKyMatched:
                            updates.maDonDangKyMatched !== undefined
                                ? updates.maDonDangKyMatched
                                : row.maDonDangKyMatched,
                        idGCNMatched:
                            updates.idGCNMatched !== undefined ? updates.idGCNMatched : row.idGCNMatched,
                        normalizedPayloadJson: nextPayload,
                    };
                });

                const resolutionContext =
                    matchedRows.length > 0
                        ? await buildBatchResolutionContext(preloadItems, { transaction: t })
                        : null;
                const previewState =
                    matchedRows.length > 0
                        ? await seedPreviewStateFromSiblingItems(
                              batch.id,
                              matchedRows.map((r) => r.id),
                              t
                          )
                        : null;

                const sampleIds = [];
                for (const row of matchedRows) {
                    const reviewRes = await applyReviewPatchAndReevaluateItem({
                        batch,
                        item: row,
                        patchInput: updates,
                        req,
                        context: resolutionContext,
                        previewState,
                        mergePayload: true,
                        transaction: t,
                    });
                    if (reviewRes.error) {
                        await t.rollback();
                        return res.status(reviewRes.error.status).json({ message: reviewRes.error.message });
                    }
                    updatedCount += 1;
                    if (reviewRes.reevaluated) reevaluatedCount += 1;
                    sampleIds.push(row.id);
                    updatedItems.push(reviewRes.item);
                }

                auditDetail = {
                    mode: "FILTER_UPDATES",
                    filter,
                    updates,
                    updatedCount,
                    reevaluatedCount,
                    sampleIds: sampleIds.slice(0, 50),
                };
            } else {
                const patch = {};
                if (updates.selectedForApply !== undefined) {
                    patch.selectedForApply = parseBool(updates.selectedForApply, true);
                }
                if (updates.hanhDongDuKien !== undefined) {
                    patch.hanhDongDuKien = updates.hanhDongDuKien;
                }
                if (updates.trangThaiDoiSoat !== undefined) {
                    patch.trangThaiDoiSoat = updates.trangThaiDoiSoat;
                }
                if (updates.lyDoHieuChinh !== undefined) {
                    patch.lyDoHieuChinh = cleanStr(updates.lyDoHieuChinh);
                }
                if (updates.luuYTraSoat !== undefined) {
                    patch.luuYTraSoat = cleanStr(updates.luuYTraSoat);
                }

                if (Object.keys(patch).length === 0) {
                    await t.rollback();
                    return res.status(400).json({ message: "Chưa cung cấp trường nào để cập nhật hàng loạt." });
                }

                const [affected] = await AutoFillImportItem.update(patch, {
                    where,
                    transaction: t,
                });
                updatedCount = Number(affected || 0);
                auditDetail = {
                    mode: "FILTER_UPDATES",
                    filter,
                    updates: patch,
                    updatedCount,
                    reevaluatedCount: 0,
                };
            }
        } else {
            await t.rollback();
            return res.status(400).json({
                message: "Vui lòng truyền danh sách `items` hoặc cặp `filter` + `updates` để cập nhật hàng loạt.",
            });
        }

        await recomputeBatchStats(batch.id, { keepStatus: true, transaction: t });
        await writeAutoFillAuditLog({
            batchId: batch.id,
            revision: batch.revision || 1,
            action: "BULK_ITEM_REVIEWED",
            req,
            detailJson: auditDetail,
            transaction: t,
        });

        await t.commit();
        const refreshedBatch = await AutoFillImportBatch.findByPk(batch.id);
        return res.status(200).json({
            message: `Đã cập nhật hàng loạt ${updatedCount} dòng dữ liệu.`,
            updatedCount,
            reevaluatedCount,
            ...(updatedItems.length > 0 ? { items: updatedItems } : {}),
            batch: formatBatchResponse(refreshedBatch),
        });
    } catch (error) {
        if (t && !t.finished) await t.rollback();
        const safeErr = resolveSafeErrorResponse(error, "bulkReviewAutoFillItems");
        return res.status(safeErr.status).json({ message: safeErr.message });
    }
};

export const getAutoFillSettings = async (req, res) => {
    try {
        const setting = await getAutoFillApprovalSetting({ bypassCache: false });
        const role = String(req.user?.role || "").trim().toLowerCase();
        const isApprover = role === "admin" || role === "ceo";
        const [pendingApprovalCount, pendingSystemApprovalCount] = isApprover
            ? await Promise.all([
                  AutoFillImportBatch.count({
                      where: {
                          trangThaiBatch: "CHO_PHE_DUYET",
                          loaiDoiTuong: { [Op.notIn]: SYSTEM_IMPORT_OBJECT_TYPES },
                      },
                  }),
                  AutoFillImportBatch.count({
                      where: {
                          trangThaiBatch: "CHO_PHE_DUYET",
                          loaiDoiTuong: { [Op.in]: SYSTEM_IMPORT_OBJECT_TYPES },
                      },
                  }),
              ])
            : [0, 0];

        return res.status(200).json({
            requireApproval: setting.requireApproval,
            updatedAt: setting.updatedAt,
            updatedBy: setting.updatedBy,
            pendingApprovalCount,
            pendingSystemApprovalCount,
        });
    } catch (error) {
        const safeErr = resolveSafeErrorResponse(error, "getAutoFillSettings");
        return res.status(safeErr.status).json({ message: safeErr.message });
    }
};

export const updateAutoFillSettings = async (req, res) => {
    if (typeof req.body?.requireApproval !== "boolean") {
        return res.status(400).json({
            message: "Giá trị requireApproval không hợp lệ (bắt buộc là true hoặc false).",
        });
    }

    const t = await AutoFillImportBatch.sequelize.transaction();
    try {
        const updated = await updateAutoFillApprovalSetting({
            requireApproval: req.body.requireApproval,
            actorMaNhanSu: req.user?.maNhanSu || null,
            transaction: t,
        });
        const [pendingApprovalCount, pendingSystemApprovalCount] = await Promise.all([
            AutoFillImportBatch.count({
                where: {
                    trangThaiBatch: "CHO_PHE_DUYET",
                    loaiDoiTuong: { [Op.notIn]: SYSTEM_IMPORT_OBJECT_TYPES },
                },
                transaction: t,
            }),
            AutoFillImportBatch.count({
                where: {
                    trangThaiBatch: "CHO_PHE_DUYET",
                    loaiDoiTuong: { [Op.in]: SYSTEM_IMPORT_OBJECT_TYPES },
                },
                transaction: t,
            }),
        ]);
        await t.commit();

        return res.status(200).json({
            message: updated.requireApproval
                ? "Đã bật chế độ phê duyệt cho module AutoFill."
                : "Đã tắt chế độ phê duyệt cho module AutoFill.",
            data: {
                requireApproval: updated.requireApproval,
                updatedAt: updated.updatedAt,
                updatedBy: updated.updatedBy,
                pendingApprovalCount,
                pendingSystemApprovalCount,
            },
        });
    } catch (error) {
        if (t && !t.finished) await t.rollback();
        const safeErr = resolveSafeErrorResponse(error, "updateAutoFillSettings");
        return res.status(safeErr.status).json({ message: safeErr.message });
    }
};

export const submitAutoFillBatch = async (req, res) => {
    try {
        const { requireApproval } = await getAutoFillApprovalSetting({ bypassCache: true });
        if (!requireApproval) {
            return res.status(409).json({
                message: "Chế độ phê duyệt đang tạm tắt. Vui lòng thực hiện nhập liệu trực tiếp.",
                code: "APPROVAL_DISABLED",
            });
        }
    } catch (error) {
        const safeErr = resolveSafeErrorResponse(error, "submitAutoFillBatch");
        return res.status(safeErr.status).json({ message: safeErr.message });
    }

    const t = await AutoFillImportBatch.sequelize.transaction();
    try {
        const { id } = req.params;
        const batch = await AutoFillImportBatch.findByPk(id, {
            transaction: t,
            lock: t.LOCK.UPDATE,
        });
        if (!batch) {
            await t.rollback();
            return res.status(404).json({ message: "Không tìm thấy lô nhập liệu này." });
        }
        if (isSystemImportBatch(batch)) {
            await t.rollback();
            return res.status(400).json({ message: SYSTEM_IMPORT_REDIRECT_MESSAGE });
        }

        if (FINALIZED_BATCH_STATUSES.has(batch.trangThaiBatch)) {
            await t.rollback();
            return res.status(409).json({ message: "Lô này đã cập nhật hoàn tất vào hệ thống, không thể trình duyệt lại." });
        }
        if (batch.trangThaiBatch === "CHO_PHE_DUYET") {
            await t.rollback();
            return res.status(409).json({ message: "Lô này đang chờ Quản lý phê duyệt." });
        }

        const items = sortAutoFillItemsInMemory(
            await AutoFillImportItem.findAll({
                where: { idBatch: batch.id },
                transaction: t,
            })
        );

        const selectedItems = items.filter(
            (i) => i.selectedForApply && i.hanhDongDuKien !== "BO_QUA" && i.trangThaiDoiSoat !== "TU_CHOI"
        );
        if (selectedItems.length === 0) {
            await t.rollback();
            return res.status(400).json({ message: "Chưa có dòng hợp lệ nào được chọn để trình phê duyệt." });
        }

        const blockingItems = selectedItems.filter(
            (i) =>
                i.matchStatus === "ROW_ERROR" ||
                i.trangThaiDoiSoat === "LOI" ||
                i.hanhDongDuKien === "CHUA_XAC_DINH"
        );
        if (blockingItems.length > 0) {
            await t.rollback();
            return res.status(400).json({
                message: `Vẫn còn ${blockingItems.length} dòng đang chọn bị lỗi dữ liệu hoặc chưa chọn hướng xử lý.`,
                blockingItems: blockingItems.map((i) => ({
                    id: i.id,
                    dongSo: i.dongSo,
                    soDon: i.soDon,
                    matchStatus: i.matchStatus,
                    hanhDongDuKien: i.hanhDongDuKien,
                    luuYTraSoat: i.luuYTraSoat,
                })),
            });
        }

        const unapprovedNewCustomerItems = findUnapprovedNewCustomerItems(batch, selectedItems);
        if (unapprovedNewCustomerItems.length > 0) {
            await t.rollback();
            return res.status(400).json({
                message: formatUnapprovedCustomerMessage(unapprovedNewCustomerItems),
                unapprovedCustomerItems: unapprovedNewCustomerItems,
            });
        }

        // Refresh nhẹ expectedUpdatedAt & snapshot DB tại thời điểm khóa snapshot (dùng context preload tránh N+1)
        const submitContext = await buildBatchResolutionContext(selectedItems, { transaction: t });
        const invalidSpdvItems = await findInvalidSpdvItems(selectedItems, {
            validSpdvSet: submitContext.validSpdvSet,
            transaction: t,
        });
        if (invalidSpdvItems.length > 0) {
            await t.rollback();
            return res.status(400).json({
                message: formatInvalidSpdvMessage(invalidSpdvItems, "trình phê duyệt"),
                invalidSpdvItems,
            });
        }
        const submitPreviewState = createApplyTxState();
        for (const item of selectedItems) {
            const matchedDon = item.maDonDangKyMatched
                ? await findActiveDonMatch({ maDonDangKy: item.maDonDangKyMatched }, t, false, submitContext)
                : await findActiveDonMatch({ soDon: item.soDon, maHoSoTTHC: item.maHoSoTTHC }, t, false, submitContext);
            const matchedGCN = item.idGCNMatched
                ? await findActiveGCNMatch({ idGCN: item.idGCNMatched }, t, false, submitContext)
                : await findActiveGCNMatch({ soBang: item.soBang, soDon: item.soDon }, t, false, submitContext);
            const { snapshot, expectedUpdatedAt, spdvRows, chuDonRow } = await buildCurrentDbSnapshot({
                don: matchedDon,
                gcn: matchedGCN,
                context: submitContext,
                transaction: t,
            });
            const payload =
                item.normalizedPayloadJson && typeof item.normalizedPayloadJson === "object"
                    ? item.normalizedPayloadJson
                    : {};
            const diffSummary = matchedDon
                ? computeImp04FieldDiffs({
                      don: matchedDon,
                      gcn: matchedGCN,
                      snapshot,
                      spdvRows,
                      chuDonRow,
                      normalized: payload,
                  })
                : { fieldDiffs: [] };
            const guqNormSubmit = normalizeGUQFields({
                giayUyQuyenGoc: payload.giayUyQuyenGoc,
                maUyQuyen: payload.maUyQuyen,
                trangThaiBanGocGUQ: payload.trangThaiBanGocGUQ,
                hanNopBanGocGUQ: payload.hanNopBanGocGUQ,
                ngayNopBanGocGUQ: payload.ngayNopBanGocGUQ,
                ngayNopDon: payload.ngayNopDon || matchedDon?.ngayNopDon,
                isRelaxedIPACMode: true,
            });
            const resolutionPreview = await buildResolutionPreview({
                nguonDuLieu: batch.nguonDuLieu,
                payload,
                matchedDon,
                guqNorm: guqNormSubmit,
                context: submitContext,
                previewState: submitPreviewState,
                transaction: t,
            });
            await item.update(
                {
                    maDonDangKyMatched: matchedDon?.maDonDangKy || item.maDonDangKyMatched,
                    idGCNMatched: matchedGCN?.id || item.idGCNMatched,
                    expectedUpdatedAt: batch.nguonDuLieu === "CONG_BAO_B"
                        ? (matchedGCN?.updatedAt || matchedDon?.updatedAt || expectedUpdatedAt)
                        : (matchedDon?.updatedAt || expectedUpdatedAt),
                    currentDbSnapshotJson: {
                        ...(snapshot || {}),
                        fieldDiffs: diffSummary.fieldDiffs,
                        resolutionPreview,
                    },
                },
                { transaction: t }
            );
        }

        const now = new Date();
        await batch.update(
            {
                trangThaiBatch: "CHO_PHE_DUYET",
                maNhanSuTrinh: req.user?.maNhanSu || null,
                submittedAt: now,
                snapshotLockedAt: now,
                lyDoTuChoi: null,
            },
            { transaction: t }
        );

        await writeAutoFillAuditLog({
            batchId: batch.id,
            revision: batch.revision || 1,
            action: "SUBMITTED",
            req,
            detailJson: {
                selectedCount: selectedItems.length,
                snapshotLockedAt: now.toISOString(),
            },
            transaction: t,
        });

        await t.commit();
        const refreshed = await AutoFillImportBatch.findByPk(batch.id, {
            include: [{ model: AutoFillImportItem, as: "items" }],
        });
        return res.status(200).json({
            message: "Đã gửi lô dữ liệu chờ Quản lý phê duyệt.",
            data: formatBatchResponse(refreshed),
        });
    } catch (error) {
        if (t && !t.finished) await t.rollback();
        const safeErr = resolveSafeErrorResponse(error, "submitAutoFillBatch");
        return res.status(safeErr.status).json({ message: safeErr.message });
    }
};

export const rejectAutoFillBatch = async (req, res) => {
    const t = await AutoFillImportBatch.sequelize.transaction();
    try {
        const { id } = req.params;
        const cleanReason = cleanStr(req.body?.lyDoTuChoi);
        if (!cleanReason) {
            await t.rollback();
            return res.status(400).json({ message: "Vui lòng nhập lý do trả về để nhân viên kiểm tra lại." });
        }

        const batch = await AutoFillImportBatch.findByPk(id, {
            transaction: t,
            lock: t.LOCK.UPDATE,
        });
        if (!batch) {
            await t.rollback();
            return res.status(404).json({ message: "Không tìm thấy lô nhập liệu này." });
        }
        if (isSystemImportBatch(batch)) {
            await t.rollback();
            return res.status(400).json({ message: SYSTEM_IMPORT_REDIRECT_MESSAGE });
        }

        if (batch.trangThaiBatch !== "CHO_PHE_DUYET") {
            await t.rollback();
            return res.status(409).json({
                message: `Chỉ có thể từ chối lô đang chờ phê duyệt (trạng thái hiện tại: ${formatBatchStatusVi(batch.trangThaiBatch)}).`,
            });
        }

        await batch.update(
            {
                trangThaiBatch: "BI_TU_CHOI",
                lyDoTuChoi: cleanReason,
                maNhanSuDuyet: req.user?.maNhanSu || null,
            },
            { transaction: t }
        );

        await writeAutoFillAuditLog({
            batchId: batch.id,
            revision: batch.revision || 1,
            action: "REJECTED",
            req,
            detailJson: { lyDoTuChoi: cleanReason },
            transaction: t,
        });

        await t.commit();
        return res.status(200).json({
            message: "Đã trả về lô nhập liệu.",
            data: formatBatchResponse(batch),
        });
    } catch (error) {
        if (t && !t.finished) await t.rollback();
        const safeErr = resolveSafeErrorResponse(error, "rejectAutoFillBatch");
        return res.status(safeErr.status).json({ message: safeErr.message });
    }
};

export const reviseAutoFillBatch = async (req, res) => {
    const t = await AutoFillImportBatch.sequelize.transaction();
    try {
        const { id } = req.params;
        const batch = await AutoFillImportBatch.findByPk(id, {
            transaction: t,
            lock: t.LOCK.UPDATE,
        });
        if (!batch) {
            await t.rollback();
            return res.status(404).json({ message: "Không tìm thấy lô nhập liệu này." });
        }
        if (isSystemImportBatch(batch)) {
            await t.rollback();
            return res.status(400).json({ message: SYSTEM_IMPORT_REDIRECT_MESSAGE });
        }

        if (FINALIZED_BATCH_STATUSES.has(batch.trangThaiBatch)) {
            await t.rollback();
            return res.status(409).json({ message: "Lô này đã cập nhật hoàn tất vào hệ thống, không thể mở hiệu chỉnh lại." });
        }

        if (batch.trangThaiBatch === "CHO_PHE_DUYET") {
            const role = String(req.user?.role || "").toLowerCase().trim();
            const isSubmitter = batch.maNhanSuTrinh && batch.maNhanSuTrinh === req.user?.maNhanSu;
            if (!isSubmitter && role !== "admin" && role !== "ceo" && role !== "manager") {
                await t.rollback();
                return res.status(403).json({
                    message: "Chỉ người đã trình hoặc Quản lý/Admin mới có quyền rút lô đang chờ duyệt về hiệu chỉnh.",
                });
            }
        } else if (batch.trangThaiBatch !== "BI_TU_CHOI" && batch.trangThaiBatch !== "CHO_DOI_SOAT") {
            await t.rollback();
            return res.status(409).json({
                message: `Không thể mở hiệu chỉnh từ trạng thái "${formatBatchStatusVi(batch.trangThaiBatch)}".`,
            });
        }

        const nextRevision = (Number(batch.revision) || 1) + 1;
        await batch.update(
            {
                revision: nextRevision,
                trangThaiBatch: "CHO_DOI_SOAT",
                snapshotLockedAt: null,
            },
            { transaction: t }
        );

        await writeAutoFillAuditLog({
            batchId: batch.id,
            revision: nextRevision,
            action: "REVISED",
            req,
            detailJson: {
                previousStatus: batch.trangThaiBatch,
                newRevision: nextRevision,
                ghiChu: cleanStr(req.body?.ghiChu),
            },
            transaction: t,
        });

        await t.commit();
        return res.status(200).json({
            message: "Đã mở lại lô để tiếp tục hiệu chỉnh.",
            data: formatBatchResponse(batch),
        });
    } catch (error) {
        if (t && !t.finished) await t.rollback();
        const safeErr = resolveSafeErrorResponse(error, "reviseAutoFillBatch");
        return res.status(safeErr.status).json({ message: safeErr.message });
    }
};

export const getAutoFillBatchAuditLogs = async (req, res) => {
    try {
        const { id } = req.params;
        const batch = await AutoFillImportBatch.findByPk(id, { attributes: ["id", "maBatch", "loaiDoiTuong"] });
        if (!batch) {
            return res.status(404).json({ message: "Không tìm thấy lô nhập liệu này." });
        }
        if (isSystemImportBatch(batch)) {
            return res.status(400).json({ message: SYSTEM_IMPORT_REDIRECT_MESSAGE });
        }

        const logs = await AutoFillAuditLog.findAll({
            where: { batchId: batch.id },
            order: [["createdAt", "DESC"], ["id", "DESC"]],
        });

        return res.status(200).json({
            batchId: batch.id,
            maBatch: batch.maBatch,
            data: logs,
        });
    } catch (error) {
        const safeErr = resolveSafeErrorResponse(error, "getAutoFillBatchAuditLogs");
        return res.status(safeErr.status).json({ message: safeErr.message });
    }
};

export const deleteAutoFillBatch = async (req, res) => {
    const rawId = String(req.params?.id ?? "").trim();
    const batchId = /^\d+$/.test(rawId) ? Number.parseInt(rawId, 10) : NaN;
    if (!Number.isSafeInteger(batchId) || batchId <= 0) {
        return res.status(400).json({ message: "Mã lô nhập liệu không hợp lệ." });
    }

    const t = await AutoFillImportBatch.sequelize.transaction();
    try {
        const batch = await AutoFillImportBatch.findByPk(batchId, {
            transaction: t,
            lock: t.LOCK.UPDATE,
        });
        if (!batch) {
            await t.rollback();
            return res.status(404).json({ message: "Không tìm thấy lô nhập liệu này." });
        }
        if (isSystemImportBatch(batch)) {
            await t.rollback();
            return res.status(400).json({ message: SYSTEM_IMPORT_REDIRECT_MESSAGE });
        }

        const statusUpper = String(batch.trangThaiBatch || "").toUpperCase();
        const isBatchApplied =
            APPLIED_BATCH_STATUSES_BLOCK_DELETE.has(statusUpper) ||
            Number(batch.soBanGhiDaApDung || 0) > 0 ||
            batch.appliedAt != null ||
            batch.commitCode != null;

        if (isBatchApplied) {
            await t.rollback();
            return res.status(409).json({ message: "Không thể xóa lô đã cập nhật dữ liệu vào hệ thống." });
        }

        const appliedItemCount = await AutoFillImportItem.count({
            where: {
                idBatch: batch.id,
                [Op.or]: [
                    { trangThaiDoiSoat: "DA_AP_DUNG" },
                    { appliedAt: { [Op.ne]: null } },
                ],
            },
            transaction: t,
        });
        if (appliedItemCount > 0) {
            await t.rollback();
            return res.status(409).json({ message: "Không thể xóa lô đã cập nhật dữ liệu vào hệ thống." });
        }

        const duongDanFileNguon = batch.duongDanFileNguon;
        const maBatch = batch.maBatch;

        const batchItemsForCleanup = await AutoFillImportItem.findAll({
            where: { idBatch: batch.id },
            attributes: ["normalizedPayloadJson"],
            raw: true,
            transaction: t,
        });
        const stagingImagePaths = new Set();
        for (const row of batchItemsForCleanup) {
            const payload =
                typeof row.normalizedPayloadJson === "string"
                    ? (() => {
                          try {
                              return JSON.parse(row.normalizedPayloadJson);
                          } catch {
                              return null;
                          }
                      })()
                    : row.normalizedPayloadJson;
            const candidate = cleanStr(payload?.linkAnh);
            if (candidate && isStagingAutofillImagePath(candidate)) {
                stagingImagePaths.add(candidate);
            }
        }

        await AutoFillImportItem.destroy({ where: { idBatch: batch.id }, transaction: t });
        await AutoFillAuditLog.destroy({ where: { batchId: batch.id }, transaction: t });
        await batch.destroy({ transaction: t });

        await t.commit();

        if (duongDanFileNguon) {
            cleanupSourceFileSafely(duongDanFileNguon);
        }
        for (const imgRef of stagingImagePaths) {
            cleanupStagingImageSafely(imgRef);
        }

        return res.status(200).json({
            message: "Đã xóa lô nhập liệu thành công.",
            data: { id: batchId, maBatch },
        });
    } catch (error) {
        if (t && !t.finished) await t.rollback();
        const safeErr = resolveSafeErrorResponse(error, "deleteAutoFillBatch");
        return res.status(safeErr.status).json({ message: safeErr.message });
    }
};

const pickApplyValue = (currentVal, nextVal, overrideMode = false) => {
    if (nextVal === undefined || nextVal === null || String(nextVal).trim() === "") return currentVal;
    if (overrideMode) return nextVal;
    if (currentVal === undefined || currentVal === null || String(currentVal).trim() === "") return nextVal;
    return currentVal;
};

const buildDiffObject = (beforeObj, afterObj) => {
    const diff = {};
    const keys = new Set([...Object.keys(beforeObj || {}), ...Object.keys(afterObj || {})]);
    for (const k of keys) {
        const b = beforeObj?.[k] ?? null;
        const a = afterObj?.[k] ?? null;
        if (JSON.stringify(b) !== JSON.stringify(a)) {
            diff[k] = { before: b, after: a };
        }
    }
    return diff;
};

/**
 * Kiểm tra trước các khóa ngoại tùy chọn để trả lỗi nghiệp vụ rõ ràng (HTTP 400) thay vì lỗi SQL thô.
 */
const validateOptionalRefIds = async ({ idDoiTac, idGUQ, maNhanHieu, idDaiDienSHTT } = {}, transaction = null) => {
    const cleanDoiTac = cleanInt(idDoiTac);
    if (cleanDoiTac) {
        const dt = await DoiTac.findByPk(cleanDoiTac, { attributes: ["id"], transaction });
        if (!dt) {
            throw new BusinessValidationError("Đối tác tham chiếu không tồn tại trong hệ thống.", 400);
        }
    }

    const cleanGUQ = cleanInt(idGUQ);
    if (cleanGUQ) {
        const guq = await GiayUyQuyen.findByPk(cleanGUQ, { attributes: ["id"], transaction });
        if (!guq) {
            throw new BusinessValidationError("Giấy ủy quyền tham chiếu không tồn tại trong hệ thống.", 400);
        }
    }

    const cleanNH = cleanInt(maNhanHieu);
    if (cleanNH) {
        const nh = await NhanHieu.findByPk(cleanNH, { attributes: ["maNhanHieu"], transaction });
        if (!nh) {
            throw new BusinessValidationError("Nhãn hiệu tham chiếu không tồn tại trong hệ thống.", 400);
        }
    }

    const cleanDD = cleanInt(idDaiDienSHTT);
    if (cleanDD) {
        const dd = await DaiDienSHTT.findOne({ where: { id: cleanDD, daXoa: false }, attributes: ["id"], transaction });
        if (!dd) {
            throw new BusinessValidationError("Tổ chức đại diện SHCN tham chiếu không tồn tại hoặc đã bị xóa.", 400);
        }
    }
};

const pickTrangThaiVuViecForImp04 = (currentVal, incomingVal, overrideMode = false) => {
    const cur = cleanStr(currentVal);
    const inc = cleanStr(incomingVal);
    if (!inc) return cur;
    if (overrideMode) return inc;
    if (!cur) return inc;
    if (cur === "1" && TERMINAL_TRANG_THAI_VU_VIEC.has(inc)) return inc;
    return cur;
};

const pickTrangThaiDonForImp04 = (currentVal, incomingVal, nextTTVV, prevTTVV, overrideMode = false) => {
    const cur = cleanStr(currentVal);
    const inc = cleanStr(incomingVal);
    if (!inc) return cur;
    if (overrideMode) return inc;
    if (!cur) return inc;
    if (prevTTVV === "1" && nextTTVV && TERMINAL_TRANG_THAI_VU_VIEC.has(nextTTVV) && nextTTVV !== prevTTVV) {
        return inc;
    }
    return cur;
};

const resolveImp04GCNDates = ({ ngayNopDon, ngayHetHanBang, hanGiaHan }) => {
    const base = resolveGCNDatesForSave({ ngayNopDon, ngayHetHanBang, hanGiaHan });
    if (hasVal(ngayHetHanBang) && !hasVal(hanGiaHan) && dayjs(ngayHetHanBang).isValid()) {
        return {
            ngayHetHanBang: base.ngayHetHanBang,
            hanGiaHan: dayjs(ngayHetHanBang).subtract(6, "month").format("YYYY-MM-DD"),
        };
    }
    return base;
};

const resolveImp04TinhTrangPhapLy = (payload = {}, { isCreate = false } = {}) => {
    const explicit = cleanStr(payload.tinhTrangPhapLy);
    if (explicit) return explicit.toUpperCase();
    const rawNguon = String(payload.trangThaiNguon || "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/đ/g, "d")
        .replace(/Đ/g, "D")
        .trim()
        .toLowerCase();
    if (rawNguon === "het han" || rawNguon === "hết hạn") {
        return "HET_HIEU_LUC";
    }
    return isCreate ? "CON_HIEU_LUC" : null;
};

const INHERITED_GCN_FK_DEFS = [
    ["idKhachHang", KhachHangCuoi, "id", "KhachHangCuoi"],
    ["idDoiTac", DoiTac, "id", "DoiTac"],
    ["idGUQ", GiayUyQuyen, "id", "GiayUyQuyen"],
    ["maNhanHieu", NhanHieu, "maNhanHieu", "NhanHieu"],
    ["idDaiDienSHTT", DaiDienSHTT, "id", "DaiDienSHTT"],
];

/**
 * Xác thực các khóa ngoại tùy chọn thừa kế từ DonDangKy trước khi ghi vào GCN_NH.
 * Cache kết quả tồn tại trong txState để tránh N+1 query trên lô lớn.
 * Nếu ID <= 0 hoặc không tồn tại (dữ liệu legacy mồ côi) -> trả về null và log cảnh báo.
 */
const sanitizeInheritedGCNRefs = async (refs = {}, { txState = null, transaction = null, maDonDangKy = null } = {}) => {
    const result = {};
    let fkCache = txState?.fkExistsCache;
    if (txState && !fkCache) {
        fkCache = new Map();
        txState.fkExistsCache = fkCache;
    }

    for (const [field, Model, pkField, cacheKey] of INHERITED_GCN_FK_DEFS) {
        const numId = cleanInt(refs[field]);
        if (!numId || numId <= 0) {
            if (refs[field] !== undefined && refs[field] !== null && String(refs[field]).trim() !== "" && numId === 0) {
                console.warn(
                    `[AutoFill] Bỏ qua FK không hợp lệ ${field}=${refs[field]} khi đồng bộ GCN_NH cho đơn ${maDonDangKy || "—"}`
                );
            }
            result[field] = null;
            continue;
        }

        let modelMap = fkCache?.get(cacheKey);
        if (fkCache && !modelMap) {
            modelMap = new Map();
            fkCache.set(cacheKey, modelMap);
        }

        let exists;
        if (modelMap?.has(numId)) {
            exists = modelMap.get(numId);
        } else {
            const found = await Model.findByPk(numId, {
                attributes: [pkField],
                raw: true,
                transaction,
            });
            exists = Boolean(found);
            if (modelMap) modelMap.set(numId, exists);
        }

        if (!exists) {
            console.warn(
                `[AutoFill] Bỏ qua FK mồ côi ${field}=${numId} khi đồng bộ GCN_NH cho đơn ${maDonDangKy || "—"}`
            );
            result[field] = null;
        } else {
            result[field] = numId;
        }
    }

    return result;
};

/**
 * Đồng bộ tạo mới / cập nhật GCN_NH khi đơn IMP-04 có soBang hợp lệ.
 * Không tạo GCN_NH nếu soBang rỗng (ví dụ đơn Madrid chưa có số bằng VN).
 */
const syncGCNForImp04Don = async ({ batch, don, existingGcn = null, item, payload = {}, overrideMode = false, actor = "SYSTEM", txState = null, transaction = null }) => {
    const effectiveSoBang = cleanStr(item?.soBang || payload.soBang || don?.soBang);
    if (!effectiveSoBang) return { gcn: existingGcn || null, action: null };

    let targetGcn = existingGcn;
    if (!targetGcn) {
        targetGcn = await findActiveGCNMatch(
            { idGCN: don.idGCN_NH, soBang: effectiveSoBang, soDon: don.soDon },
            transaction,
            true
        );
    }

    const incomingNgayCapBang = cleanDate(payload.ngayCapBang ?? don.ngayCapBang);
    const incomingNgayHetHan = cleanDate(payload.ngayHetHanBang ?? don.ngayHetHanBang);
    const incomingNgayNopDon = cleanDate(payload.ngayNopDon ?? don.ngayNopDon);

    if (!targetGcn) {
        const inherited = await buildGCNInheritedPayloadFromDon(don, { transaction });
        const sanitizedRefs = await sanitizeInheritedGCNRefs(
            {
                idKhachHang: don.idKhachHang,
                idDoiTac: don.idDoiTac,
                idGUQ: don.idGUQ,
                maNhanHieu: don.maNhanHieu,
                idDaiDienSHTT: inherited.idDaiDienSHTT ?? don.idDaiDienSHTT,
            },
            { txState, transaction, maDonDangKy: don.maDonDangKy }
        );
        const resolvedDates = resolveImp04GCNDates({
            ngayNopDon: incomingNgayNopDon,
            ngayHetHanBang: incomingNgayHetHan,
            hanGiaHan: cleanDate(payload.hanGiaHan),
        });
        const tinhTrangPhapLy = resolveImp04TinhTrangPhapLy(payload, { isCreate: true });
        const newGCN = await GCN_NH.create(
            {
                ...inherited,
                soBang: effectiveSoBang,
                maDonDangKy: don.maDonDangKy,
                soDon: cleanStr(item?.soDon || payload.soDon || don.soDon),
                maHoSo: don.maHoSo || don.maHoSoVuViec || null,
                ...sanitizedRefs,
                maQuocGia: batch?.maQuocGia || "VN",
                ngayNopDon: incomingNgayNopDon,
                ngayCapBang: incomingNgayCapBang,
                ngayHetHanBang: resolvedDates.ngayHetHanBang,
                hanGiaHan: resolvedDates.hanGiaHan,
                tinhTrangPhapLy,
                quyetDinhSo: cleanStr(payload.quyetDinhSo ?? don.quyetDinhSo),
                soCongBao: cleanStr(payload.soCongBao),
                ngayCongBo: cleanDate(payload.ngayCongBo),
                ngayQuyetDinhCapBang: cleanDate(payload.ngayQuyetDinhCapBang),
                isAutoImport: true,
                maNhanSuCapNhap: actor,
            },
            { transaction }
        );
        if (!don.idGCN_NH || overrideMode) {
            await don.update(
                {
                    idGCN_NH: newGCN.id,
                    soBang: don.soBang || effectiveSoBang,
                    ngayCapBang: don.ngayCapBang || incomingNgayCapBang,
                    ngayHetHanBang: don.ngayHetHanBang || resolvedDates.ngayHetHanBang,
                },
                { transaction }
            );
        }
        await AuditLog.create(
            {
                tableName: "GCN_NH",
                recordId: String(newGCN.id),
                action: "CREATE",
                oldData: null,
                newData: newGCN.toJSON(),
                changedBy: actor,
            },
            { transaction }
        );
        return { gcn: newGCN, action: "CREATED" };
    }

    const beforeGcn = targetGcn.toJSON();
    const sanitizedRefs = await sanitizeInheritedGCNRefs(
        {
            idKhachHang: targetGcn.idKhachHang || don.idKhachHang,
            maNhanHieu: targetGcn.maNhanHieu || don.maNhanHieu,
        },
        { txState, transaction, maDonDangKy: don.maDonDangKy }
    );
    const resolvedDates = resolveImp04GCNDates({
        ngayNopDon: incomingNgayNopDon || targetGcn.ngayNopDon,
        ngayHetHanBang: incomingNgayHetHan || targetGcn.ngayHetHanBang,
        hanGiaHan: cleanDate(payload.hanGiaHan) || (hasVal(incomingNgayHetHan) ? null : targetGcn.hanGiaHan),
    });
    const incomingTinhTrang = resolveImp04TinhTrangPhapLy(payload, { isCreate: false });
    const gcnPatch = {
        soBang: pickApplyValue(targetGcn.soBang, effectiveSoBang, overrideMode),
        maDonDangKy: targetGcn.maDonDangKy || don.maDonDangKy,
        soDon: pickApplyValue(targetGcn.soDon, cleanStr(item?.soDon || payload.soDon || don.soDon), overrideMode),
        maHoSo: targetGcn.maHoSo || don.maHoSo || don.maHoSoVuViec || null,
        idKhachHang: sanitizedRefs.idKhachHang,
        maNhanHieu: sanitizedRefs.maNhanHieu,
        ngayNopDon: pickApplyValue(targetGcn.ngayNopDon, incomingNgayNopDon, overrideMode),
        ngayCapBang: pickApplyValue(targetGcn.ngayCapBang, incomingNgayCapBang, overrideMode),
        ngayHetHanBang: pickApplyValue(targetGcn.ngayHetHanBang, incomingNgayHetHan || resolvedDates.ngayHetHanBang, overrideMode),
        hanGiaHan: pickApplyValue(targetGcn.hanGiaHan, resolvedDates.hanGiaHan, overrideMode),
        kenhNopDon: pickApplyValue(targetGcn.kenhNopDon, cleanStr(payload.kenhNopDon), overrideMode),
        soDangKyQuocTe: pickApplyValue(targetGcn.soDangKyQuocTe, cleanStr(payload.soDangKyQuocTe), overrideMode),
    };
    if (incomingTinhTrang) {
        gcnPatch.tinhTrangPhapLy =
            overrideMode || incomingTinhTrang === "HET_HIEU_LUC" || !hasVal(targetGcn.tinhTrangPhapLy)
                ? incomingTinhTrang
                : targetGcn.tinhTrangPhapLy;
    }

    const gcnDiff = buildDiffObject(beforeGcn, { ...beforeGcn, ...gcnPatch });
    if (Object.keys(gcnDiff).length > 0) {
        gcnPatch.maNhanSuCapNhap = actor;
        await targetGcn.update(gcnPatch, { transaction });
        await AuditLog.create(
            {
                tableName: "GCN_NH",
                recordId: String(targetGcn.id),
                action: "UPDATE",
                oldData: beforeGcn,
                newData: targetGcn.toJSON(),
                changedBy: actor,
            },
            { transaction }
        );
    }

    if (!don.idGCN_NH) {
        await don.update({ idGCN_NH: targetGcn.id }, { transaction });
    }
    return { gcn: targetGcn, action: Object.keys(gcnDiff).length > 0 ? "UPDATED" : "LINKED" };
};

export const applyAutoFillBatchWithDeps = async (req, res, deps = {}) => {
    const { id } = req.params;
    const { itemIds } = req.body || {};
    const downloadBatchImagesFn = deps.downloadBatchImagesFn || downloadBatchBrandImages;
    const cleanupFilesFn = deps.cleanupFilesFn || cleanupSavedBrandImageFiles;

    let batchSnapshotForLog = { id: Number(id), revision: 1 };
    let currentItemContext = null;
    let savedFilePaths = new Set();
    let downloadedImageMap = new Map();
    let failedImageMap = new Map();
    let preContext = null;
    let imageDownloadSummary = {
        totalRequested: 0,
        downloaded: 0,
        skippedExisting: 0,
        failed: 0,
        failedItems: [],
    };

    const cleanupImages = () => {
        if (savedFilePaths && savedFilePaths.size > 0) {
            cleanupFilesFn(savedFilePaths);
            savedFilePaths = new Set();
        }
    };

    // 0. Đọc cấu hình phê duyệt trực tiếp từ DB (hoặc override qua deps.requireApproval cho unit test)
    const requireApproval =
        typeof deps.requireApproval === "boolean"
            ? deps.requireApproval
            : (await getAutoFillApprovalSetting({ bypassCache: true })).requireApproval;

    // 0. Pre-check không khóa DB + tải ảnh mẫu nhãn TRƯỚC KHI mở transaction
    try {
        const preBatch = await AutoFillImportBatch.findByPk(id);
        if (!preBatch) {
            return res.status(404).json({ message: "Không tìm thấy lô nhập liệu này." });
        }
        if (isSystemImportBatch(preBatch)) {
            return res.status(400).json({ message: SYSTEM_IMPORT_REDIRECT_MESSAGE });
        }
        batchSnapshotForLog = { id: preBatch.id, revision: preBatch.revision || 1 };

        if (FINALIZED_BATCH_STATUSES.has(preBatch.trangThaiBatch)) {
            return res.status(409).json({
                message: "Lô này đã được cập nhật vào hệ thống trước đó.",
                commitCode: preBatch.commitCode || null,
            });
        }
        if (preBatch.trangThaiBatch === "BI_TU_CHOI") {
            return res.status(409).json({
                message: "Lô đang bị từ chối, vui lòng mở hiệu chỉnh và trình phê duyệt lại trước khi cập nhật.",
            });
        }

        const preActorRole = String(req.user?.role || "").trim().toLowerCase();
        const preIsManagerOrAbove = ["admin", "ceo", "manager"].includes(preActorRole);
        const preAllowStaffSelfApprove = process.env.AUTOFILL_ALLOW_STAFF_SELF_APPROVE === "true";
        const preIsSelfApproved = Boolean(
            preBatch.maNhanSuTrinh && req.user?.maNhanSu && preBatch.maNhanSuTrinh === req.user.maNhanSu
        );
        if (requireApproval && preIsSelfApproved && !(preIsManagerOrAbove || preAllowStaffSelfApprove)) {
            return res.status(403).json({
                message:
                    "Tài khoản nhân viên chưa được tự phê duyệt lô do chính mình trình. Vui lòng chờ Quản lý hoặc Ban giám đốc phê duyệt.",
            });
        }

        if (isImp04Source(preBatch.nguonDuLieu)) {
            const preWhere = { idBatch: preBatch.id };
            const preUseSelectedMode = preBatch.trangThaiBatch === "CHO_PHE_DUYET" || !requireApproval;
            if (preUseSelectedMode) {
                preWhere.selectedForApply = true;
                preWhere.trangThaiDoiSoat = { [Op.notIn]: ["TU_CHOI", "DA_AP_DUNG"] };
            } else {
                preWhere.trangThaiDoiSoat = "DA_DUYET";
            }
            if (Array.isArray(itemIds) && itemIds.length > 0) {
                preWhere.id = { [Op.in]: itemIds.map(Number).filter(Boolean) };
            }

            const preItems = sortAutoFillItemsInMemory(
                await AutoFillImportItem.findAll({
                    where: preWhere,
                    raw: true,
                })
            );

            const activePreItems = preItems.filter(
                (i) =>
                    i.hanhDongDuKien !== "BO_QUA" &&
                    i.hanhDongDuKien !== "CHUA_XAC_DINH" &&
                    i.trangThaiDoiSoat !== "LOI" &&
                    i.matchStatus !== "ROW_ERROR"
            );

            const preUnapproved = findUnapprovedNewCustomerItems(preBatch, activePreItems);
            if (preUnapproved.length > 0) {
                return res.status(400).json({
                    message: formatUnapprovedCustomerMessage(preUnapproved),
                    unapprovedCustomerItems: preUnapproved,
                });
            }

            preContext = await buildBatchResolutionContext(activePreItems);
            const preInvalidSpdv = await findInvalidSpdvItems(activePreItems, {
                validSpdvSet: preContext.validSpdvSet,
            });
            if (preInvalidSpdv.length > 0) {
                return res.status(400).json({
                    message: formatInvalidSpdvMessage(preInvalidSpdv, "phê duyệt/cập nhật"),
                    invalidSpdvItems: preInvalidSpdv,
                });
            }
            const downloadTasks = [];
            let skippedExisting = 0;

            for (const item of activePreItems) {
                const payload =
                    item.normalizedPayloadJson && typeof item.normalizedPayloadJson === "object"
                        ? item.normalizedPayloadJson
                        : {};
                const remoteUrl = cleanStr(payload.linkAnhUrl);
                if (!remoteUrl || /no_logo\./i.test(remoteUrl)) continue;

                const matchedDon = await findActiveDonMatch(
                    {
                        maDonDangKy: item.maDonDangKyMatched,
                        soDon: item.soDon || payload.soDon,
                        maHoSoTTHC: item.maHoSoTTHC || payload.maHoSoTTHC,
                    },
                    null,
                    false,
                    preContext
                );
                const existingNH = matchedDon?.maNhanHieu ? preContext.nhanHieuById.get(Number(matchedDon.maNhanHieu)) : null;
                const existingLinkAnh = cleanStr(existingNH?.linkAnh);
                const isOverride = item.hanhDongDuKien === "GHI_DE_CO_CHON_LOC";

                if (
                    existingLinkAnh &&
                    (isInternalBrandImagePath(existingLinkAnh) || existingLinkAnh.startsWith("data:image/")) &&
                    !isOverride
                ) {
                    skippedExisting += 1;
                    continue;
                }

                downloadTasks.push({
                    itemId: item.id,
                    soDon: item.soDon || payload.soDon || null,
                    url: remoteUrl,
                });
            }

            if (downloadTasks.length > 0 || skippedExisting > 0) {
                const dlResult = await downloadBatchImagesFn(downloadTasks, {
                    concurrency: 6,
                    maxRetries: 1,
                    skippedExisting,
                });
                downloadedImageMap = dlResult.downloadedImageMap || new Map();
                savedFilePaths = dlResult.savedFilePaths || new Set();
                failedImageMap = new Map((dlResult.failedImageList || []).map((f) => [f.itemId, f]));
                imageDownloadSummary = dlResult.summary || imageDownloadSummary;
            }
        }
    } catch (preErr) {
        cleanupImages();
        const safeErr = resolveSafeErrorResponse(preErr, "applyAutoFillBatch:preDownload");
        return res.status(safeErr.status).json({ message: safeErr.message });
    }

    const t = await AutoFillImportBatch.sequelize.transaction();

    try {
        // 1. Pessimistic lock dòng Batch (SELECT ... FOR UPDATE)
        const batch = await AutoFillImportBatch.findByPk(id, {
            transaction: t,
            lock: t.LOCK.UPDATE,
        });
        if (!batch) {
            await t.rollback();
            cleanupImages();
            return res.status(404).json({ message: "Không tìm thấy lô nhập liệu này." });
        }
        if (isSystemImportBatch(batch)) {
            await t.rollback();
            cleanupImages();
            return res.status(400).json({ message: SYSTEM_IMPORT_REDIRECT_MESSAGE });
        }
        batchSnapshotForLog = { id: batch.id, revision: batch.revision || 1 };

        if (FINALIZED_BATCH_STATUSES.has(batch.trangThaiBatch)) {
            await t.rollback();
            cleanupImages();
            return res.status(409).json({
                message: "Lô này đã được cập nhật vào hệ thống trước đó.",
                commitCode: batch.commitCode || null,
            });
        }

        if (batch.trangThaiBatch === "BI_TU_CHOI") {
            await t.rollback();
            cleanupImages();
            return res.status(409).json({
                message: "Lô đang bị từ chối, vui lòng mở hiệu chỉnh và trình phê duyệt lại trước khi cập nhật.",
            });
        }

        // 2. Phân quyền phê duyệt theo vai trò (chỉ áp dụng khi bật chế độ phê duyệt)
        const previousBatchStatus = batch.trangThaiBatch;
        const actorRole = String(req.user?.role || "").trim().toLowerCase();
        const isManagerOrAbove = ["admin", "ceo", "manager"].includes(actorRole);
        const allowStaffSelfApprove = process.env.AUTOFILL_ALLOW_STAFF_SELF_APPROVE === "true";
        const canSelfApprove = isManagerOrAbove || allowStaffSelfApprove;
        const isSelfApproved = Boolean(
            batch.maNhanSuTrinh && req.user?.maNhanSu && batch.maNhanSuTrinh === req.user.maNhanSu
        );

        if (requireApproval && isSelfApproved && !canSelfApprove) {
            await t.rollback();
            cleanupImages();
            return res.status(403).json({
                message:
                    "Tài khoản nhân viên chưa được tự phê duyệt lô do chính mình trình. Vui lòng chờ Quản lý hoặc Ban giám đốc phê duyệt.",
            });
        }

        // 3. Lấy danh sách dòng dữ liệu (hỗ trợ cả luồng đã trình duyệt CHO_PHE_DUYET, nhập thẳng khi tắt duyệt, lẫn luồng DA_DUYET)
        const useSelectedMode = batch.trangThaiBatch === "CHO_PHE_DUYET" || !requireApproval;
        const itemWhere = { idBatch: batch.id };
        if (useSelectedMode) {
            itemWhere.selectedForApply = true;
            itemWhere.trangThaiDoiSoat = { [Op.notIn]: ["TU_CHOI", "DA_AP_DUNG"] };
        } else {
            itemWhere.trangThaiDoiSoat = "DA_DUYET";
        }
        if (Array.isArray(itemIds) && itemIds.length > 0) {
            itemWhere.id = { [Op.in]: itemIds.map(Number).filter(Boolean) };
        }

        const items = sortAutoFillItemsInMemory(
            await AutoFillImportItem.findAll({
                where: itemWhere,
                transaction: t,
            })
        );

        const blockingItems = items.filter(
            (i) =>
                Boolean(i.selectedForApply) &&
                i.hanhDongDuKien !== "BO_QUA" &&
                (i.hanhDongDuKien === "CHUA_XAC_DINH" ||
                    i.trangThaiDoiSoat === "LOI" ||
                    i.matchStatus === "ROW_ERROR")
        );
        if (blockingItems.length > 0) {
            await t.rollback();
            cleanupImages();
            return res.status(400).json({
                message:
                    "Vẫn còn dòng dữ liệu đang lỗi hoặc chưa xác định hướng xử lý. Vui lòng hiệu chỉnh hoặc chọn Bỏ qua trước khi cập nhật.",
            });
        }

        const unapprovedNewCustomerItems = findUnapprovedNewCustomerItems(batch, items);
        if (unapprovedNewCustomerItems.length > 0) {
            await t.rollback();
            cleanupImages();
            return res.status(400).json({
                message: formatUnapprovedCustomerMessage(unapprovedNewCustomerItems),
                unapprovedCustomerItems: unapprovedNewCustomerItems,
            });
        }

        if (items.length === 0) {
            await t.rollback();
            cleanupImages();
            return res.status(400).json({ message: "Không có dòng hợp lệ nào để cập nhật vào hệ thống." });
        }

        let applyValidSpdvSet = null;
        if (isImp04Source(batch.nguonDuLieu)) {
            applyValidSpdvSet = await loadValidSpdvSet(null, t);
            const applyInvalidSpdv = await findInvalidSpdvItems(
                items.filter((i) => i.hanhDongDuKien !== "BO_QUA"),
                { validSpdvSet: applyValidSpdvSet, transaction: t }
            );
            if (applyInvalidSpdv.length > 0) {
                await t.rollback();
                cleanupImages();
                return res.status(400).json({
                    message: formatInvalidSpdvMessage(applyInvalidSpdv, "phê duyệt/cập nhật"),
                    invalidSpdvItems: applyInvalidSpdv,
                });
            }
        }

        const actor = req.user?.maNhanSu || "SYSTEM";
        const appliedResults = [];
        const conflicts = [];

        // 4. Pre-lock & Optimistic Locking check trên toàn bộ bản ghi đích trước khi ghi
        const lockedTargets = new Map();
        for (const item of items) {
            if (item.hanhDongDuKien === "BO_QUA") continue;
            const payload =
                item.normalizedPayloadJson && typeof item.normalizedPayloadJson === "object"
                    ? item.normalizedPayloadJson
                    : {};

            const don = await findActiveDonMatch(
                {
                    maDonDangKy: item.maDonDangKyMatched,
                    soDon: item.soDon || payload.soDon,
                    maHoSoTTHC: item.maHoSoTTHC || payload.maHoSoTTHC,
                },
                t,
                true
            );
            const gcn = await findActiveGCNMatch(
                {
                    idGCN: item.idGCNMatched,
                    soBang: item.soBang || payload.soBang,
                    soDon: item.soDon || payload.soDon,
                },
                t,
                true
            );

            const targetRecord = batch.nguonDuLieu === "CONG_BAO_B" ? (gcn || don) : don;
            if (targetRecord && item.expectedUpdatedAt) {
                const expectedSec = toEpochSeconds(item.expectedUpdatedAt);
                const actualSec = toEpochSeconds(targetRecord.updatedAt);
                if (expectedSec !== null && actualSec !== null && expectedSec !== actualSec) {
                    conflicts.push({
                        itemId: item.id,
                        dongSo: item.dongSo,
                        maDonDangKy: don?.maDonDangKy || item.maDonDangKyMatched || null,
                        soDon: don?.soDon || item.soDon || null,
                        soBang: gcn?.soBang || item.soBang || null,
                        expectedUpdatedAt: item.expectedUpdatedAt,
                        actualUpdatedAt: targetRecord.updatedAt,
                    });
                }
            }

            lockedTargets.set(item.id, { don, gcn });
        }

        if (conflicts.length > 0) {
            await t.rollback();
            cleanupImages();
            await writeAutoFillAuditLog({
                batchId: batch.id,
                revision: batch.revision || 1,
                action: "APPLY_CONFLICT",
                req,
                detailJson: { conflicts },
            }).catch(() => {});

            return res.status(409).json({
                message: `Phát hiện ${conflicts.length} hồ sơ vừa có người chỉnh sửa trong lúc chờ duyệt. Hệ thống đã dừng cập nhật để tránh ghi đè — vui lòng mở hiệu chỉnh lại.`,
                conflicts,
            });
        }

        // 5. Thực thi All-or-Nothing transaction
        const txState = createApplyTxState();
        let autoCreatedCustomersCount = 0;
        let autoCreatedGUQsCount = 0;

        for (const item of items) {
            currentItemContext = {
                itemId: item.id,
                dongSo: item.dongSo ?? null,
                soDon: item.soDon || item.maDonDangKyMatched || "—",
            };
            const payload =
                item.normalizedPayloadJson && typeof item.normalizedPayloadJson === "object"
                    ? item.normalizedPayloadJson
                    : {};
            const overrideMode = item.hanhDongDuKien === "GHI_DE_CO_CHON_LOC";

            if (item.hanhDongDuKien === "BO_QUA") {
                await item.update(
                    {
                        trangThaiDoiSoat: "TU_CHOI",
                        appliedAt: new Date(),
                        appliedBy: actor,
                    },
                    { transaction: t }
                );
                continue;
            }

            let { don, gcn } = lockedTargets.get(item.id) || {};

            // =========================================================================
            // NGUỒN 1: TỜ KHAI EFILING / ĐƠN CŨ / EXCEL (IMP-04)
            // =========================================================================
            if (isImp04Source(batch.nguonDuLieu)) {
                const resolvedDD = await resolveDaiDienSHTT({
                    idDaiDienSHTT: payload.idDaiDienSHTT,
                    daiDienSHTT: payload.daiDienSHTT,
                    maQuocGia: batch.maQuocGia || "VN",
                    strictIdCheck: true,
                    transaction: t,
                });

                await validateOptionalRefIds(
                    {
                        idDoiTac: payload.idDoiTac,
                        idGUQ: payload.idGUQ,
                        maNhanHieu: !don ? payload.maNhanHieu : null,
                        idDaiDienSHTT: resolvedDD.idDaiDienSHTT,
                    },
                    t
                );

                const guqNorm = normalizeGUQFields({
                    giayUyQuyenGoc: payload.giayUyQuyenGoc,
                    maUyQuyen: payload.maUyQuyen,
                    trangThaiBanGocGUQ: payload.trangThaiBanGocGUQ,
                    hanNopBanGocGUQ: payload.hanNopBanGocGUQ,
                    ngayNopBanGocGUQ: payload.ngayNopBanGocGUQ,
                    ngayNopDon: payload.ngayNopDon || don?.ngayNopDon,
                    isRelaxedIPACMode: true,
                });

                const cleanSoDon = cleanStr(item.soDon || payload.soDon);

                // Trụ cột 1: Đối chiếu chặt hoặc tự tạo KhachHangCuoi (chỉ cho IMP-04)
                let resolvedKhId = don?.idKhachHang || null;
                let resolvedMaKhachHang = null;
                let customerAction = null;

                if (resolvedKhId) {
                    const existingKh = await KhachHangCuoi.findByPk(resolvedKhId, {
                        attributes: ["id", "maKhachHang"],
                        raw: true,
                        transaction: t,
                    });
                    resolvedMaKhachHang = existingKh?.maKhachHang || null;
                    customerAction = existingKh ? "MATCHED_EXISTING" : null;
                } else {
                    const custRes = await resolveOrCreateCustomerForApply({
                        nguonDuLieu: batch.nguonDuLieu,
                        payload,
                        soDon: cleanSoDon,
                        maBatch: batch.maBatch,
                        actor,
                        context: preContext,
                        txState,
                        transaction: t,
                    });
                    resolvedKhId = custRes.idKhachHang;
                    resolvedMaKhachHang = custRes.maKhachHang;
                    customerAction = custRes.customerAction;
                    if (customerAction === "CREATED_NEW") autoCreatedCustomersCount += 1;
                }

                // Trụ cột 2: Điền hoặc sinh mã hồ sơ vụ việc (<maKhachHang>-0000x)
                const caseRes = await resolveOrGenerateCaseCode({
                    maKhachHang: resolvedMaKhachHang,
                    idKhachHang: resolvedKhId,
                    explicitMaHoSo: payload.maHoSoVuViec || payload.maHoSo,
                    maThamChieuToKhai: item.maThamChieuToKhai || payload.maThamChieuToKhai,
                    existingDon: don,
                    txState,
                    reserve: true,
                    transaction: t,
                });
                const resolvedMaHoSoVuViec = caseRes.maHoSoVuViec;

                // Trụ cột 3: Tự động liên kết hoặc tạo Giấy ủy quyền theo vụ việc (loaiGUQ = 2)
                let resolvedIdGUQ = don?.idGUQ || null;
                let resolvedSoGUQ = null;
                let guqAction = null;
                if (resolvedIdGUQ) {
                    const existingGuq = await GiayUyQuyen.findByPk(resolvedIdGUQ, {
                        attributes: ["id", "soGUQ"],
                        raw: true,
                        transaction: t,
                    });
                    resolvedSoGUQ = existingGuq?.soGUQ || null;
                    guqAction = existingGuq ? "LINKED_EXISTING" : null;
                } else {
                    const guqRes = await resolveOrCreateGUQForApply({
                        nguonDuLieu: batch.nguonDuLieu,
                        payload,
                        soDon: cleanSoDon,
                        resolvedKh: resolvedKhId
                            ? { id: resolvedKhId, maKhachHang: resolvedMaKhachHang }
                            : null,
                        guqNorm,
                        actor,
                        txState,
                        transaction: t,
                    });
                    resolvedIdGUQ = guqRes.idGUQ;
                    resolvedSoGUQ = guqRes.soGUQ;
                    guqAction = guqRes.guqAction;
                    if (guqAction === "CREATED_NEW") autoCreatedGUQsCount += 1;
                }

                const downloadedLinkAnh = downloadedImageMap.get(item.id) || null;
                const rawPayloadLinkAnh =
                    payload.nhanHieu?.linkAnh !== undefined ? payload.nhanHieu.linkAnh : payload.linkAnh;
                const failedImgInfo = failedImageMap.get(item.id) || null;
                let extraImageWarning = null;
                const appendImageFailNote = (existingNote) => {
                    const parts = [];
                    if (existingNote) parts.push(existingNote);
                    if (failedImgInfo) parts.push(`Không tải được ảnh mẫu nhãn (${failedImgInfo.reason})`);
                    if (extraImageWarning) parts.push(extraImageWarning);
                    return parts.length > 0 ? parts.join(" | ") : null;
                };

                const promoteIfStaging = (candidateRef) => {
                    try {
                        const promoted = promoteStagingImageToBrands(candidateRef);
                        savedFilePaths.add(promoted.fullPath);
                        return promoted.relativePath;
                    } catch (promoteErr) {
                        console.warn(
                            `[AutoFill] Không thể chuyển ảnh staging sang brands cho dòng ${item.dongSo || item.id}:`,
                            promoteErr?.message || promoteErr
                        );
                        extraImageWarning = `Không thể lưu ảnh mẫu nhãn nhúng (${promoteErr?.message || "lỗi đọc tệp"})`;
                        return undefined;
                    }
                };

                const buildBrandInputWithLink = (resolvedLink) => {
                    if (payload.nhanHieu) {
                        return {
                            ...payload.nhanHieu,
                            ...(resolvedLink !== undefined ? { linkAnh: resolvedLink } : {}),
                        };
                    }
                    if (
                        payload.tenNhanHieu !== undefined ||
                        resolvedLink !== undefined ||
                        payload.laNhanHinhThuanTuy !== undefined
                    ) {
                        return {
                            tenNhanHieu: payload.tenNhanHieu,
                            phanChuNhanHieu: payload.phanChuNhanHieu,
                            laNhanHinhThuanTuy: payload.laNhanHinhThuanTuy,
                            moTa: payload.moTaNhanHieu,
                            ...(resolvedLink !== undefined ? { linkAnh: resolvedLink } : {}),
                        };
                    }
                    return null;
                };

                if (!don) {
                    let finalCreateLinkAnh = downloadedLinkAnh || rawPayloadLinkAnh;
                    if (!downloadedLinkAnh && isStagingAutofillImagePath(rawPayloadLinkAnh)) {
                        finalCreateLinkAnh = promoteIfStaging(rawPayloadLinkAnh);
                    }
                    const brandInput = buildBrandInputWithLink(finalCreateLinkAnh);
                    const prefix =
                        resolvedMaHoSoVuViec ||
                        (cleanSoDon ? `AF_${cleanSoDon.replace(/[^a-zA-Z0-9]/g, "")}` : "AF");
                    const maDonDangKy = `${prefix}_${crypto.randomBytes(3).toString("hex")}`;

                    const brandRes = await safeUpsertNhanHieuForDon({
                        existingMaNhanHieu: cleanInt(payload.maNhanHieu),
                        nhanHieuInput: brandInput,
                        isUpdate: false,
                        isRelaxedIPACMode: true,
                        transaction: t,
                    });

                    const newDonPayload = {
                        maDonDangKy,
                        loaiDon: cleanInt(payload.loaiDon) ?? 1,
                        donGoc: 0,
                        idKhachHang: resolvedKhId,
                        idDoiTac: cleanInt(payload.idDoiTac),
                        idGUQ: resolvedIdGUQ,
                        idDaiDienSHTT: resolvedDD.idDaiDienSHTT ?? null,
                        daiDienSHTT: resolvedDD.daiDienSHTT ?? null,
                        maHoSo: resolvedMaHoSoVuViec,
                        maHoSoVuViec: resolvedMaHoSoVuViec,
                        soDon: cleanSoDon,
                        maHoSoTTHC: cleanStr(item.maHoSoTTHC || payload.maHoSoTTHC),
                        maThamChieuToKhai: cleanStr(item.maThamChieuToKhai || payload.maThamChieuToKhai),
                        kenhNopDon: cleanStr(payload.kenhNopDon) || "QUOC_GIA",
                        soDangKyQuocTe: cleanStr(payload.soDangKyQuocTe),
                        loaiNhanHieu: cleanStr(payload.loaiNhanHieu) || "THONG_THUONG",
                        loaiDauHieu: cleanStr(payload.loaiDauHieu),
                        mauSacYeuCauBaoHo: cleanStr(payload.mauSacYeuCauBaoHo),
                        moTaNhanHieu: cleanStr(payload.moTaNhanHieu),
                        tuyenBoLoaiTruBaoHo: cleanStr(payload.tuyenBoLoaiTruBaoHo),
                        phienAm: cleanStr(payload.phienAm),
                        dichNghia: cleanStr(payload.dichNghia),
                        maPhanLoaiVienna: cleanStr(payload.maPhanLoaiVienna),
                        coQuyenUuTien: Array.isArray(payload.quyenUuTiens) && payload.quyenUuTiens.length > 0,
                        tongLePhiToKhai: cleanDecimal(payload.tongLePhiToKhai),
                        ngayKyToKhai: cleanDate(payload.ngayKyToKhai),
                        ngayNopDon: cleanDate(payload.ngayNopDon),
                        soBang: cleanStr(item.soBang || payload.soBang),
                        ngayCapBang: cleanDate(payload.ngayCapBang),
                        ngayHetHanBang: cleanDate(payload.ngayHetHanBang),
                        trangThaiDon: cleanStr(payload.trangThaiDon) || "Nộp đơn",
                        trangThaiVuViec: cleanStr(payload.trangThaiVuViec) || "1",
                        maNhanHieu: brandRes.maNhanHieu ?? null,
                        giayUyQuyenGoc: guqNorm.giayUyQuyenGoc ?? null,
                        maUyQuyen: guqNorm.maUyQuyen ?? null,
                        trangThaiBanGocGUQ: guqNorm.trangThaiBanGocGUQ ?? null,
                        hanNopBanGocGUQ: guqNorm.hanNopBanGocGUQ ?? null,
                        ngayNopBanGocGUQ: guqNorm.ngayNopBanGocGUQ ?? null,
                        soQuyetDinhChapNhanHopLe: cleanStr(payload.soQuyetDinhChapNhanHopLe),
                        soCongBaoDon: cleanStr(payload.soCongBaoDon),
                        ngayCongBoDon: cleanDate(payload.ngayCongBoDon),
                        soThongBaoCapBang: cleanStr(payload.soThongBaoCapBang),
                        ngayThongBaoCapBang: cleanDate(payload.ngayThongBaoCapBang),
                        ghiChu: cleanStr(payload.ghiChu),
                        isAutoImport: true,
                        maNhanSuCapNhap: actor,
                    };

                    don = await DonDangKy.create(newDonPayload, { transaction: t });
                    const chuDonArr = Array.isArray(payload.dongChuDon)
                        ? payload.dongChuDon
                        : payload.chuDon || payload.tenChuDonTrenDon
                        ? [
                              {
                                  idKhachHang: resolvedKhId,
                                  thuTu: 1,
                                  laChuDonChinh: true,
                                  tenChuDonTrenDon: payload.chuDon?.tenKhachHang ?? payload.tenChuDonTrenDon,
                                  diaChiTrenDon:
                                      payload.chuDon?.diaChi ?? payload.diaChiTrenDon ?? payload.diaChi,
                                  maQuocGiaTrenDon:
                                      payload.chuDon?.maQuocGia ?? payload.maQuocGiaTrenDon ?? payload.maQuocGia,
                                  maQuocTichTrenDon:
                                      payload.chuDon?.maQuocTich ?? payload.maQuocTichTrenDon ?? payload.maQuocTich,
                                  loaiChuDon: payload.chuDon?.loaiKhachHang ?? payload.loaiChuDon,
                                  maSoThueTrenDon:
                                      payload.chuDon?.maSoThue ?? payload.maSoThueTrenDon ?? payload.maSoThue,
                              },
                          ]
                        : undefined;
                    if (chuDonArr || resolvedKhId) {
                        await syncDonDangKyChuDon({
                            maDonDangKy: don.maDonDangKy,
                            idKhachHang: resolvedKhId,
                            dongChuDon: chuDonArr,
                            transaction: t,
                        });
                    }
                    await syncDonDKSPDV({
                        maDonDangKy: don.maDonDangKy,
                        maSPDVList: payload.maSPDVList,
                        spdvDetails: payload.spdvDetails,
                        isAutoImport: true,
                        replaceAll: true,
                        validSpdvSet: applyValidSpdvSet,
                        transaction: t,
                    });
                    if (Array.isArray(payload.quyenUuTiens)) {
                        await syncDonDangKyQuyenUuTien({
                            maDonDangKy: don.maDonDangKy,
                            quyenUuTiens: payload.quyenUuTiens,
                            transaction: t,
                        });
                    }
                    if (Array.isArray(payload.chiTietPhis)) {
                        await syncDonDangKyChiTietPhi({
                            maDonDangKy: don.maDonDangKy,
                            chiTietPhis: payload.chiTietPhis,
                            transaction: t,
                        });
                    }

                    const gcnSyncRes = await syncGCNForImp04Don({
                        batch,
                        don,
                        existingGcn: gcn,
                        item,
                        payload,
                        overrideMode,
                        actor,
                        txState,
                        transaction: t,
                    });

                    const diff = buildDiffObject({}, don.toJSON());
                    await item.update(
                        {
                            maDonDangKyMatched: don.maDonDangKy,
                            idGCNMatched: gcnSyncRes.gcn?.id || item.idGCNMatched,
                            trangThaiDoiSoat: "DA_AP_DUNG",
                            luuYTraSoat: appendImageFailNote(item.luuYTraSoat),
                            diffJson: diff,
                            appliedAt: new Date(),
                            appliedBy: actor,
                        },
                        { transaction: t }
                    );
                    await AuditLog.create(
                        {
                            tableName: "DonDangKy",
                            recordId: don.maDonDangKy,
                            action: "CREATE",
                            oldData: null,
                            newData: don.toJSON(),
                            changedBy: actor,
                        },
                        { transaction: t }
                    );
                    appliedResults.push({
                        itemId: item.id,
                        action: "TAO_MOI",
                        maDonDangKy: don.maDonDangKy,
                        idGCN: gcnSyncRes.gcn?.id || null,
                        gcnAction: gcnSyncRes.action,
                        maKhachHang: resolvedMaKhachHang,
                        customerAction,
                        maHoSoVuViec: resolvedMaHoSoVuViec,
                        soGUQ: resolvedSoGUQ,
                        guqAction,
                        linkAnh: finalCreateLinkAnh || null,
                    });
                    continue;
                }

                // Cập nhật đơn đã tồn tại (bảo vệ dữ liệu hiện hữu: maHoSoVuViec, idKhachHang, idDoiTac, maNguoiXuLy1/2, clientsRef, idGUQ)
                const beforeSnap = don.toJSON();
                let nextMaNhanHieu = don.maNhanHieu;
                const currentNH = don.maNhanHieu
                    ? await NhanHieu.findByPk(don.maNhanHieu, { transaction: t })
                    : null;

                const needsBrandImageWrite =
                    overrideMode ||
                    !currentNH ||
                    !isBrandImageRefPresent(currentNH.linkAnh) ||
                    (!isInternalBrandImagePath(currentNH.linkAnh) &&
                        !String(currentNH.linkAnh || "").startsWith("data:image/"));

                let finalUpdateLinkAnh = downloadedLinkAnh || rawPayloadLinkAnh;
                if (!downloadedLinkAnh && isStagingAutofillImagePath(rawPayloadLinkAnh)) {
                    finalUpdateLinkAnh = needsBrandImageWrite ? promoteIfStaging(rawPayloadLinkAnh) : undefined;
                }
                const brandInput = buildBrandInputWithLink(finalUpdateLinkAnh);

                if (don.maNhanHieu && !currentNH) {
                    console.warn(
                        `[AutoFill] Phát hiện maNhanHieu mồ côi (${don.maNhanHieu}) trên đơn ${don.maDonDangKy} (Số đơn ${don.soDon || "—"}) — tiến hành tự chữa lành.`
                    );
                    if (brandInput) {
                        const brandRes = await safeUpsertNhanHieuForDon({
                            existingMaNhanHieu: null,
                            nhanHieuInput: brandInput,
                            isUpdate: false,
                            isRelaxedIPACMode: true,
                            transaction: t,
                        });
                        nextMaNhanHieu = brandRes.ok ? (brandRes.maNhanHieu ?? null) : null;
                    } else {
                        nextMaNhanHieu = null;
                    }
                } else if (brandInput) {
                    let effectiveBrandInput = brandInput;
                    if (!overrideMode && currentNH) {
                        const filtered = {};
                        if (!hasVal(currentNH.tenNhanHieu) && hasVal(brandInput.tenNhanHieu)) {
                            filtered.tenNhanHieu = brandInput.tenNhanHieu;
                        }
                        if (!hasVal(currentNH.phanChuNhanHieu) && hasVal(brandInput.phanChuNhanHieu)) {
                            filtered.phanChuNhanHieu = brandInput.phanChuNhanHieu;
                        }
                        if (!currentNH.laNhanHinhThuanTuy && brandInput.laNhanHinhThuanTuy === true) {
                            filtered.laNhanHinhThuanTuy = true;
                        }
                        if (!hasVal(currentNH.moTa) && hasVal(brandInput.moTa)) {
                            filtered.moTa = brandInput.moTa;
                        }
                        if (needsBrandImageWrite && hasVal(brandInput.linkAnh)) {
                            filtered.linkAnh = brandInput.linkAnh;
                        }
                        effectiveBrandInput = Object.keys(filtered).length > 0 ? filtered : null;
                    }
                    if (effectiveBrandInput) {
                        const brandRes = await safeUpsertNhanHieuForDon({
                            existingMaNhanHieu: currentNH ? currentNH.maNhanHieu : null,
                            nhanHieuInput: effectiveBrandInput,
                            isUpdate: Boolean(currentNH),
                            isRelaxedIPACMode: true,
                            transaction: t,
                        });
                        if (brandRes.ok) nextMaNhanHieu = brandRes.maNhanHieu ?? null;
                    }
                }

                const prevTTVV = cleanStr(don.trangThaiVuViec);
                const nextTTVV = pickTrangThaiVuViecForImp04(don.trangThaiVuViec, payload.trangThaiVuViec, overrideMode);
                const nextTrangThaiDon = pickTrangThaiDonForImp04(
                    don.trangThaiDon,
                    payload.trangThaiDon,
                    nextTTVV,
                    prevTTVV,
                    overrideMode
                );
                const incomingKenhNopDon = cleanStr(payload.kenhNopDon);
                const nextKenhNopDon =
                    overrideMode && incomingKenhNopDon
                        ? incomingKenhNopDon
                        : (!hasVal(don.kenhNopDon) && incomingKenhNopDon) ||
                          (don.kenhNopDon === "QUOC_GIA" && incomingKenhNopDon === "MADRID" && hasVal(payload.soDangKyQuocTe))
                        ? incomingKenhNopDon
                        : don.kenhNopDon;

                const patch = {
                    soDon: pickApplyValue(don.soDon, cleanStr(item.soDon || payload.soDon), overrideMode),
                    maHoSoTTHC: pickApplyValue(don.maHoSoTTHC, cleanStr(item.maHoSoTTHC || payload.maHoSoTTHC), overrideMode),
                    maThamChieuToKhai: pickApplyValue(
                        don.maThamChieuToKhai,
                        cleanStr(item.maThamChieuToKhai || payload.maThamChieuToKhai),
                        overrideMode
                    ),
                    kenhNopDon: nextKenhNopDon,
                    soDangKyQuocTe: pickApplyValue(don.soDangKyQuocTe, cleanStr(payload.soDangKyQuocTe), overrideMode),
                    loaiNhanHieu: pickApplyValue(don.loaiNhanHieu, cleanStr(payload.loaiNhanHieu), overrideMode),
                    loaiDauHieu: pickApplyValue(don.loaiDauHieu, cleanStr(payload.loaiDauHieu), overrideMode),
                    mauSacYeuCauBaoHo: pickApplyValue(don.mauSacYeuCauBaoHo, cleanStr(payload.mauSacYeuCauBaoHo), overrideMode),
                    moTaNhanHieu: pickApplyValue(don.moTaNhanHieu, cleanStr(payload.moTaNhanHieu), overrideMode),
                    tuyenBoLoaiTruBaoHo: pickApplyValue(don.tuyenBoLoaiTruBaoHo, cleanStr(payload.tuyenBoLoaiTruBaoHo), overrideMode),
                    phienAm: pickApplyValue(don.phienAm, cleanStr(payload.phienAm), overrideMode),
                    dichNghia: pickApplyValue(don.dichNghia, cleanStr(payload.dichNghia), overrideMode),
                    maPhanLoaiVienna: pickApplyValue(don.maPhanLoaiVienna, cleanStr(payload.maPhanLoaiVienna), overrideMode),
                    tongLePhiToKhai: pickApplyValue(don.tongLePhiToKhai, cleanDecimal(payload.tongLePhiToKhai), overrideMode),
                    ngayKyToKhai: pickApplyValue(don.ngayKyToKhai, cleanDate(payload.ngayKyToKhai), overrideMode),
                    ngayNopDon: pickApplyValue(don.ngayNopDon, cleanDate(payload.ngayNopDon), overrideMode),
                    soBang: pickApplyValue(don.soBang, cleanStr(item.soBang || payload.soBang), overrideMode),
                    ngayCapBang: pickApplyValue(don.ngayCapBang, cleanDate(payload.ngayCapBang), overrideMode),
                    ngayHetHanBang: pickApplyValue(don.ngayHetHanBang, cleanDate(payload.ngayHetHanBang), overrideMode),
                    trangThaiVuViec: nextTTVV,
                    trangThaiDon: nextTrangThaiDon,
                    idDaiDienSHTT: pickApplyValue(don.idDaiDienSHTT, resolvedDD.idDaiDienSHTT, overrideMode),
                    daiDienSHTT: pickApplyValue(don.daiDienSHTT, resolvedDD.daiDienSHTT, overrideMode),
                    trangThaiBanGocGUQ: pickApplyValue(don.trangThaiBanGocGUQ, guqNorm.trangThaiBanGocGUQ, overrideMode),
                    hanNopBanGocGUQ: pickApplyValue(don.hanNopBanGocGUQ, guqNorm.hanNopBanGocGUQ, overrideMode),
                    ngayNopBanGocGUQ: pickApplyValue(don.ngayNopBanGocGUQ, guqNorm.ngayNopBanGocGUQ, overrideMode),
                    soQuyetDinhChapNhanHopLe: pickApplyValue(don.soQuyetDinhChapNhanHopLe, cleanStr(payload.soQuyetDinhChapNhanHopLe), overrideMode),
                    soCongBaoDon: pickApplyValue(don.soCongBaoDon, cleanStr(payload.soCongBaoDon), overrideMode),
                    ngayCongBoDon: pickApplyValue(don.ngayCongBoDon, cleanDate(payload.ngayCongBoDon), overrideMode),
                    soThongBaoCapBang: pickApplyValue(don.soThongBaoCapBang, cleanStr(payload.soThongBaoCapBang), overrideMode),
                    ngayThongBaoCapBang: pickApplyValue(don.ngayThongBaoCapBang, cleanDate(payload.ngayThongBaoCapBang), overrideMode),
                    ghiChu: pickApplyValue(don.ghiChu, cleanStr(payload.ghiChu), overrideMode),
                    maNhanHieu: nextMaNhanHieu,
                    maNhanSuCapNhap: actor,
                };

                if (!don.idKhachHang && resolvedKhId) {
                    patch.idKhachHang = resolvedKhId;
                }
                if (!cleanStr(don.maHoSoVuViec) && resolvedMaHoSoVuViec) {
                    patch.maHoSoVuViec = resolvedMaHoSoVuViec;
                }
                if (!cleanStr(don.maHoSo) && resolvedMaHoSoVuViec) {
                    patch.maHoSo = resolvedMaHoSoVuViec;
                }
                if (!don.idGUQ && resolvedIdGUQ) {
                    patch.idGUQ = resolvedIdGUQ;
                }
                if (Array.isArray(payload.quyenUuTiens) && payload.quyenUuTiens.length > 0) {
                    patch.coQuyenUuTien = true;
                }

                await don.update(patch, { transaction: t });

                const finalKhId = patch.idKhachHang ?? don.idKhachHang ?? null;
                if (overrideMode) {
                    const chuDonArr = Array.isArray(payload.dongChuDon)
                        ? payload.dongChuDon
                        : payload.chuDon || payload.tenChuDonTrenDon || finalKhId
                        ? [
                              {
                                  idKhachHang: finalKhId,
                                  thuTu: 1,
                                  laChuDonChinh: true,
                                  tenChuDonTrenDon: payload.chuDon?.tenKhachHang ?? payload.tenChuDonTrenDon,
                                  diaChiTrenDon:
                                      payload.chuDon?.diaChi ?? payload.diaChiTrenDon ?? payload.diaChi,
                                  maQuocGiaTrenDon:
                                      payload.chuDon?.maQuocGia ?? payload.maQuocGiaTrenDon ?? payload.maQuocGia,
                                  maQuocTichTrenDon:
                                      payload.chuDon?.maQuocTich ?? payload.maQuocTichTrenDon ?? payload.maQuocTich,
                                  loaiChuDon: payload.chuDon?.loaiKhachHang ?? payload.loaiChuDon,
                                  maSoThueTrenDon:
                                      payload.chuDon?.maSoThue ?? payload.maSoThueTrenDon ?? payload.maSoThue,
                              },
                          ]
                        : undefined;
                    if (chuDonArr || finalKhId) {
                        await syncDonDangKyChuDon({
                            maDonDangKy: don.maDonDangKy,
                            idKhachHang: finalKhId,
                            dongChuDon: chuDonArr,
                            transaction: t,
                        });
                    }
                } else if (finalKhId || payload.chuDon || payload.tenChuDonTrenDon || payload.diaChiTrenDon || payload.diaChi) {
                    const existingPrimaryCD = await DonDangKy_ChuDon.findOne({
                        where: { maDonDangKy: don.maDonDangKy, thuTu: 1 },
                        transaction: t,
                    });
                    const incTenCD = cleanStr(payload.chuDon?.tenKhachHang ?? payload.tenChuDonTrenDon);
                    const incDiaChiCD = cleanStr(payload.chuDon?.diaChi ?? payload.diaChiTrenDon ?? payload.diaChi);
                    if (existingPrimaryCD) {
                        const cdPatch = {};
                        if (!existingPrimaryCD.idKhachHang && finalKhId) cdPatch.idKhachHang = finalKhId;
                        if (!hasVal(existingPrimaryCD.tenChuDonTrenDon) && incTenCD) cdPatch.tenChuDonTrenDon = incTenCD;
                        if (!hasVal(existingPrimaryCD.diaChiTrenDon) && incDiaChiCD) cdPatch.diaChiTrenDon = incDiaChiCD;
                        if (Object.keys(cdPatch).length > 0) {
                            await existingPrimaryCD.update(cdPatch, { transaction: t });
                        }
                    } else if (finalKhId || incTenCD) {
                        await syncDonDangKyChuDon({
                            maDonDangKy: don.maDonDangKy,
                            idKhachHang: finalKhId,
                            dongChuDon: [
                                {
                                    idKhachHang: finalKhId,
                                    thuTu: 1,
                                    laChuDonChinh: true,
                                    tenChuDonTrenDon: incTenCD,
                                    diaChiTrenDon: incDiaChiCD,
                                    maQuocGiaTrenDon:
                                        payload.chuDon?.maQuocGia ?? payload.maQuocGiaTrenDon ?? payload.maQuocGia,
                                    maQuocTichTrenDon:
                                        payload.chuDon?.maQuocTich ?? payload.maQuocTichTrenDon ?? payload.maQuocTich,
                                    loaiChuDon: payload.chuDon?.loaiKhachHang ?? payload.loaiChuDon,
                                    maSoThueTrenDon:
                                        payload.chuDon?.maSoThue ?? payload.maSoThueTrenDon ?? payload.maSoThue,
                                },
                            ],
                            transaction: t,
                        });
                    }
                }

                await syncDonDKSPDV({
                    maDonDangKy: don.maDonDangKy,
                    maSPDVList: payload.maSPDVList,
                    spdvDetails: payload.spdvDetails,
                    isAutoImport: true,
                    replaceAll: overrideMode,
                    fillEmptyOnly: !overrideMode,
                    validSpdvSet: applyValidSpdvSet,
                    transaction: t,
                });
                if (Array.isArray(payload.quyenUuTiens)) {
                    await syncDonDangKyQuyenUuTien({
                        maDonDangKy: don.maDonDangKy,
                        quyenUuTiens: payload.quyenUuTiens,
                        transaction: t,
                    });
                }
                if (Array.isArray(payload.chiTietPhis)) {
                    await syncDonDangKyChiTietPhi({
                        maDonDangKy: don.maDonDangKy,
                        chiTietPhis: payload.chiTietPhis,
                        transaction: t,
                    });
                }

                const gcnSyncRes = await syncGCNForImp04Don({
                    batch,
                    don,
                    existingGcn: gcn,
                    item,
                    payload,
                    overrideMode,
                    actor,
                    txState,
                    transaction: t,
                });

                const diff = buildDiffObject(beforeSnap, don.toJSON());
                await item.update(
                    {
                        maDonDangKyMatched: don.maDonDangKy,
                        idGCNMatched: gcnSyncRes.gcn?.id || item.idGCNMatched,
                        trangThaiDoiSoat: "DA_AP_DUNG",
                        luuYTraSoat: appendImageFailNote(item.luuYTraSoat),
                        diffJson: diff,
                        appliedAt: new Date(),
                        appliedBy: actor,
                    },
                    { transaction: t }
                );
                await AuditLog.create(
                    {
                        tableName: "DonDangKy",
                        recordId: don.maDonDangKy,
                        action: "UPDATE",
                        oldData: beforeSnap,
                        newData: don.toJSON(),
                        changedBy: actor,
                    },
                    { transaction: t }
                );
                appliedResults.push({
                    itemId: item.id,
                    action: "CAP_NHAT",
                    maDonDangKy: don.maDonDangKy,
                    idGCN: gcnSyncRes.gcn?.id || null,
                    gcnAction: gcnSyncRes.action,
                    maKhachHang: resolvedMaKhachHang,
                    customerAction,
                    maHoSoVuViec: don.maHoSoVuViec || don.maHoSo || resolvedMaHoSoVuViec,
                    soGUQ: resolvedSoGUQ,
                    guqAction,
                    linkAnh: (needsBrandImageWrite ? finalUpdateLinkAnh : null) || null,
                });
                continue;
            }

            // =========================================================================
            // NGUỒN 2A: CÔNG BÁO A (CÔNG BỐ ĐƠN)
            // =========================================================================
            if (batch.nguonDuLieu === "CONG_BAO_A") {
                if (!don) {
                    throw new BusinessValidationError(
                        `Dòng #${item.dongSo || item.id}: Chưa tìm thấy đơn đăng ký đang theo dõi để cập nhật Công báo A.`,
                        400
                    );
                }
                const beforeSnap = don.toJSON();
                const soCongBaoDon = cleanStr(payload.soCongBaoDon ?? batch.soCongBao);
                const ngayCongBoDon = cleanDate(payload.ngayCongBoDon ?? batch.ngayCongBao);

                await don.update(
                    {
                        soCongBaoDon: pickApplyValue(don.soCongBaoDon, soCongBaoDon, overrideMode),
                        ngayCongBoDon: pickApplyValue(don.ngayCongBoDon, ngayCongBoDon, overrideMode),
                        maPhanLoaiVienna: pickApplyValue(don.maPhanLoaiVienna, cleanStr(payload.maPhanLoaiVienna), overrideMode),
                        trangThaiDon:
                            don.trangThaiDon === "Nộp đơn" || don.trangThaiDon === "Thẩm định hình thức"
                                ? "Công bố đơn"
                                : don.trangThaiDon,
                        maNhanSuCapNhap: actor,
                    },
                    { transaction: t }
                );

                const diff = buildDiffObject(beforeSnap, don.toJSON());
                await item.update(
                    {
                        maDonDangKyMatched: don.maDonDangKy,
                        trangThaiDoiSoat: "DA_AP_DUNG",
                        diffJson: diff,
                        appliedAt: new Date(),
                        appliedBy: actor,
                    },
                    { transaction: t }
                );
                await AuditLog.create(
                    {
                        tableName: "DonDangKy",
                        recordId: don.maDonDangKy,
                        action: "UPDATE",
                        oldData: beforeSnap,
                        newData: don.toJSON(),
                        changedBy: actor,
                    },
                    { transaction: t }
                );
                appliedResults.push({ itemId: item.id, action: "CONG_BAO_A", maDonDangKy: don.maDonDangKy });
                continue;
            }

            // =========================================================================
            // NGUỒN 2B: CÔNG BÁO B (CÔNG BỐ VĂN BẰNG)
            // =========================================================================
            if (batch.nguonDuLieu === "CONG_BAO_B") {
                const soBang = cleanStr(item.soBang || payload.soBang || gcn?.soBang || don?.soBang);
                const soCongBao = cleanStr(payload.soCongBao ?? batch.soCongBao);
                const ngayCongBo = cleanDate(payload.ngayCongBo ?? batch.ngayCongBao);
                const ngayCapBang = cleanDate(payload.ngayCapBang ?? don?.ngayCapBang);
                const ngayQuyetDinhCapBang = cleanDate(payload.ngayQuyetDinhCapBang);
                const quyetDinhSo = cleanStr(payload.quyetDinhSo);

                if (!gcn && !soBang) {
                    throw new BusinessValidationError(
                        `Dòng #${item.dongSo || item.id}: Thiếu số văn bằng hoặc văn bằng khớp để cập nhật Công báo B.`,
                        400
                    );
                }

                if (gcn) {
                    const beforeSnap = gcn.toJSON();
                    const resolvedDates = resolveGCNDatesForSave({
                        ngayNopDon: cleanDate(payload.ngayNopDon) || gcn.ngayNopDon || don?.ngayNopDon,
                        ngayHetHanBang: cleanDate(payload.ngayHetHanBang) || gcn.ngayHetHanBang,
                        hanGiaHan: cleanDate(payload.hanGiaHan) || gcn.hanGiaHan,
                    });
                    await gcn.update(
                        {
                            soCongBao: pickApplyValue(gcn.soCongBao, soCongBao, overrideMode),
                            ngayCongBo: pickApplyValue(gcn.ngayCongBo, ngayCongBo, overrideMode),
                            ngayCapBang: pickApplyValue(gcn.ngayCapBang, ngayCapBang, overrideMode),
                            ngayQuyetDinhCapBang: pickApplyValue(gcn.ngayQuyetDinhCapBang, ngayQuyetDinhCapBang, overrideMode),
                            quyetDinhSo: pickApplyValue(gcn.quyetDinhSo, quyetDinhSo, overrideMode),
                            ngayHetHanBang: resolvedDates.ngayHetHanBang,
                            hanGiaHan: resolvedDates.hanGiaHan,
                            maNhanSuCapNhap: actor,
                        },
                        { transaction: t }
                    );
                    if (don) {
                        await don.update(
                            {
                                soBang: pickApplyValue(don.soBang, gcn.soBang, overrideMode),
                                ngayCapBang: pickApplyValue(don.ngayCapBang, gcn.ngayCapBang, overrideMode),
                                idGCN_NH: don.idGCN_NH || gcn.id,
                            },
                            { transaction: t }
                        );
                    }
                    const diff = buildDiffObject(beforeSnap, gcn.toJSON());
                    await item.update(
                        {
                            idGCNMatched: gcn.id,
                            maDonDangKyMatched: don?.maDonDangKy || item.maDonDangKyMatched,
                            trangThaiDoiSoat: "DA_AP_DUNG",
                            diffJson: diff,
                            appliedAt: new Date(),
                            appliedBy: actor,
                        },
                        { transaction: t }
                    );
                    await AuditLog.create(
                        {
                            tableName: "GCN_NH",
                            recordId: String(gcn.id),
                            action: "UPDATE",
                            oldData: beforeSnap,
                            newData: gcn.toJSON(),
                            changedBy: actor,
                        },
                        { transaction: t }
                    );
                } else {
                    const inherited = don ? await buildGCNInheritedPayloadFromDon(don, { transaction: t }) : {};
                    const sanitizedRefs = await sanitizeInheritedGCNRefs(
                        {
                            idKhachHang: don?.idKhachHang,
                            idDoiTac: don?.idDoiTac,
                            idGUQ: don?.idGUQ,
                            maNhanHieu: don?.maNhanHieu,
                            idDaiDienSHTT: inherited.idDaiDienSHTT ?? don?.idDaiDienSHTT,
                        },
                        { txState, transaction: t, maDonDangKy: don?.maDonDangKy }
                    );
                    const resolvedDates = resolveGCNDatesForSave({
                        ngayNopDon: cleanDate(payload.ngayNopDon) || don?.ngayNopDon,
                        ngayHetHanBang: cleanDate(payload.ngayHetHanBang),
                        hanGiaHan: cleanDate(payload.hanGiaHan),
                    });
                    const newGCN = await GCN_NH.create(
                        {
                            ...inherited,
                            soBang,
                            maDonDangKy: don?.maDonDangKy || null,
                            soDon: cleanStr(item.soDon || payload.soDon || don?.soDon),
                            maHoSo: don?.maHoSo || don?.maHoSoVuViec || null,
                            ...sanitizedRefs,
                            maQuocGia: "VN",
                            ngayNopDon: cleanDate(payload.ngayNopDon) || don?.ngayNopDon || null,
                            ngayCapBang,
                            ngayHetHanBang: resolvedDates.ngayHetHanBang,
                            hanGiaHan: resolvedDates.hanGiaHan,
                            quyetDinhSo,
                            soCongBao,
                            ngayCongBo,
                            ngayQuyetDinhCapBang,
                            isAutoImport: true,
                            maNhanSuCapNhap: actor,
                        },
                        { transaction: t }
                    );
                    if (don) {
                        await don.update({ idGCN_NH: newGCN.id, soBang, ngayCapBang }, { transaction: t });
                    }
                    const diff = buildDiffObject({}, newGCN.toJSON());
                    await item.update(
                        {
                            idGCNMatched: newGCN.id,
                            maDonDangKyMatched: don?.maDonDangKy || null,
                            trangThaiDoiSoat: "DA_AP_DUNG",
                            diffJson: diff,
                            appliedAt: new Date(),
                            appliedBy: actor,
                        },
                        { transaction: t }
                    );
                    await AuditLog.create(
                        {
                            tableName: "GCN_NH",
                            recordId: String(newGCN.id),
                            action: "CREATE",
                            oldData: null,
                            newData: newGCN.toJSON(),
                            changedBy: actor,
                        },
                        { transaction: t }
                    );
                }

                appliedResults.push({ itemId: item.id, action: "CONG_BAO_B", soBang });
                continue;
            }

            // =========================================================================
            // NGUỒN 3: CÔNG VĂN CỤC SHTT
            // =========================================================================
            if (batch.nguonDuLieu === "CONG_VAN") {
                if (!don) {
                    throw new BusinessValidationError(
                        `Dòng #${item.dongSo || item.id}: Chưa tìm thấy đơn đăng ký đang theo dõi để cập nhật Công văn.`,
                        400
                    );
                }

                const soCongVan = cleanStr(item.soCongVan || payload.soCongVan);
                const loaiThongBao = cleanStr(payload.loaiThongBao) || "KHAC";
                const loaiThamDinh =
                    cleanStr(payload.loaiThamDinh) === "HinhThuc" || loaiThongBao === "THONG_BAO_HINH_THUC"
                        ? "HinhThuc"
                        : "NoiDung";

                let existingLS = null;
                if (soCongVan) {
                    existingLS = await LichSuThamDinh.findOne({
                        where: { maDonDangKy: don.maDonDangKy, soCongVan },
                        transaction: t,
                    });
                }

                const lsPayload = {
                    maDonDangKy: don.maDonDangKy,
                    loaiThamDinh,
                    ngayNhanThongBaoTuChoiTD:
                        cleanDate(payload.ngayNhanThongBaoTuChoiTD || payload.ngayCongVan) || dayjs().format("YYYY-MM-DD"),
                    ketQuaThamDinh: cleanStr(payload.ketQuaThamDinh) === "Dat" ? "Dat" : "KhongDat",
                    hanTraLoi: cleanDate(payload.hanTraLoi),
                    ghiChu: cleanStr(payload.ghiChu),
                    soCongVan,
                    ngayCongVan: cleanDate(payload.ngayCongVan),
                    soQuyetDinhTuChoi: cleanStr(payload.soQuyetDinhTuChoi),
                    ngayQuyetDinhTuChoi: cleanDate(payload.ngayQuyetDinhTuChoi),
                    loaiThongBao,
                    lyDoTuChoi: cleanStr(payload.lyDoTuChoi),
                    noiDungTomTat: cleanStr(payload.noiDungTomTat),
                    tenFileCongVan: cleanStr(payload.tenFileCongVan) || batch.tenFileNguon,
                    linkFileCongVan: cleanStr(payload.linkFileCongVan) || batch.duongDanFileNguon,
                    soCongVanTraLoi: cleanStr(payload.soCongVanTraLoi),
                    tenFileTraLoi: cleanStr(payload.tenFileTraLoi),
                    linkFileTraLoi: cleanStr(payload.linkFileTraLoi),
                };

                let lsRecord;
                let lsAction;
                let beforeLS = null;
                if (existingLS) {
                    beforeLS = existingLS.toJSON();
                    await existingLS.update(
                        {
                            ngayCongVan: pickApplyValue(existingLS.ngayCongVan, lsPayload.ngayCongVan, overrideMode),
                            hanTraLoi: pickApplyValue(existingLS.hanTraLoi, lsPayload.hanTraLoi, overrideMode),
                            soQuyetDinhTuChoi: pickApplyValue(
                                existingLS.soQuyetDinhTuChoi,
                                lsPayload.soQuyetDinhTuChoi,
                                overrideMode
                            ),
                            ngayQuyetDinhTuChoi: pickApplyValue(
                                existingLS.ngayQuyetDinhTuChoi,
                                lsPayload.ngayQuyetDinhTuChoi,
                                overrideMode
                            ),
                            loaiThongBao: pickApplyValue(existingLS.loaiThongBao, lsPayload.loaiThongBao, overrideMode),
                            lyDoTuChoi: pickApplyValue(existingLS.lyDoTuChoi, lsPayload.lyDoTuChoi, overrideMode),
                            noiDungTomTat: pickApplyValue(existingLS.noiDungTomTat, lsPayload.noiDungTomTat, overrideMode),
                            tenFileCongVan: pickApplyValue(existingLS.tenFileCongVan, lsPayload.tenFileCongVan, overrideMode),
                            linkFileCongVan: pickApplyValue(existingLS.linkFileCongVan, lsPayload.linkFileCongVan, overrideMode),
                        },
                        { transaction: t }
                    );
                    lsRecord = existingLS;
                    lsAction = "UPDATE";
                } else {
                    const maxLan = await LichSuThamDinh.max("lanThamDinh", {
                        where: { maDonDangKy: don.maDonDangKy, loaiThamDinh },
                        transaction: t,
                    });
                    lsRecord = await LichSuThamDinh.create(
                        {
                            ...lsPayload,
                            lanThamDinh: (Number(maxLan) || 0) + 1,
                        },
                        { transaction: t }
                    );
                    lsAction = "CREATE";
                }

                const donBefore = don.toJSON();
                const donPatch = {};
                if (payload.soQuyetDinhChapNhanHopLe) {
                    donPatch.soQuyetDinhChapNhanHopLe = pickApplyValue(
                        don.soQuyetDinhChapNhanHopLe,
                        cleanStr(payload.soQuyetDinhChapNhanHopLe),
                        overrideMode
                    );
                }
                if (payload.soThongBaoCapBang) {
                    donPatch.soThongBaoCapBang = pickApplyValue(
                        don.soThongBaoCapBang,
                        cleanStr(payload.soThongBaoCapBang),
                        overrideMode
                    );
                }
                if (payload.ngayThongBaoCapBang) {
                    donPatch.ngayThongBaoCapBang = pickApplyValue(
                        don.ngayThongBaoCapBang,
                        cleanDate(payload.ngayThongBaoCapBang),
                        overrideMode
                    );
                }
                if (payload.hanNopPhiCapBang) {
                    donPatch.hanNopPhiCapBang = pickApplyValue(
                        don.hanNopPhiCapBang,
                        cleanDate(payload.hanNopPhiCapBang),
                        overrideMode
                    );
                }
                if (lsPayload.hanTraLoi && !don.hanTraLoi) {
                    donPatch.hanTraLoi = lsPayload.hanTraLoi;
                }
                if (Object.keys(donPatch).length > 0) {
                    await don.update({ ...donPatch, maNhanSuCapNhap: actor }, { transaction: t });
                }

                const diff = {
                    lichSuThamDinh: buildDiffObject(beforeLS || {}, lsRecord.toJSON()),
                    donDangKy: buildDiffObject(donBefore, don.toJSON()),
                };
                await item.update(
                    {
                        maDonDangKyMatched: don.maDonDangKy,
                        trangThaiDoiSoat: "DA_AP_DUNG",
                        diffJson: diff,
                        appliedAt: new Date(),
                        appliedBy: actor,
                    },
                    { transaction: t }
                );
                await AuditLog.create(
                    {
                        tableName: "LichSuThamDinh",
                        recordId: String(lsRecord.id),
                        action: lsAction,
                        oldData: beforeLS,
                        newData: lsRecord.toJSON(),
                        changedBy: actor,
                    },
                    { transaction: t }
                );
                appliedResults.push({
                    itemId: item.id,
                    action: "CONG_VAN",
                    maDonDangKy: don.maDonDangKy,
                    idLichSu: lsRecord.id,
                });
            }
        }
        currentItemContext = null;

        const commitCode = generateCommitCode(batch.id);
        const now = new Date();
        const isDirectApply = !requireApproval && previousBatchStatus !== "CHO_PHE_DUYET";
        await recomputeBatchStats(batch.id, { keepStatus: true, transaction: t });
        await batch.update(
            {
                trangThaiBatch: "DA_AP_DUNG",
                maNhanSuTrinh: batch.maNhanSuTrinh || actor,
                maNhanSuDuyet: requireApproval ? actor : null,
                appliedAt: now,
                commitCode,
            },
            { transaction: t }
        );

        await writeAutoFillAuditLog({
            batchId: batch.id,
            revision: batch.revision || 1,
            action: isDirectApply ? "DIRECT_APPLIED" : "APPROVED_AND_APPLIED",
            req,
            detailJson: {
                commitCode,
                selfApproved: isSelfApproved,
                actorRole,
                appliedCount: appliedResults.length,
                autoCreatedCustomersCount,
                autoCreatedGUQsCount,
                imageDownloadSummary,
                appliedResults,
                ...(isDirectApply
                    ? { directApply: true, requireApproval: false }
                    : { requireApproval }),
            },
            transaction: t,
        });

        await t.commit();

        const updatedBatch = await AutoFillImportBatch.findByPk(batch.id, {
            include: [{ model: AutoFillImportItem, as: "items" }],
        });

        return res.status(200).json({
            message: `Đã cập nhật thành công ${appliedResults.length} hồ sơ vào hệ thống.`,
            commitCode,
            appliedAt: now,
            ngayApDung: now,
            autoCreatedCustomersCount,
            autoCreatedGUQsCount,
            imageDownloadSummary,
            results: appliedResults,
            appliedResults,
            batch: formatBatchResponse(updatedBatch),
        });
    } catch (error) {
        if (t && !t.finished) await t.rollback();
        cleanupImages();
        const safeErr = resolveSafeErrorResponse(error, "applyAutoFillBatch");
        const hasRowPrefix = /^Dòng\s+/i.test(safeErr.message || "");
        const finalMessage =
            currentItemContext && !hasRowPrefix
                ? `Dòng ${currentItemContext.dongSo ?? currentItemContext.itemId} (Số đơn ${currentItemContext.soDon}): ${safeErr.message}`
                : safeErr.message;
        await writeAutoFillAuditLog({
            batchId: batchSnapshotForLog.id,
            revision: batchSnapshotForLog.revision,
            action: "APPLY_FAILED",
            req,
            detailJson: {
                statusCode: safeErr.status,
                errorType: safeErr.errorType,
                error: finalMessage,
                failedItem: currentItemContext,
            },
        }).catch(() => {});

        return res.status(safeErr.status).json({ message: finalMessage });
    }
};

export const applyAutoFillBatch = (req, res) => applyAutoFillBatchWithDeps(req, res);
