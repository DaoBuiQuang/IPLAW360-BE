import dayjs from "dayjs";

const isEmptyDate = (val) => {
    if (val === null || val === undefined) return true;
    if (typeof val === "string" && val.trim() === "") return true;
    return false;
};

/**
 * Tính ngày hết hạn bằng = ngayNopDon + 10 năm (YYYY-MM-DD)
 */
export const computeNgayHetHanBang = (ngayNopDon) => {
    if (isEmptyDate(ngayNopDon)) return null;
    const parsed = dayjs(ngayNopDon);
    if (!parsed.isValid()) return null;
    return parsed.add(10, "year").format("YYYY-MM-DD");
};

/**
 * Tính hạn gia hạn = ngayNopDon + 9.5 năm (9 năm 6 tháng) (YYYY-MM-DD)
 */
export const computeHanGiaHan = (ngayNopDon) => {
    if (isEmptyDate(ngayNopDon)) return null;
    const parsed = dayjs(ngayNopDon);
    if (!parsed.isValid()) return null;
    return parsed.add(9, "year").add(6, "month").format("YYYY-MM-DD");
};

/**
 * Tính hạn nộp tuyên thệ = (ngayGhiNhanTuyenThe || ngayCapBang) + 5 năm (YYYY-MM-DD)
 */
export const computeHanNopTuyenThe = (baseDate) => {
    if (isEmptyDate(baseDate)) return null;
    const parsed = dayjs(baseDate);
    if (!parsed.isValid()) return null;
    return parsed.add(5, "year").format("YYYY-MM-DD");
};

/**
 * Chuẩn hóa ngayHetHanBang và hanGiaHan trước khi lưu vào DB:
 * - Nếu ngayHetHanBang trống mà có ngayNopDon -> tự động tính ngayNopDon + 10 năm
 * - Nếu hanGiaHan trống mà có ngayNopDon -> tự động tính ngayNopDon + 9.5 năm
 */
export const resolveGCNDatesForSave = ({ ngayNopDon, ngayHetHanBang, hanGiaHan } = {}) => {
    const resolvedNgayHetHanBang = isEmptyDate(ngayHetHanBang)
        ? computeNgayHetHanBang(ngayNopDon)
        : ngayHetHanBang;

    const resolvedHanGiaHan = isEmptyDate(hanGiaHan)
        ? computeHanGiaHan(ngayNopDon)
        : hanGiaHan;

    return {
        ngayHetHanBang: resolvedNgayHetHanBang || null,
        hanGiaHan: resolvedHanGiaHan || null,
    };
};

/**
 * Fallback khi đọc dữ liệu GCN_NH trả ra API:
 * - Nếu ngayHetHanBang đang null/trống mà có ngayNopDon -> fallback ngayNopDon + 10 năm
 */
export const resolveNgayHetHanBangForRead = (ngayHetHanBang, ngayNopDon) => {
    if (!isEmptyDate(ngayHetHanBang)) return ngayHetHanBang;
    return computeNgayHetHanBang(ngayNopDon);
};

export const resolveHanGiaHanForRead = (hanGiaHan, ngayNopDon) => {
    if (!isEmptyDate(hanGiaHan)) return hanGiaHan;
    return computeHanGiaHan(ngayNopDon);
};

/**
 * Chuẩn hóa hạn nộp tuyên thệ (Campuchia) trước khi lưu:
 * - KHÔNG tự động ghi đè +5 năm khi người dùng để trống hoặc nhập tay.
 * - Chỉ gợi ý tính +5 năm khi có cờ autoSuggestHanNopTuyenThe === true và hanNopTuyenThe đang trống.
 */
export const resolveHanNopTuyenTheForSave = ({
    hanNopTuyenThe,
    autoSuggestHanNopTuyenThe = false,
    baseDate = null,
} = {}) => {
    if (!isEmptyDate(hanNopTuyenThe)) {
        return hanNopTuyenThe;
    }
    if (autoSuggestHanNopTuyenThe === true) {
        return computeHanNopTuyenThe(baseDate);
    }
    return null;
};

/**
 * Tính ngày hết hạn mới & hạn gia hạn mới theo chuẩn Luật SHTT VN:
 * - ngayHetHanMoi: ưu tiên customNgayHetHanMoi; nếu trống thì (currentNgayHetHanBang || ngayNopDon + 10 năm) + 10 năm
 * - hanGiaHanMoi: ưu tiên customHanGiaHanMoi; nếu trống thì ngayHetHanMoi - 6 tháng
 */
export const computeRenewalDates = ({
    currentNgayHetHanBang,
    ngayNopDon,
    customNgayHetHanMoi,
    customHanGiaHanMoi,
} = {}) => {
    let ngayHetHanMoi = !isEmptyDate(customNgayHetHanMoi) ? customNgayHetHanMoi : null;

    if (!ngayHetHanMoi) {
        const baseHetHan = !isEmptyDate(currentNgayHetHanBang)
            ? currentNgayHetHanBang
            : computeNgayHetHanBang(ngayNopDon);
        if (baseHetHan && dayjs(baseHetHan).isValid()) {
            ngayHetHanMoi = dayjs(baseHetHan).add(10, "year").format("YYYY-MM-DD");
        }
    }

    let hanGiaHanMoi = !isEmptyDate(customHanGiaHanMoi) ? customHanGiaHanMoi : null;
    if (!hanGiaHanMoi && ngayHetHanMoi && dayjs(ngayHetHanMoi).isValid()) {
        hanGiaHanMoi = dayjs(ngayHetHanMoi).subtract(6, "month").format("YYYY-MM-DD");
    }

    return {
        ngayHetHanMoi: ngayHetHanMoi || null,
        hanGiaHanMoi: hanGiaHanMoi || null,
    };
};


