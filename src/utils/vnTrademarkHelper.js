import dayjs from "dayjs";
import { Op } from "sequelize";
import { DaiDienSHTT } from "../models/daiDienSHTTModel.js";
import { DonDangKy } from "../models/donDangKyModel.js";
import { DonDangKy_ChuDon } from "../models/donDangKyChuDonModel.js";
import { DonDangKy_QuyenUuTien } from "../models/donDangKyQuyenUuTienModel.js";
import { DonDangKy_ChiTietPhi } from "../models/donDangKyChiTietPhiModel.js";
import { DonDK_SPDV } from "../models/donDK_SPDVMolel.js";
import { SanPham_DichVu } from "../models/sanPham_DichVuModel.js";
import { KhachHangCuoi } from "../models/khanhHangCuoiModel.js";
import { NhanHieu } from "../models/nhanHieuModel.js";
import { GCN_NH } from "../models/GCN_NHModel.js";
import { DonDangKyNhanHieu_KH } from "../models/KH/donDangKyNhanHieu_KHModel.js";
import { GCN_NH_KH } from "../models/GCN_NH_KHModel.js";
import { DonGiaHan_NH_VN } from "../models/VN_GiaHan_NH/donGiaHanNH_VNModel.js";
import { isBrandImageRefPresent, saveBase64ToCategory } from "./fileStorageHelper.js";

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
const cleanDecimal = (v) => {
    if (!hasVal(v)) return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
};

/**
 * Lỗi nghiệp vụ chủ động để controller trả đúng HTTP status & thông báo sạch cho client.
 */
export class BusinessValidationError extends Error {
    constructor(message, statusCode = 400) {
        super(message);
        this.name = "BusinessValidationError";
        this.statusCode = statusCode;
    }
}

/**
 * Chuẩn hóa mã nhóm hàng hóa/dịch vụ Nice theo bảng `SanPham_DichVu` (không có số 0 đứng đầu):
 * VD: "09" -> "9", "003" -> "3", "Nhóm 09" -> "9", "Class 35" -> "35".
 */
export const normalizeNiceClassCode = (raw) => {
    if (raw === undefined || raw === null) return null;
    let str = String(raw).trim();
    if (!str) return null;

    str = str
        .replace(/^(?:nh[oó]m|nhom|class)\s*[:.\-]?\s*/i, "")
        .trim();
    if (!str) return null;

    if (/^\d+$/.test(str)) {
        return /^0+$/.test(str) ? "0" : String(parseInt(str, 10));
    }

    return str;
};

