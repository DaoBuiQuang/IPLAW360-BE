import { Op, Sequelize } from "sequelize";
import { DoiTac } from "../../models/doiTacModel.js";
import { NhanHieu } from "../../models/nhanHieuModel.js";
import { KhachHangCuoi } from "../../models/khanhHangCuoiModel.js";
import { GCN_NH_KH } from "../../models/GCN_NH_KHModel.js";
import { VuViec } from "../../models/vuViecModel.js";
import { GiayUyQuyen } from "../../models/GiayUyQuyenModel.js";
import { DonDangKyNhanHieu_KH } from "../../models/KH/donDangKyNhanHieu_KHModel.js";
import { DonDK_SPDV_KH } from "../../models/KH/donDK_SPDVModel_KHModel.js";
import { NhanSu } from "../../models/nhanSuModel.js";
import { Affidavit } from "../../models/affidavitModel.js";
import { PhanDoiGCN_NH_KH } from "../../models/KH/phanDoiGCN_KHModel.js";
import { DonGiaHan_NH_KH } from "../../models/KH_GiaHan/DonGiaHan_NH_KHModel.js";
import { DonSuaDoiGCN_NH_KH } from "../../models/KH_SuaDoi_NH/donSuaDoiGCN_NH_KHModel.js";
import { DonCQSH_GCN_KH } from "../../models/KH_ChuyenQuyenSH/donCQSH_GCN_KHModel.js";
import { HopDongLiXang_GCN_KH } from "../../models/KH/hopDongLiXang_GCN_KHModel.js";
import {
    todayKH,
    computeAffidavitWindow,
    computeHanPhanDoiSauCapBang,
    computeRenewalWindowKH,
    resolveLaVanBangDienTuKH,
} from "../../utils/gcnCamDateHelper.js";

