import { fixMojibake } from "../../utils/fixEncoding.js";

export const VALID_HANH_DONG = new Set([
    "CHUA_XAC_DINH",
    "TAO_MOI",
    "CAP_NHAT_BO_SUNG",
    "GHI_DE_CO_CHON_LOC",
    "BO_QUA",
]);

export const VALID_ITEM_STATUS = new Set([
    "CHO_DUYET",
    "CAN_TRA_SOAT",
    "DA_DUYET",
    "DA_AP_DUNG",
    "TU_CHOI",
    "LOI",
]);

export const LOCKED_BATCH_STATUSES = new Set(["CHO_PHE_DUYET", "DA_AP_DUNG", "HOAN_TAT"]);
export const FINALIZED_BATCH_STATUSES = new Set(["DA_AP_DUNG", "HOAN_TAT"]);
export const APPLIED_BATCH_STATUSES_BLOCK_DELETE = new Set([
    "DA_AP_DUNG",
    "HOAN_TAT",
    "MOT_PHAN",
    "DA_AP_DUNG_MOT_PHAN",
    "AP_DUNG_MOT_PHAN",
]);

export const ACTIVE_DUPLICATE_CHECKSUM_STATUSES = [
    "MOI_TAO",
    "CHO_DOI_SOAT",
    "CHO_PHE_DUYET",
    "CHO_DUYET",
    "DA_AP_DUNG",
    "HOAN_TAT",
    "DA_AP_DUNG_MOT_PHAN",
    "AP_DUNG_MOT_PHAN",
];

export const BATCH_STATUS_LABELS_VI = {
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

export const formatBatchStatusVi = (status) =>
    BATCH_STATUS_LABELS_VI[String(status || "").toUpperCase()] || "Đang xử lý";

const GARBAGE_CELL_VALUES = new Set(["undefined", "null", "nan"]);

export const hasVal = (v) => v !== undefined && v !== null && String(v).replace(/\u00A0/g, " ").trim() !== "";

export const cleanStr = (v) => {
    if (v === undefined || v === null) return null;
    if (typeof v === "object") return null;
    const raw = String(v).replace(/\u00A0/g, " ").replace(/\r\n/g, "\n").trim();
    if (!raw || GARBAGE_CELL_VALUES.has(raw.toLowerCase())) return null;
    return fixMojibake(raw).trim() || null;
};

export const cleanInt = (v) => {
    if (!hasVal(v)) return null;
    const n = Number(v);
    return Number.isSafeInteger(n) ? n : null;
};

export const parseBool = (v, def = false) => {
    if (v === undefined || v === null || v === "") return def;
    return v === true || v === "true" || v === 1 || v === "1";
};

export const parseJsonSafe = (val) => {
    if (!val) return null;
    if (typeof val === "object") return val;
    try {
        return JSON.parse(val);
    } catch {
        return null;
    }
};

export const toEpochSeconds = (dt) => {
    if (!dt) return null;
    const ms = new Date(dt).getTime();
    return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
};

export const chunkList = (arr, size = 200) => {
    if (!Array.isArray(arr) || arr.length === 0) return [];
    const out = [];
    for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
    return out;
};

export const normalizeCodeKey = (val) => {
    const s = cleanStr(val);
    return s ? s.toUpperCase() : "";
};

export const normalizeLookupKey = (val) => {
    const s = cleanStr(val);
    if (!s) return "";
    return s
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/đ/g, "d")
        .replace(/Đ/g, "D")
        .replace(/\u00A0/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .toLowerCase();
};

export const normalizeComparableValue = (val) => {
    const s = cleanStr(val);
    if (!s) return "";
    return s.replace(/\s+/g, " ").trim().toLowerCase();
};

export const normalizeEmailList = (raw) => {
    const s = cleanStr(raw);
    if (!s) return null;
    const parts = s
        .split(/[;\r\n]+/)
        .map((p) => p.trim())
        .filter(Boolean);
    return parts.length > 0 ? parts.join("; ") : null;
};

const EMAIL_REGEX = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]{2,}$/;

