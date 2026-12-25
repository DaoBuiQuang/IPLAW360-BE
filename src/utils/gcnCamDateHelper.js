import dayjs from "dayjs";

export const ALLOWED_KH_MARK_TYPES = [
    "CHU",
    "HINH",
    "KET_HOP",
    "NHAN",
    "BAO_BI",
    "BA_CHIEU",
    "ANH_TOAN_KY",
    "TO_HOP_MAU",
];

const isEmptyDate = (val) => {
    if (val === null || val === undefined) return true;
    if (typeof val === "string" && val.trim() === "") return true;
    return false;
};

const toDateString = (val) => {
    if (isEmptyDate(val)) return null;
    const parsed = dayjs(val);
    if (!parsed.isValid()) return null;
    return parsed.format("YYYY-MM-DD");
};

export const KH_ECERT_MANDATORY_DATE = "2025-09-30";

/**
 * Xác định hình thức văn bằng KH (false = Bản giấy, true = Bản điện tử):
 * - Nếu client chủ động truyền giá trị (true/false/1/0/'true'/'false'), tôn trọng tuyệt đối.
 * - Nếu không truyền và có fallbackValue (khi edit GCN đã tồn tại), giữ nguyên giá trị cũ.
 * - Mặc định khi tạo mới: ngayCapBang >= '2025-09-30' -> true, ngược lại -> false.
 */
export const resolveLaVanBangDienTuKH = (rawValue, ngayCapBang, fallbackValue = undefined) => {
    if (rawValue !== undefined && rawValue !== null && rawValue !== "") {
        return rawValue === true || rawValue === "true" || rawValue === 1 || rawValue === "1";
    }
    if (fallbackValue !== undefined) {
        return Boolean(fallbackValue);
    }
    const capStr = toDateString(ngayCapBang);
    return Boolean(capStr && capStr >= KH_ECERT_MANDATORY_DATE);
};

export const todayKH = () => {
    return new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
};

/**
 * 1. Hạn nộp bản gốc GUQ khi mới nộp bản quét = ngayNopDon + 1 tháng
 */
export const computeHanNopBanGocGUQ = (ngayNopDon) => {
    if (isEmptyDate(ngayNopDon)) return null;
    const parsed = dayjs(ngayNopDon);
    if (!parsed.isValid()) return null;
    return parsed.add(1, "month").format("YYYY-MM-DD");
};

/**
 * 1b. Hạn hoàn thành hồ sơ tài liệu bắt buộc đơn Campuchia = ngayNopDon + 2 tháng (theo lịch dương)
 */
export const computeHanHoanThanhTaiLieuKH = (ngayNopDon) => {
    if (isEmptyDate(ngayNopDon)) return null;
    const parsed = dayjs(ngayNopDon);
    if (!parsed.isValid()) return null;
    return parsed.add(2, "month").format("YYYY-MM-DD");
};

/**
 * 2a. Hạn nộp bản gốc tài liệu ưu tiên = ngayNopDon + 1 tháng
 */
export const computeHanNopBanGocUuTien = (ngayNopDon) => {
    if (isEmptyDate(ngayNopDon)) return null;
    const parsed = dayjs(ngayNopDon);
    if (!parsed.isValid()) return null;
    return parsed.add(1, "month").format("YYYY-MM-DD");
};

/**
 * 2b. Kiểm tra cửa sổ quyền ưu tiên Công ước Paris (6 tháng):
 * - ngayNopDon >= ngayUuTien
 * - ngayNopDon <= ngayUuTien + 6 months
 */
export const validatePriorityWindow = (ngayUuTien, ngayNopDon) => {
    const priorityStr = toDateString(ngayUuTien);
    const filingStr = toDateString(ngayNopDon);

    if (!priorityStr || !filingStr) {
        return {
            valid: true,
            maxNgayNopDon: priorityStr ? dayjs(priorityStr).add(6, "month").format("YYYY-MM-DD") : null,
            reason: null,
        };
    }

    const maxNgayNopDon = dayjs(priorityStr).add(6, "month").format("YYYY-MM-DD");

    if (filingStr < priorityStr) {
        return {
            valid: false,
            maxNgayNopDon,
            reason: `Ngày nộp đơn (${filingStr}) không thể sớm hơn ngày ưu tiên (${priorityStr}).`,
        };
    }

    if (filingStr > maxNgayNopDon) {
        return {
            valid: false,
            maxNgayNopDon,
            reason: `Đã quá thời hạn hưởng quyền ưu tiên 6 tháng (hạn chót nộp đơn: ${maxNgayNopDon}, ngày nộp thực tế: ${filingStr}).`,
        };
    }

    return {
        valid: true,
        maxNgayNopDon,
        reason: null,
    };
};