const addDaysToDate = (dateStr, days) => {
    const d = new Date(`${dateStr}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
};

const parseBoolFlag = (val, defaultVal = false) => {
    if (val === undefined || val === null || val === "") return defaultVal;
    return val === true || val === "true" || val === 1 || val === "1";
};

const cleanOptionalString = (val) => {
    if (val === undefined || val === null) return null;
    const trimmed = String(val).trim();
    return trimmed === "" ? null : trimmed;
};

const buildActiveSoBangWhere = (soBang, excludeId = null) => {
    const where = {
        soBang,
        daXoa: { [Op.ne]: true },
        [Op.or]: [{ bangGoc: null }, { bangGoc: 0 }, { bangGoc: false }],
    };
    if (excludeId) {
        where.id = { [Op.ne]: Number(excludeId) };
    }
    return where;
};

const buildTokensSearchCondition = (value, fieldName) => {
    if (!value) return undefined;
    const tokens = String(value).trim().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return undefined;
    if (tokens.length === 1) return { [fieldName]: { [Op.like]: `%${tokens[0]}%` } };
    return {
        [Op.and]: tokens.map((tok) => ({ [fieldName]: { [Op.like]: `%${tok}%` } })),
    };
};

const applySoBangSearch = (whereCondition, soBang) => {
    if (!soBang) return;
    const tokens = String(soBang).trim().split(/\s+/).filter(Boolean);
    if (tokens.length === 1) {
        whereCondition[Op.or] = [
            { soBang: { [Op.like]: `%${tokens[0]}%` } },
            { soDon: { [Op.like]: `%${tokens[0]}%` } },
            { maHoSo: { [Op.like]: `%${tokens[0]}%` } },
        ];
    } else if (tokens.length > 1) {
        whereCondition[Op.and] = whereCondition[Op.and] || [];
        tokens.forEach((tok) => {
            whereCondition[Op.and].push({
                [Op.or]: [
                    { soBang: { [Op.like]: `%${tok}%` } },
                    { soDon: { [Op.like]: `%${tok}%` } },
                    { maHoSo: { [Op.like]: `%${tok}%` } },
                ],
            });
        });
    }
};

const ALLOWED_KH_DATE_FIELDS = [
    "ngayCapBang",
    "ngayHetHanBang",
    "hanGiaHan",
    "ngayNopDon",
    "hanNopTuyenThe",
    "ngayCongBo",
    "hanPhanDoi",
    "ngayMoNopTuyenThe",
    "hanChotNopTuyenThe",
    "ngayMoGiaHan",
    "hanAnHanGiaHan",
];

const applyKHCommonFilters = ({ whereCondition, body = {} }) => {
    const filterCond = body.filterCondition || {};
    const maNguoiTiepNhan = body.maNguoiTiepNhan ?? filterCond.maNguoiTiepNhan;
    const tinhTrangPhapLy = body.tinhTrangPhapLy ?? filterCond.tinhTrangPhapLy;
    const laBangChiDinhNghiepVu = body.laBangChiDinhNghiepVu ?? filterCond.laBangChiDinhNghiepVu;
    const tinhTrangAffidavit = body.tinhTrangAffidavit ?? filterCond.tinhTrangAffidavit;
    const trangThaiHieuLucKH = body.trangThaiHieuLucKH ?? filterCond.trangThaiHieuLucKH;
    const lyDoChamDutHuyBo = body.lyDoChamDutHuyBo ?? filterCond.lyDoChamDutHuyBo;
    const laVanBangDienTu = body.laVanBangDienTu ?? filterCond.laVanBangDienTu;
    const deadlineFilter = body.deadlineFilter ?? filterCond.deadlineFilter;
    const selectedDateField =
        body.selectedDateField ??
        body.selectedField ??
        filterCond.selectedDateField ??
        filterCond.selectedField;
    const fromDate = body.fromDate ?? filterCond.fromDate;
    const toDate = body.toDate ?? filterCond.toDate;

    if (maNguoiTiepNhan) {
        whereCondition.maNguoiTiepNhan = String(maNguoiTiepNhan).trim();
    }
    if (tinhTrangPhapLy) {
        whereCondition.tinhTrangPhapLy = String(tinhTrangPhapLy).trim();
    }
    if (laBangChiDinhNghiepVu !== undefined && laBangChiDinhNghiepVu !== null && laBangChiDinhNghiepVu !== "") {
        whereCondition.laBangChiDinhNghiepVu = parseBoolFlag(laBangChiDinhNghiepVu);
    }
    if (tinhTrangAffidavit) {
        whereCondition.tinhTrangAffidavit = String(tinhTrangAffidavit).trim();
    }
    if (trangThaiHieuLucKH) {
        whereCondition.trangThaiHieuLucKH = String(trangThaiHieuLucKH).trim();
    }
    if (lyDoChamDutHuyBo) {
        whereCondition.lyDoChamDutHuyBo = String(lyDoChamDutHuyBo).trim();
    }
    if (laVanBangDienTu !== undefined && laVanBangDienTu !== null && laVanBangDienTu !== "") {
        whereCondition.laVanBangDienTu = parseBoolFlag(laVanBangDienTu);
    }

    if (deadlineFilter) {
        const today = todayKH();
        const in180Days = addDaysToDate(today, 180);
        const notFiledAffidavit = {
            [Op.or]: [
                { tinhTrangAffidavit: { [Op.is]: null } },
                { tinhTrangAffidavit: { [Op.notIn]: ["DA_NOP", "DA_GHI_NHAN"] } },
            ],
        };

        whereCondition[Op.and] = whereCondition[Op.and] || [];

        if (deadlineFilter === "TRONG_HAN_PHAN_DOI") {
            whereCondition[Op.and].push({
                trangThaiHieuLucKH: "DA_CONG_BO_CHO_PHAN_DOI",
                hanPhanDoi: { [Op.gte]: today },
            });
        } else if (deadlineFilter === "TRONG_HAN_AFFIDAVIT") {
            whereCondition[Op.and].push({
                ngayMoNopTuyenThe: { [Op.lte]: today },
                hanChotNopTuyenThe: { [Op.gte]: today },
                ...notFiledAffidavit,
            });
        } else if (deadlineFilter === "QUA_HAN_AFFIDAVIT") {
            whereCondition[Op.and].push({
                [Op.or]: [
                    { hanChotNopTuyenThe: { [Op.lt]: today } },
                    {
                        hanChotNopTuyenThe: { [Op.is]: null },
                        hanNopTuyenThe: { [Op.lt]: today },
                    },
                ],
            });
            whereCondition[Op.and].push(notFiledAffidavit);
        } else if (deadlineFilter === "TRONG_HAN_GIA_HAN") {
            whereCondition[Op.and].push({
                ngayMoGiaHan: { [Op.lte]: today },
                ngayHetHanBang: { [Op.gte]: today },
            });
        } else if (deadlineFilter === "TRONG_AN_HAN_GIA_HAN") {
            whereCondition[Op.and].push({
                ngayHetHanBang: { [Op.lt]: today },
                hanAnHanGiaHan: { [Op.gte]: today },
            });
        } else if (deadlineFilter === "SAP_HET_HAN_GIA_HAN") {
            whereCondition.hanGiaHan = { [Op.between]: [today, in180Days] };
        } else if (deadlineFilter === "DA_HET_HAN") {
            whereCondition.ngayHetHanBang = { [Op.lt]: today };
        } else if (deadlineFilter === "SAP_DEN_HAN_AFFIDAVIT") {
            whereCondition.hanNopTuyenThe = { [Op.between]: [today, in180Days] };
        }
    }

    if (selectedDateField && ALLOWED_KH_DATE_FIELDS.includes(selectedDateField) && (fromDate || toDate)) {
        if (fromDate && toDate) {
            whereCondition[selectedDateField] = { [Op.between]: [fromDate, toDate] };
        } else if (fromDate) {
            whereCondition[selectedDateField] = { [Op.gte]: fromDate };
        } else if (toDate) {
            whereCondition[selectedDateField] = { [Op.lte]: toDate };
        }
    }
};

const resolveMaHoSoForGCNListKH = async (items) => {
    const needLookup = items.filter((g) => (!g.maHoSo || g.maHoSo === g.soBang) && (g.maDonDangKy || g.soDon));
    const donMapByMaDon = new Map();
    const donMapBySoDon = new Map();

    if (needLookup.length > 0) {
        const maDonList = [...new Set(needLookup.map((g) => g.maDonDangKy).filter(Boolean))];
        const soDonList = [...new Set(needLookup.map((g) => g.soDon).filter(Boolean))];
        const orConditions = [];
        if (maDonList.length) orConditions.push({ maDonDangKy: { [Op.in]: maDonList } });
        if (soDonList.length) orConditions.push({ soDon: { [Op.in]: soDonList } });

        if (orConditions.length > 0) {
            const dons = await DonDangKyNhanHieu_KH.findAll({
                where: { [Op.or]: orConditions },
                attributes: ["maDonDangKy", "soDon", "maHoSo", "maHoSoVuViec"],
                raw: true,
            }).catch(() => []);

            for (const d of dons) {
                const code = d.maHoSo || d.maHoSoVuViec;
                if (d.maDonDangKy && code) donMapByMaDon.set(d.maDonDangKy, code);
                if (d.soDon && code) donMapBySoDon.set(d.soDon, code);
            }
        }
    }

    return { donMapByMaDon, donMapBySoDon };
};

const computeKHDatesForSave = ({
    ngayNopDon,
    ngayCapBang,
    ngayHetHanBang,
    hanGiaHan,
    ngayCongBo,
    hanPhanDoi,
    ngayGiaHanGanNhat,
    hanNopTuyenThe,
    trangThaiHieuLucKH,
}) => {
    const renewalWin = computeRenewalWindowKH({
        ngayNopDon,
        currentNgayHetHanBang: ngayHetHanBang,
    });

    const affidavitBase = ngayGiaHanGanNhat || ngayCapBang || null;
    const affidavitWin = computeAffidavitWindow(affidavitBase);

    const resolvedHanPhanDoi = hanPhanDoi || (ngayCongBo ? computeHanPhanDoiSauCapBang(ngayCongBo) : null);

    let resolvedTrangThaiHieuLucKH = trangThaiHieuLucKH || null;
    if (!resolvedTrangThaiHieuLucKH) {
        if (ngayCongBo) {
            const today = todayKH();
            resolvedTrangThaiHieuLucKH =
                resolvedHanPhanDoi && today > resolvedHanPhanDoi
                    ? "DANG_CO_HIEU_LUC_ON_DINH"
                    : "DA_CONG_BO_CHO_PHAN_DOI";
        } else {
            resolvedTrangThaiHieuLucKH = "DA_CAP_CHO_CONG_BO";
        }
    } else if (
        ngayCongBo &&
        resolvedTrangThaiHieuLucKH === "DA_CAP_CHO_CONG_BO"
    ) {
        const today = todayKH();
        if (!resolvedHanPhanDoi || today <= resolvedHanPhanDoi) {
            resolvedTrangThaiHieuLucKH = "DA_CONG_BO_CHO_PHAN_DOI";
        }
    }

    return {
        ngayHetHanBang: renewalWin.ngayHetHanBang || null,
        ngayMoGiaHan: renewalWin.ngayMoGiaHan || null,
        hanGiaHan: hanGiaHan || renewalWin.hanGiaHan || null,
        hanAnHanGiaHan: renewalWin.hanAnHanGiaHan || null,
        ngayMoNopTuyenThe: affidavitWin.ngayMoNopTuyenThe || null,
        hanChotNopTuyenThe: affidavitWin.hanChotNopTuyenThe || null,
        hanNopTuyenThe: hanNopTuyenThe || affidavitWin.hanNopTuyenThe || null,
        hanPhanDoi: resolvedHanPhanDoi || null,
        trangThaiHieuLucKH: resolvedTrangThaiHieuLucKH,
    };
};

const KH_LIST_ATTRIBUTES = [
    "id",
    "soBang",
    "soDon",
    "maHoSo",
    "maDonDangKy",
    "ngayNopDon",
    "ngayCapBang",
    "ghiChu",
    "dsNhomSPDV",
    "hanNopTuyenThe",
    "ngayMoNopTuyenThe",
    "hanChotNopTuyenThe",
    "ngayNopYCTuyenThe",
    "loaiTuyenThe",
    "ngayGhiNhanTuyenThe",
    "trangThaiBang",
    "hanGiaHan",
    "ngayMoGiaHan",
    "hanAnHanGiaHan",
    "ngayHetHanBang",
    "ngayCongBo",
    "soCongBao",
    "hanPhanDoi",
    "laVanBangDienTu",
    "fileVanBangDienTu",
    "maXacThucDienTu",
    "chuKyHienTai",
    "ngayGiaHanGanNhat",
    "trangThaiHieuLucKH",
    "lyDoChamDutHuyBo",
    "ngayChamDutHuyBo",
    "clientsRef",
    "maNguoiTiepNhan",
    "tinhTrangPhapLy",
    "laBangChiDinhNghiepVu",
    "tinhTrangAffidavit",
];

const formatKHListRow = (gcn_nh, donMapByMaDon, donMapBySoDon) => {
    let actualMaHoSo = gcn_nh.maHoSo;
    if (!actualMaHoSo || actualMaHoSo === gcn_nh.soBang) {
        actualMaHoSo =
            (gcn_nh.maDonDangKy && donMapByMaDon.get(gcn_nh.maDonDangKy)) ||
            (gcn_nh.soDon && donMapBySoDon.get(gcn_nh.soDon)) ||
            gcn_nh.maHoSo ||
            "";
    }
    const renewalRead = computeRenewalWindowKH({
        ngayNopDon: gcn_nh.ngayNopDon,
        currentNgayHetHanBang: gcn_nh.ngayHetHanBang,
    });
    const affRead = computeAffidavitWindow(gcn_nh.ngayGiaHanGanNhat || gcn_nh.ngayCapBang);

    return {
        id: gcn_nh.id,
        soBang: gcn_nh.soBang,
        soDon: gcn_nh.soDon,
        maHoSo: actualMaHoSo,
        maDonDangKy: gcn_nh.maDonDangKy,
        tenKhachHang: gcn_nh.KhachHangCuoi?.tenKhachHang || "",
        tenDoiTac: gcn_nh.DoiTac?.tenDoiTac || "",
        tenNhanHieu: gcn_nh.NhanHieu?.tenNhanHieu || "",
        linkAnh: gcn_nh.NhanHieu?.linkAnh || "",
        clientRef: gcn_nh.clientsRef || gcn_nh.clientRef || "",
        ngayNopDon: gcn_nh.ngayNopDon,
        ngayCapBang: gcn_nh.ngayCapBang,
        ghiChu: gcn_nh.ghiChu,
        dsNhomSPDV: gcn_nh.dsNhomSPDV,
        trangThaiBang: gcn_nh.trangThaiBang || null,
        hanNopTuyenThe: gcn_nh.hanNopTuyenThe || affRead.hanNopTuyenThe || null,
        ngayMoNopTuyenThe: gcn_nh.ngayMoNopTuyenThe || affRead.ngayMoNopTuyenThe || null,
        hanChotNopTuyenThe: gcn_nh.hanChotNopTuyenThe || affRead.hanChotNopTuyenThe || null,
        ngayNopYCTuyenThe: gcn_nh.ngayNopYCTuyenThe || null,
        loaiTuyenThe: gcn_nh.loaiTuyenThe || null,
        ngayGhiNhanTuyenThe: gcn_nh.ngayGhiNhanTuyenThe || null,
        hanGiaHan: gcn_nh.hanGiaHan || renewalRead.hanGiaHan || null,
        ngayMoGiaHan: gcn_nh.ngayMoGiaHan || renewalRead.ngayMoGiaHan || null,
        hanAnHanGiaHan: gcn_nh.hanAnHanGiaHan || renewalRead.hanAnHanGiaHan || null,
        ngayHetHanBang: gcn_nh.ngayHetHanBang || renewalRead.ngayHetHanBang || null,
        ngayCongBo: gcn_nh.ngayCongBo || null,
        soCongBao: gcn_nh.soCongBao || null,
        hanPhanDoi: gcn_nh.hanPhanDoi || (gcn_nh.ngayCongBo ? computeHanPhanDoiSauCapBang(gcn_nh.ngayCongBo) : null),
        laVanBangDienTu: Boolean(gcn_nh.laVanBangDienTu),
        fileVanBangDienTu: gcn_nh.fileVanBangDienTu || null,
        maXacThucDienTu: gcn_nh.maXacThucDienTu || null,
        chuKyHienTai: Number(gcn_nh.chuKyHienTai) || 0,
        ngayGiaHanGanNhat: gcn_nh.ngayGiaHanGanNhat || null,
        trangThaiHieuLucKH: gcn_nh.trangThaiHieuLucKH || "DA_CAP_CHO_CONG_BO",
        lyDoChamDutHuyBo: gcn_nh.lyDoChamDutHuyBo || null,
        ngayChamDutHuyBo: gcn_nh.ngayChamDutHuyBo || null,
        maNguoiTiepNhan: gcn_nh.maNguoiTiepNhan || null,
        tenNguoiTiepNhan: gcn_nh.nguoiTiepNhan?.hoTen || null,
        tinhTrangPhapLy: gcn_nh.tinhTrangPhapLy || "CON_HIEU_LUC",
        laBangChiDinhNghiepVu: Boolean(gcn_nh.laBangChiDinhNghiepVu),
        tinhTrangAffidavit: gcn_nh.tinhTrangAffidavit || null,
    };
};

export const getGCN_NHsCAM = async (req, res) => {
    try {
        const body = req.body || {};
        const {
            soBang,
            searchText,
            soDon,
            maHoSo,
            pageIndex = 1,
            pageSize = 20,
            customerName,
            partnerName,
            brandName,
            exportAll = false,
        } = body;

        const isExportAll = parseBoolFlag(exportAll);
        const safePageIndex = Math.max(Number(pageIndex) || 1, 1);
        const safePageSize = isExportAll
            ? 5000
            : Math.min(Math.max(Number(pageSize) || 20, 1), 5000);
        const offset = isExportAll ? 0 : (safePageIndex - 1) * safePageSize;

        const whereCondition = {
            daXoa: { [Op.ne]: true },
            bangGoc: { [Op.ne]: 1 },
        };
        applySoBangSearch(whereCondition, soBang || searchText || soDon || maHoSo);
        applyKHCommonFilters({ whereCondition, body });

        const { count: totalItems, rows: GCN_NHs } = await GCN_NH_KH.findAndCountAll({
            where: whereCondition,
            distinct: true,
            col: "id",
            attributes: KH_LIST_ATTRIBUTES,
            include: [
                {
                    model: NhanHieu,
                    as: "NhanHieu",
                    attributes: ["tenNhanHieu", "linkAnh"],
                    required: !!brandName,
                    where: buildTokensSearchCondition(brandName, "tenNhanHieu"),
                },
                {
                    model: KhachHangCuoi,
                    as: "KhachHangCuoi",
                    attributes: ["tenKhachHang"],
                    required: !!customerName,
                    where: buildTokensSearchCondition(customerName, "tenKhachHang"),
                },
                {
                    model: DoiTac,
                    as: "DoiTac",
                    attributes: ["tenDoiTac"],
                    required: !!partnerName,
                    where: buildTokensSearchCondition(partnerName, "tenDoiTac"),
                },
                {
                    model: NhanSu,
                    as: "nguoiTiepNhan",
                    attributes: ["maNhanSu", "hoTen"],
                    required: false,
                },
            ],
            limit: safePageSize,
            offset,
            order: [
                [Sequelize.literal("CASE WHEN COALESCE(`GCN_NH_KH`.`bangGoc`, 0) = 1 THEN 1 ELSE 0 END"), "ASC"],
                ["updatedAt", "DESC"],
                ["createdAt", "DESC"],
            ],
        });

        if (!GCN_NHs.length) {
            return res.status(200).json({
                data: [],
                pagination: {
                    totalItems: 0,
                    totalPages: 0,
                    pageIndex: safePageIndex,
                    pageSize: safePageSize,
                },
            });
        }

        const { donMapByMaDon, donMapBySoDon } = await resolveMaHoSoForGCNListKH(GCN_NHs);
        const result = GCN_NHs.map((g) => formatKHListRow(g, donMapByMaDon, donMapBySoDon));

        return res.status(200).json({
            data: result,
            pagination: {
                totalItems,
                totalPages: Math.ceil(totalItems / safePageSize),
                pageIndex: safePageIndex,
                pageSize: safePageSize,
            },
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

export const getGCN_NHsCAM_SD = async (req, res) => {
    try {
        const body = req.body || {};
        const { soBang, searchText, pageIndex = 1, pageSize = 20, customerName, partnerName, brandName } = body;
        const safePageIndex = Math.max(Number(pageIndex) || 1, 1);
        const safePageSize = Math.min(Math.max(Number(pageSize) || 20, 1), 5000);
        const offset = (safePageIndex - 1) * safePageSize;

        const whereCondition = {
            loaiBang: 2,
            daXoa: { [Op.ne]: true },
            bangGoc: { [Op.ne]: 1 },
        };
        applySoBangSearch(whereCondition, soBang || searchText);
        applyKHCommonFilters({ whereCondition, body });

        const { count: totalItems, rows: GCN_NHs } = await GCN_NH_KH.findAndCountAll({
            where: whereCondition,
            distinct: true,
            col: "id",
            attributes: KH_LIST_ATTRIBUTES,
            include: [
                {
                    model: NhanHieu,
                    as: "NhanHieu",
                    attributes: ["tenNhanHieu", "linkAnh"],
                    required: !!brandName,
                    where: buildTokensSearchCondition(brandName, "tenNhanHieu"),
                },
                {
                    model: KhachHangCuoi,
                    as: "KhachHangCuoi",
                    attributes: ["tenKhachHang"],
                    required: !!customerName,
                    where: buildTokensSearchCondition(customerName, "tenKhachHang"),
                },
                {
                    model: DoiTac,
                    as: "DoiTac",
                    attributes: ["tenDoiTac"],
                    required: !!partnerName,
                    where: buildTokensSearchCondition(partnerName, "tenDoiTac"),
                },
                {
                    model: NhanSu,
                    as: "nguoiTiepNhan",
                    attributes: ["maNhanSu", "hoTen"],
                    required: false,
                },
            ],
            limit: safePageSize,
            offset,
            order: [
                [Sequelize.literal("CASE WHEN COALESCE(`GCN_NH_KH`.`bangGoc`, 0) = 1 THEN 1 ELSE 0 END"), "ASC"],
                ["updatedAt", "DESC"],
                ["createdAt", "DESC"],
            ],
        });

        if (!GCN_NHs.length) {
            return res.status(200).json({
                data: [],
                pagination: {
                    totalItems: 0,
                    totalPages: 0,
                    pageIndex: safePageIndex,
                    pageSize: safePageSize,
                },
            });
        }

        const { donMapByMaDon, donMapBySoDon } = await resolveMaHoSoForGCNListKH(GCN_NHs);
        const result = GCN_NHs.map((g) => formatKHListRow(g, donMapByMaDon, donMapBySoDon));

        return res.status(200).json({
            data: result,
            pagination: {
                totalItems,
                totalPages: Math.ceil(totalItems / safePageSize),
                pageIndex: safePageIndex,
                pageSize: safePageSize,
            },
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

export const getGCN_NH_CAMDetail = async (req, res) => {
    try {
        const id = req.params?.id || req.body?.id || req.query?.id;
        if (!id) {
            return res.status(400).json({ message: "Thiếu ID Giấy chứng nhận!" });
        }

        const gcn_nh = await GCN_NH_KH.findOne({
            where: { id, daXoa: { [Op.ne]: true } },
            include: [
                {
                    model: NhanHieu,
                    as: "NhanHieu",
                    required: false,
                    attributes: ["tenNhanHieu", "linkAnh"],
                },
                {
                    model: KhachHangCuoi,
                    as: "KhachHangCuoi",
                    required: false,
                    attributes: ["tenKhachHang", "maKhachHang", "diaChi"],
                },
                {
                    model: DoiTac,
                    as: "DoiTac",
                    required: false,
                    attributes: ["tenDoiTac", "maDoiTac"],
                },
                {
                    model: NhanSu,
                    as: "nguoiTiepNhan",
                    required: false,
                    attributes: ["maNhanSu", "hoTen"],
                },
                {
                    model: GiayUyQuyen,
                    as: "GiayUyQuyen",
                    required: false,
                    attributes: ["id", "soGUQ", "soDonGoc", "ngayUyQuyen", "ngayHetHan", "loaiGUQ"],
                },
            ],
        });

        if (!gcn_nh) {
            return res.status(404).json({ message: "Không tìm thấy bằng này" });
        }

        let actualMaHoSo = gcn_nh.maHoSo;
        if (!actualMaHoSo || actualMaHoSo === gcn_nh.soBang) {
            let don = null;
            if (gcn_nh.maDonDangKy) {
                don = await DonDangKyNhanHieu_KH.findOne({
                    where: { maDonDangKy: gcn_nh.maDonDangKy },
                    attributes: ["maHoSo", "maHoSoVuViec"],
                });
            }
            if (!don && gcn_nh.soDon) {
                don = await DonDangKyNhanHieu_KH.findOne({
                    where: { soDon: gcn_nh.soDon },
                    attributes: ["maHoSo", "maHoSoVuViec"],
                });
            }
            if (don && (don.maHoSo || don.maHoSoVuViec)) {
                actualMaHoSo = don.maHoSo || don.maHoSoVuViec;
                gcn_nh.update({ maHoSo: actualMaHoSo }).catch(console.error);
            }
        }

        const vuViecWhere = [];
        if (actualMaHoSo) {
            vuViecWhere.push({ maHoSo: actualMaHoSo });
        }
        if (gcn_nh.id) {
            vuViecWhere.push({ maDon: String(gcn_nh.id), tenBang: "GCN_NH_KH" });
            vuViecWhere.push({ maDon: gcn_nh.id, tenBang: "GCN_NH_KH" });
            vuViecWhere.push({ maDon: String(gcn_nh.id), tenBang: "GCN_NH_CAM" });
        }
        if (gcn_nh.soDon) {
            vuViecWhere.push({ soDon: gcn_nh.soDon });
        }

        const [
            vuViecs,
            affidavits,
            phanDois,
            donGiaHans,
            donSuaDois,
            donChuyenNhuongs,
            hopDongLiXangs,
        ] = await Promise.all([
            vuViecWhere.length > 0
                ? VuViec.findAll({
                    where: { [Op.or]: vuViecWhere },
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
                        "trangThaiYCTT",
                        "ghiChuTuChoi",
                    ],
                    order: [["createdAt", "DESC"]],
                })
                : [],
            Affidavit.findAll({
                where: { idGCN_NH: gcn_nh.id },
                order: [["lanNop", "ASC"], ["id", "ASC"]],
            }),
            PhanDoiGCN_NH_KH.findAll({
                where: { idGCN_NH: gcn_nh.id },
                order: [["createdAt", "DESC"], ["id", "DESC"]],
            }),
            DonGiaHan_NH_KH.findAll({
                where: { idGCN_NH: gcn_nh.id },
                order: [["lanGiaHan", "DESC"], ["id", "DESC"]],
            }),
            DonSuaDoiGCN_NH_KH.findAll({
                where: {
                    [Op.or]: [{ idGCN_NH: gcn_nh.id }, { idGCN_NH_Goc: gcn_nh.id }],
                },
                order: [["id", "DESC"]],
            }),
            DonCQSH_GCN_KH.findAll({
                where: {
                    [Op.or]: [{ idGCN_NH: gcn_nh.id }, { idGCN_NH_Goc: gcn_nh.id }],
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
            HopDongLiXang_GCN_KH.findAll({
                where: { idGCN_NH: gcn_nh.id },
                order: [["id", "DESC"]],
            }),
        ]);

        const uniqueVuViecs = Array.from(new Map(vuViecs.map((v) => [v.id, v.toJSON()])).values());
        const renewalRead = computeRenewalWindowKH({
            ngayNopDon: gcn_nh.ngayNopDon,
            currentNgayHetHanBang: gcn_nh.ngayHetHanBang,
        });
        const affRead = computeAffidavitWindow(gcn_nh.ngayGiaHanGanNhat || gcn_nh.ngayCapBang);

        const result = {
            id: gcn_nh.id,
            soBang: gcn_nh.soBang,
            soDon: gcn_nh.soDon,
            maHoSo: actualMaHoSo || gcn_nh.maHoSo || "",
            maDonDangKy: gcn_nh.maDonDangKy,
            tenKhachHang: gcn_nh.KhachHangCuoi?.tenKhachHang || "",
            diaChiKhachHang: gcn_nh.KhachHangCuoi?.diaChi || "",
            tenDoiTac: gcn_nh.DoiTac?.tenDoiTac || "",
            tenNhanHieu: gcn_nh.NhanHieu?.tenNhanHieu || "",
            linkAnh: gcn_nh.NhanHieu?.linkAnh || null,
            clientRef: gcn_nh.clientsRef || gcn_nh.clientRef || "",
            ngayNopDon: gcn_nh.ngayNopDon,
            ngayCapBang: gcn_nh.ngayCapBang,
            ghiChu: gcn_nh.ghiChu,
            dsNhomSPDV: gcn_nh.dsNhomSPDV,
            chiTietNhomSPDV: gcn_nh.chiTietNhomSPDV,
            mauSacNH: gcn_nh.mauSacNH,
            anhBang: gcn_nh.anhBang || null,
            linkScan: gcn_nh.anhBang || null,
            hanGiaHan: gcn_nh.hanGiaHan || renewalRead.hanGiaHan || null,
            ngayMoGiaHan: gcn_nh.ngayMoGiaHan || renewalRead.ngayMoGiaHan || null,
            hanAnHanGiaHan: gcn_nh.hanAnHanGiaHan || renewalRead.hanAnHanGiaHan || null,
            hanNopTuyenThe: gcn_nh.hanNopTuyenThe || affRead.hanNopTuyenThe || null,
            ngayMoNopTuyenThe: gcn_nh.ngayMoNopTuyenThe || affRead.ngayMoNopTuyenThe || null,
            hanChotNopTuyenThe: gcn_nh.hanChotNopTuyenThe || affRead.hanChotNopTuyenThe || null,
            ngayNopYCTuyenThe: gcn_nh.ngayNopYCTuyenThe || null,
            loaiTuyenThe: gcn_nh.loaiTuyenThe || null,
            ngayGhiNhanTuyenThe: gcn_nh.ngayGhiNhanTuyenThe || null,
            ngayCongBo: gcn_nh.ngayCongBo || null,
            soCongBao: gcn_nh.soCongBao || null,
            hanPhanDoi: gcn_nh.hanPhanDoi || (gcn_nh.ngayCongBo ? computeHanPhanDoiSauCapBang(gcn_nh.ngayCongBo) : null),
            laVanBangDienTu: Boolean(gcn_nh.laVanBangDienTu),
            fileVanBangDienTu: gcn_nh.fileVanBangDienTu || null,
            maXacThucDienTu: gcn_nh.maXacThucDienTu || null,
            thongTinChuKySo: gcn_nh.thongTinChuKySo || null,
            diaChiGiaoDichDaiDienKH: gcn_nh.diaChiGiaoDichDaiDienKH || null,
            tuyenBoLoaiTruBaoHo: gcn_nh.tuyenBoLoaiTruBaoHo || null,
            thongTinQuyenUuTien: gcn_nh.thongTinQuyenUuTien || null,
            lyDoChamDutHuyBo: gcn_nh.lyDoChamDutHuyBo || null,
            ngayChamDutHuyBo: gcn_nh.ngayChamDutHuyBo || null,
            chuKyHienTai: Number(gcn_nh.chuKyHienTai) || 0,
            ngayGiaHanGanNhat: gcn_nh.ngayGiaHanGanNhat || null,
            trangThaiHieuLucKH: gcn_nh.trangThaiHieuLucKH || "DA_CAP_CHO_CONG_BO",
            trangThaiBang: gcn_nh.trangThaiBang || null,
            bangGoc: gcn_nh.bangGoc ? 1 : 0,
            loaiBang: gcn_nh.loaiBang || null,
            maNguoiTiepNhan: gcn_nh.maNguoiTiepNhan || null,
            nguoiTiepNhan: gcn_nh.nguoiTiepNhan || null,
            tenNguoiTiepNhan: gcn_nh.nguoiTiepNhan?.hoTen || null,
            tinhTrangPhapLy: gcn_nh.tinhTrangPhapLy || "CON_HIEU_LUC",
            laBangChiDinhNghiepVu: Boolean(gcn_nh.laBangChiDinhNghiepVu),
            tinhTrangAffidavit: gcn_nh.tinhTrangAffidavit || null,
            idKhachHang: gcn_nh.idKhachHang,
            idDoiTac: gcn_nh.idDoiTac,
            idGUQ: gcn_nh.idGUQ,
            giayUyQuyen: gcn_nh.GiayUyQuyen || null,
            daiDienSHTT: gcn_nh.daiDienSHTT || null,
            maNhanHieu: gcn_nh.maNhanHieu,
            maQuocGia: gcn_nh.maQuocGia,
            quyetDinhSo: gcn_nh.quyetDinhSo,
            ngayHetHanBang: gcn_nh.ngayHetHanBang || renewalRead.ngayHetHanBang || null,
            affidavits: affidavits.map((a) => a.toJSON()),
            phanDois: phanDois.map((p) => p.toJSON()),
            donGiaHans: donGiaHans.map((d) => d.toJSON()),
            donSuaDois: donSuaDois.map((d) => d.toJSON()),
            donChuyenNhuongs: donChuyenNhuongs.map((d) => d.toJSON()),
            hopDongLiXangs: hopDongLiXangs.map((d) => d.toJSON()),
            vuViecs: uniqueVuViecs,
        };

        return res.status(200).json(result);
    } catch (error) {
        console.error("Lỗi getGCN_NH_CAMDetail:", error);
        return res.status(500).json({ message: error.message });
    }
};

export const addGCN_NH_Cam = async (req, res) => {
    const transaction = await GCN_NH_KH.sequelize.transaction();
    try {
        const {
            soBang,
            soDon,
            maDonDangKy,
            idKhachHang,
            idDoiTac,
            maHoSo,
            ghiChu,
            dsNhomSPDV,
            ngayNopDon,
            ngayCapBang,
            ngayHetHanBang,
            chiTietNhomSPDV,
            mauSacNH,
            maNhanHieu,
            tenNhanHieu,
            hanGiaHan,
            hanGiaHanBang,
            hanNopTuyenThe,
            ngayNopYCTuyenThe,
            loaiTuyenThe,
            ngayGhiNhanTuyenThe,
            ngayCongBo,
            soCongBao,
            hanPhanDoi,
            laVanBangDienTu,
            fileVanBangDienTu,
            maXacThucDienTu,
            thongTinChuKySo,
            diaChiGiaoDichDaiDienKH,
            tuyenBoLoaiTruBaoHo,
            thongTinQuyenUuTien,
            lyDoChamDutHuyBo,
            ngayChamDutHuyBo,
            ngayGiaHanGanNhat,
            chuKyHienTai,
            trangThaiHieuLucKH,
            trangThaiBang,
            quyetDinhSo,
            clientsRef,
            clientRef,
            anhBang,
            anhBangBase64,
            vuViecs,
            maNhanSuCapNhap,
            idGUQ,
            daiDienSHTT,
            maNguoiTiepNhan,
            tinhTrangPhapLy,
            laBangChiDinhNghiepVu,
            tinhTrangAffidavit,
        } = req.body;

        const cleanSoBang = soBang !== undefined && soBang !== null ? String(soBang).trim() : "";
        if (!cleanSoBang) {
            await transaction.rollback();
            return res.status(400).json({ message: "Thiếu thông tin bắt buộc: số bằng!" });
        }

        const existed = await GCN_NH_KH.findOne({
            where: buildActiveSoBangWhere(cleanSoBang),
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
        if (existed) {
            await transaction.rollback();
            return res.status(400).json({ message: `Số bằng "${cleanSoBang}" đã tồn tại trong hệ thống!` });
        }

        if (maDonDangKy) {
            const dupByDon = await GCN_NH_KH.findOne({
                where: {
                    maDonDangKy: String(maDonDangKy).trim(),
                    daXoa: { [Op.ne]: true },
                    [Op.or]: [{ bangGoc: null }, { bangGoc: 0 }, { bangGoc: false }],
                },
                transaction,
                lock: transaction.LOCK.UPDATE,
            });
            if (dupByDon) {
                await transaction.rollback();
                return res.status(400).json({
                    message: `Đơn đăng ký "${maDonDangKy}" đã được cấp văn bằng số "${dupByDon.soBang}" (ID: ${dupByDon.id}).`,
                });
            }
        }

        let resolvedMaNhanHieu = null;
        if (maNhanHieu !== undefined && maNhanHieu !== null && String(maNhanHieu).trim() !== "") {
            let nhanHieu = await NhanHieu.findOne({ where: { maNhanHieu }, transaction });
            if (!nhanHieu) {
                nhanHieu = await NhanHieu.create(
                    { maNhanHieu, tenNhanHieu: tenNhanHieu || null },
                    { transaction }
                );
            }
            resolvedMaNhanHieu = nhanHieu.maNhanHieu;
        }

        const computedDates = computeKHDatesForSave({
            ngayNopDon,
            ngayCapBang,
            ngayHetHanBang,
            hanGiaHan: hanGiaHan ?? hanGiaHanBang,
            ngayCongBo,
            hanPhanDoi,
            ngayGiaHanGanNhat,
            hanNopTuyenThe,
            trangThaiHieuLucKH,
        });

        const newGCN = await GCN_NH_KH.create(
            {
                soBang: cleanSoBang,
                soDon: soDon || null,
                maDonDangKy: maDonDangKy ? String(maDonDangKy).trim() : null,
                maHoSo: maHoSo || null,
                ghiChu: ghiChu || null,
                dsNhomSPDV: dsNhomSPDV || null,
                ngayNopDon: ngayNopDon || null,
                ngayCapBang: ngayCapBang || null,
                ngayHetHanBang: computedDates.ngayHetHanBang,
                chiTietNhomSPDV: chiTietNhomSPDV || null,
                hanGiaHan: computedDates.hanGiaHan,
                ngayMoGiaHan: computedDates.ngayMoGiaHan,
                hanAnHanGiaHan: computedDates.hanAnHanGiaHan,
                ngayMoNopTuyenThe: computedDates.ngayMoNopTuyenThe,
                hanChotNopTuyenThe: computedDates.hanChotNopTuyenThe,
                hanNopTuyenThe: computedDates.hanNopTuyenThe,
                ngayNopYCTuyenThe: ngayNopYCTuyenThe || null,
                loaiTuyenThe: loaiTuyenThe || null,
                ngayGhiNhanTuyenThe: ngayGhiNhanTuyenThe || null,
                ngayCongBo: ngayCongBo || null,
                soCongBao: soCongBao || null,
                hanPhanDoi: computedDates.hanPhanDoi,
                laVanBangDienTu: resolveLaVanBangDienTuKH(laVanBangDienTu, ngayCapBang),
                fileVanBangDienTu: fileVanBangDienTu || null,
                maXacThucDienTu: maXacThucDienTu || null,
                thongTinChuKySo: thongTinChuKySo || null,
                diaChiGiaoDichDaiDienKH: diaChiGiaoDichDaiDienKH || null,
                tuyenBoLoaiTruBaoHo: tuyenBoLoaiTruBaoHo || null,
                thongTinQuyenUuTien: thongTinQuyenUuTien || null,
                lyDoChamDutHuyBo: lyDoChamDutHuyBo || null,
                ngayChamDutHuyBo: ngayChamDutHuyBo || null,
                chuKyHienTai: Number(chuKyHienTai) || 0,
                ngayGiaHanGanNhat: ngayGiaHanGanNhat || null,
                trangThaiHieuLucKH: computedDates.trangThaiHieuLucKH,
                trangThaiBang: trangThaiBang || null,
                quyetDinhSo: cleanOptionalString(quyetDinhSo),
                clientsRef: clientsRef ?? clientRef ?? null,
                maQuocGia: "KH",
                idKhachHang: idKhachHang || null,
                idDoiTac: idDoiTac || null,
                maNhanHieu: resolvedMaNhanHieu,
                anhBang: anhBang ?? anhBangBase64 ?? null,
                mauSacNH: mauSacNH || null,
                idGUQ: idGUQ || null,
                daiDienSHTT: daiDienSHTT || null,
                maNguoiTiepNhan: maNguoiTiepNhan ? String(maNguoiTiepNhan).trim() : null,
                tinhTrangPhapLy: tinhTrangPhapLy ? String(tinhTrangPhapLy).trim() : "CON_HIEU_LUC",
                laBangChiDinhNghiepVu: parseBoolFlag(laBangChiDinhNghiepVu, false),
                tinhTrangAffidavit: tinhTrangAffidavit ? String(tinhTrangAffidavit).trim() : null,
                maNhanSuCapNhap: req.user?.maNhanSu || maNhanSuCapNhap || null,
            },
            { transaction }
        );

        if (idGUQ) {
            const guq = await GiayUyQuyen.findByPk(idGUQ, { transaction });
            if (guq) {
                const isEmptySoDonGoc =
                    guq.soDonGoc === null ||
                    guq.soDonGoc === undefined ||
                    (typeof guq.soDonGoc === "string" && guq.soDonGoc.trim() === "");
                if (isEmptySoDonGoc && soDon) {
                    await guq.update({ soDonGoc: soDon }, { transaction });
                }
            }
        }

        if (Array.isArray(vuViecs) && vuViecs.length > 0) {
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
                        maHoSo: maHoSo,
                        maDon: newGCN.id,
                        soDon: soDon,
                        idKhachHang: idKhachHang,
                        idDoiTac: idDoiTac,
                        maQuocGiaVuViec: "KH",
                        ngayTaoVV: new Date(),
                        maNguoiXuLy: vuViec.maNguoiXuLy,
                        tenBang: "GCN_NH_KH",
                        deadline: vuViec.deadline,
                        softDeadline: vuViec.softDeadline,
                        xuatBill: vuViec.xuatBill,
                        ngayXuatBill,
                        maNguoiXuatBill,
                        soTien: vuViec.soTien,
                        loaiTienTe: vuViec.loaiTienTe,
                        isMainCase: vuViec.isMainCase,
                    },
                    { transaction }
                );
            }
        }

        await transaction.commit();

        return res.status(201).json({
            message: "Thêm văn bằng (GCN_NH_Cam) và vụ việc thành công!",
            data: newGCN,
        });
    } catch (error) {
        if (transaction && !transaction.finished) {
            await transaction.rollback();
        }
        console.error("❌ Lỗi khi thêm văn bằng Campuchia:", error);
        return res.status(500).json({
            message: "Đã xảy ra lỗi khi thêm văn bằng mới!",
            error: error.message,
        });
    }
};

export const editGCN_NH_CAM = async (req, res) => {
    const t = await GCN_NH_KH.sequelize.transaction();
    try {
        const {
            id,
            soBang,
            soDon,
            maHoSo,
            ngayNopDon,
            ngayCapBang,
            ghiChu,
            dsNhomSPDV,
            chiTietNhomSPDV,
            mauSacNH,
            linkAnh,
            anhBang,
            anhBangBase64,
            hanGiaHan,
            hanGiaHanBang,
            hanNopTuyenThe,
            ngayNopYCTuyenThe,
            loaiTuyenThe,
            ngayGhiNhanTuyenThe,
            ngayCongBo,
            soCongBao,
            hanPhanDoi,
            laVanBangDienTu,
            fileVanBangDienTu,
            maXacThucDienTu,
            thongTinChuKySo,
            diaChiGiaoDichDaiDienKH,
            tuyenBoLoaiTruBaoHo,
            thongTinQuyenUuTien,
            lyDoChamDutHuyBo,
            ngayChamDutHuyBo,
            ngayGiaHanGanNhat,
            chuKyHienTai,
            trangThaiHieuLucKH,
            trangThaiBang,
            idKhachHang,
            idDoiTac,
            maNhanHieu,
            maQuocGia,
            quyetDinhSo,
            ngayHetHanBang,
            clientsRef,
            clientRef,
            daiDienSHTT,
            maNguoiTiepNhan,
            tinhTrangPhapLy,
            laBangChiDinhNghiepVu,
            tinhTrangAffidavit,
            vuViecs,
            maNhanSuCapNhap,
            idGUQ,
        } = req.body;

        if (!id) {
            await t.rollback();
            return res.status(400).json({ message: "Thiếu ID văn bằng cần chỉnh sửa" });
        }

        const record = await GCN_NH_KH.findByPk(id, {
            transaction: t,
            lock: t.LOCK.UPDATE,
        });
        if (!record) {
            await t.rollback();
            return res.status(404).json({ message: "Không tìm thấy văn bằng cần chỉnh sửa" });
        }

        if (soBang !== undefined) {
            const cleanSoBang = String(soBang || "").trim();
            if (!cleanSoBang) {
                await t.rollback();
                return res.status(400).json({ message: "Số bằng không được để trống!" });
            }
            if (cleanSoBang !== record.soBang) {
                const dup = await GCN_NH_KH.findOne({
                    where: buildActiveSoBangWhere(cleanSoBang, id),
                    transaction: t,
                });
                if (dup) {
                    await t.rollback();
                    return res.status(400).json({ message: `Số bằng "${cleanSoBang}" đã tồn tại trong hệ thống!` });
                }
            }
        }

        const effectiveNgayNopDon = ngayNopDon !== undefined ? (ngayNopDon || null) : record.ngayNopDon;
        const effectiveNgayCapBang = ngayCapBang !== undefined ? (ngayCapBang || null) : record.ngayCapBang;
        const effectiveNgayGiaHanGanNhat = ngayGiaHanGanNhat !== undefined ? (ngayGiaHanGanNhat || null) : record.ngayGiaHanGanNhat;
        const effectiveNgayHetHanBang = ngayHetHanBang !== undefined ? (ngayHetHanBang || null) : record.ngayHetHanBang;
        const incomingHanGiaHan = hanGiaHan !== undefined ? hanGiaHan : hanGiaHanBang;
        const effectiveNgayCongBo = ngayCongBo !== undefined ? (ngayCongBo || null) : record.ngayCongBo;

        const computedDates = computeKHDatesForSave({
            ngayNopDon: effectiveNgayNopDon,
            ngayCapBang: effectiveNgayCapBang,
            ngayHetHanBang: effectiveNgayHetHanBang,
            hanGiaHan: incomingHanGiaHan !== undefined ? incomingHanGiaHan : record.hanGiaHan,
            ngayCongBo: effectiveNgayCongBo,
            hanPhanDoi: hanPhanDoi !== undefined ? hanPhanDoi : (ngayCongBo !== undefined ? null : record.hanPhanDoi),
            ngayGiaHanGanNhat: effectiveNgayGiaHanGanNhat,
            hanNopTuyenThe: hanNopTuyenThe !== undefined ? hanNopTuyenThe : record.hanNopTuyenThe,
            trangThaiHieuLucKH: trangThaiHieuLucKH !== undefined ? trangThaiHieuLucKH : record.trangThaiHieuLucKH,
        });

        const normalizeOptionalInt = (val, currentVal) => {
            if (val === undefined) return currentVal;
            if (val === null || String(val).trim() === "") return null;
            return val;
        };

        const incomingClientsRef = clientsRef !== undefined ? clientsRef : clientRef;
        const effectiveNgayGhiNhanTuyenThe =
            ngayGhiNhanTuyenThe !== undefined ? (ngayGhiNhanTuyenThe || null) : record.ngayGhiNhanTuyenThe;

        await record.update(
            {
                soBang: soBang !== undefined ? String(soBang).trim() : record.soBang,
                soDon: soDon !== undefined ? (soDon || null) : record.soDon,
                maHoSo: maHoSo !== undefined ? (maHoSo || null) : record.maHoSo,
                ngayNopDon: effectiveNgayNopDon,
                ngayCapBang: effectiveNgayCapBang,
                ghiChu: ghiChu !== undefined ? ghiChu : record.ghiChu,
                dsNhomSPDV: dsNhomSPDV !== undefined ? dsNhomSPDV : record.dsNhomSPDV,
                chiTietNhomSPDV: chiTietNhomSPDV !== undefined ? chiTietNhomSPDV : record.chiTietNhomSPDV,
                mauSacNH: mauSacNH !== undefined ? mauSacNH : record.mauSacNH,
                anhBang: anhBang !== undefined ? anhBang : (anhBangBase64 !== undefined ? anhBangBase64 : (linkAnh !== undefined ? linkAnh : record.anhBang)),
                hanGiaHan: computedDates.hanGiaHan,
                ngayMoGiaHan: computedDates.ngayMoGiaHan,
                hanAnHanGiaHan: computedDates.hanAnHanGiaHan,
                ngayMoNopTuyenThe: computedDates.ngayMoNopTuyenThe,
                hanChotNopTuyenThe: computedDates.hanChotNopTuyenThe,
                hanNopTuyenThe: computedDates.hanNopTuyenThe,
                ngayNopYCTuyenThe: ngayNopYCTuyenThe !== undefined ? (ngayNopYCTuyenThe || null) : record.ngayNopYCTuyenThe,
                loaiTuyenThe: loaiTuyenThe !== undefined ? (loaiTuyenThe || null) : record.loaiTuyenThe,
                ngayGhiNhanTuyenThe: effectiveNgayGhiNhanTuyenThe,
                ngayCongBo: effectiveNgayCongBo,
                soCongBao: soCongBao !== undefined ? (soCongBao || null) : record.soCongBao,
                hanPhanDoi: computedDates.hanPhanDoi,
                laVanBangDienTu: resolveLaVanBangDienTuKH(laVanBangDienTu, effectiveNgayCapBang, record.laVanBangDienTu),
                fileVanBangDienTu: fileVanBangDienTu !== undefined ? (fileVanBangDienTu || null) : record.fileVanBangDienTu,
                maXacThucDienTu: maXacThucDienTu !== undefined ? (maXacThucDienTu || null) : record.maXacThucDienTu,
                thongTinChuKySo: thongTinChuKySo !== undefined ? (thongTinChuKySo || null) : record.thongTinChuKySo,
                diaChiGiaoDichDaiDienKH: diaChiGiaoDichDaiDienKH !== undefined ? (diaChiGiaoDichDaiDienKH || null) : record.diaChiGiaoDichDaiDienKH,
                tuyenBoLoaiTruBaoHo: tuyenBoLoaiTruBaoHo !== undefined ? (tuyenBoLoaiTruBaoHo || null) : record.tuyenBoLoaiTruBaoHo,
                thongTinQuyenUuTien: thongTinQuyenUuTien !== undefined ? thongTinQuyenUuTien : record.thongTinQuyenUuTien,
                lyDoChamDutHuyBo: lyDoChamDutHuyBo !== undefined ? (lyDoChamDutHuyBo || null) : record.lyDoChamDutHuyBo,
                ngayChamDutHuyBo: ngayChamDutHuyBo !== undefined ? (ngayChamDutHuyBo || null) : record.ngayChamDutHuyBo,
                ngayGiaHanGanNhat: effectiveNgayGiaHanGanNhat,
                chuKyHienTai: chuKyHienTai !== undefined ? Number(chuKyHienTai) : record.chuKyHienTai,
                trangThaiHieuLucKH: computedDates.trangThaiHieuLucKH,
                trangThaiBang: trangThaiBang !== undefined ? (trangThaiBang || null) : record.trangThaiBang,
                idKhachHang: normalizeOptionalInt(idKhachHang, record.idKhachHang),
                idDoiTac: normalizeOptionalInt(idDoiTac, record.idDoiTac),
                maNhanHieu: normalizeOptionalInt(maNhanHieu, record.maNhanHieu),
                maQuocGia: maQuocGia !== undefined ? maQuocGia : record.maQuocGia,
                quyetDinhSo: quyetDinhSo !== undefined ? cleanOptionalString(quyetDinhSo) : record.quyetDinhSo,
                ngayHetHanBang: computedDates.ngayHetHanBang,
                idGUQ: normalizeOptionalInt(idGUQ, record.idGUQ),
                clientsRef: incomingClientsRef !== undefined ? incomingClientsRef : record.clientsRef,
                daiDienSHTT: daiDienSHTT !== undefined ? (daiDienSHTT || null) : record.daiDienSHTT,
                maNguoiTiepNhan: maNguoiTiepNhan !== undefined ? (maNguoiTiepNhan ? String(maNguoiTiepNhan).trim() : null) : record.maNguoiTiepNhan,
                tinhTrangPhapLy: tinhTrangPhapLy !== undefined ? (tinhTrangPhapLy ? String(tinhTrangPhapLy).trim() : null) : record.tinhTrangPhapLy,
                laBangChiDinhNghiepVu: laBangChiDinhNghiepVu !== undefined ? parseBoolFlag(laBangChiDinhNghiepVu) : record.laBangChiDinhNghiepVu,
                tinhTrangAffidavit: tinhTrangAffidavit !== undefined ? (tinhTrangAffidavit ? String(tinhTrangAffidavit).trim() : null) : record.tinhTrangAffidavit,
                maNhanSuCapNhap: req.user?.maNhanSu || maNhanSuCapNhap || record.maNhanSuCapNhap,
            },
            { transaction: t }
        );

        if (Array.isArray(vuViecs)) {
            const vuViecsHienTai = await VuViec.findAll({
                where: { maHoSo },
                transaction: t,
            });

            const idVuViecsTruyenLen = vuViecs.filter((v) => v.id).map((v) => v.id);

            for (const vuViecCu of vuViecsHienTai) {
                if (!idVuViecsTruyenLen.includes(vuViecCu.id)) {
                    await vuViecCu.destroy({ transaction: t });
                }
            }

            for (const vuViec of vuViecs) {
                let ngayXuatBill = null;
                let maNguoiXuatBill = null;
                if (vuViec.xuatBill === true) {
                    ngayXuatBill = new Date();
                    maNguoiXuatBill = maNhanSuCapNhap;
                }

                if (vuViec.id) {
                    await VuViec.update(
                        {
                            tenVuViec: vuViec.tenVuViec,
                            moTa: vuViec.moTa,
                            trangThai: vuViec.trangThai,
                            maHoSo,
                            maDon: id,
                            soDon,
                            idKhachHang,
                            idDoiTac,
                            maQuocGiaVuViec: "KH",
                            ngayTaoVV: new Date(),
                            maNguoiXuLy: vuViec.maNguoiXuLy,
                            clientsRef: record.clientsRef,
                            tenBang: "GCN_NH_CAM",
                            deadline: vuViec.deadline,
                            softDeadline: vuViec.softDeadline,
                            xuatBill: vuViec.xuatBill,
                            ngayXuatBill,
                            maNguoiXuatBill,
                            soTien: vuViec.soTien,
                            loaiTienTe: vuViec.loaiTienTe,
                            isMainCase: vuViec.isMainCase,
                        },
                        { where: { id: vuViec.id }, transaction: t }
                    );
                } else {
                    await VuViec.create(
                        {
                            tenVuViec: vuViec.tenVuViec,
                            moTa: vuViec.moTa,
                            trangThai: vuViec.trangThai,
                            maHoSo,
                            maDon: id,
                            soDon,
                            idKhachHang,
                            idDoiTac,
                            maQuocGiaVuViec: "KH",
                            ngayTaoVV: new Date(),
                            maNguoiXuLy: vuViec.maNguoiXuLy,
                            clientsRef: record.clientsRef,
                            tenBang: "GCN_NH_CAM",
                            deadline: vuViec.deadline,
                            softDeadline: vuViec.softDeadline,
                            xuatBill: vuViec.xuatBill,
                            ngayXuatBill,
                            maNguoiXuatBill,
                            soTien: vuViec.soTien,
                            loaiTienTe: vuViec.loaiTienTe,
                            isMainCase: vuViec.isMainCase,
                        },
                        { transaction: t }
                    );
                }
            }
        }

        if (idGUQ) {
            const guq = await GiayUyQuyen.findByPk(idGUQ, { transaction: t });
            if (guq) {
                const isEmptySoDonGoc =
                    guq.soDonGoc === null ||
                    guq.soDonGoc === undefined ||
                    (typeof guq.soDonGoc === "string" && guq.soDonGoc.trim() === "");
                if (isEmptySoDonGoc && soDon) {
                    await guq.update({ soDonGoc: soDon }, { transaction: t });
                }
            }
        }

        await t.commit();

        const updatedRecord = await GCN_NH_KH.findOne({
            where: { id },
            attributes: { exclude: [] },
            include: [
                { model: NhanHieu, as: "NhanHieu", required: false, attributes: ["tenNhanHieu", "linkAnh"] },
                { model: KhachHangCuoi, as: "KhachHangCuoi", required: false, attributes: ["tenKhachHang", "diaChi"] },
                { model: DoiTac, as: "DoiTac", required: false, attributes: ["tenDoiTac"] },
            ],
        });

        return res.status(200).json({
            message: "Cập nhật văn bằng thành công",
            data: updatedRecord,
        });
    } catch (error) {
        if (t && !t.finished) {
            await t.rollback();
        }
        console.error("❌ Lỗi khi chỉnh sửa GCN_NH_CAM:", error);
        return res.status(500).json({ message: "Lỗi server", error: error.message });
    }
};

export const createGCNFromApplication_CAM = async (req, res) => {
    const transaction = await GCN_NH_KH.sequelize.transaction();
    try {
        const {
            maDonDangKy,
            soBang,
            ngayCapBang,
            ngayHetHanBang,
            hanGiaHan,
            hanGiaHanBang,
            hanNopTuyenThe,
            ngayNopYCTuyenThe,
            loaiTuyenThe,
            ngayGhiNhanTuyenThe,
            ngayCongBo,
            soCongBao,
            hanPhanDoi,
            laVanBangDienTu,
            fileVanBangDienTu,
            maXacThucDienTu,
            thongTinChuKySo,
            trangThaiHieuLucKH,
            maNguoiTiepNhan,
            tinhTrangPhapLy,
            laBangChiDinhNghiepVu,
            tinhTrangAffidavit,
            trangThaiBang,
            quyetDinhSo,
            ghiChu,
            dsNhomSPDV,
            chiTietNhomSPDV,
            mauSacNH,
            anhBang,
            anhBangBase64,
            maNhanSuCapNhap,
        } = req.body || {};

        if (!maDonDangKy || !soBang || String(soBang).trim() === "") {
            await transaction.rollback();
            return res.status(400).json({ message: "Thiếu thông tin bắt buộc: maDonDangKy và soBang!" });
        }

        const cleanSoBang = String(soBang).trim();
        const cleanMaDon = String(maDonDangKy).trim();

        const don = await DonDangKyNhanHieu_KH.findOne({
            where: { maDonDangKy: cleanMaDon },
            transaction,
            lock: transaction.LOCK.UPDATE,
        });

        if (!don) {
            await transaction.rollback();
            return res.status(404).json({ message: "Không tìm thấy đơn đăng ký gốc!" });
        }

        // Kiểm tra 1-1: không cho phép 2 văn bằng KH active cùng trỏ về 1 maDonDangKy
        const existingActiveByDon = await GCN_NH_KH.findOne({
            where: {
                maDonDangKy: cleanMaDon,
                daXoa: { [Op.ne]: true },
                [Op.or]: [{ bangGoc: null }, { bangGoc: 0 }, { bangGoc: false }],
            },
            attributes: ["id", "soBang"],
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
        if (existingActiveByDon) {
            await transaction.rollback();
            return res.status(400).json({
                message: `Đơn đăng ký "${cleanMaDon}" đã được cấp / gắn văn bằng số "${existingActiveByDon.soBang}" (ID: ${existingActiveByDon.id}).`,
            });
        }

        if (don.idGCN_NH) {
            const existingLinkedGCN = await GCN_NH_KH.findOne({
                where: { id: don.idGCN_NH, daXoa: { [Op.ne]: true } },
                attributes: ["id", "soBang"],
                transaction,
            });
            if (existingLinkedGCN) {
                await transaction.rollback();
                return res.status(400).json({
                    message: `Đơn đăng ký "${cleanMaDon}" đã được cấp / gắn văn bằng số "${existingLinkedGCN.soBang}" (ID: ${existingLinkedGCN.id}).`,
                });
            }
        }

        const dupSoBang = await GCN_NH_KH.findOne({
            where: buildActiveSoBangWhere(cleanSoBang),
            transaction,
        });
        if (dupSoBang) {
            await transaction.rollback();
            return res.status(400).json({
                message: `Số bằng "${cleanSoBang}" đã tồn tại trong hệ thống!`,
            });
        }

        const spdvRows = await DonDK_SPDV_KH.findAll({
            where: { maDonDangKy: don.maDonDangKy },
            attributes: ["maSPDV", "danhMucChiTietSPDV"],
            raw: true,
            transaction,
        }).catch(() => []);

        let resolvedDsNhomSPDV = dsNhomSPDV || null;
        if (!resolvedDsNhomSPDV && spdvRows.length > 0) {
            resolvedDsNhomSPDV = spdvRows.map((s) => s.maSPDV).filter(Boolean).join(", ");
        }
        let resolvedChiTietNhomSPDV = chiTietNhomSPDV || null;
        if (!resolvedChiTietNhomSPDV && spdvRows.some((s) => s.danhMucChiTietSPDV)) {
            resolvedChiTietNhomSPDV = spdvRows
                .filter((s) => s.danhMucChiTietSPDV)
                .map((s) => `Nhóm ${s.maSPDV}: ${s.danhMucChiTietSPDV}`)
                .join("\n");
        }

        const effectiveNgayCapBang = ngayCapBang ?? don.ngayCapBang ?? null;
        const computedDates = computeKHDatesForSave({
            ngayNopDon: don.ngayNopDon,
            ngayCapBang: effectiveNgayCapBang,
            ngayHetHanBang: ngayHetHanBang ?? don.ngayHetHanBang,
            hanGiaHan: hanGiaHan ?? hanGiaHanBang,
            ngayCongBo: ngayCongBo || null,
            hanPhanDoi: hanPhanDoi || null,
            hanNopTuyenThe: hanNopTuyenThe || null,
            trangThaiHieuLucKH: trangThaiHieuLucKH || null,
        });

        const thongTinQuyenUuTien = don.coQuyenUuTien
            ? {
                soDonUuTien: don.soDonUuTien || null,
                ngayUuTien: don.ngayUuTien || null,
                maQuocGiaUuTien: don.maQuocGiaUuTien || null,
            }
            : null;

        const newGCN = await GCN_NH_KH.create(
            {
                soBang: cleanSoBang,
                maDonDangKy: don.maDonDangKy,
                soDon: don.soDon || null,
                maHoSo: don.maHoSo || don.maHoSoVuViec || null,
                idKhachHang: don.idKhachHang || null,
                idDoiTac: don.idDoiTac || null,
                idGUQ: don.idGUQ || null,
                daiDienSHTT: don.daiDienSHTT || null,
                diaChiGiaoDichDaiDienKH: don.diaChiGiaoDichDaiDienKH || null,
                tuyenBoLoaiTruBaoHo: don.tuyenBoLoaiTruBaoHo || null,
                thongTinQuyenUuTien,
                clientsRef: don.clientsRef || null,
                maNhanHieu: don.maNhanHieu || null,
                maQuocGia: "KH",
                trangThaiDon: don.trangThaiDon || null,
                ngayNopDon: don.ngayNopDon || null,
                ngayCapBang: effectiveNgayCapBang,
                ngayHetHanBang: computedDates.ngayHetHanBang,
                hanGiaHan: computedDates.hanGiaHan,
                ngayMoGiaHan: computedDates.ngayMoGiaHan,
                hanAnHanGiaHan: computedDates.hanAnHanGiaHan,
                ngayMoNopTuyenThe: computedDates.ngayMoNopTuyenThe,
                hanChotNopTuyenThe: computedDates.hanChotNopTuyenThe,
                hanNopTuyenThe: computedDates.hanNopTuyenThe,
                ngayNopYCTuyenThe: ngayNopYCTuyenThe || null,
                loaiTuyenThe: loaiTuyenThe || null,
                ngayGhiNhanTuyenThe: ngayGhiNhanTuyenThe || null,
                ngayCongBo: ngayCongBo || null,
                soCongBao: soCongBao || null,
                hanPhanDoi: computedDates.hanPhanDoi,
                laVanBangDienTu: resolveLaVanBangDienTuKH(laVanBangDienTu, effectiveNgayCapBang),
                fileVanBangDienTu: fileVanBangDienTu || null,
                maXacThucDienTu: maXacThucDienTu || null,
                thongTinChuKySo: thongTinChuKySo || null,
                trangThaiHieuLucKH: computedDates.trangThaiHieuLucKH,
                quyetDinhSo: quyetDinhSo !== undefined ? cleanOptionalString(quyetDinhSo) : cleanOptionalString(don.quyetDinhSo),
                ghiChu: ghiChu ?? don.ghiChu ?? null,
                dsNhomSPDV: resolvedDsNhomSPDV,
                chiTietNhomSPDV: resolvedChiTietNhomSPDV,
                mauSacNH: mauSacNH || don.mauSacYeuCauBaoHo || null,
                anhBang: anhBang ?? anhBangBase64 ?? null,
                trangThaiBang: trangThaiBang || null,
                maNguoiXuLy1: don.maNguoiXuLy1 || null,
                maNguoiXuLy2: don.maNguoiXuLy2 || null,
                maNguoiTiepNhan: maNguoiTiepNhan ? String(maNguoiTiepNhan).trim() : null,
                tinhTrangPhapLy: tinhTrangPhapLy ? String(tinhTrangPhapLy).trim() : "CON_HIEU_LUC",
                laBangChiDinhNghiepVu: parseBoolFlag(laBangChiDinhNghiepVu, false),
                tinhTrangAffidavit: tinhTrangAffidavit ? String(tinhTrangAffidavit).trim() : "CHUA_DEN_HAN",
                maNhanSuCapNhap: req.user?.maNhanSu || maNhanSuCapNhap || null,
            },
            { transaction }
        );

        await don.update(
            {
                idGCN_NH: newGCN.id,
                trangThaiHoSoKH: "DA_CAP_VAN_BANG_DIEN_TU",
            },
            { transaction }
        );

        await transaction.commit();

        return res.status(201).json({
            message: "Tạo văn bằng Campuchia từ đơn đăng ký thành công!",
            data: newGCN,
        });
    } catch (error) {
        if (transaction && !transaction.finished) {
            await transaction.rollback();
        }
        console.error("❌ Lỗi createGCNFromApplication_CAM:", error);
        return res.status(500).json({ message: error.message });
    }
};

export const deleteGCN_NH_CAM = async (req, res) => {
    const id = req.params?.id || req.body?.id;
    const { maNhanSuCapNhap } = req.body || {};

    if (!id) {
        return res.status(400).json({ message: "Thiếu ID Giấy chứng nhận cần xóa!" });
    }

    const transaction = await GCN_NH_KH.sequelize.transaction();
    try {
        const gcn = await GCN_NH_KH.findOne({
            where: { id, daXoa: { [Op.ne]: true } },
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
        if (!gcn) {
            await transaction.rollback();
            return res.status(404).json({ message: "Không tìm thấy Giấy chứng nhận nhãn hiệu (Campuchia)!" });
        }

        await gcn.update(
            {
                daXoa: true,
                maNhanSuCapNhap: req.user?.maNhanSu || maNhanSuCapNhap || gcn.maNhanSuCapNhap,
            },
            { transaction }
        );

        await transaction.commit();

        return res.status(200).json({
            message: "Xóa Giấy chứng nhận nhãn hiệu (Campuchia) thành công!",
            data: { id: gcn.id, soBang: gcn.soBang },
        });
    } catch (error) {
        if (transaction && !transaction.finished) {
            await transaction.rollback();
        }
        console.error("❌ Lỗi xóa GCN_NH_CAM:", error);
        return res.status(500).json({
            message: "Đã xảy ra lỗi khi xóa Giấy chứng nhận nhãn hiệu (Campuchia)!",
            error: error.message,
        });
    }
};
