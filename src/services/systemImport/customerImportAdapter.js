import { Op, Sequelize } from "sequelize";
import { KhachHangCuoi } from "../../models/khanhHangCuoiModel.js";
import { DoiTac } from "../../models/doiTacModel.js";
import { QuocGia } from "../../models/quocGiaModel.js";
import { NganhNghe } from "../../models/nganhNgheModel.js";
import { NhanSu } from "../../models/nhanSuModel.js";
import { NhomKhachHang } from "../../models/nhomKhachHangModel.js";
import { AuditLog } from "../../models/auditLogModel.js";
import { fixMojibake } from "../../utils/fixEncoding.js";
import {
    buildShortCompanyName,
    computeCompanyNameSimilarity,
    findFuzzyCustomerCandidates,
    normalizeCompanyName,
} from "../../utils/autoFillResolutionHelper.js";
import {
    buildQuocGiaLookup,
    cleanInt,
    cleanStr,
    computeEntityFieldDiffs,
    createSystemImportError,
    normalizeCodeKey,
    normalizeLookupKey,
    resolveQuocGiaCode,
    sanitizeSelectedOverwriteFields,
    toEpochSeconds,
    validateEmailList,
} from "./systemImportShared.js";

const DEFAULT_CUSTOMER_STATUS = "Đang hoạt động";
const MAX_QUOC_TICH_LENGTH = 20;

const CUSTOMER_FIELD_DEFS = [
    { key: "tenKhachHang", label: "Tên khách hàng" },
    { key: "tenVietTatKH", label: "Tên viết tắt" },
    { key: "maDoiTac", label: "Đối tác" },
    { key: "maQuocGia", label: "Quốc gia" },
    { key: "maNganhNghe", label: "Ngành nghề" },
    { key: "nguoiLienHe", label: "Người liên hệ" },
    { key: "diaChi", label: "Địa chỉ" },
    { key: "sdt", label: "Số điện thoại" },
    { key: "email", label: "Email" },
    { key: "loaiKhachHang", label: "Loại khách hàng" },
    { key: "maSoThue", label: "Mã số thuế" },
    { key: "maQuocTich", label: "Quốc tịch" },
    { key: "trangThai", label: "Trạng thái" },
    { key: "moTa", label: "Mô tả" },
    { key: "ghiChu", label: "Ghi chú" },
    { key: "maKhachHangCu", label: "Mã khách hàng cũ" },
    { key: "maNhanSu", label: "Nhân sự phụ trách" },
    { key: "idNhomKhachHang", label: "Nhóm khách hàng" },
];

const OVERWRITABLE_FIELDS = new Set(CUSTOMER_FIELD_DEFS.map((f) => f.key));
const REQUIRED_NON_NULL_FIELDS = new Set(["tenKhachHang"]);
const ALL_PAYLOAD_FIELDS = new Set(["maKhachHang", ...OVERWRITABLE_FIELDS]);

const HONORIFIC_PREFIX_RE = /^(?:ch[ịi]|anh|em|ms|mr|mrs|miss|dr|[ôo]ng|b[àa]|c[ôo]|ch[úu])\.?\s+/i;

const PARTNER_GENERIC_TOKENS = new Set([
    "ip",
    "ipm",
    "co",
    "vn",
    "law",
    "ltd",
    "inc",
    "llc",
    "llp",
    "corp",
    "general",
    "legal",
    "firm",
]);

/**
 * Chuẩn hóa tên đối tác về lõi nhận diện: bỏ phần trong ngoặc, dấu câu và các hậu tố pháp lý/chung.
 */
const normalizePartnerCore = (raw) => {
    const s = cleanStr(raw);
    if (!s) return "";
    let norm = s
        .replace(/\([^)]*\)/g, " ")
        .replace(/（[^）]*）/g, " ")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/đ/g, "d")
        .replace(/Đ/g, "D")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, " ")
        .replace(/\s+/g, " ")
        .trim();

    if (!norm) return "";

    // Bỏ cụm từ dài trước để tránh để sót token lẻ
    const phrasePatterns = [
        /\bco\s+ltd\b/g,
        /\bsdn\s+bhd\b/g,
        /\bpatent\s+agency\b/g,
        /\blaw\s+firm\b/g,
        /\bvan\s+phong\s+luat\s+su\b/g,
        /\bcong\s+ty\s+luat\b/g,
        /\bcong\s+ty\s+co\s+phan\b/g,
        /\bcong\s+ty\s+tnhh\b/g,
        /\bcong\s+ty\b/g,
        /\btu\s+van\b/g,
        /\bdich\s+vu\b/g,
        /\btoan\s+cau\b/g,
        /\bviet\s+nam\b/g,
    ];
    for (const re of phrasePatterns) {
        norm = norm.replace(re, " ");
    }

    // Bỏ hậu tố/từ đơn chung
    const wordPatterns = [
        /\b(?:ltd|limited|inc|incorporated|llc|llp|corp|corporation|pte|pty|co|general|services|service|patent|legal|law|attorneys|licensed|counsels|consultancy|consultants|consulting|ctcp|tnhh|shtt|global|vietnam)\b/g,
    ];
    for (const re of wordPatterns) {
        norm = norm.replace(re, " ");
    }

    return norm.replace(/\s+/g, " ").trim();
};

const stripHonorificPrefix = (raw) => {
    let s = cleanStr(raw) || "";
    while (HONORIFIC_PREFIX_RE.test(s)) {
        s = s.replace(HONORIFIC_PREFIX_RE, "").trim();
    }
    return s;
};

const buildCodeOrNameLookup = (rows = [], codeKeyField, nameKeyField, { numericValue = false } = {}) => {
    const byCodeUpper = new Map();
    const byNameKey = new Map();
    const byId = new Map();

    for (const row of rows || []) {
        const rawCode = cleanStr(row?.[codeKeyField]);
        const value = numericValue ? cleanInt(row?.id) : rawCode;
        if (value === null || value === undefined) continue;

        if (numericValue && row?.id !== undefined) {
            byId.set(Number(row.id), Number(row.id));
        }
        if (rawCode) {
            byCodeUpper.set(rawCode.toUpperCase(), value);
            const codeNameKey = normalizeLookupKey(rawCode);
            if (codeNameKey && !byNameKey.has(codeNameKey)) byNameKey.set(codeNameKey, value);
        }
        const rawName = cleanStr(row?.[nameKeyField]);
        if (rawName) {
            const nameKey = normalizeLookupKey(rawName);
            if (nameKey && !byNameKey.has(nameKey)) byNameKey.set(nameKey, value);
        }
    }

    return { byCodeUpper, byNameKey, byId };
};

const buildNhanSuLookup = (rows = []) => {
    const byCodeUpper = new Map();
    const byNameKey = new Map();
    const staffList = [];

    for (const row of rows || []) {
        const maNhanSu = cleanStr(row?.maNhanSu);
        if (!maNhanSu) continue;
        const hoTen = cleanStr(row?.hoTen) || maNhanSu;
        const hoTenKey = normalizeLookupKey(hoTen);
        const entry = { maNhanSu, hoTen, hoTenKey };
        staffList.push(entry);
        byCodeUpper.set(maNhanSu.toUpperCase(), entry);
        if (hoTenKey) {
            if (!byNameKey.has(hoTenKey)) byNameKey.set(hoTenKey, []);
            byNameKey.get(hoTenKey).push(entry);
        }
    }

    return { byCodeUpper, byNameKey, staffList };
};

