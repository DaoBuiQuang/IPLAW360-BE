import { NhanHieu } from "../../models/nhanHieuModel.js";
// import { TaiLieu } from "../../models/taiLieuModel.js";
import { Op, literal } from "sequelize";
import { sendGenericNotification } from "../../utils/notificationHelper.js";
import { SanPham_DichVu } from "../../models/sanPham_DichVuModel.js";
import cron from 'node-cron';
import { Sequelize } from "sequelize";
import { HoSo_VuViec } from "../../models/hoSoVuViecModel.js";
import { KhachHangCuoi } from "../../models/khanhHangCuoiModel.js";
import { DonDangKyNhanHieu_KH } from "../../models/KH/donDangKyNhanHieu_KHModel.js";
import { LichSuThamDinh_KH } from "../../models/KH/lichSuThamDinh_KHModel.js";
import { DonDK_SPDV_KH } from "../../models/KH/donDK_SPDVModel_KHModel.js";
import { TaiLieu_KH } from "../../models/KH/taiLieuKH_Model.js";
import { LichSuGiaHan_KH } from "../../models/KH/lichSuGiaHan_KH.js";
import crypto from "crypto";
import { VuViec } from "../../models/vuViecModel.js";
import { DoiTac } from "../../models/doiTacModel.js";
import { GCN_NH_KH } from "../../models/GCN_NH_KHModel.js";
import { GiayUyQuyen } from "../../models/GiayUyQuyenModel.js";
import { DonSuaDoi_NH_KH } from "../../models/KH_SuaDoi_NH/donSuaDoiNH_KHModel.js";
import { DonCQSH_KH } from "../../models/KH_ChuyenQuyenSH/donCQSH_KHModel.js";
import { DonTachNH_KH } from "../../models/index.js";
import {
    todayKH,
    computeHanHoanThanhTaiLieuKH,
    validatePriorityWindow,
    computeHanTraLoiTuChoiKH,
    computeHanGiaHanTuChoiKH,
    computeAffidavitWindow,
    computeRenewalWindowKH,
    computeHanPhanDoiSauCapBang,
    resolveLaVanBangDienTuKH,
} from "../../utils/gcnCamDateHelper.js";
import { saveBase64ToCategory, isBrandImageRefPresent } from "../../utils/fileStorageHelper.js";
import dayjs from "dayjs";
import { autoRejectExpiredDonSuaDoi_KH, getDonKHLineageGraph } from "./donSuaDoi_NH_KHController.js";
import { autoRejectExpiredDonCQSH_KH } from "./donCQSH_NH_KHController.js";
import { sequelize } from "../../config/db.js";
import { fixMojibake } from "../../utils/fixEncoding.js";
import { safeUpsertNhanHieuForDon } from "../../utils/vnTrademarkHelper.js";

const hasNonEmptyValue = (val) =>
    val !== undefined && val !== null && String(val).trim() !== "";

const cleanString = (val) => (hasNonEmptyValue(val) ? String(val).trim() : null);

const cleanInt = (val) => {
    if (!hasNonEmptyValue(val)) return null;
    const n = Number(val);
    return Number.isInteger(n) ? n : null;
};

const cleanDateOnly = (val) => {
    if (!hasNonEmptyValue(val)) return null;
    const d = dayjs(val);
    return d.isValid() ? d.format("YYYY-MM-DD") : null;
};

const resolveNgayKQThamDinhDuKienKH = (source = {}) => {
    const hasMain =
        Object.prototype.hasOwnProperty.call(source, "ngayKQThamDinh_DuKien") &&
        source.ngayKQThamDinh_DuKien !== undefined;
    const hasAlias =
        Object.prototype.hasOwnProperty.call(source, "ngayKQThamDinhND_DuKien") &&
        source.ngayKQThamDinhND_DuKien !== undefined;
    if (!hasMain && !hasAlias) return { provided: false, value: null };
    const raw = hasNonEmptyValue(source.ngayKQThamDinh_DuKien)
        ? source.ngayKQThamDinh_DuKien
        : (hasAlias ? source.ngayKQThamDinhND_DuKien : source.ngayKQThamDinh_DuKien);
    return { provided: true, value: cleanDateOnly(raw) };
};

const toIsoDateOnly = (val) => {
    if (!val) return null;
    if (typeof val === "string" && /^\d{4}-\d{2}-\d{2}/.test(val.trim())) {
        return val.trim().slice(0, 10);
    }
    const date = new Date(val);
    if (isNaN(date.getTime())) return null;
    return date.toISOString().split("T")[0];
};

const tinhHanXuLy = (app, computedHanTraLoi = null) => {
    if (
        String(app.trangThaiVuViec) === "5" ||
        Boolean(app.soBang) ||
        Boolean(app.idGCN_NH) ||
        Boolean(app.ngayKQThamDinh) ||
        Boolean(computedHanTraLoi)
    ) {
        return null;
    }

    if (!app.ngayHoanThanhHoSoTaiLieu && app.ngayHoanThanhHoSoTaiLieu_DuKien) {
        return toIsoDateOnly(app.ngayHoanThanhHoSoTaiLieu_DuKien);
    }

    if (app.ngayHoanThanhHoSoTaiLieu && app.ngayKQThamDinh_DuKien) {
        return toIsoDateOnly(app.ngayKQThamDinh_DuKien);
    }

    return null;
};

export const tinhHanTraLoi = async (app, transaction = null) => {
    if (
        String(app.trangThaiVuViec) === "5" ||
        Boolean(app.soBang) ||
        Boolean(app.idGCN_NH) ||
        Boolean(app.ngayKQThamDinh)
    ) {
        return null;
    }

    const lichSu = await LichSuThamDinh_KH.findOne({
        where: { maDonDangKy: app.maDonDangKy },
        order: [
            ["lanThamDinh", "DESC"],
            ["id", "DESC"],
        ],
        transaction,
    });

    if (!lichSu) return null;

    // Nếu đã trả lời TB từ chối -> không còn "Hạn trả lời Cục"
    if (lichSu.ngayTraLoiThongBaoTuChoi) return null;

    // Tách query nhẹ để tránh lỗi LIMIT 1 khi JOIN 1-N trong Sequelize
    const latestGiaHan = await LichSuGiaHan_KH.findOne({
        where: { idLichSuThamDinh: lichSu.id },
        order: [
            ["lanGiaHan", "DESC"],
            ["id", "DESC"],
        ],
        transaction,
    });

    const han = latestGiaHan?.hanTraLoiGiaHan || lichSu.hanTraLoiGiaHan || lichSu.hanTraLoi;
    return toIsoDateOnly(han);
};


let khAutoRejectInFlight = false;

const triggerKhAutoRejectBackground = () => {
    if (khAutoRejectInFlight) return;
    khAutoRejectInFlight = true;
    Promise.all([autoRejectExpiredDonSuaDoi_KH(), autoRejectExpiredDonCQSH_KH()])
        .catch((err) => {
            console.error("Lỗi background auto-reject KH:", err?.message || err);
        })
        .finally(() => {
            khAutoRejectInFlight = false;
        });
};

const getModelTableName = (Model) => {
    const t = Model.getTableName();
    return typeof t === "string" ? t : t.tableName;
};

const escapeLike = (val) =>
    String(val ?? "")
        .trim()
        .replace(/\\/g, "\\\\")
        .replace(/%/g, "\\%")
        .replace(/_/g, "\\_");

const ALLOWED_KH_DATE_FIELDS = new Set([
    "ngayNopDon",
    "ngayGuiBangChoKhachHang",
    "ngayHetHanBang",
    "ngayCapBang",
    "ngayHoanThanhHoSoTaiLieu",
    "ngayHoanThanhHoSoTaiLieu_DuKien",
    "ngayKQThamDinh",
    "ngayKQThamDinh_DuKien",
    "ngayKQThamDinh_DK_SauKN",
    "ngayNhanBang",
    "ngayTiepNhan",
    "ngayXuLy",
    "hanTraLoi",
    "hanXuLy",
    "createdAt",
    "updatedAt",
]);

const isValidDateInput = (val) => {
    if (typeof val !== "string") return false;
    const trimmed = val.trim();
    const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?)?$/);
    if (!match) return false;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return false;
    const dt = new Date(Date.UTC(year, month - 1, day));
    return (
        dt.getUTCFullYear() === year &&
        dt.getUTCMonth() === month - 1 &&
        dt.getUTCDate() === day
    );
};

const KH_LIST_BASE_ATTRIBUTES = [
    "maDonDangKy",
    "loaiDon",
    "donGoc",
    "laDonTiepNhan",
    "laDonChiDinhNghiepVu",
    "trangThaiDon",
    "trangThaiHoSoKH",
    "kenhNopDon",
    "trangThaiVuViec",
    "idGCN_NH",
    "hanXuLy",
    "hanTraLoi",
    "maNhanHieu",
    "idKhachHang",
    "idDoiTac",
];

const KH_FIELD_TO_COLUMNS = {
    maHoSoVuViec: ["maHoSoVuViec"],
    maHoSo: ["maHoSo"],
    soDon: ["soDon"],
    ngayNopDon: ["ngayNopDon"],
    ngayHoanThanhHoSoTaiLieu: ["ngayHoanThanhHoSoTaiLieu"],
    ngayHoanThanhHoSoTaiLieu_DuKien: ["ngayHoanThanhHoSoTaiLieu_DuKien"],
    trangThaiHoanThienHoSoTaiLieu: ["ngayHoanThanhHoSoTaiLieu", "ngayHoanThanhHoSoTaiLieu_DuKien"],
    ngayKQThamDinh: ["ngayKQThamDinh"],
    ngayKQThamDinh_DuKien: ["ngayKQThamDinh_DuKien"],
    ngayKQThamDinh_DK_SauKN: ["ngayKQThamDinh_DK_SauKN"],
    ngayNhanBang: ["ngayNhanBang"],
    soBang: ["soBang"],
    ngayCapBang: ["ngayCapBang"],
    ngayHetHanBang: ["ngayHetHanBang"],
    ngayGuiBangChoKhachHang: ["ngayGuiBangChoKhachHang"],
};

const GCN_LIST_OPTIONAL_FIELDS = [
    "hanNopTuyenThe",
    "hanChotNopTuyenThe",
    "ngayMoNopTuyenThe",
    "laVanBangDienTu",
    "tinhTrangAffidavit",
];

export const getAllApplication_KH = async (req, res) => {
    try {
        const {
            maSPDVList,
            maNhanHieu,
            trangThaiDon,
            trangThaiVuViec,
            trangThaiTaiLieu,
            trangThaiHoSoKH,
            kenhNopDon,
            loaiDon,
            searchText,
            fields = [],
            filterCondition = {},
            customerName,
            partnerName,
            brandName,
            maNguoiXuLy1,
            pageIndex = 1,
            pageSize = 20,
        } = req.body || {};

        const safePageIndex = Math.max(1, Number.parseInt(pageIndex, 10) || 1);
        const safePageSize = Math.min(Math.max(1, Number.parseInt(pageSize, 10) || 20), 100);
        const offset = (safePageIndex - 1) * safePageSize;

        const effectiveCustomerName = cleanString(customerName || req.body?.tenKhachHang || req.body?.maKhachHang);
        const effectivePartnerName = cleanString(partnerName || req.body?.tenDoiTac || req.body?.maDoiTac);
        const effectiveBrandName = cleanString(brandName || req.body?.tenNhanHieu);

        const requestedFields = Array.isArray(fields)
            ? [...new Set(fields.filter((f) => typeof f === "string"))]
            : [];
        if (!requestedFields.includes("maDonDangKy")) requestedFields.push("maDonDangKy");
        if (!requestedFields.includes("donGoc")) requestedFields.push("donGoc");
        if (!requestedFields.includes("loaiDon")) requestedFields.push("loaiDon");
        if (requestedFields.includes("trangThaiHoanThienHoSoTaiLieu")) {
            if (!requestedFields.includes("taiLieuChuaNop")) requestedFields.push("taiLieuChuaNop");
            if (!requestedFields.includes("ngayHoanThanhHoSoTaiLieu_DuKien")) {
                requestedFields.push("ngayHoanThanhHoSoTaiLieu_DuKien");
            }
        }
        if (!requestedFields.includes("hanXuLy")) requestedFields.push("hanXuLy");

        const safeFilterCondition =
            filterCondition && typeof filterCondition === "object" ? filterCondition : {};

        const {
            selectedField,
            fromDate,
            toDate,
            hanXuLyFilter,
            hanTraLoiFilter,
            sortByHanXuLy,
            sortByHanTraLoi,
            sortByUpdatedAt,
            sortByCreatedAt,
        } = safeFilterCondition;

        // Validate selectedField (whitelist) và định dạng ngày trước khi truy vấn
        const trimmedSelectedField = cleanString(selectedField);
        if (trimmedSelectedField && !ALLOWED_KH_DATE_FIELDS.has(trimmedSelectedField)) {
            return res.status(400).json({ message: "Trường lọc ngày (selectedField) không hợp lệ" });
        }

        const fromDateStr = cleanString(fromDate);
        const toDateStr = cleanString(toDate);
        if (trimmedSelectedField && (fromDateStr || toDateStr)) {
            if (fromDateStr && !isValidDateInput(fromDateStr)) {
                return res.status(400).json({ message: "Định dạng ngày lọc (fromDate/toDate) không hợp lệ" });
            }
            if (toDateStr && !isValidDateInput(toDateStr)) {
                return res.status(400).json({ message: "Định dạng ngày lọc (fromDate/toDate) không hợp lệ" });
            }
        }

        // Kích hoạt tự động từ chối bất đồng bộ (không block luồng đọc)
        triggerKhAutoRejectBackground();

        const whereCondition = {};
        const andConditions = [];
        const replacements = {};

        if (maNhanHieu) whereCondition.maNhanHieu = maNhanHieu;
        if (trangThaiDon) whereCondition.trangThaiDon = trangThaiDon;
        if (trangThaiVuViec) whereCondition.trangThaiVuViec = trangThaiVuViec;
        const effectiveTrangThaiHoSoKH = trangThaiHoSoKH || safeFilterCondition?.trangThaiHoSoKH;
        const effectiveKenhNopDon = kenhNopDon || safeFilterCondition?.kenhNopDon;
        if (effectiveTrangThaiHoSoKH) whereCondition.trangThaiHoSoKH = effectiveTrangThaiHoSoKH;
        if (effectiveKenhNopDon) whereCondition.kenhNopDon = effectiveKenhNopDon;

        if (loaiDon === "DANG_SUA_DOI") {
            const sdTable = getModelTableName(DonSuaDoi_NH_KH);
            andConditions.push(
                literal(
                    `EXISTS (SELECT 1 FROM \`${sdTable}\` AS \`sd\` WHERE \`sd\`.\`maDonDangKyGoc\` = \`DonDangKyNhanHieu_KH\`.\`maDonDangKy\` AND \`sd\`.\`trangThaiDuyet\` = 0)`
                )
            );
        } else if (loaiDon === "DANG_CHUYEN_QUYEN") {
            const cqTable = getModelTableName(DonCQSH_KH);
            andConditions.push(
                literal(
                    `EXISTS (SELECT 1 FROM \`${cqTable}\` AS \`cq\` WHERE \`cq\`.\`maDonDangKyGoc\` = \`DonDangKyNhanHieu_KH\`.\`maDonDangKy\` AND \`cq\`.\`trangThaiDuyet\` = 0)`
                )
            );
        } else if (loaiDon) {
            whereCondition.loaiDon = loaiDon;
        }

        if (maNguoiXuLy1) whereCondition.maNguoiXuLy1 = maNguoiXuLy1;
        if (trangThaiTaiLieu) {
            if (Number(trangThaiTaiLieu) === 1) {
                // Chưa hoàn thành
                whereCondition.ngayHoanThanhHoSoTaiLieu = { [Op.is]: null };
            } else if (Number(trangThaiTaiLieu) === 2) {
                // Đã hoàn thành
                whereCondition.ngayHoanThanhHoSoTaiLieu = { [Op.not]: null };
            }
        }

        // Lọc maSPDVList bằng EXISTS (không JOIN 1-N ở Pha 1 để tránh nhân dòng và sai COUNT/LIMIT)
        const normalizedSpdvList = Array.isArray(maSPDVList)
            ? [...new Set(maSPDVList.map((v) => cleanString(v)).filter(Boolean))]
            : [];
        if (normalizedSpdvList.length > 0) {
            const spdvTable = getModelTableName(DonDK_SPDV_KH);
            andConditions.push(
                literal(
                    `EXISTS (SELECT 1 FROM \`${spdvTable}\` AS \`sp\` WHERE \`sp\`.\`maDonDangKy\` = \`DonDangKyNhanHieu_KH\`.\`maDonDangKy\` AND \`sp\`.\`maSPDV\` IN (:maSPDVList))`
                )
            );
            replacements.maSPDVList = normalizedSpdvList;
        }

        // 🔍 Tìm kiếm (an toàn chống SQL Injection và wildcard LIKE)
        const trimmedSearch = cleanString(searchText);
        if (trimmedSearch) {
            const escapedRaw = escapeLike(trimmedSearch);
            const escapedClean = escapeLike(trimmedSearch.replace(/-/g, ""));
            andConditions.push({
                [Op.or]: [
                    { soDon: { [Op.like]: `%${escapedRaw}%` } },
                    Sequelize.where(
                        Sequelize.fn("REPLACE", Sequelize.col("DonDangKyNhanHieu_KH.soDon"), "-", ""),
                        { [Op.like]: `%${escapedClean}%` }
                    ),
                    { maHoSo: { [Op.like]: `%${escapedRaw}%` } },
                    Sequelize.where(
                        Sequelize.fn("REPLACE", Sequelize.col("DonDangKyNhanHieu_KH.maHoSo"), "-", ""),
                        { [Op.like]: `%${escapedClean}%` }
                    ),
                ],
            });
        }

        // Lọc theo field ngày được chọn (đã whitelist & validate)
        if (trimmedSelectedField && fromDateStr && toDateStr) {
            whereCondition[trimmedSelectedField] = { [Op.between]: [fromDateStr, toDateStr] };
        }

        // ====== Lọc hạn trả lời ======
        const todayStart = dayjs().startOf("day");
        const todayStr = todayStart.format("YYYY-MM-DD");

        if (hanTraLoiFilter) {
            andConditions.push({ trangThaiVuViec: { [Op.ne]: "5" } });
            let from = null;
            let to = null;

            switch (hanTraLoiFilter) {
                case "<7":
                    from = todayStr;
                    to = todayStart.add(7, "day").format("YYYY-MM-DD");
                    break;
                case "<15":
                    from = todayStr;
                    to = todayStart.add(15, "day").format("YYYY-MM-DD");
                    break;
                case "<30":
                    from = todayStr;
                    to = todayStart.add(30, "day").format("YYYY-MM-DD");
                    break;
                case "overdue":
                    to = todayStr;
                    break;
            }

            if (from && to) {
                whereCondition.hanTraLoi = { [Op.between]: [from, to] };
            } else if (to) {
                whereCondition.hanTraLoi = { [Op.lt]: to };
            }
        }

        // ====== Lọc hạn xử lý ======
        if (hanXuLyFilter) {
            andConditions.push({ trangThaiVuViec: { [Op.ne]: "5" } });
            let from = null;
            let to = null;

            switch (hanXuLyFilter) {
                case "<7":
                    from = todayStr;
                    to = todayStart.add(7, "day").format("YYYY-MM-DD");
                    break;
                case "<15":
                    from = todayStr;
                    to = todayStart.add(15, "day").format("YYYY-MM-DD");
                    break;
                case "<30":
                    from = todayStr;
                    to = todayStart.add(30, "day").format("YYYY-MM-DD");
                    break;
                case "overdue":
                    to = todayStr;
                    break;
            }

            if (from && to) {
                whereCondition.hanXuLy = { [Op.between]: [from, to] };
            } else if (to) {
                whereCondition.hanXuLy = { [Op.lt]: to };
            }
        }

        if (andConditions.length > 0) {
            whereCondition[Op.and] = andConditions;
        }

        // ====== ORDER ======
        const order = [];
        if (sortByHanTraLoi) {
            // Đưa đơn đã đóng xuống cuối, NULL xuống cuối để đơn quá hạn nổi lên đầu trang 1
            order.push([
                Sequelize.literal("CASE WHEN `DonDangKyNhanHieu_KH`.`trangThaiVuViec` = '5' THEN 1 ELSE 0 END"),
                "ASC",
            ]);
            order.push([Sequelize.literal("`DonDangKyNhanHieu_KH`.`hanTraLoi` IS NULL"), "ASC"]);
            order.push([Sequelize.col("DonDangKyNhanHieu_KH.hanTraLoi"), "ASC"]);
        }
        if (sortByHanXuLy) {
            order.push([
                Sequelize.literal("CASE WHEN `DonDangKyNhanHieu_KH`.`trangThaiVuViec` = '5' THEN 1 ELSE 0 END"),
                "ASC",
            ]);
            order.push([Sequelize.literal("`DonDangKyNhanHieu_KH`.`hanXuLy` IS NULL"), "ASC"]);
            order.push([Sequelize.col("DonDangKyNhanHieu_KH.hanXuLy"), "ASC"]);
        }
        if (!sortByHanTraLoi && !sortByHanXuLy) {
            order.push([
                Sequelize.literal("CASE WHEN COALESCE(`DonDangKyNhanHieu_KH`.`donGoc`, 0) = 1 THEN 1 ELSE 0 END"),
                "ASC",
            ]);
            if (sortByCreatedAt && !sortByUpdatedAt) {
                order.push(["createdAt", "DESC"], ["updatedAt", "DESC"]);
            } else {
                order.push(["updatedAt", "DESC"], ["createdAt", "DESC"]);
            }
        }

        // ====== PHA 1: Lọc, đếm và phân trang lấy đúng danh sách maDonDangKy ======
        const filterIncludes = [];
        if (effectiveBrandName) {
            const escapedBrand = escapeLike(effectiveBrandName);
            filterIncludes.push({
                model: NhanHieu,
                as: "nhanHieu",
                attributes: [],
                required: true,
                where: { tenNhanHieu: { [Op.like]: `%${escapedBrand}%` } },
            });
        }
        if (effectiveCustomerName) {
            const escapedCustomer = escapeLike(effectiveCustomerName);
            filterIncludes.push({
                model: KhachHangCuoi,
                as: "khachHang",
                attributes: [],
                required: true,
                where: {
                    [Op.or]: [
                        { tenKhachHang: { [Op.like]: `%${escapedCustomer}%` } },
                        { maKhachHang: { [Op.like]: `%${escapedCustomer}%` } },
                    ],
                },
            });
        }
        if (effectivePartnerName) {
            const escapedPartner = escapeLike(effectivePartnerName);
            filterIncludes.push({
                model: DoiTac,
                as: "doitac",
                attributes: [],
                required: true,
                where: {
                    [Op.or]: [
                        { tenDoiTac: { [Op.like]: `%${escapedPartner}%` } },
                        { maDoiTac: { [Op.like]: `%${escapedPartner}%` } },
                    ],
                },
            });
        }

        const hasFilterIncludes = filterIncludes.length > 0;
        const hasReplacements = Object.keys(replacements).length > 0;

        const [totalItems, idRows] = await Promise.all([
            DonDangKyNhanHieu_KH.count({
                where: whereCondition,
                ...(hasFilterIncludes ? { include: filterIncludes } : {}),
                ...(hasReplacements ? { replacements } : {}),
            }),
            DonDangKyNhanHieu_KH.findAll({
                where: whereCondition,
                ...(hasFilterIncludes ? { include: filterIncludes } : {}),
                ...(hasReplacements ? { replacements } : {}),
                attributes: ["maDonDangKy"],
                order,
                limit: safePageSize,
                offset,
                subQuery: false,
                raw: true,
            }),
        ]);

        const pagedIds = idRows.map((r) => r.maDonDangKy).filter(Boolean);
        if (totalItems === 0 || pagedIds.length === 0) {
            return res.status(200).json({
                data: [],
                pagination: {
                    totalItems,
                    totalPages: Math.ceil(totalItems / safePageSize),
                    pageIndex: safePageIndex,
                    pageSize: safePageSize,
                },
            });
        }

        // ====== PHA 2: Tải dữ liệu chi tiết cho tối đa pagedIds (song song) ======
        const selectAttrs = new Set(KH_LIST_BASE_ATTRIBUTES);
        for (const f of requestedFields) {
            const cols = KH_FIELD_TO_COLUMNS[f];
            if (cols) {
                for (const c of cols) selectAttrs.add(c);
            }
        }

        const needTenNhanHieu = requestedFields.includes("tenNhanHieu");
        const needLinkAnh = requestedFields.includes("linkAnh");
        const needTenKhachHang = requestedFields.includes("tenKhachHang");
        const needTenDoiTac = requestedFields.includes("tenDoiTac");
        const needSpdvBatch = requestedFields.includes("dsSPDV");
        const needTaiLieuBatch =
            requestedFields.includes("taiLieuChuaNop") ||
            requestedFields.includes("trangThaiHoanThienHoSoTaiLieu");
        const needGcnBatch = GCN_LIST_OPTIONAL_FIELDS.some((f) => requestedFields.includes(f));

        const phase2Includes = [];
        if (needTenNhanHieu || needLinkAnh) {
            const nhanHieuAttrs = [];
            if (needTenNhanHieu) nhanHieuAttrs.push("tenNhanHieu");
            if (needLinkAnh) nhanHieuAttrs.push("linkAnh");
            phase2Includes.push({
                model: NhanHieu,
                as: "nhanHieu",
                attributes: nhanHieuAttrs,
                required: false,
            });
        }
        if (needTenKhachHang) {
            phase2Includes.push({
                model: KhachHangCuoi,
                as: "khachHang",
                attributes: ["tenKhachHang", "maKhachHang"],
                required: false,
            });
        }
        if (needTenDoiTac) {
            phase2Includes.push({
                model: DoiTac,
                as: "doitac",
                attributes: ["tenDoiTac", "maDoiTac"],
                required: false,
            });
        }

        const [appsUnordered, spdvRows, taiLieuRows, pendingSDs, pendingCQs] = await Promise.all([
            DonDangKyNhanHieu_KH.findAll({
                where: { maDonDangKy: { [Op.in]: pagedIds } },
                attributes: Array.from(selectAttrs),
                ...(phase2Includes.length ? { include: phase2Includes } : {}),
                raw: true,
                nest: true,
            }),
            needSpdvBatch
                ? DonDK_SPDV_KH.findAll({
                    where: { maDonDangKy: { [Op.in]: pagedIds } },
                    attributes: ["maDonDangKy", "maSPDV"],
                    raw: true,
                })
                : Promise.resolve([]),
            needTaiLieuBatch
                ? TaiLieu_KH.findAll({
                    where: {
                        maDonDangKy: { [Op.in]: pagedIds },
                        trangThai: "Chưa nộp",
                    },
                    attributes: ["maDonDangKy", "tenTaiLieu"],
                    raw: true,
                })
                : Promise.resolve([]),
            DonSuaDoi_NH_KH.findAll({
                where: {
                    maDonDangKyGoc: { [Op.in]: pagedIds },
                    trangThaiDuyet: 0,
                },
                attributes: ["maDonDangKyGoc"],
                raw: true,
            }),
            DonCQSH_KH.findAll({
                where: {
                    maDonDangKyGoc: { [Op.in]: pagedIds },
                    trangThaiDuyet: 0,
                },
                attributes: ["maDonDangKyGoc"],
                raw: true,
            }),
        ]);

        const appById = new Map(appsUnordered.map((a) => [a.maDonDangKy, a]));
        const applications = pagedIds.map((id) => appById.get(id)).filter(Boolean);

        // Batch query metadata GCN_NH_KH (1 query WHERE id IN (...), không kéo anhBang)
        const gcnMetaMap = new Map();
        if (needGcnBatch) {
            const gcnIds = [...new Set(applications.map((a) => a.idGCN_NH).filter(Boolean))];
            if (gcnIds.length > 0) {
                const gcnRows = await GCN_NH_KH.findAll({
                    where: {
                        id: { [Op.in]: gcnIds },
                        daXoa: { [Op.ne]: true },
                    },
                    attributes: [
                        "id",
                        "ngayMoNopTuyenThe",
                        "hanChotNopTuyenThe",
                        "hanNopTuyenThe",
                        "laVanBangDienTu",
                        "tinhTrangAffidavit",
                    ],
                    raw: true,
                });
                for (const g of gcnRows) {
                    gcnMetaMap.set(Number(g.id), g);
                }
            }
        }

        const spdvMap = new Map();
        for (const sp of spdvRows) {
            if (!spdvMap.has(sp.maDonDangKy)) spdvMap.set(sp.maDonDangKy, []);
            spdvMap.get(sp.maDonDangKy).push({ maSPDV: sp.maSPDV });
        }

        const taiLieuMap = new Map();
        for (const tl of taiLieuRows) {
            if (!taiLieuMap.has(tl.maDonDangKy)) taiLieuMap.set(tl.maDonDangKy, []);
            taiLieuMap.get(tl.maDonDangKy).push({ tenTaiLieu: tl.tenTaiLieu });
        }

        const pendingSuaDoiSet = new Set(pendingSDs.map((sd) => sd.maDonDangKyGoc));
        const pendingChuyenQuyenSet = new Set(pendingCQs.map((cq) => cq.maDonDangKyGoc));

        const fieldMap = {
            maDonDangKy: (app) => app.maDonDangKy,
            loaiDon: (app) => app.loaiDon,
            maHoSoVuViec: (app) => app.maHoSoVuViec,
            soDon: (app) => app.soDon,
            tenNhanHieu: (app) =>
                app.nhanHieu?.tenNhanHieu != null ? fixMojibake(app.nhanHieu.tenNhanHieu) : null,
            tenKhachHang: (app) =>
                app.khachHang?.tenKhachHang != null ? fixMojibake(app.khachHang.tenKhachHang) : null,
            tenDoiTac: (app) =>
                app.doitac?.tenDoiTac != null ? fixMojibake(app.doitac.tenDoiTac) : null,
            tinhTrangDon: (app) => app.trangThaiDon,
            trangThaiDon: (app) => app.trangThaiDon,
            trangThaiHoSoKH: (app) => app.trangThaiHoSoKH || null,
            kenhNopDon: (app) => app.kenhNopDon || null,
            ngayNopDon: (app) => app.ngayNopDon,
            ngayHoanThanhHoSoTaiLieu: (app) => app.ngayHoanThanhHoSoTaiLieu,
            ngayKQThamDinh: (app) => app.ngayKQThamDinh ?? null,
            ngayKQThamDinhHinhThuc: () => null,
            ngayCongBoDon: () => null,
            ngayKQThamDinhND: () => null,
            ngayTraLoiKQThamDinhND: () => null,
            ngayThongBaoCapBang: () => null,
            hanNopPhiCapBang: () => null,
            ngayNopPhiCapBang: () => null,
            ngayNhanBang: (app) => app.ngayNhanBang,
            soBang: (app) => app.soBang,
            ngayCapBang: (app) => app.ngayCapBang,
            ngayHetHanBang: (app) => app.ngayHetHanBang,
            ngayGuiBangChoKhachHang: (app) => app.ngayGuiBangChoKhachHang,
            ngayMoNopTuyenThe: (app) =>
                app.idGCN_NH ? (gcnMetaMap.get(Number(app.idGCN_NH))?.ngayMoNopTuyenThe || null) : null,
            hanChotNopTuyenThe: (app) =>
                app.idGCN_NH ? (gcnMetaMap.get(Number(app.idGCN_NH))?.hanChotNopTuyenThe || null) : null,
            hanNopTuyenThe: (app) => {
                if (!app.idGCN_NH) return null;
                const g = gcnMetaMap.get(Number(app.idGCN_NH));
                return g?.hanNopTuyenThe || g?.hanChotNopTuyenThe || null;
            },
            laVanBangDienTu: (app) =>
                app.idGCN_NH && gcnMetaMap.has(Number(app.idGCN_NH))
                    ? Boolean(gcnMetaMap.get(Number(app.idGCN_NH)).laVanBangDienTu)
                    : false,
            tinhTrangAffidavit: (app) =>
                app.idGCN_NH ? (gcnMetaMap.get(Number(app.idGCN_NH))?.tinhTrangAffidavit || null) : null,
            trangThaiHoanThienHoSoTaiLieu: (app) => {
                if (app.ngayHoanThanhHoSoTaiLieu) return "Hoàn thành";
                return app.trangThaiHoanThienHoSoTaiLieu || "Chưa hoàn thành";
            },
            ngayHoanThanhHoSoTaiLieu_DuKien: (app) => app.ngayHoanThanhHoSoTaiLieu_DuKien,
            taiLieuChuaNop: (app) => taiLieuMap.get(app.maDonDangKy) || [],
            dsSPDV: (app) => spdvMap.get(app.maDonDangKy) || [],
            hanXuLy: (app) => (app.trangThaiVuViec === "5" ? null : app.hanXuLy),
            hanTraLoi: (app) => (app.trangThaiVuViec === "5" ? null : app.hanTraLoi),
            trangThaiVuViec: (app) => app.trangThaiVuViec,
            linkAnh: (app) => app.nhanHieu?.linkAnh || null,
            donGoc: (app) => app.donGoc,
            laDonTiepNhan: (app) => Boolean(app.laDonTiepNhan),
            laDonChiDinhNghiepVu: (app) => Boolean(app.laDonChiDinhNghiepVu),
        };

        const result = applications.map((app) => {
            const row = {};
            requestedFields.forEach((field) => {
                if (fieldMap[field]) {
                    row[field] = fieldMap[field](app);
                }
            });

            row.loaiDon = app.loaiDon ?? 1;
            row.donGoc = app.donGoc ?? 0;
            row.laDonTiepNhan = Boolean(app.laDonTiepNhan);
            row.laDonChiDinhNghiepVu = Boolean(app.laDonChiDinhNghiepVu);
            row.tinhTrangDon = app.trangThaiDon;
            row.trangThaiDon = app.trangThaiDon;
            row.trangThaiHoSoKH = app.trangThaiHoSoKH || null;
            row.kenhNopDon = app.kenhNopDon || null;
            row.trangThaiVuViec = app.trangThaiVuViec;
            row.dangSuaDoi = pendingSuaDoiSet.has(app.maDonDangKy);
            row.dangChuyenQuyen = pendingChuyenQuyenSet.has(app.maDonDangKy);

            return row;
        });

        res.status(200).json({
            data: result,
            pagination: {
                totalItems,
                totalPages: Math.ceil(totalItems / safePageSize),
                pageIndex: safePageIndex,
                pageSize: safePageSize,
            },
        });
    } catch (error) {
        console.error("Lỗi getAllApplication_KH:", error);
        res.status(500).json({ message: error.message });
    }
};