export const validateEmailList = (raw) => {
    const normalized = normalizeEmailList(raw);
    if (!normalized) return { valid: true, value: null, invalidEmails: [] };
    const parts = normalized.split(";").map((p) => p.trim()).filter(Boolean);
    const invalidEmails = parts.filter((email) => !EMAIL_REGEX.test(email));
    return {
        valid: invalidEmails.length === 0,
        value: normalized,
        invalidEmails,
    };
};

export const sanitizeSelectedOverwriteFields = (rawList, allowedSet) => {
    if (!Array.isArray(rawList)) return [];
    const seen = new Set();
    const out = [];
    for (const item of rawList) {
        const key = cleanStr(item);
        if (!key || !allowedSet.has(key) || seen.has(key)) continue;
        seen.add(key);
        out.push(key);
    }
    return out;
};

/**
 * Xây dựng bảng tra cứu QuocGia O(1) hỗ trợ cả mã ("VN", "KH", "CN", "US/VN")
 * lẫn tên hiển thị ("Viet Nam(VN)", "Vietnam", "Việt Nam", "Cambodia", "Trung Quốc (China)", "China"...).
 */
export const buildQuocGiaLookup = (rows = []) => {
    const byCodeUpper = new Map();
    const byNameKey = new Map();

    const addAlias = (alias, code) => {
        const key = normalizeLookupKey(alias);
        if (key && !byNameKey.has(key)) {
            byNameKey.set(key, code);
        }
    };

    for (const row of rows || []) {
        const code = cleanStr(row?.maQuocGia);
        if (!code) continue;
        const codeUpper = code.toUpperCase();
        byCodeUpper.set(codeUpper, code);
        addAlias(code, code);

        const rawName = cleanStr(row?.tenQuocGia);
        if (rawName) {
            addAlias(rawName, code);
            // Bóc tên ngoài ngoặc và trong ngoặc (VD: "Trung Quốc (China)" -> "trung quoc" & "china", "Viet Nam(VN)" -> "viet nam" & "vn")
            const outsideParens = rawName.replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
            if (outsideParens) addAlias(outsideParens, code);
            const parenMatches = [...rawName.matchAll(/\(([^)]+)\)/g)];
            for (const m of parenMatches) {
                if (m[1]) addAlias(m[1], code);
            }
            // Bỏ khoảng trắng ("Viet Nam" -> "vietnam")
            const compactOutside = outsideParens.replace(/\s+/g, "");
            if (compactOutside && compactOutside.length >= 3) addAlias(compactOutside, code);
        }
    }

    // Alias phổ biến cho các nước hay gặp trong file Excel đối tác/khách hàng
    const commonAliases = [
        ["vietnam", "VN"],
        ["viet nam", "VN"],
        ["vn", "VN"],
        ["campuchia", "KH"],
        ["cambodia", "KH"],
        ["lao", "LA"],
        ["laos", "LA"],
        ["trung quoc", "CN"],
        ["china", "CN"],
        ["hoa ky", "US"],
        ["my", "US"],
        ["usa", "US"],
        ["united states", "US"],
        ["united states of america", "US"],
        ["nhat ban", "JP"],
        ["japan", "JP"],
        ["han quoc", "KR"],
        ["korea", "KR"],
        ["south korea", "KR"],
        ["thai lan", "TH"],
        ["thailand", "TH"],
        ["singapore", "SG"],
        ["malaysia", "MY"],
        ["indonesia", "ID"],
        ["philippines", "PH"],
        ["dai loan", "TW"],
        ["taiwan", "TW"],
        ["hong kong", "HK"],
        ["anh", "GB"],
        ["uk", "GB"],
        ["united kingdom", "GB"],
        ["phap", "FR"],
        ["france", "FR"],
        ["duc", "DE"],
        ["germany", "DE"],
        ["uc", "AU"],
        ["australia", "AU"],
    ];

    for (const [alias, candidateCode] of commonAliases) {
        const matched = byCodeUpper.get(candidateCode);
        if (matched) addAlias(alias, matched);
    }

    return { byCodeUpper, byNameKey };
};