const buildDoiTacLookup = (rows = []) => {
    const byCodeUpper = new Map();
    const byNameKey = new Map();
    const partners = [];

    for (const raw of rows || []) {
        const maDoiTac = cleanStr(raw?.maDoiTac);
        if (!maDoiTac) continue;
        const tenDoiTac = cleanStr(raw?.tenDoiTac != null ? fixMojibake(raw.tenDoiTac) : raw.tenDoiTac) || maDoiTac;
        const nameKey = normalizeLookupKey(tenDoiTac);
        const core = normalizePartnerCore(tenDoiTac);
        const coreCompact = core.replace(/\s+/g, "");
        const coreNoIp = core.replace(/\b(?:ip|ipm)\b/g, " ").replace(/\s+/g, " ").trim();
        const coreTokens = core ? core.split(" ").filter(Boolean) : [];
        const entry = {
            id: raw.id,
            maDoiTac,
            tenDoiTac,
            maQuocGia: cleanStr(raw?.maQuocGia),
            nameKey,
            core,
            coreCompact,
            coreNoIp,
            coreTokens,
        };
        partners.push(entry);
        byCodeUpper.set(maDoiTac.toUpperCase(), entry);
        if (nameKey) {
            if (!byNameKey.has(nameKey)) byNameKey.set(nameKey, []);
            byNameKey.get(nameKey).push(entry);
        }
    }

    return { byCodeUpper, byNameKey, partners };
};

const formatStaffCandidate = (entry) => ({
    maNhanSu: entry.maNhanSu,
    hoTen: entry.hoTen,
});

const formatPartnerRefCandidate = (entry, score = null) => ({
    id: entry.id,
    maDoiTac: entry.maDoiTac,
    tenDoiTac: entry.tenDoiTac,
    maQuocGia: entry.maQuocGia || null,
    ...(score !== null ? { score } : {}),
});

/**
 * Khớp thông minh nhân sự phụ trách:
 * 1) Khớp chính xác mã / họ tên.
 * 2) Nếu có `/` hoặc `-` (VD: "Mai Phương/Hùng"), tách lấy phần tử đầu tiên.
 * 3) Bỏ danh xưng tiền tố (chị, anh, em, ms, mr, mrs, dr...).
 * 4) Khớp tên ngắn <-> tên đầy đủ 2 chiều CHỈ KHI duy nhất 1 bản ghi khớp.
 */
export const resolveNhanSuCode = (rawValue, nhanSuLookup) => {
    const raw = cleanStr(rawValue);
    if (!raw || !nhanSuLookup) {
        return { matched: false, code: null, candidates: [], reason: "Thiếu dữ liệu nhân sự." };
    }

    // 1. Khớp chính xác chuỗi gốc
    const fullUpper = raw.toUpperCase();
    if (nhanSuLookup.byCodeUpper.has(fullUpper)) {
        return { matched: true, code: nhanSuLookup.byCodeUpper.get(fullUpper).maNhanSu, candidates: [] };
    }
    const fullKey = normalizeLookupKey(raw);
    const fullExactNames = fullKey ? (nhanSuLookup.byNameKey.get(fullKey) || []) : [];
    if (fullExactNames.length === 1) {
        return { matched: true, code: fullExactNames[0].maNhanSu, candidates: [] };
    }
    if (fullExactNames.length > 1) {
        return {
            matched: false,
            code: null,
            candidates: fullExactNames.slice(0, 3).map(formatStaffCandidate),
            reason: `Có ${fullExactNames.length} nhân sự trùng tên "${raw}".`,
        };
    }

    // 2. Tách phần tử đầu tiên nếu có `/` hoặc `-`
    const firstPart = /[\/-]/.test(raw)
        ? raw
              .split(/[\/-]+/)
              .map((p) => p.trim())
              .find(Boolean) || raw
        : raw;

    // 3. Bỏ tiền tố danh xưng
    const stripped = stripHonorificPrefix(firstPart);
    const candidateUpper = stripped.toUpperCase();
    if (nhanSuLookup.byCodeUpper.has(candidateUpper)) {
        return { matched: true, code: nhanSuLookup.byCodeUpper.get(candidateUpper).maNhanSu, candidates: [] };
    }

    const incomingKey = normalizeLookupKey(stripped);
    if (!incomingKey) {
        return { matched: false, code: null, candidates: [], reason: `Nhân sự "${raw}" chưa có trên hệ thống.` };
    }

    const exactAfterClean = nhanSuLookup.byNameKey.get(incomingKey) || [];
    if (exactAfterClean.length === 1) {
        return { matched: true, code: exactAfterClean[0].maNhanSu, candidates: [] };
    }
    if (exactAfterClean.length > 1) {
        return {
            matched: false,
            code: null,
            candidates: exactAfterClean.slice(0, 3).map(formatStaffCandidate),
            reason: `Có ${exactAfterClean.length} nhân sự trùng tên "${stripped}".`,
        };
    }

    // 4. Khớp tên ngắn <-> tên đầy đủ 2 chiều (chỉ tự khớp khi duy nhất 1 bản ghi)
    if (incomingKey.length >= 2) {
        const suffixMatches = nhanSuLookup.staffList.filter((s) => {
            if (!s.hoTenKey || s.hoTenKey.length < 2) return false;
            return (
                incomingKey.endsWith(" " + s.hoTenKey) ||
                s.hoTenKey.endsWith(" " + incomingKey)
            );
        });
        if (suffixMatches.length === 1) {
            return { matched: true, code: suffixMatches[0].maNhanSu, candidates: [] };
        }
        if (suffixMatches.length > 1) {
            return {
                matched: false,
                code: null,
                candidates: suffixMatches.slice(0, 3).map(formatStaffCandidate),
                reason: `Có ${suffixMatches.length} nhân sự trùng tên ngắn "${stripped}".`,
            };
        }
    }

    return {
        matched: false,
        code: null,
        candidates: [],
        reason: `Nhân sự "${raw}" chưa có trên hệ thống.`,
    };
};

/**
 * Khớp thông minh đối tác qua 4 tầng:
 * 1) Chính xác mã / tên.
 * 2) Lõi tên bỏ ngoặc, dấu câu, hậu tố pháp lý / từ chung (`core`, `coreCompact`, `coreNoIp`).
 * 3) Token đơn nổi bật ở đầu/cuối lõi tên DB (VD: "BC" <-> "BC Pacific", "ATA" <-> "Công ty Luật TNHH Toàn cầu ATA").
 * 4) Độ tương đồng `computeCompanyNameSimilarity`: tự khớp duy nhất nếu >= 85; trả tối đa 3 ứng viên nếu 65..84 hoặc nhiều >= 85.
 */