export const getApplicationById_KH = async (req, res) => {
    try {
        const { maDonDangKy } = req.body;
        if (!maDonDangKy) return res.status(400).json({ message: "Thiếu mã đơn đăng ký" });

        const don = await DonDangKyNhanHieu_KH.findOne({
            where: { maDonDangKy },
            include: [
                {
                    model: TaiLieu_KH,
                    as: "taiLieuChuaNop_KH",
                    required: false,
                    attributes: ["maTaiLieu", "tenTaiLieu", "linkTaiLieu", "trangThai", "loaiBanNop", "hanNopBanGoc", "ngayNopBanGoc", "daCongChung"]
                },
                {
                    model: DonDK_SPDV_KH,
                    as: "DonDK_SPDV_KH",
                    required: false,
                    attributes: ["maSPDV", "danhMucChiTietSPDV"],
                    include: [
                        {
                            model: SanPham_DichVu,
                            as: "SanPham_DichVu",
                            required: false,
                            attributes: ["maSPDV", "tenSPDV"],
                        },
                    ],
                },
                {
                    model: NhanHieu,
                    as: "nhanHieu",
                    required: false,
                    attributes: ["maNhanHieu", "tenNhanHieu", "linkAnh"]
                },
                {
                    model: LichSuThamDinh_KH,
                    as: "lichSuThamDinh",
                    required: false,
                    attributes: {
                        exclude: ['createdAt', 'updatedAt']
                    },
                    include: [
                        {
                            model: LichSuGiaHan_KH,
                            as: "giaHanList", // tên alias phải khớp với định nghĩa quan hệ
                            required: false,
                            attributes: { exclude: ['createdAt', 'updatedAt'] }
                        }
                    ]
                }
            ]
        });


        if (!don) return res.status(404).json({ message: "Không tìm thấy đơn đăng ký" });

        const plainDon = don.toJSON();

        // lấy thông tin VuViec bằng maHoSo (guard null cho đơn tiếp nhận)
        if (plainDon.maHoSo) {
            const vuViecs = await VuViec.findAll({
                where: { maHoSo: plainDon.maHoSo },
                attributes: [
                    "id",
                    "maHoSo",
                    "tenVuViec",
                    "soDon",
                    "idKhachHang",
                    "ngayTaoVV",
                    "deadline",
                    "softDeadline",
                    "soTien",
                    "xuatBill",
                    "isMainCase",
                    "maNguoiXuLy"
                ],
                order: [["createdAt", "DESC"]]
            });
            plainDon.vuViec = vuViecs.map(v => v.toJSON());
        } else {
            plainDon.vuViec = [];
        }
        plainDon.laDonTiepNhan = Boolean(plainDon.laDonTiepNhan);
        plainDon.laDonChiDinhNghiepVu = Boolean(plainDon.laDonChiDinhNghiepVu);
        plainDon.spdvDetails = Array.isArray(plainDon.DonDK_SPDV_KH)
            ? plainDon.DonDK_SPDV_KH.map(sp => ({
                maSPDV: sp.maSPDV,
                tenSPDV: sp.SanPham_DichVu?.tenSPDV || null,
                danhMucChiTietSPDV: sp.danhMucChiTietSPDV || null,
            }))
            : [];
        plainDon.maSPDVList = plainDon.spdvDetails.map(sp => sp.maSPDV);
        delete plainDon.DonDK_SPDV_KH;
        sortLichSuThamDinhAndGiaHan(plainDon);
        await attachLinkedGcnMetadataToDon(plainDon);
        if (plainDon.loaiDon === 2) {
            const donSuaDoi = await DonSuaDoi_NH_KH.findOne({
                where: { maDonDangKy: maDonDangKy },
            });
            if (donSuaDoi) plainDon.donSuaDoi = donSuaDoi.toJSON();
        }
        if (plainDon.loaiDon === 3) {
            const donTach = await DonTachNH_KH.findOne({
                where: { maDonDangKy: maDonDangKy },
            });
            if (donTach) plainDon.donTach = donTach.toJSON();
        }
        res.json(plainDon);
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};
const generateMaDonDangKy = (prefix) => {
    const safePrefix = prefix && String(prefix).trim() !== "" ? String(prefix).trim() : "TN_KH";
    const randomStr = crypto.randomBytes(3).toString("hex");
    return `${safePrefix}_${randomStr}`;
};

const parseBoolFlag = (val) => val === true || val === "true" || val === 1 || val === "1";

const GENERIC_CLASS_HEADING_PATTERNS = [
    /^all\s+goods\s+in\s+class\b/i,
    /^all\s+services\s+in\s+class\b/i,
    /^toàn\s+bộ\s+sản\s+phẩm\s+thuộc\s+nhóm\b/i,
    /^toàn\s+bộ\s+dịch\s+vụ\s+thuộc\s+nhóm\b/i,
    /^class\s+heading\b/i,
];

const normalizeSpdvInputs = (maSPDVList, spdvDetails) => {
    const detailMap = new Map();
    if (Array.isArray(spdvDetails)) {
        for (const item of spdvDetails) {
            if (!item || !item.maSPDV) continue;
            const code = String(item.maSPDV).trim();
            if (!code) continue;
            const rawDetail = item.danhMucChiTietSPDV !== undefined ? item.danhMucChiTietSPDV : item.danhSachChiTiet;
            detailMap.set(
                code,
                rawDetail !== undefined && rawDetail !== null && String(rawDetail).trim() !== ""
                    ? String(rawDetail).trim()
                    : null
            );
        }
    }
    if (Array.isArray(maSPDVList)) {
        for (const rawCode of maSPDVList) {
            const code = rawCode ? String(rawCode).trim() : "";
            if (!code) continue;
            if (!detailMap.has(code)) {
                detailMap.set(code, null);
            }
        }
    }
    return Array.from(detailMap.entries()).map(([maSPDV, danhMucChiTietSPDV]) => ({
        maSPDV,
        danhMucChiTietSPDV,
    }));
};

const buildGcnSpdvSummary = (spdvRows) => {
    if (!Array.isArray(spdvRows) || spdvRows.length === 0) {
        return { dsNhomSPDV: null, chiTietNhomSPDV: null };
    }
    const codes = spdvRows
        .map((s) => (s?.maSPDV ? String(s.maSPDV).trim() : ""))
        .filter(Boolean);
    const detailLines = spdvRows
        .filter((s) => s?.maSPDV && s?.danhMucChiTietSPDV && String(s.danhMucChiTietSPDV).trim() !== "")
        .map((s) => `Nhóm ${String(s.maSPDV).trim()}: ${String(s.danhMucChiTietSPDV).trim()}`);
    return {
        dsNhomSPDV: codes.length > 0 ? codes.join(", ") : null,
        chiTietNhomSPDV: detailLines.length > 0 ? detailLines.join("\n") : null,
    };
};

const attachLinkedGcnMetadataToDon = async (plainDon) => {
    if (!plainDon) return plainDon;
    if (!plainDon.idGCN_NH) {
        plainDon.laVanBangDienTu = false;
        plainDon.fileVanBangDienTu = null;
        plainDon.maXacThucDienTu = null;
        plainDon.thongTinChuKySo = null;
        plainDon.ngayCongBo = null;
        plainDon.soCongBao = null;
        plainDon.hanPhanDoi = null;
        plainDon.ngayMoNopTuyenThe = null;
        plainDon.hanChotNopTuyenThe = null;
        plainDon.hanNopTuyenThe = null;
        plainDon.tinhTrangAffidavit = null;
        plainDon.ngayGiaHanGanNhat = null;
        plainDon.chuKyHienTai = 0;
        plainDon.trangThaiHieuLucKH = null;
        return plainDon;
    }

    const gcn = await GCN_NH_KH.findOne({
        where: { id: plainDon.idGCN_NH, daXoa: { [Op.ne]: true } },
        attributes: [
            "id",
            "laVanBangDienTu",
            "fileVanBangDienTu",
            "maXacThucDienTu",
            "thongTinChuKySo",
            "ngayCongBo",
            "soCongBao",
            "hanPhanDoi",
            "ngayMoNopTuyenThe",
            "hanChotNopTuyenThe",
            "hanNopTuyenThe",
            "tinhTrangAffidavit",
            "ngayGiaHanGanNhat",
            "chuKyHienTai",
            "trangThaiHieuLucKH",
            "ngayCapBang",
        ],
        raw: true,
    });

    if (!gcn) {
        plainDon.laVanBangDienTu = false;
        plainDon.fileVanBangDienTu = null;
        plainDon.maXacThucDienTu = null;
        plainDon.thongTinChuKySo = null;
        plainDon.ngayCongBo = null;
        plainDon.soCongBao = null;
        plainDon.hanPhanDoi = null;
        plainDon.ngayMoNopTuyenThe = null;
        plainDon.hanChotNopTuyenThe = null;
        plainDon.hanNopTuyenThe = null;
        plainDon.tinhTrangAffidavit = null;
        plainDon.ngayGiaHanGanNhat = null;
        plainDon.chuKyHienTai = 0;
        plainDon.trangThaiHieuLucKH = null;
        return plainDon;
    }

    const affRead = computeAffidavitWindow(gcn.ngayGiaHanGanNhat || gcn.ngayCapBang || plainDon.ngayCapBang);
    plainDon.laVanBangDienTu = Boolean(gcn.laVanBangDienTu);
    plainDon.fileVanBangDienTu = gcn.fileVanBangDienTu || null;
    plainDon.maXacThucDienTu = gcn.maXacThucDienTu || null;
    plainDon.thongTinChuKySo = gcn.thongTinChuKySo || null;
    plainDon.ngayCongBo = gcn.ngayCongBo || null;
    plainDon.soCongBao = gcn.soCongBao || null;
    plainDon.hanPhanDoi = gcn.hanPhanDoi || (gcn.ngayCongBo ? computeHanPhanDoiSauCapBang(gcn.ngayCongBo) : null);
    plainDon.ngayMoNopTuyenThe = gcn.ngayMoNopTuyenThe || affRead.ngayMoNopTuyenThe || null;
    plainDon.hanChotNopTuyenThe = gcn.hanChotNopTuyenThe || affRead.hanChotNopTuyenThe || null;
    plainDon.hanNopTuyenThe = gcn.hanNopTuyenThe || gcn.hanChotNopTuyenThe || affRead.hanNopTuyenThe || null;
    plainDon.tinhTrangAffidavit = gcn.tinhTrangAffidavit || null;
    plainDon.ngayGiaHanGanNhat = gcn.ngayGiaHanGanNhat || null;
    plainDon.chuKyHienTai = Number(gcn.chuKyHienTai) || 0;
    plainDon.trangThaiHieuLucKH = gcn.trangThaiHieuLucKH || null;
    return plainDon;
};

const sortLichSuThamDinhAndGiaHan = (plainDon) => {
    if (!plainDon || !Array.isArray(plainDon.lichSuThamDinh)) return plainDon;
    plainDon.lichSuThamDinh.sort((a, b) => {
        const la = Number(a?.lanThamDinh) || 0;
        const lb = Number(b?.lanThamDinh) || 0;
        if (la !== lb) return la - lb;
        return (Number(a?.id) || 0) - (Number(b?.id) || 0);
    });
    for (const ls of plainDon.lichSuThamDinh) {
        if (Array.isArray(ls?.giaHanList)) {
            ls.giaHanList.sort((a, b) => {
                const ga = Number(a?.lanGiaHan) || 0;
                const gb = Number(b?.lanGiaHan) || 0;
                if (ga !== gb) return ga - gb;
                return (Number(a?.id) || 0) - (Number(b?.id) || 0);
            });
        }
    }
    return plainDon;
};

const saveLichSuThamDinhAndGiaHan = async ({ maDonDangKy, lichSuThamDinh, transaction }) => {
    if (!Array.isArray(lichSuThamDinh)) return;
    for (const item of lichSuThamDinh) {
        const loaiThongBao = item.loaiThongBao || "NOI_DUNG_60_NGAY";
        const computedHanTraLoi = item.hanTraLoi || computeHanTraLoiTuChoiKH(item.ngayNhanThongBaoTuChoiTD, loaiThongBao);
        const createdThamDinh = await LichSuThamDinh_KH.create({
            maDonDangKy,
            lanThamDinh: item.lanThamDinh,
            ngayNhanThongBaoTuChoiTD: item.ngayNhanThongBaoTuChoiTD,
            ketQuaThamDinh: "KhongDat",
            hanTraLoi: computedHanTraLoi || null,
            giaHan: item.giaHan || false,
            ngayGiaHan: item.ngayGiaHan || null,
            hanTraLoiGiaHan: item.hanTraLoiGiaHan || null,
            ngayTraLoiThongBaoTuChoi: item.ngayTraLoiThongBaoTuChoi || null,
            ghiChu: item.ghiChu || null,
            loaiThongBao,
            lyDoTuChoi: item.lyDoTuChoi || null,
            noiDungTuChoi: item.noiDungTuChoi || null,
            soNgayGiaHan: item.soNgayGiaHan ?? null,
            daHetHanTuBo: parseBoolFlag(item.daHetHanTuBo),
            trangThaiBiNhanQuyetDinhTuChoi: item.trangThaiBiNhanQuyetDinhTuChoi || false,
            ngayNhanQuyetDinhTuChoi: item.ngayNhanQuyetDinhTuChoi,
            hanKhieuNaiCSHTT: item.hanKhieuNaiCSHTT,
            ngayKhieuNaiCSHTT: item.ngayKhieuNaiCSHTT,
            ketQuaKhieuNaiCSHTT: item.ketQuaKhieuNaiCSHTT,
            ngayKQ_KN_CSHTT: item.ngayKQ_KN_CSHTT,
            ghiChuKetQuaKNCSHTT: item.ghiChuKetQuaKNCSHTT,
            hanKhieuNaiBKHCN: item.hanKhieuNaiBKHCN,
            ngayKhieuNaiBKHCN: item.ngayKhieuNaiBKHCN,
            ketQuaKhieuNaiBKHCN: item.ketQuaKhieuNaiBKHCN,
            ngayKQ_KN_BKHCN: item.ngayKQ_KN_BKHCN,
            ghiChuKetQuaKNBKHCN: item.ghiChuKetQuaKNBKHCN,
            ngayNopYeuCauSauKN: item.ngayNopYeuCauSauKN,
        }, { transaction });

        const savedGiaHans = [];
        if (Array.isArray(item.giaHanList) && item.giaHanList.length > 0) {
            let runningHan = computedHanTraLoi;
            for (let idx = 0; idx < item.giaHanList.length; idx++) {
                const gh = item.giaHanList[idx];
                const lanGiaHan = idx + 1;
                const soNgay = Number(gh.soNgayGiaHan) > 0
                    ? Number(gh.soNgayGiaHan)
                    : (Number(item.soNgayGiaHan) > 0 ? Number(item.soNgayGiaHan) : 60);
                // Ưu tiên tính từ ngayCapGiaHan + soNgayGiaHan; nếu chưa có ngày cấp gia hạn thì tính nối tiếp từ runningHan
                const baseDateForGH = gh.ngayCapGiaHan || runningHan;
                const resolvedHanGH = gh.hanTraLoiGiaHan || gh.hanTraLoi || computeHanGiaHanTuChoiKH(baseDateForGH, soNgay);
                const createdGH = await LichSuGiaHan_KH.create({
                    idLichSuThamDinh: createdThamDinh.id,
                    maDonDangKy,
                    lanGiaHan,
                    ngayYeuCauGiaHan: gh.ngayYeuCauGiaHan || null,
                    ngayCapGiaHan: gh.ngayCapGiaHan || null,
                    soNgayGiaHan: soNgay,
                    hanTraLoiGiaHan: resolvedHanGH || null,
                    ghiChu: gh.ghiChu || null,
                }, { transaction });
                savedGiaHans.push(createdGH);
                runningHan = resolvedHanGH || runningHan;
            }
        }

        const lastGH = savedGiaHans.length > 0 ? savedGiaHans[savedGiaHans.length - 1] : null;
        await createdThamDinh.update({
            giaHan: savedGiaHans.length > 0,
            hanTraLoiGiaHan: lastGH ? lastGH.hanTraLoiGiaHan : null,
            ngayGiaHan: lastGH ? lastGH.ngayYeuCauGiaHan : null,
            soNgayGiaHan: lastGH ? lastGH.soNgayGiaHan : (item.soNgayGiaHan ?? null),
        }, { transaction });
    }
};

const recomputeDeadlinesAndStatusKH = async (don, transaction) => {
    const hanTraLoi = await tinhHanTraLoi(don, transaction);
    const patch = { hanTraLoi };

    // Phục hồi trạng thái nếu đơn từng hết hạn từ bỏ nhưng nay được gia hạn tiếp vượt qua hôm nay
    if (
        don.trangThaiHoSoKH === "HET_HIEU_LUC_TU_BO" &&
        String(don.trangThaiVuViec) !== "5" &&
        hanTraLoi &&
        hanTraLoi >= todayKH()
    ) {
        const latestLS = await LichSuThamDinh_KH.findOne({
            where: { maDonDangKy: don.maDonDangKy },
            order: [
                ["lanThamDinh", "DESC"],
                ["id", "DESC"],
            ],
            transaction,
        });
        if (latestLS && latestLS.daHetHanTuBo) {
            await latestLS.update({ daHetHanTuBo: false }, { transaction });
        }
        patch.trangThaiHoSoKH = "THONG_BAO_TU_CHOI_TAM_THOI";
    }

    const hanXuLy = tinhHanXuLy({ ...don.toJSON(), ...patch }, hanTraLoi);
    patch.hanXuLy = hanXuLy;
    await don.update(patch, { transaction });
};

const validateCambodiaApplicationInput = async ({
    payload,
    existingDon = null,
    transaction,
}) => {
    // Theo quy trình thực tế Công ty:
    // - KHÔNG bắt buộc loaiDauHieu (đã gỡ INVALID_MARK_TYPE).
    // - KHÔNG bắt buộc diaChiGiaoDichDaiDienKH cho chủ đơn nước ngoài (đã gỡ LOCAL_AGENT_REQUIRED).
    // - Chỉ kiểm tra quyền ưu tiên 6 tháng khi người dùng chủ động bật coQuyenUuTien và có đủ cả 2 ngày.
    const effectiveCoUuTien = payload.coQuyenUuTien !== undefined
        ? parseBoolFlag(payload.coQuyenUuTien)
        : Boolean(existingDon?.coQuyenUuTien);
    const effectiveNgayUuTien = payload.ngayUuTien !== undefined ? payload.ngayUuTien : existingDon?.ngayUuTien;
    const effectiveNgayNopDon = payload.ngayNopDon !== undefined ? payload.ngayNopDon : existingDon?.ngayNopDon;
    if (effectiveCoUuTien && effectiveNgayUuTien && effectiveNgayNopDon) {
        const prioCheck = validatePriorityWindow(effectiveNgayUuTien, effectiveNgayNopDon);
        if (!prioCheck.valid) {
            return {
                status: 400,
                code: "PRIORITY_EXPIRED",
                message: prioCheck.reason,
                maxNgayNopDon: prioCheck.maxNgayNopDon,
            };
        }
    }

    // Validate soNgayGiaHan nếu có truyền (không giới hạn số lần gia hạn TB từ chối)
    if (Array.isArray(payload.lichSuThamDinh)) {
        const isValidExtensionDays = (val) => {
            if (val === undefined || val === null || val === "") return true;
            const num = Number(val);
            return Number.isInteger(num) && num >= 1 && num <= 3650;
        };
        for (const item of payload.lichSuThamDinh) {
            if (!item) continue;
            if (!isValidExtensionDays(item.soNgayGiaHan)) {
                return {
                    status: 400,
                    code: "INVALID_EXTENSION_DAYS",
                    message: "Số ngày gia hạn (soNgayGiaHan) phải là số nguyên dương từ 1 đến 3650.",
                };
            }
            if (Array.isArray(item.giaHanList)) {
                for (const gh of item.giaHanList) {
                    if (!isValidExtensionDays(gh?.soNgayGiaHan)) {
                        return {
                            status: 400,
                            code: "INVALID_EXTENSION_DAYS",
                            message: "Số ngày gia hạn (soNgayGiaHan) trong mỗi lần gia hạn phải là số nguyên dương từ 1 đến 3650.",
                        };
                    }
                }
            }
        }
    }

    // 5. Chặn tiêu đề nhóm Nice chung chung nếu truyền spdvDetails (cho phép để trống để tránh kẹt nhập liệu)
    if (Array.isArray(payload.spdvDetails) && payload.spdvDetails.length > 0) {
        const codes = [...new Set(payload.spdvDetails.map(d => String(d?.maSPDV || "").trim()).filter(Boolean))];
        const spdvRows = codes.length > 0
            ? await SanPham_DichVu.findAll({
                where: { maSPDV: { [Op.in]: codes } },
                attributes: ["maSPDV", "tenSPDV", "moTa"],
                raw: true,
                transaction,
            })
            : [];
        const spdvMap = new Map(spdvRows.map(r => [String(r.maSPDV).trim(), r]));

        for (const item of payload.spdvDetails) {
            const code = String(item?.maSPDV || "").trim();
            const rawDetail = item?.danhMucChiTietSPDV !== undefined ? item.danhMucChiTietSPDV : item?.danhSachChiTiet;
            const detail = rawDetail !== undefined && rawDetail !== null ? String(rawDetail).trim() : "";
            if (!detail) {
                continue;
            }
            const ref = spdvMap.get(code);
            const normDetail = detail.toLowerCase();
            const matchesTen = ref?.tenSPDV && normDetail === String(ref.tenSPDV).trim().toLowerCase();
            const matchesMoTa = ref?.moTa && normDetail === String(ref.moTa).trim().toLowerCase();
            const matchesGeneric = GENERIC_CLASS_HEADING_PATTERNS.some(re => re.test(detail));
            if (matchesTen || matchesMoTa || matchesGeneric) {
                return {
                    status: 400,
                    code: "GENERIC_CLASS_HEADING_NOT_ALLOWED",
                    message: `Danh mục sản phẩm/dịch vụ cho nhóm "${code}" không được dùng tiêu đề nhóm Nice chung chung.`,
                };
            }
        }
    }

    return null;
};

const computeCambodiaFilingDatesForDon = ({
    coQuyenUuTien,
    daNopBanGocUuTien,
    hanNopBanGocUuTien,
    trangThaiBanGocGUQ,
    hanNopBanGocGUQ,
    ngayNopBanGocGUQ,
}) => {
    // KHÔNG tự tính hạn +1 tháng nộp bản gốc GUQ / tài liệu ưu tiên; chỉ lưu nếu client chủ động truyền.
    const out = {};
    if (coQuyenUuTien) {
        if (daNopBanGocUuTien) {
            out.hanNopBanGocUuTien = null;
        } else if (hanNopBanGocUuTien !== undefined) {
            out.hanNopBanGocUuTien = hanNopBanGocUuTien || null;
        }
    }

    if (trangThaiBanGocGUQ === "DA_NOP_BAN_QUET") {
        if (hanNopBanGocGUQ !== undefined) {
            out.hanNopBanGocGUQ = hanNopBanGocGUQ || null;
        }
    } else if (trangThaiBanGocGUQ === "DA_NOP_BAN_GOC") {
        out.ngayNopBanGocGUQ = ngayNopBanGocGUQ || todayKH();
        out.hanNopBanGocGUQ = null;
    }
    return out;
};

const buildCambodiaGCNDatesPayload = ({
    ngayNopDon,
    ngayCapBang,
    ngayHetHanBang,
    hanGiaHan,
    ngayCongBo,
    hanPhanDoi,
    ngayGiaHanGanNhat,
    ngayMoNopTuyenThe,
    hanChotNopTuyenThe,
    hanNopTuyenThe,
}) => {
    const renewalWin = computeRenewalWindowKH({
        ngayNopDon,
        currentNgayHetHanBang: ngayHetHanBang,
    });
    const affidavitWin = computeAffidavitWindow(ngayGiaHanGanNhat || ngayCapBang);
    const resolvedHanPhanDoi = hanPhanDoi || (ngayCongBo ? computeHanPhanDoiSauCapBang(ngayCongBo) : null);
    const resolvedHanChot = hanChotNopTuyenThe || hanNopTuyenThe || affidavitWin.hanChotNopTuyenThe || null;
    return {
        ngayHetHanBang: renewalWin.ngayHetHanBang || null,
        ngayMoGiaHan: renewalWin.ngayMoGiaHan || null,
        hanGiaHan: hanGiaHan || renewalWin.hanGiaHan || null,
        hanAnHanGiaHan: renewalWin.hanAnHanGiaHan || null,
        ngayMoNopTuyenThe: ngayMoNopTuyenThe || affidavitWin.ngayMoNopTuyenThe || null,
        hanChotNopTuyenThe: resolvedHanChot,
        hanNopTuyenThe: hanNopTuyenThe || resolvedHanChot || affidavitWin.hanNopTuyenThe || null,
        hanPhanDoi: resolvedHanPhanDoi,
    };
};

export const createApplication_KH = async (req, res) => {
    const transaction = await DonDangKyNhanHieu_KH.sequelize.transaction();
    let cleanMaHoSo = null;
    try {
        const {
            nhanHieu,
            taiLieus,
            vuViecs,
            maHoSo,
            maHoSoVuViec,
            laDonTiepNhan,
            laDonChiDinhNghiepVu = false,
            lichSuThamDinh,
            maSPDVList,
            spdvDetails,
            maNguoiXuLy1,
            maNguoiXuLy2,
            maNhanSuCapNhap,
            laVanBangDienTu,
            fileVanBangDienTu,
            maXacThucDienTu,
            thongTinChuKySo,
            ngayCongBo,
            soCongBao,
            hanPhanDoi,
            ngayMoNopTuyenThe,
            hanChotNopTuyenThe,
            hanNopTuyenThe,
            hanGiaHan,
            ngayKQThamDinhND_DuKien: _ngayKQThamDinhND_DuKienAlias,
            ...donData
        } = req.body;

        const isDonChiDinhNghiepVu = parseBoolFlag(laDonChiDinhNghiepVu);
        const isDonTiepNhan =
            laDonTiepNhan !== undefined ? parseBoolFlag(laDonTiepNhan) : isDonChiDinhNghiepVu;
        const isRelaxedIPACMode = isDonTiepNhan || isDonChiDinhNghiepVu;
        const rawHoSo = maHoSo !== undefined && maHoSo !== null && String(maHoSo).trim() !== ""
            ? maHoSo
            : maHoSoVuViec;
        cleanMaHoSo = rawHoSo && String(rawHoSo).trim() !== "" ? String(rawHoSo).trim() : null;
        const cleanIdKhachHang =
            donData.idKhachHang !== undefined &&
            donData.idKhachHang !== null &&
            String(donData.idKhachHang).trim() !== ""
                ? Number(donData.idKhachHang)
                : null;
        const cleanIdDoiTac =
            donData.idDoiTac !== undefined &&
            donData.idDoiTac !== null &&
            String(donData.idDoiTac).trim() !== ""
                ? Number(donData.idDoiTac)
                : null;
        const cleanIdGUQ =
            donData.idGUQ !== undefined &&
            donData.idGUQ !== null &&
            String(donData.idGUQ).trim() !== ""
                ? Number(donData.idGUQ)
                : null;
        const cleanSoDon = donData.soDon && String(donData.soDon).trim() !== "" ? String(donData.soDon).trim() : null;

        const validationError = await validateCambodiaApplicationInput({
            payload: {
                ...donData,
                idKhachHang: cleanIdKhachHang,
                lichSuThamDinh,
                spdvDetails,
            },
            isRelaxedIPACMode,
            transaction,
        });
        if (validationError) {
            await transaction.rollback();
            return res.status(validationError.status).json(validationError);
        }

        // Validate theo 2 chế độ (tương đồng với VN: Đơn chuyển đại diện / Đơn chỉ định nghiệp vụ chỉ bắt buộc soDon)
        if (isRelaxedIPACMode) {
            if (!cleanSoDon) {
                await transaction.rollback();
                return res.status(400).json({
                    message: isDonChiDinhNghiepVu
                        ? "Đơn được chỉ định nghiệp vụ cho IPAC (KH) thiếu thông tin bắt buộc: số đơn (soDon)."
                        : "Đơn chuyển đại diện cho IPAC (KH) thiếu thông tin bắt buộc: số đơn (soDon).",
                });
            }
            if (
                donData.trangThaiVuViec === undefined ||
                donData.trangThaiVuViec === null ||
                String(donData.trangThaiVuViec).trim() === ""
            ) {
                donData.trangThaiVuViec = isDonChiDinhNghiepVu ? "6" : "1";
            }
        } else {
            if (!cleanMaHoSo) {
                await transaction.rollback();
                return res.status(400).json({ message: "Vui lòng nhập mã hồ sơ (maHoSo)." });
            }
        }

        if (cleanMaHoSo) {
            const existingByMaHoSo = await DonDangKyNhanHieu_KH.findOne({
                where: { maHoSoVuViec: cleanMaHoSo },
                attributes: ["maDonDangKy", "maHoSoVuViec"],
                transaction,
            });
            if (existingByMaHoSo) {
                await transaction.rollback();
                return res.status(400).json({
                    message: `Mã hồ sơ vụ việc "${cleanMaHoSo}" đã tồn tại trong hệ thống.`,
                });
            }
        }

        const cleanMaUyQuyen = donData.maUyQuyen && String(donData.maUyQuyen).trim() !== ""
            ? String(donData.maUyQuyen).trim()
            : null;
        if (donData.giayUyQuyenGoc === false && !cleanMaUyQuyen) {
            await transaction.rollback();
            return res.status(400).json({ message: "Vui lòng chọn gốc của giấy ủy quyền." });
        }

        if (donData.giayUyQuyenGoc === true) {
            donData.maUyQuyen = null;
        } else {
            donData.maUyQuyen = cleanMaUyQuyen;
        }

        const sanitizedSoDon = cleanSoDon ? cleanSoDon.replace(/[^a-zA-Z0-9]/g, "") : "";
        const maDonPrefix = cleanMaHoSo || (sanitizedSoDon ? `TN_KH_${sanitizedSoDon}` : "TN_KH");
        const maDonDangKy = generateMaDonDangKy(maDonPrefix);

        const cleanMaNhanHieu =
            donData.maNhanHieu !== undefined &&
            donData.maNhanHieu !== null &&
            String(donData.maNhanHieu).trim() !== ""
                ? Number(donData.maNhanHieu)
                : null;

        const brandRes = await safeUpsertNhanHieuForDon({
            existingMaNhanHieu: cleanMaNhanHieu,
            nhanHieuInput: nhanHieu,
            isUpdate: false,
            isRelaxedIPACMode,
            transaction,
        });
        if (!brandRes.ok) {
            await transaction.rollback();
            return res.status(400).json({ message: brandRes.message });
        }
        donData.maNhanHieu = brandRes.maNhanHieu ?? null;

        const normalizedSPDVs = normalizeSpdvInputs(maSPDVList, spdvDetails);
        const khDates = computeCambodiaFilingDatesForDon({
            ngayNopDon: donData.ngayNopDon || null,
            coQuyenUuTien: parseBoolFlag(donData.coQuyenUuTien),
            daNopBanGocUuTien: parseBoolFlag(donData.daNopBanGocUuTien),
            hanNopBanGocUuTien: donData.hanNopBanGocUuTien,
            trangThaiBanGocGUQ: donData.trangThaiBanGocGUQ || "CHUA_NOP",
            hanNopBanGocGUQ: donData.hanNopBanGocGUQ,
            ngayNopBanGocGUQ: donData.ngayNopBanGocGUQ,
        });
        const initialTrangThaiHoSoKH = donData.soBang
            ? "DA_CAP_VAN_BANG_DIEN_TU"
            : (donData.trangThaiHoSoKH || (donData.ngayNopDon ? "DA_NOP_DON" : "KHOI_TAO_TRA_CUU"));

        const hasClientDocDeadline =
            donData.ngayHoanThanhHoSoTaiLieu_DuKien !== undefined &&
            donData.ngayHoanThanhHoSoTaiLieu_DuKien !== null &&
            String(donData.ngayHoanThanhHoSoTaiLieu_DuKien).trim() !== "";
        if (donData.ngayNopDon && !hasClientDocDeadline) {
            donData.ngayHoanThanhHoSoTaiLieu_DuKien = computeHanHoanThanhTaiLieuKH(donData.ngayNopDon);
        }

        const resolvedKQTD = resolveNgayKQThamDinhDuKienKH(req.body);
        const cleanQuyetDinhSo = cleanString(donData.quyetDinhSo);
        const newDon = await DonDangKyNhanHieu_KH.create(
            {
                ...donData,
                ...khDates,
                loaiDon: donData.loaiDon || 1,
                kenhNopDon: cleanString(donData.kenhNopDon) || "QUOC_GIA",
                ngayKQThamDinh_DuKien: resolvedKQTD.provided ? resolvedKQTD.value : null,
                quyetDinhSo: cleanQuyetDinhSo,
                maDonDangKy,
                soDon: cleanSoDon,
                maHoSoVuViec: cleanMaHoSo,
                maHoSo: cleanMaHoSo,
                idKhachHang: cleanIdKhachHang,
                idDoiTac: cleanIdDoiTac,
                idGUQ: cleanIdGUQ,
                laDonTiepNhan: isDonTiepNhan,
                laDonChiDinhNghiepVu: isDonChiDinhNghiepVu,
                soLuongNhomNice: normalizedSPDVs.length > 0 ? normalizedSPDVs.length : (Number(donData.soLuongNhomNice) || 0),
                trangThaiHoSoKH: initialTrangThaiHoSoKH,
                maNguoiXuLy1: maNguoiXuLy1 || null,
                maNguoiXuLy2: maNguoiXuLy2 || null,
                maNhanSuCapNhap: req.user?.maNhanSu || maNhanSuCapNhap || donData.maNhanSuCapNhap || null,
            },
            { transaction }
        );
        let idGCN_NH = null;
        if (donData.soBang) {
            const actualMaHoSo = cleanMaHoSo || newDon.maHoSo || newDon.maHoSoVuViec || null;
            const effectiveNgayNopDon = newDon.ngayNopDon || donData.ngayNopDon || null;
            const resolvedCamDates = buildCambodiaGCNDatesPayload({
                ngayNopDon: effectiveNgayNopDon,
                ngayCapBang: donData.ngayCapBang || null,
                ngayHetHanBang: donData.ngayHetHanBang,
                hanGiaHan,
                ngayCongBo: ngayCongBo || null,
                hanPhanDoi: hanPhanDoi || null,
                ngayMoNopTuyenThe: ngayMoNopTuyenThe || null,
                hanChotNopTuyenThe: hanChotNopTuyenThe || null,
                hanNopTuyenThe: hanNopTuyenThe || null,
            });
            const spdvSummary = buildGcnSpdvSummary(normalizedSPDVs);
            const gcnData = {
                maDonDangKy: newDon.maDonDangKy,
                soBang: donData.soBang || null,
                quyetDinhSo: cleanQuyetDinhSo,
                ngayNopDon: effectiveNgayNopDon,
                ngayCapBang: donData.ngayCapBang || null,
                ngayHetHanBang: resolvedCamDates.ngayHetHanBang,
                hanGiaHan: resolvedCamDates.hanGiaHan,
                ngayMoGiaHan: resolvedCamDates.ngayMoGiaHan,
                hanAnHanGiaHan: resolvedCamDates.hanAnHanGiaHan,
                ngayMoNopTuyenThe: resolvedCamDates.ngayMoNopTuyenThe,
                hanChotNopTuyenThe: resolvedCamDates.hanChotNopTuyenThe,
                hanNopTuyenThe: resolvedCamDates.hanNopTuyenThe,
                hanPhanDoi: resolvedCamDates.hanPhanDoi,
                ngayCongBo: ngayCongBo || null,
                soCongBao: soCongBao || null,
                laVanBangDienTu: resolveLaVanBangDienTuKH(laVanBangDienTu, donData.ngayCapBang),
                fileVanBangDienTu: fileVanBangDienTu || null,
                maXacThucDienTu: maXacThucDienTu || null,
                thongTinChuKySo: thongTinChuKySo || null,
                trangThaiHieuLucKH: ngayCongBo ? "DA_CONG_BO_CHO_PHAN_DOI" : "DA_CAP_CHO_CONG_BO",
                ngayGuiBangChoKhachHang: donData.ngayGuiBangChoKhachHang || null,
                dsNhomSPDV: spdvSummary.dsNhomSPDV,
                chiTietNhomSPDV: spdvSummary.chiTietNhomSPDV,
                idKhachHang: cleanIdKhachHang,
                idDoiTac: cleanIdDoiTac,
                maHoSo: actualMaHoSo,
                soDon: newDon.soDon || cleanSoDon,
                clientsRef: donData.clientsRef || null,
                maNhanHieu: donData.maNhanHieu || null,
                maQuocGia: "KH",
                trangThaiDon: donData.trangThaiDon || null,
                daiDienSHTT: newDon.daiDienSHTT || null,
                diaChiGiaoDichDaiDienKH: newDon.diaChiGiaoDichDaiDienKH || null,
                tuyenBoLoaiTruBaoHo: newDon.tuyenBoLoaiTruBaoHo || null,
                thongTinQuyenUuTien: newDon.coQuyenUuTien
                    ? {
                        soDonUuTien: newDon.soDonUuTien || null,
                        ngayUuTien: newDon.ngayUuTien || null,
                        maQuocGiaUuTien: newDon.maQuocGiaUuTien || null,
                    }
                    : null,
            };

            const newGCN = await GCN_NH_KH.create(gcnData, { transaction });
            idGCN_NH = newGCN.id
                ?? newGCN.dataValues?.id
                ?? newGCN.getDataValue('id');
        }

        if (idGCN_NH) {
            await newDon.update({ idGCN_NH }, { transaction });
        }
        if (cleanIdGUQ) {
            const guq = await GiayUyQuyen.findByPk(cleanIdGUQ, { transaction });

            if (guq) {
                const isEmptySoDonGoc =
                    guq.soDonGoc === null ||
                    guq.soDonGoc === undefined ||
                    (typeof guq.soDonGoc === "string" && guq.soDonGoc.trim() === "");

                if (isEmptySoDonGoc && cleanSoDon) {
                    await guq.update(
                        { soDonGoc: cleanSoDon },
                        { transaction }
                    );
                }
            }
        }
        if (Array.isArray(taiLieus)) {
            for (const tl of taiLieus) {
                const loaiBanNop = tl.loaiBanNop || "CHUA_NOP";
                const resolvedHanBanGoc = tl.hanNopBanGoc || null;
                const resolvedNgayBanGoc = tl.ngayNopBanGoc || (loaiBanNop === "DA_NOP_BAN_GOC" ? todayKH() : null);
                await TaiLieu_KH.create({
                    maDonDangKy: newDon.maDonDangKy,
                    tenTaiLieu: tl.tenTaiLieu,
                    trangThai: tl.trangThai,
                    linkTaiLieu: tl.linkTaiLieu || null,
                    loaiBanNop,
                    hanNopBanGoc: loaiBanNop === "DA_NOP_BAN_GOC" ? null : resolvedHanBanGoc,
                    ngayNopBanGoc: resolvedNgayBanGoc,
                    daCongChung: parseBoolFlag(tl.daCongChung),
                }, { transaction });
            }
        }
        if (Array.isArray(vuViecs) && vuViecs.length > 0 && cleanMaHoSo && cleanIdKhachHang) {
            for (const vuViec of vuViecs) {
                let ngayXuatBill = null;
                let maNguoiXuatBill = null;
                if (vuViec.xuatBill === true) {
                    ngayXuatBill = new Date();
                    maNguoiXuatBill = maNhanSuCapNhap;
                }
                await VuViec.create(
                    {
                        tenVuViec: vuViec.tenVuViec,
                        moTa: vuViec.moTa,
                        trangThai: vuViec.trangThai,
                        maHoSo: cleanMaHoSo,
                        maDon: maDonDangKy,
                        soDon: cleanSoDon,
                        idKhachHang: cleanIdKhachHang,
                        idDoiTac: cleanIdDoiTac,
                        maQuocGiaVuViec: "KH",
                        ngayTaoVV: new Date(),
                        maNguoiXuLy: vuViec.maNguoiXuLy,
                        clientsRef: donData.clientsRef,
                        tenBang: "DonDangKyNhanHieu",
                        deadline: vuViec.deadline,
                        softDeadline: vuViec.softDeadline,
                        xuatBill: vuViec.xuatBill,
                        ngayXuatBill,
                        maNguoiXuatBill,
                        soTien: vuViec.soTien,
                        isMainCase: vuViec.isMainCase,
                    },
                    { transaction }
                );
            }
        }
        if (normalizedSPDVs.length > 0) {
            for (const sp of normalizedSPDVs) {
                await DonDK_SPDV_KH.create({
                    maDonDangKy: newDon.maDonDangKy,
                    maSPDV: sp.maSPDV,
                    danhMucChiTietSPDV: sp.danhMucChiTietSPDV,
                }, { transaction });
            }
        }
        await saveLichSuThamDinhAndGiaHan({
            maDonDangKy,
            lichSuThamDinh,
            transaction,
        });

        await recomputeDeadlinesAndStatusKH(newDon, transaction);
        await transaction.commit();
        res.status(201).json({
            message: "Tạo đơn đăng ký và tài liệu thành công",
            don: newDon
        });

    } catch (error) {
        await transaction.rollback();
        if (error instanceof Sequelize.UniqueConstraintError) {
            const pathKey = error.errors?.[0]?.path || "";
            if (pathKey.toLowerCase().includes("mahosovuviec") && cleanMaHoSo) {
                return res.status(400).json({
                    message: `Mã hồ sơ vụ việc "${cleanMaHoSo}" đã tồn tại trong hệ thống.`,
                });
            }
        }
        res.status(400).json({ message: error.message });
    }
};

export const updateApplication_KH = async (req, res) => {
    const t = await DonDangKyNhanHieu_KH.sequelize.transaction();
    try {
        const {
            maDonDangKy,
            maHoSo,
            laDonTiepNhan,
            laDonChiDinhNghiepVu,
            taiLieus,
            vuViecs,
            maSPDVList,
            spdvDetails,
            lichSuThamDinh,
            maNhanHieu,
            maNhanSuCapNhap,
            nhanHieu,
            maNguoiXuLy1,
            maNguoiXuLy2,
            donSuaDoi,
            donTach,
            donData,
            laVanBangDienTu,
            fileVanBangDienTu,
            maXacThucDienTu,
            thongTinChuKySo,
            ngayCongBo,
            soCongBao,
            hanPhanDoi,
            ngayMoNopTuyenThe,
            hanChotNopTuyenThe,
            hanNopTuyenThe,
            hanGiaHan,
            ngayKQThamDinhND_DuKien: _ngayKQThamDinhND_DuKienAlias,
            ...updateData
        } = req.body;

        if (!maDonDangKy) {
            await t.rollback();
            return res.status(400).json({ message: "Thiếu mã đơn đăng ký" });
        }

        const don = await DonDangKyNhanHieu_KH.findOne({
            where: { maDonDangKy },
            transaction: t,
        });

        if (!don) {
            await t.rollback();
            return res.status(404).json({ message: "Không tìm thấy đơn đăng ký ....." });
        }

        if (maHoSo !== undefined) {
            const cleanMaHoSo = maHoSo && String(maHoSo).trim() !== "" ? String(maHoSo).trim() : null;
            updateData.maHoSo = cleanMaHoSo;
            updateData.maHoSoVuViec = cleanMaHoSo;
        } else if (updateData.maHoSoVuViec !== undefined) {
            updateData.maHoSoVuViec =
                updateData.maHoSoVuViec && String(updateData.maHoSoVuViec).trim() !== ""
                    ? String(updateData.maHoSoVuViec).trim()
                    : null;
        }
        if (updateData.idKhachHang !== undefined) {
            updateData.idKhachHang =
                updateData.idKhachHang !== null && String(updateData.idKhachHang).trim() !== ""
                    ? Number(updateData.idKhachHang)
                    : null;
        }
        if (updateData.idDoiTac !== undefined) {
            updateData.idDoiTac =
                updateData.idDoiTac !== null && String(updateData.idDoiTac).trim() !== ""
                    ? Number(updateData.idDoiTac)
                    : null;
        }
        if (laDonTiepNhan !== undefined) {
            updateData.laDonTiepNhan = parseBoolFlag(laDonTiepNhan);
        }
        if (laDonChiDinhNghiepVu !== undefined) {
            updateData.laDonChiDinhNghiepVu = parseBoolFlag(laDonChiDinhNghiepVu);
        }

        const effectiveRelaxed =
            Boolean(updateData.laDonTiepNhan !== undefined ? updateData.laDonTiepNhan : don.laDonTiepNhan) ||
            Boolean(updateData.laDonChiDinhNghiepVu !== undefined ? updateData.laDonChiDinhNghiepVu : don.laDonChiDinhNghiepVu);

        const validationError = await validateCambodiaApplicationInput({
            payload: {
                ...updateData,
                lichSuThamDinh,
                spdvDetails,
            },
            isRelaxedIPACMode: effectiveRelaxed,
            existingDon: don,
            transaction: t,
        });
        if (validationError) {
            await t.rollback();
            return res.status(validationError.status).json(validationError);
        }

        const khDates = computeCambodiaFilingDatesForDon({
            ngayNopDon: updateData.ngayNopDon !== undefined ? updateData.ngayNopDon : don.ngayNopDon,
            coQuyenUuTien: updateData.coQuyenUuTien !== undefined ? parseBoolFlag(updateData.coQuyenUuTien) : Boolean(don.coQuyenUuTien),
            daNopBanGocUuTien: updateData.daNopBanGocUuTien !== undefined ? parseBoolFlag(updateData.daNopBanGocUuTien) : Boolean(don.daNopBanGocUuTien),
            hanNopBanGocUuTien: updateData.hanNopBanGocUuTien,
            trangThaiBanGocGUQ: updateData.trangThaiBanGocGUQ !== undefined ? updateData.trangThaiBanGocGUQ : don.trangThaiBanGocGUQ,
            hanNopBanGocGUQ: updateData.hanNopBanGocGUQ,
            ngayNopBanGocGUQ: updateData.ngayNopBanGocGUQ,
        });
        Object.assign(updateData, khDates);

        const effectiveNgayNopDonForDoc =
            updateData.ngayNopDon !== undefined ? updateData.ngayNopDon : don.ngayNopDon;
        const effectiveNgayHoanThanhForDoc =
            updateData.ngayHoanThanhHoSoTaiLieu !== undefined
                ? updateData.ngayHoanThanhHoSoTaiLieu
                : don.ngayHoanThanhHoSoTaiLieu;
        const isNgayNopDonChanged =
            updateData.ngayNopDon !== undefined &&
            String(updateData.ngayNopDon || "") !== String(don.ngayNopDon || "");
        const clientProvidedDuKien =
            updateData.ngayHoanThanhHoSoTaiLieu_DuKien !== undefined &&
            updateData.ngayHoanThanhHoSoTaiLieu_DuKien !== null &&
            String(updateData.ngayHoanThanhHoSoTaiLieu_DuKien).trim() !== "";
        if (
            effectiveNgayNopDonForDoc &&
            !clientProvidedDuKien &&
            (!don.ngayHoanThanhHoSoTaiLieu_DuKien || (isNgayNopDonChanged && !effectiveNgayHoanThanhForDoc))
        ) {
            updateData.ngayHoanThanhHoSoTaiLieu_DuKien = computeHanHoanThanhTaiLieuKH(effectiveNgayNopDonForDoc);
        }

        if (updateData.kenhNopDon !== undefined) {
            updateData.kenhNopDon = cleanString(updateData.kenhNopDon) || don.kenhNopDon || "QUOC_GIA";
        }
        const resolvedUpdateKQTD = resolveNgayKQThamDinhDuKienKH(req.body);
        if (resolvedUpdateKQTD.provided) {
            updateData.ngayKQThamDinh_DuKien = resolvedUpdateKQTD.value;
        }
        if (updateData.quyetDinhSo !== undefined) {
            updateData.quyetDinhSo = cleanString(updateData.quyetDinhSo);
        }

        const previousNgayCapBang = don.ngayCapBang;
        const changedFields = [];
        if (maNhanSuCapNhap) {
            updateData.maNhanSuCapNhap = maNhanSuCapNhap;
        }
        for (const key in updateData) {
            if (
                updateData[key] !== undefined &&
                updateData[key] !== don[key]
            ) {
                changedFields.push({
                    field: key,
                    oldValue: don[key],
                    newValue: updateData[key],
                });
                don[key] = updateData[key];
            }
        }
        const effectiveMaNhanHieu =
            maNhanHieu !== undefined
                ? (maNhanHieu !== null && String(maNhanHieu).trim() !== "" ? Number(maNhanHieu) : null)
                : don.maNhanHieu;
        let resolvedUpdatedMaNhanHieu = effectiveMaNhanHieu;
        if (nhanHieu && typeof nhanHieu === "object") {
            const brandRes = await safeUpsertNhanHieuForDon({
                existingMaNhanHieu: effectiveMaNhanHieu,
                nhanHieuInput: nhanHieu,
                isUpdate: true,
                isRelaxedIPACMode: effectiveRelaxed,
                transaction: t,
            });
            if (!brandRes.ok) {
                await t.rollback();
                return res.status(400).json({ message: brandRes.message });
            }
            resolvedUpdatedMaNhanHieu = brandRes.maNhanHieu;
        }
        const updatePayload = { ...updateData };
        if (resolvedUpdatedMaNhanHieu !== undefined && (maNhanHieu !== undefined || nhanHieu)) {
            updatePayload.maNhanHieu = resolvedUpdatedMaNhanHieu;
        }
        if (maNguoiXuLy1 !== undefined) updatePayload.maNguoiXuLy1 = maNguoiXuLy1 || null;
        if (maNguoiXuLy2 !== undefined) updatePayload.maNguoiXuLy2 = maNguoiXuLy2 || null;
        await don.update(updatePayload, { transaction: t });

        // Đồng bộ SPDV trước để có thể đồng bộ dsNhomSPDV / chiTietNhomSPDV sang GCN_NH_KH
        let effectiveSpdvRows = null;
        if (Array.isArray(maSPDVList) || Array.isArray(spdvDetails)) {
            const normalizedSPDVs = normalizeSpdvInputs(maSPDVList, spdvDetails);
            await DonDK_SPDV_KH.destroy({
                where: { maDonDangKy },
                transaction: t
            });
            for (const sp of normalizedSPDVs) {
                await DonDK_SPDV_KH.create({
                    maDonDangKy,
                    maSPDV: sp.maSPDV,
                    danhMucChiTietSPDV: sp.danhMucChiTietSPDV,
                }, { transaction: t });
            }
            await don.update({ soLuongNhomNice: normalizedSPDVs.length }, { transaction: t });
            effectiveSpdvRows = normalizedSPDVs;
        }

        let idGCN_NH = null;
        const hasIncomingSoBang = Boolean(updateData.soBang && String(updateData.soBang).trim() !== "");
        const hasGcnOnlyField = (
            laVanBangDienTu !== undefined ||
            fileVanBangDienTu !== undefined ||
            maXacThucDienTu !== undefined ||
            thongTinChuKySo !== undefined ||
            ngayCongBo !== undefined ||
            soCongBao !== undefined ||
            hanPhanDoi !== undefined ||
            ngayMoNopTuyenThe !== undefined ||
            hanChotNopTuyenThe !== undefined ||
            hanNopTuyenThe !== undefined ||
            hanGiaHan !== undefined ||
            updateData.ngayCapBang !== undefined ||
            updateData.ngayHetHanBang !== undefined ||
            effectiveSpdvRows !== null
        );

        if (hasIncomingSoBang || (don.idGCN_NH && hasGcnOnlyField)) {
            const actualMaHoSo = maHoSo || updateData.maHoSoVuViec || don.maHoSo || don.maHoSoVuViec || null;
            if (effectiveSpdvRows === null) {
                effectiveSpdvRows = await DonDK_SPDV_KH.findAll({
                    where: { maDonDangKy },
                    attributes: ["maSPDV", "danhMucChiTietSPDV"],
                    raw: true,
                    transaction: t,
                });
            }
            const spdvSummary = buildGcnSpdvSummary(effectiveSpdvRows);

            if (don.idGCN_NH) {
                const gcn = await GCN_NH_KH.findByPk(don.idGCN_NH, { transaction: t });
                if (gcn) {
                    const effectiveNgayNopDon = don.ngayNopDon || gcn.ngayNopDon;
                    const effectiveNgayCapBang = updateData.ngayCapBang !== undefined
                        ? (updateData.ngayCapBang || null)
                        : gcn.ngayCapBang;
                    const prevCapNorm = toIsoDateOnly(gcn.ngayCapBang || previousNgayCapBang);
                    const nextCapNorm = toIsoDateOnly(effectiveNgayCapBang);
                    const isNgayCapBangChanged = updateData.ngayCapBang !== undefined && nextCapNorm !== prevCapNorm;

                    const effectiveNgayCongBo = ngayCongBo !== undefined ? (ngayCongBo || null) : gcn.ngayCongBo;
                    const isNgayCongBoChanged = ngayCongBo !== undefined && toIsoDateOnly(ngayCongBo) !== toIsoDateOnly(gcn.ngayCongBo);
                    const resolvedHanPhanDoi = hanPhanDoi !== undefined
                        ? (hanPhanDoi || (effectiveNgayCongBo ? computeHanPhanDoiSauCapBang(effectiveNgayCongBo) : null))
                        : (isNgayCongBoChanged
                            ? (effectiveNgayCongBo ? computeHanPhanDoiSauCapBang(effectiveNgayCongBo) : null)
                            : (gcn.hanPhanDoi || (effectiveNgayCongBo ? computeHanPhanDoiSauCapBang(effectiveNgayCongBo) : null)));

                    let nextTrangThaiHieuLucKH = gcn.trangThaiHieuLucKH || "DA_CAP_CHO_CONG_BO";
                    if (effectiveNgayCongBo && nextTrangThaiHieuLucKH === "DA_CAP_CHO_CONG_BO") {
                        nextTrangThaiHieuLucKH = "DA_CONG_BO_CHO_PHAN_DOI";
                    }

                    const renewalWin = computeRenewalWindowKH({
                        ngayNopDon: effectiveNgayNopDon,
                        currentNgayHetHanBang: updateData.ngayHetHanBang !== undefined ? updateData.ngayHetHanBang : gcn.ngayHetHanBang,
                    });

                    // Affidavit: nếu đã có ngayGiaHanGanNhat thì TUYỆT ĐỐI giữ nguyên mốc tính từ ngày gia hạn gần nhất
                    let nextNgayMoNopTuyenThe = gcn.ngayMoNopTuyenThe || null;
                    let nextHanChotNopTuyenThe = gcn.hanChotNopTuyenThe || null;
                    let nextHanNopTuyenThe = gcn.hanNopTuyenThe || null;

                    if (gcn.ngayGiaHanGanNhat) {
                        const affFromRenewal = computeAffidavitWindow(gcn.ngayGiaHanGanNhat);
                        nextNgayMoNopTuyenThe = gcn.ngayMoNopTuyenThe || affFromRenewal.ngayMoNopTuyenThe || null;
                        nextHanChotNopTuyenThe = gcn.hanChotNopTuyenThe || affFromRenewal.hanChotNopTuyenThe || null;
                        nextHanNopTuyenThe = gcn.hanNopTuyenThe || nextHanChotNopTuyenThe || affFromRenewal.hanNopTuyenThe || null;
                    } else {
                        const affFromGrant = computeAffidavitWindow(effectiveNgayCapBang);
                        const clientSentNewMo = ngayMoNopTuyenThe !== undefined && toIsoDateOnly(ngayMoNopTuyenThe) !== toIsoDateOnly(gcn.ngayMoNopTuyenThe);
                        const clientSentNewChot = hanChotNopTuyenThe !== undefined && toIsoDateOnly(hanChotNopTuyenThe) !== toIsoDateOnly(gcn.hanChotNopTuyenThe);
                        const clientSentNewHan = hanNopTuyenThe !== undefined && toIsoDateOnly(hanNopTuyenThe) !== toIsoDateOnly(gcn.hanNopTuyenThe);

                        if (isNgayCapBangChanged) {
                            nextNgayMoNopTuyenThe = clientSentNewMo ? (ngayMoNopTuyenThe || null) : (affFromGrant.ngayMoNopTuyenThe || null);
                            nextHanChotNopTuyenThe = clientSentNewChot
                                ? (hanChotNopTuyenThe || null)
                                : (clientSentNewHan ? (hanNopTuyenThe || null) : (affFromGrant.hanChotNopTuyenThe || null));
                            nextHanNopTuyenThe = clientSentNewHan
                                ? (hanNopTuyenThe || null)
                                : (nextHanChotNopTuyenThe || affFromGrant.hanNopTuyenThe || null);
                        } else {
                            nextNgayMoNopTuyenThe = ngayMoNopTuyenThe !== undefined
                                ? (ngayMoNopTuyenThe || null)
                                : (gcn.ngayMoNopTuyenThe || affFromGrant.ngayMoNopTuyenThe || null);
                            nextHanChotNopTuyenThe = hanChotNopTuyenThe !== undefined
                                ? (hanChotNopTuyenThe || null)
                                : (gcn.hanChotNopTuyenThe || affFromGrant.hanChotNopTuyenThe || null);
                            nextHanNopTuyenThe = hanNopTuyenThe !== undefined
                                ? (hanNopTuyenThe || null)
                                : (gcn.hanNopTuyenThe || nextHanChotNopTuyenThe || affFromGrant.hanNopTuyenThe || null);
                        }
                    }

                    const nextChiTietNhomSPDV = spdvSummary.chiTietNhomSPDV
                        ? spdvSummary.chiTietNhomSPDV
                        : (gcn.chiTietNhomSPDV || null);

                    await gcn.update({
                        soBang: updateData.soBang || gcn.soBang,
                        quyetDinhSo: updateData.quyetDinhSo !== undefined ? updateData.quyetDinhSo : gcn.quyetDinhSo,
                        ngayCapBang: effectiveNgayCapBang,
                        ngayHetHanBang: renewalWin.ngayHetHanBang || null,
                        hanGiaHan: (hanGiaHan !== undefined ? hanGiaHan : gcn.hanGiaHan) || renewalWin.hanGiaHan || null,
                        ngayMoGiaHan: renewalWin.ngayMoGiaHan || null,
                        hanAnHanGiaHan: renewalWin.hanAnHanGiaHan || null,
                        ngayMoNopTuyenThe: nextNgayMoNopTuyenThe,
                        hanChotNopTuyenThe: nextHanChotNopTuyenThe,
                        hanNopTuyenThe: nextHanNopTuyenThe,
                        ngayCongBo: effectiveNgayCongBo,
                        soCongBao: soCongBao !== undefined ? (soCongBao || null) : gcn.soCongBao,
                        hanPhanDoi: resolvedHanPhanDoi,
                        laVanBangDienTu: resolveLaVanBangDienTuKH(laVanBangDienTu, effectiveNgayCapBang, gcn.laVanBangDienTu),
                        fileVanBangDienTu: fileVanBangDienTu !== undefined ? (fileVanBangDienTu || null) : gcn.fileVanBangDienTu,
                        maXacThucDienTu: maXacThucDienTu !== undefined ? (maXacThucDienTu || null) : gcn.maXacThucDienTu,
                        thongTinChuKySo: thongTinChuKySo !== undefined ? (thongTinChuKySo || null) : gcn.thongTinChuKySo,
                        trangThaiHieuLucKH: nextTrangThaiHieuLucKH,
                        dsNhomSPDV: spdvSummary.dsNhomSPDV !== null ? spdvSummary.dsNhomSPDV : gcn.dsNhomSPDV,
                        chiTietNhomSPDV: nextChiTietNhomSPDV,
                        ngayGuiBangChoKhachHang: updateData.ngayGuiBangChoKhachHang !== undefined ? (updateData.ngayGuiBangChoKhachHang || null) : gcn.ngayGuiBangChoKhachHang,
                        maNhanHieu: gcn.maNhanHieu || resolvedUpdatedMaNhanHieu || don.maNhanHieu || null,
                        trangThaiDon: updateData.trangThaiDon || gcn.trangThaiDon,
                        soDon: don.soDon,
                        idKhachHang: don.idKhachHang,
                        idDoiTac: don.idDoiTac,
                        ngayNopDon: effectiveNgayNopDon,
                        clientsRef: don.clientsRef,
                        maHoSo: actualMaHoSo || gcn.maHoSo
                    }, { transaction: t });
                }
                idGCN_NH = don.idGCN_NH;
            } else if (hasIncomingSoBang) {
                // Nếu chưa có thì tạo mới
                const effectiveNgayCapBang = updateData.ngayCapBang || don.ngayCapBang || null;
                const resolvedCamDates = buildCambodiaGCNDatesPayload({
                    ngayNopDon: don.ngayNopDon,
                    ngayCapBang: effectiveNgayCapBang,
                    ngayHetHanBang: updateData.ngayHetHanBang || don.ngayHetHanBang,
                    hanGiaHan,
                    ngayCongBo: ngayCongBo || null,
                    hanPhanDoi: hanPhanDoi || null,
                    ngayMoNopTuyenThe: ngayMoNopTuyenThe || null,
                    hanChotNopTuyenThe: hanChotNopTuyenThe || null,
                    hanNopTuyenThe: hanNopTuyenThe || null,
                });
                const newGCN = await GCN_NH_KH.create({
                    maDonDangKy: maDonDangKy,
                    soBang: updateData.soBang || null,
                    quyetDinhSo: cleanString(updateData.quyetDinhSo !== undefined ? updateData.quyetDinhSo : don.quyetDinhSo),
                    ngayCapBang: effectiveNgayCapBang,
                    ngayHetHanBang: resolvedCamDates.ngayHetHanBang,
                    hanGiaHan: resolvedCamDates.hanGiaHan,
                    ngayMoGiaHan: resolvedCamDates.ngayMoGiaHan,
                    hanAnHanGiaHan: resolvedCamDates.hanAnHanGiaHan,
                    ngayMoNopTuyenThe: resolvedCamDates.ngayMoNopTuyenThe,
                    hanChotNopTuyenThe: resolvedCamDates.hanChotNopTuyenThe,
                    hanNopTuyenThe: resolvedCamDates.hanNopTuyenThe,
                    ngayCongBo: ngayCongBo || null,
                    soCongBao: soCongBao || null,
                    hanPhanDoi: resolvedCamDates.hanPhanDoi,
                    laVanBangDienTu: resolveLaVanBangDienTuKH(laVanBangDienTu, effectiveNgayCapBang),
                    fileVanBangDienTu: fileVanBangDienTu || null,
                    maXacThucDienTu: maXacThucDienTu || null,
                    thongTinChuKySo: thongTinChuKySo || null,
                    trangThaiHieuLucKH: ngayCongBo ? "DA_CONG_BO_CHO_PHAN_DOI" : "DA_CAP_CHO_CONG_BO",
                    dsNhomSPDV: spdvSummary.dsNhomSPDV,
                    chiTietNhomSPDV: spdvSummary.chiTietNhomSPDV,
                    ngayGuiBangChoKhachHang: updateData.ngayGuiBangChoKhachHang || don.ngayGuiBangChoKhachHang || null,
                    idKhachHang: don.idKhachHang,
                    idDoiTac: don.idDoiTac,
                    maHoSo: actualMaHoSo,
                    clientsRef: don.clientsRef,
                    maNhanHieu: resolvedUpdatedMaNhanHieu ?? don.maNhanHieu ?? null,
                    maQuocGia: "KH",
                    trangThaiDon: updateData.trangThaiDon || don.trangThaiDon,
                    soDon: don.soDon,
                    ngayNopDon: don.ngayNopDon,
                    daiDienSHTT: don.daiDienSHTT || null,
                    diaChiGiaoDichDaiDienKH: don.diaChiGiaoDichDaiDienKH || null,
                    tuyenBoLoaiTruBaoHo: don.tuyenBoLoaiTruBaoHo || null,
                    thongTinQuyenUuTien: don.coQuyenUuTien
                        ? {
                            soDonUuTien: don.soDonUuTien || null,
                            ngayUuTien: don.ngayUuTien || null,
                            maQuocGiaUuTien: don.maQuocGiaUuTien || null,
                        }
                        : null,
                }, { transaction: t });

                idGCN_NH = newGCN.id;
            }
        }
        // Update lại DonDangKy
        if (idGCN_NH && (hasIncomingSoBang || !don.idGCN_NH)) {
            await don.update({ idGCN_NH, trangThaiHoSoKH: "DA_CAP_VAN_BANG_DIEN_TU" }, { transaction: t });
        }

        if (updateData.idGUQ) {
            const guq = await GiayUyQuyen.findByPk(updateData.idGUQ, { transaction: t });

            if (guq) {
                const isEmptySoDonGoc =
                    guq.soDonGoc === null ||
                    guq.soDonGoc === undefined ||
                    (typeof guq.soDonGoc === "string" && guq.soDonGoc.trim() === "");

                if (isEmptySoDonGoc && updateData.soDon) {
                    await guq.update(
                        { soDonGoc: updateData.soDon },
                        { transaction: t }
                    );
                }
            }
        }
        // const hanXuLy = await tinhHanXuLy(don);
        // const hanTraLoi = await tinhHanTraLoi(don);

        // await don.update({ hanXuLy, hanTraLoi }, { transaction: t });
        const taiLieusHienTai = await TaiLieu_KH.findAll({
            where: { maDonDangKy },
            transaction: t
        });

        const maTaiLieusTruyenLen = taiLieus?.filter(tl => tl.maTaiLieu).map(tl => tl.maTaiLieu) || [];

        for (const taiLieuCu of taiLieusHienTai) {
            if (!maTaiLieusTruyenLen.includes(taiLieuCu.maTaiLieu)) {
                await taiLieuCu.destroy({ transaction: t });
            }
        }

        if (Array.isArray(taiLieus)) {
            for (const taiLieu of taiLieus) {
                const loaiBanNop = taiLieu.loaiBanNop || "CHUA_NOP";
                const resolvedHanBanGoc = taiLieu.hanNopBanGoc || null;
                const resolvedNgayBanGoc = taiLieu.ngayNopBanGoc || (loaiBanNop === "DA_NOP_BAN_GOC" ? todayKH() : null);
                if (taiLieu.maTaiLieu) {
                    await TaiLieu_KH.update({
                        tenTaiLieu: taiLieu.tenTaiLieu,
                        linkTaiLieu: taiLieu.linkTaiLieu,
                        trangThai: taiLieu.trangThai,
                        loaiBanNop,
                        hanNopBanGoc: loaiBanNop === "DA_NOP_BAN_GOC" ? null : resolvedHanBanGoc,
                        ngayNopBanGoc: resolvedNgayBanGoc,
                        daCongChung: parseBoolFlag(taiLieu.daCongChung),
                    }, {
                        where: { maTaiLieu: taiLieu.maTaiLieu },
                        transaction: t
                    });
                } else {
                    await TaiLieu_KH.create({
                        tenTaiLieu: taiLieu.tenTaiLieu,
                        linkTaiLieu: taiLieu.linkTaiLieu,
                        trangThai: taiLieu.trangThai,
                        loaiBanNop,
                        hanNopBanGoc: loaiBanNop === "DA_NOP_BAN_GOC" ? null : resolvedHanBanGoc,
                        ngayNopBanGoc: resolvedNgayBanGoc,
                        daCongChung: parseBoolFlag(taiLieu.daCongChung),
                        maDonDangKy: maDonDangKy
                    }, { transaction: t });
                }
            }
        }

        // ==================== Đồng bộ Vụ Việc ====================
        const effectiveMaHoSoForVV = don.maHoSo || (maHoSo && String(maHoSo).trim() !== "" ? String(maHoSo).trim() : null);
        if (Array.isArray(vuViecs) && effectiveMaHoSoForVV) {
            const vuViecsHienTai = await VuViec.findAll({
                where: { maHoSo: effectiveMaHoSoForVV },
                transaction: t
            });

            const idVuViecsTruyenLen = vuViecs
                .filter(vv => vv.id)
                .map(vv => vv.id);

            // Xoá vụ việc không còn trong request
            for (const vuViecCu of vuViecsHienTai) {
                if (!idVuViecsTruyenLen.includes(vuViecCu.id)) {
                    await vuViecCu.destroy({ transaction: t });
                }
            }

            // Thêm mới hoặc cập nhật vụ việc
            for (const vuViec of vuViecs) {
                if (!don.idKhachHang) continue;
                let ngayXuatBill = null;
                let maNguoiXuatBill = null;
                if (vuViec.xuatBill === true) {
                    ngayXuatBill = new Date();
                    maNguoiXuatBill = maNhanSuCapNhap
                }
                if (vuViec.id) {
                    await VuViec.update(
                        {
                            tenVuViec: vuViec.tenVuViec,
                            moTa: vuViec.moTa,
                            trangThai: vuViec.trangThai,
                            maHoSo: effectiveMaHoSoForVV,
                            maDon: maDonDangKy,
                            soDon: don.soDon,
                            idKhachHang: don.idKhachHang,
                            idDoiTac: don.idDoiTac,
                            maQuocGiaVuViec: "KH",
                            ngayTaoVV: new Date(),
                            maNguoiXuLy: vuViec.maNguoiXuLy,
                            clientsRef: don.clientsRef,
                            tenBang: "DonDangKyNhanHieu",
                            deadline: vuViec.deadline,
                            softDeadline: vuViec.softDeadline,
                            xuatBill: vuViec.xuatBill,
                            ngayXuatBill: ngayXuatBill,
                            maNguoiXuatBill: maNguoiXuatBill,
                            soTien: vuViec.soTien,
                            isMainCase: vuViec.isMainCase,
                        },
                        {
                            where: { id: vuViec.id },
                            transaction: t
                        }
                    );
                } else {
                    await VuViec.create(
                        {
                            tenVuViec: vuViec.tenVuViec,
                            moTa: vuViec.moTa,
                            trangThai: vuViec.trangThai,
                            maHoSo: effectiveMaHoSoForVV,
                            maDon: maDonDangKy,
                            soDon: don.soDon,
                            idKhachHang: don.idKhachHang,
                            idDoiTac: don.idDoiTac,
                            maQuocGiaVuViec: "KH",
                            ngayTaoVV: new Date(),
                            maNguoiXuLy: vuViec.maNguoiXuLy,
                            clientsRef: don.clientsRef,
                            tenBang: "DonDangKyNhanHieu",
                            deadline: vuViec.deadline,
                            softDeadline: vuViec.softDeadline,
                            xuatBill: vuViec.xuatBill,
                            ngayXuatBill: ngayXuatBill,
                            maNguoiXuatBill: maNguoiXuatBill,
                            soTien: vuViec.soTien,
                            isMainCase: vuViec.isMainCase,
                        },
                        { transaction: t }
                    );
                }
            }
        }


        if (Array.isArray(lichSuThamDinh)) {
            // LUÔN xóa LichSuGiaHan_KH trước LichSuThamDinh_KH để tránh lỗi FK khi xóa hết gia hạn
            await LichSuGiaHan_KH.destroy({
                where: { maDonDangKy },
                transaction: t
            });
            await LichSuThamDinh_KH.destroy({
                where: { maDonDangKy },
                transaction: t
            });
            await saveLichSuThamDinhAndGiaHan({
                maDonDangKy,
                lichSuThamDinh,
                transaction: t,
            });
        }
        // Chỉ cập nhật DonSuaDoi_NH_KH nếu client chủ động gửi object donSuaDoi có id (không ghi đè/xóa khi undefined/null)
        if (donSuaDoi && typeof donSuaDoi === "object" && donSuaDoi.id) {
            const ds = donSuaDoi;
            const existingDS = await DonSuaDoi_NH_KH.findByPk(ds.id, { transaction: t });
            if (existingDS) {
                await existingDS.update({
                    soDon: ds.soDon ?? existingDS.soDon,
                    ngayYeuCau: ds.ngayYeuCau ?? existingDS.ngayYeuCau,
                    lanSuaDoi: ds.lanSuaDoi ?? existingDS.lanSuaDoi,
                    ngayGhiNhanSuaDoi: Number(existingDS.trangThaiDuyet) === 1 ? (ds.ngayGhiNhanSuaDoi ?? existingDS.ngayGhiNhanSuaDoi) : null,
                    duocGhiNhanSuaDoi: ds.duocGhiNhanSuaDoi ?? existingDS.duocGhiNhanSuaDoi,
                    moTa: ds.moTa ?? existingDS.moTa,
                    suaDoiDaiDien: ds.suaDoiDaiDien ?? existingDS.suaDoiDaiDien,
                    ndSuaDoiDaiDien: ds.ndSuaDoiDaiDien ?? existingDS.ndSuaDoiDaiDien,
                    suaDoiTenChuDon: ds.suaDoiTenChuDon ?? existingDS.suaDoiTenChuDon,
                    ndSuaDoiTenChuDon: ds.ndSuaDoiTenChuDon ?? existingDS.ndSuaDoiTenChuDon,
                    suaDoiDiaChi: ds.suaDoiDiaChi ?? existingDS.suaDoiDiaChi,
                    ndSuaDoiDiaChi: ds.ndSuaDoiDiaChi ?? existingDS.ndSuaDoiDiaChi,
                    suaNhan: ds.suaNhan ?? existingDS.suaNhan,
                    ndSuaNhan: ds.ndSuaNhan ?? existingDS.ndSuaNhan,
                    suaNhomSPDV: ds.suaNhomSPDV ?? existingDS.suaNhomSPDV,
                    ndSuaNhomSPDV: ds.ndSuaNhomSPDV ?? existingDS.ndSuaNhomSPDV,
                    suaDoiNoiDungKhac: ds.suaDoiNoiDungKhac ?? existingDS.suaDoiNoiDungKhac,
                    ndSuaDoiNoiDungKhac: ds.ndSuaDoiNoiDungKhac ?? existingDS.ndSuaDoiNoiDungKhac,
                    maNhanSuCapNhap: maNhanSuCapNhap || existingDS.maNhanSuCapNhap
                }, { transaction: t });
            }
        }
        if (donTach) {
            const ds = donTach;
            if (ds.id) {

                const existingDS = await DonTachNH_KH.findByPk(ds.id, { transaction: t });
                if (existingDS) {
                    await existingDS.update({
                        soDon: ds.soDon || existingDS.soDon,
                        dsNhomSPDV: ds.dsNhomSPDV || existingDS.dsNhomSPDV,
                        ngayYeuCau: ds.ngayYeuCauTD || existingDS.ngayYeuCauTD,
                        lanTachDon: ds.lanTachDon ?? existingDS.lanTachDon,
                        ngayGhiNhanTachDon: ds.ngayGhiNhanTD || existingDS.ngayGhiNhanTD,
                        ndTachDon: ds.ndTachDon ?? existingDS.ndTachDon,
                        moTa: ds.moTa || existingDS.moTa,
                        maNhanSuCapNhap: maNhanSuCapNhap || existingDS.maNhanSuCapNhap
                    }, { transaction: t });
                }
            }
        }
        if (changedFields.length > 0) {
            await sendGenericNotification({
                maNhanSuCapNhap,
                title: "Cập nhập đơn đăng ký",
                bodyTemplate: (tenNhanSu) =>
                    `${tenNhanSu} đã cập nhập đơn đăng ký'${don.soDon || don.maDonDangKy}'`,
                data: {
                    maDonDangKy,
                    changes: changedFields,
                },
            });

        }
        await recomputeDeadlinesAndStatusKH(don, t);
        await t.commit();
        res.json({ message: "Cập nhật đơn thành công", data: don });
    } catch (error) {
        await t.rollback();
        res.status(400).json({ message: error.message });
    }
};


export const deleteApplication_KH = async (req, res) => {
    try {
        const { maDonDangKy, maNhanSuCapNhap } = req.body;

        if (!maDonDangKy) {
            return res.status(400).json({ message: "Thiếu mã đơn đăng ký" });
        }

        const don = await DonDangKyNhanHieu_KH.findByPk(maDonDangKy);
        if (!don) {
            return res.status(404).json({ message: "Không tìm thấy đơn đăng ký" });
        }
        await TaiLieu_KH.destroy({ where: { maDonDangKy: maDonDangKy } });
        await don.destroy();
        await sendGenericNotification({
            maNhanSuCapNhap,
            title: "Xóa đơn đăng ký",
            bodyTemplate: (tenNhanSu) =>
                `${tenNhanSu} đã xóa đơn đăng ký '${don.soDon}'`,
            data: {
                maDonDangKy,
            },
        });
        res.status(200).json({ message: "Đã xoá đơn đăng ký và tài liệu liên quan" });
    } catch (error) {
        if (error.name === "SequelizeForeignKeyConstraintError") {
            return res.status(400).json({ message: "Đơn đăng ký đang được sử dụng, không thể xóa." });
        }

        res.status(500).json({ message: error.message });
    }
};


export const getFullApplicationDetail_KH = async (req, res) => {
    try {
        const { maDonDangKy } = req.body;
        if (!maDonDangKy) {
            return res.status(400).json({ message: "Thiếu mã đơn đăng ký" });
        }

        const don = await DonDangKyNhanHieu_KH.findOne({
            where: { maDonDangKy },
            include: [
                {
                    model: TaiLieu_KH,
                    as: "taiLieuChuaNop_KH",
                    required: false,
                    attributes: ["maTaiLieu", "tenTaiLieu", "linkTaiLieu", "trangThai", "loaiBanNop", "hanNopBanGoc", "ngayNopBanGoc", "daCongChung"]
                },
                {
                    model: DonDK_SPDV_KH,
                    as: "DonDK_SPDV_KH",
                    required: false,
                    attributes: ["maSPDV", "danhMucChiTietSPDV"],
                    include: [
                        {
                            model: SanPham_DichVu,
                            as: "SanPham_DichVu",
                            required: false,
                            attributes: ["maSPDV", "tenSPDV"],
                        },
                    ],
                },
                {
                    model: NhanHieu,
                    as: "nhanHieu",
                    required: false,
                    attributes: ["maNhanHieu", "tenNhanHieu", "linkAnh"]
                },
                {
                    model: LichSuThamDinh_KH,
                    as: "lichSuThamDinh",
                    required: false,
                    attributes: {
                        exclude: ['createdAt', 'updatedAt']
                    },
                    include: [
                        {
                            model: LichSuGiaHan_KH,
                            as: "giaHanList",
                            required: false,
                            attributes: { exclude: ['createdAt', 'updatedAt'] }
                        }
                    ]
                },
                {
                    model: KhachHangCuoi,
                    as: "khachHang",
                    required: false,
                    attributes: ["id", "maKhachHang", "tenKhachHang", "diaChi", "sdt"]
                },
                {
                    model: DoiTac,
                    as: "doitac",
                    required: false,
                    attributes: ["id", "maDoiTac", "tenDoiTac", "diaChi", "sdt", "email"]
                },
                {
                    model: GiayUyQuyen,
                    as: "GiayUyQuyen",
                    required: false,
                    attributes: ["id", "soDonGoc", "soGUQ"],
                }
            ]
        });

        if (!don) {
            return res.status(404).json({ message: "Không tìm thấy đơn đăng ký" });
        }

        const plainDon = don.toJSON();

        // Nếu cần tách lịch sử thẩm định HT/ND thì bật lại đoạn dưới
        // plainDon.lichSuThamDinhHT = [];
        // plainDon.lichSuThamDinhND = [];
        // if (Array.isArray(plainDon.lichSuThamDinh)) {
        //     for (const item of plainDon.lichSuThamDinh) {
        //         if (item.loaiThamDinh === "HinhThuc") {
        //             plainDon.lichSuThamDinhHT.push(item);
        //         } else if (item.loaiThamDinh === "NoiDung") {
        //             plainDon.lichSuThamDinhND.push(item);
        //         }
        //     }
        // }
        // delete plainDon.lichSuThamDinh;

        // Mã SPDV list
        // Lấy danh sách vụ việc theo maHoSo
        if (plainDon.maHoSo) {
            const vuViecs = await VuViec.findAll({
                where: { maHoSo: plainDon.maHoSo },
                attributes: [
                    "id",
                    "maHoSo",
                    "tenVuViec",
                    "soDon",
                    "idKhachHang",
                    "ngayTaoVV",
                    "deadline",
                    "softDeadline",
                    "soTien",
                    "loaiTienTe",
                    "xuatBill",
                    "isMainCase",
                    "maNguoiXuLy",
                    "moTa",
                ],
                order: [["createdAt", "DESC"]],
            });
            plainDon.vuViec = vuViecs.map((v) => v.toJSON());
        } else {
            plainDon.vuViec = [];
        }
        plainDon.spdvDetails = Array.isArray(plainDon.DonDK_SPDV_KH)
            ? plainDon.DonDK_SPDV_KH.map(sp => ({
                maSPDV: sp.maSPDV,
                tenSPDV: sp.SanPham_DichVu?.tenSPDV || null,
                danhMucChiTietSPDV: sp.danhMucChiTietSPDV || null,
            }))
            : [];
        plainDon.maSPDVList = plainDon.spdvDetails.map(sp => sp.maSPDV);
        delete plainDon.DonDK_SPDV_KH;
        sortLichSuThamDinhAndGiaHan(plainDon);
        await attachLinkedGcnMetadataToDon(plainDon);

        // ====== PHẦN ĐƠN SỬA ĐỔI, CHUYỂN QUYỀN & PHẢ HỆ (KH) ======
        await Promise.all([autoRejectExpiredDonSuaDoi_KH(), autoRejectExpiredDonCQSH_KH()]);

        plainDon.laDonTiepNhan = Boolean(plainDon.laDonTiepNhan);
        plainDon.laDonChiDinhNghiepVu = Boolean(plainDon.laDonChiDinhNghiepVu);
        plainDon.donGoc = plainDon.donGoc ?? 0;

        // 0. Phả hệ đơn cha của đơn hiện tại (Sửa đổi / Chuyển quyền / Tách đơn KH)
        const graphKH = await getDonKHLineageGraph();
        const parentEdge = graphKH.parentOf.get(plainDon.maDonDangKy) || null;
        if (parentEdge?.parentMaDon) {
            const parentDon = await DonDangKyNhanHieu_KH.findOne({
                where: { maDonDangKy: parentEdge.parentMaDon },
                attributes: ["maDonDangKy", "soDon", "ngayNopDon", "maHoSo", "maHoSoVuViec", "loaiDon"],
                raw: true,
            });
            plainDon.maDonDangKyGoc = parentEdge.parentMaDon;
            plainDon.soDonGoc = parentDon?.soDon || null;
            plainDon.ngayNopDonGoc = parentDon?.ngayNopDon || null;
            plainDon.loaiBienDongGoc = parentEdge.loaiBienDong || null;
            plainDon.donCha = parentDon
                ? {
                      maDonDangKy: parentDon.maDonDangKy,
                      soDon: parentDon.soDon,
                      ngayNopDon: parentDon.ngayNopDon,
                      loaiBienDong: parentEdge.loaiBienDong,
                  }
                : null;
        } else {
            plainDon.maDonDangKyGoc = null;
            plainDon.soDonGoc = null;
            plainDon.ngayNopDonGoc = null;
            plainDon.loaiBienDongGoc = null;
            plainDon.donCha = null;
        }

        // 1. Tờ khai sửa đổi & chuyển quyền của chính đơn KH hiện tại
        const [donSuaDoiHienTai, donCQHienTai] = await Promise.all([
            DonSuaDoi_NH_KH.findOne({
                where: {
                    [Op.or]: [
                        { maDonDangKy: plainDon.maDonDangKy },
                        { maDonDangKyGoc: plainDon.maDonDangKy, trangThaiDuyet: 0 },
                    ],
                },
                order: [["id", "DESC"]],
            }),
            DonCQSH_KH.findOne({
                where: {
                    [Op.or]: [
                        { maDonDangKy: plainDon.maDonDangKy },
                        { maDonDangKyGoc: plainDon.maDonDangKy, trangThaiDuyet: 0 },
                    ],
                },
                include: [
                    {
                        model: KhachHangCuoi,
                        as: "khachHangMoi",
                        required: false,
                        attributes: ["id", "tenKhachHang", "maKhachHang", "diaChi", "sdt"],
                    },
                ],
                order: [["id", "DESC"]],
            }),
        ]);
        if (donSuaDoiHienTai) {
            const sdPlain = donSuaDoiHienTai.toJSON();
            sdPlain.ngayGhiNhanSuaDoi = Number(sdPlain.trangThaiDuyet) === 1 ? sdPlain.ngayGhiNhanSuaDoi : null;
            plainDon.donSuaDoi = sdPlain;
        }
        if (donCQHienTai) {
            const cqPlain = donCQHienTai.toJSON();
            cqPlain.ngayGhiNhanCQ = Number(cqPlain.trangThaiDuyet) === 1 ? cqPlain.ngayGhiNhanCQ : null;
            plainDon.donCQSH = cqPlain;
        }

        // 2. Biến động đang chờ duyệt (trangThaiDuyet = 0) của đơn hiện tại: gồm cả Sửa đổi + Chuyển quyền
        const [pendingSuaDoiRows, pendingCQRows] = await Promise.all([
            DonSuaDoi_NH_KH.findAll({
                where: { maDonDangKyGoc: plainDon.maDonDangKy, trangThaiDuyet: 0 },
                attributes: ["id", "soDon", "ngayYeuCau", "lanSuaDoi", "hanTraLoi"],
                order: [["id", "DESC"]],
                raw: true,
            }),
            DonCQSH_KH.findAll({
                where: { maDonDangKyGoc: plainDon.maDonDangKy, trangThaiDuyet: 0 },
                attributes: ["id", "soDon", "ngayYeuCau", "lanChuyenQuyen", "hanTraLoi"],
                order: [["id", "DESC"]],
                raw: true,
            }),
        ]);
        plainDon.dsBienDongChoDuyet = [
            ...pendingSuaDoiRows.map((sd) => ({
                id: sd.id,
                loaiBienDong: "SUA_DOI",
                tenBienDong: "Đơn sửa đổi",
                soDon: sd.soDon,
                ngayYeuCau: sd.ngayYeuCau,
                lanBienDong: sd.lanSuaDoi,
                hanTraLoi: sd.hanTraLoi || null,
            })),
            ...pendingCQRows.map((cq) => ({
                id: cq.id,
                loaiBienDong: "CHUYEN_QUYEN",
                tenBienDong: "Đơn chuyển quyền sở hữu",
                soDon: cq.soDon,
                ngayYeuCau: cq.ngayYeuCau,
                lanBienDong: cq.lanChuyenQuyen,
                hanTraLoi: cq.hanTraLoi || null,
            })),
        ];
        plainDon.dangSuaDoi = pendingSuaDoiRows.length > 0;
        plainDon.dangChuyenQuyen = pendingCQRows.length > 0;

        // 3. Danh sách đơn con sau sửa đổi / chuyển quyền nếu đơn hiện tại đã đóng băng (donGoc = 1)
        plainDon.dsDonCon = [];
        if (Number(plainDon.donGoc) === 1) {
            const [approvedSDChildren, approvedCQChildren] = await Promise.all([
                DonSuaDoi_NH_KH.findAll({
                    where: {
                        maDonDangKyGoc: plainDon.maDonDangKy,
                        trangThaiDuyet: 1,
                        maDonDangKy: { [Op.and]: [{ [Op.not]: null }, { [Op.ne]: "" }] },
                    },
                    include: [
                        {
                            model: DonDangKyNhanHieu_KH,
                            as: "donMoi",
                            required: false,
                            attributes: ["maDonDangKy", "soDon"],
                        },
                    ],
                    order: [["id", "DESC"]],
                }),
                DonCQSH_KH.findAll({
                    where: {
                        maDonDangKyGoc: plainDon.maDonDangKy,
                        trangThaiDuyet: 1,
                        maDonDangKy: { [Op.and]: [{ [Op.not]: null }, { [Op.ne]: "" }] },
                    },
                    include: [
                        {
                            model: DonDangKyNhanHieu_KH,
                            as: "donMoi",
                            required: false,
                            attributes: ["maDonDangKy", "soDon"],
                        },
                    ],
                    order: [["id", "DESC"]],
                }),
            ]);
            plainDon.dsDonCon = [
                ...approvedSDChildren.map((c) => ({
                    maDonDangKy: c.maDonDangKy,
                    soDon: c.donMoi?.soDon || c.soDon || null,
                    loaiBienDong: "Đơn sửa đổi",
                })),
                ...approvedCQChildren.map((c) => ({
                    maDonDangKy: c.maDonDangKy,
                    soDon: c.donMoi?.soDon || c.soDon || null,
                    loaiBienDong: "Đơn chuyển quyền sở hữu",
                })),
            ];
        }

        // 4. Danh sách các đơn sửa đổi & chuyển quyền của tất cả đơn trong cùng hồ sơ KH (hoặc liên quan trực tiếp đơn này)
        plainDon.danhSachDonSuaDoi = [];
        plainDon.danhSachDonChuyenQuyen = [];
        let maDonListForScope = [plainDon.maDonDangKy];
        if (plainDon.maHoSo) {
            const dsDonCungHoSo_KH = await DonDangKyNhanHieu_KH.findAll({
                where: { maHoSo: plainDon.maHoSo },
                attributes: ["maDonDangKy"],
                raw: true,
            });
            maDonListForScope = [...new Set([...maDonListForScope, ...dsDonCungHoSo_KH.map((d) => d.maDonDangKy)])];
        }
        if (maDonListForScope.length > 0) {
            const [dsDonSuaDoi, dsDonChuyenQuyen] = await Promise.all([
                DonSuaDoi_NH_KH.findAll({
                    where: {
                        [Op.or]: [
                            { maDonDangKy: { [Op.in]: maDonListForScope } },
                            { maDonDangKyGoc: { [Op.in]: maDonListForScope } },
                        ],
                    },
                    order: [["id", "DESC"]],
                }),
                DonCQSH_KH.findAll({
                    where: {
                        [Op.or]: [
                            { maDonDangKy: { [Op.in]: maDonListForScope } },
                            { maDonDangKyGoc: { [Op.in]: maDonListForScope } },
                        ],
                    },
                    include: [
                        {
                            model: KhachHangCuoi,
                            as: "khachHangMoi",
                            required: false,
                            attributes: ["id", "tenKhachHang", "maKhachHang"],
                        },
                    ],
                    order: [["id", "DESC"]],
                }),
            ]);

            plainDon.danhSachDonSuaDoi = dsDonSuaDoi
                .filter((d) => Number(d.trangThaiDuyet) === 1 || Boolean(d.ngayYeuCau))
                .map((d) => ({
                    id: d.id,
                    soDon: d.soDon,
                    maDonDangKy: d.maDonDangKy,
                    maDonDangKyGoc: d.maDonDangKyGoc,
                    ngayYeuCau: d.ngayYeuCau,
                    ngayGhiNhanSuaDoi: Number(d.trangThaiDuyet) === 1 ? d.ngayGhiNhanSuaDoi : null,
                    lanSuaDoi: d.lanSuaDoi,
                    trangThaiDuyet: d.trangThaiDuyet,
                    ngayChapThuan: Number(d.trangThaiDuyet) === 1 ? d.ngayChapThuan : null,
                    ngayTuChoi: d.ngayTuChoi,
                    lyDoTuChoi: d.lyDoTuChoi,
                    soQuyetDinh: Number(d.trangThaiDuyet) === 0 ? null : (d.soQuyetDinh || null),
                    ngayQuyetDinh: Number(d.trangThaiDuyet) === 0 ? null : (d.ngayQuyetDinh || null),
                    khongTheoDuoiDonGoc: Boolean(d.khongTheoDuoiDonGoc),
                    khongCoDonGocIPAC: Boolean(d.khongCoDonGocIPAC),
                }));

            plainDon.danhSachDonChuyenQuyen = dsDonChuyenQuyen
                .filter((d) => Number(d.trangThaiDuyet) === 1 || Boolean(d.ngayYeuCau))
                .map((d) => ({
                    id: d.id,
                    soDon: d.soDon,
                    loaiThayDoi: d.loaiThayDoi || "CHUYEN_NHUONG",
                    maDonDangKy: d.maDonDangKy,
                    maDonDangKyGoc: d.maDonDangKyGoc,
                    ngayYeuCau: d.ngayYeuCau,
                    ngayGhiNhanCQ: Number(d.trangThaiDuyet) === 1 ? d.ngayGhiNhanCQ : null,
                    lanChuyenQuyen: d.lanChuyenQuyen,
                    trangThaiDuyet: d.trangThaiDuyet,
                    ngayChapThuan: Number(d.trangThaiDuyet) === 1 ? d.ngayChapThuan : null,
                    ngayTuChoi: d.ngayTuChoi,
                    lyDoTuChoi: d.lyDoTuChoi,
                    soQuyetDinh: Number(d.trangThaiDuyet) === 0 ? null : (d.soQuyetDinh || null),
                    ngayQuyetDinh: Number(d.trangThaiDuyet) === 0 ? null : (d.ngayQuyetDinh || null),
                    hanTraLoi: d.hanTraLoi || null,
                    tuDongTuChoi: Boolean(d.tuDongTuChoi),
                    khongTheoDuoiDonGoc: Boolean(d.khongTheoDuoiDonGoc),
                    khongCoDonGocIPAC: Boolean(d.khongCoDonGocIPAC),
                    tenKhachHangMoi: d.khachHangMoi?.tenKhachHang || null,
                }));
        }

        // Gắn thông tin khách hàng phẳng
        if (plainDon.khachHang) {
            plainDon.maKhachHang = plainDon.khachHang.maKhachHang;
            plainDon.tenKhachHang = plainDon.khachHang.tenKhachHang;
            plainDon.diaChi = plainDon.khachHang.diaChi;
            plainDon.sdt = plainDon.khachHang.sdt;
        }

        return res.json(plainDon);
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};


export const getApplicationsByMaKhachHang_KH = async (req, res) => {
    try {
        const { maKhachHang } = req.body;

        if (!maKhachHang) {
            return res.status(400).json({ message: "Thiếu mã khách hàng" });
        }

        const applications = await DonDangKyNhanHieu_KH.findAll({
            attributes: ['maDonDangKy', 'soDon'],
            where: {
                giayUyQuyenGoc: true
            },
            include: [
                {
                    model: HoSo_VuViec,
                    as: 'hoSoVuViec',
                    required: true,
                    attributes: [],
                    on: {
                        '$hoSoVuViec.maHoSoVuViec$': { [Op.eq]: Sequelize.col('DonDangKyNhanHieu_KH.maHoSoVuViec') },
                        '$hoSoVuViec.maKhachHang$': maKhachHang
                    }
                }
            ]

        });
        if (!applications || applications.length === 0) {
            // return res.status(404).json({ message: "Không tìm thấy đơn nào" });
        }

        res.status(200).json(applications);
    } catch (error) {
        console.error("Lỗi getApplicationsByMaKhachHang:", error);
        res.status(500).json({ message: error.message });
    }
};

export const getMaKhachHangByMaHoSoVuViec_KH = async (req, res) => {
    try {
        const { maHoSoVuViec } = req.body;

        if (!maHoSoVuViec) {
            return res.status(400).json({ message: "Thiếu mã hồ sơ vụ việc" });
        }

        const hoSo = await HoSo_VuViec.findOne({
            where: { maHoSoVuViec },
            attributes: ['maKhachHang'],
        });

        if (!hoSo) {
            return res.status(404).json({ message: "Không tìm thấy hồ sơ vụ việc" });
        }

        res.status(200).json({ maKhachHang: hoSo.maKhachHang });
    } catch (error) {
        console.error("Lỗi getMaKhachHangByMaHoSoVuViec:", error);
        res.status(500).json({ message: error.message });
    }
};

import ExcelJS from "exceljs";

export const exportApplicationsToExcel_KH = async (req, res) => {
    try {
        const {
            maSPDVList,
            trangThaiDon,
            trangThaiVuViec,
            trangThaiTaiLieu,
            trangThaiHoSoKH,
            kenhNopDon,
            loaiDon,
            searchText,
            fields = [],
            filterCondition = {},
            customerName,
            partnerName,
            brandName,
            maNguoiXuLy1,
            reportTitle = "BÁO CÁO DANH SÁCH ĐƠN ĐĂNG KÝ NHÃN HIỆU CAMPUCHIA",
            reportFileName,
        } = req.body;

        const {
            selectedField,
            fromDate,
            toDate,
            hanXuLyFilter,
            hanTraLoiFilter,
        } = filterCondition;

        const whereCondition = {};

        if (trangThaiDon) whereCondition.trangThaiDon = trangThaiDon;
        if (trangThaiVuViec) whereCondition.trangThaiVuViec = trangThaiVuViec;
        const effectiveTrangThaiHoSoKH = trangThaiHoSoKH || filterCondition?.trangThaiHoSoKH;
        const effectiveKenhNopDon = kenhNopDon || filterCondition?.kenhNopDon;
        if (effectiveTrangThaiHoSoKH) whereCondition.trangThaiHoSoKH = effectiveTrangThaiHoSoKH;
        if (effectiveKenhNopDon) whereCondition.kenhNopDon = effectiveKenhNopDon;
        if (loaiDon) whereCondition.loaiDon = loaiDon;
        if (maNguoiXuLy1) whereCondition.maNguoiXuLy1 = maNguoiXuLy1;

        if (trangThaiTaiLieu) {
            if (Number(trangThaiTaiLieu) === 1) {
                whereCondition.ngayHoanThanhHoSoTaiLieu = { [Op.is]: null };
            } else if (Number(trangThaiTaiLieu) === 2) {
                whereCondition.ngayHoanThanhHoSoTaiLieu = { [Op.not]: null };
            }
        }

        if (searchText) {
            const cleanText = String(searchText).replace(/-/g, "");
            whereCondition[Op.or] = [
                { soDon: { [Op.like]: `%${searchText}%` } },
                Sequelize.where(
                    Sequelize.fn("REPLACE", Sequelize.col("DonDangKyNhanHieu_KH.soDon"), "-", ""),
                    { [Op.like]: `%${cleanText}%` }
                ),
                { maHoSo: { [Op.like]: `%${searchText}%` } },
                Sequelize.where(
                    Sequelize.fn("REPLACE", Sequelize.col("DonDangKyNhanHieu_KH.maHoSo"), "-", ""),
                    { [Op.like]: `%${cleanText}%` }
                ),
            ];
        }

        if (selectedField && fromDate && toDate) {
            whereCondition[selectedField] = { [Op.between]: [fromDate, toDate] };
        }

        if (hanTraLoiFilter) {
            const today = new Date();
            today.setHours(0, 0, 0, 0);
            let from = null, to = null;

            switch (hanTraLoiFilter) {
                case "<7":
                    from = today;
                    to = new Date(today);
                    to.setDate(today.getDate() + 7);
                    break;
                case "<15":
                    from = today;
                    to = new Date(today);
                    to.setDate(today.getDate() + 15);
                    break;
                case "<30":
                    from = today;
                    to = new Date(today);
                    to.setDate(today.getDate() + 30);
                    break;
                case "overdue":
                    to = today;
                    break;
            }

            if (from && to) {
                whereCondition.hanTraLoi = { [Op.between]: [from, to] };
            } else if (to) {
                whereCondition.hanTraLoi = { [Op.lt]: to };
            }
        }

        if (hanXuLyFilter) {
            const today = new Date();
            today.setHours(0, 0, 0, 0);
            let from = null, to = null;

            switch (hanXuLyFilter) {
                case "<7":
                    from = today;
                    to = new Date(today);
                    to.setDate(today.getDate() + 7);
                    break;
                case "<15":
                    from = today;
                    to = new Date(today);
                    to.setDate(today.getDate() + 15);
                    break;
                case "<30":
                    from = today;
                    to = new Date(today);
                    to.setDate(today.getDate() + 30);
                    break;
                case "overdue":
                    to = today;
                    break;
            }

            if (from && to) {
                whereCondition.hanXuLy = { [Op.between]: [from, to] };
            } else if (to) {
                whereCondition.hanXuLy = { [Op.lt]: to };
            }
        }

        const applications = await DonDangKyNhanHieu_KH.findAll({
            where: whereCondition,
            include: [
                {
                    model: DonDK_SPDV_KH,
                    as: "DonDK_SPDV_KH",
                    where: maSPDVList && maSPDVList.length > 0
                        ? { maSPDV: { [Op.in]: maSPDVList } }
                        : undefined,
                    required: maSPDVList && maSPDVList.length > 0,
                    attributes: ["maSPDV"],
                },
                {
                    model: NhanHieu,
                    as: "nhanHieu",
                    attributes: ["tenNhanHieu", "linkAnh"],
                    required: !!brandName,
                    where: brandName
                        ? { tenNhanHieu: { [Op.like]: `%${brandName}%` } }
                        : undefined,
                },
                {
                    model: KhachHangCuoi,
                    as: "khachHang",
                    attributes: ["tenKhachHang"],
                    required: !!customerName,
                    where: customerName
                        ? { tenKhachHang: { [Op.like]: `%${customerName}%` } }
                        : undefined,
                },
                {
                    model: DoiTac,
                    as: "doitac",
                    attributes: ["tenDoiTac"],
                    required: !!partnerName,
                    where: partnerName
                        ? { tenDoiTac: { [Op.like]: `%${partnerName}%` } }
                        : undefined,
                },
            ],
            order: [["updatedAt", "DESC"]],
        });

        if (!applications || applications.length === 0) {
            return res.status(404).json({ message: "Không có dữ liệu để xuất" });
        }

        const allSPDV = await SanPham_DichVu.findAll({
            attributes: ["maSPDV", "tenSPDV"],
        });

        // Batch query metadata GCN_NH_KH cho các cột Affidavit tùy chọn (tránh N+1 & không kéo anhBang)
        const excelGcnFields = ["ngayMoNopTuyenThe", "hanChotNopTuyenThe", "hanNopTuyenThe", "laVanBangDienTu", "tinhTrangAffidavit"];
        const needExcelGcnBatch = excelGcnFields.some((f) => fields.includes(f));
        const excelGcnMetaMap = new Map();
        if (needExcelGcnBatch) {
            const gcnIds = [...new Set(applications.map((a) => a.idGCN_NH).filter(Boolean))];
            if (gcnIds.length > 0) {
                const gcnRows = await GCN_NH_KH.findAll({
                    where: {
                        id: { [Op.in]: gcnIds },
                        daXoa: { [Op.ne]: true },
                    },
                    attributes: [
                        "id",
                        "ngayMoNopTuyenThe",
                        "hanChotNopTuyenThe",
                        "hanNopTuyenThe",
                        "laVanBangDienTu",
                        "tinhTrangAffidavit",
                    ],
                    raw: true,
                });
                for (const g of gcnRows) {
                    excelGcnMetaMap.set(Number(g.id), g);
                }
            }
        }

        const workbook = new ExcelJS.Workbook();
        const worksheet = workbook.addWorksheet("Bao_cao_don_KH");

        const allFieldOptions = [
            { label: "Số Đơn", key: "soDon" },
            { label: "Mã HSVV", key: "maHoSoVuViec" },
            { label: "Tên khách hàng", key: "tenKhachHang" },
            { label: "Tên đối tác", key: "tenDoiTac" },
            { label: "Tên nhãn hiệu", key: "tenNhanHieu" },
            { label: "Ảnh nhãn hiệu", key: "linkAnh" },
            { label: "Nhóm SPDV", key: "dsSPDV" },
            { label: "Tình trạng xử lý đơn", key: "tinhTrangDon" },
            { label: "Trạng thái hồ sơ KH", key: "trangThaiHoSoKH" },
            { label: "Kênh nộp đơn", key: "kenhNopDon" },
            { label: "Trạng thái đơn", key: "trangThaiVuViec" },
            { label: "Hạn trả lời Cục", key: "hanTraLoi" },
            { label: "Hạn Cục xử lý", key: "hanXuLy" },
            { label: "Trạng thái hoàn thành TL", key: "trangThaiHoanThienHoSoTaiLieu" },
            { label: "Ngày nộp đơn", key: "ngayNopDon" },
            { label: "Ngày hoàn thành TL", key: "ngayHoanThanhHoSoTaiLieu" },
            { label: "Ngày có KQ thẩm định", key: "ngayKQThamDinh" },
            { label: "Ngày nhận bằng", key: "ngayNhanBang" },
            { label: "Số bằng", key: "soBang" },
            { label: "Ngày cấp bằng", key: "ngayCapBang" },
            { label: "Ngày hết hạn bằng", key: "ngayHetHanBang" },
            { label: "Ngày mở nộp tuyên thệ", key: "ngayMoNopTuyenThe" },
            { label: "Hạn chót nộp tuyên thệ", key: "hanChotNopTuyenThe" },
            { label: "Hạn nộp tuyên thệ", key: "hanNopTuyenThe" },
            { label: "Ngày gửi bằng cho khách hàng", key: "ngayGuiBangChoKhachHang" },
            { label: "Loại đơn", key: "loaiDon" },
        ];

        const columns = allFieldOptions.filter((field) => fields.includes(field.key));
        const totalColumns = 1 + columns.length;

        const titleRow = worksheet.addRow([reportTitle]);
        worksheet.mergeCells(1, 1, 1, totalColumns);
        titleRow.font = { bold: true, size: 14 };
        titleRow.alignment = { horizontal: "center" };

        const exportTime = dayjs().format("DD/MM/YYYY HH:mm:ss");
        const infoRow = worksheet.addRow([`Ngày xuất báo cáo: ${exportTime}`]);
        worksheet.mergeCells(2, 1, 2, totalColumns);
        infoRow.font = { italic: true };
        infoRow.alignment = { horizontal: "left" };

        const excelColumns = [
            { key: "stt", width: 6 },
            ...columns.map((col) => ({ key: col.key, width: 25 })),
        ];
        worksheet.columns = excelColumns;

        const headerValues = ["STT", ...columns.map((col) => col.label || col.key)];
        const headerRow = worksheet.addRow(headerValues);
        headerRow.font = { bold: true };
        headerRow.alignment = { horizontal: "center" };

        const dateFields = [
            "ngayNopDon", "ngayHoanThanhHoSoTaiLieu", "ngayKQThamDinh",
            "ngayNhanBang", "ngayCapBang", "ngayHetHanBang", "ngayGuiBangChoKhachHang",
            "ngayMoNopTuyenThe", "hanChotNopTuyenThe", "hanNopTuyenThe",
        ];

        const formatLoaiDon = (value) => {
            switch (value) {
                case 1: return "Đơn gốc";
                case 2: return "Đơn sửa đổi";
                case 3: return "Đơn tách";
                case 4: return "Đơn chuyển nhượng";
                default: return "Không xác định";
            }
        };

        const formatTrangThaiVuViec = (value) => {
            switch (value) {
                case "1": return "Đang giải quyết";
                case "2": return "Cấp bằng";
                case "3": return "Từ chối";
                case "4": return "Rút đơn";
                case "5": return "Đóng đơn";
                case "6": return "Không theo đuổi";
                default: return "Không xác định";
            }
        };

        const getHanText = (dateValue, trangThaiVuViec) => {
            if (trangThaiVuViec === "5") return "";
            if (!dateValue) return "";

            const today = new Date();
            const deadline = new Date(dateValue);
            if (isNaN(deadline.getTime())) return "";

            today.setHours(0, 0, 0, 0);
            deadline.setHours(0, 0, 0, 0);

            const diffTime = deadline - today;
            const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

            if (diffDays < 0) return `Quá hạn ${Math.abs(diffDays)} ngày`;
            if (diffDays === 0) return "Hạn là hôm nay";
            return `Còn ${diffDays} ngày`;
        };

        const getTenSPDVChuoi = (spdvList) => {
            if (!Array.isArray(spdvList) || spdvList.length === 0) return "";
            return spdvList
                .map((sp) => {
                    const found = allSPDV.find((p) => p.maSPDV === sp.maSPDV);
                    return found?.tenSPDV || `${sp.maSPDV}`;
                })
                .join(", ");
        };

        applications.forEach((app, index) => {
            const rowValues = [];
            rowValues.push(index + 1);

            columns.forEach((col) => {
                let value = app[col.key];
                const gcnMeta = app.idGCN_NH ? excelGcnMetaMap.get(Number(app.idGCN_NH)) : null;

                if (col.key === "ngayMoNopTuyenThe") {
                    value = gcnMeta?.ngayMoNopTuyenThe || null;
                } else if (col.key === "hanChotNopTuyenThe") {
                    value = gcnMeta?.hanChotNopTuyenThe || null;
                } else if (col.key === "hanNopTuyenThe") {
                    value = gcnMeta?.hanNopTuyenThe || gcnMeta?.hanChotNopTuyenThe || null;
                }

                if (dateFields.includes(col.key)) {
                    value = value ? dayjs(value).format("DD/MM/YYYY") : "";
                }

                if (col.key === "loaiDon") {
                    value = formatLoaiDon(app.loaiDon);
                }

                if (col.key === "trangThaiVuViec") {
                    value = formatTrangThaiVuViec(app.trangThaiVuViec);
                }

                if (col.key === "hanXuLy") {
                    value = getHanText(app.hanXuLy, app.trangThaiVuViec);
                }

                if (col.key === "hanTraLoi") {
                    value = getHanText(app.hanTraLoi, app.trangThaiVuViec);
                }

                if (col.key === "trangThaiHoanThienHoSoTaiLieu") {
                    value = app.ngayHoanThanhHoSoTaiLieu
                        ? "Hoàn thành"
                        : app.trangThaiHoanThienHoSoTaiLieu || "Chưa hoàn thành";
                }

                if (col.key === "dsSPDV") {
                    value = getTenSPDVChuoi(app.DonDK_SPDV_KH);
                }

                if (col.key === "linkAnh") {
                    value = (typeof value === "string" && value.startsWith("data:image/"))
                        ? "Có hình ảnh"
                        : "Không có ảnh";
                }

                if (col.key === "soDon") {
                    const maDon = app.maDonDangKy;
                    const hasDon = !!maDon;
                    const hasSoDon = !!value;
                    value = hasDon ? (hasSoDon ? value : "Chưa có số đơn") : "Không có đơn đăng ký";
                }

                if (col.key === "tenKhachHang") {
                    value = app.khachHang?.tenKhachHang || "";
                }

                if (col.key === "tenDoiTac") {
                    value = app.doitac?.tenDoiTac || "";
                }

                if (col.key === "tenNhanHieu") {
                    value = app.nhanHieu?.tenNhanHieu || "";
                }

                if (col.key === "tinhTrangDon") {
                    value = app.trangThaiDon || "";
                }

                rowValues.push(value ?? "");
            });

            worksheet.addRow(rowValues);
        });

        const baseName = reportFileName || `bao_cao_don_KH_${dayjs().format("YYYYMMDD_HHmmss")}`;
        const fileName = baseName.toLowerCase().endsWith(".xlsx") ? baseName : `${baseName}.xlsx`;

        res.setHeader(
            "Content-Type",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        );
        res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);

        await workbook.xlsx.write(res);
        res.end();

    } catch (error) {
        console.error("Lỗi exportApplicationsToExcel_KH:", error);
        res.status(500).json({ message: error.message });
    }
};

/* =========================================================================
 * NHÂN BẢN HÀNG LOẠT ĐƠN ĐĂNG KÝ NHÃN HIỆU CAMPUCHIA (KH)
 * Endpoint: POST /application_kh/batch-clone
 * ========================================================================= */

const normalizeSoDonKey = (val) => {
    const cleaned = cleanString(val);
    if (!cleaned) return null;
    const norm = cleaned.replace(/[\s-]+/g, "").toUpperCase();
    return norm || null;
};

const resolveUniqueBatchMaDonKH = (prefix, usedSet) => {
    let candidate = generateMaDonDangKy(prefix);
    while (usedSet.has(candidate)) {
        candidate = generateMaDonDangKy(prefix);
    }
    usedSet.add(candidate);
    return candidate;
};

const mapBatchKHSequelizeError = (err, normalizedRows) => {
    if (err.name === "SequelizeUniqueConstraintError" || err instanceof Sequelize.UniqueConstraintError) {
        const errors = (err.errors || []).map((e) => {
            const pathKey = e.path || "unknown";
            const value = e.value ? String(e.value).trim() : "";
            const matchedRow = normalizedRows.find(
                (r) =>
                    (value && r.maHoSoVuViec && r.maHoSoVuViec.toUpperCase() === value.toUpperCase()) ||
                    (value && r.soDon && r.soDon.toUpperCase() === value.toUpperCase())
            );
            const field = pathKey.toLowerCase().includes("sodon")
                ? "soDon"
                : pathKey.toLowerCase().includes("mahosovuviec")
                    ? "maHoSoVuViec"
                    : pathKey;
            return {
                rowIndex: matchedRow ? matchedRow.rowIndex : 0,
                field,
                message: value
                    ? `Giá trị "${value}" tại trường "${field}" đã tồn tại trong hệ thống`
                    : `Dữ liệu bị trùng tại trường "${field}"`,
            };
        });
        return {
            message: "Dữ liệu nhân bản bị trùng lặp trong hệ thống",
            errors: errors.length ? errors : [{ rowIndex: 0, field: "unknown", message: err.message }],
        };
    }

    if (err.name === "SequelizeValidationError") {
        const errors = (err.errors || []).map((e) => ({
            rowIndex: 0,
            field: e.path || "unknown",
            message: e.message,
        }));
        return { message: "Dữ liệu nhân bản không hợp lệ", errors };
    }

    if (err.name === "SequelizeForeignKeyConstraintError") {
        const field = err.fields?.[0] || err.index || "foreignKey";
        return {
            message: "Dữ liệu tham chiếu không hợp lệ",
            errors: [{ rowIndex: 0, field: String(field), message: err.message }],
        };
    }

    return null;
};

export const batchCloneApplications_KH = async (req, res) => {
    const { sourceMaDonDangKy, sharedData = {}, items } = req.body || {};

    if (!sharedData || typeof sharedData !== "object" || Array.isArray(sharedData)) {
        return res.status(400).json({
            message: "sharedData phải là một object hợp lệ.",
            errors: [{ rowIndex: 0, field: "sharedData", message: "sharedData không hợp lệ" }],
        });
    }

    if (!Array.isArray(items) || items.length < 1 || items.length > 100) {
        return res.status(400).json({
            message: "Danh sách đơn cần nhân bản (items) phải là mảng có từ 1 đến 100 dòng.",
            errors: [{ rowIndex: 0, field: "items", message: "Số lượng dòng phải từ 1 đến 100" }],
        });
    }

    const transaction = await DonDangKyNhanHieu_KH.sequelize.transaction();
    const normalizedRows = [];

    try {
        const cleanSourceMaDon = cleanString(sourceMaDonDangKy);
        let sourceDon = null;
        if (cleanSourceMaDon) {
            sourceDon = await DonDangKyNhanHieu_KH.findOne({
                where: { maDonDangKy: cleanSourceMaDon },
                transaction,
            });
            if (!sourceDon) {
                await transaction.rollback();
                return res.status(404).json({
                    message: "Không tìm thấy đơn nguồn để nhân bản",
                });
            }
        }

        const sharedMaNhanHieuInput = cleanInt(sharedData.maNhanHieu);
        const effectiveSharedMaNhanHieu = sharedMaNhanHieuInput ?? (sourceDon?.maNhanHieu ?? null);

        let sharedBrandRecord = null;
        if (effectiveSharedMaNhanHieu) {
            sharedBrandRecord = await NhanHieu.findByPk(effectiveSharedMaNhanHieu, {
                attributes: ["maNhanHieu", "tenNhanHieu", "phanChuNhanHieu", "laNhanHinhThuanTuy", "moTa", "linkAnh"],
                transaction,
            });
            if (sharedMaNhanHieuInput && !sharedBrandRecord) {
                await transaction.rollback();
                return res.status(400).json({
                    message: "Không tìm thấy nhãn hiệu dùng chung",
                    errors: [
                        {
                            rowIndex: 0,
                            field: "maNhanHieu",
                            message: "Mã nhãn hiệu dùng chung không tồn tại",
                        },
                    ],
                });
            }
        }

        const errors = [];

        const hasSharedNhanHieuObj = Boolean(sharedData.nhanHieu && typeof sharedData.nhanHieu === "object");
        const sharedNhanHieuHasLinkAnhKey =
            hasSharedNhanHieuObj && Object.prototype.hasOwnProperty.call(sharedData.nhanHieu, "linkAnh");
        const isExplicitClearBrandImage = parseBoolFlag(sharedData.clearBrandImage);
        const isClearedBySharedLinkAnh =
            sharedNhanHieuHasLinkAnhKey && !hasNonEmptyValue(sharedData.nhanHieu.linkAnh);
        const clearSharedBrandImage = isExplicitClearBrandImage || isClearedBySharedLinkAnh;

        let normalizedSharedInputLinkAnh = undefined;
        if (!clearSharedBrandImage && sharedNhanHieuHasLinkAnhKey) {
            try {
                normalizedSharedInputLinkAnh = saveBase64ToCategory(sharedData.nhanHieu.linkAnh, {
                    category: "brands",
                    imagesOnly: true,
                });
            } catch (imgErr) {
                errors.push({
                    rowIndex: 0,
                    field: "nhanHieu.linkAnh",
                    message: imgErr?.message || "Định dạng ảnh nhãn hiệu dùng chung không hợp lệ",
                });
            }
        }

        const sharedRecordTen = sharedBrandRecord ? cleanString(sharedBrandRecord.tenNhanHieu) : null;
        const sharedRecordLink = sharedBrandRecord ? (sharedBrandRecord.linkAnh || null) : null;
        const sharedInputTen = hasSharedNhanHieuObj ? cleanString(sharedData.nhanHieu.tenNhanHieu) : null;

        const baseTenNhanHieu = sharedBrandRecord
            ? (sharedInputTen || sharedRecordTen)
            : sharedInputTen;
        const baseLinkAnh = clearSharedBrandImage
            ? null
            : (normalizedSharedInputLinkAnh !== undefined ? normalizedSharedInputLinkAnh : sharedRecordLink);
        const basePureImage = sharedBrandRecord
            ? Boolean(sharedBrandRecord.laNhanHinhThuanTuy)
            : parseBoolFlag(sharedData.nhanHieu?.laNhanHinhThuanTuy);
        const basePhanChu = sharedBrandRecord
            ? (sharedBrandRecord.phanChuNhanHieu ?? baseTenNhanHieu)
            : (cleanString(sharedData.nhanHieu?.phanChuNhanHieu) ?? baseTenNhanHieu);
        const baseMoTa = sharedBrandRecord
            ? (sharedBrandRecord.moTa ?? null)
            : cleanString(sharedData.nhanHieu?.moTa);

        const sharedBrandChangedFromRecord = Boolean(
            sharedBrandRecord &&
            (
                (clearSharedBrandImage && Boolean(sharedRecordLink)) ||
                ((baseLinkAnh || null) !== (sharedRecordLink || null)) ||
                ((baseTenNhanHieu || null) !== (sharedRecordTen || null))
            )
        );

        const sharedNgayNopDon = cleanDateOnly(sharedData.ngayNopDon);
        const sharedCoUuTien =
            sharedData.coQuyenUuTien !== undefined
                ? parseBoolFlag(sharedData.coQuyenUuTien)
                : Boolean(sourceDon?.coQuyenUuTien);
        const sharedNgayUuTien =
            sharedData.ngayUuTien !== undefined
                ? cleanDateOnly(sharedData.ngayUuTien)
                : cleanDateOnly(sourceDon?.ngayUuTien);

        const seenMaHoSo = new Map();
        const seenSoDon = new Map();
        const allSpdvCodesForHeadingCheck = new Set();

        items.forEach((rawItem, rowIndex) => {
            const item = rawItem && typeof rawItem === "object" ? rawItem : {};
            const maHoSoVuViec = cleanString(item.maHoSoVuViec ?? item.maHoSo);
            const soDon = cleanString(item.soDon);
            const normalizedSPDVs = normalizeSpdvInputs(item.maSPDVList, item.spdvDetails);

            for (const sp of normalizedSPDVs) {
                if (sp.danhMucChiTietSPDV) allSpdvCodesForHeadingCheck.add(sp.maSPDV);
            }

            if (!maHoSoVuViec) {
                errors.push({
                    rowIndex,
                    field: "maHoSoVuViec",
                    message: "Mã hồ sơ vụ việc không được để trống",
                });
            } else {
                const key = maHoSoVuViec.toUpperCase();
                if (seenMaHoSo.has(key)) {
                    errors.push({
                        rowIndex,
                        field: "maHoSoVuViec",
                        message: `Mã hồ sơ vụ việc "${maHoSoVuViec}" bị trùng với dòng ${seenMaHoSo.get(key) + 1}`,
                    });
                } else {
                    seenMaHoSo.set(key, rowIndex);
                }
            }

            if (soDon) {
                const key = normalizeSoDonKey(soDon) || soDon.toUpperCase();
                if (seenSoDon.has(key)) {
                    errors.push({
                        rowIndex,
                        field: "soDon",
                        message: `Số đơn "${soDon}" bị trùng với dòng ${seenSoDon.get(key) + 1}`,
                    });
                } else {
                    seenSoDon.set(key, rowIndex);
                }
            }

            if (normalizedSPDVs.length === 0) {
                errors.push({
                    rowIndex,
                    field: "maSPDVList",
                    message: "Vui lòng chọn ít nhất một nhóm sản phẩm/dịch vụ",
                });
            }

            const effectiveGiayUyQuyenGoc =
                item.giayUyQuyenGoc !== undefined
                    ? parseBoolFlag(item.giayUyQuyenGoc)
                    : (sharedData.giayUyQuyenGoc !== undefined ? parseBoolFlag(sharedData.giayUyQuyenGoc) : true);

            let effectiveMaUyQuyen = null;
            if (!effectiveGiayUyQuyenGoc) {
                effectiveMaUyQuyen =
                    cleanString(item.maUyQuyen) ||
                    cleanString(sharedData.maUyQuyen) ||
                    cleanString(sourceDon?.soDon);
                if (!effectiveMaUyQuyen) {
                    errors.push({
                        rowIndex,
                        field: "maUyQuyen",
                        message: "Vui lòng nhập số đơn có giấy ủy quyền gốc khi sử dụng bản sao giấy ủy quyền.",
                    });
                }
            }

            const effectiveNgayNopDon =
                item.ngayNopDon !== undefined ? cleanDateOnly(item.ngayNopDon) : sharedNgayNopDon;
            const effectiveCoUuTien =
                item.coQuyenUuTien !== undefined ? parseBoolFlag(item.coQuyenUuTien) : sharedCoUuTien;
            const effectiveNgayUuTien =
                item.ngayUuTien !== undefined ? cleanDateOnly(item.ngayUuTien) : sharedNgayUuTien;
            if (effectiveCoUuTien && effectiveNgayUuTien && effectiveNgayNopDon) {
                const prioCheck = validatePriorityWindow(effectiveNgayUuTien, effectiveNgayNopDon);
                if (!prioCheck.valid) {
                    errors.push({
                        rowIndex,
                        field: "ngayUuTien",
                        message: prioCheck.reason,
                    });
                }
            }

            const rowTenOverride = item.tenNhanHieu !== undefined ? cleanString(item.tenNhanHieu) : undefined;
            let rowLinkOverride = undefined;
            if (item.linkAnh !== undefined) {
                try {
                    rowLinkOverride = saveBase64ToCategory(item.linkAnh, {
                        category: "brands",
                        imagesOnly: true,
                    });
                } catch (imgErr) {
                    errors.push({
                        rowIndex,
                        field: "linkAnh",
                        message: imgErr?.message || "Định dạng ảnh nhãn hiệu không hợp lệ",
                    });
                    rowLinkOverride = null;
                }
            }
            const hasOverrideTen =
                rowTenOverride !== undefined &&
                rowTenOverride !== null &&
                rowTenOverride !== baseTenNhanHieu;
            const hasOverrideAnh =
                rowLinkOverride !== undefined &&
                (rowLinkOverride || null) !== (baseLinkAnh || null);
            const isBrandOverride = hasOverrideTen || hasOverrideAnh;

            const effectiveTen = hasOverrideTen
                ? rowTenOverride
                : (rowTenOverride !== undefined && rowTenOverride !== null ? rowTenOverride : baseTenNhanHieu);
            const effectiveLinkAnh = rowLinkOverride !== undefined ? rowLinkOverride : baseLinkAnh;

            const sharedBrandInvalid =
                (!sharedBrandRecord || sharedBrandChangedFromRecord) &&
                !baseTenNhanHieu &&
                !(basePureImage && isBrandImageRefPresent(baseLinkAnh));
            const overrideBrandInvalid =
                !effectiveTen &&
                !(basePureImage && isBrandImageRefPresent(effectiveLinkAnh));

            if ((!isBrandOverride && sharedBrandInvalid) || (isBrandOverride && overrideBrandInvalid)) {
                errors.push({
                    rowIndex,
                    field: "tenNhanHieu",
                    message: "Vui lòng điền tên nhãn hiệu hoặc cung cấp mã nhãn hiệu dùng chung",
                });
            }

            normalizedRows.push({
                rowIndex,
                rawItem: item,
                maHoSoVuViec,
                soDon,
                normalizedSPDVs,
                giayUyQuyenGoc: effectiveGiayUyQuyenGoc,
                maUyQuyen: effectiveMaUyQuyen,
                effectiveNgayNopDon,
                effectiveCoUuTien,
                effectiveNgayUuTien,
                isBrandOverride,
                effectiveTen,
                effectiveLinkAnh,
                maNhanHieu: null,
            });
        });

        // Kiểm tra tiêu đề nhóm Nice chung chung nếu có nhập chi tiết SP/DV (không chặn nếu để trống)
        if (allSpdvCodesForHeadingCheck.size > 0) {
            const spdvRefs = await SanPham_DichVu.findAll({
                where: { maSPDV: { [Op.in]: [...allSpdvCodesForHeadingCheck] } },
                attributes: ["maSPDV", "tenSPDV", "moTa"],
                raw: true,
                transaction,
            });
            const spdvRefMap = new Map(spdvRefs.map((r) => [String(r.maSPDV).trim(), r]));
            for (const row of normalizedRows) {
                for (const sp of row.normalizedSPDVs) {
                    if (!sp.danhMucChiTietSPDV) continue;
                    const ref = spdvRefMap.get(sp.maSPDV);
                    const normDetail = sp.danhMucChiTietSPDV.toLowerCase();
                    const matchesTen = ref?.tenSPDV && normDetail === String(ref.tenSPDV).trim().toLowerCase();
                    const matchesMoTa = ref?.moTa && normDetail === String(ref.moTa).trim().toLowerCase();
                    const matchesGeneric = GENERIC_CLASS_HEADING_PATTERNS.some((re) => re.test(sp.danhMucChiTietSPDV));
                    if (matchesTen || matchesMoTa || matchesGeneric) {
                        errors.push({
                            rowIndex: row.rowIndex,
                            field: "spdvDetails",
                            message: `Danh mục sản phẩm/dịch vụ cho nhóm "${sp.maSPDV}" không được dùng tiêu đề nhóm Nice chung chung.`,
                        });
                    }
                }
            }
        }

        // Kiểm tra trùng maHoSoVuViec trong DB bằng 1 câu Op.in (không N+1)
        const allMaHoSo = [...new Set(normalizedRows.map((r) => r.maHoSoVuViec).filter(Boolean))];
        if (allMaHoSo.length > 0) {
            const existingByMaHoSo = await DonDangKyNhanHieu_KH.findAll({
                where: { maHoSoVuViec: { [Op.in]: allMaHoSo } },
                attributes: ["maHoSoVuViec"],
                raw: true,
                transaction,
            });
            const existingMaHoSoSet = new Set(
                existingByMaHoSo.map((r) => String(r.maHoSoVuViec).trim().toUpperCase())
            );
            for (const row of normalizedRows) {
                if (row.maHoSoVuViec && existingMaHoSoSet.has(row.maHoSoVuViec.toUpperCase())) {
                    errors.push({
                        rowIndex: row.rowIndex,
                        field: "maHoSoVuViec",
                        message: `Mã hồ sơ vụ việc "${row.maHoSoVuViec}" đã tồn tại trong hệ thống.`,
                    });
                }
            }
        }

        if (errors.length > 0) {
            await transaction.rollback();
            return res.status(400).json({
                message: "Dữ liệu nhân bản không hợp lệ",
                errors,
            });
        }

        // Tái sử dụng hoặc tạo đúng 1 NhanHieu dùng chung; tạo mới cho từng dòng override (copy-on-write)
        let resolvedSharedMaNhanHieu =
            sharedBrandRecord && !sharedBrandChangedFromRecord ? sharedBrandRecord.maNhanHieu : null;
        const needsSharedBrand = normalizedRows.some((r) => !r.isBrandOverride);
        if (needsSharedBrand && !resolvedSharedMaNhanHieu) {
            const createdSharedBrand = await NhanHieu.create(
                {
                    tenNhanHieu: baseTenNhanHieu ?? "",
                    phanChuNhanHieu: basePhanChu ?? (baseTenNhanHieu || null),
                    laNhanHinhThuanTuy: Boolean(basePureImage && isBrandImageRefPresent(baseLinkAnh)),
                    moTa: baseMoTa ?? null,
                    linkAnh: baseLinkAnh ?? null,
                },
                { transaction }
            );
            resolvedSharedMaNhanHieu = createdSharedBrand.maNhanHieu;
        }

        for (const row of normalizedRows) {
            if (row.isBrandOverride) {
                const customBrand = await NhanHieu.create(
                    {
                        tenNhanHieu: row.effectiveTen ?? "",
                        phanChuNhanHieu: row.effectiveTen || null,
                        laNhanHinhThuanTuy: Boolean(!row.effectiveTen && basePureImage && isBrandImageRefPresent(row.effectiveLinkAnh)),
                        moTa: baseMoTa ?? null,
                        linkAnh: row.effectiveLinkAnh ?? null,
                    },
                    { transaction }
                );
                row.maNhanHieu = customBrand.maNhanHieu;
            } else {
                row.maNhanHieu = resolvedSharedMaNhanHieu;
            }
        }

        const todayStr = todayKH();
        const sharedIdKhachHang =
            sharedData.idKhachHang !== undefined ? cleanInt(sharedData.idKhachHang) : (sourceDon?.idKhachHang ?? null);
        const sharedIdDoiTac =
            sharedData.idDoiTac !== undefined ? cleanInt(sharedData.idDoiTac) : (sourceDon?.idDoiTac ?? null);
        const sharedIdGUQ =
            sharedData.idGUQ !== undefined ? cleanInt(sharedData.idGUQ) : (sourceDon?.idGUQ ?? null);
        const sharedLoaiDon =
            (sharedData.loaiDon !== undefined ? cleanInt(sharedData.loaiDon) : (sourceDon?.loaiDon ?? 1)) ?? 1;
        const sharedDaiDienSHTT =
            sharedData.daiDienSHTT !== undefined ? cleanString(sharedData.daiDienSHTT) : (sourceDon?.daiDienSHTT ?? null);
        const sharedDiaChiDaiDienKH =
            sharedData.diaChiGiaoDichDaiDienKH !== undefined
                ? cleanString(sharedData.diaChiGiaoDichDaiDienKH)
                : (sourceDon?.diaChiGiaoDichDaiDienKH ?? null);
        const sharedKenhNopDon =
            cleanString(sharedData.kenhNopDon) || cleanString(sourceDon?.kenhNopDon) || "QUOC_GIA";
        const sharedSoDangKyQuocTe =
            sharedData.soDangKyQuocTe !== undefined
                ? cleanString(sharedData.soDangKyQuocTe)
                : (sourceDon?.soDangKyQuocTe ?? null);
        const sharedLoaiDauHieu =
            sharedData.loaiDauHieu !== undefined ? cleanString(sharedData.loaiDauHieu) : (sourceDon?.loaiDauHieu ?? null);
        const sharedMauSac =
            sharedData.mauSacYeuCauBaoHo !== undefined
                ? cleanString(sharedData.mauSacYeuCauBaoHo)
                : (sourceDon?.mauSacYeuCauBaoHo ?? null);
        const sharedPhienAm =
            sharedData.phienAm !== undefined ? cleanString(sharedData.phienAm) : (sourceDon?.phienAm ?? null);
        const sharedDichNghia =
            sharedData.dichNghia !== undefined ? cleanString(sharedData.dichNghia) : (sourceDon?.dichNghia ?? null);
        const sharedVienna =
            sharedData.maPhanLoaiVienna !== undefined
                ? cleanString(sharedData.maPhanLoaiVienna)
                : (sourceDon?.maPhanLoaiVienna ?? null);
        const sharedDisclaimer =
            sharedData.tuyenBoLoaiTruBaoHo !== undefined
                ? cleanString(sharedData.tuyenBoLoaiTruBaoHo)
                : (sourceDon?.tuyenBoLoaiTruBaoHo ?? null);
        const sharedSoDonUuTien =
            sharedData.soDonUuTien !== undefined ? cleanString(sharedData.soDonUuTien) : (sourceDon?.soDonUuTien ?? null);
        const sharedMaQuocGiaUuTien =
            sharedData.maQuocGiaUuTien !== undefined
                ? cleanString(sharedData.maQuocGiaUuTien)
                : (sourceDon?.maQuocGiaUuTien ?? null);
        const sharedDaNopBanGocUuTien =
            sharedData.daNopBanGocUuTien !== undefined
                ? parseBoolFlag(sharedData.daNopBanGocUuTien)
                : Boolean(sourceDon?.daNopBanGocUuTien);
        const sharedTrangThaiBanGocGUQ =
            cleanString(sharedData.trangThaiBanGocGUQ) || sourceDon?.trangThaiBanGocGUQ || "CHUA_NOP";
        const sharedNgayNopBanGocGUQ =
            sharedData.ngayNopBanGocGUQ !== undefined ? cleanDateOnly(sharedData.ngayNopBanGocGUQ) : null;
        const sharedYeuCauThamDinhNhanh =
            sharedData.yeuCauThamDinhNhanh !== undefined
                ? parseBoolFlag(sharedData.yeuCauThamDinhNhanh)
                : Boolean(sourceDon?.yeuCauThamDinhNhanh);
        const sharedLyDoThamDinhNhanh =
            sharedData.lyDoThamDinhNhanh !== undefined
                ? cleanString(sharedData.lyDoThamDinhNhanh)
                : (sourceDon?.lyDoThamDinhNhanh ?? null);
        const sharedLePhiTronGoi =
            sharedData.lePhiTronGoi !== undefined ? sharedData.lePhiTronGoi : (sourceDon?.lePhiTronGoi ?? null);
        const sharedNgayTiepNhan = cleanDateOnly(sharedData.ngayTiepNhan) || todayStr;
        const sharedNgayXuLy = cleanDateOnly(sharedData.ngayXuLy) || todayStr;
        const sharedTrangThaiVuViec = cleanString(sharedData.trangThaiVuViec) || "1";
        const sharedMaNguoiXuLy1 =
            sharedData.maNguoiXuLy1 !== undefined ? cleanString(sharedData.maNguoiXuLy1) : (sourceDon?.maNguoiXuLy1 ?? null);
        const sharedMaNguoiXuLy2 =
            sharedData.maNguoiXuLy2 !== undefined ? cleanString(sharedData.maNguoiXuLy2) : (sourceDon?.maNguoiXuLy2 ?? null);
        const sharedGhiChu = cleanString(sharedData.ghiChu);
        const sharedClientsRef = cleanString(sharedData.clientsRef);
        const sharedTaiLieus = Array.isArray(sharedData.taiLieus) ? sharedData.taiLieus : [];
        const maNhanSuCapNhap = req.user?.maNhanSu || null;

        const usedMaDonDangKy = new Set();
        const donRowsToCreate = [];
        const spdvRowsToCreate = [];
        const taiLieuRowsToCreate = [];

        for (const row of normalizedRows) {
            const item = row.rawItem;
            const maDonDangKy = resolveUniqueBatchMaDonKH(row.maHoSoVuViec, usedMaDonDangKy);

            const ngayHoanThanhHoSoTaiLieu_DuKien =
                item.ngayHoanThanhHoSoTaiLieu_DuKien !== undefined
                    ? cleanDateOnly(item.ngayHoanThanhHoSoTaiLieu_DuKien)
                    : (sharedData.ngayHoanThanhHoSoTaiLieu_DuKien !== undefined
                        ? cleanDateOnly(sharedData.ngayHoanThanhHoSoTaiLieu_DuKien)
                        : (row.effectiveNgayNopDon ? computeHanHoanThanhTaiLieuKH(row.effectiveNgayNopDon) : null));
            const ngayHoanThanhHoSoTaiLieu =
                item.ngayHoanThanhHoSoTaiLieu !== undefined
                    ? cleanDateOnly(item.ngayHoanThanhHoSoTaiLieu)
                    : (sharedData.ngayHoanThanhHoSoTaiLieu !== undefined ? cleanDateOnly(sharedData.ngayHoanThanhHoSoTaiLieu) : null);
            const itemKQTD = resolveNgayKQThamDinhDuKienKH(item);
            const sharedKQTD = resolveNgayKQThamDinhDuKienKH(sharedData);
            const ngayKQThamDinh_DuKien = itemKQTD.provided
                ? itemKQTD.value
                : (sharedKQTD.provided ? sharedKQTD.value : null);

            const effectiveTrangThaiDon =
                cleanString(item.trangThaiDon) ??
                cleanString(sharedData.trangThaiDon) ??
                (row.effectiveNgayNopDon ? "Đã nộp đơn" : "Nộp đơn");
            const effectiveTrangThaiHoSoKH =
                cleanString(item.trangThaiHoSoKH) ??
                cleanString(sharedData.trangThaiHoSoKH) ??
                (row.effectiveNgayNopDon ? "DA_NOP_DON" : "KHOI_TAO_TRA_CUU");
            const effectiveTrangThaiVuViec = cleanString(item.trangThaiVuViec) || sharedTrangThaiVuViec;

            const hanNopBanGocUuTien =
                item.hanNopBanGocUuTien !== undefined
                    ? cleanDateOnly(item.hanNopBanGocUuTien)
                    : (sharedData.hanNopBanGocUuTien !== undefined ? cleanDateOnly(sharedData.hanNopBanGocUuTien) : null);
            const hanNopBanGocGUQ =
                item.hanNopBanGocGUQ !== undefined
                    ? cleanDateOnly(item.hanNopBanGocGUQ)
                    : (sharedData.hanNopBanGocGUQ !== undefined ? cleanDateOnly(sharedData.hanNopBanGocGUQ) : null);

            const rowDraft = {
                maDonDangKy,
                loaiDon: sharedLoaiDon,
                donGoc: 0,
                idKhachHang: sharedIdKhachHang,
                idDoiTac: sharedIdDoiTac,
                idGUQ: item.idGUQ !== undefined ? cleanInt(item.idGUQ) : sharedIdGUQ,
                daiDienSHTT: sharedDaiDienSHTT,
                diaChiGiaoDichDaiDienKH: sharedDiaChiDaiDienKH,
                maHoSo: row.maHoSoVuViec,
                maHoSoVuViec: row.maHoSoVuViec,
                soDon: row.soDon,
                clientsRef: item.clientsRef !== undefined ? cleanString(item.clientsRef) : sharedClientsRef,
                ngayTiepNhan: sharedNgayTiepNhan,
                ngayXuLy: sharedNgayXuLy,
                ngayNopDon: row.effectiveNgayNopDon,
                ngayHoanThanhHoSoTaiLieu_DuKien,
                ngayHoanThanhHoSoTaiLieu,
                ngayKQThamDinh_DuKien,
                trangThaiVuViec: effectiveTrangThaiVuViec,
                trangThaiDon: effectiveTrangThaiDon,
                trangThaiHoSoKH: effectiveTrangThaiHoSoKH,
                hanTraLoi: null,
                maNhanHieu: row.maNhanHieu,
                giayUyQuyenGoc: row.giayUyQuyenGoc,
                maUyQuyen: row.maUyQuyen,
                trangThaiBanGocGUQ: cleanString(item.trangThaiBanGocGUQ) || sharedTrangThaiBanGocGUQ,
                hanNopBanGocGUQ,
                ngayNopBanGocGUQ: item.ngayNopBanGocGUQ !== undefined ? cleanDateOnly(item.ngayNopBanGocGUQ) : sharedNgayNopBanGocGUQ,
                kenhNopDon: cleanString(item.kenhNopDon) || sharedKenhNopDon || "QUOC_GIA",
                soDangKyQuocTe: item.soDangKyQuocTe !== undefined ? cleanString(item.soDangKyQuocTe) : sharedSoDangKyQuocTe,
                loaiDauHieu: item.loaiDauHieu !== undefined ? cleanString(item.loaiDauHieu) : sharedLoaiDauHieu,
                mauSacYeuCauBaoHo: item.mauSacYeuCauBaoHo !== undefined ? cleanString(item.mauSacYeuCauBaoHo) : sharedMauSac,
                phienAm: item.phienAm !== undefined ? cleanString(item.phienAm) : sharedPhienAm,
                dichNghia: item.dichNghia !== undefined ? cleanString(item.dichNghia) : sharedDichNghia,
                maPhanLoaiVienna: item.maPhanLoaiVienna !== undefined ? cleanString(item.maPhanLoaiVienna) : sharedVienna,
                tuyenBoLoaiTruBaoHo: item.tuyenBoLoaiTruBaoHo !== undefined ? cleanString(item.tuyenBoLoaiTruBaoHo) : sharedDisclaimer,
                coQuyenUuTien: row.effectiveCoUuTien,
                soDonUuTien: item.soDonUuTien !== undefined ? cleanString(item.soDonUuTien) : sharedSoDonUuTien,
                ngayUuTien: row.effectiveNgayUuTien,
                maQuocGiaUuTien: item.maQuocGiaUuTien !== undefined ? cleanString(item.maQuocGiaUuTien) : sharedMaQuocGiaUuTien,
                daNopBanGocUuTien: item.daNopBanGocUuTien !== undefined ? parseBoolFlag(item.daNopBanGocUuTien) : sharedDaNopBanGocUuTien,
                hanNopBanGocUuTien,
                yeuCauThamDinhNhanh: item.yeuCauThamDinhNhanh !== undefined ? parseBoolFlag(item.yeuCauThamDinhNhanh) : sharedYeuCauThamDinhNhanh,
                lyDoThamDinhNhanh: item.lyDoThamDinhNhanh !== undefined ? cleanString(item.lyDoThamDinhNhanh) : sharedLyDoThamDinhNhanh,
                soLuongNhomNice: row.normalizedSPDVs.length,
                lePhiTronGoi: item.lePhiTronGoi !== undefined ? item.lePhiTronGoi : sharedLePhiTronGoi,
                maNguoiXuLy1: sharedMaNguoiXuLy1,
                maNguoiXuLy2: sharedMaNguoiXuLy2,
                ghiChu: item.ghiChu !== undefined ? cleanString(item.ghiChu) : sharedGhiChu,
                maNhanSuCapNhap,
                laDonTiepNhan: false,
                laDonChiDinhNghiepVu: false,
            };
            rowDraft.hanXuLy = tinhHanXuLy(rowDraft, null);
            donRowsToCreate.push(rowDraft);

            for (const sp of row.normalizedSPDVs) {
                spdvRowsToCreate.push({
                    maDonDangKy,
                    maSPDV: sp.maSPDV,
                    danhMucChiTietSPDV: sp.danhMucChiTietSPDV,
                });
            }

            const rowTaiLieus = Array.isArray(item.taiLieus) ? item.taiLieus : sharedTaiLieus;
            for (const tl of rowTaiLieus) {
                if (!tl || typeof tl !== "object") continue;
                const tenTaiLieu = cleanString(tl.tenTaiLieu);
                if (!tenTaiLieu) continue;
                const loaiBanNop = cleanString(tl.loaiBanNop) || "CHUA_NOP";
                taiLieuRowsToCreate.push({
                    maDonDangKy,
                    tenTaiLieu,
                    trangThai: cleanString(tl.trangThai),
                    linkTaiLieu: tl.linkTaiLieu || null,
                    loaiBanNop,
                    hanNopBanGoc: loaiBanNop === "DA_NOP_BAN_GOC" ? null : cleanDateOnly(tl.hanNopBanGoc),
                    ngayNopBanGoc: cleanDateOnly(tl.ngayNopBanGoc) || (loaiBanNop === "DA_NOP_BAN_GOC" ? todayStr : null),
                    daCongChung: parseBoolFlag(tl.daCongChung),
                });
            }
        }

        await DonDangKyNhanHieu_KH.bulkCreate(donRowsToCreate, { transaction });
        if (spdvRowsToCreate.length > 0) {
            await DonDK_SPDV_KH.bulkCreate(spdvRowsToCreate, { transaction });
        }
        if (taiLieuRowsToCreate.length > 0) {
            await TaiLieu_KH.bulkCreate(taiLieuRowsToCreate, { transaction });
        }

        await transaction.commit();

        return res.status(201).json({
            message: "Nhân bản hàng loạt đơn đăng ký Campuchia thành công",
            createdCount: donRowsToCreate.length,
            created: donRowsToCreate.map((d) => ({
                maDonDangKy: d.maDonDangKy,
                maHoSoVuViec: d.maHoSoVuViec,
                soDon: d.soDon,
                maNhanHieu: d.maNhanHieu,
            })),
        });
    } catch (err) {
        if (transaction && !transaction.finished) {
            await transaction.rollback();
        }
        const mappedError = mapBatchKHSequelizeError(err, normalizedRows);
        if (mappedError) {
            return res.status(400).json(mappedError);
        }
        console.error("❌ Lỗi batchCloneApplications_KH:", err);
        return res.status(500).json({ message: err.message });
    }
};