/**
 * 3a. Hạn trả lời từ chối tạm thời tại Campuchia:
 * - HINH_THUC_45_NGAY -> ngayNhanTB + 45 ngày
 * - NOI_DUNG_60_NGAY (mặc định) -> ngayNhanTB + 60 ngày
 */
export const computeHanTraLoiTuChoiKH = (ngayNhanTB, loaiThongBao = "NOI_DUNG_60_NGAY") => {
    if (isEmptyDate(ngayNhanTB)) return null;
    const parsed = dayjs(ngayNhanTB);
    if (!parsed.isValid()) return null;
    const days = String(loaiThongBao || "").trim() === "HINH_THUC_45_NGAY" ? 45 : 60;
    return parsed.add(days, "day").format("YYYY-MM-DD");
};

/**
 * 3b. Gia hạn trả lời từ chối tạm thời (không giới hạn số lần) = hanHienTai + soNgayGiaHan (mặc định 60 ngày)
 */
export const computeHanGiaHanTuChoiKH = (hanHienTai, soNgayGiaHan = 60) => {
    if (isEmptyDate(hanHienTai)) return null;
    const parsed = dayjs(hanHienTai);
    if (!parsed.isValid()) return null;
    const days = Number(soNgayGiaHan) > 0 ? Number(soNgayGiaHan) : 60;
    return parsed.add(days, "day").format("YYYY-MM-DD");
};

/**
 * 4. Hạn phản đối sau cấp bằng = ngayCongBo + 90 ngày
 */
export const computeHanPhanDoiSauCapBang = (ngayCongBo) => {
    if (isEmptyDate(ngayCongBo)) return null;
    const parsed = dayjs(ngayCongBo);
    if (!parsed.isValid()) return null;
    return parsed.add(90, "day").format("YYYY-MM-DD");
};

/**
 * 5. Hạn nộp phản biện phản đối = ngayNhanTBPhanDoi + 45 ngày
 */
export const computeHanNopPhanBien = (ngayNhanTBPhanDoi) => {
    if (isEmptyDate(ngayNhanTBPhanDoi)) return null;
    const parsed = dayjs(ngayNhanTBPhanDoi);
    if (!parsed.isValid()) return null;
    return parsed.add(45, "day").format("YYYY-MM-DD");
};

/**
 * 6a. Cửa sổ nộp Bản tuyên thệ sử dụng / không sử dụng (Affidavit) tại Campuchia:
 * - baseDate BẮT BUỘC là (ngayGiaHanGanNhat || ngayCapBang)
 * - ngayMoNopTuyenThe = baseDate + 5 năm
 * - hanChotNopTuyenThe = baseDate + 6 năm
 * - hanNopTuyenThe = hanChotNopTuyenThe (đồng bộ cột cũ)
 */
export const computeAffidavitWindow = (baseDate) => {
    if (isEmptyDate(baseDate)) {
        return {
            ngayMoNopTuyenThe: null,
            hanChotNopTuyenThe: null,
            hanNopTuyenThe: null,
        };
    }
    const parsed = dayjs(baseDate);
    if (!parsed.isValid()) {
        return {
            ngayMoNopTuyenThe: null,
            hanChotNopTuyenThe: null,
            hanNopTuyenThe: null,
        };
    }
    const ngayMoNopTuyenThe = parsed.add(5, "year").format("YYYY-MM-DD");
    const hanChotNopTuyenThe = parsed.add(6, "year").format("YYYY-MM-DD");
    return {
        ngayMoNopTuyenThe,
        hanChotNopTuyenThe,
        hanNopTuyenThe: hanChotNopTuyenThe,
    };
};

/**
 * 6b. Xác định trạng thái Affidavit theo chu kỳ hiện tại
 */
export const resolveAffidavitStatus = ({
    ngayMoNopTuyenThe,
    hanChotNopTuyenThe,
    latestAffidavit,
    today = todayKH(),
} = {}) => {
    if (latestAffidavit) {
        if (latestAffidavit.ngayGhiNhan || latestAffidavit.trangThaiAffidavit === "DA_GHI_NHAN") {
            return "DA_GHI_NHAN";
        }
        if (latestAffidavit.ngayNop || latestAffidavit.trangThaiAffidavit === "DA_NOP") {
            return "DA_NOP";
        }
    }

    const moStr = toDateString(ngayMoNopTuyenThe);
    const chotStr = toDateString(hanChotNopTuyenThe);
    const todayStr = toDateString(today) || todayKH();

    if (moStr && todayStr < moStr) {
        return "CHUA_DEN_HAN";
    }
    if (chotStr && todayStr > chotStr) {
        return "QUA_HAN";
    }
    if (moStr && chotStr && todayStr >= moStr && todayStr <= chotStr) {
        return "TRONG_HAN_NOP";
    }
    return "CHUA_DEN_HAN";
};