const NICE_TOKEN_EDGE_PUNCT_REGEX = /^[,;:|/\\.&+()[\]{}'"`:\u201c\u201d\u2018\u2019]+|[,;:|/\\.&+()[\]{}'"`:\u201c\u201d\u2018\u2019]+$/g;
const NICE_DASH_ONLY_REGEX = /^[-–—]+$/;
const NICE_PREFIX_SPACE_REGEX = /(?:^|\s)(?:nh[oó]m|nhom|class)\s*[:.\-]?\s+(?=\S)/gi;
const NICE_PREFIX_PUNCT_REGEX = /(?:^|\s)(?:nh[oó]m|nhom|class)\s*[:.\-]\s*(?=\d)/gi;

/**
 * Chuẩn hóa & phân tách đầu vào nhóm SP/DV (string | number | array | null | undefined).
 * Chỉ dùng regex tuyến tính + giới hạn độ dài để chống ReDoS.
 * Tuyệt đối không tự đoán tách "0505" hay mở rộng dải "03-05".
 */
export const parseNiceClassInput = (
    rawInput,
    { minClass = 1, maxClass = 45, maxLength = 4096 } = {}
) => {
    const emptyResult = {
        validCodes: [],
        invalidTokens: [],
        hadDuplicates: false,
        hadLooseSeparator: false,
        wasAutoCleaned: false,
        rawDisplay: "",
    };

    if (rawInput === undefined || rawInput === null) return emptyResult;

    let rawItems = [];
    let rawDisplay = "";

    if (Array.isArray(rawInput)) {
        const displayParts = [];
        for (const el of rawInput) {
            if (el === undefined || el === null) continue;
            if (typeof el !== "string" && typeof el !== "number") continue;
            const s = String(el).trim().slice(0, maxLength);
            if (!s) continue;
            rawItems.push(s);
            displayParts.push(s);
        }
        rawDisplay = displayParts.join(", ").slice(0, maxLength);
    } else if (typeof rawInput === "string" || typeof rawInput === "number") {
        const s = String(rawInput).trim().slice(0, maxLength);
        if (!s) return emptyResult;
        rawItems = [s];
        rawDisplay = s;
    } else {
        return emptyResult;
    }

    if (rawItems.length === 0) return emptyResult;

    const validCodes = [];
    const validSet = new Set();
    const invalidTokens = [];
    const invalidSet = new Set();
    let hadDuplicates = false;
    let hadLooseSeparator = false;

    for (const rawItem of rawItems) {
        const sanitized = String(rawItem)
            .slice(0, maxLength)
            .normalize("NFC")
            .replace(/_x000d_/gi, " ")
            .replace(/[\r\n\t\u00a0\x00-\x1f\x7f]+/g, " ")
            .replace(/(?:^|[\s,;|/&+])v[aà](?=$|[\s,;|/&+])/gi, ",");

        const segments = sanitized.split(/[,;|/&+]+/);

        for (const rawSegment of segments) {
            let segment = rawSegment.trim();
            if (!segment) continue;

            // Bỏ tiền tố lặp (VD "Nhóm Nhóm 03", "Class: 09") bằng 2 lượt regex tuyến tính
            for (let pass = 0; pass < 2; pass++) {
                segment = segment
                    .replace(NICE_PREFIX_SPACE_REGEX, " ")
                    .replace(NICE_PREFIX_PUNCT_REGEX, " ")
                    .trim();
            }
            if (!segment) continue;

            const rawTokens = segment.split(/\s+/);
            const meaningfulTokens = [];
            for (const rawTok of rawTokens) {
                const cleaned = rawTok.replace(NICE_TOKEN_EDGE_PUNCT_REGEX, "").trim();
                if (!cleaned || NICE_DASH_ONLY_REGEX.test(cleaned)) continue;
                meaningfulTokens.push(cleaned);
            }

            if (meaningfulTokens.length > 1) {
                hadLooseSeparator = true;
            }

            for (const token of meaningfulTokens) {
                if (/^\d+$/.test(token)) {
                    const num = Number.parseInt(token, 10);
                    if (Number.isInteger(num) && num >= minClass && num <= maxClass) {
                        const code = String(num);
                        if (validSet.has(code)) {
                            hadDuplicates = true;
                        } else {
                            validSet.add(code);
                            validCodes.push(code);
                        }
                        continue;
                    }
                }

                if (!invalidSet.has(token)) {
                    invalidSet.add(token);
                    invalidTokens.push(token);
                }
            }
        }
    }

    return {
        validCodes,
        invalidTokens,
        hadDuplicates,
        hadLooseSeparator,
        wasAutoCleaned: hadDuplicates || hadLooseSeparator,
        rawDisplay,
    };
};

/**
 * Đối chiếu danh sách mã nhóm SP/DV với bảng `SanPham_DichVu` (ưu tiên O(1) qua Set preload).
 */
export const validateNiceClassCodes = async (
    codes = [],
    validSpdvSet = null,
    { transaction = null } = {}
) => {
    if (!Array.isArray(codes) || codes.length === 0) {
        return { validCodes: [], invalidCodes: [] };
    }

    const candidateCodes = [];
    const seen = new Set();
    for (const rawCode of codes) {
        const norm = normalizeNiceClassCode(rawCode);
        if (norm && !seen.has(norm)) {
            seen.add(norm);
            candidateCodes.push(norm);
        }
    }

    if (candidateCodes.length === 0) {
        return { validCodes: [], invalidCodes: [] };
    }

    let lookupSet = validSpdvSet instanceof Set ? validSpdvSet : null;
    if (!lookupSet) {
        const validRows = await SanPham_DichVu.findAll({
            attributes: ["maSPDV"],
            raw: true,
            transaction,
        });
        lookupSet = new Set(validRows.map((r) => String(r.maSPDV).trim()));
    }

    const validCodes = [];
    const invalidCodes = [];
    for (const code of candidateCodes) {
        if (lookupSet.has(code)) {
            validCodes.push(code);
        } else {
            invalidCodes.push(code);
        }
    }

    return { validCodes, invalidCodes };
};

/**
 * Dual-sync DaiDienSHTT:
 * - Nếu nhận idDaiDienSHTT -> tự điền daiDienSHTT text theo tenDaiDien.
 * - Nếu chỉ nhận daiDienSHTT text -> tìm bản ghi khớp (hoặc IPAC mặc định nếu chứa IPAC), nếu chưa có thì tạo mới (laMacDinh = false).
 */
export const resolveDaiDienSHTT = async ({
    idDaiDienSHTT,
    daiDienSHTT,
    maQuocGia = "VN",
    strictIdCheck = false,
    transaction = null,
} = {}) => {
    const cleanId = cleanInt(idDaiDienSHTT);
    const cleanText = cleanStr(daiDienSHTT);

    if (cleanId) {
        const record = await DaiDienSHTT.findOne({
            where: { id: cleanId, daXoa: false },
            transaction,
        });
        if (record) {
            return {
                idDaiDienSHTT: record.id,
                daiDienSHTT: record.tenDaiDien,
                daiDienRecord: record,
            };
        }
        if (strictIdCheck) {
            throw new BusinessValidationError(
                "Tổ chức đại diện SHCN tham chiếu không tồn tại hoặc đã bị xóa.",
                400
            );
        }
    }

    if (cleanText) {
        // Khớp chính xác theo tên hoặc mã số đại diện
        let record = await DaiDienSHTT.findOne({
            where: {
                daXoa: false,
                [Op.or]: [
                    { tenDaiDien: cleanText },
                    { maSoDaiDien: cleanText },
                ],
            },
            transaction,
        });

        if (!record && cleanText.toUpperCase().includes("IPAC")) {
            record = await DaiDienSHTT.findOne({
                where: { daXoa: false, laMacDinh: true, maQuocGia },
                transaction,
            });
        }

        if (!record) {
            record = await DaiDienSHTT.create(
                {
                    tenDaiDien: cleanText,
                    maQuocGia,
                    laMacDinh: false,
                },
                { transaction }
            );
        }

        return {
            idDaiDienSHTT: record.id,
            daiDienSHTT: record.tenDaiDien,
            daiDienRecord: record,
        };
    }

    return {
        idDaiDienSHTT: idDaiDienSHTT === null ? null : undefined,
        daiDienSHTT: daiDienSHTT === null ? null : undefined,
        daiDienRecord: null,
    };
};

/**
 * Chuẩn hóa nghiệp vụ Giấy ủy quyền (GUQ):
 * - Nếu trangThaiBanGocGUQ === 'BAN_SAO_NOP_GOC_SAU' -> cho phép giayUyQuyenGoc = false và maUyQuyen = null (không lỗi 400).
 * - Nếu có ngayNopDon và chưa có hanNopBanGocGUQ -> tự tính hanNopBanGocGUQ = ngayNopDon + 1 tháng.
 */
export const normalizeGUQFields = ({
    giayUyQuyenGoc,
    maUyQuyen,
    trangThaiBanGocGUQ,
    hanNopBanGocGUQ,
    ngayNopBanGocGUQ,
    ngayNopDon,
    isRelaxedIPACMode = false,
} = {}) => {
    const cleanStatus = cleanStr(trangThaiBanGocGUQ);
    const cleanMaUQ = cleanStr(maUyQuyen);
    const cleanNgayNopDon = cleanDate(ngayNopDon);
    let cleanHanNop = cleanDate(hanNopBanGocGUQ);
    const cleanNgayNopGoc = cleanDate(ngayNopBanGocGUQ);

    let boolGUQGoc = undefined;
    if (giayUyQuyenGoc === true || giayUyQuyenGoc === "true" || giayUyQuyenGoc === 1 || giayUyQuyenGoc === "1") {
        boolGUQGoc = true;
    } else if (giayUyQuyenGoc === false || giayUyQuyenGoc === "false" || giayUyQuyenGoc === 0 || giayUyQuyenGoc === "0") {
        boolGUQGoc = false;
    } else if (giayUyQuyenGoc === null) {
        boolGUQGoc = null;
    }

    let resolvedStatus = cleanStatus;
    if (!resolvedStatus) {
        if (boolGUQGoc === true) resolvedStatus = "BAN_GOC_KEM_THEO";
        else if (boolGUQGoc === false && cleanMaUQ) resolvedStatus = "BAN_GOC_THEO_DON_KHAC";
    }

    if (resolvedStatus === "BAN_SAO_NOP_GOC_SAU") {
        if (boolGUQGoc === undefined) boolGUQGoc = false;
        if (!cleanHanNop && cleanNgayNopDon) {
            cleanHanNop = dayjs(cleanNgayNopDon).add(1, "month").format("YYYY-MM-DD");
        }
        return {
            ok: true,
            giayUyQuyenGoc: boolGUQGoc ?? false,
            maUyQuyen: cleanMaUQ,
            trangThaiBanGocGUQ: resolvedStatus,
            hanNopBanGocGUQ: cleanHanNop,
            ngayNopBanGocGUQ: cleanNgayNopGoc,
        };
    }

    if (resolvedStatus === "DA_NOP_BO_SUNG_GOC" || resolvedStatus === "KHONG_CO") {
        return {
            ok: true,
            giayUyQuyenGoc: boolGUQGoc,
            maUyQuyen: cleanMaUQ,
            trangThaiBanGocGUQ: resolvedStatus,
            hanNopBanGocGUQ: cleanHanNop,
            ngayNopBanGocGUQ: cleanNgayNopGoc,
        };
    }

    if (boolGUQGoc === false && !cleanMaUQ && !isRelaxedIPACMode) {
        return {
            ok: false,
            message: "Vui lòng nhập số đơn có giấy ủy quyền gốc hoặc chọn trạng thái nộp bản gốc sau (BAN_SAO_NOP_GOC_SAU).",
        };
    }

    if (boolGUQGoc === true) {
        return {
            ok: true,
            giayUyQuyenGoc: true,
            maUyQuyen: null,
            trangThaiBanGocGUQ: resolvedStatus || "BAN_GOC_KEM_THEO",
            hanNopBanGocGUQ: cleanHanNop,
            ngayNopBanGocGUQ: cleanNgayNopGoc,
        };
    }

    return {
        ok: true,
        giayUyQuyenGoc: boolGUQGoc,
        maUyQuyen: cleanMaUQ,
        trangThaiBanGocGUQ: resolvedStatus,
        hanNopBanGocGUQ: cleanHanNop,
        ngayNopBanGocGUQ: cleanNgayNopGoc,
    };
};

/**
 * Đếm tổng số bản ghi đang tham chiếu tới `maNhanHieu` trên tất cả các bảng dùng chung `NhanHieu`.
 * Chạy song song bằng Promise.all để tối ưu hiệu năng.
 */
export const countNhanHieuReferences = async (maNhanHieu, { transaction = null } = {}) => {
    if (!maNhanHieu) return 0;

    const DonDangKyKD_VN = DonDangKy.sequelize?.models?.DonDangKyKD_VN;
    const queries = [
        DonDangKy.count({ where: { maNhanHieu }, transaction }),
        GCN_NH.count({ where: { maNhanHieu }, transaction }),
        DonDangKyNhanHieu_KH.count({ where: { maNhanHieu }, transaction }),
        GCN_NH_KH.count({ where: { maNhanHieu }, transaction }),
        DonGiaHan_NH_VN.rawAttributes?.maNhanHieu
            ? DonGiaHan_NH_VN.count({ where: { maNhanHieu }, transaction })
            : Promise.resolve(0),
        DonDangKyKD_VN?.rawAttributes?.maNhanHieu
            ? DonDangKyKD_VN.count({ where: { maNhanHieu }, transaction })
            : Promise.resolve(0),
    ];

    const counts = await Promise.all(queries);
    return counts.reduce((sum, n) => sum + Number(n || 0), 0);
};

/**
 * Bảo vệ NhanHieu dùng chung & hỗ trợ nhãn thuần hình (laNhanHinhThuanTuy = true):
 * - Chuyển Base64 linkAnh sang file `uploads/brands/<uuid>.<ext>`.
 * - Khi tạo đơn mới/sao chép (`isUpdate = false`): TUYỆT ĐỐI không ghi đè bản ghi `current` (tái sử dụng nếu không đổi/payload rỗng, ngược lại tạo bản ghi mới).
 * - Khi cập nhật (`isUpdate = true`): nếu `totalRefs > 1` -> copy-on-write tạo bản ghi mới; nếu `totalRefs <= 1` -> cập nhật trực tiếp.
 * - KHÔNG bao giờ xóa file vật lý trong `uploads/brands/` khi `linkAnh` chuyển sang null/rỗng.
 */
export const safeUpsertNhanHieuForDon = async ({
    existingMaNhanHieu = null,
    nhanHieuInput = null,
    isUpdate = false,
    isRelaxedIPACMode = false,
    transaction = null,
} = {}) => {
    const input = nhanHieuInput && typeof nhanHieuInput === "object" ? nhanHieuInput : null;
    const rawTen = input?.tenNhanHieu !== undefined ? cleanStr(input.tenNhanHieu) : undefined;
    const rawPhanChu = input?.phanChuNhanHieu !== undefined ? cleanStr(input.phanChuNhanHieu) : undefined;
    const rawMoTa = input?.moTa !== undefined ? cleanStr(input.moTa) : undefined;
    const isPureImage =
        input?.laNhanHinhThuanTuy === true ||
        input?.laNhanHinhThuanTuy === "true" ||
        input?.laNhanHinhThuanTuy === 1 ||
        input?.laNhanHinhThuanTuy === "1";

    let resolvedLinkAnh = undefined;
    if (input && input.linkAnh !== undefined) {
        try {
            resolvedLinkAnh = saveBase64ToCategory(input.linkAnh, {
                category: "brands",
                imagesOnly: true,
            });
        } catch (err) {
            return {
                ok: false,
                message: err?.message || "Định dạng ảnh nhãn hiệu không hợp lệ",
            };
        }
    }

    if (!existingMaNhanHieu) {
        if (!input) {
            if (isRelaxedIPACMode) return { ok: true, maNhanHieu: null };
            return { ok: false, message: "Vui lòng điền tên nhãn hiệu" };
        }

        const effectiveTen = rawTen ?? rawPhanChu ?? (isPureImage ? "" : null);
        const hasImage = isBrandImageRefPresent(resolvedLinkAnh);

        if (!hasVal(effectiveTen) && !(isPureImage && hasImage)) {
            if (isRelaxedIPACMode) return { ok: true, maNhanHieu: null };
            return { ok: false, message: "Vui lòng điền tên nhãn hiệu hoặc đính kèm hình mẫu cho nhãn thuần hình" };
        }

        const created = await NhanHieu.create(
            {
                tenNhanHieu: effectiveTen ?? "",
                phanChuNhanHieu: rawPhanChu ?? (hasVal(effectiveTen) ? effectiveTen : null),
                laNhanHinhThuanTuy: Boolean(isPureImage),
                moTa: rawMoTa ?? null,
                linkAnh: resolvedLinkAnh ?? null,
            },
            { transaction }
        );
        return { ok: true, maNhanHieu: created.maNhanHieu, nhanHieu: created };
    }

    const current = await NhanHieu.findByPk(existingMaNhanHieu, { transaction });
    if (!current) {
        // existingMaNhanHieu là ID mồ côi không tồn tại trong bảng NhanHieu -> TUYỆT ĐỐI không trả lại ID cũ
        if (!input) {
            if (isRelaxedIPACMode) return { ok: true, maNhanHieu: null, orphanedCleared: true };
            return { ok: false, message: "Nhãn hiệu tham chiếu không tồn tại trong hệ thống" };
        }

        const effectiveTen = rawTen ?? rawPhanChu ?? (isPureImage ? "" : null);
        const hasImage = isBrandImageRefPresent(resolvedLinkAnh);

        if (hasVal(effectiveTen) || (isPureImage && hasImage) || (isRelaxedIPACMode && hasImage)) {
            const created = await NhanHieu.create(
                {
                    tenNhanHieu: effectiveTen ?? "",
                    phanChuNhanHieu: rawPhanChu ?? (hasVal(effectiveTen) ? effectiveTen : null),
                    laNhanHinhThuanTuy: Boolean(isPureImage || (!hasVal(effectiveTen) && hasImage)),
                    moTa: rawMoTa ?? null,
                    linkAnh: resolvedLinkAnh ?? null,
                },
                { transaction }
            );
            return { ok: true, maNhanHieu: created.maNhanHieu, nhanHieu: created, repairedFromOrphan: true };
        }

        if (isRelaxedIPACMode) return { ok: true, maNhanHieu: null, orphanedCleared: true };
        return { ok: false, message: "Vui lòng điền tên nhãn hiệu hoặc đính kèm hình mẫu cho nhãn thuần hình" };
    }

    if (!input) {
        return { ok: true, maNhanHieu: current.maNhanHieu, nhanHieu: current };
    }

    const nextTen = rawTen !== undefined ? rawTen : current.tenNhanHieu;
    const nextPhanChu = rawPhanChu !== undefined ? rawPhanChu : current.phanChuNhanHieu;
    const nextPureImage = input.laNhanHinhThuanTuy !== undefined ? Boolean(isPureImage) : Boolean(current.laNhanHinhThuanTuy);
    const nextMoTa = rawMoTa !== undefined ? rawMoTa : current.moTa;
    const nextLinkAnh = resolvedLinkAnh !== undefined ? resolvedLinkAnh : current.linkAnh;

    const isChanged =
        (rawTen !== undefined && (nextTen || "") !== (current.tenNhanHieu || "")) ||
        (rawPhanChu !== undefined && (nextPhanChu || "") !== (current.phanChuNhanHieu || "")) ||
        (input.laNhanHinhThuanTuy !== undefined && nextPureImage !== Boolean(current.laNhanHinhThuanTuy)) ||
        (rawMoTa !== undefined && (nextMoTa || "") !== (current.moTa || "")) ||
        (resolvedLinkAnh !== undefined && (nextLinkAnh || "") !== (current.linkAnh || ""));

    if (!isChanged) {
        return { ok: true, maNhanHieu: current.maNhanHieu, nhanHieu: current };
    }

    if (!isUpdate) {
        const isEmptyReusePayload =
            !hasVal(rawTen) &&
            !hasVal(resolvedLinkAnh) &&
            !isPureImage &&
            !hasVal(rawMoTa) &&
            !hasVal(rawPhanChu);
        if (isEmptyReusePayload) {
            return { ok: true, maNhanHieu: current.maNhanHieu, nhanHieu: current };
        }

        if (!hasVal(nextTen) && !(nextPureImage && isBrandImageRefPresent(nextLinkAnh)) && !isRelaxedIPACMode) {
            return {
                ok: false,
                message: "Vui lòng điền tên nhãn hiệu hoặc đính kèm hình mẫu cho nhãn thuần hình",
            };
        }

        const cloned = await NhanHieu.create(
            {
                tenNhanHieu: nextTen ?? "",
                phanChuNhanHieu: nextPhanChu ?? (hasVal(nextTen) ? nextTen : null),
                laNhanHinhThuanTuy: nextPureImage,
                moTa: nextMoTa ?? null,
                linkAnh: nextLinkAnh ?? null,
                isAutoImport: Boolean(current.isAutoImport),
            },
            { transaction }
        );
        return { ok: true, maNhanHieu: cloned.maNhanHieu, nhanHieu: cloned, clonedFromShared: true };
    }

    if (!hasVal(nextTen) && !(nextPureImage && isBrandImageRefPresent(nextLinkAnh)) && !isRelaxedIPACMode) {
        return {
            ok: false,
            message: "Vui lòng điền tên nhãn hiệu hoặc đính kèm hình mẫu cho nhãn thuần hình",
        };
    }

    const totalRefs = await countNhanHieuReferences(current.maNhanHieu, { transaction });
    if (totalRefs > 1) {
        const cloned = await NhanHieu.create(
            {
                tenNhanHieu: nextTen ?? "",
                phanChuNhanHieu: nextPhanChu ?? (hasVal(nextTen) ? nextTen : null),
                laNhanHinhThuanTuy: nextPureImage,
                moTa: nextMoTa ?? null,
                linkAnh: nextLinkAnh ?? null,
                isAutoImport: Boolean(current.isAutoImport),
            },
            { transaction }
        );
        return { ok: true, maNhanHieu: cloned.maNhanHieu, nhanHieu: cloned, clonedFromShared: true };
    }

    current.tenNhanHieu = nextTen ?? "";
    current.phanChuNhanHieu = nextPhanChu ?? (hasVal(nextTen) ? nextTen : null);
    current.laNhanHinhThuanTuy = nextPureImage;
    current.moTa = nextMoTa ?? null;
    current.linkAnh = nextLinkAnh ?? null;
    await current.save({ transaction });

    return { ok: true, maNhanHieu: current.maNhanHieu, nhanHieu: current };
};

/**
 * Đồng bộ 2 chiều bảng `DonDangKy_ChuDon` và `DonDangKyNhanHieu.idKhachHang`:
 * - Nếu nhận `dongChuDon` (mảng): chuẩn hóa `thuTu` (1..n), đồng bộ `idKhachHang` của chủ đơn chính (thuTu=1) về cho đơn.
 * - Nếu không nhận `dongChuDon` nhưng có `idKhachHang`: tự đồng bộ bản ghi `thuTu = 1, laChuDonChinh = true` từ `KhachHangCuoi`.
 */
export const syncDonDangKyChuDon = async ({
    maDonDangKy,
    idKhachHang = undefined,
    dongChuDon = undefined,
    transaction = null,
} = {}) => {
    if (Array.isArray(dongChuDon)) {
        await DonDangKy_ChuDon.destroy({ where: { maDonDangKy }, transaction });
        const validItems = dongChuDon.filter((item) => item && typeof item === "object");

        if (validItems.length === 0) {
            if (idKhachHang) {
                const kh = await KhachHangCuoi.findByPk(idKhachHang, { transaction });
                if (kh) {
                    await DonDangKy_ChuDon.create(
                        {
                            maDonDangKy,
                            idKhachHang: kh.id,
                            thuTu: 1,
                            laChuDonChinh: true,
                            tenChuDonTrenDon: kh.tenKhachHang,
                            diaChiTrenDon: kh.diaChi,
                            maQuocGiaTrenDon: kh.maQuocGia,
                            maQuocTichTrenDon: kh.maQuocTich,
                            loaiChuDon: kh.loaiKhachHang,
                            maSoThueTrenDon: kh.maSoThue,
                        },
                        { transaction }
                    );
                }
            }
            return idKhachHang ?? null;
        }

        // Đưa chủ đơn chính (hoặc phần tử đầu) lên thuTu = 1
        const sorted = [...validItems].sort((a, b) => {
            if (a.laChuDonChinh && !b.laChuDonChinh) return -1;
            if (!a.laChuDonChinh && b.laChuDonChinh) return 1;
            return (cleanInt(a.thuTu) ?? 999) - (cleanInt(b.thuTu) ?? 999);
        });

        let primaryIdKhachHang = null;
        if (cleanInt(idKhachHang)) {
            const existingPrimaryKh = await KhachHangCuoi.findByPk(cleanInt(idKhachHang), {
                attributes: ["id"],
                transaction,
            });
            if (existingPrimaryKh) {
                primaryIdKhachHang = existingPrimaryKh.id;
            }
        }

        const rows = [];

        for (let i = 0; i < sorted.length; i++) {
            const item = sorted[i];
            const itemKhId = cleanInt(item.idKhachHang) ?? (i === 0 ? primaryIdKhachHang : null);
            let khSnapshot = null;
            if (itemKhId) {
                khSnapshot = await KhachHangCuoi.findByPk(itemKhId, { transaction });
            }

            const validKhId = khSnapshot ? khSnapshot.id : null;
            if (i === 0 && validKhId) {
                primaryIdKhachHang = validKhId;
            }

            rows.push({
                maDonDangKy,
                idKhachHang: validKhId,
                thuTu: i + 1,
                laChuDonChinh: i === 0,
                tenChuDonTrenDon: cleanStr(item.tenChuDonTrenDon) ?? khSnapshot?.tenKhachHang ?? null,
                diaChiTrenDon: cleanStr(item.diaChiTrenDon) ?? khSnapshot?.diaChi ?? null,
                maQuocGiaTrenDon: cleanStr(item.maQuocGiaTrenDon) ?? khSnapshot?.maQuocGia ?? null,
                maQuocTichTrenDon: cleanStr(item.maQuocTichTrenDon) ?? khSnapshot?.maQuocTich ?? null,
                loaiChuDon: cleanStr(item.loaiChuDon) ?? khSnapshot?.loaiKhachHang ?? null,
                maSoThueTrenDon: cleanStr(item.maSoThueTrenDon) ?? khSnapshot?.maSoThue ?? null,
            });
        }

        await DonDangKy_ChuDon.bulkCreate(rows, { transaction });
        return primaryIdKhachHang;
    }

    // Trường hợp FE cũ chỉ truyền idKhachHang
    if (idKhachHang !== undefined) {
        const cleanKhId = cleanInt(idKhachHang);
        const existingPrimary = await DonDangKy_ChuDon.findOne({
            where: { maDonDangKy, thuTu: 1 },
            transaction,
        });

        if (!cleanKhId) {
            if (existingPrimary && !existingPrimary.tenChuDonTrenDon) {
                await existingPrimary.destroy({ transaction });
            }
            return null;
        }

        const kh = await KhachHangCuoi.findByPk(cleanKhId, { transaction });
        if (!kh) return cleanKhId;

        if (existingPrimary) {
            await existingPrimary.update(
                {
                    idKhachHang: kh.id,
                    laChuDonChinh: true,
                    tenChuDonTrenDon: existingPrimary.tenChuDonTrenDon || kh.tenKhachHang,
                    diaChiTrenDon: existingPrimary.diaChiTrenDon || kh.diaChi,
                    maQuocGiaTrenDon: existingPrimary.maQuocGiaTrenDon || kh.maQuocGia,
                    maQuocTichTrenDon: existingPrimary.maQuocTichTrenDon || kh.maQuocTich,
                    loaiChuDon: existingPrimary.loaiChuDon || kh.loaiKhachHang,
                    maSoThueTrenDon: existingPrimary.maSoThueTrenDon || kh.maSoThue,
                },
                { transaction }
            );
        } else {
            await DonDangKy_ChuDon.create(
                {
                    maDonDangKy,
                    idKhachHang: kh.id,
                    thuTu: 1,
                    laChuDonChinh: true,
                    tenChuDonTrenDon: kh.tenKhachHang,
                    diaChiTrenDon: kh.diaChi,
                    maQuocGiaTrenDon: kh.maQuocGia,
                    maQuocTichTrenDon: kh.maQuocTich,
                    loaiChuDon: kh.loaiKhachHang,
                    maSoThueTrenDon: kh.maSoThue,
                },
                { transaction }
            );
        }
        return cleanKhId;
    }

    return undefined;
};

/**
 * Đồng bộ DonDK_SPDV hỗ trợ cả maSPDVList (cũ) và spdvDetails (mới).
 */
export const syncDonDKSPDV = async ({
    maDonDangKy,
    maSPDVList = undefined,
    spdvDetails = undefined,
    isAutoImport = false,
    replaceAll = true,
    fillEmptyOnly = false,
    validSpdvSet = null,
    transaction = null,
} = {}) => {
    const itemsMap = new Map();

    if (Array.isArray(spdvDetails)) {
        for (const item of spdvDetails) {
            if (!item || typeof item !== "object") continue;
            const maSPDV = normalizeNiceClassCode(item.maSPDV);
            if (!maSPDV) continue;
            itemsMap.set(maSPDV, {
                maDonDangKy,
                maSPDV,
                danhMucChiTietSPDV: cleanStr(item.danhMucChiTietSPDV),
                danhMucSPDV_EN: cleanStr(item.danhMucSPDV_EN),
                soLuongSPDV: cleanInt(item.soLuongSPDV),
                isAutoImport: Boolean(isAutoImport),
            });
        }
    } else if (Array.isArray(maSPDVList)) {
        for (const rawCode of maSPDVList) {
            const maSPDV = normalizeNiceClassCode(rawCode);
            if (!maSPDV) continue;
            itemsMap.set(maSPDV, {
                maDonDangKy,
                maSPDV,
                danhMucChiTietSPDV: null,
                danhMucSPDV_EN: null,
                soLuongSPDV: null,
                isAutoImport: Boolean(isAutoImport),
            });
        }
    } else {
        return;
    }

    if (itemsMap.size > 0) {
        const candidateCodes = [...itemsMap.keys()];
        const { invalidCodes } = await validateNiceClassCodes(candidateCodes, validSpdvSet, { transaction });
        if (invalidCodes.length > 0) {
            throw new BusinessValidationError(
                `Mã nhóm hàng hóa/dịch vụ không tồn tại trong danh mục: ${invalidCodes.join(", ")}. Vui lòng kiểm tra lại dòng dữ liệu trước khi phê duyệt.`,
                400
            );
        }
    }

    if (replaceAll) {
        await DonDK_SPDV.destroy({ where: { maDonDangKy }, transaction });
        const rows = [...itemsMap.values()];
        if (rows.length > 0) {
            await DonDK_SPDV.bulkCreate(rows, { transaction });
        }
        return;
    }

    // Chế độ bổ sung/cập nhật chọn lọc (dùng cho AutoFill)
    for (const row of itemsMap.values()) {
        const existing = await DonDK_SPDV.findOne({
            where: { maDonDangKy, maSPDV: row.maSPDV },
            transaction,
        });
        if (existing) {
            if (fillEmptyOnly) {
                const spdvPatch = {};
                if (!hasVal(existing.danhMucChiTietSPDV) && hasVal(row.danhMucChiTietSPDV)) {
                    spdvPatch.danhMucChiTietSPDV = row.danhMucChiTietSPDV;
                }
                if (!hasVal(existing.danhMucSPDV_EN) && hasVal(row.danhMucSPDV_EN)) {
                    spdvPatch.danhMucSPDV_EN = row.danhMucSPDV_EN;
                }
                if ((existing.soLuongSPDV === null || existing.soLuongSPDV === undefined) && row.soLuongSPDV !== null) {
                    spdvPatch.soLuongSPDV = row.soLuongSPDV;
                }
                if (Object.keys(spdvPatch).length > 0) {
                    await existing.update(spdvPatch, { transaction });
                }
            } else {
                await existing.update(
                    {
                        ...(row.danhMucChiTietSPDV !== null ? { danhMucChiTietSPDV: row.danhMucChiTietSPDV } : {}),
                        ...(row.danhMucSPDV_EN !== null ? { danhMucSPDV_EN: row.danhMucSPDV_EN } : {}),
                        ...(row.soLuongSPDV !== null ? { soLuongSPDV: row.soLuongSPDV } : {}),
                    },
                    { transaction }
                );
            }
        } else {
            await DonDK_SPDV.create(row, { transaction });
        }
    }
};

export const syncDonDangKyQuyenUuTien = async ({
    maDonDangKy,
    quyenUuTiens = undefined,
    transaction = null,
} = {}) => {
    if (!Array.isArray(quyenUuTiens)) return undefined;

    await DonDangKy_QuyenUuTien.destroy({ where: { maDonDangKy }, transaction });
    const rows = [];
    for (let i = 0; i < quyenUuTiens.length; i++) {
        const item = quyenUuTiens[i];
        if (!item || typeof item !== "object") continue;
        const soDonUuTien = cleanStr(item.soDonUuTien);
        if (!soDonUuTien) continue;
        rows.push({
            maDonDangKy,
            thuTu: cleanInt(item.thuTu) ?? (i + 1),
            soDonUuTien,
            ngayUuTien: cleanDate(item.ngayUuTien),
            maQuocGiaUuTien: cleanStr(item.maQuocGiaUuTien),
            coSoUuTien: cleanStr(item.coSoUuTien),
            hanNopTaiLieuUuTien: cleanDate(item.hanNopTaiLieuUuTien),
            daNopTaiLieuUuTien: Boolean(
                item.daNopTaiLieuUuTien === true ||
                item.daNopTaiLieuUuTien === "true" ||
                item.daNopTaiLieuUuTien === 1
            ),
            ngayNopTaiLieuUuTien: cleanDate(item.ngayNopTaiLieuUuTien),
            ghiChu: cleanStr(item.ghiChu),
        });
    }

    if (rows.length > 0) {
        await DonDangKy_QuyenUuTien.bulkCreate(rows, { transaction });
    }
    return rows.length > 0;
};

export const syncDonDangKyChiTietPhi = async ({
    maDonDangKy,
    chiTietPhis = undefined,
    transaction = null,
} = {}) => {
    if (!Array.isArray(chiTietPhis)) return;

    await DonDangKy_ChiTietPhi.destroy({ where: { maDonDangKy }, transaction });
    const rows = [];
    for (const item of chiTietPhis) {
        if (!item || typeof item !== "object") continue;
        const tenKhoanPhi = cleanStr(item.tenKhoanPhi);
        if (!tenKhoanPhi) continue;
        rows.push({
            maDonDangKy,
            giaiDoanPhi: cleanStr(item.giaiDoanPhi) || "NOP_DON",
            loaiPhi: cleanStr(item.loaiPhi),
            tenKhoanPhi,
            donViTinh: cleanStr(item.donViTinh),
            soLuong: cleanInt(item.soLuong) ?? 1,
            mucThu: cleanDecimal(item.mucThu),
            soTien: cleanDecimal(item.soTien) ?? 0,
            loaiTienTe: cleanStr(item.loaiTienTe) || "VND",
            nguonDuLieu: cleanStr(item.nguonDuLieu),
        });
    }

    if (rows.length > 0) {
        await DonDangKy_ChiTietPhi.bulkCreate(rows, { transaction });
    }
};

/**
 * Tạo payload kế thừa đầy đủ thông tin nhãn hiệu/đại diện/SPDV/ưu tiên từ DonDangKy sang GCN_NH.
 */
export const buildGCNInheritedPayloadFromDon = async (don, { transaction = null } = {}) => {
    if (!don) return {};

    const [spdvRows, qutRows] = await Promise.all([
        DonDK_SPDV.findAll({
            where: { maDonDangKy: don.maDonDangKy },
            attributes: ["maSPDV", "danhMucChiTietSPDV", "danhMucSPDV_EN", "soLuongSPDV"],
            raw: true,
            transaction,
        }).catch(() => []),
        DonDangKy_QuyenUuTien.findAll({
            where: { maDonDangKy: don.maDonDangKy },
            order: [["thuTu", "ASC"]],
            raw: true,
            transaction,
        }).catch(() => []),
    ]);

    const dsNhomSPDV = spdvRows.map((s) => s.maSPDV).filter(Boolean).join(", ") || null;
    const chiTietParts = spdvRows
        .map((s) => {
            if (!s.danhMucChiTietSPDV) return null;
            return `Nhóm ${s.maSPDV}: ${s.danhMucChiTietSPDV}`;
        })
        .filter(Boolean);
    const chiTietNhomSPDV = chiTietParts.length > 0 ? chiTietParts.join("\n") : null;

    const thongTinQuyenUuTien = qutRows.length > 0
        ? qutRows.map((q) => ({
              thuTu: q.thuTu,
              soDonUuTien: q.soDonUuTien,
              ngayUuTien: q.ngayUuTien,
              maQuocGiaUuTien: q.maQuocGiaUuTien,
              coSoUuTien: q.coSoUuTien,
          }))
        : null;

    return {
        idDaiDienSHTT: don.idDaiDienSHTT || null,
        daiDienSHTT: don.daiDienSHTT || null,
        mauSacNH: don.mauSacYeuCauBaoHo || null,
        moTaNhanHieu: don.moTaNhanHieu || null,
        tuyenBoLoaiTruBaoHo: don.tuyenBoLoaiTruBaoHo || null,
        maPhanLoaiVienna: don.maPhanLoaiVienna || null,
        loaiNhanHieu: don.loaiNhanHieu || null,
        kenhNopDon: don.kenhNopDon || "QUOC_GIA",
        soDangKyQuocTe: don.soDangKyQuocTe || null,
        dsNhomSPDV,
        chiTietNhomSPDV,
        thongTinQuyenUuTien,
    };
};
