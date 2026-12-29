import crypto from "crypto";
import dayjs from "dayjs";
import { Op, Sequelize } from "sequelize";
import { AuditLog } from "../models/auditLogModel.js";
import { DonDangKy } from "../models/donDangKyModel.js";
import { DonDangKy_ChuDon } from "../models/donDangKyChuDonModel.js";
import { DonDK_SPDV } from "../models/donDK_SPDVMolel.js";
import { GCN_NH } from "../models/GCN_NHModel.js";
import { NhanHieu } from "../models/nhanHieuModel.js";
import { DonGiaHan_NH_VN } from "../models/VN_GiaHan_NH/donGiaHanNH_VNModel.js";
import { GiayUyQuyen } from "../models/GiayUyQuyenModel.js";
import { DonDangKyNhanHieu_KH } from "../models/KH/donDangKyNhanHieu_KHModel.js";
import { KhachHangCuoi } from "../models/khanhHangCuoiModel.js";
import { QuocGia } from "../models/quocGiaModel.js";
import { SanPham_DichVu } from "../models/sanPham_DichVuModel.js";
import { fixMojibake } from "./fixEncoding.js";
import { BusinessValidationError } from "./vnTrademarkHelper.js";

const IMP04_SOURCES = new Set(["TO_KHAI_EFILING", "TO_KHAI_CU", "EXCEL"]);
const GUQ_CREATE_STATUSES = new Set([
    "BAN_GOC_KEM_THEO",
    "BAN_SAO_NOP_GOC_SAU",
    "BAN_GOC_THEO_DON_KHAC",
    "BAN_GOC_DA_NOP_THEO_DON_KHAC",
]);
const GUQ_OTHER_APP_STATUSES = new Set([
    "BAN_GOC_THEO_DON_KHAC",
    "BAN_GOC_DA_NOP_THEO_DON_KHAC",
]);

const hasVal = (v) => v !== undefined && v !== null && String(v).trim() !== "";
const cleanStr = (v) => (hasVal(v) ? String(v).trim() : null);
const cleanInt = (v) => {
    if (!hasVal(v)) return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
};
const cleanDate = (v) => {
    if (!hasVal(v)) return null;
    const d = dayjs(v);
    return d.isValid() ? d.format("YYYY-MM-DD") : null;
};
const parseBool = (v, def = false) => {
    if (v === undefined || v === null || v === "") return def;
    return v === true || v === "true" || v === 1 || v === "1";
};

const removeVietnameseTones = (str) =>
    String(str || "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/đ/g, "d")
        .replace(/Đ/g, "D");

const normalizeSoDon = (val) => {
    const s = cleanStr(val);
    if (!s) return null;
    return s.replace(/[\s-]+/g, "").toUpperCase() || null;
};

export const isImp04Source = (nguonDuLieu) =>
    IMP04_SOURCES.has(String(nguonDuLieu || "").trim().toUpperCase());

/**
 * Tách tiền tố mã khách hàng từ mã tham chiếu tờ khai (VD: "G00065-00001" -> "G00065", "A00003-B-00001" -> "A00003-B").
 * Loại trừ các mã hệ thống bắt đầu bằng IPAC, AF, IMP.
 */
export const extractCustomerPrefixFromRef = (maThamChieuToKhai) => {
    const raw = cleanStr(maThamChieuToKhai);
    if (!raw) return null;
    const upper = raw.toUpperCase();
    if (/^(IPAC|AF|IMP)/i.test(upper)) return null;

    const match = upper.match(/^([A-Z]\d{5}(?:-(?=[A-Z0-9]*[A-Z])[A-Z0-9]{1,8})?)(?:-\d{1,6})?$/i);
    if (!match) return null;
    return match[1].toUpperCase();
};

/**
 * Chuẩn hóa mã số thuế: bỏ khoảng trắng/gạch nối, chỉ chấp nhận 10 hoặc 13 chữ số.
 */
export const normalizeTaxCode = (mst) => {
    const raw = cleanStr(mst);
    if (!raw) return null;
    const compact = raw.replace(/[\s-]+/g, "").toUpperCase();
    return /^\d{10}(\d{3})?$/.test(compact) ? compact : null;
};

const COMPANY_STOP_WORDS = new Set([
    "cong",
    "ty",
    "co",
    "phan",
    "tnhh",
    "mtv",
    "mot",
    "thanh",
    "vien",
    "tmdv",
    "tmsx",
    "sx",
    "tm",
    "dv",
    "thuong",
    "mai",
    "dich",
    "vu",
    "san",
    "xuat",
    "dau",
    "tu",
    "phat",
    "trien",
    "xnk",
    "nhap",
    "khau",
    "va",
    "doanh",
    "nghiep",
    "nhan",
    "and",
    "the",
    "of",
    "for",
    "in",
    "ltd",
    "limited",
    "inc",
    "llc",
    "corp",
    "corporation",
    "company",
    "pte",
    "pty",
    "sdn",
    "bhd",
    "gmbh",
    "sa",
    "ag",
    "bv",
    "nv",
    "kk",
    "jsc",
    "joint",
    "stock",
    "group",
    "holdings",
    "holding",
]);

const sanitizeRawCompanyString = (name) => {
    const raw = cleanStr(name);
    if (!raw) return "";
    return fixMojibake(raw)
        .normalize("NFC")
        .replace(/_x000d_/gi, " ")
        .replace(/[\r\n\t]+/g, " ")
        .replace(/[，。、；：（）［］]/g, " ")
        .replace(/[＂＇]/g, " ")
        .trim();
};

/**
 * Chuẩn hóa tên doanh nghiệp/cá nhân (bỏ dấu, bỏ ký tự rác/full-width, quy đổi viết tắt pháp lý VN & quốc tế).
 */
export const normalizeCompanyName = (name) => {
    const cleaned = sanitizeRawCompanyString(name);
    if (!cleaned) return "";

    let norm = removeVietnameseTones(cleaned)
        .toLowerCase()
        // Chuẩn hóa các viết tắt pháp lý quốc tế có dấu chấm/phẩy trước khi xóa dấu câu
        .replace(/\bco\.?\s*,?\s*ltd\.?\b/g, " co ltd ")
        .replace(/\bco\.?\s*,?\s*limited\b/g, " co ltd ")
        .replace(/\bcompany\s+limited\b/g, " co ltd ")
        .replace(/\bpte\.?\s*,?\s*ltd\.?\b/g, " pte ltd ")
        .replace(/\bpte\.?\s*,?\s*limited\b/g, " pte ltd ")
        .replace(/\bl\.?\s*l\.?\s*c\.?\b/g, " llc ")
        .replace(/\bincorporated\b/g, " inc ")
        .replace(/\binc\.?\b/g, " inc ")
        .replace(/\bsdn\.?\s*bhd\.?\b/g, " sdn bhd ")
        .replace(/[^a-z0-9]+/g, " ")
        .replace(/\s+/g, " ")
        .trim();

    norm = norm
        .replace(/\bctcp\b/g, "cong ty co phan")
        .replace(/\b(?:cong\s+ty|cty)\s+cp\b/g, "cong ty co phan")
        .replace(/\b(?:cong\s+ty|cty)\s+tnhh\b/g, "cong ty tnhh")
        .replace(/\bcong\s+ty\s+trach\s+nhiem\s+huu\s+han\b/g, "cong ty tnhh")
        .replace(/\btrach\s+nhiem\s+huu\s+han\b/g, "tnhh")
        .replace(/\bdntn\b/g, "doanh nghiep tu nhan")
        .replace(/\bcty\b/g, "cong ty")
        .replace(/\s+/g, " ")
        .trim();

    return norm;
};

const extractCoreCompanyName = (name) => {
    const norm = normalizeCompanyName(name);
    if (!norm) return "";
    return norm
        .replace(
            /^(?:tong\s+cong\s+ty|tap\s+doan|cong\s+ty\s+co\s+phan|cong\s+ty\s+tnhh|cong\s+ty\s+trach\s+nhiem\s+huu\s+han|cong\s+ty\s+tu\s+nhan|cong\s+ty|doanh\s+nghiep\s+tu\s+nhan|ho\s+kinh\s+doanh)\s+/i,
            ""
        )
        .trim();
};

const extractCompanyMatchProfile = (rawName) => {
    const sanitized = sanitizeRawCompanyString(rawName);
    if (!sanitized) {
        return {
            normName: "",
            normNoParens: "",
            hasParens: false,
            words: [],
            coreTokens: [],
            coreTokenSet: new Set(),
            coreTokensNoParens: [],
            coreTokenNoParensSet: new Set(),
            sortedShortWords: "",
        };
    }

    const normName = normalizeCompanyName(sanitized);
    const hasParens = /[()]/.test(rawName || "") || /[（）]/.test(rawName || "");
    const withoutParens = String(fixMojibake(String(rawName || "")))
        .replace(/\([^)]*\)/g, " ")
        .replace(/（[^）]*）/g, " ");
    const normNoParens = hasParens ? normalizeCompanyName(withoutParens) : normName;

    const words = normName ? normName.split(" ").filter(Boolean) : [];
    const wordsNoParens = normNoParens ? normNoParens.split(" ").filter(Boolean) : [];

    const pickCore = (ws) => {
        const filtered = ws.filter((w) => !COMPANY_STOP_WORDS.has(w));
        return filtered.length > 0 ? filtered : ws;
    };

    const coreTokens = pickCore(words);
    const coreTokensNoParens = hasParens ? pickCore(wordsNoParens) : coreTokens;
    const sortedShortWords =
        words.length >= 2 && words.length <= 4 ? [...words].sort().join(" ") : "";

    return {
        normName,
        normNoParens,
        hasParens,
        words,
        coreTokens,
        coreTokenSet: new Set(coreTokens),
        coreTokensNoParens,
        coreTokenNoParensSet: new Set(coreTokensNoParens),
        sortedShortWords,
    };
};

const scoreTokenSets = (setA, setB) => {
    if (!setA || !setB || setA.size === 0 || setB.size === 0) return 0;
    let inter = 0;
    const smaller = setA.size <= setB.size ? setA : setB;
    const larger = setA.size <= setB.size ? setB : setA;
    for (const token of smaller) {
        if (larger.has(token)) inter += 1;
    }
    if (inter === 0) return 0;
    const dice = (2 * inter) / (setA.size + setB.size);
    const containment = inter / smaller.size;
    const raw = Math.round((0.7 * dice + 0.3 * containment) * 100);
    return raw >= 100 ? 98 : raw;
};

const scoreCompanyProfiles = (profA, profB) => {
    if (!profA?.normName || !profB?.normName) return 0;
    if (profA.normName === profB.normName) return 100;
    if (
        (profA.hasParens || profB.hasParens) &&
        profA.normNoParens &&
        profA.normNoParens === profB.normNoParens
    ) {
        return 95;
    }
    if (
        profA.sortedShortWords &&
        profB.sortedShortWords &&
        profA.words.length === profB.words.length &&
        profA.sortedShortWords === profB.sortedShortWords
    ) {
        return 96;
    }

    const baseScore = scoreTokenSets(profA.coreTokenSet, profB.coreTokenSet);
    const noParensScore =
        profA.hasParens || profB.hasParens
            ? scoreTokenSets(profA.coreTokenNoParensSet, profB.coreTokenNoParensSet)
            : 0;
    return Math.max(baseScore, noParensScore);
};