export const resolveDoiTacCode = (rawValue, doiTacLookup) => {
    const raw = cleanStr(rawValue);
    if (!raw || !doiTacLookup) {
        return { matched: false, code: null, candidates: [], reason: "Thiếu dữ liệu đối tác." };
    }

    // Tier 1: Khớp chính xác mã / tên
    const upper = raw.toUpperCase();
    if (doiTacLookup.byCodeUpper.has(upper)) {
        return { matched: true, code: doiTacLookup.byCodeUpper.get(upper).maDoiTac, candidates: [] };
    }
    const nameKey = normalizeLookupKey(raw);
    const exactNames = nameKey ? (doiTacLookup.byNameKey.get(nameKey) || []) : [];
    if (exactNames.length === 1) {
        return { matched: true, code: exactNames[0].maDoiTac, candidates: [] };
    }
    if (exactNames.length > 1) {
        return {
            matched: false,
            code: null,
            candidates: exactNames.slice(0, 3).map((p) => formatPartnerRefCandidate(p, 100)),
            reason: `Có ${exactNames.length} đối tác trùng tên "${raw}".`,
        };
    }

    // Tier 2: Lõi tên đã chuẩn hóa
    const inCore = normalizePartnerCore(raw);
    const inCompact = inCore.replace(/\s+/g, "");
    const inNoIp = inCore.replace(/\b(?:ip|ipm)\b/g, " ").replace(/\s+/g, " ").trim();

    if (inCore) {
        const coreMatches = doiTacLookup.partners.filter((p) => p.core && p.core === inCore);
        if (coreMatches.length === 1) {
            return { matched: true, code: coreMatches[0].maDoiTac, candidates: [] };
        }
        if (coreMatches.length > 1) {
            return {
                matched: false,
                code: null,
                candidates: coreMatches.slice(0, 3).map((p) => formatPartnerRefCandidate(p, 98)),
                reason: `Có ${coreMatches.length} đối tác tương ứng với "${raw}".`,
            };
        }
    }

    if (inCompact && inCompact.length >= 2) {
        const compactMatches = doiTacLookup.partners.filter((p) => p.coreCompact && p.coreCompact === inCompact);
        if (compactMatches.length === 1) {
            return { matched: true, code: compactMatches[0].maDoiTac, candidates: [] };
        }
        if (compactMatches.length > 1) {
            return {
                matched: false,
                code: null,
                candidates: compactMatches.slice(0, 3).map((p) => formatPartnerRefCandidate(p, 96)),
                reason: `Có ${compactMatches.length} đối tác tương ứng với "${raw}".`,
            };
        }
    }

    if (inNoIp && inNoIp.length >= 2) {
        const noIpMatches = doiTacLookup.partners.filter((p) => p.coreNoIp && p.coreNoIp === inNoIp);
        if (noIpMatches.length === 1) {
            return { matched: true, code: noIpMatches[0].maDoiTac, candidates: [] };
        }
        if (noIpMatches.length > 1) {
            return {
                matched: false,
                code: null,
                candidates: noIpMatches.slice(0, 3).map((p) => formatPartnerRefCandidate(p, 95)),
                reason: `Có ${noIpMatches.length} đối tác tương ứng với "${raw}".`,
            };
        }
    }

    // Tier 3: Token đơn nổi bật (VD: "BC" <-> "BC Pacific", "ATA" <-> "Công ty Luật TNHH Toàn cầu ATA")
    const inTokens = inCore ? inCore.split(" ").filter(Boolean) : [];
    if (inTokens.length === 1 && inTokens[0].length >= 2 && !PARTNER_GENERIC_TOKENS.has(inTokens[0])) {
        const tok = inTokens[0];
        const edgeMatches = doiTacLookup.partners.filter(
            (p) => p.coreTokens.length > 0 && (p.coreTokens[0] === tok || p.coreTokens[p.coreTokens.length - 1] === tok)
        );
        if (edgeMatches.length === 1) {
            return { matched: true, code: edgeMatches[0].maDoiTac, candidates: [] };
        }
        if (edgeMatches.length > 1) {
            return {
                matched: false,
                code: null,
                candidates: edgeMatches.slice(0, 3).map((p) => formatPartnerRefCandidate(p, 88)),
                reason: `Có ${edgeMatches.length} đối tác cùng tên viết tắt "${raw}".`,
            };
        }
    }

    // Tier 4: Fuzzy similarity
    const scored = [];
    for (const p of doiTacLookup.partners) {
        const fullScore = computeCompanyNameSimilarity(raw, p.tenDoiTac);
        const coreScore = inCore && p.core ? computeCompanyNameSimilarity(inCore, p.core) : 0;
        const bestScore = Math.max(fullScore, coreScore);
        if (bestScore >= 65) {
            scored.push({ partner: p, score: bestScore });
        }
    }
    scored.sort((a, b) => b.score - a.score || (Number(a.partner.id) || 0) - (Number(b.partner.id) || 0));

    const highMatches = scored.filter((s) => s.score >= 85);
    if (highMatches.length === 1) {
        return { matched: true, code: highMatches[0].partner.maDoiTac, candidates: [] };
    }

    const candidateSource = highMatches.length > 1 ? highMatches : scored;
    const candidates = candidateSource.slice(0, 3).map(({ partner, score }) => formatPartnerRefCandidate(partner, score));

    return {
        matched: false,
        code: null,
        candidates,
        reason:
            highMatches.length > 1
                ? `Có ${highMatches.length} đối tác gần giống với "${raw}".`
                : `Đối tác "${raw}" chưa có trên hệ thống.`,
    };
};

const resolveFromLookup = (rawValue, lookup, { numericValue = false } = {}) => {
    if (numericValue) {
        const asInt = cleanInt(rawValue);
        if (asInt !== null && lookup.byId.has(asInt)) return lookup.byId.get(asInt);
    }
    const s = cleanStr(rawValue);
    if (!s) return null;
    if (lookup.byCodeUpper.has(s.toUpperCase())) return lookup.byCodeUpper.get(s.toUpperCase());
    const key = normalizeLookupKey(s);
    if (lookup.byNameKey.has(key)) return lookup.byNameKey.get(key);
    return null;
};

const normalizeLoaiKhachHang = (rawValue) => {
    const s = cleanStr(rawValue);
    if (!s) return { valid: true, value: null, normalized: false };
    const key = normalizeLookupKey(s);
    if (
        key === "to_chuc" ||
        key === "to chuc" ||
        key === "to chuc / doanh nghiep" ||
        key === "to chuc/doanh nghiep" ||
        key === "doanh nghiep" ||
        key === "organization" ||
        key === "company" ||
        key === "corporate"
    ) {
        return { valid: true, value: "TO_CHUC", normalized: s !== "TO_CHUC" };
    }
    if (key === "ca_nhan" || key === "ca nhan" || key === "individual" || key === "person") {
        return { valid: true, value: "CA_NHAN", normalized: s !== "CA_NHAN" };
    }
    return { valid: false, value: s, normalized: false };
};

const formatCustomerCandidate = (row, score = null) => ({
    id: row.id,
    maKhachHang: row.maKhachHang,
    tenKhachHang: row.tenKhachHang,
    tenVietTatKH: row.tenVietTatKH || null,
    maDoiTac: row.maDoiTac || null,
    maQuocGia: row.maQuocGia || null,
    diaChi: row.diaChi || null,
    maSoThue: row.maSoThue || null,
    daXoa: Boolean(row.daXoa),
    ...(score !== null ? { score } : {}),
});

const buildCustomerSnapshot = (row, extras = {}) => {
    if (!row) return Object.keys(extras).length > 0 ? { ...extras } : null;
    return {
        id: row.id,
        maKhachHang: row.maKhachHang,
        tenKhachHang: row.tenKhachHang,
        tenVietTatKH: row.tenVietTatKH || null,
        maDoiTac: row.maDoiTac || null,
        maQuocGia: row.maQuocGia || null,
        maNganhNghe: row.maNganhNghe || null,
        nguoiLienHe: row.nguoiLienHe || null,
        diaChi: row.diaChi || null,
        sdt: row.sdt || null,
        email: row.email || null,
        loaiKhachHang: row.loaiKhachHang || null,
        maSoThue: row.maSoThue || null,
        maQuocTich: row.maQuocTich || null,
        trangThai: row.trangThai || null,
        moTa: row.moTa || null,
        ghiChu: row.ghiChu || null,
        maKhachHangCu: row.maKhachHangCu || null,
        maNhanSu: row.maNhanSu || null,
        idNhomKhachHang: row.idNhomKhachHang ?? null,
        daXoa: Boolean(row.daXoa),
        updatedAt: row.updatedAt || null,
        ...extras,
    };
};

