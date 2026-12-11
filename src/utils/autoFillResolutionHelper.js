import crypto from "crypto";
import dayjs from "dayjs";
import { Op, Sequelize } from "sequelize";
import { AuditLog } from "../models/auditLogModel.js";
import { DonDangKy } from "../models/donDangKyModel.js";
import { DonGiaHan_NH_VN } from "../models/VN_GiaHan_NH/donGiaHanNH_VNModel.js";
import { GiayUyQuyen } from "../models/GiayUyQuyenModel.js";
import { DonDangKyNhanHieu_KH } from "../models/KH/donDangKyNhanHieu_KHModel.js";
import { KhachHangCuoi } from "../models/khanhHangCuoiModel.js";
import { QuocGia } from "../models/quocGiaModel.js";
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

/**
 * Chuẩn hóa tên doanh nghiệp/cá nhân (bỏ dấu, bỏ dấu câu, quy đổi viết tắt pháp lý).
 */
export const normalizeCompanyName = (name) => {
    const raw = cleanStr(name);
    if (!raw) return "";

    let norm = removeVietnameseTones(raw.normalize("NFC"))
        .toLowerCase()
        .replace(/[.,()\[\]"'`~!?/\\_-]+/g, " ")
        .replace(/\s+/g, " ")
        .trim();

    norm = norm
        .replace(/\b(cong ty|cty)\s+cp\b/g, "cong ty co phan")
        .replace(/\b(cong ty|cty)\s+tnhh\b/g, "cong ty trach nhiem huu han")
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
            /^(?:tong\s+cong\s+ty|tap\s+doan|cong\s+ty\s+co\s+phan|cong\s+ty\s+trach\s+nhiem\s+huu\s+han|cong\s+ty\s+tu\s+nhan|cong\s+ty|doanh\s+nghiep\s+tu\s+nhan|ho\s+kinh\s+doanh)\s+/i,
            ""
        )
        .trim();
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

    const idKhachHang = cleanInt(payload?.idKhachHang ?? chuDonInput.idKhachHang ?? primaryDongChuDon.idKhachHang);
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

/**
 * Tải sẵn dữ liệu CRM & GUQ cho cả lô để tránh N+1 query khi đối chiếu 100-500 dòng.
 */
export const buildBatchResolutionContext = async (itemsInput = [], { transaction = null } = {}) => {
    const ids = new Set();
    const codes = new Set();
    const msts = new Set();

    for (const rawItem of itemsInput || []) {
        const raw = rawItem && typeof rawItem === "object" ? rawItem : {};
        const payload =
            raw.normalizedPayloadJson && typeof raw.normalizedPayloadJson === "object"
                ? raw.normalizedPayloadJson
                : raw;
        const incoming = extractIncomingCustomerData(payload);
        if (incoming.idKhachHang) ids.add(incoming.idKhachHang);
        if (incoming.maKhachHang) codes.add(incoming.maKhachHang.toUpperCase());
        const refPrefix = extractCustomerPrefixFromRef(raw.maThamChieuToKhai ?? payload.maThamChieuToKhai);
        if (refPrefix) codes.add(refPrefix.toUpperCase());
        if (incoming.maSoThueNormalized) msts.add(incoming.maSoThueNormalized);
        if (incoming.maSoThue) msts.add(incoming.maSoThue);
    }

    const byId = new Map();
    const byCodeAll = new Map(); // bao gồm cả daXoa = true để tránh trùng mã lịch sử
    const byCodeActive = new Map();
    const byMstActive = new Map();

    const orConds = [];
    if (ids.size > 0) orConds.push({ id: { [Op.in]: [...ids] } });
    if (codes.size > 0) orConds.push({ maKhachHang: { [Op.in]: [...codes] } });
    if (msts.size > 0) {
        orConds.push({ maSoThue: { [Op.in]: [...msts] } });
        orConds.push(
            Sequelize.where(
                Sequelize.fn("REPLACE", Sequelize.fn("REPLACE", Sequelize.fn("TRIM", Sequelize.col("maSoThue")), "-", ""), " ", ""),
                { [Op.in]: [...msts] }
            )
        );
    }

    if (orConds.length > 0) {
        const khRows = await KhachHangCuoi.findAll({
            where: { [Op.or]: orConds },
            attributes: ["id", "maKhachHang", "tenVietTatKH", "tenKhachHang", "diaChi", "maSoThue", "email", "sdt", "maQuocGia", "maQuocTich", "loaiKhachHang", "daXoa"],
            raw: true,
            transaction,
        });
        for (const kh of khRows) {
            const codeKey = cleanStr(kh.maKhachHang)?.toUpperCase();
            if (codeKey) byCodeAll.set(codeKey, kh);
            if (!kh.daXoa) {
                byId.set(Number(kh.id), kh);
                if (codeKey) byCodeActive.set(codeKey, kh);
                const normMst = normalizeTaxCode(kh.maSoThue);
                if (normMst && !byMstActive.has(normMst)) {
                    byMstActive.set(normMst, kh);
                }
            }
        }
    }

    const guqsByKhId = new Map();
    const activeKhIds = [...byId.keys()];
    if (activeKhIds.length > 0) {
        const guqRows = await GiayUyQuyen.findAll({
            where: { idKhachHang: { [Op.in]: activeKhIds } },
            order: [["ngayUyQuyen", "DESC"], ["id", "DESC"]],
            raw: true,
            transaction,
        });
        for (const g of guqRows) {
            const k = Number(g.idKhachHang);
            if (!guqsByKhId.has(k)) guqsByKhId.set(k, []);
            guqsByKhId.get(k).push(g);
        }
    }

    return {
        byId,
        byCodeAll,
        byCodeActive,
        byMstActive,
        guqsByKhId,
    };
};

const findCustomerById = async (idKhachHang, { context, transaction }) => {
    const cleanId = cleanInt(idKhachHang);
    if (!cleanId) return null;
    if (context?.byId?.has(cleanId)) return context.byId.get(cleanId);
    const kh = await KhachHangCuoi.findOne({ where: { id: cleanId, daXoa: false }, raw: true, transaction });
    if (kh && context?.byId) context.byId.set(cleanId, kh);
    return kh || null;
};

const findCustomerByMst = async (normMst, { context, transaction }) => {
    if (!normMst) return null;
    if (context?.byMstActive?.has(normMst)) return context.byMstActive.get(normMst);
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

    const where = includeDeleted ? { maKhachHang: cleanCode } : { maKhachHang: cleanCode, daXoa: false };
    const kh = await KhachHangCuoi.findOne({ where, raw: true, transaction });
    if (kh) {
        if (context?.byCodeAll) context.byCodeAll.set(cleanCode, kh);
        if (!kh.daXoa && context?.byCodeActive) context.byCodeActive.set(cleanCode, kh);
    }
    return kh || null;
};

const findActiveCustomersByName = async (fullName, { transaction }) => {
    const targetNorm = normalizeCompanyName(fullName);
    if (!targetNorm || targetNorm.length < 3) return [];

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
    const codeRegex = new RegExp(`^${letter}(\\d+)$`, "i");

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
                hasConflict: true,
                errorMessage: `Khách hàng/Chủ đơn tham chiếu (id=${incoming.idKhachHang}) không tồn tại hoặc đã bị xóa.`,
                warnings: [`Khách hàng tham chiếu (id=${incoming.idKhachHang}) không tồn tại hoặc đã bị xóa.`],
            };
        }
        return {
            customerStatus: "MATCHED_EXISTING",
            customerMatchBy: "ID",
            matchedCustomer: {
                id: kh.id,
                maKhachHang: kh.maKhachHang,
                tenKhachHang: kh.tenKhachHang,
                maSoThue: kh.maSoThue || null,
            },
            proposedCustomer: null,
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
                    hasConflict: false,
                    warnings,
                };
            }

            const conflictMsg = `Tiền tố mã khách hàng '${codeCandidate}' đang thuộc về '${khByCode.tenKhachHang}' trên CRM nhưng chủ đơn trên tờ khai là '${
                incoming.tenKhachHang || "(trống)"
            }' (MST: ${incoming.maSoThue || "trống"}). Vui lòng chọn đúng khách hàng CRM hoặc tắt dùng tiền tố để sinh mã mới.`;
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
                hasConflict: true,
                errorMessage: conflictMsg,
                warnings: [conflictMsg],
            };
        }
    }

    // 4. Tên khách hàng chuẩn hóa
    if (incoming.tenKhachHang) {
        const nameMatches = await findActiveCustomersByName(incoming.tenKhachHang, { transaction });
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
                hasConflict: false,
                warnings,
            };
        }
        if (nameMatches.length > 1) {
            const multiMsg = `Tìm thấy ${nameMatches.length} khách hàng cùng tên "${incoming.tenKhachHang}" trong CRM (${nameMatches
                .map((m) => m.maKhachHang)
                .join(", ")}). Vui lòng chọn chính xác idKhachHang ở bước Review.`;
            return {
                customerStatus: "CONFLICT_MULTIPLE_NAME",
                customerMatchBy: null,
                matchedCustomer: null,
                proposedCustomer: null,
                hasConflict: true,
                errorMessage: multiMsg,
                warnings: [multiMsg],
            };
        }
    }

    // 5. Không khớp -> Chỉ tự tạo mới cho nguồn IMP-04
    const createNewEnabled = isImp04Source(nguonDuLieu) && parseBool(payload?.createNewCustomerIfMissing, true);
    if (createNewEnabled && incoming.tenKhachHang) {
        const shortName = incoming.tenVietTatKH || buildShortCompanyName(incoming.tenKhachHang);
        const alloc = await allocateCustomerCode({
            preferredCode: codeCandidate,
            tenVietTatKH: shortName,
            tenKhachHang: incoming.tenKhachHang,
            context,
            txState,
            transaction,
        });
        if (alloc.prefixTakenReason) {
            warnings.push(alloc.prefixTakenReason);
        }
        return {
            customerStatus: "WILL_CREATE_NEW",
            customerMatchBy: null,
            matchedCustomer: null,
            proposedCustomer: {
                maKhachHang: alloc.maKhachHang,
                tenKhachHang: incoming.tenKhachHang.slice(0, 500),
                tenVietTatKH: shortName || alloc.maKhachHang,
                maSoThue: incoming.maSoThue || null,
                fromRefPrefix: alloc.fromRefPrefix,
            },
            hasConflict: false,
            warnings,
        };
    }

    return {
        customerStatus: "SKIPPED_NO_INFO",
        customerMatchBy: null,
        matchedCustomer: null,
        proposedCustomer: null,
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
    txState = null,
    transaction = null,
} = {}) => {
    const analysis = await analyzeCustomerResolution({
        nguonDuLieu,
        payload,
        txState,
        transaction,
    });

    if (analysis.hasConflict) {
        throw new BusinessValidationError(
            analysis.errorMessage || "Phát hiện xung đột thông tin khách hàng, vui lòng xử lý ở bước Review trước khi áp dụng.",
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
                (allowFillEmpty || ["ID", "MA_KHACH_HANG", "MA_THAM_CHIEU_PREFIX"].includes(analysis.customerMatchBy))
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
        const candidateMaQG = incoming.maQuocGia || "VN";
        const qgRow = candidateMaQG
            ? await QuocGia.findOne({ where: { maQuocGia: candidateMaQG }, attributes: ["maQuocGia"], transaction })
            : null;

        let loaiKH = incoming.loaiKhachHang ? incoming.loaiKhachHang.toUpperCase() : null;
        if (loaiKH && !["TO_CHUC", "CA_NHAN"].includes(loaiKH)) {
            loaiKH = loaiKH.includes("TO_CHUC") ? "TO_CHUC" : loaiKH.includes("CA_NHAN") ? "CA_NHAN" : incoming.loaiKhachHang;
        }

        const maKhachHang = analysis.proposedCustomer.maKhachHang;
        const ghiChuParts = [`Tạo tự động từ Import đơn ${soDon || "(chưa có số đơn)"}`];
        if (maBatch) ghiChuParts.push(`(lô ${maBatch})`);
        ghiChuParts.push("— cần bổ sung thông tin CRM");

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
    txState = null,
    reserve = false,
    transaction = null,
} = {}) => {
    // Không ghi đè nếu đơn đã có mã hồ sơ vụ việc
    const existingCase = cleanStr(existingDon?.maHoSoVuViec || existingDon?.maHoSo);
    if (existingCase) {
        return { maHoSoVuViec: existingCase, source: "EXISTING_DON" };
    }

    const cleanExplicit = cleanStr(explicitMaHoSo);
    if (cleanExplicit) {
        const upperExp = cleanExplicit.toUpperCase();
        const usedInTx = txState?.reservedCaseCodes?.has(upperExp);
        const existsInDb = existingDon ? false : await isCaseCodeExistsInDB(cleanExplicit, transaction);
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
        const inDb = await isCaseCodeExistsInDB(normalizedRef, transaction);
        if (!inTx && !inDb) {
            if (reserve && txState) txState.reservedCaseCodes.add(upperRef);
            return { maHoSoVuViec: normalizedRef, source: "MA_THAM_CHIEU" };
        }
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

const isSoGUQTaken = async (soGUQ, txState = null, transaction = null) => {
    const clean = cleanStr(soGUQ);
    if (!clean) return true;
    const upper = clean.toUpperCase();
    if (txState?.reservedSoGUQ?.has(upper)) return true;
    const existing = await GiayUyQuyen.findOne({
        where: { soGUQ: clean },
        attributes: ["id"],
        raw: true,
        transaction,
    });
    return Boolean(existing);
};

const allocateUniqueSoGUQ = async ({ maKhachHang, soDon, explicitSoGUQ = null, txState = null, transaction = null }) => {
    const custom = cleanStr(explicitSoGUQ);
    if (custom) {
        const taken = await isSoGUQTaken(custom, txState, transaction);
        if (!taken) return custom;
    }

    const cleanMaKH = cleanStr(maKhachHang) || "KH";
    const base1 = `${cleanMaKH}-POA`;
    if (!(await isSoGUQTaken(base1, txState, transaction))) {
        return base1;
    }

    const cleanDon = cleanStr(soDon)?.replace(/\s+/g, "") || "IMP";
    const base2 = `${cleanMaKH}-POA-${cleanDon}`;
    if (!(await isSoGUQTaken(base2, txState, transaction))) {
        return base2;
    }

    let seq = 2;
    while (seq < 1000) {
        const cand = `${base2}-${seq}`;
        if (!(await isSoGUQTaken(cand, txState, transaction))) {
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
                errorMessage: `Giấy ủy quyền tham chiếu (id=${explicitIdGUQ}) không tồn tại trong hệ thống.`,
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
        if (!khGuqs) {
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
    transaction = null,
} = {}) => {
    const cust = await analyzeCustomerResolution({
        nguonDuLieu,
        payload,
        context,
        transaction,
    });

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
            reserve: false,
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
        proposedMaHoSoVuViec,
        guqStatus: guqRes.guqStatus,
        matchedGUQ: guqRes.matchedGUQ,
        proposedGUQ: guqRes.proposedGUQ,
        warnings: [...new Set(previewWarnings.filter(Boolean))],
        hasConflict: Boolean(cust.hasConflict || guqRes.hasConflict),
    };
};