/**
 * Chấm điểm tương đồng (0..100) giữa 2 tên chủ đơn / khách hàng.
 */
export const computeCompanyNameSimilarity = (nameA, nameB) =>
    scoreCompanyProfiles(extractCompanyMatchProfile(nameA), extractCompanyMatchProfile(nameB));

const buildFuzzyCustomerIndex = (customers = []) => {
    const entries = [];
    const tokenToEntries = new Map();

    for (const kh of customers) {
        const cleanName = kh.tenKhachHang == null ? "" : fixMojibake(kh.tenKhachHang);
        const profile = extractCompanyMatchProfile(cleanName);
        if (!profile.normName) continue;
        const entry = {
            kh: {
                ...kh,
                tenKhachHang: cleanName,
            },
            profile,
        };
        entries.push(entry);

        const uniqueTokens = new Set([...profile.coreTokens, ...profile.coreTokensNoParens]);
        for (const token of uniqueTokens) {
            if (!token || token.length < 1) continue;
            if (!tokenToEntries.has(token)) tokenToEntries.set(token, []);
            tokenToEntries.get(token).push(entry);
        }
    }

    // Loại bỏ token quá phổ biến (> 15% tổng số KH) khi tập KH đủ lớn (>= 20)
    if (entries.length >= 20) {
        const maxFreq = Math.ceil(entries.length * 0.15);
        for (const [token, list] of tokenToEntries.entries()) {
            if (list.length > maxFreq) {
                tokenToEntries.delete(token);
            }
        }
    }

    return {
        entries,
        tokenToEntries,
        fuzzyCache: new Map(),
    };
};

const formatCustomerCandidate = (kh, score) => ({
    id: kh.id,
    maKhachHang: kh.maKhachHang,
    tenKhachHang: kh.tenKhachHang,
    diaChi: kh.diaChi || null,
    maSoThue: kh.maSoThue || null,
    score,
});

/**
 * Tìm tối đa `limit` (mặc định 3) khách hàng gần giống bằng Inverted Index + cache theo `normName`.
 */
export const findFuzzyCustomerCandidates = async (
    rawName,
    { context = null, transaction = null, limit = 3, minScore = 65 } = {}
) => {
    const queryProfile = extractCompanyMatchProfile(rawName);
    if (!queryProfile.normName) return [];

    let fuzzyIndex = context?.fuzzyIndex || null;
    if (!fuzzyIndex) {
        const khRows = await KhachHangCuoi.findAll({
            where: { daXoa: false },
            attributes: ["id", "maKhachHang", "tenKhachHang", "tenVietTatKH", "maSoThue", "diaChi", "maQuocGia"],
            raw: true,
            transaction,
        });
        fuzzyIndex = buildFuzzyCustomerIndex(khRows);
        if (context) context.fuzzyIndex = fuzzyIndex;
    }

    const cacheKey = `${queryProfile.normName}|${limit}|${minScore}`;
    if (fuzzyIndex.fuzzyCache.has(cacheKey)) {
        return fuzzyIndex.fuzzyCache.get(cacheKey);
    }

    const queryTokens = new Set([...queryProfile.coreTokens, ...queryProfile.coreTokensNoParens]);
    if (queryProfile.words.length >= 2 && queryProfile.words.length <= 4) {
        for (const w of queryProfile.words) queryTokens.add(w);
    }

    const hitCounts = new Map();
    for (const token of queryTokens) {
        const matchedEntries = fuzzyIndex.tokenToEntries.get(token);
        if (!matchedEntries) continue;
        for (const entry of matchedEntries) {
            hitCounts.set(entry, (hitCounts.get(entry) || 0) + 1);
        }
    }

    let candidateEntries = [...hitCounts.keys()];
    if (candidateEntries.length > 300) {
        candidateEntries = [...hitCounts.entries()]
            .sort((a, b) => b[1] - a[1])
            .slice(0, 200)
            .map(([entry]) => entry);
    }

    const scored = [];
    for (const entry of candidateEntries) {
        const score = scoreCompanyProfiles(queryProfile, entry.profile);
        if (score >= minScore) {
            scored.push({ entry, score });
        }
    }

    scored.sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        return (Number(a.entry.kh.id) || 0) - (Number(b.entry.kh.id) || 0);
    });

    const results = scored.slice(0, limit).map(({ entry, score }) => formatCustomerCandidate(entry.kh, score));
    fuzzyIndex.fuzzyCache.set(cacheKey, results);
    return results;
};

/**
 * Rút ngắn tên viết tắt cho tenVietTatKH khi tạo mới khách hàng.
 */
export const buildShortCompanyName = (fullName, fallbackCode = null) => {
    const raw = cleanStr(fullName);
    if (!raw) return cleanStr(fallbackCode) || "KH";

    const stripped = raw
        .normalize("NFC")
        .replace(
            /^(?:TỔNG\s+CÔNG\s+TY|TẬP\s+ĐOÀN|CÔNG\s+TY\s+CỔ\s+PHẦN|CÔNG\s+TY\s+CP|CTY\s+CP|CÔNG\s+TY\s+TRÁCH\s+NHIỆM\s+HỮU\s+HẠN|CÔNG\s+TY\s+TNHH|CTY\s+TNHH|DOANH\s+NGHIỆP\s+TƯ\s+NHÂN|DNTN|HỘ\s+KINH\s+DOANH|CÔNG\s+TY)\s+/i,
            ""
        )
        .replace(/^[\s,.\-:;]+/, "")
        .trim();

    const candidate = stripped || raw;
    return candidate.slice(0, 100).trim() || cleanStr(fallbackCode) || "KH";
};

/**
 * Kiểm tra tương thích giữa khách hàng CRM đã có và chủ đơn trên tờ khai khi trùng tiền tố/mã KH.
 */
export const isCompanyCompatible = (existingKh, incomingData = {}) => {
    if (!existingKh) return { compatible: false, reason: "MISSING_EXISTING" };

    const mstA = normalizeTaxCode(existingKh.maSoThue);
    const mstB = normalizeTaxCode(incomingData.maSoThue);
    if (mstA && mstB) {
        if (mstA !== mstB) {
            return { compatible: false, reason: "CONFLICT_MST" };
        }
        return { compatible: true, by: "MST" };
    }

    const nameA = normalizeCompanyName(existingKh.tenKhachHang);
    const nameB = normalizeCompanyName(incomingData.tenKhachHang);
    if (nameA && nameB) {
        if (nameA === nameB) {
            return { compatible: true, by: "NAME" };
        }
        const coreA = extractCoreCompanyName(existingKh.tenKhachHang);
        const coreB = extractCoreCompanyName(incomingData.tenKhachHang);
        if (coreA && coreB && coreA === coreB && coreA.length >= 4) {
            return { compatible: true, by: "NAME" };
        }
        if (
            (coreA && coreA.length >= 6 && nameB.includes(coreA)) ||
            (coreB && coreB.length >= 6 && nameA.includes(coreB))
        ) {
            return { compatible: true, by: "NAME" };
        }
    }

    return { compatible: false, reason: "CONFLICT_NAME" };
};

const extractIncomingCustomerData = (payload = {}) => {
    const chuDonInput = payload?.chuDon && typeof payload.chuDon === "object" ? payload.chuDon : {};
    const primaryDongChuDon =
        Array.isArray(payload?.dongChuDon) && payload.dongChuDon.length > 0 ? payload.dongChuDon[0] : {};

    const explicitNullKh =
        Object.prototype.hasOwnProperty.call(payload || {}, "idKhachHang") && payload.idKhachHang === null;
    const idKhachHang = explicitNullKh
        ? null
        : cleanInt(payload?.idKhachHang ?? chuDonInput.idKhachHang ?? primaryDongChuDon.idKhachHang);
    const maKhachHang = cleanStr(payload?.maKhachHang ?? chuDonInput.maKhachHang);
    const tenKhachHang = cleanStr(
        chuDonInput.tenKhachHang ??
            payload?.tenChuDonTrenDon ??
            payload?.tenKhachHang ??
            primaryDongChuDon.tenChuDonTrenDon
    );
    const diaChi = cleanStr(chuDonInput.diaChi ?? payload?.diaChiTrenDon ?? payload?.diaChi ?? primaryDongChuDon.diaChiTrenDon);
    const maSoThue = cleanStr(
        chuDonInput.maSoThue ?? payload?.maSoThueTrenDon ?? payload?.maSoThue ?? primaryDongChuDon.maSoThueTrenDon
    );
    const sdt = cleanStr(chuDonInput.sdt ?? payload?.sdt);
    const email = cleanStr(chuDonInput.email ?? payload?.email);
    const maQuocGia = cleanStr(chuDonInput.maQuocGia ?? payload?.maQuocGiaTrenDon ?? payload?.maQuocGia);
    const maQuocTich = cleanStr(chuDonInput.maQuocTich ?? payload?.maQuocTichTrenDon ?? payload?.maQuocTich);
    const loaiKhachHang = cleanStr(chuDonInput.loaiKhachHang ?? payload?.loaiChuDon ?? payload?.loaiKhachHang);
    const tenVietTatKH = cleanStr(chuDonInput.tenVietTatKH ?? payload?.tenVietTatKH);

    return {
        idKhachHang,
        maKhachHang,
        tenKhachHang,
        diaChi,
        maSoThue,
        maSoThueNormalized: normalizeTaxCode(maSoThue),
        sdt,
        email,
        maQuocGia,
        maQuocTich,
        loaiKhachHang,
        tenVietTatKH,
    };
};

export const createApplyTxState = () => ({
    customerCache: new Map(),
    reservedCustomerCodes: new Set(),
    reservedCaseCodes: new Set(),
    reservedSoGUQ: new Set(),
    createdCustomerIds: new Set(),
    createdGuqIds: new Set(),
});

const chunkArray = (arr, size = 500) => {
    if (!Array.isArray(arr) || arr.length === 0) return [];
    const chunks = [];
    for (let i = 0; i < arr.length; i += size) {
        chunks.push(arr.slice(i, i + size));
    }
    return chunks;
};