const pickAllowedPayload = (rawPayload = {}) => {
    const out = {};
    for (const key of ALL_PAYLOAD_FIELDS) {
        if (!Object.prototype.hasOwnProperty.call(rawPayload, key)) continue;
        if (key === "idNhomKhachHang") {
            const rawVal = rawPayload[key];
            const asInt = cleanInt(rawVal);
            out[key] = asInt !== null ? asInt : cleanStr(rawVal);
        } else {
            out[key] = cleanStr(rawPayload[key]);
        }
    }
    return out;
};

const appendUnresolvedNotes = (notes = [], unresolvedRefs = {}) => {
    const out = [...notes];
    if (unresolvedRefs.maDoiTac) {
        out.push(
            `Đối tác "${unresolvedRefs.maDoiTac.raw}" chưa có trên hệ thống — chọn ánh xạ, tạo nhanh đối tác hoặc để trống trước khi cập nhật.`
        );
    }
    if (unresolvedRefs.maNhanSu) {
        out.push(`Nhân sự "${unresolvedRefs.maNhanSu.raw}" chưa có trên hệ thống (tạm để trống khi lưu).`);
    }
    if (unresolvedRefs.maNganhNghe) {
        out.push(`Ngành nghề "${unresolvedRefs.maNganhNghe.raw}" chưa có trên hệ thống (tạm để trống khi lưu).`);
    }
    if (unresolvedRefs.maQuocGia) {
        out.push(`Quốc gia "${unresolvedRefs.maQuocGia.raw}" chưa có trên hệ thống (tạm để trống khi lưu).`);
    }
    if (unresolvedRefs.idNhomKhachHang) {
        out.push(`Nhóm khách hàng "${unresolvedRefs.idNhomKhachHang.raw}" chưa có trên hệ thống (tạm để trống khi lưu).`);
    }
    return out;
};

const suggestUniqueCustomerCode = (baseCode, context, fileCodeCounts = new Map()) => {
    if (!context.reservedSuggestedCodes) {
        context.reservedSuggestedCodes = new Set();
    }
    const reserved = context.reservedSuggestedCodes;
    const isTaken = (candidate) => {
        const key = normalizeCodeKey(candidate);
        if (!key) return true;
        return (
            context.activeByCode.has(key) ||
            context.deletedByCode.has(key) ||
            (fileCodeCounts.get(key) || 0) > 0 ||
            reserved.has(key)
        );
    };

    for (let i = 0; i < 26; i++) {
        const suffix = String.fromCharCode(97 + i); // a..z
        const candidate = `${baseCode}${suffix}`;
        if (!isTaken(candidate)) {
            reserved.add(normalizeCodeKey(candidate));
            return candidate;
        }
    }

    const prefixMatch = String(baseCode || "").match(/^([A-Za-z]+)(\d+)$/);
    if (prefixMatch) {
        const prefix = prefixMatch[1];
        const width = prefixMatch[2].length;
        let num = Number.parseInt(prefixMatch[2], 10) + 1;
        while (num < 1000000) {
            const candidate = `${prefix}${String(num).padStart(width, "0")}`;
            if (!isTaken(candidate)) {
                reserved.add(normalizeCodeKey(candidate));
                return candidate;
            }
            num += 1;
        }
    }

    let idx = 1;
    while (idx < 10000) {
        const candidate = `${baseCode}_${idx}`;
        if (!isTaken(candidate)) {
            reserved.add(normalizeCodeKey(candidate));
            return candidate;
        }
        idx += 1;
    }
    return `${baseCode}_${Date.now()}`;
};

const attachUnresolved = (diffJson, unresolvedRefs) => {
    const base = diffJson || {
        fields: [],
        fillEmptyFields: [],
        valueDiffFields: [],
        hasChanges: false,
        selectedOverwriteFields: [],
    };
    if (unresolvedRefs && Object.keys(unresolvedRefs).length > 0) {
        return { ...base, unresolvedRefs };
    }
    const { unresolvedRefs: _removed, ...rest } = base;
    return rest;
};