/**
 * 7. Cửa sổ gia hạn văn bằng Campuchia (10 năm từ ngày nộp đơn; mở gia hạn trước 6 tháng):
 * - Chu kỳ đầu: ngayHetHanBang = ngayNopDon + 10 năm; ngayMoGiaHan = ngayHetHanBang - 6 tháng; hanAnHanGiaHan = ngayHetHanBang + 6 tháng
 * - Khi gia hạn: ngayHetHanMoi = customNgayHetHanMoi || (currentNgayHetHanBang + 10 năm) (KHÔNG tính từ ngayDangBa)
 */
export const computeRenewalWindowKH = ({
    ngayNopDon,
    currentNgayHetHanBang,
    customNgayHetHanMoi,
} = {}) => {
    const filingStr = toDateString(ngayNopDon);
    const currentExpiryStr = toDateString(currentNgayHetHanBang);
    const customNewExpiryStr = toDateString(customNgayHetHanMoi);

    const ngayHetHanBang =
        currentExpiryStr ||
        (filingStr ? dayjs(filingStr).add(10, "year").format("YYYY-MM-DD") : null);

    const ngayMoGiaHan = ngayHetHanBang
        ? dayjs(ngayHetHanBang).subtract(6, "month").format("YYYY-MM-DD")
        : null;
    const hanAnHanGiaHan = ngayHetHanBang
        ? dayjs(ngayHetHanBang).add(6, "month").format("YYYY-MM-DD")
        : null;

    const ngayHetHanMoi =
        customNewExpiryStr ||
        (ngayHetHanBang ? dayjs(ngayHetHanBang).add(10, "year").format("YYYY-MM-DD") : null);
    const ngayMoGiaHanMoi = ngayHetHanMoi
        ? dayjs(ngayHetHanMoi).subtract(6, "month").format("YYYY-MM-DD")
        : null;
    const hanAnHanGiaHanMoi = ngayHetHanMoi
        ? dayjs(ngayHetHanMoi).add(6, "month").format("YYYY-MM-DD")
        : null;

    return {
        ngayHetHanBang,
        ngayMoGiaHan,
        hanGiaHan: ngayMoGiaHan,
        hanAnHanGiaHan,
        ngayHetHanMoi,
        ngayMoGiaHanMoi,
        hanGiaHanMoi: ngayMoGiaHanMoi,
        hanAnHanGiaHanMoi,
    };
};

/**
 * 8a. Cửa sổ ân hạn gia hạn 6 tháng tại Campuchia
 */
export const computeGracePeriodKH = (ngayHetHanBang) => {
    const expiryStr = toDateString(ngayHetHanBang);
    if (!expiryStr) {
        return {
            ngayMoAnHan: null,
            hanAnHanGiaHan: null,
        };
    }
    return {
        ngayMoAnHan: dayjs(expiryStr).add(1, "day").format("YYYY-MM-DD"),
        hanAnHanGiaHan: dayjs(expiryStr).add(6, "month").format("YYYY-MM-DD"),
    };
};

/**
 * 8b. Kiểm tra nộp gia hạn muộn (trong ân hạn 6 tháng) hay quá hạn ân hạn
 */
export const isLateRenewal = (ngayNopYCGiaHan, ngayHetHanBang) => {
    const reqStr = toDateString(ngayNopYCGiaHan);
    const expiryStr = toDateString(ngayHetHanBang);
    const { ngayMoAnHan, hanAnHanGiaHan } = computeGracePeriodKH(expiryStr);

    if (!reqStr || !expiryStr) {
        return {
            isLate: false,
            expiredBeyondGrace: false,
            ngayMoAnHan,
            hanAnHanGiaHan,
        };
    }

    if (hanAnHanGiaHan && reqStr > hanAnHanGiaHan) {
        return {
            isLate: false,
            expiredBeyondGrace: true,
            ngayMoAnHan,
            hanAnHanGiaHan,
        };
    }

    const inGrace = reqStr > expiryStr && Boolean(hanAnHanGiaHan && reqStr <= hanAnHanGiaHan);
    return {
        isLate: inGrace,
        expiredBeyondGrace: false,
        ngayMoAnHan,
        hanAnHanGiaHan,
    };
};

/**
 * 9. Thời hạn Giấy ủy quyền chung tại Campuchia (10 năm kể từ ngày ký)
 */
export const computeGeneralPOAKHExpiry = (ngayUyQuyen) => {
    if (isEmptyDate(ngayUyQuyen)) return null;
    const parsed = dayjs(ngayUyQuyen);
    if (!parsed.isValid()) return null;
    return parsed.add(10, "year").format("YYYY-MM-DD");
};