const normalizedSoDonExpr = Sequelize.fn(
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

const indexCustomerRow = (kh, { byId, byCodeAll, byCodeActive, byMstActive, byNormNameActive }) => {
    const plain = {
        ...kh,
        tenKhachHang: kh.tenKhachHang == null ? kh.tenKhachHang : fixMojibake(kh.tenKhachHang),
    };
    const codeKey = cleanStr(plain.maKhachHang)?.toUpperCase();
    if (codeKey) byCodeAll.set(codeKey, plain);
    if (!plain.daXoa) {
        byId.set(Number(plain.id), plain);
        if (codeKey) byCodeActive.set(codeKey, plain);
        const normMst = normalizeTaxCode(plain.maSoThue);
        if (normMst && !byMstActive.has(normMst)) {
            byMstActive.set(normMst, plain);
        }
        const normName = normalizeCompanyName(plain.tenKhachHang);
        if (normName) {
            if (!byNormNameActive.has(normName)) byNormNameActive.set(normName, []);
            const list = byNormNameActive.get(normName);
            if (!list.some((x) => Number(x.id) === Number(plain.id))) {
                list.push(plain);
            }
        }
    }
    return plain;
};

/**
 * Tải sẵn dữ liệu Đơn, Văn bằng, Nhãn hiệu, SPDV, Chủ đơn, CRM, GUQ & chỉ mục mã hồ sơ
 * cho cả lô bằng truy vấn WHERE ... IN (...) theo chunk để loại bỏ N+1 query (600-2.000 dòng).
 */
export const buildBatchResolutionContext = async (itemsInput = [], { transaction = null } = {}) => {
    const soDonRawSet = new Set();
    const soDonNormSet = new Set();
    const maHoSoTTHCSet = new Set();
    const maDonDangKySet = new Set();
    const soBangSet = new Set();
    const idGCNSet = new Set();

    for (const rawItem of itemsInput || []) {
        const raw = rawItem && typeof rawItem === "object" ? rawItem : {};
        const payload =
            raw.normalizedPayloadJson && typeof raw.normalizedPayloadJson === "object"
                ? raw.normalizedPayloadJson
                : raw;

        const soDon = cleanStr(raw.soDon ?? payload.soDon);
        if (soDon) {
            soDonRawSet.add(soDon);
            const normSoDon = normalizeSoDon(soDon);
            if (normSoDon) soDonNormSet.add(normSoDon);
        }
        const maHoSoTTHC = cleanStr(raw.maHoSoTTHC ?? payload.maHoSoTTHC);
        if (maHoSoTTHC) maHoSoTTHCSet.add(maHoSoTTHC);
        const maDonDangKy = cleanStr(raw.maDonDangKyMatched ?? payload.maDonDangKy);
        if (maDonDangKy) maDonDangKySet.add(maDonDangKy);
        const soBang = cleanStr(raw.soBang ?? payload.soBang);
        if (soBang) soBangSet.add(soBang);
        const idGCN = cleanInt(raw.idGCNMatched ?? payload.idGCN);
        if (idGCN) idGCNSet.add(idGCN);
    }

    // 1. Preload toàn bộ KhachHangCuoi active + mã lịch sử (đã xóa) cho đối chiếu O(1)
    const byId = new Map();
    const byCodeAll = new Map();
    const byCodeActive = new Map();
    const byMstActive = new Map();
    const byNormNameActive = new Map();
    const allCustomerCodesUpper = new Set();
    const maxCustomerNumByLetter = new Map();

    const [activeKhRows, allKhCodeRows, spdvCatalogRows] = await Promise.all([
        KhachHangCuoi.findAll({
            where: { daXoa: false },
            attributes: [
                "id",
                "maKhachHang",
                "tenVietTatKH",
                "tenKhachHang",
                "diaChi",
                "maSoThue",
                "email",
                "sdt",
                "maQuocGia",
                "maQuocTich",
                "loaiKhachHang",
                "daXoa",
            ],
            raw: true,
            transaction,
        }),
        KhachHangCuoi.findAll({
            attributes: ["maKhachHang"],
            raw: true,
            transaction,
        }),
        SanPham_DichVu.findAll({
            attributes: ["maSPDV"],
            raw: true,
            transaction,
        }),
    ]);

    const validSpdvSet = new Set(spdvCatalogRows.map((r) => cleanStr(r.maSPDV)).filter(Boolean));

    for (const kh of activeKhRows) {
        indexCustomerRow(kh, { byId, byCodeAll, byCodeActive, byMstActive, byNormNameActive });
    }
    const fuzzyIndex = buildFuzzyCustomerIndex([...byId.values()]);
    for (const row of allKhCodeRows) {
        const codeUpper = cleanStr(row.maKhachHang)?.toUpperCase();
        if (!codeUpper) continue;
        allCustomerCodesUpper.add(codeUpper);
        const match = codeUpper.match(/^([A-Z])(\d+)$/);
        if (match && !codeUpper.startsWith("IPAC")) {
            const letter = match[1];
            const num = Number.parseInt(match[2], 10);
            if (Number.isFinite(num) && num > (maxCustomerNumByLetter.get(letter) || 0)) {
                maxCustomerNumByLetter.set(letter, num);
            }
        }
    }

    // 2. Preload DonDangKy active khớp theo maDonDangKy / soDon / normalized soDon / maHoSoTTHC
    const donsByMaDon = new Map();
    const donsByNormSoDon = new Map();
    const donsByMaHoSoTTHC = new Map();
    const indexDonRow = (don) => {
        if (!don || !don.maDonDangKy) return;
        donsByMaDon.set(String(don.maDonDangKy), don);
        const norm = normalizeSoDon(don.soDon);
        if (norm && !donsByNormSoDon.has(norm)) donsByNormSoDon.set(norm, don);
        const tthc = cleanStr(don.maHoSoTTHC);
        if (tthc && !donsByMaHoSoTTHC.has(tthc)) donsByMaHoSoTTHC.set(tthc, don);
        if (don.idGCN_NH) idGCNSet.add(Number(don.idGCN_NH));
    };

    const donQueries = [];
    for (const chunk of chunkArray([...maDonDangKySet], 500)) {
        donQueries.push(
            DonDangKy.findAll({
                where: { daXoa: false, donGoc: 0, maDonDangKy: { [Op.in]: chunk } },
                raw: true,
                transaction,
            })
        );
    }
    for (const chunk of chunkArray([...soDonRawSet], 500)) {
        donQueries.push(
            DonDangKy.findAll({
                where: { daXoa: false, donGoc: 0, soDon: { [Op.in]: chunk } },
                raw: true,
                transaction,
            })
        );
    }
    for (const chunk of chunkArray([...soDonNormSet], 500)) {
        donQueries.push(
            DonDangKy.findAll({
                where: {
                    daXoa: false,
                    donGoc: 0,
                    [Op.and]: [Sequelize.where(normalizedSoDonExpr, { [Op.in]: chunk })],
                },
                raw: true,
                transaction,
            })
        );
    }
    for (const chunk of chunkArray([...maHoSoTTHCSet], 500)) {
        donQueries.push(
            DonDangKy.findAll({
                where: { daXoa: false, donGoc: 0, maHoSoTTHC: { [Op.in]: chunk } },
                raw: true,
                transaction,
            })
        );
    }
    if (donQueries.length > 0) {
        const donResults = await Promise.all(donQueries);
        for (const list of donResults) {
            for (const don of list) indexDonRow(don);
        }
    }

    // 3. Preload GCN_NH active khớp theo id (kể cả idGCN_NH trên DonDangKy đã khớp) / soBang / soDon
    const gcnsById = new Map();
    const gcnsBySoBang = new Map();
    const gcnsByNormSoDon = new Map();
    const indexGcnRow = (gcn) => {
        if (!gcn || gcn.id === undefined || gcn.id === null) return;
        gcnsById.set(Number(gcn.id), gcn);
        const sb = cleanStr(gcn.soBang)?.toUpperCase();
        if (sb && !gcnsBySoBang.has(sb)) gcnsBySoBang.set(sb, gcn);
        const norm = normalizeSoDon(gcn.soDon);
        if (norm && !gcnsByNormSoDon.has(norm)) gcnsByNormSoDon.set(norm, gcn);
    };

    const gcnQueries = [];
    for (const chunk of chunkArray([...idGCNSet], 500)) {
        gcnQueries.push(
            GCN_NH.findAll({
                where: { daXoa: { [Op.ne]: true }, id: { [Op.in]: chunk } },
                raw: true,
                transaction,
            })
        );
    }
    for (const chunk of chunkArray([...soBangSet], 500)) {
        gcnQueries.push(
            GCN_NH.findAll({
                where: {
                    daXoa: { [Op.ne]: true },
                    [Op.or]: [{ bangGoc: null }, { bangGoc: 0 }, { bangGoc: false }],
                    soBang: { [Op.in]: chunk },
                },
                raw: true,
                transaction,
            })
        );
    }
    for (const chunk of chunkArray([...soDonRawSet], 500)) {
        gcnQueries.push(
            GCN_NH.findAll({
                where: {
                    daXoa: { [Op.ne]: true },
                    [Op.or]: [{ bangGoc: null }, { bangGoc: 0 }, { bangGoc: false }],
                    soDon: { [Op.in]: chunk },
                },
                raw: true,
                transaction,
            })
        );
    }
    for (const chunk of chunkArray([...soDonNormSet], 500)) {
        gcnQueries.push(
            GCN_NH.findAll({
                where: {
                    daXoa: { [Op.ne]: true },
                    [Op.or]: [{ bangGoc: null }, { bangGoc: 0 }, { bangGoc: false }],
                    [Op.and]: [Sequelize.where(normalizedSoDonExpr, { [Op.in]: chunk })],
                },
                raw: true,
                transaction,
            })
        );
    }
    if (gcnQueries.length > 0) {
        const gcnResults = await Promise.all(gcnQueries);
        for (const list of gcnResults) {
            for (const gcn of list) indexGcnRow(gcn);
        }
    }

    // 4. Preload NhanHieu, DonDK_SPDV, DonDangKy_ChuDon của các đơn/văn bằng đã khớp
    const maNhanHieuSet = new Set();
    for (const don of donsByMaDon.values()) {
        if (don.maNhanHieu) maNhanHieuSet.add(Number(don.maNhanHieu));
    }
    for (const gcn of gcnsById.values()) {
        if (gcn.maNhanHieu) maNhanHieuSet.add(Number(gcn.maNhanHieu));
    }

    const nhanHieuById = new Map();
    const spdvByMaDon = new Map();
    const chuDonByMaDon = new Map();
    const matchedMaDonList = [...donsByMaDon.keys()];

    const detailTasks = [];
    for (const chunk of chunkArray([...maNhanHieuSet], 500)) {
        detailTasks.push(
            NhanHieu.findAll({
                where: { maNhanHieu: { [Op.in]: chunk } },
                attributes: ["maNhanHieu", "tenNhanHieu", "phanChuNhanHieu", "laNhanHinhThuanTuy", "linkAnh", "moTa"],
                raw: true,
                transaction,
            }).then((rows) => {
                for (const nh of rows) {
                    nhanHieuById.set(Number(nh.maNhanHieu), {
                        ...nh,
                        tenNhanHieu: nh.tenNhanHieu == null ? nh.tenNhanHieu : fixMojibake(nh.tenNhanHieu),
                    });
                }
            })
        );
    }
    for (const chunk of chunkArray(matchedMaDonList, 500)) {
        detailTasks.push(
            DonDK_SPDV.findAll({
                where: { maDonDangKy: { [Op.in]: chunk } },
                attributes: ["maDonDangKy", "maSPDV", "danhMucChiTietSPDV", "danhMucSPDV_EN", "soLuongSPDV"],
                raw: true,
                transaction,
            }).then((rows) => {
                for (const row of rows) {
                    const k = String(row.maDonDangKy);
                    if (!spdvByMaDon.has(k)) spdvByMaDon.set(k, []);
                    spdvByMaDon.get(k).push(row);
                }
            })
        );
        detailTasks.push(
            DonDangKy_ChuDon.findAll({
                where: { maDonDangKy: { [Op.in]: chunk }, thuTu: 1 },
                attributes: [
                    "maDonDangKy",
                    "idKhachHang",
                    "thuTu",
                    "laChuDonChinh",
                    "tenChuDonTrenDon",
                    "diaChiTrenDon",
                    "maQuocGiaTrenDon",
                    "maQuocTichTrenDon",
                    "loaiChuDon",
                    "maSoThueTrenDon",
                ],
                raw: true,
                transaction,
            }).then((rows) => {
                for (const row of rows) {
                    chuDonByMaDon.set(String(row.maDonDangKy), row);
                }
            })
        );
    }
    if (detailTasks.length > 0) {
        await Promise.all(detailTasks);
    }

    // 5. Preload GiayUyQuyen + chỉ mục mã hồ sơ vụ việc (2 query nhẹ cho toàn bộ batch)
    const guqsByKhId = new Map();
    const allSoGUQUpper = new Set();
    const donTable = tblName(DonDangKy);
    const donKhTable = tblName(DonDangKyNhanHieu_KH);
    const donGhTable = tblName(DonGiaHan_NH_VN);

    const [guqRows, caseCountRows, caseCodeRows] = await Promise.all([
        GiayUyQuyen.findAll({
            order: [["ngayUyQuyen", "DESC"], ["id", "DESC"]],
            raw: true,
            transaction,
        }),
        DonDangKy.sequelize.query(
            `SELECT idKhachHang, SUM(cnt) AS totalCnt FROM (
                SELECT idKhachHang, COUNT(*) AS cnt FROM \`${donTable}\` WHERE idKhachHang IS NOT NULL GROUP BY idKhachHang
                UNION ALL
                SELECT idKhachHang, COUNT(*) AS cnt FROM \`${donKhTable}\` WHERE idKhachHang IS NOT NULL GROUP BY idKhachHang
                UNION ALL
                SELECT idKhachHang, COUNT(*) AS cnt FROM \`${donGhTable}\` WHERE idKhachHang IS NOT NULL GROUP BY idKhachHang
            ) t GROUP BY idKhachHang`,
            { type: Sequelize.QueryTypes.SELECT, transaction }
        ),
        DonDangKy.sequelize.query(
            `SELECT CONVERT(maHoSoVuViec USING utf8mb4) COLLATE utf8mb4_unicode_ci AS code
             FROM \`${donTable}\` WHERE maHoSoVuViec IS NOT NULL AND maHoSoVuViec <> ''
             UNION ALL
             SELECT CONVERT(maHoSoVuViec USING utf8mb4) COLLATE utf8mb4_unicode_ci AS code
             FROM \`${donKhTable}\` WHERE maHoSoVuViec IS NOT NULL AND maHoSoVuViec <> ''
             UNION ALL
             SELECT CONVERT(maHoSoTTHC USING utf8mb4) COLLATE utf8mb4_unicode_ci AS code
             FROM \`${donGhTable}\` WHERE maHoSoTTHC IS NOT NULL AND maHoSoTTHC <> ''`,
            { type: Sequelize.QueryTypes.SELECT, transaction }
        ),
    ]);

    for (const g of guqRows) {
        const k = Number(g.idKhachHang);
        if (k) {
            if (!guqsByKhId.has(k)) guqsByKhId.set(k, []);
            guqsByKhId.get(k).push(g);
        }
        const soUpper = cleanStr(g.soGUQ)?.toUpperCase();
        if (soUpper) allSoGUQUpper.add(soUpper);
    }

    const countByKhId = new Map();
    for (const r of caseCountRows) {
        const khId = Number(r.idKhachHang);
        const cnt = Number(r.totalCnt || 0);
        if (khId) countByKhId.set(khId, cnt);
    }

    const allCodesUpper = new Set();
    const maxSuffixByPrefix = new Map();
    for (const r of caseCodeRows) {
        const code = cleanStr(r.code);
        if (!code) continue;
        const upper = code.toUpperCase();
        allCodesUpper.add(upper);
        const dashMatch = upper.match(/^(.+)-(\d+)$/);
        if (dashMatch) {
            const prefix = dashMatch[1];
            const num = Number.parseInt(dashMatch[2], 10);
            if (Number.isFinite(num) && num > (maxSuffixByPrefix.get(prefix) || 0)) {
                maxSuffixByPrefix.set(prefix, num);
            }
        }
    }

    return {
        customersPreloaded: true,
        donPreloaded: true,
        gcnPreloaded: true,
        guqsPreloaded: true,
        spdvCatalogPreloaded: true,
        validSpdvSet,
        byId,
        byCodeAll,
        byCodeActive,
        byMstActive,
        byNormNameActive,
        fuzzyIndex,
        allCustomerCodesUpper,
        maxCustomerNumByLetter,
        donsByMaDon,
        donsByNormSoDon,
        donsByMaHoSoTTHC,
        gcnsById,
        gcnsBySoBang,
        gcnsByNormSoDon,
        nhanHieuById,
        spdvByMaDon,
        chuDonByMaDon,
        guqsByKhId,
        allSoGUQUpper,
        caseCodeIndex: {
            countByKhId,
            allCodesUpper,
            maxSuffixByPrefix,
        },
    };
};

const findCustomerById = async (idKhachHang, { context, transaction }) => {
    const cleanId = cleanInt(idKhachHang);
    if (!cleanId) return null;
    if (context?.byId?.has(cleanId)) return context.byId.get(cleanId);
    if (context?.customersPreloaded) return null;
    const kh = await KhachHangCuoi.findOne({ where: { id: cleanId, daXoa: false }, raw: true, transaction });
    if (kh && context?.byId) context.byId.set(cleanId, kh);
    return kh || null;
};

const findCustomerByMst = async (normMst, { context, transaction }) => {
    if (!normMst) return null;
    if (context?.byMstActive?.has(normMst)) return context.byMstActive.get(normMst);
    if (context?.customersPreloaded) return null;
    const kh = await KhachHangCuoi.findOne({
        where: {
            daXoa: false,
            [Op.or]: [
                { maSoThue: normMst },
                Sequelize.where(
                    Sequelize.fn("REPLACE", Sequelize.fn("REPLACE", Sequelize.fn("TRIM", Sequelize.col("maSoThue")), "-", ""), " ", ""),
                    normMst
                ),
            ],
        },
        raw: true,
        transaction,
    });
    if (kh && context?.byMstActive) context.byMstActive.set(normMst, kh);
    return kh || null;
};

const findCustomerByCode = async (code, { includeDeleted = false, context, transaction }) => {
    const cleanCode = cleanStr(code)?.toUpperCase();
    if (!cleanCode) return null;
    if (includeDeleted && context?.byCodeAll?.has(cleanCode)) return context.byCodeAll.get(cleanCode);
    if (!includeDeleted && context?.byCodeActive?.has(cleanCode)) return context.byCodeActive.get(cleanCode);
    if (context?.customersPreloaded) return null;

    const where = includeDeleted ? { maKhachHang: cleanCode } : { maKhachHang: cleanCode, daXoa: false };
    const kh = await KhachHangCuoi.findOne({ where, raw: true, transaction });
    if (kh) {
        if (context?.byCodeAll) context.byCodeAll.set(cleanCode, kh);
        if (!kh.daXoa && context?.byCodeActive) context.byCodeActive.set(cleanCode, kh);
    }
    return kh || null;
};

const findActiveCustomersByName = async (fullName, { context, transaction }) => {
    const targetNorm = normalizeCompanyName(fullName);
    if (!targetNorm || targetNorm.length < 3) return [];

    if (context?.customersPreloaded && context?.byNormNameActive) {
        return context.byNormNameActive.get(targetNorm) || [];
    }

    const core = extractCoreCompanyName(fullName);
    const rawTokens = (core || targetNorm)
        .split(/\s+/)
        .map((t) => t.trim())
        .filter((t) => t.length >= 2);
    const searchToken = rawTokens.sort((a, b) => b.length - a.length)[0] || cleanStr(fullName);

    const candidates = await KhachHangCuoi.findAll({
        where: {
            daXoa: false,
            [Op.or]: [
                { tenKhachHang: { [Op.like]: `%${searchToken}%` } },
                { tenKhachHang: cleanStr(fullName) },
            ],
        },
        attributes: ["id", "maKhachHang", "tenVietTatKH", "tenKhachHang", "diaChi", "maSoThue", "email", "sdt", "maQuocGia", "maQuocTich", "loaiKhachHang", "daXoa"],
        limit: 100,
        raw: true,
        transaction,
    });

    const exactMatches = [];
    const seenIds = new Set();
    for (const c of candidates) {
        if (seenIds.has(c.id)) continue;
        if (normalizeCompanyName(c.tenKhachHang) === targetNorm) {
            seenIds.add(c.id);
            exactMatches.push(c);
        }
    }
    return exactMatches;
};

const isCustomerCodeTaken = async (code, { context, txState, transaction }) => {
    const upper = cleanStr(code)?.toUpperCase();
    if (!upper) return true;
    if (txState?.reservedCustomerCodes?.has(upper)) return true;
    if (context?.customersPreloaded && context?.allCustomerCodesUpper) {
        return context.allCustomerCodesUpper.has(upper);
    }
    const existing = await findCustomerByCode(upper, { includeDeleted: true, context, transaction });
    return Boolean(existing);
};

/**
 * Cấp phát mã khách hàng mới theo quy tắc:
 * 1. Ưu tiên mã tường minh hoặc tiền tố từ maThamChieuToKhai (nếu chưa bị chiếm kể cả dòng đã xóa mềm).
 * 2. Fallback sinh theo chuẩn generateCustomerCode (<Chữ cái đầu tenVietTatKH bỏ dấu><5 chữ số tăng dần>, bỏ qua IPAC%).
 */
const allocateCustomerCode = async ({
    preferredCode,
    tenVietTatKH,
    tenKhachHang,
    context,
    txState,
    transaction,
}) => {
    const candidatePref = cleanStr(preferredCode)?.toUpperCase();
    let prefixTakenReason = null;

    if (candidatePref) {
        const taken = await isCustomerCodeTaken(candidatePref, { context, txState, transaction });
        if (!taken) {
            return { maKhachHang: candidatePref, fromRefPrefix: true, prefixTakenReason: null };
        }
        prefixTakenReason = `Tiền tố mã "${candidatePref}" đã tồn tại trong lịch sử hệ thống nên hệ thống tự sinh mã khách hàng mới.`;
    }

    const shortName = tenVietTatKH || buildShortCompanyName(tenKhachHang);
    const firstAsciiChar = removeVietnameseTones(shortName).trim().charAt(0).toUpperCase();
    const letter = /^[A-Z]$/.test(firstAsciiChar) ? firstAsciiChar : "K";

    const codeRegex = new RegExp(`^${letter}(\\d+)$`, "i");

    if (context?.customersPreloaded && context?.allCustomerCodesUpper && context?.maxCustomerNumByLetter) {
        const usedUpper = new Set(txState?.reservedCustomerCodes || []);
        let maxNumber = context.maxCustomerNumByLetter.get(letter) || 0;
        for (const reserved of usedUpper) {
            const m = reserved.match(codeRegex);
            if (m) {
                const num = Number.parseInt(m[1], 10);
                if (Number.isFinite(num) && num > maxNumber) maxNumber = num;
            }
        }
        let nextNum = maxNumber + 1;
        let allocated = null;
        while (!allocated) {
            const cand = `${letter}${String(nextNum).padStart(5, "0")}`;
            const candUpper = cand.toUpperCase();
            nextNum += 1;
            if (!usedUpper.has(candUpper) && !context.allCustomerCodesUpper.has(candUpper)) {
                allocated = cand;
            }
        }
        return {
            maKhachHang: allocated,
            fromRefPrefix: false,
            prefixTakenReason,
        };
    }

    const existingRows = await KhachHangCuoi.findAll({
        where: {
            [Op.and]: [
                { maKhachHang: { [Op.like]: `${letter}%` } },
                { maKhachHang: { [Op.notLike]: "IPAC%" } },
            ],
        },
        attributes: ["maKhachHang"],
        raw: true,
        transaction,
    });

    const usedUpper = new Set(txState?.reservedCustomerCodes || []);
    let maxNumber = 0;

    for (const r of existingRows) {
        const c = cleanStr(r.maKhachHang)?.toUpperCase();
        if (!c) continue;
        usedUpper.add(c);
        const m = c.match(codeRegex);
        if (m) {
            const num = Number.parseInt(m[1], 10);
            if (Number.isFinite(num) && num > maxNumber) maxNumber = num;
        }
    }

    for (const reserved of usedUpper) {
        const m = reserved.match(codeRegex);
        if (m) {
            const num = Number.parseInt(m[1], 10);
            if (Number.isFinite(num) && num > maxNumber) maxNumber = num;
        }
    }

    let nextNum = maxNumber + 1;
    let allocated = null;
    while (!allocated) {
        const cand = `${letter}${String(nextNum).padStart(5, "0")}`;
        nextNum += 1;
        if (!usedUpper.has(cand.toUpperCase())) {
            const dbHit = await KhachHangCuoi.findOne({
                where: { maKhachHang: cand },
                attributes: ["id"],
                raw: true,
                transaction,
            });
            if (!dbHit) {
                allocated = cand;
            }
        }
    }

    return {
        maKhachHang: allocated,
        fromRefPrefix: false,
        prefixTakenReason,
    };
};

const getCustomerCacheKeys = (incoming, refPrefix) => {
    const keys = [];
    if (incoming.maSoThueNormalized) keys.push(`MST:${incoming.maSoThueNormalized}`);
    if (incoming.maKhachHang) keys.push(`CODE:${incoming.maKhachHang.toUpperCase()}`);
    else if (refPrefix) keys.push(`CODE:${refPrefix.toUpperCase()}`);
    const normName = normalizeCompanyName(incoming.tenKhachHang);
    if (normName) keys.push(`NAME:${normName}`);
    return keys;
};

/**
 * Phân tích đối chiếu khách hàng (chỉ đọc, dùng cho cả Preview và Apply).
 */
export const analyzeCustomerResolution = async ({
    nguonDuLieu,
    payload = {},
    context = null,
    txState = null,
    transaction = null,
} = {}) => {
    const incoming = extractIncomingCustomerData(payload);
    const rawRef = cleanStr(payload?.maThamChieuToKhai);
    const ignorePrefix = parseBool(payload?.ignoreRefPrefixForCustomer, false);
    const refPrefix = ignorePrefix ? null : extractCustomerPrefixFromRef(rawRef);
    const rawRefPrefixForWarn = extractCustomerPrefixFromRef(rawRef);
    const warnings = [];

    // 1. Ưu tiên idKhachHang chỉ định rõ
    if (incoming.idKhachHang) {
        const kh = await findCustomerById(incoming.idKhachHang, { context, transaction });
        if (!kh) {
            return {
                customerStatus: "INVALID_EXPLICIT_ID",
                customerMatchBy: null,
                matchedCustomer: null,
                proposedCustomer: null,
                candidateCustomers: [],
                hasConflict: true,
                errorMessage: "Khách hàng / Chủ đơn tham chiếu không tồn tại hoặc đã bị xóa.",
                warnings: ["Khách hàng tham chiếu không tồn tại hoặc đã bị xóa."],
            };
        }
        return {
            customerStatus: "MATCHED_EXISTING",
            customerMatchBy: "MANUAL_SELECTED",
            matchedCustomer: {
                id: kh.id,
                maKhachHang: kh.maKhachHang,
                tenKhachHang: kh.tenKhachHang,
                maSoThue: kh.maSoThue || null,
            },
            proposedCustomer: null,
            candidateCustomers: [],
            hasConflict: false,
            warnings,
        };
    }

    // Kiểm tra cache trong cùng transaction (trường hợp dòng 1 đã tạo khách hàng mới, dòng 2 dùng lại)
    if (txState?.customerCache) {
        for (const k of getCustomerCacheKeys(incoming, refPrefix)) {
            if (txState.customerCache.has(k)) {
                const cachedKh = txState.customerCache.get(k);
                return {
                    customerStatus: "MATCHED_EXISTING",
                    customerMatchBy: k.startsWith("MST:")
                        ? "MA_SO_THUE"
                        : k.startsWith("CODE:")
                        ? "MA_THAM_CHIEU_PREFIX"
                        : "TEN_KHACH_HANG",
                    matchedCustomer: {
                        id: cachedKh.id,
                        maKhachHang: cachedKh.maKhachHang,
                        tenKhachHang: cachedKh.tenKhachHang,
                        maSoThue: cachedKh.maSoThue || null,
                    },
                    proposedCustomer: null,
                    candidateCustomers: [],
                    hasConflict: false,
                    warnings,
                };
            }
        }
    }

    // 2. Ưu tiên maSoThue chuẩn hóa
    if (incoming.maSoThueNormalized) {
        const khByMst = await findCustomerByMst(incoming.maSoThueNormalized, { context, transaction });
        if (khByMst) {
            if (rawRefPrefixForWarn && khByMst.maKhachHang && rawRefPrefixForWarn !== khByMst.maKhachHang.toUpperCase()) {
                warnings.push(
                    `Đã ghép khách hàng "${khByMst.tenKhachHang}" (${khByMst.maKhachHang}) theo MST ${incoming.maSoThueNormalized}; mã tham chiếu tờ khai đang ghi tiền tố "${rawRefPrefixForWarn}".`
                );
            }
            return {
                customerStatus: "MATCHED_EXISTING",
                customerMatchBy: "MA_SO_THUE",
                matchedCustomer: {
                    id: khByMst.id,
                    maKhachHang: khByMst.maKhachHang,
                    tenKhachHang: khByMst.tenKhachHang,
                    maSoThue: khByMst.maSoThue || null,
                },
                proposedCustomer: null,
                candidateCustomers: [],
                hasConflict: false,
                warnings,
            };
        }
    }

    // 3. maKhachHang trực tiếp hoặc tiền tố từ maThamChieuToKhai
    const codeCandidate = incoming.maKhachHang || refPrefix;
    if (codeCandidate) {
        const khByCode = await findCustomerByCode(codeCandidate, { includeDeleted: false, context, transaction });
        if (khByCode) {
            const compat = isCompanyCompatible(khByCode, incoming);
            if (compat.compatible) {
                return {
                    customerStatus: "MATCHED_EXISTING",
                    customerMatchBy: incoming.maKhachHang ? "MA_KHACH_HANG" : "MA_THAM_CHIEU_PREFIX",
                    matchedCustomer: {
                        id: khByCode.id,
                        maKhachHang: khByCode.maKhachHang,
                        tenKhachHang: khByCode.tenKhachHang,
                        maSoThue: khByCode.maSoThue || null,
                    },
                    proposedCustomer: null,
                    candidateCustomers: [],
                    hasConflict: false,
                    warnings,
                };
            }

            const conflictMsg = `Tiền tố mã khách hàng '${codeCandidate}' đang thuộc về '${khByCode.tenKhachHang}' trong danh mục khách hàng nhưng chủ đơn trên tờ khai là '${
                incoming.tenKhachHang || "(trống)"
            }' (MST: ${incoming.maSoThue || "trống"}). Vui lòng chọn đúng khách hàng trong danh mục hoặc tắt dùng tiền tố để sinh mã mới.`;
            return {
                customerStatus: "CONFLICT_PREFIX_MISMATCH",
                customerMatchBy: null,
                matchedCustomer: {
                    id: khByCode.id,
                    maKhachHang: khByCode.maKhachHang,
                    tenKhachHang: khByCode.tenKhachHang,
                    maSoThue: khByCode.maSoThue || null,
                },
                proposedCustomer: null,
                candidateCustomers: [formatCustomerCandidate(khByCode, 100)],
                hasConflict: true,
                errorMessage: conflictMsg,
                warnings: [conflictMsg],
            };
        }
    }

    // 4. Tên khách hàng chuẩn hóa
    if (incoming.tenKhachHang) {
        const nameMatches = await findActiveCustomersByName(incoming.tenKhachHang, { context, transaction });
        if (nameMatches.length === 1) {
            const kh = nameMatches[0];
            return {
                customerStatus: "MATCHED_EXISTING",
                customerMatchBy: "TEN_KHACH_HANG",
                matchedCustomer: {
                    id: kh.id,
                    maKhachHang: kh.maKhachHang,
                    tenKhachHang: kh.tenKhachHang,
                    maSoThue: kh.maSoThue || null,
                },
                proposedCustomer: null,
                candidateCustomers: [],
                hasConflict: false,
                warnings,
            };
        }
        if (nameMatches.length > 1) {
            const multiMsg = `Tìm thấy ${nameMatches.length} khách hàng cùng tên "${incoming.tenKhachHang}" trong danh mục khách hàng (${nameMatches
                .map((m) => m.maKhachHang)
                .join(", ")}). Vui lòng chọn chính xác khách hàng ở bước hiệu chỉnh.`;
            return {
                customerStatus: "CONFLICT_MULTIPLE_NAME",
                customerMatchBy: null,
                matchedCustomer: null,
                proposedCustomer: null,
                candidateCustomers: nameMatches.map((m) => formatCustomerCandidate(m, 100)),
                hasConflict: true,
                errorMessage: multiMsg,
                warnings: [multiMsg],
            };
        }
    }

    // 5. Không khớp chính xác -> Chỉ xem xét tạo mới cho nguồn IMP-04 (bắt buộc duyệt tường minh)
    const createNewEnabled = isImp04Source(nguonDuLieu) && parseBool(payload?.createNewCustomerIfMissing, true);
    if (createNewEnabled && incoming.tenKhachHang) {
        const approvedNew = parseBool(payload?.approveCreateNewCustomer, false);
        const candidateCustomers = await findFuzzyCustomerCandidates(incoming.tenKhachHang, {
            context,
            transaction,
        });
        const shortName = incoming.tenVietTatKH || buildShortCompanyName(incoming.tenKhachHang);
        const alloc = await allocateCustomerCode({
            preferredCode: codeCandidate,
            tenVietTatKH: shortName,
            tenKhachHang: incoming.tenKhachHang,
            context,
            txState: approvedNew ? txState : null,
            transaction,
        });
        if (alloc.prefixTakenReason) {
            warnings.push(alloc.prefixTakenReason);
        }
        const proposedCustomer = {
            maKhachHang: alloc.maKhachHang,
            tenKhachHang: incoming.tenKhachHang.slice(0, 500),
            tenVietTatKH: shortName || alloc.maKhachHang,
            maSoThue: incoming.maSoThue || null,
            fromRefPrefix: alloc.fromRefPrefix,
        };

        if (approvedNew) {
            return {
                customerStatus: "WILL_CREATE_NEW",
                customerMatchBy: null,
                matchedCustomer: null,
                proposedCustomer,
                candidateCustomers,
                hasConflict: false,
                warnings,
            };
        }

        if (candidateCustomers.length > 0) {
            const fuzzyMsg =
                "Chủ đơn gần giống khách hàng đã có trên hệ thống. Vui lòng chọn khách hàng hoặc duyệt tạo mới.";
            return {
                customerStatus: "NEEDS_REVIEW_FUZZY",
                customerMatchBy: null,
                matchedCustomer: null,
                proposedCustomer,
                candidateCustomers,
                hasConflict: true,
                errorMessage: fuzzyMsg,
                warnings: [...warnings, fuzzyMsg],
            };
        }

        const pendingMsg =
            "Chủ đơn chưa có trong danh mục khách hàng. Vui lòng duyệt tạo mới hoặc chọn khách hàng đã có.";
        return {
            customerStatus: "PENDING_NEW_CUSTOMER",
            customerMatchBy: null,
            matchedCustomer: null,
            proposedCustomer,
            candidateCustomers: [],
            hasConflict: true,
            errorMessage: pendingMsg,
            warnings: [...warnings, pendingMsg],
        };
    }

    return {
        customerStatus: "SKIPPED_NO_INFO",
        customerMatchBy: null,
        matchedCustomer: null,
        proposedCustomer: null,
        candidateCustomers: [],
        hasConflict: false,
        warnings,
    };
};

/**
 * Thực thi đối chiếu / khởi tạo KhachHangCuoi trong transaction khi Apply (chỉ tạo mới cho IMP-04).
 */
export const resolveOrCreateCustomerForApply = async ({
    nguonDuLieu,
    payload = {},
    soDon = null,
    maBatch = null,
    actor = "SYSTEM",
    context = null,
    txState = null,
    transaction = null,
} = {}) => {
    const analysis = await analyzeCustomerResolution({
        nguonDuLieu,
        payload,
        context,
        txState,
        transaction,
    });

    if (analysis.hasConflict) {
        throw new BusinessValidationError(
            analysis.errorMessage || "Phát hiện xung đột thông tin khách hàng, vui lòng xử lý ở bước hiệu chỉnh trước khi cập nhật.",
            400
        );
    }

    const incoming = extractIncomingCustomerData(payload);
    const isGazetteOrNotice = ["CONG_BAO_A", "CONG_BAO_B", "CONG_VAN"].includes(nguonDuLieu);

    if (analysis.customerStatus === "MATCHED_EXISTING" && analysis.matchedCustomer) {
        const kh = await KhachHangCuoi.findByPk(analysis.matchedCustomer.id, { transaction });
        if (!kh) {
            throw new BusinessValidationError("Không tìm thấy bản ghi khách hàng đã đối chiếu.", 400);
        }

        if (!isGazetteOrNotice) {
            const allowFillEmpty = parseBool(payload?.allowFillEmptyCrmFields, false);
            const updates = {};

            // Cho phép điền MST còn trống khi khớp tin cậy theo ID / MA_KHACH_HANG / MA_THAM_CHIEU_PREFIX
            if (
                !hasVal(kh.maSoThue) &&
                hasVal(incoming.maSoThue) &&
                (allowFillEmpty || ["ID", "MANUAL_SELECTED", "MA_KHACH_HANG", "MA_THAM_CHIEU_PREFIX"].includes(analysis.customerMatchBy))
            ) {
                updates.maSoThue = incoming.maSoThue;
            }
            if (allowFillEmpty) {
                if (!hasVal(kh.diaChi) && hasVal(incoming.diaChi)) updates.diaChi = incoming.diaChi;
                if (!hasVal(kh.email) && hasVal(incoming.email)) updates.email = incoming.email;
                if (!hasVal(kh.sdt) && hasVal(incoming.sdt)) updates.sdt = incoming.sdt;
            }
            if (Object.keys(updates).length > 0) {
                await kh.update(updates, { transaction, userId: actor });
            }
        }

        return {
            idKhachHang: kh.id,
            maKhachHang: kh.maKhachHang,
            customerAction: "MATCHED_EXISTING",
            analysis,
        };
    }

    if (analysis.customerStatus === "WILL_CREATE_NEW" && analysis.proposedCustomer && isImp04Source(nguonDuLieu)) {
        if (!parseBool(payload?.approveCreateNewCustomer, false)) {
            throw new BusinessValidationError(
                `Chủ đơn "${incoming.tenKhachHang || "(không rõ)"}" chưa được duyệt tạo khách hàng mới. Vui lòng chọn khách hàng đã có hoặc duyệt tạo mới trước khi cập nhật.`,
                400
            );
        }
        const candidateMaQG = incoming.maQuocGia || "VN";
        const qgRow = candidateMaQG
            ? await QuocGia.findOne({ where: { maQuocGia: candidateMaQG }, attributes: ["maQuocGia"], transaction })
            : null;

        let loaiKH = incoming.loaiKhachHang ? incoming.loaiKhachHang.toUpperCase() : null;
        if (loaiKH && !["TO_CHUC", "CA_NHAN"].includes(loaiKH)) {
            loaiKH = loaiKH.includes("TO_CHUC") ? "TO_CHUC" : loaiKH.includes("CA_NHAN") ? "CA_NHAN" : incoming.loaiKhachHang;
        }

        const maKhachHang = analysis.proposedCustomer.maKhachHang;
        const ghiChuParts = [`Tạo tự động từ nhập liệu đơn ${soDon || "(chưa có số đơn)"}`];
        if (maBatch) ghiChuParts.push(`(lô ${maBatch})`);
        ghiChuParts.push("— cần bổ sung thông tin khách hàng");

        const createdKH = await KhachHangCuoi.create(
            {
                maKhachHang,
                tenVietTatKH: analysis.proposedCustomer.tenVietTatKH || maKhachHang,
                tenKhachHang: analysis.proposedCustomer.tenKhachHang,
                diaChi: incoming.diaChi,
                sdt: incoming.sdt,
                email: incoming.email,
                maSoThue: incoming.maSoThue,
                loaiKhachHang: loaiKH,
                maQuocGia: qgRow ? qgRow.maQuocGia : null,
                maQuocTich: (incoming.maQuocTich || "VN").slice(0, 20),
                ghiChu: ghiChuParts.join(" "),
                maNhanSuCapNhap: actor,
            },
            { transaction }
        );

        await AuditLog.create(
            {
                tableName: "KhachHangCuoi",
                recordId: String(createdKH.id),
                action: "CREATE",
                oldData: null,
                newData: createdKH.toJSON(),
                changedBy: actor,
            },
            { transaction }
        );

        if (txState) {
            txState.reservedCustomerCodes.add(maKhachHang.toUpperCase());
            txState.createdCustomerIds.add(createdKH.id);
            const refPrefix = parseBool(payload?.ignoreRefPrefixForCustomer, false)
                ? null
                : extractCustomerPrefixFromRef(payload?.maThamChieuToKhai);
            for (const key of getCustomerCacheKeys(incoming, refPrefix)) {
                if (!txState.customerCache.has(key)) {
                    txState.customerCache.set(key, createdKH.toJSON());
                }
            }
            txState.customerCache.set(`CODE:${maKhachHang.toUpperCase()}`, createdKH.toJSON());
        }

        return {
            idKhachHang: createdKH.id,
            maKhachHang: createdKH.maKhachHang,
            customerAction: "CREATED_NEW",
            analysis,
        };
    }

    return {
        idKhachHang: null,
        maKhachHang: null,
        customerAction: null,
        analysis,
    };
};

const tblName = (model) => {
    const table = model.getTableName();
    return typeof table === "string" ? table : table.tableName;
};

const isCaseCodeExistsInDB = async (caseCode, transaction = null) => {
    const cleanCode = cleanStr(caseCode);
    if (!cleanCode) return false;
    const donTable = tblName(DonDangKy);
    const donKhTable = tblName(DonDangKyNhanHieu_KH);
    const donGhTable = tblName(DonGiaHan_NH_VN);

    const rows = await DonDangKy.sequelize.query(
        `SELECT 1 AS hit FROM \`${donTable}\` WHERE maHoSoVuViec = :code
         UNION ALL
         SELECT 1 AS hit FROM \`${donKhTable}\` WHERE maHoSoVuViec = :code
         UNION ALL
         SELECT 1 AS hit FROM \`${donGhTable}\` WHERE maHoSoTTHC = :code
         LIMIT 1`,
        {
            replacements: { code: cleanCode },
            type: Sequelize.QueryTypes.SELECT,
            transaction,
        }
    );
    return rows.length > 0;
};

/**
 * Trụ cột 2: Điền hoặc sinh mã hồ sơ vụ việc (<maKhachHang>-0000x).
 * Hỗ trợ chế độ chỉ đọc (reserve = false) cho Preview và giữ chỗ (reserve = true) khi Apply.
 */
export const resolveOrGenerateCaseCode = async ({
    maKhachHang,
    idKhachHang = null,
    explicitMaHoSo = null,
    maThamChieuToKhai = null,
    existingDon = null,
    context = null,
    txState = null,
    reserve = false,
    transaction = null,
} = {}) => {
    // Không ghi đè nếu đơn đã có mã hồ sơ vụ việc
    const existingCase = cleanStr(existingDon?.maHoSoVuViec || existingDon?.maHoSo);
    if (existingCase) {
        return { maHoSoVuViec: existingCase, source: "EXISTING_DON" };
    }

    const idx = context?.caseCodeIndex || null;
    const checkExistsInDb = async (code) => {
        if (idx?.allCodesUpper) return idx.allCodesUpper.has(code.toUpperCase());
        return await isCaseCodeExistsInDB(code, transaction);
    };

    const cleanExplicit = cleanStr(explicitMaHoSo);
    if (cleanExplicit) {
        const upperExp = cleanExplicit.toUpperCase();
        const usedInTx = txState?.reservedCaseCodes?.has(upperExp);
        const existsInDb = existingDon ? false : await checkExistsInDb(cleanExplicit);
        if (!usedInTx && !existsInDb) {
            if (reserve && txState) txState.reservedCaseCodes.add(upperExp);
            return { maHoSoVuViec: cleanExplicit, source: "EXPLICIT" };
        }
    }

    const cleanMaKH = cleanStr(maKhachHang);
    if (!cleanMaKH) {
        return { maHoSoVuViec: null, source: null };
    }

    const prefix = `${cleanMaKH}-`;
    const prefixUpper = prefix.toUpperCase();
    const cleanRef = cleanStr(maThamChieuToKhai);

    if (cleanRef && cleanRef.toUpperCase().startsWith(prefixUpper)) {
        const normalizedRef = `${cleanMaKH}-${cleanRef.slice(prefix.length)}`;
        const upperRef = normalizedRef.toUpperCase();
        const inTx = txState?.reservedCaseCodes?.has(upperRef);
        const inDb = await checkExistsInDb(normalizedRef);
        if (!inTx && !inDb) {
            if (reserve && txState) txState.reservedCaseCodes.add(upperRef);
            return { maHoSoVuViec: normalizedRef, source: "MA_THAM_CHIEU" };
        }
    }

    if (idx) {
        const totalCount = idKhachHang ? (idx.countByKhId.get(Number(idKhachHang)) || 0) : 0;
        let maxExistingSuffix = idx.maxSuffixByPrefix.get(cleanMaKH.toUpperCase()) || 0;
        const reservedUpper = txState?.reservedCaseCodes || new Set();
        for (const reserved of reservedUpper) {
            if (reserved.startsWith(prefixUpper)) {
                const suffix = reserved.slice(prefix.length);
                if (/^\d+$/.test(suffix)) {
                    const num = Number.parseInt(suffix, 10);
                    if (Number.isFinite(num) && num > maxExistingSuffix) maxExistingSuffix = num;
                }
            }
        }
        let nextNumber = Math.max(totalCount, maxExistingSuffix) + 1;
        let generated = null;
        while (!generated) {
            const candidate = `${cleanMaKH}-${String(nextNumber).padStart(5, "0")}`;
            const candUpper = candidate.toUpperCase();
            nextNumber += 1;
            if (!reservedUpper.has(candUpper) && !idx.allCodesUpper.has(candUpper)) {
                generated = candidate;
            }
        }
        if (reserve && txState) {
            txState.reservedCaseCodes.add(generated.toUpperCase());
        }
        return { maHoSoVuViec: generated, source: "GENERATED" };
    }

    const donTable = tblName(DonDangKy);
    const donKhTable = tblName(DonDangKyNhanHieu_KH);
    const donGhTable = tblName(DonGiaHan_NH_VN);
    const escapedPrefix = cleanMaKH.replace(/[|%_]/g, "|$&");
    const prefixPattern = `${escapedPrefix}-%`;

    const countQueries = idKhachHang
        ? `SELECT 'count' AS kind, CAST(
            (SELECT COUNT(*) FROM \`${donTable}\` WHERE idKhachHang = :idKhachHang)
            + (SELECT COUNT(*) FROM \`${donKhTable}\` WHERE idKhachHang = :idKhachHang)
            + (SELECT COUNT(*) FROM \`${donGhTable}\` WHERE idKhachHang = :idKhachHang)
           AS CHAR CHARACTER SET utf8mb4) COLLATE utf8mb4_unicode_ci AS val
           UNION ALL `
        : "";

    const rows = await DonDangKy.sequelize.query(
        `${countQueries}
         SELECT 'code' AS kind, CONVERT(maHoSoVuViec USING utf8mb4) COLLATE utf8mb4_unicode_ci AS val
         FROM \`${donTable}\`
         WHERE maHoSoVuViec IS NOT NULL AND maHoSoVuViec LIKE :prefixPattern ESCAPE '|'
         UNION ALL
         SELECT 'code' AS kind, CONVERT(maHoSoVuViec USING utf8mb4) COLLATE utf8mb4_unicode_ci AS val
         FROM \`${donKhTable}\`
         WHERE maHoSoVuViec IS NOT NULL AND maHoSoVuViec LIKE :prefixPattern ESCAPE '|'
         UNION ALL
         SELECT 'code' AS kind, CONVERT(maHoSoTTHC USING utf8mb4) COLLATE utf8mb4_unicode_ci AS val
         FROM \`${donGhTable}\`
         WHERE maHoSoTTHC IS NOT NULL AND maHoSoTTHC LIKE :prefixPattern ESCAPE '|'`,
        {
            replacements: { idKhachHang: idKhachHang || 0, prefixPattern },
            type: Sequelize.QueryTypes.SELECT,
            transaction,
        }
    );

    let totalCount = 0;
    let maxExistingSuffix = 0;
    const existingCodesUpper = new Set(txState?.reservedCaseCodes || []);

    for (const row of rows) {
        if (row.kind === "count") {
            const n = Number.parseInt(String(row.val || "0"), 10);
            if (Number.isFinite(n)) totalCount = n;
            continue;
        }
        if (row.kind === "code" && row.val) {
            const code = String(row.val).trim();
            if (!code) continue;
            const upperCode = code.toUpperCase();
            existingCodesUpper.add(upperCode);
            if (upperCode.startsWith(prefixUpper)) {
                const suffix = code.slice(prefix.length);
                if (/^\d+$/.test(suffix)) {
                    const num = Number.parseInt(suffix, 10);
                    if (Number.isFinite(num) && num > maxExistingSuffix) maxExistingSuffix = num;
                }
            }
        }
    }

    for (const reserved of existingCodesUpper) {
        if (reserved.startsWith(prefixUpper)) {
            const suffix = reserved.slice(prefix.length);
            if (/^\d+$/.test(suffix)) {
                const num = Number.parseInt(suffix, 10);
                if (Number.isFinite(num) && num > maxExistingSuffix) maxExistingSuffix = num;
            }
        }
    }

    let nextNumber = Math.max(totalCount, maxExistingSuffix) + 1;
    let generated = null;
    while (!generated) {
        const candidate = `${cleanMaKH}-${String(nextNumber).padStart(5, "0")}`;
        nextNumber += 1;
        if (!existingCodesUpper.has(candidate.toUpperCase())) {
            generated = candidate;
        }
    }

    if (reserve && txState) {
        txState.reservedCaseCodes.add(generated.toUpperCase());
    }

    return { maHoSoVuViec: generated, source: "GENERATED" };
};

const isSoGUQTaken = async (soGUQ, { context = null, txState = null, transaction = null } = {}) => {
    const clean = cleanStr(soGUQ);
    if (!clean) return true;
    const upper = clean.toUpperCase();
    if (txState?.reservedSoGUQ?.has(upper)) return true;
    if (context?.guqsPreloaded && context?.allSoGUQUpper) {
        return context.allSoGUQUpper.has(upper);
    }
    const existing = await GiayUyQuyen.findOne({
        where: { soGUQ: clean },
        attributes: ["id"],
        raw: true,
        transaction,
    });
    return Boolean(existing);
};

const allocateUniqueSoGUQ = async ({
    maKhachHang,
    soDon,
    explicitSoGUQ = null,
    context = null,
    txState = null,
    transaction = null,
}) => {
    const custom = cleanStr(explicitSoGUQ);
    if (custom) {
        const taken = await isSoGUQTaken(custom, { context, txState, transaction });
        if (!taken) return custom;
    }

    const cleanMaKH = cleanStr(maKhachHang) || "KH";
    const base1 = `${cleanMaKH}-POA`;
    if (!(await isSoGUQTaken(base1, { context, txState, transaction }))) {
        return base1;
    }

    const cleanDon = cleanStr(soDon)?.replace(/\s+/g, "") || "IMP";
    const base2 = `${cleanMaKH}-POA-${cleanDon}`;
    if (!(await isSoGUQTaken(base2, { context, txState, transaction }))) {
        return base2;
    }

    let seq = 2;
    while (seq < 1000) {
        const cand = `${base2}-${seq}`;
        if (!(await isSoGUQTaken(cand, { context, txState, transaction }))) {
            return cand;
        }
        seq += 1;
    }
    return `${base2}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
};

const buildGUQAutoNote = ({ soDon, trangThaiBanGocGUQ, hanNopBanGocGUQ }) => {
    const donLabel = cleanStr(soDon) || "(chưa có số đơn)";
    if (trangThaiBanGocGUQ === "BAN_SAO_NOP_GOC_SAU") {
        const hanFmt = cleanDate(hanNopBanGocGUQ) ? dayjs(cleanDate(hanNopBanGocGUQ)).format("DD/MM/YYYY") : null;
        return hanFmt
            ? `Tạo tự động từ Import đơn ${donLabel} — Bản sao, hạn nộp bản gốc ${hanFmt} — chờ bổ sung bản scan & ngày ký`
            : `Tạo tự động từ Import đơn ${donLabel} — Bản sao, nộp bản gốc sau — chờ bổ sung bản scan & ngày ký`;
    }
    if (GUQ_OTHER_APP_STATUSES.has(trangThaiBanGocGUQ)) {
        return `Tạo tự động từ Import đơn ${donLabel} — Bản gốc theo đơn khác — chờ bổ sung bản scan & ngày ký`;
    }
    return `Tạo tự động từ Import đơn ${donLabel} — Bản gốc kèm theo đơn — chờ bổ sung bản scan`;
};

/**
 * Trụ cột 3: Phân tích liên kết / tạo Giấy ủy quyền (chỉ đọc cho Preview & Apply).
 */
export const analyzeGUQResolution = async ({
    nguonDuLieu,
    payload = {},
    soDon = null,
    resolvedKh = null, // { id, maKhachHang }
    guqNorm = null,
    context = null,
    txState = null,
    transaction = null,
} = {}) => {
    const explicitIdGUQ = cleanInt(payload?.idGUQ);
    if (explicitIdGUQ) {
        const guq = await GiayUyQuyen.findByPk(explicitIdGUQ, { raw: true, transaction });
        if (!guq) {
            return {
                guqStatus: "INVALID_EXPLICIT_GUQ",
                matchedGUQ: null,
                proposedGUQ: null,
                hasConflict: true,
                errorMessage: "Giấy ủy quyền tham chiếu không tồn tại trong hệ thống.",
            };
        }
        return {
            guqStatus: "LINKED_EXISTING",
            matchedGUQ: {
                id: guq.id,
                soGUQ: guq.soGUQ,
                loaiGUQ: guq.loaiGUQ ?? null,
                soDonGoc: guq.soDonGoc ?? null,
            },
            proposedGUQ: null,
            hasConflict: false,
        };
    }

    const trangThaiGUQ = cleanStr(guqNorm?.trangThaiBanGocGUQ ?? payload?.trangThaiBanGocGUQ);

    // Tầng 1: Tự liên kết GUQ đã có của khách hàng hiện hữu
    if (resolvedKh?.id) {
        let khGuqs = context?.guqsByKhId?.get(Number(resolvedKh.id));
        if (!khGuqs && context?.guqsPreloaded) {
            khGuqs = [];
        } else if (!khGuqs) {
            khGuqs = await GiayUyQuyen.findAll({
                where: { idKhachHang: resolvedKh.id },
                order: [["ngayUyQuyen", "DESC"], ["id", "DESC"]],
                raw: true,
                transaction,
            });
            if (context?.guqsByKhId) context.guqsByKhId.set(Number(resolvedKh.id), khGuqs);
        }

        // Ưu tiên 1: Nếu nộp theo đơn gốc khác và có soDonGoc
        const candidateSoDonGoc = cleanStr(payload?.soDonGoc ?? guqNorm?.maUyQuyen ?? payload?.maUyQuyen);
        if (GUQ_OTHER_APP_STATUSES.has(trangThaiGUQ) && candidateSoDonGoc) {
            const normTarget = normalizeSoDon(candidateSoDonGoc);
            const matchedBySoDon = khGuqs.find(
                (g) => normalizeSoDon(g.soDonGoc) && normalizeSoDon(g.soDonGoc) === normTarget
            );
            if (matchedBySoDon) {
                return {
                    guqStatus: "LINKED_EXISTING",
                    matchedGUQ: {
                        id: matchedBySoDon.id,
                        soGUQ: matchedBySoDon.soGUQ,
                        loaiGUQ: matchedBySoDon.loaiGUQ ?? null,
                        soDonGoc: matchedBySoDon.soDonGoc ?? null,
                    },
                    proposedGUQ: null,
                    hasConflict: false,
                };
            }
        }

        // Ưu tiên 2: GUQ chung còn hiệu lực tại VN (loaiGUQ = 1)
        const today = dayjs().format("YYYY-MM-DD");
        const matchedGeneral = khGuqs.find((g) => {
            if (Number(g.loaiGUQ) !== 1) return false;
            const qg = cleanStr(g.maQuocGia);
            if (qg && qg.toUpperCase() !== "VN") return false;
            const exp = cleanDate(g.ngayHetHan);
            if (exp && exp < today) return false;
            return true;
        });

        if (matchedGeneral) {
            return {
                guqStatus: "LINKED_EXISTING",
                matchedGUQ: {
                    id: matchedGeneral.id,
                    soGUQ: matchedGeneral.soGUQ,
                    loaiGUQ: matchedGeneral.loaiGUQ ?? null,
                    soDonGoc: matchedGeneral.soDonGoc ?? null,
                },
                proposedGUQ: null,
                hasConflict: false,
            };
        }
    }

    // Tầng 2: Chỉ tự tạo GUQ theo vụ việc (loaiGUQ = 2) cho nguồn IMP-04 khi tờ khai xác nhận có nộp GUQ
    const canAutoCreate =
        isImp04Source(nguonDuLieu) &&
        Boolean(resolvedKh?.maKhachHang) &&
        parseBool(payload?.autoCreateGUQIfMissing, true) &&
        GUQ_CREATE_STATUSES.has(trangThaiGUQ);

    if (canAutoCreate) {
        const cleanSoDon = cleanStr(soDon ?? payload?.soDon);
        const soGUQ = await allocateUniqueSoGUQ({
            maKhachHang: resolvedKh.maKhachHang,
            soDon: cleanSoDon,
            explicitSoGUQ: payload?.soGUQ,
            context,
            txState,
            transaction,
        });

        return {
            guqStatus: "WILL_CREATE_NEW",
            matchedGUQ: null,
            proposedGUQ: {
                soGUQ,
                loaiGUQ: 2,
                soDonGoc: cleanSoDon,
                trangThaiBanGocGUQ: trangThaiGUQ,
            },
            hasConflict: false,
        };
    }

    return {
        guqStatus: "NOT_APPLICABLE",
        matchedGUQ: null,
        proposedGUQ: null,
        hasConflict: false,
    };
};

/**
 * Thực thi liên kết / khởi tạo GiayUyQuyen trong transaction khi Apply (chỉ tạo mới cho IMP-04).
 */
export const resolveOrCreateGUQForApply = async ({
    nguonDuLieu,
    payload = {},
    soDon = null,
    resolvedKh = null, // { id, maKhachHang }
    guqNorm = null,
    actor = "SYSTEM",
    txState = null,
    transaction = null,
} = {}) => {
    const analysis = await analyzeGUQResolution({
        nguonDuLieu,
        payload,
        soDon,
        resolvedKh,
        guqNorm,
        txState,
        transaction,
    });

    if (analysis.hasConflict) {
        throw new BusinessValidationError(analysis.errorMessage || "Giấy ủy quyền không hợp lệ.", 400);
    }

    if (analysis.guqStatus === "LINKED_EXISTING" && analysis.matchedGUQ) {
        return {
            idGUQ: analysis.matchedGUQ.id,
            soGUQ: analysis.matchedGUQ.soGUQ,
            guqAction: "LINKED_EXISTING",
            analysis,
        };
    }

    if (
        analysis.guqStatus === "WILL_CREATE_NEW" &&
        analysis.proposedGUQ &&
        isImp04Source(nguonDuLieu) &&
        resolvedKh?.id
    ) {
        const cleanSoDon = analysis.proposedGUQ.soDonGoc || cleanStr(soDon ?? payload?.soDon);
        const soGUQ = analysis.proposedGUQ.soGUQ;
        const trangThaiBanGocGUQ = analysis.proposedGUQ.trangThaiBanGocGUQ;

        const createdGuq = await GiayUyQuyen.create(
            {
                soGUQ,
                idKhachHang: resolvedKh.id,
                idDoiTac: cleanInt(payload?.idDoiTac),
                maQuocGia: "VN",
                loaiGUQ: 2,
                soDonGoc: cleanSoDon,
                ngayUyQuyen: cleanDate(payload?.ngayUyQuyen),
                ngayHetHan: cleanDate(payload?.ngayHetHanGUQ),
                ghiChu: buildGUQAutoNote({
                    soDon: cleanSoDon,
                    trangThaiBanGocGUQ,
                    hanNopBanGocGUQ: guqNorm?.hanNopBanGocGUQ ?? payload?.hanNopBanGocGUQ,
                }),
                maNhanSuCapNhap: actor,
            },
            { transaction }
        );

        await AuditLog.create(
            {
                tableName: "GiayUyQuyen",
                recordId: String(createdGuq.id),
                action: "CREATE",
                oldData: null,
                newData: createdGuq.toJSON(),
                changedBy: actor,
            },
            { transaction }
        );

        if (txState) {
            txState.reservedSoGUQ.add(soGUQ.toUpperCase());
            txState.createdGuqIds.add(createdGuq.id);
        }

        return {
            idGUQ: createdGuq.id,
            soGUQ: createdGuq.soGUQ,
            guqAction: "CREATED_NEW",
            analysis,
        };
    }

    return {
        idGUQ: null,
        soGUQ: null,
        guqAction: null,
        analysis,
    };
};

/**
 * Trụ cột 4: Tạo resolutionPreview (chỉ đọc) gắn vào currentDbSnapshotJson ở bước Đối chiếu & Review.
 */
export const buildResolutionPreview = async ({
    nguonDuLieu,
    payload = {},
    matchedDon = null,
    guqNorm = null,
    context = null,
    previewState = null,
    transaction = null,
} = {}) => {
    let cust;
    if (matchedDon?.idKhachHang) {
        const existingKh = await findCustomerById(matchedDon.idKhachHang, { context, transaction });
        cust = existingKh
            ? {
                  customerStatus: "MATCHED_EXISTING",
                  customerMatchBy: "EXISTING_DON",
                  matchedCustomer: {
                      id: existingKh.id,
                      maKhachHang: existingKh.maKhachHang,
                      tenKhachHang: existingKh.tenKhachHang,
                      maSoThue: existingKh.maSoThue || null,
                  },
                  proposedCustomer: null,
                  hasConflict: false,
                  warnings: [],
              }
            : await analyzeCustomerResolution({ nguonDuLieu, payload, context, transaction });
    } else {
        cust = await analyzeCustomerResolution({
            nguonDuLieu,
            payload,
            context,
            transaction,
        });
    }

    const effectiveKh = cust.matchedCustomer
        ? { id: cust.matchedCustomer.id, maKhachHang: cust.matchedCustomer.maKhachHang }
        : cust.proposedCustomer
        ? { id: null, maKhachHang: cust.proposedCustomer.maKhachHang }
        : null;

    let proposedMaHoSoVuViec = null;
    if (isImp04Source(nguonDuLieu)) {
        const caseRes = await resolveOrGenerateCaseCode({
            maKhachHang: effectiveKh?.maKhachHang || null,
            idKhachHang: effectiveKh?.id || null,
            explicitMaHoSo: payload?.maHoSoVuViec || payload?.maHoSo,
            maThamChieuToKhai: payload?.maThamChieuToKhai,
            existingDon: matchedDon,
            context,
            txState: previewState,
            reserve: Boolean(previewState),
            transaction,
        });
        proposedMaHoSoVuViec = caseRes.maHoSoVuViec;
    } else if (matchedDon) {
        proposedMaHoSoVuViec = cleanStr(matchedDon.maHoSoVuViec || matchedDon.maHoSo);
    }

    const guqRes = await analyzeGUQResolution({
        nguonDuLieu,
        payload,
        soDon: payload?.soDon || matchedDon?.soDon,
        resolvedKh: effectiveKh,
        guqNorm,
        context,
        transaction,
    });

    const previewWarnings = [...(cust.warnings || [])];
    if (guqRes.errorMessage) previewWarnings.push(guqRes.errorMessage);

    return {
        customerStatus: cust.customerStatus,
        customerMatchBy: cust.customerMatchBy,
        matchedCustomer: cust.matchedCustomer,
        proposedCustomer: cust.proposedCustomer,
        candidateCustomers: Array.isArray(cust.candidateCustomers) ? cust.candidateCustomers : [],
        proposedMaHoSoVuViec,
        guqStatus: guqRes.guqStatus,
        matchedGUQ: guqRes.matchedGUQ,
        proposedGUQ: guqRes.proposedGUQ,
        warnings: [...new Set(previewWarnings.filter(Boolean))],
        hasConflict: Boolean(cust.hasConflict || guqRes.hasConflict),
    };
};