export const customerImportAdapter = {
    loaiDoiTuong: "KHACH_HANG",
    loaiImportCode: "IMP-KH",
    nguonDuLieu: "SYSTEM_KHACH_HANG",
    entityTableName: "KhachHangCuoi",
    entityCodeField: "maKhachHang",
    entityNameField: "tenKhachHang",
    allowedPayloadFields: ALL_PAYLOAD_FIELDS,
    overwritableFields: OVERWRITABLE_FIELDS,
    fieldDefs: CUSTOMER_FIELD_DEFS,

    extractCodeKey(payload = {}) {
        return normalizeCodeKey(payload?.maKhachHang);
    },

    buildContext: async ({ transaction = null } = {}) => {
        const [customers, partners, countries, industries, staffList, groups] = await Promise.all([
            KhachHangCuoi.findAll({
                attributes: [
                    "id",
                    "maKhachHang",
                    "tenVietTatKH",
                    "tenKhachHang",
                    "maDoiTac",
                    "maQuocGia",
                    "maNganhNghe",
                    "nguoiLienHe",
                    "diaChi",
                    "sdt",
                    "email",
                    "loaiKhachHang",
                    "maSoThue",
                    "maQuocTich",
                    "trangThai",
                    "moTa",
                    "ghiChu",
                    "maKhachHangCu",
                    "maNhanSu",
                    "idNhomKhachHang",
                    "daXoa",
                    "updatedAt",
                ],
                raw: true,
                transaction,
            }),
            DoiTac.findAll({ attributes: ["id", "maDoiTac", "tenDoiTac", "maQuocGia"], raw: true, transaction }),
            QuocGia.findAll({ attributes: ["maQuocGia", "tenQuocGia"], raw: true, transaction }),
            NganhNghe.findAll({ attributes: ["maNganhNghe", "tenNganhNghe"], raw: true, transaction }),
            NhanSu.findAll({ attributes: ["maNhanSu", "hoTen"], raw: true, transaction }),
            NhomKhachHang.findAll({
                where: { daXoa: false },
                attributes: ["id", "maNhom", "tenNhom"],
                raw: true,
                transaction,
            }),
        ]);

        const activeById = new Map();
        const activeByCode = new Map();
        const deletedByCode = new Map();
        const activeByNormName = new Map();

        for (const raw of customers) {
            const row = {
                ...raw,
                tenKhachHang: raw.tenKhachHang != null ? fixMojibake(raw.tenKhachHang) : raw.tenKhachHang,
            };
            const codeKey = normalizeCodeKey(row.maKhachHang);
            if (row.daXoa) {
                if (codeKey) {
                    if (!deletedByCode.has(codeKey)) deletedByCode.set(codeKey, []);
                    deletedByCode.get(codeKey).push(row);
                }
                continue;
            }
            activeById.set(Number(row.id), row);
            if (codeKey) {
                if (!activeByCode.has(codeKey)) activeByCode.set(codeKey, []);
                activeByCode.get(codeKey).push(row);
            }
            const normName = normalizeCompanyName(row.tenKhachHang);
            if (normName) {
                if (!activeByNormName.has(normName)) activeByNormName.set(normName, []);
                activeByNormName.get(normName).push(row);
            }
        }

        return {
            activeById,
            activeByCode,
            deletedByCode,
            activeByNormName,
            doiTacLookup: buildDoiTacLookup(partners),
            quocGiaLookup: buildQuocGiaLookup(countries),
            nganhNgheLookup: buildCodeOrNameLookup(industries, "maNganhNghe", "tenNganhNghe"),
            nhanSuLookup: buildNhanSuLookup(staffList),
            nhomLookup: buildCodeOrNameLookup(groups, "maNhom", "tenNhom", { numericValue: true }),
            fuzzyContext: {},
        };
    },

    async evaluateItem({
        rawPayload = {},
        context,
        fileCodeCounts = new Map(),
        forcedTargetEntityId = null,
        selectedOverwriteFields = [],
        requestedAction = undefined,
        existingUnresolvedRefs = {},
        transaction = null,
    }) {
        const normalized = pickAllowedPayload(rawPayload);
        const errors = [];
        const notes = [];
        const autoGeneratedFields = new Set();
        const defaultAppliedFields = new Set();
        const unresolvedRefs = {};
        if (existingUnresolvedRefs && typeof existingUnresolvedRefs === "object") {
            for (const [k, v] of Object.entries(existingUnresolvedRefs)) {
                if (v && typeof v === "object" && v.raw) {
                    unresolvedRefs[k] = v;
                }
            }
        }
        const resolvedOverwrite = sanitizeSelectedOverwriteFields(selectedOverwriteFields, OVERWRITABLE_FIELDS);

        const maKhachHang = cleanStr(normalized.maKhachHang);
        const tenKhachHang = cleanStr(normalized.tenKhachHang);
        normalized.maKhachHang = maKhachHang;
        normalized.tenKhachHang = tenKhachHang;

        if (!maKhachHang) errors.push("Thiếu mã khách hàng (maKhachHang).");
        if (!tenKhachHang) errors.push("Thiếu tên khách hàng (tenKhachHang).");

        // Tự sinh tenVietTatKH nếu trống
        const rawShortName = cleanStr(normalized.tenVietTatKH);
        if (rawShortName) {
            normalized.tenVietTatKH = rawShortName;
        } else if (tenKhachHang) {
            normalized.tenVietTatKH = buildShortCompanyName(tenKhachHang, maKhachHang);
            autoGeneratedFields.add("tenVietTatKH");
            notes.push(`Đã tự sinh tên viết tắt "${normalized.tenVietTatKH}".`);
        }

        // Mặc định trangThai nếu trống
        if (!cleanStr(normalized.trangThai)) {
            normalized.trangThai = DEFAULT_CUSTOMER_STATUS;
            defaultAppliedFields.add("trangThai");
        }

        // Chuẩn hóa loaiKhachHang (lỗi nghiêm trọng -> ROW_ERROR)
        if (normalized.loaiKhachHang) {
            const typeCheck = normalizeLoaiKhachHang(normalized.loaiKhachHang);
            if (!typeCheck.valid) {
                errors.push(
                    `Loại khách hàng "${normalized.loaiKhachHang}" không hợp lệ (chấp nhận TO_CHUC / CA_NHAN).`
                );
            } else {
                normalized.loaiKhachHang = typeCheck.value;
            }
        }

        // Validate & chuẩn hóa email (lỗi nghiêm trọng -> ROW_ERROR)
        if (normalized.email) {
            const emailCheck = validateEmailList(normalized.email);
            if (!emailCheck.valid) {
                errors.push(`Email không hợp lệ: ${emailCheck.invalidEmails.join(", ")}.`);
            } else {
                normalized.email = emailCheck.value;
            }
        }

        // Chuẩn hóa & validate maQuocTich <= 20 ký tự (lỗi nghiêm trọng -> ROW_ERROR)
        if (normalized.maQuocTich) {
            const resolvedQt = resolveQuocGiaCode(normalized.maQuocTich, context.quocGiaLookup);
            const qtVal = resolvedQt || normalized.maQuocTich;
            if (qtVal.length > MAX_QUOC_TICH_LENGTH) {
                errors.push(
                    `Mã quốc tịch "${qtVal}" vượt quá giới hạn ${MAX_QUOC_TICH_LENGTH} ký tự.`
                );
            } else {
                normalized.maQuocTich = qtVal;
            }
        }

        // Nhóm B — Đối tác (khớp thông minh; chưa khớp -> unresolvedRefs.maDoiTac blocking=true, CAN_TRA_SOAT)
        if (normalized.maDoiTac) {
            const rawDt = normalized.maDoiTac;
            const dtMatch = resolveDoiTacCode(rawDt, context.doiTacLookup);
            if (dtMatch.matched) {
                normalized.maDoiTac = dtMatch.code;
                delete unresolvedRefs.maDoiTac;
            } else {
                normalized.maDoiTac = null;
                unresolvedRefs.maDoiTac = {
                    raw: rawDt,
                    blocking: true,
                    reason: dtMatch.reason,
                    candidates: dtMatch.candidates || [],
                };
            }
        }

        // Nhóm A — Quốc gia (chưa khớp -> unresolvedRefs.maQuocGia blocking=false, tạm để trống khi lưu)
        if (normalized.maQuocGia) {
            const rawQg = normalized.maQuocGia;
            const resolved = resolveQuocGiaCode(rawQg, context.quocGiaLookup);
            if (resolved) {
                normalized.maQuocGia = resolved;
                delete unresolvedRefs.maQuocGia;
            } else {
                normalized.maQuocGia = null;
                unresolvedRefs.maQuocGia = {
                    raw: rawQg,
                    blocking: false,
                    reason: `Quốc gia "${rawQg}" chưa có trong danh mục QuocGia.`,
                    candidates: [],
                };
            }
        }

        // Nhóm A — Ngành nghề (chưa khớp -> unresolvedRefs.maNganhNghe blocking=false)
        if (normalized.maNganhNghe) {
            const rawNn = normalized.maNganhNghe;
            const resolved = resolveFromLookup(rawNn, context.nganhNgheLookup);
            if (resolved) {
                normalized.maNganhNghe = resolved;
                delete unresolvedRefs.maNganhNghe;
            } else {
                normalized.maNganhNghe = null;
                unresolvedRefs.maNganhNghe = {
                    raw: rawNn,
                    blocking: false,
                    reason: `Ngành nghề "${rawNn}" chưa có trên hệ thống.`,
                    candidates: [],
                };
            }
        }

        // Nhóm A — Nhân sự (khớp thông minh; chưa khớp -> unresolvedRefs.maNhanSu blocking=false)
        if (normalized.maNhanSu) {
            const rawNs = normalized.maNhanSu;
            const nsMatch = resolveNhanSuCode(rawNs, context.nhanSuLookup);
            if (nsMatch.matched) {
                normalized.maNhanSu = nsMatch.code;
                delete unresolvedRefs.maNhanSu;
            } else {
                normalized.maNhanSu = null;
                unresolvedRefs.maNhanSu = {
                    raw: rawNs,
                    blocking: false,
                    reason: nsMatch.reason,
                    candidates: nsMatch.candidates || [],
                };
            }
        }

        // Nhóm A — Nhóm khách hàng (chưa khớp -> unresolvedRefs.idNhomKhachHang blocking=false)
        if (
            normalized.idNhomKhachHang !== null &&
            normalized.idNhomKhachHang !== undefined &&
            normalized.idNhomKhachHang !== ""
        ) {
            const rawNhom = String(normalized.idNhomKhachHang);
            const resolved = resolveFromLookup(normalized.idNhomKhachHang, context.nhomLookup, {
                numericValue: true,
            });
            if (resolved !== null) {
                normalized.idNhomKhachHang = resolved;
                delete unresolvedRefs.idNhomKhachHang;
            } else {
                normalized.idNhomKhachHang = null;
                unresolvedRefs.idNhomKhachHang = {
                    raw: rawNhom,
                    blocking: false,
                    reason: `Nhóm khách hàng "${rawNhom}" chưa có trên hệ thống.`,
                    candidates: [],
                };
            }
        } else {
            normalized.idNhomKhachHang = null;
        }

        const hasBlockingRef = Boolean(unresolvedRefs.maDoiTac?.blocking);
        const finalNotes = appendUnresolvedNotes(notes, unresolvedRefs);

        const codeKey = normalizeCodeKey(maKhachHang);
        const forcedId = cleanInt(forcedTargetEntityId);
        const forcedTarget = forcedId ? context.activeById.get(forcedId) || null : null;

        if (forcedId && !forcedTarget) {
            errors.push(`Khách hàng đích được chọn (ID ${forcedId}) không tồn tại hoặc đã xóa mềm.`);
        }

        if (errors.length > 0) {
            return {
                targetEntityId: forcedTarget?.id || null,
                targetEntityCode: forcedTarget?.maKhachHang || maKhachHang || null,
                matchStatus: "ROW_ERROR",
                trangThaiDoiSoat: "LOI",
                hanhDongDuKien: "BO_QUA",
                selectedForApply: false,
                expectedUpdatedAt: forcedTarget?.updatedAt || null,
                currentDbSnapshotJson: buildCustomerSnapshot(forcedTarget),
                diffJson: attachUnresolved(
                    {
                        fields: [],
                        fillEmptyFields: [],
                        valueDiffFields: [],
                        hasChanges: false,
                        selectedOverwriteFields: resolvedOverwrite,
                    },
                    unresolvedRefs
                ),
                normalizedPayloadJson: normalized,
                loiChiTiet: errors.join(" "),
                luuYTraSoat: finalNotes.length > 0 ? finalNotes.join(" ") : null,
            };
        }

        const buildMatchedResult = (existing, extraNote = null) => {
            const diffJson = attachUnresolved(
                computeEntityFieldDiffs({
                    dbRecord: existing,
                    incomingPayload: normalized,
                    fieldDefs: CUSTOMER_FIELD_DEFS,
                    autoGeneratedFields,
                    defaultAppliedFields,
                    selectedOverwriteFields: resolvedOverwrite,
                }),
                unresolvedRefs
            );
            const mergedNotes = extraNote ? [extraNote, ...finalNotes] : finalNotes;
            if (!diffJson.hasChanges) {
                return {
                    targetEntityId: existing.id,
                    targetEntityCode: existing.maKhachHang,
                    matchStatus: "MATCH_UNCHANGED",
                    trangThaiDoiSoat: hasBlockingRef ? "CAN_TRA_SOAT" : "CHO_DUYET",
                    hanhDongDuKien: hasBlockingRef ? "CAP_NHAT_BO_SUNG" : "BO_QUA",
                    selectedForApply: hasBlockingRef,
                    expectedUpdatedAt: existing.updatedAt || null,
                    currentDbSnapshotJson: buildCustomerSnapshot(existing),
                    diffJson,
                    normalizedPayloadJson: normalized,
                    loiChiTiet: null,
                    luuYTraSoat:
                        mergedNotes.length > 0
                            ? mergedNotes.join(" ")
                            : "Dữ liệu trùng khớp hoàn toàn với hệ thống.",
                };
            }
            const defaultAction =
                requestedAction && requestedAction !== "CHUA_XAC_DINH" && requestedAction !== "TAO_MOI"
                    ? requestedAction
                    : "CAP_NHAT_BO_SUNG";
            return {
                targetEntityId: existing.id,
                targetEntityCode: existing.maKhachHang,
                matchStatus: "MATCH_EXACT",
                trangThaiDoiSoat: hasBlockingRef ? "CAN_TRA_SOAT" : "CHO_DUYET",
                hanhDongDuKien: defaultAction,
                selectedForApply: defaultAction !== "BO_QUA",
                expectedUpdatedAt: existing.updatedAt || null,
                currentDbSnapshotJson: buildCustomerSnapshot(existing),
                diffJson,
                normalizedPayloadJson: normalized,
                loiChiTiet: null,
                luuYTraSoat: mergedNotes.length > 0 ? mergedNotes.join(" ") : null,
            };
        };

        // 0. User chọn trực tiếp khách hàng đích hợp lệ (forcedTargetEntityId)
        if (forcedTarget) {
            return buildMatchedResult(forcedTarget);
        }

        // 1. Trùng mã ngay trong file upload — xử lý thông minh 3 bước ưu tiên
        if (codeKey && (fileCodeCounts.get(codeKey) || 0) > 1) {
            const activeMatches = context.activeByCode.get(codeKey) || [];

            // Bước 1: Khớp đúng DB theo cùng mã + tên tương đồng >= 70%
            const sameCodeNameMatches = activeMatches.filter(
                (db) => computeCompanyNameSimilarity(tenKhachHang, db.tenKhachHang) >= 70
            );
            if (sameCodeNameMatches.length === 1) {
                return buildMatchedResult(
                    sameCodeNameMatches[0],
                    "Tệp có dòng khác trùng mã nhưng dòng này khớp đúng tên trên hệ thống."
                );
            }

            // Bước 2: Tự ghép nếu tên đã tồn tại duy nhất ở một mã khác trên DB
            const dupNormName = normalizeCompanyName(tenKhachHang);
            const crossCodeMatches = dupNormName ? (context.activeByNormName.get(dupNormName) || []) : [];
            if (crossCodeMatches.length === 1) {
                const matched = crossCodeMatches[0];
                const originalCode = maKhachHang;
                normalized.maKhachHang = matched.maKhachHang;
                return buildMatchedResult(
                    matched,
                    `Tệp ghi trùng mã "${originalCode}" — đã tự ghép sang "${matched.maKhachHang}" trên hệ thống.`
                );
            }

            // Bước 3: Chưa có trên DB (hoặc mơ hồ nhiều KH) -> MATCH_CONFLICT + suggestedNewCode
            const firstMatch = activeMatches[0] || null;
            const suggestedNewCode = suggestUniqueCustomerCode(maKhachHang, context, fileCodeCounts);
            return {
                targetEntityId: null,
                targetEntityCode: maKhachHang,
                matchStatus: "MATCH_CONFLICT",
                trangThaiDoiSoat: "CAN_TRA_SOAT",
                hanhDongDuKien: "BO_QUA",
                selectedForApply: false,
                expectedUpdatedAt: null,
                currentDbSnapshotJson: buildCustomerSnapshot(firstMatch, {
                    conflictReason: "DUPLICATE_IN_FILE",
                    suggestedNewCode,
                    candidates: activeMatches.slice(0, 3).map((c) => formatCustomerCandidate(c, 100)),
                }),
                diffJson: attachUnresolved(
                    {
                        fields: [],
                        fillEmptyFields: [],
                        valueDiffFields: [],
                        hasChanges: false,
                        selectedOverwriteFields: resolvedOverwrite,
                    },
                    unresolvedRefs
                ),
                normalizedPayloadJson: normalized,
                loiChiTiet: null,
                luuYTraSoat: [
                    `Mã ${maKhachHang} bị trùng trong tệp và chưa khớp KH nào — gợi ý tách mã mới: ${suggestedNewCode}.`,
                    ...finalNotes,
                ].join(" "),
            };
        }

        // 3. Khớp mã ở bản ghi đang hoạt động (activeByCode)
        const activeMatches = context.activeByCode.get(codeKey) || [];
        if (activeMatches.length > 1) {
            const topCandidates = activeMatches.slice(0, 3).map((c) => ({
                ...formatCustomerCandidate(c, computeCompanyNameSimilarity(tenKhachHang, c.tenKhachHang)),
            }));
            return {
                targetEntityId: null,
                targetEntityCode: maKhachHang,
                matchStatus: "MATCH_CONFLICT",
                trangThaiDoiSoat: "CAN_TRA_SOAT",
                hanhDongDuKien: "BO_QUA",
                selectedForApply: false,
                expectedUpdatedAt: null,
                currentDbSnapshotJson: buildCustomerSnapshot(null, {
                    conflictReason: "MULTIPLE_ACTIVE_SAME_CODE",
                    candidates: topCandidates,
                }),
                diffJson: attachUnresolved(
                    {
                        fields: [],
                        fillEmptyFields: [],
                        valueDiffFields: [],
                        hasChanges: false,
                        selectedOverwriteFields: resolvedOverwrite,
                    },
                    unresolvedRefs
                ),
                normalizedPayloadJson: normalized,
                loiChiTiet: null,
                luuYTraSoat: [
                    `Hệ thống hiện có ${activeMatches.length} khách hàng đang hoạt động cùng mã "${maKhachHang}". Vui lòng chọn đúng bản ghi cần cập nhật hoặc đổi mã mới.`,
                    ...finalNotes,
                ].join(" "),
            };
        }

        if (activeMatches.length === 1) {
            const existing = activeMatches[0];
            const similarity = computeCompanyNameSimilarity(tenKhachHang, existing.tenKhachHang);
            if (similarity < 60) {
                return {
                    targetEntityId: existing.id,
                    targetEntityCode: existing.maKhachHang,
                    matchStatus: "MATCH_CONFLICT",
                    trangThaiDoiSoat: "CAN_TRA_SOAT",
                    hanhDongDuKien: "BO_QUA",
                    selectedForApply: false,
                    expectedUpdatedAt: existing.updatedAt || null,
                    currentDbSnapshotJson: buildCustomerSnapshot(existing, {
                        conflictReason: "CODE_MATCH_NAME_MISMATCH",
                        nameSimilarity: similarity,
                        candidates: [formatCustomerCandidate(existing, similarity)],
                    }),
                    diffJson: attachUnresolved(
                        computeEntityFieldDiffs({
                            dbRecord: existing,
                            incomingPayload: normalized,
                            fieldDefs: CUSTOMER_FIELD_DEFS,
                            autoGeneratedFields,
                            defaultAppliedFields,
                            selectedOverwriteFields: resolvedOverwrite,
                        }),
                        unresolvedRefs
                    ),
                    normalizedPayloadJson: normalized,
                    loiChiTiet: null,
                    luuYTraSoat: [
                        `Trùng mã khách hàng "${existing.maKhachHang}" nhưng tên khác xa (độ tương đồng ${similarity}%: DB "${existing.tenKhachHang}"). Vui lòng rà soát trước khi cập nhật.`,
                        ...finalNotes,
                    ].join(" "),
                };
            }

            return buildMatchedResult(existing);
        }

        // 4. Trùng mã với bản ghi đã xóa mềm (daXoa = true)
        const deletedMatches = context.deletedByCode.get(codeKey) || [];
        if (deletedMatches.length > 0) {
            const topDeleted = deletedMatches.slice(0, 3).map((c) => formatCustomerCandidate(c, 100));
            return {
                targetEntityId: topDeleted[0].id,
                targetEntityCode: topDeleted[0].maKhachHang,
                matchStatus: "MATCH_CONFLICT",
                trangThaiDoiSoat: "CAN_TRA_SOAT",
                hanhDongDuKien: "BO_QUA",
                selectedForApply: false,
                expectedUpdatedAt: deletedMatches[0].updatedAt || null,
                currentDbSnapshotJson: buildCustomerSnapshot(deletedMatches[0], {
                    conflictReason: "MATCHED_SOFT_DELETED",
                    candidates: topDeleted,
                }),
                diffJson: attachUnresolved(
                    {
                        fields: [],
                        fillEmptyFields: [],
                        valueDiffFields: [],
                        hasChanges: false,
                        selectedOverwriteFields: resolvedOverwrite,
                    },
                    unresolvedRefs
                ),
                normalizedPayloadJson: normalized,
                loiChiTiet: null,
                luuYTraSoat: [
                    `Mã khách hàng "${maKhachHang}" trùng với bản ghi đã xóa mềm trên hệ thống ("${topDeleted[0].tenKhachHang}"). Vui lòng khôi phục bản ghi cũ hoặc đổi sang mã mới.`,
                    ...finalNotes,
                ].join(" "),
            };
        }

        // 5. Không khớp mã nhưng trùng tên chuẩn hóa hoặc fuzzy >= 85%
        const normName = normalizeCompanyName(tenKhachHang);
        const exactNameRows = normName ? (context.activeByNormName.get(normName) || []) : [];
        let candidateList = exactNameRows.slice(0, 3).map((c) => formatCustomerCandidate(c, 100));

        if (candidateList.length === 0) {
            const fuzzy = await findFuzzyCustomerCandidates(tenKhachHang, {
                context: context.fuzzyContext,
                transaction,
                limit: 3,
                minScore: 85,
            });
            candidateList = fuzzy.map((c) => ({
                id: c.id,
                maKhachHang: c.maKhachHang,
                tenKhachHang: c.tenKhachHang,
                diaChi: c.diaChi || null,
                maSoThue: c.maSoThue || null,
                score: c.score,
            }));
        }

        if (candidateList.length > 0) {
            const firstDb = context.activeById.get(Number(candidateList[0].id)) || null;
            return {
                targetEntityId: firstDb?.id || null,
                targetEntityCode: firstDb?.maKhachHang || null,
                matchStatus: "MATCH_CONFLICT",
                trangThaiDoiSoat: "CAN_TRA_SOAT",
                hanhDongDuKien: "BO_QUA",
                selectedForApply: false,
                expectedUpdatedAt: firstDb?.updatedAt || null,
                currentDbSnapshotJson: buildCustomerSnapshot(firstDb, {
                    conflictReason: exactNameRows.length > 0 ? "NAME_MATCH_DIFFERENT_CODE" : "FUZZY_NAME_MATCH",
                    candidates: candidateList,
                }),
                diffJson: attachUnresolved(
                    {
                        fields: [],
                        fillEmptyFields: [],
                        valueDiffFields: [],
                        hasChanges: false,
                        selectedOverwriteFields: resolvedOverwrite,
                    },
                    unresolvedRefs
                ),
                normalizedPayloadJson: normalized,
                loiChiTiet: null,
                luuYTraSoat: [
                    `Không khớp mã "${maKhachHang}" nhưng tên tương tự khách hàng đã có: ${candidateList.map((c) => `${c.maKhachHang} (${c.tenKhachHang} - ${c.score}%)`).join(", ")}.`,
                    ...finalNotes,
                ].join(" "),
            };
        }

        // 6. Thêm mới
        return {
            targetEntityId: null,
            targetEntityCode: maKhachHang,
            matchStatus: "MATCH_NEW",
            trangThaiDoiSoat: hasBlockingRef ? "CAN_TRA_SOAT" : "CHO_DUYET",
            hanhDongDuKien: "TAO_MOI",
            selectedForApply: true,
            expectedUpdatedAt: null,
            currentDbSnapshotJson: null,
            diffJson: attachUnresolved(
                {
                    fields: [],
                    fillEmptyFields: [],
                    valueDiffFields: [],
                    hasChanges: true,
                    selectedOverwriteFields: resolvedOverwrite,
                },
                unresolvedRefs
            ),
            normalizedPayloadJson: normalized,
            loiChiTiet: null,
            luuYTraSoat: finalNotes.length > 0 ? finalNotes.join(" ") : null,
        };
    },

    async applyItem({ item, payload, diffJson, actor, txState, transaction }) {
        const action = item.hanhDongDuKien;
        const maKhachHang = cleanStr(payload?.maKhachHang);
        const codeKey = normalizeCodeKey(maKhachHang);

        if (action === "TAO_MOI") {
            const tenKhachHang = cleanStr(payload?.tenKhachHang);
            if (!maKhachHang || !tenKhachHang) {
                throw createSystemImportError(400, "Thiếu thông tin bắt buộc khi tạo mới khách hàng (maKhachHang, tenKhachHang).");
            }
            if (txState.createdCodes.has(codeKey)) {
                throw createSystemImportError(
                    409,
                    `Mã khách hàng "${maKhachHang}" bị trùng trong cùng lô khi tạo mới.`,
                    "APPLY_CONFLICT"
                );
            }

            const existingActive = await KhachHangCuoi.findOne({
                where: {
                    daXoa: false,
                    [Op.and]: [
                        Sequelize.where(
                            Sequelize.fn("LOWER", Sequelize.fn("TRIM", Sequelize.col("maKhachHang"))),
                            maKhachHang.toLowerCase()
                        ),
                    ],
                },
                transaction,
                lock: transaction.LOCK.UPDATE,
            });
            if (existingActive) {
                throw createSystemImportError(
                    409,
                    `Mã khách hàng "${maKhachHang}" đã tồn tại trên hệ thống (vừa được tạo bởi thao tác khác).`,
                    "APPLY_CONFLICT"
                );
            }

            const createData = {
                maKhachHang,
                tenKhachHang,
                tenVietTatKH: cleanStr(payload?.tenVietTatKH) || buildShortCompanyName(tenKhachHang, maKhachHang),
                maDoiTac: cleanStr(payload?.maDoiTac),
                maQuocGia: cleanStr(payload?.maQuocGia),
                maNganhNghe: cleanStr(payload?.maNganhNghe),
                nguoiLienHe: cleanStr(payload?.nguoiLienHe),
                diaChi: cleanStr(payload?.diaChi),
                sdt: cleanStr(payload?.sdt),
                email: cleanStr(payload?.email),
                loaiKhachHang: cleanStr(payload?.loaiKhachHang),
                maSoThue: cleanStr(payload?.maSoThue),
                maQuocTich: cleanStr(payload?.maQuocTich),
                trangThai: cleanStr(payload?.trangThai) || DEFAULT_CUSTOMER_STATUS,
                moTa: cleanStr(payload?.moTa),
                ghiChu: cleanStr(payload?.ghiChu),
                maKhachHangCu: cleanStr(payload?.maKhachHangCu),
                maNhanSu: cleanStr(payload?.maNhanSu),
                idNhomKhachHang: cleanInt(payload?.idNhomKhachHang),
                ngayCapNhap: new Date(),
                maNhanSuCapNhap: actor,
                daXoa: false,
            };

            const created = await KhachHangCuoi.create(createData, { transaction });
            txState.createdCodes.add(codeKey);

            await AuditLog.create(
                {
                    tableName: "KhachHangCuoi",
                    recordId: String(created.id),
                    action: "CREATE",
                    oldData: null,
                    newData: created.toJSON(),
                    changedBy: actor,
                },
                { transaction }
            );

            return {
                action: "TAO_MOI",
                targetEntityId: created.id,
                targetEntityCode: created.maKhachHang,
                updatedFields: Object.keys(createData),
            };
        }

        if (action === "CAP_NHAT_BO_SUNG" || action === "GHI_DE_CO_CHON_LOC") {
            const targetId = cleanInt(item.targetEntityId);
            if (!targetId) {
                throw createSystemImportError(400, "Không xác định được khách hàng đích để cập nhật.");
            }

            const existing = await KhachHangCuoi.findOne({
                where: { id: targetId, daXoa: false },
                transaction,
                lock: transaction.LOCK.UPDATE,
            });
            if (!existing) {
                throw createSystemImportError(
                    409,
                    `Khách hàng đích (ID ${targetId}) không còn tồn tại hoặc đã bị xóa.`,
                    "APPLY_CONFLICT"
                );
            }

            const expectedSec = toEpochSeconds(item.expectedUpdatedAt);
            const actualSec = toEpochSeconds(existing.updatedAt);
            if (expectedSec !== null && actualSec !== null && expectedSec !== actualSec) {
                throw createSystemImportError(
                    409,
                    `Khách hàng "${existing.maKhachHang}" đã bị chỉnh sửa sau khi đối chiếu. Vui lòng rà soát lại trước khi áp dụng.`,
                    "APPLY_CONFLICT"
                );
            }

            const oldData = existing.toJSON();
            const updateData = {};

            if (action === "CAP_NHAT_BO_SUNG") {
                for (const key of OVERWRITABLE_FIELDS) {
                    const incVal = key === "idNhomKhachHang" ? cleanInt(payload?.[key]) : cleanStr(payload?.[key]);
                    const curVal =
                        key === "idNhomKhachHang"
                            ? cleanInt(existing.getDataValue(key))
                            : cleanStr(existing.getDataValue(key));
                    if (incVal !== null && curVal === null) {
                        updateData[key] = incVal;
                    }
                }
            } else {
                const selectedFields = sanitizeSelectedOverwriteFields(
                    diffJson?.selectedOverwriteFields,
                    OVERWRITABLE_FIELDS
                );
                if (selectedFields.length === 0) {
                    throw createSystemImportError(
                        400,
                        "Chế độ Ghi đè có chọn lọc yêu cầu chọn ít nhất 1 trường dữ liệu."
                    );
                }
                for (const key of selectedFields) {
                    const incVal = key === "idNhomKhachHang" ? cleanInt(payload?.[key]) : cleanStr(payload?.[key]);
                    if (REQUIRED_NON_NULL_FIELDS.has(key) && !incVal) {
                        throw createSystemImportError(400, `Không được ghi rỗng trường bắt buộc "${key}".`);
                    }
                    if (incVal !== null) {
                        updateData[key] = incVal;
                    }
                }
            }

            if (Object.keys(updateData).length === 0) {
                return {
                    action: "BO_QUA",
                    targetEntityId: existing.id,
                    targetEntityCode: existing.maKhachHang,
                    updatedFields: [],
                };
            }

            updateData.ngayCapNhap = new Date();
            updateData.maNhanSuCapNhap = actor;
            await existing.update(updateData, { transaction, hooks: false });

            await AuditLog.create(
                {
                    tableName: "KhachHangCuoi",
                    recordId: String(existing.id),
                    action: "UPDATE",
                    oldData,
                    newData: existing.toJSON(),
                    changedBy: actor,
                },
                { transaction }
            );

            return {
                action,
                targetEntityId: existing.id,
                targetEntityCode: existing.maKhachHang,
                updatedFields: Object.keys(updateData),
            };
        }

        return {
            action: "BO_QUA",
            targetEntityId: cleanInt(item.targetEntityId),
            targetEntityCode: cleanStr(item.targetEntityCode),
            updatedFields: [],
        };
    },
};