export const resolveQuocGiaCode = (rawValue, lookup) => {
    const raw = cleanStr(rawValue);
    if (!raw) return null;
    const upper = raw.toUpperCase();
    if (lookup.byCodeUpper.has(upper)) return lookup.byCodeUpper.get(upper);

    const key = normalizeLookupKey(raw);
    if (lookup.byNameKey.has(key)) return lookup.byNameKey.get(key);

    // Thử bóc mã/tên trong ngoặc nếu file ghi kiểu "Việt Nam (VN)" hoặc "Cambodia (KH)"
    const parenMatches = [...raw.matchAll(/\(([^)]+)\)/g)];
    for (const m of parenMatches) {
        const inner = cleanStr(m[1]);
        if (!inner) continue;
        if (lookup.byCodeUpper.has(inner.toUpperCase())) return lookup.byCodeUpper.get(inner.toUpperCase());
        const innerKey = normalizeLookupKey(inner);
        if (lookup.byNameKey.has(innerKey)) return lookup.byNameKey.get(innerKey);
    }

    const outside = cleanStr(raw.replace(/\([^)]*\)/g, " "));
    if (outside) {
        const outKey = normalizeLookupKey(outside);
        if (lookup.byNameKey.has(outKey)) return lookup.byNameKey.get(outKey);
        const compactKey = outKey.replace(/\s+/g, "");
        if (lookup.byNameKey.has(compactKey)) return lookup.byNameKey.get(compactKey);
    }

    return null;
};

/**
 * Xây dựng diff chuẩn giữa bản ghi DB hiện tại và payload incoming.
 * - Tuyệt đối không đề xuất xóa trắng dữ liệu đang có trên DB khi ô file rỗng.
 * - Các trường tự sinh / tự điền mặc định không tạo VALUE_DIFF khi DB đã có giá trị.
 */
export const computeEntityFieldDiffs = ({
    dbRecord = null,
    incomingPayload = {},
    fieldDefs = [],
    autoGeneratedFields = new Set(),
    defaultAppliedFields = new Set(),
    selectedOverwriteFields = [],
}) => {
    if (!dbRecord) {
        return {
            fields: [],
            fillEmptyFields: [],
            valueDiffFields: [],
            hasChanges: false,
            selectedOverwriteFields: [],
        };
    }

    const fields = [];
    const fillEmptyFields = [];
    const valueDiffFields = [];
    const selectedSet = new Set(selectedOverwriteFields || []);

    for (const def of fieldDefs) {
        const { key, label } = def;
        const incRaw = incomingPayload?.[key];
        const incVal = typeof incRaw === "number" ? incRaw : cleanStr(incRaw);
        const curRaw = dbRecord?.[key];
        const curVal = typeof curRaw === "number" ? curRaw : cleanStr(curRaw);

        if (incVal === null || incVal === undefined || incVal === "") continue;

        const isAutoOrDefault = autoGeneratedFields.has(key) || defaultAppliedFields.has(key);

        if (curVal === null || curVal === undefined || curVal === "") {
            fillEmptyFields.push(key);
            fields.push({
                field: key,
                label,
                currentValue: null,
                incomingValue: incVal,
                kind: "FILL_EMPTY",
                selected: true,
            });
        } else if (normalizeComparableValue(curVal) !== normalizeComparableValue(incVal)) {
            if (isAutoOrDefault && !selectedSet.has(key)) {
                continue;
            }
            valueDiffFields.push(key);
            fields.push({
                field: key,
                label,
                currentValue: curVal,
                incomingValue: incVal,
                kind: "VALUE_DIFF",
                selected: selectedSet.has(key),
            });
        }
    }

    return {
        fields,
        fillEmptyFields,
        valueDiffFields,
        hasChanges: fillEmptyFields.length > 0 || valueDiffFields.length > 0,
        selectedOverwriteFields: [...selectedSet],
    };
};

export const createSystemImportError = (statusCode, message, code = null) => {
    const err = new Error(message);
    err.name = "SystemImportError";
    err.statusCode = statusCode;
    if (code) err.code = code;
    return err;
};
