import { Op } from "sequelize";
import { DoiTac } from "../models/doiTacModel.js";
import { QuocGia } from "../models/quocGiaModel.js";
import { sendGenericNotification } from "../utils/notificationHelper.js";
import { Sequelize } from "sequelize";
import { GCN_NH } from "../models/GCN_NHModel.js";
import { NhanHieu } from "../models/nhanHieuModel.js";
import { KhachHangCuoi } from "../models/khanhHangCuoiModel.js";
import { GCN_NH_KH } from "../models/GCN_NH_KHModel.js";
import { VuViec } from "../models/vuViecModel.js";
import { GiayUyQuyen } from "../models/GiayUyQuyenModel.js";
import { DonDangKy } from "../models/donDangKyModel.js";
import { DonDangKyNhanHieu_KH } from "../models/KH/donDangKyNhanHieu_KHModel.js";
import { DonDK_SPDV } from "../models/donDK_SPDVMolel.js";
import { DonDK_SPDV_KH } from "../models/KH/donDK_SPDVModel_KHModel.js";
import { NhanSu } from "../models/nhanSuModel.js";
import { NhanSu_VuViec } from "../models/nhanSu_VuViecModel.js";
import { Affidavit } from "../models/affidavitModel.js";
import { DonSuaDoiGCN_NH_VN } from "../models/VN_SuaDoi_NH/donSuaDoiGCN_NH_VNModel.js";
import { DonGiaHan_NH_VN } from "../models/VN_GiaHan_NH/donGiaHanNH_VNModel.js";
import { DonCQSH_GCN_VN } from "../models/VN_ChuyenQuyenSH/donCQSH_GCN_VNModel.js";
import { DonCapLaiGCN_NH_VN } from "../models/VN_CapLai_NH/donCapLaiGCN_NH_VNModel.js";
import { DaiDienSHTT } from "../models/daiDienSHTTModel.js";
import { buildGCNInheritedPayloadFromDon, resolveDaiDienSHTT } from "../utils/vnTrademarkHelper.js";
import {
    getGCNLineageGraph,
    expandGCNFamilyIds,
    clusterGCNIdsByFamily,
    buildGCNLineageMetadataMap,
    getGCNPendingBienDongMap,
} from "../utils/lineageHelper.js";
import {
    resolveGCNDatesForSave,
    resolveNgayHetHanBangForRead,
    resolveHanGiaHanForRead,
    resolveHanNopTuyenTheForSave,
} from "../utils/gcnDateHelper.js";

const todayVN = () => new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);

const addDaysToDate = (dateStr, days) => {
    const d = new Date(`${dateStr}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
};

const parseBoolFlag = (val, defaultVal = false) => {
    if (val === undefined || val === null || val === "") return defaultVal;
    return val === true || val === "true" || val === 1 || val === "1";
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

const applyGCNCommonFilters = ({
    whereCondition,
    body = {},
    allowedDateFields = [],
    isCam = false,
}) => {
    const filterCond = body.filterCondition || {};
    const maNguoiTiepNhan = body.maNguoiTiepNhan ?? filterCond.maNguoiTiepNhan;
    const tinhTrangPhapLy = body.tinhTrangPhapLy ?? filterCond.tinhTrangPhapLy;
    const laBangChiDinhNghiepVu = body.laBangChiDinhNghiepVu ?? filterCond.laBangChiDinhNghiepVu;
    const tinhTrangAffidavit = body.tinhTrangAffidavit ?? filterCond.tinhTrangAffidavit;
    const deadlineFilter = body.deadlineFilter ?? filterCond.deadlineFilter;
    const selectedDateField = body.selectedDateField ?? body.selectedField ?? filterCond.selectedDateField ?? filterCond.selectedField;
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
    if (isCam && tinhTrangAffidavit) {
        whereCondition.tinhTrangAffidavit = String(tinhTrangAffidavit).trim();
    }

    if (deadlineFilter) {
        const today = todayVN();
        const in180Days = addDaysToDate(today, 180);
        if (deadlineFilter === "SAP_HET_HAN_GIA_HAN") {
            whereCondition.hanGiaHan = { [Op.between]: [today, in180Days] };
        } else if (deadlineFilter === "DA_HET_HAN") {
            whereCondition.ngayHetHanBang = { [Op.lt]: today };
        } else if (isCam && deadlineFilter === "SAP_DEN_HAN_AFFIDAVIT") {
            whereCondition.hanNopTuyenThe = { [Op.between]: [today, in180Days] };
        } else if (isCam && deadlineFilter === "QUA_HAN_AFFIDAVIT") {
            whereCondition.hanNopTuyenThe = { [Op.lt]: today };
        }
    }

    if (selectedDateField && allowedDateFields.includes(selectedDateField) && (fromDate || toDate)) {
        if (fromDate && toDate) {
            whereCondition[selectedDateField] = { [Op.between]: [fromDate, toDate] };
        } else if (fromDate) {
            whereCondition[selectedDateField] = { [Op.gte]: fromDate };
        } else if (toDate) {
            whereCondition[selectedDateField] = { [Op.lte]: toDate };
        }
    }
};

// Helper for token-based case-insensitive multi-word search
const buildTokensSearchCondition = (value, fieldName) => {
    if (!value) return undefined;
    const tokens = String(value).trim().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return undefined;
    if (tokens.length === 1) return { [fieldName]: { [Op.like]: `%${tokens[0]}%` } };
    return {
        [Op.and]: tokens.map(tok => ({ [fieldName]: { [Op.like]: `%${tok}%` } }))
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
        tokens.forEach(tok => {
            whereCondition[Op.and].push({
                [Op.or]: [
                    { soBang: { [Op.like]: `%${tok}%` } },
                    { soDon: { [Op.like]: `%${tok}%` } },
                    { maHoSo: { [Op.like]: `%${tok}%` } },
                ]
            });
        });
    }
};

// Helper resolve maHoSo if missing or equal to soBang
const resolveMaHoSoForGCNList = async (items, isCam = false) => {
    const needLookup = items.filter(g => (!g.maHoSo || g.maHoSo === g.soBang) && (g.maDonDangKy || g.soDon));
    const donMapByMaDon = new Map();
    const donMapBySoDon = new Map();

    if (needLookup.length > 0) {
        const maDonList = [...new Set(needLookup.map(g => g.maDonDangKy).filter(Boolean))];
        const soDonList = [...new Set(needLookup.map(g => g.soDon).filter(Boolean))];
        const orConditions = [];
        if (maDonList.length) orConditions.push({ maDonDangKy: { [Op.in]: maDonList } });
        if (soDonList.length) orConditions.push({ soDon: { [Op.in]: soDonList } });

        if (orConditions.length > 0) {
            const Model = isCam ? DonDangKyNhanHieu_KH : DonDangKy;
            const dons = await Model.findAll({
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

export const getGCN_NHs = async (req, res) => {
    try {
        const body = req.body || {};
        const {
            soBang,
            searchText,
            soDon,
            maHoSo,
            loaiBang,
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

        const effectiveSearch = soBang || searchText || soDon || maHoSo;
        const whereCondition = {};
        applySoBangSearch(whereCondition, effectiveSearch);
        // KHÔNG lọc bỏ bangGoc = 1 để trả về cả bằng gốc đã đóng băng cho FE làm mờ theo phả hệ
        whereCondition.daXoa = { [Op.ne]: true };
        if (loaiBang) {
            whereCondition.loaiBang = Number(loaiBang);
        }
        applyGCNCommonFilters({
            whereCondition,
            body,
            allowedDateFields: ["ngayCapBang", "ngayHetHanBang", "hanGiaHan", "ngayNopDon"],
            isCam: false,
        });

        const filterIncludes = [];
        if (brandName) {
            filterIncludes.push({
                model: NhanHieu,
                as: "NhanHieu",
                attributes: [],
                required: true,
                where: buildTokensSearchCondition(brandName, "tenNhanHieu"),
            });
        }
        if (customerName) {
            filterIncludes.push({
                model: KhachHangCuoi,
                as: "KhachHangCuoi",
                attributes: [],
                required: true,
                where: buildTokensSearchCondition(customerName, "tenKhachHang"),
            });
        }
        if (partnerName) {
            filterIncludes.push({
                model: DoiTac,
                as: "DoiTac",
                attributes: [],
                required: true,
                where: buildTokensSearchCondition(partnerName, "tenDoiTac"),
            });
        }

        const matchedRows = await GCN_NH.findAll({
            attributes: ["id", "bangGoc", "updatedAt", "createdAt"],
            where: whereCondition,
            include: filterIncludes,
            order: [
                [Sequelize.literal("CASE WHEN COALESCE(`GCN_NH`.`bangGoc`, 0) = 1 THEN 1 ELSE 0 END"), "ASC"],
                ["updatedAt", "DESC"],
                ["createdAt", "DESC"],
            ],
            subQuery: false,
            raw: true,
        });

        const matchedIds = [...new Set(matchedRows.map((r) => Number(r.id)).filter(Boolean))];
        if (!matchedIds.length) {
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

        const orderMetaMap = new Map();
        for (const r of matchedRows) {
            const idNum = Number(r.id);
            if (idNum && !orderMetaMap.has(idNum)) {
                orderMetaMap.set(idNum, {
                    bangGoc: r.bangGoc,
                    updatedAt: r.updatedAt,
                    createdAt: r.createdAt,
                });
            }
        }

        // Mở rộng & gom cụm theo Phả hệ (Bằng cha <-> Bằng con)
        const graph = await getGCNLineageGraph(GCN_NH);
        const isSearchingFamily = Boolean(effectiveSearch || customerName || partnerName || brandName);

        let targetIds = matchedIds;
        if (isSearchingFamily && !loaiBang) {
            const expandedSet = expandGCNFamilyIds(matchedIds, graph);
            const extraIds = [...expandedSet].filter((id) => !matchedIds.includes(id));
            if (extraIds.length > 0) {
                const extraRows = await GCN_NH.findAll({
                    attributes: ["id", "bangGoc", "updatedAt", "createdAt"],
                    where: { id: { [Op.in]: extraIds }, daXoa: { [Op.ne]: true } },
                    raw: true,
                }).catch(() => []);
                for (const r of extraRows) {
                    const idNum = Number(r.id);
                    if (idNum && !orderMetaMap.has(idNum)) {
                        orderMetaMap.set(idNum, {
                            bangGoc: r.bangGoc,
                            updatedAt: r.updatedAt,
                            createdAt: r.createdAt,
                        });
                    }
                }
            }
            targetIds = [...matchedIds, ...extraIds.filter((id) => orderMetaMap.has(id))];
        }

        const clusteredIds = clusterGCNIdsByFamily(targetIds, graph, orderMetaMap);
        const totalItems = clusteredIds.length;
        const pagedIds = clusteredIds.slice(offset, offset + safePageSize);

        if (!pagedIds.length) {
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

        const gcnUnordered = await GCN_NH.findAll({
            where: {
                id: { [Op.in]: pagedIds },
                daXoa: { [Op.ne]: true },
            },
            attributes: [
                "id",
                "soBang",
                "soDon",
                "maHoSo",
                "maDonDangKy",
                "ngayNopDon",
                "ngayCapBang",
                "ghiChu",
                "dsNhomSPDV",
                "hanGiaHan",
                "ngayHetHanBang",
                "clientsRef",
                "loaiBang",
                "bangGoc",
                "idGCN_NH_Goc",
                "trangThaiBang",
                "maNguoiTiepNhan",
                "tinhTrangPhapLy",
                "laBangChiDinhNghiepVu",
            ],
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
                    attributes: ["tenKhachHang", "maKhachHang"],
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
            ],
        });

        const gcnById = new Map(gcnUnordered.map((g) => [Number(g.id), g]));
        const GCN_NHs = pagedIds.map((id) => gcnById.get(Number(id))).filter(Boolean);

        const [
            { donMapByMaDon, donMapBySoDon },
            lineageMap,
            pendingMap,
        ] = await Promise.all([
            resolveMaHoSoForGCNList(GCN_NHs, false),
            buildGCNLineageMetadataMap(pagedIds, GCN_NH, graph),
            getGCNPendingBienDongMap(pagedIds),
        ]);

        const result = GCN_NHs.map((gcn_nh) => {
            let actualMaHoSo = gcn_nh.maHoSo;
            if (!actualMaHoSo || actualMaHoSo === gcn_nh.soBang) {
                actualMaHoSo =
                    (gcn_nh.maDonDangKy && donMapByMaDon.get(gcn_nh.maDonDangKy)) ||
                    (gcn_nh.soDon && donMapBySoDon.get(gcn_nh.soDon)) ||
                    gcn_nh.maHoSo ||
                    "";
            }

            const meta = lineageMap.get(Number(gcn_nh.id)) || {};
            const bienDong = pendingMap.get(Number(gcn_nh.id)) || {
                dangSuaDoi: false,
                dangChuyenQuyen: false,
                trangThaiBienDong: null,
                dsBienDongChoDuyet: [],
            };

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
                hanGiaHan: resolveHanGiaHanForRead(gcn_nh.hanGiaHan, gcn_nh.ngayNopDon),
                ngayHetHanBang: resolveNgayHetHanBangForRead(gcn_nh.ngayHetHanBang, gcn_nh.ngayNopDon),
                loaiBang: gcn_nh.loaiBang,
                bangGoc: gcn_nh.bangGoc ? 1 : 0,
                trangThaiBang: gcn_nh.trangThaiBang || null,
                maNguoiTiepNhan: gcn_nh.maNguoiTiepNhan || null,
                tenNguoiTiepNhan: gcn_nh.nguoiTiepNhan?.hoTen || null,
                tinhTrangPhapLy: gcn_nh.tinhTrangPhapLy || "CON_HIEU_LUC",
                laBangChiDinhNghiepVu: Boolean(gcn_nh.laBangChiDinhNghiepVu),
                idGCN_NH_Goc: meta.idGCN_NH_Goc || gcn_nh.idGCN_NH_Goc || null,
                soBangGoc: meta.soBangGoc || null,
                soDonGoc: meta.soDonGoc || null,
                ngayCapBangGoc: meta.ngayCapBangGoc || null,
                ngayNopDonGoc: meta.ngayNopDonGoc || null,
                loaiBienDongGoc: meta.loaiBienDongGoc || null,
                capDoGiaPha: meta.capDoGiaPha || 0,
                idGCN_GocBanDau: meta.idGCN_GocBanDau || gcn_nh.id,
                gcnCha: meta.gcnCha || null,
                dangSuaDoi: bienDong.dangSuaDoi,
                dangChuyenQuyen: bienDong.dangChuyenQuyen,
                trangThaiBienDong: bienDong.trangThaiBienDong,
                dsBienDongChoDuyet: bienDong.dsBienDongChoDuyet,
            };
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
        res.status(500).json({ message: error.message });
    }
};

export const getGCN_NHs_SD = async (req, res) => {
    try {
        const { soBang, searchText, pageIndex = 1, pageSize = 20, customerName, partnerName, brandName } = req.body || {};
        const safePageIndex = Math.max(Number(pageIndex) || 1, 1);
        const safePageSize = Math.min(Math.max(Number(pageSize) || 20, 1), 5000);
        const offset = (safePageIndex - 1) * safePageSize;

        const whereCondition = { loaiBang: 2, daXoa: { [Op.ne]: true } };
        applySoBangSearch(whereCondition, soBang || searchText);

        const GCN_NHs_Include = [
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
        ];

        const { count: totalItems, rows: GCN_NHs } = await GCN_NH.findAndCountAll({
            where: whereCondition,
            distinct: true,
            col: "id",
            attributes: [
                "id",
                "soBang",
                "soDon",
                "maHoSo",
                "maDonDangKy",
                "ngayNopDon",
                "ngayCapBang",
                "ghiChu",
                "dsNhomSPDV",
                "hanGiaHan",
                "ngayHetHanBang",
                "clientsRef",
                "loaiBang",
                "bangGoc",
                "idGCN_NH_Goc",
                "trangThaiBang",
                "maNguoiTiepNhan",
                "tinhTrangPhapLy",
                "laBangChiDinhNghiepVu",
            ],
            include: GCN_NHs_Include,
            limit: safePageSize,
            offset: offset,
            order: [
                [Sequelize.literal("CASE WHEN COALESCE(`GCN_NH`.`bangGoc`, 0) = 1 THEN 1 ELSE 0 END"), "ASC"],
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

        const ids = GCN_NHs.map((g) => Number(g.id));
        const graph = await getGCNLineageGraph(GCN_NH);
        const [
            { donMapByMaDon, donMapBySoDon },
            lineageMap,
            pendingMap,
        ] = await Promise.all([
            resolveMaHoSoForGCNList(GCN_NHs, false),
            buildGCNLineageMetadataMap(ids, GCN_NH, graph),
            getGCNPendingBienDongMap(ids),
        ]);

        const result = GCN_NHs.map((gcn_nh) => {
            let actualMaHoSo = gcn_nh.maHoSo;
            if (!actualMaHoSo || actualMaHoSo === gcn_nh.soBang) {
                actualMaHoSo =
                    (gcn_nh.maDonDangKy && donMapByMaDon.get(gcn_nh.maDonDangKy)) ||
                    (gcn_nh.soDon && donMapBySoDon.get(gcn_nh.soDon)) ||
                    gcn_nh.maHoSo ||
                    "";
            }
            const meta = lineageMap.get(Number(gcn_nh.id)) || {};
            const bienDong = pendingMap.get(Number(gcn_nh.id)) || {
                dangSuaDoi: false,
                dangChuyenQuyen: false,
                trangThaiBienDong: null,
                dsBienDongChoDuyet: [],
            };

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
                hanGiaHan: resolveHanGiaHanForRead(gcn_nh.hanGiaHan, gcn_nh.ngayNopDon),
                ngayHetHanBang: resolveNgayHetHanBangForRead(gcn_nh.ngayHetHanBang, gcn_nh.ngayNopDon),
                loaiBang: gcn_nh.loaiBang,
                bangGoc: gcn_nh.bangGoc ? 1 : 0,
                trangThaiBang: gcn_nh.trangThaiBang || null,
                maNguoiTiepNhan: gcn_nh.maNguoiTiepNhan || null,
                tenNguoiTiepNhan: gcn_nh.nguoiTiepNhan?.hoTen || null,
                tinhTrangPhapLy: gcn_nh.tinhTrangPhapLy || "CON_HIEU_LUC",
                laBangChiDinhNghiepVu: Boolean(gcn_nh.laBangChiDinhNghiepVu),
                idGCN_NH_Goc: meta.idGCN_NH_Goc || gcn_nh.idGCN_NH_Goc || null,
                soBangGoc: meta.soBangGoc || null,
                soDonGoc: meta.soDonGoc || null,
                ngayCapBangGoc: meta.ngayCapBangGoc || null,
                ngayNopDonGoc: meta.ngayNopDonGoc || null,
                gcnCha: meta.gcnCha || null,
                dangSuaDoi: bienDong.dangSuaDoi,
                dangChuyenQuyen: bienDong.dangChuyenQuyen,
                trangThaiBienDong: bienDong.trangThaiBienDong,
                dsBienDongChoDuyet: bienDong.dsBienDongChoDuyet,
            };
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
        res.status(500).json({ message: error.message });
    }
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
        applyGCNCommonFilters({
            whereCondition,
            body,
            allowedDateFields: ["ngayCapBang", "ngayHetHanBang", "hanGiaHan", "ngayNopDon", "hanNopTuyenThe"],
            isCam: true,
        });

        const { count: totalItems, rows: GCN_NHs } = await GCN_NH_KH.findAndCountAll({
            where: whereCondition,
            distinct: true,
            col: "id",
            attributes: [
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
                "ngayNopYCTuyenThe",
                "loaiTuyenThe",
                "ngayGhiNhanTuyenThe",
                "trangThaiBang",
                "hanGiaHan",
                "ngayHetHanBang",
                "clientsRef",
                "maNguoiTiepNhan",
                "tinhTrangPhapLy",
                "laBangChiDinhNghiepVu",
                "tinhTrangAffidavit",
            ],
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
            offset: offset,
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

        const { donMapByMaDon, donMapBySoDon } = await resolveMaHoSoForGCNList(GCN_NHs, true);

        const result = GCN_NHs.map(gcn_nh => {
            let actualMaHoSo = gcn_nh.maHoSo;
            if (!actualMaHoSo || actualMaHoSo === gcn_nh.soBang) {
                actualMaHoSo = (gcn_nh.maDonDangKy && donMapByMaDon.get(gcn_nh.maDonDangKy))
                    || (gcn_nh.soDon && donMapBySoDon.get(gcn_nh.soDon))
                    || gcn_nh.maHoSo
                    || "";
            }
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
                hanNopTuyenThe: gcn_nh.hanNopTuyenThe,
                ngayNopYCTuyenThe: gcn_nh.ngayNopYCTuyenThe || null,
                loaiTuyenThe: gcn_nh.loaiTuyenThe || null,
                ngayGhiNhanTuyenThe: gcn_nh.ngayGhiNhanTuyenThe || null,
                hanGiaHan: resolveHanGiaHanForRead(gcn_nh.hanGiaHan, gcn_nh.ngayNopDon),
                ngayHetHanBang: resolveNgayHetHanBangForRead(gcn_nh.ngayHetHanBang, gcn_nh.ngayNopDon),
                maNguoiTiepNhan: gcn_nh.maNguoiTiepNhan || null,
                tenNguoiTiepNhan: gcn_nh.nguoiTiepNhan?.hoTen || null,
                tinhTrangPhapLy: gcn_nh.tinhTrangPhapLy || "CON_HIEU_LUC",
                laBangChiDinhNghiepVu: Boolean(gcn_nh.laBangChiDinhNghiepVu),
                tinhTrangAffidavit: gcn_nh.tinhTrangAffidavit || null,
            };
        });

        res.status(200).json({
            data: result,
            pagination: {
                totalItems,
                totalPages: Math.ceil(totalItems / safePageSize),
                pageIndex: safePageIndex,
                pageSize: safePageSize
            }
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

export const getGCN_NHsCAM_SD = async (req, res) => {
    try {
        const { soBang, searchText, pageIndex = 1, pageSize = 20, customerName, partnerName, brandName } = req.body || {};
        const safePageIndex = Math.max(Number(pageIndex) || 1, 1);
        const safePageSize = Math.min(Math.max(Number(pageSize) || 20, 1), 5000);
        const offset = (safePageIndex - 1) * safePageSize;

        const whereCondition = {
            loaiBang: 2,
            daXoa: { [Op.ne]: true },
            bangGoc: { [Op.ne]: 1 },
        };
        applySoBangSearch(whereCondition, soBang || searchText);

        const { count: totalItems, rows: GCN_NHs } = await GCN_NH_KH.findAndCountAll({
            where: whereCondition,
            distinct: true,
            col: "id",
            attributes: [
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
                "ngayNopYCTuyenThe",
                "loaiTuyenThe",
                "ngayGhiNhanTuyenThe",
                "trangThaiBang",
                "hanGiaHan",
                "ngayHetHanBang",
                "clientsRef",
                "maNguoiTiepNhan",
                "tinhTrangPhapLy",
                "laBangChiDinhNghiepVu",
                "tinhTrangAffidavit",
            ],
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
            offset: offset,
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

        const { donMapByMaDon, donMapBySoDon } = await resolveMaHoSoForGCNList(GCN_NHs, true);

        const result = GCN_NHs.map(gcn_nh => {
            let actualMaHoSo = gcn_nh.maHoSo;
            if (!actualMaHoSo || actualMaHoSo === gcn_nh.soBang) {
                actualMaHoSo = (gcn_nh.maDonDangKy && donMapByMaDon.get(gcn_nh.maDonDangKy))
                    || (gcn_nh.soDon && donMapBySoDon.get(gcn_nh.soDon))
                    || gcn_nh.maHoSo
                    || "";
            }
            return {
                id: gcn_nh.id,
                soBang: gcn_nh.soBang,
                soDon: gcn_nh.soDon,
                maHoSo: actualMaHoSo,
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
                hanNopTuyenThe: gcn_nh.hanNopTuyenThe,
                ngayNopYCTuyenThe: gcn_nh.ngayNopYCTuyenThe || null,
                loaiTuyenThe: gcn_nh.loaiTuyenThe || null,
                ngayGhiNhanTuyenThe: gcn_nh.ngayGhiNhanTuyenThe || null,
                hanGiaHan: resolveHanGiaHanForRead(gcn_nh.hanGiaHan, gcn_nh.ngayNopDon),
                ngayHetHanBang: resolveNgayHetHanBangForRead(gcn_nh.ngayHetHanBang, gcn_nh.ngayNopDon),
                maNguoiTiepNhan: gcn_nh.maNguoiTiepNhan || null,
                tenNguoiTiepNhan: gcn_nh.nguoiTiepNhan?.hoTen || null,
                tinhTrangPhapLy: gcn_nh.tinhTrangPhapLy || "CON_HIEU_LUC",
                laBangChiDinhNghiepVu: Boolean(gcn_nh.laBangChiDinhNghiepVu),
                tinhTrangAffidavit: gcn_nh.tinhTrangAffidavit || null,
            };
        });

        res.status(200).json({
            data: result,
            pagination: {
                totalItems,
                totalPages: Math.ceil(totalItems / safePageSize),
                pageIndex: safePageIndex,
                pageSize: safePageSize
            }
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

export const getGCN_NHDetail = async (req, res) => {
    try {
        const id = req.params?.id || req.body?.id || req.query?.id;
        if (!id) {
            return res.status(400).json({ message: "Thiếu ID Giấy chứng nhận!" });
        }

        const gcn_nh = await GCN_NH.findOne({
            where: { id, daXoa: { [Op.ne]: true } },
            attributes: [
                "id",
                "soBang",
                "soDon",
                "maHoSo",
                "maDonDangKy",
                "ngayNopDon",
                "ngayCapBang",
                "ghiChu",
                "dsNhomSPDV",
                "chiTietNhomSPDV",
                "mauSacNH",
                "anhBang",
                "hanGiaHan",
                "idKhachHang",
                "idDoiTac",
                "idGUQ",
                "idDaiDienSHTT",
                "daiDienSHTT",
                "maQuocGia",
                "quyetDinhSo",
                "maNhanHieu",
                "ngayHetHanBang",
                "clientsRef",
                "loaiBang",
                "bangGoc",
                "idGCN_NH_Goc",
                "trangThaiBang",
                "maNguoiTiepNhan",
                "tinhTrangPhapLy",
                "laBangChiDinhNghiepVu",
                "maNhanSuCapNhap",
                "soCongBao",
                "ngayCongBo",
                "ngayQuyetDinhCapBang",
                "kenhNopDon",
                "soDangKyQuocTe",
                "loaiNhanHieu",
                "moTaNhanHieu",
                "tuyenBoLoaiTruBaoHo",
                "maPhanLoaiVienna",
                "thongTinQuyenUuTien",
            ],
            include: [
                {
                    model: NhanHieu,
                    as: "NhanHieu",
                    required: false,
                    attributes: ["tenNhanHieu", "phanChuNhanHieu", "laNhanHinhThuanTuy", "linkAnh"],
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
                {
                    model: DaiDienSHTT,
                    as: "daiDienSHTTInfo",
                    required: false,
                    attributes: ["id", "maSoDaiDien", "tenDaiDien", "diaChi", "sdt", "email", "maQuocGia", "laMacDinh"],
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
                don = await DonDangKy.findOne({
                    where: { maDonDangKy: gcn_nh.maDonDangKy },
                    attributes: ["maHoSo", "maHoSoVuViec"],
                });
            }
            if (!don && gcn_nh.soDon) {
                don = await DonDangKy.findOne({
                    where: { soDon: gcn_nh.soDon },
                    attributes: ["maHoSo", "maHoSoVuViec"],
                });
            }
            if (don && (don.maHoSo || don.maHoSoVuViec)) {
                actualMaHoSo = don.maHoSo || don.maHoSoVuViec;
                gcn_nh.update({ maHoSo: actualMaHoSo }).catch(console.error);
            }
        }

        // ✅ Lấy danh sách vụ việc theo maHoSo hoặc liên kết maDon / soDon
        const vuViecWhere = [];
        if (actualMaHoSo) {
            vuViecWhere.push({ maHoSo: actualMaHoSo });
        }
        if (gcn_nh.id) {
            vuViecWhere.push({ maDon: String(gcn_nh.id), tenBang: "GCN_NH_VN" });
            vuViecWhere.push({ maDon: gcn_nh.id, tenBang: "GCN_NH_VN" });
        }
        if (gcn_nh.soDon) {
            vuViecWhere.push({ soDon: gcn_nh.soDon });
        }

        const vuViecs = vuViecWhere.length > 0 ? await VuViec.findAll({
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
        }) : [];

        const uniqueVuViecs = Array.from(new Map(vuViecs.map(v => [v.id, v.toJSON()])).values());

        // ====== Lấy thông tin phả hệ & trạng thái biến động của GCN ======
        const graph = await getGCNLineageGraph(GCN_NH);
        const [
            lineageMap,
            pendingMap,
            dsDonGiaHan,
            dsToKhaiSuaDoiGCN,
            dsToKhaiChuyenQuyenGCN,
            dsDonCapLaiGCN,
            dsGCNCon,
        ] = await Promise.all([
            buildGCNLineageMetadataMap([Number(gcn_nh.id)], GCN_NH, graph),
            getGCNPendingBienDongMap([Number(gcn_nh.id)]),
            DonGiaHan_NH_VN.findAll({
                where: { idGCN_NH: gcn_nh.id },
                attributes: { exclude: ["duLieuToKhai"] },
                order: [["lanGiaHan", "DESC"], ["id", "DESC"]],
            }),
            DonSuaDoiGCN_NH_VN.findAll({
                where: {
                    [Op.or]: [
                        { idGCN_NH_Goc: gcn_nh.id },
                        { idGCN_NH: gcn_nh.id },
                    ],
                },
                attributes: { exclude: ["duLieuThayDoi"] },
                order: [["id", "DESC"]],
            }),
            DonCQSH_GCN_VN.findAll({
                where: {
                    [Op.or]: [
                        { idGCN_NH_Goc: gcn_nh.id },
                        { idGCN_NH: gcn_nh.id },
                    ],
                },
                attributes: { exclude: ["duLieuThayDoi"] },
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
            DonCapLaiGCN_NH_VN.findAll({
                where: { idGCN_NH: gcn_nh.id },
                attributes: { exclude: ["anhBangCapLai", "duLieuToKhai"] },
                order: [["lanCapLai", "DESC"], ["id", "DESC"]],
            }),
            GCN_NH.findAll({
                where: { idGCN_NH_Goc: gcn_nh.id, daXoa: { [Op.ne]: true } },
                attributes: { exclude: ["anhBang"] },
                include: [
                    { model: KhachHangCuoi, as: "KhachHangCuoi", required: false, attributes: ["id", "tenKhachHang", "maKhachHang"] },
                    { model: NhanHieu, as: "NhanHieu", required: false, attributes: ["maNhanHieu", "tenNhanHieu"] },
                ],
                order: [["id", "ASC"]],
            }),
        ]);

        const meta = lineageMap.get(Number(gcn_nh.id)) || {};
        const bienDong = pendingMap.get(Number(gcn_nh.id)) || {
            dangSuaDoi: false,
            dangChuyenQuyen: false,
            trangThaiBienDong: null,
            dsBienDongChoDuyet: [],
        };

        const donSuaDoiGCN = dsToKhaiSuaDoiGCN.length > 0 ? dsToKhaiSuaDoiGCN[0].toJSON() : null;
        const donCQSH_GCN = dsToKhaiChuyenQuyenGCN.length > 0 ? dsToKhaiChuyenQuyenGCN[0].toJSON() : null;

        // ✅ Kết quả trả về gộp cả vụ việc & phả hệ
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
            hanGiaHan: resolveHanGiaHanForRead(gcn_nh.hanGiaHan, gcn_nh.ngayNopDon),
            idKhachHang: gcn_nh.idKhachHang,
            idDoiTac: gcn_nh.idDoiTac,
            idGUQ: gcn_nh.idGUQ,
            giayUyQuyen: gcn_nh.GiayUyQuyen || null,
            idDaiDienSHTT: gcn_nh.idDaiDienSHTT || null,
            daiDienSHTTInfo: gcn_nh.daiDienSHTTInfo || null,
            daiDienSHTT: gcn_nh.daiDienSHTTInfo?.tenDaiDien || gcn_nh.daiDienSHTT || null,
            maNhanHieu: gcn_nh.maNhanHieu,
            maQuocGia: gcn_nh.maQuocGia,
            quyetDinhSo: gcn_nh.quyetDinhSo,
            soCongBao: gcn_nh.soCongBao || null,
            ngayCongBo: gcn_nh.ngayCongBo || null,
            ngayQuyetDinhCapBang: gcn_nh.ngayQuyetDinhCapBang || null,
            kenhNopDon: gcn_nh.kenhNopDon || "QUOC_GIA",
            soDangKyQuocTe: gcn_nh.soDangKyQuocTe || null,
            loaiNhanHieu: gcn_nh.loaiNhanHieu || null,
            moTaNhanHieu: gcn_nh.moTaNhanHieu || null,
            tuyenBoLoaiTruBaoHo: gcn_nh.tuyenBoLoaiTruBaoHo || null,
            maPhanLoaiVienna: gcn_nh.maPhanLoaiVienna || null,
            thongTinQuyenUuTien: gcn_nh.thongTinQuyenUuTien || null,
            ngayHetHanBang: resolveNgayHetHanBangForRead(gcn_nh.ngayHetHanBang, gcn_nh.ngayNopDon),
            loaiBang: gcn_nh.loaiBang,
            bangGoc: gcn_nh.bangGoc ? 1 : 0,
            trangThaiBang: gcn_nh.trangThaiBang || null,
            maNguoiTiepNhan: gcn_nh.maNguoiTiepNhan || null,
            nguoiTiepNhan: gcn_nh.nguoiTiepNhan || null,
            tenNguoiTiepNhan: gcn_nh.nguoiTiepNhan?.hoTen || null,
            tinhTrangPhapLy: gcn_nh.tinhTrangPhapLy || "CON_HIEU_LUC",
            laBangChiDinhNghiepVu: Boolean(gcn_nh.laBangChiDinhNghiepVu),
            idGCN_NH_Goc: meta.idGCN_NH_Goc || gcn_nh.idGCN_NH_Goc || null,
            soBangGoc: meta.soBangGoc || null,
            soDonGoc: meta.soDonGoc || null,
            ngayCapBangGoc: meta.ngayCapBangGoc || null,
            ngayNopDonGoc: meta.ngayNopDonGoc || null,
            loaiBienDongGoc: meta.loaiBienDongGoc || null,
            capDoGiaPha: meta.capDoGiaPha || 0,
            idGCN_GocBanDau: meta.idGCN_GocBanDau || gcn_nh.id,
            gcnCha: meta.gcnCha || null,
            dangSuaDoi: bienDong.dangSuaDoi,
            dangChuyenQuyen: bienDong.dangChuyenQuyen,
            trangThaiBienDong: bienDong.trangThaiBienDong,
            dsBienDongChoDuyet: bienDong.dsBienDongChoDuyet,
            donSuaDoiGCN,
            donCQSH_GCN,
            dsDonGiaHan: dsDonGiaHan.map((d) => d.toJSON()),
            dsToKhaiSuaDoiGCN: dsToKhaiSuaDoiGCN.map((d) => d.toJSON()),
            dsToKhaiChuyenQuyenGCN: dsToKhaiChuyenQuyenGCN.map((d) => d.toJSON()),
            dsDonCapLaiGCN: dsDonCapLaiGCN.map((d) => d.toJSON()),
            dsGCNCon: dsGCNCon.map((c) => c.toJSON()),
            vuViecs: uniqueVuViecs,
        };

        res.status(200).json(result);
    } catch (error) {
        console.error("Lỗi getGCN_NHDetail:", error);
        res.status(500).json({ message: error.message });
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
            attributes: [
                "id",
                "soBang",
                "soDon",
                "maHoSo",
                "maDonDangKy",
                "ngayNopDon",
                "ngayCapBang",
                "ghiChu",
                "dsNhomSPDV",
                "chiTietNhomSPDV",
                "mauSacNH",
                "anhBang",
                "hanGiaHan",
                "hanNopTuyenThe",
                "ngayNopYCTuyenThe",
                "loaiTuyenThe",
                "ngayGhiNhanTuyenThe",
                "idKhachHang",
                "idDoiTac",
                "idGUQ",
                "daiDienSHTT",
                "maQuocGia",
                "quyetDinhSo",
                "maNhanHieu",
                "ngayHetHanBang",
                "clientsRef",
                "loaiBang",
                "bangGoc",
                "trangThaiBang",
                "maNguoiTiepNhan",
                "tinhTrangPhapLy",
                "laBangChiDinhNghiepVu",
                "tinhTrangAffidavit",
            ],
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

        const [vuViecs, affidavits] = await Promise.all([
            vuViecWhere.length > 0 ? VuViec.findAll({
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
            }) : [],
            Affidavit.findAll({
                where: { idGCN_NH: gcn_nh.id },
                order: [["lanNop", "ASC"], ["id", "ASC"]],
            }),
        ]);

        const uniqueVuViecs = Array.from(new Map(vuViecs.map(v => [v.id, v.toJSON()])).values());

        // ✅ Kết quả trả về gộp cả vụ việc + affidavits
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
            hanGiaHan: resolveHanGiaHanForRead(gcn_nh.hanGiaHan, gcn_nh.ngayNopDon),
            hanNopTuyenThe: gcn_nh.hanNopTuyenThe,
            ngayNopYCTuyenThe: gcn_nh.ngayNopYCTuyenThe || null,
            loaiTuyenThe: gcn_nh.loaiTuyenThe || null,
            ngayGhiNhanTuyenThe: gcn_nh.ngayGhiNhanTuyenThe || null,
            trangThaiBang: gcn_nh.trangThaiBang || null,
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
            idDaiDienSHTT: gcn_nh.idDaiDienSHTT || null,
            daiDienSHTTInfo: gcn_nh.daiDienSHTTInfo || null,
            daiDienSHTT: gcn_nh.daiDienSHTTInfo?.tenDaiDien || gcn_nh.daiDienSHTT || null,
            maNhanHieu: gcn_nh.maNhanHieu,
            maQuocGia: gcn_nh.maQuocGia,
            quyetDinhSo: gcn_nh.quyetDinhSo,
            soCongBao: gcn_nh.soCongBao || null,
            ngayCongBo: gcn_nh.ngayCongBo || null,
            ngayQuyetDinhCapBang: gcn_nh.ngayQuyetDinhCapBang || null,
            kenhNopDon: gcn_nh.kenhNopDon || "QUOC_GIA",
            soDangKyQuocTe: gcn_nh.soDangKyQuocTe || null,
            loaiNhanHieu: gcn_nh.loaiNhanHieu || null,
            moTaNhanHieu: gcn_nh.moTaNhanHieu || null,
            tuyenBoLoaiTruBaoHo: gcn_nh.tuyenBoLoaiTruBaoHo || null,
            maPhanLoaiVienna: gcn_nh.maPhanLoaiVienna || null,
            thongTinQuyenUuTien: gcn_nh.thongTinQuyenUuTien || null,
            ngayHetHanBang: resolveNgayHetHanBangForRead(gcn_nh.ngayHetHanBang, gcn_nh.ngayNopDon),
            affidavits: affidavits.map((a) => a.toJSON()),
            vuViecs: uniqueVuViecs,
        };

        res.status(200).json(result);
    } catch (error) {
        console.error("Lỗi getGCN_NH_CAMDetail:", error);
        res.status(500).json({ message: error.message });
    }
};


export const addGCN_NH_VN = async (req, res) => {
    const transaction = await GCN_NH.sequelize.transaction(); // ✅ Khởi tạo transaction đúng cách
    try {
        const {
            soBang,
            soDon,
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
            trangThaiBang,
            quyetDinhSo,
            clientsRef,
            clientRef,
            anhBang,
            anhBangBase64, // Ảnh từ FE
            vuViecs,
            maNhanSuCapNhap,
            idGUQ,
            idDaiDienSHTT,
            daiDienSHTT,
            maNguoiTiepNhan,
            tinhTrangPhapLy,
            laBangChiDinhNghiepVu,
            soCongBao,
            ngayCongBo,
            ngayQuyetDinhCapBang,
            kenhNopDon,
            soDangKyQuocTe,
            loaiNhanHieu,
            moTaNhanHieu,
            tuyenBoLoaiTruBaoHo,
            maPhanLoaiVienna,
            thongTinQuyenUuTien,
        } = req.body;

        // ✅ Kiểm tra đầu vào bắt buộc (chỉ bắt buộc số bằng; không bắt buộc maNhanHieu / idKhachHang)
        const cleanSoBang = soBang !== undefined && soBang !== null ? String(soBang).trim() : "";
        if (!cleanSoBang) {
            await transaction.rollback();
            return res.status(400).json({
                message: "Thiếu thông tin bắt buộc: số bằng!",
            });
        }

        // ✅ Kiểm tra trùng số bằng trên bản ghi đang hoạt động (daXoa = 0 AND COALESCE(bangGoc, 0) = 0)
        const existed = await GCN_NH.findOne({ where: buildActiveSoBangWhere(cleanSoBang), transaction });
        if (existed) {
            await transaction.rollback();
            return res.status(400).json({
                message: `Số bằng "${cleanSoBang}" đã tồn tại trong hệ thống!`,
            });
        }

        // ✅ Kiểm tra hoặc tạo mới nhãn hiệu (chỉ khi có maNhanHieu, tương tự addGCN_NH_Cam)
        let resolvedMaNhanHieu = null;
        if (maNhanHieu !== undefined && maNhanHieu !== null && String(maNhanHieu).trim() !== "") {
            let nhanHieu = await NhanHieu.findOne({ where: { maNhanHieu }, transaction });
            if (!nhanHieu) {
                nhanHieu = await NhanHieu.create(
                    {
                        maNhanHieu,
                        tenNhanHieu: tenNhanHieu || null,
                    },
                    { transaction }
                );
            }
            resolvedMaNhanHieu = nhanHieu.maNhanHieu;
        }

        const cleanIdKhachHang =
            idKhachHang !== undefined && idKhachHang !== null && String(idKhachHang).trim() !== ""
                ? Number(idKhachHang)
                : null;
        const cleanIdDoiTac =
            idDoiTac !== undefined && idDoiTac !== null && String(idDoiTac).trim() !== ""
                ? Number(idDoiTac)
                : null;
        const cleanIdGUQ =
            idGUQ !== undefined && idGUQ !== null && String(idGUQ).trim() !== ""
                ? Number(idGUQ)
                : null;
        const cleanMaHoSo = maHoSo && String(maHoSo).trim() !== "" ? String(maHoSo).trim() : null;

        if (cleanIdGUQ) {
            const guq = await GiayUyQuyen.findByPk(cleanIdGUQ, { transaction });

            if (guq) {
                const isEmptySoDonGoc =
                    guq.soDonGoc === null ||
                    guq.soDonGoc === undefined ||
                    (typeof guq.soDonGoc === "string" && guq.soDonGoc.trim() === "");

                if (isEmptySoDonGoc && soDon) {
                    await guq.update(
                        { soDonGoc: soDon },
                        { transaction }
                    );
                }
            }
        }
        // ✅ Tạo bản ghi GCN_NH (KHÔNG lưu hanNopTuyenThe cho VN)
        const resolvedDates = resolveGCNDatesForSave({
            ngayNopDon,
            ngayHetHanBang,
            hanGiaHan: hanGiaHan ?? hanGiaHanBang,
        });

        const resolvedDaiDien = await resolveDaiDienSHTT({
            idDaiDienSHTT,
            daiDienSHTT,
            maQuocGia: "VN",
            transaction,
        });

        const newGCN = await GCN_NH.create(
            {
                soBang: cleanSoBang,
                soDon: soDon || null,
                maHoSo: cleanMaHoSo,
                ghiChu: ghiChu || null,
                dsNhomSPDV: dsNhomSPDV || null,
                ngayNopDon: ngayNopDon || null,
                ngayCapBang: ngayCapBang || null,
                ngayHetHanBang: resolvedDates.ngayHetHanBang,
                chiTietNhomSPDV: chiTietNhomSPDV || null,
                hanGiaHan: resolvedDates.hanGiaHan,
                trangThaiBang: trangThaiBang || null,
                quyetDinhSo: quyetDinhSo || null,
                clientsRef: clientsRef ?? clientRef ?? null,
                maQuocGia: "VN", // quốc gia cố định
                idKhachHang: cleanIdKhachHang,
                idDoiTac: cleanIdDoiTac,
                maNhanHieu: resolvedMaNhanHieu,
                anhBang: anhBang ?? anhBangBase64 ?? null,
                mauSacNH: mauSacNH || null,
                idGUQ: cleanIdGUQ,
                idDaiDienSHTT: resolvedDaiDien.idDaiDienSHTT ?? null,
                daiDienSHTT: resolvedDaiDien.daiDienSHTT ?? (daiDienSHTT || null),
                maNguoiTiepNhan: maNguoiTiepNhan ? String(maNguoiTiepNhan).trim() : null,
                tinhTrangPhapLy: tinhTrangPhapLy ? String(tinhTrangPhapLy).trim() : "CON_HIEU_LUC",
                laBangChiDinhNghiepVu: parseBoolFlag(laBangChiDinhNghiepVu, false),
                soCongBao: soCongBao || null,
                ngayCongBo: ngayCongBo || null,
                ngayQuyetDinhCapBang: ngayQuyetDinhCapBang || null,
                kenhNopDon: kenhNopDon || "QUOC_GIA",
                soDangKyQuocTe: soDangKyQuocTe || null,
                loaiNhanHieu: loaiNhanHieu || null,
                moTaNhanHieu: moTaNhanHieu || null,
                tuyenBoLoaiTruBaoHo: tuyenBoLoaiTruBaoHo || null,
                maPhanLoaiVienna: maPhanLoaiVienna || null,
                thongTinQuyenUuTien: thongTinQuyenUuTien ?? null,
                maNhanSuCapNhap: req.user?.maNhanSu || maNhanSuCapNhap || null,
            },
            { transaction }
        );

        // ✅ Tạo các vụ việc nếu có (và có đủ maHoSo & idKhachHang)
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
                        maDon: newGCN.id,
                        soDon: soDon || null,
                        idKhachHang: cleanIdKhachHang,
                        maQuocGiaVuViec: "VN",
                        ngayTaoVV: new Date(),
                        maNguoiXuLy: vuViec.maNguoiXuLy,
                        tenBang: "GCN_NH_VN",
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

        // ✅ Commit nếu không có lỗi
        await transaction.commit();

        return res.status(201).json({
            message: "Thêm văn bằng (GCN_NH) thành công!",
            data: newGCN,
        });
    } catch (error) {
        // ❌ Rollback khi có lỗi
        await transaction.rollback();
        console.error("❌ Lỗi khi thêm văn bằng:", error);
        res.status(500).json({
            message: "Đã xảy ra lỗi khi thêm văn bằng mới!",
            error: error.message,
        });
    }
};


export const addGCN_NH_Cam = async (req, res) => {
    const transaction = await GCN_NH_KH.sequelize.transaction();
    try {
        const {
            soBang,
            soDon,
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
            autoSuggestHanNopTuyenThe,
            ngayNopYCTuyenThe,
            loaiTuyenThe,
            ngayGhiNhanTuyenThe,
            trangThaiBang,
            quyetDinhSo,
            clientsRef,
            clientRef,
            anhBang,
            anhBangBase64, // ảnh được gửi từ FE dạng base64
            vuViecs,
            maNhanSuCapNhap,
            idGUQ,
            daiDienSHTT,
            maNguoiTiepNhan,
            tinhTrangPhapLy,
            laBangChiDinhNghiepVu,
            tinhTrangAffidavit,
        } = req.body;

        // ✅ 1. Kiểm tra dữ liệu đầu vào (chỉ bắt buộc số bằng)
        const cleanSoBang = soBang !== undefined && soBang !== null ? String(soBang).trim() : "";
        if (!cleanSoBang) {
            await transaction.rollback();
            return res.status(400).json({
                message: "Thiếu thông tin bắt buộc: số bằng!",
            });
        }

        // ✅ 2. Kiểm tra trùng số bằng trên bản ghi đang hoạt động (daXoa = 0 AND COALESCE(bangGoc, 0) = 0)
        const existed = await GCN_NH_KH.findOne({ where: buildActiveSoBangWhere(cleanSoBang), transaction });
        if (existed) {
            await transaction.rollback();
            return res.status(400).json({
                message: `Số bằng "${cleanSoBang}" đã tồn tại trong hệ thống!`,
            });
        }

        // ✅ 3. Kiểm tra hoặc tạo mới nhãn hiệu (nếu có maNhanHieu)
        let resolvedMaNhanHieu = null;
        if (maNhanHieu !== undefined && maNhanHieu !== null && String(maNhanHieu).trim() !== "") {
            let nhanHieu = await NhanHieu.findOne({ where: { maNhanHieu }, transaction });
            if (!nhanHieu) {
                nhanHieu = await NhanHieu.create(
                    {
                        maNhanHieu,
                        tenNhanHieu: tenNhanHieu || null,
                    },
                    { transaction }
                );
            }
            resolvedMaNhanHieu = nhanHieu.maNhanHieu;
        }

        // ✅ 4. Tạo mới văn bằng (GCN_NH_KH)
        const resolvedDatesCam = resolveGCNDatesForSave({
            ngayNopDon,
            ngayHetHanBang,
            hanGiaHan: hanGiaHan ?? hanGiaHanBang,
        });

        // KHÔNG tự động ghi đè hanNopTuyenThe = +5 năm nếu không có cờ gợi ý chủ động
        const resolvedHanNopTuyenThe = resolveHanNopTuyenTheForSave({
            hanNopTuyenThe,
            autoSuggestHanNopTuyenThe: parseBoolFlag(autoSuggestHanNopTuyenThe, false),
            baseDate: ngayGhiNhanTuyenThe || ngayCapBang,
        });

        const newGCN = await GCN_NH_KH.create(
            {
                soBang: cleanSoBang,
                soDon: soDon || null,
                maHoSo: maHoSo || null,
                ghiChu: ghiChu || null,
                dsNhomSPDV: dsNhomSPDV || null,
                ngayNopDon: ngayNopDon || null,
                ngayCapBang: ngayCapBang || null,
                ngayHetHanBang: resolvedDatesCam.ngayHetHanBang,
                chiTietNhomSPDV: chiTietNhomSPDV || null,
                hanGiaHan: resolvedDatesCam.hanGiaHan,
                hanNopTuyenThe: resolvedHanNopTuyenThe,
                ngayNopYCTuyenThe: ngayNopYCTuyenThe || null,
                loaiTuyenThe: loaiTuyenThe || null,
                ngayGhiNhanTuyenThe: ngayGhiNhanTuyenThe || null,
                trangThaiBang: trangThaiBang || null,
                quyetDinhSo: quyetDinhSo || null,
                clientsRef: clientsRef ?? clientRef ?? null,
                maQuocGia: "KH", // ✅ Cố định cho Campuchia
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
                    await guq.update(
                        { soDonGoc: soDon },
                        { transaction }
                    );
                }
            }
        }
        // ✅ 5. Nếu có danh sách vụ việc thì tạo mới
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
                        ngayXuatBill: ngayXuatBill,
                        maNguoiXuatBill: maNguoiXuatBill,
                        soTien: vuViec.soTien,
                        loaiTienTe: vuViec.loaiTienTe,
                        isMainCase: vuViec.isMainCase,
                    },
                    { transaction }
                );
            }
        }

        // ✅ 6. Commit transaction
        await transaction.commit();

        return res.status(201).json({
            message: "Thêm văn bằng (GCN_NH_Cam) và vụ việc thành công!",
            data: newGCN,
        });
    } catch (error) {
        await transaction.rollback();
        console.error("❌ Lỗi khi thêm văn bằng Campuchia:", error);
        res.status(500).json({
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
            autoSuggestHanNopTuyenThe,
            ngayNopYCTuyenThe,
            loaiTuyenThe,
            ngayGhiNhanTuyenThe,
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
            vuViecs, // ✅ Danh sách vụ việc gửi từ FE
            maNhanSuCapNhap,
            idGUQ
        } = req.body;

        if (!id) {
            await t.rollback();
            return res.status(400).json({ message: "Thiếu ID văn bằng cần chỉnh sửa" });
        }

        const record = await GCN_NH_KH.findByPk(id, { transaction: t });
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
                const dup = await GCN_NH_KH.findOne({ where: buildActiveSoBangWhere(cleanSoBang, id), transaction: t });
                if (dup) {
                    await t.rollback();
                    return res.status(400).json({ message: `Số bằng "${cleanSoBang}" đã tồn tại trong hệ thống!` });
                }
            }
        }

        // ✅ Cập nhật thông tin văn bằng
        const incomingHanGiaHan = hanGiaHan !== undefined ? hanGiaHan : hanGiaHanBang;
        const resolvedDatesCamEdit = resolveGCNDatesForSave({
            ngayNopDon: ngayNopDon !== undefined ? ngayNopDon : record.ngayNopDon,
            ngayHetHanBang: ngayHetHanBang !== undefined ? ngayHetHanBang : record.ngayHetHanBang,
            hanGiaHan: incomingHanGiaHan !== undefined ? incomingHanGiaHan : record.hanGiaHan,
        });

        const effectiveNgayGhiNhanTuyenThe =
            ngayGhiNhanTuyenThe !== undefined ? (ngayGhiNhanTuyenThe || null) : record.ngayGhiNhanTuyenThe;

        // KHÔNG tự động ghi đè hanNopTuyenThe = +5 năm nếu để trống hoặc nhập tay
        let resolvedHanNopTuyenThe = record.hanNopTuyenThe;
        if (hanNopTuyenThe !== undefined || parseBoolFlag(autoSuggestHanNopTuyenThe, false)) {
            resolvedHanNopTuyenThe = resolveHanNopTuyenTheForSave({
                hanNopTuyenThe: hanNopTuyenThe !== undefined ? hanNopTuyenThe : record.hanNopTuyenThe,
                autoSuggestHanNopTuyenThe: parseBoolFlag(autoSuggestHanNopTuyenThe, false),
                baseDate: effectiveNgayGhiNhanTuyenThe || (ngayCapBang !== undefined ? ngayCapBang : record.ngayCapBang),
            });
        }

        const normalizeOptionalInt = (val, currentVal) => {
            if (val === undefined) return currentVal;
            if (val === null || String(val).trim() === "") return null;
            return val;
        };

        const incomingClientsRef = clientsRef !== undefined ? clientsRef : clientRef;

        await record.update(
            {
                soBang: soBang !== undefined ? String(soBang).trim() : record.soBang,
                soDon: soDon !== undefined ? (soDon || null) : record.soDon,
                maHoSo: maHoSo !== undefined ? (maHoSo || null) : record.maHoSo,
                ngayNopDon: ngayNopDon !== undefined ? (ngayNopDon || null) : record.ngayNopDon,
                ngayCapBang: ngayCapBang !== undefined ? (ngayCapBang || null) : record.ngayCapBang,
                ghiChu: ghiChu !== undefined ? ghiChu : record.ghiChu,
                dsNhomSPDV: dsNhomSPDV !== undefined ? dsNhomSPDV : record.dsNhomSPDV,
                chiTietNhomSPDV: chiTietNhomSPDV !== undefined ? chiTietNhomSPDV : record.chiTietNhomSPDV,
                mauSacNH: mauSacNH !== undefined ? mauSacNH : record.mauSacNH,
                anhBang: anhBang !== undefined ? anhBang : (anhBangBase64 !== undefined ? anhBangBase64 : (linkAnh !== undefined ? linkAnh : record.anhBang)),
                hanGiaHan: resolvedDatesCamEdit.hanGiaHan,
                hanNopTuyenThe: resolvedHanNopTuyenThe || null,
                ngayNopYCTuyenThe: ngayNopYCTuyenThe !== undefined ? (ngayNopYCTuyenThe || null) : record.ngayNopYCTuyenThe,
                loaiTuyenThe: loaiTuyenThe !== undefined ? (loaiTuyenThe || null) : record.loaiTuyenThe,
                ngayGhiNhanTuyenThe: effectiveNgayGhiNhanTuyenThe,
                trangThaiBang: trangThaiBang !== undefined ? (trangThaiBang || null) : record.trangThaiBang,
                idKhachHang: normalizeOptionalInt(idKhachHang, record.idKhachHang),
                idDoiTac: normalizeOptionalInt(idDoiTac, record.idDoiTac),
                maNhanHieu: normalizeOptionalInt(maNhanHieu, record.maNhanHieu),
                maQuocGia: maQuocGia !== undefined ? maQuocGia : record.maQuocGia,
                quyetDinhSo: quyetDinhSo !== undefined ? quyetDinhSo : record.quyetDinhSo,
                ngayHetHanBang: resolvedDatesCamEdit.ngayHetHanBang,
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

        // ==================== Đồng bộ vụ việc ====================
        if (Array.isArray(vuViecs)) {
            const vuViecsHienTai = await VuViec.findAll({
                where: { maHoSo },
                transaction: t,
            });

            const idVuViecsTruyenLen = vuViecs.filter(v => v.id).map(v => v.id);

            // Xóa vụ việc không còn trong danh sách FE
            for (const vuViecCu of vuViecsHienTai) {
                if (!idVuViecsTruyenLen.includes(vuViecCu.id)) {
                    await vuViecCu.destroy({ transaction: t });
                }
            }

            // Thêm mới hoặc cập nhật vụ việc
            for (const vuViec of vuViecs) {
                let ngayXuatBill = null;
                let maNguoiXuatBill = null;
                if (vuViec.xuatBill === true) {
                    ngayXuatBill = new Date();
                    maNguoiXuatBill = maNhanSuCapNhap;
                }

                if (vuViec.id) {
                    // Cập nhật vụ việc cũ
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
                    // Thêm mới vụ việc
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
                    await guq.update(
                        { soDonGoc: soDon },
                        { transaction: t }
                    );
                }
            }
        }
        await t.commit();

        // ✅ Lấy lại dữ liệu sau khi update
        const updatedRecord = await GCN_NH_KH.findOne({
            where: { id },
            attributes: [
                "id",
                "soBang",
                "soDon",
                "maHoSo",
                "ngayNopDon",
                "ngayCapBang",
                "ghiChu",
                "dsNhomSPDV",
                "chiTietNhomSPDV",
                "mauSacNH",
                "anhBang",
                "hanGiaHan",
                "hanNopTuyenThe",
                "ngayNopYCTuyenThe",
                "loaiTuyenThe",
                "ngayGhiNhanTuyenThe",
                "idKhachHang",
                "idDoiTac",
                "maQuocGia",
                "quyetDinhSo",
                "maNhanHieu",
                "ngayHetHanBang",
            ],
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
        await t.rollback();
        console.error("❌ Lỗi khi chỉnh sửa GCN_NH_CAM:", error);
        res.status(500).json({ message: "Lỗi server", error: error.message });
    }
};



export const editGCN_NH_VN = async (req, res) => {
    const t = await GCN_NH.sequelize.transaction();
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
            idKhachHang,
            idDoiTac,
            maNhanHieu,
            maQuocGia,
            quyetDinhSo,
            ngayHetHanBang,
            trangThaiBang,
            clientsRef,
            clientRef,
            idDaiDienSHTT,
            daiDienSHTT,
            maNguoiTiepNhan,
            tinhTrangPhapLy,
            laBangChiDinhNghiepVu,
            soCongBao,
            ngayCongBo,
            ngayQuyetDinhCapBang,
            kenhNopDon,
            soDangKyQuocTe,
            loaiNhanHieu,
            moTaNhanHieu,
            tuyenBoLoaiTruBaoHo,
            maPhanLoaiVienna,
            thongTinQuyenUuTien,
            vuViecs,
            idGUQ,
            maNhanSuCapNhap, // nếu có truyền từ frontend
        } = req.body;

        if (!id) {
            await t.rollback();
            return res.status(400).json({ message: "Thiếu ID văn bằng cần chỉnh sửa" });
        }

        // ✅ Tìm bản ghi chính
        const record = await GCN_NH.findByPk(id, { transaction: t });
        if (!record) {
            await t.rollback();
            return res.status(404).json({ message: "Không tìm thấy văn bằng cần chỉnh sửa" });
        }

        // Chặn cập nhật nếu Giấy chứng nhận gốc đã bị đóng băng (bangGoc == 1)
        if (Number(record.bangGoc) === 1 || record.bangGoc === true) {
            await t.rollback();
            return res.status(400).json({
                message: "Giấy chứng nhận gốc này đã bị đóng băng (do đã sửa đổi / chuyển nhượng được chấp thuận), không thể chỉnh sửa!",
            });
        }

        if (soBang !== undefined) {
            const cleanSoBang = String(soBang || "").trim();
            if (!cleanSoBang) {
                await t.rollback();
                return res.status(400).json({ message: "Số bằng không được để trống!" });
            }
            if (cleanSoBang !== record.soBang) {
                const dup = await GCN_NH.findOne({ where: buildActiveSoBangWhere(cleanSoBang, id), transaction: t });
                if (dup) {
                    await t.rollback();
                    return res.status(400).json({ message: `Số bằng "${cleanSoBang}" đã tồn tại trong hệ thống!` });
                }
            }
        }

        // ✅ Cập nhật thông tin văn bằng (KHÔNG lưu hanNopTuyenThe cho VN)
        const incomingHanGiaHan = hanGiaHan !== undefined ? hanGiaHan : hanGiaHanBang;
        const resolvedDatesVNEdit = resolveGCNDatesForSave({
            ngayNopDon: ngayNopDon !== undefined ? ngayNopDon : record.ngayNopDon,
            ngayHetHanBang: ngayHetHanBang !== undefined ? ngayHetHanBang : record.ngayHetHanBang,
            hanGiaHan: incomingHanGiaHan !== undefined ? incomingHanGiaHan : record.hanGiaHan,
        });

        const cleanIdKhachHang =
            idKhachHang === undefined
                ? undefined
                : idKhachHang !== null && String(idKhachHang).trim() !== ""
                ? Number(idKhachHang)
                : null;
        const cleanMaNhanHieu =
            maNhanHieu === undefined
                ? undefined
                : maNhanHieu !== null && String(maNhanHieu).trim() !== ""
                ? Number(maNhanHieu)
                : null;
        const cleanMaHoSo =
            maHoSo === undefined
                ? undefined
                : maHoSo && String(maHoSo).trim() !== ""
                ? String(maHoSo).trim()
                : null;
        const incomingClientsRef = clientsRef !== undefined ? clientsRef : clientRef;
        const resolvedAnhBang =
            anhBang !== undefined
                ? anhBang
                : anhBangBase64 !== undefined
                ? anhBangBase64
                : linkAnh !== undefined
                ? linkAnh
                : record.anhBang;

        const resolvedDaiDienEdit = (idDaiDienSHTT !== undefined || daiDienSHTT !== undefined)
            ? await resolveDaiDienSHTT({ idDaiDienSHTT, daiDienSHTT, maQuocGia: "VN", transaction: t })
            : null;

        await record.update(
            {
                soBang: soBang !== undefined ? String(soBang).trim() : record.soBang,
                soDon,
                maHoSo: cleanMaHoSo,
                ngayNopDon,
                ngayCapBang,
                ghiChu,
                dsNhomSPDV,
                chiTietNhomSPDV,
                mauSacNH,
                anhBang: resolvedAnhBang,
                hanGiaHan: resolvedDatesVNEdit.hanGiaHan,
                idKhachHang: cleanIdKhachHang,
                idDoiTac,
                maNhanHieu: cleanMaNhanHieu,
                maQuocGia,
                quyetDinhSo,
                trangThaiBang,
                ngayHetHanBang: resolvedDatesVNEdit.ngayHetHanBang,
                idGUQ,
                ...(incomingClientsRef !== undefined ? { clientsRef: incomingClientsRef } : {}),
                ...(resolvedDaiDienEdit
                    ? {
                          ...(resolvedDaiDienEdit.idDaiDienSHTT !== undefined ? { idDaiDienSHTT: resolvedDaiDienEdit.idDaiDienSHTT } : {}),
                          ...(resolvedDaiDienEdit.daiDienSHTT !== undefined ? { daiDienSHTT: resolvedDaiDienEdit.daiDienSHTT } : {}),
                      }
                    : {}),
                ...(maNguoiTiepNhan !== undefined
                    ? { maNguoiTiepNhan: maNguoiTiepNhan ? String(maNguoiTiepNhan).trim() : null }
                    : {}),
                ...(tinhTrangPhapLy !== undefined
                    ? { tinhTrangPhapLy: tinhTrangPhapLy ? String(tinhTrangPhapLy).trim() : null }
                    : {}),
                ...(laBangChiDinhNghiepVu !== undefined
                    ? { laBangChiDinhNghiepVu: parseBoolFlag(laBangChiDinhNghiepVu) }
                    : {}),
                ...(soCongBao !== undefined ? { soCongBao: soCongBao || null } : {}),
                ...(ngayCongBo !== undefined ? { ngayCongBo: ngayCongBo || null } : {}),
                ...(ngayQuyetDinhCapBang !== undefined ? { ngayQuyetDinhCapBang: ngayQuyetDinhCapBang || null } : {}),
                ...(kenhNopDon !== undefined ? { kenhNopDon: kenhNopDon || "QUOC_GIA" } : {}),
                ...(soDangKyQuocTe !== undefined ? { soDangKyQuocTe: soDangKyQuocTe || null } : {}),
                ...(loaiNhanHieu !== undefined ? { loaiNhanHieu: loaiNhanHieu || null } : {}),
                ...(moTaNhanHieu !== undefined ? { moTaNhanHieu: moTaNhanHieu || null } : {}),
                ...(tuyenBoLoaiTruBaoHo !== undefined ? { tuyenBoLoaiTruBaoHo: tuyenBoLoaiTruBaoHo || null } : {}),
                ...(maPhanLoaiVienna !== undefined ? { maPhanLoaiVienna: maPhanLoaiVienna || null } : {}),
                ...(thongTinQuyenUuTien !== undefined ? { thongTinQuyenUuTien } : {}),
                maNhanSuCapNhap: req.user?.maNhanSu || maNhanSuCapNhap || record.maNhanSuCapNhap,
            },
            { transaction: t }
        );

        // ==================== Đồng bộ danh sách Vụ Việc ====================
        const effectiveMaHoSo = record.maHoSo;
        if (Array.isArray(vuViecs) && effectiveMaHoSo) {
            const vuViecsHienTai = await VuViec.findAll({
                where: { maHoSo: effectiveMaHoSo },
                transaction: t,
            });

            const idVuViecsTruyenLen = vuViecs.filter(vv => vv.id).map(vv => vv.id);

            // Xóa những vụ việc không còn trong danh sách mới
            for (const vuViecCu of vuViecsHienTai) {
                if (!idVuViecsTruyenLen.includes(vuViecCu.id)) {
                    await vuViecCu.destroy({ transaction: t });
                }
            }

            // Thêm mới hoặc cập nhật vụ việc
            for (const vuViec of vuViecs) {
                let ngayXuatBill = null;
                let maNguoiXuatBill = null;

                if (vuViec.xuatBill === true) {
                    ngayXuatBill = new Date();
                    maNguoiXuatBill = maNhanSuCapNhap || null;
                }

                const vuViecData = {
                    tenVuViec: vuViec.tenVuViec,
                    moTa: vuViec.moTa,
                    trangThaiYCTT: vuViec.trangThaiYCTT, // tùy cột của bạn
                    maHoSo: record.maHoSo,
                    maDon: id,
                    soDon: record.soDon,
                    idKhachHang: record.idKhachHang,
                    idDoiTac: record.idDoiTac,
                    maQuocGiaVuViec: "VN",
                    maNguoiXuLy: vuViec.maNguoiXuLy,
                    clientsRef: record.clientRef || null,
                    tenBang: "GCN_NH_VN",
                    deadline: vuViec.deadline,
                    softDeadline: vuViec.softDeadline,
                    xuatBill: vuViec.xuatBill,
                    ngayXuatBill,
                    maNguoiXuatBill,
                    soTien: vuViec.soTien,
                    loaiTienTe: vuViec.loaiTienTe,
                    isMainCase: vuViec.isMainCase,
                };

                if (vuViec.id) {
                    // ✅ Cập nhật vụ việc có sẵn
                    await VuViec.update(vuViecData, {
                        where: { id: vuViec.id },
                        transaction: t,
                    });
                } else {
                    // ✅ Tạo mới vụ việc
                    await VuViec.create(
                        {
                            ...vuViecData,
                            ngayTaoVV: new Date(),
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
                    await guq.update(
                        { soDonGoc: soDon },
                        { transaction: t }
                    );
                }
            }
        }
        await t.commit();

        // ✅ Lấy lại dữ liệu chi tiết sau khi update
        const updatedRecord = await GCN_NH.findOne({
            where: { id },
            attributes: [
                "id",
                "soBang",
                "soDon",
                "maHoSo",
                "ngayNopDon",
                "ngayCapBang",
                "ghiChu",
                "dsNhomSPDV",
                "chiTietNhomSPDV",
                "mauSacNH",
                "anhBang",
                "hanGiaHan",
                "idKhachHang",
                "idDoiTac",
                "maQuocGia",
                "quyetDinhSo",
                "maNhanHieu",
                "ngayHetHanBang",
            ],
            include: [
                { model: NhanHieu, as: "NhanHieu", required: false, attributes: ["tenNhanHieu", "linkAnh"] },
                { model: KhachHangCuoi, as: "KhachHangCuoi", required: false, attributes: ["tenKhachHang", "diaChi"] },
                { model: DoiTac, as: "DoiTac", required: false, attributes: ["tenDoiTac"] },
            ],
        });

        return res.status(200).json({
            message: "Cập nhật văn bằng và vụ việc thành công",
            data: updatedRecord,
        });
    } catch (error) {
        await t.rollback();
        console.error("❌ Lỗi khi chỉnh sửa GCN_NH_VN:", error);
        res.status(500).json({ message: "Lỗi server", error: error.message });
    }
};

export const getGCNOptions = async (req, res) => {
    try {
        const { searchText = "", limit = 20 } = req.body;
        const maxLimit = Math.min(Math.max(Number(limit) || 20, 1), 100);
        const search = String(searchText).trim();
        const tokens = search ? search.split(/\s+/).filter(Boolean) : [];

        const queryGCNModel = async (Model) => {
            const where = { bangGoc: { [Op.ne]: 1 }, daXoa: { [Op.ne]: true } };
            if (tokens.length > 0) {
                where[Op.and] = tokens.map(tok => {
                    const normTok = tok.replace(/-/g, "");
                    return {
                        [Op.or]: [
                            { soBang: { [Op.like]: `%${tok}%` } },
                            Sequelize.literal(`REPLACE(soBang, '-', '') LIKE '%${normTok}%'`),
                            { soDon: { [Op.like]: `%${tok}%` } },
                            Sequelize.literal(`REPLACE(soDon, '-', '') LIKE '%${normTok}%'`),
                            { maHoSo: { [Op.like]: `%${tok}%` } },
                            Sequelize.literal(`REPLACE(maHoSo, '-', '') LIKE '%${normTok}%'`),
                            Sequelize.literal(`\`NhanHieu\`.\`tenNhanHieu\` LIKE '%${tok}%'`),
                        ]
                    };
                });
            }

            return await Model.findAll({
                where,
                attributes: ["soBang", "maHoSo", "soDon"],
                include: [
                    {
                        model: NhanHieu,
                        as: "NhanHieu",
                        attributes: ["tenNhanHieu"],
                        required: false,
                    }
                ],
                limit: maxLimit * 2,
                order: [["updatedAt", "DESC"]],
                raw: false,
            }).catch(err => {
                console.error("Lỗi getGCNOptions query:", err?.message);
                return [];
            });
        };

        const [vnGCNs, khGCNs] = await Promise.all([
            queryGCNModel(GCN_NH),
            queryGCNModel(GCN_NH_KH),
        ]);

        const combined = [...vnGCNs, ...khGCNs];
        const seen = new Set();
        const data = [];

        for (const item of combined) {
            const soBang = item.soBang || "";
            const maHoSoVuViec = item.maHoSo || item.soDon || "";
            const tenNhanHieu = item.NhanHieu?.tenNhanHieu || "";

            const key = `${soBang}__${maHoSoVuViec}__${tenNhanHieu}`;
            if (!seen.has(key)) {
                seen.add(key);
                data.push({
                    soBang,
                    maHoSoVuViec,
                    tenNhanHieu,
                });
            }
            if (data.length >= maxLimit) break;
        }

        return res.status(200).json({
            success: true,
            data,
        });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

/**
 * Xóa Giấy chứng nhận nhãn hiệu Việt Nam (GCN_NH_VN)
 * Hỗ trợ cả DELETE /api/gcn_nh_vn/delete/:id và POST /api/gcn_nh_vn/delete
 */
export const deleteGCN_NH_VN = async (req, res) => {
    const id = req.params.id || req.body.id;
    const { maNhanSuCapNhap } = req.body;

    if (!id) {
        return res.status(400).json({ message: "Thiếu ID Giấy chứng nhận cần xóa!" });
    }

    const transaction = await GCN_NH.sequelize.transaction();
    try {
        const gcn = await GCN_NH.findByPk(id, { transaction });
        if (!gcn) {
            await transaction.rollback();
            return res.status(404).json({ message: "Không tìm thấy Giấy chứng nhận nhãn hiệu!" });
        }

        const soBang = gcn.soBang;
        const tenGCN = `GCN số ${soBang || id}`;

        // 1. Tìm các vụ việc liên quan đến GCN này
        const vuViecs = await VuViec.findAll({
            where: {
                [Op.or]: [
                    { maDon: gcn.id, tenBang: "GCN_NH_VN" },
                    ...(gcn.maHoSo ? [{ maHoSo: gcn.maHoSo, tenBang: "GCN_NH_VN" }] : [])
                ]
            },
            transaction
        });

        if (vuViecs && vuViecs.length > 0) {
            const vuViecIds = vuViecs.map(v => v.id);
            // Xóa phân công nhân sự vụ việc
            await NhanSu_VuViec.destroy({
                where: { idVuViec: { [Op.in]: vuViecIds } },
                transaction
            }).catch(() => {});

            // Xóa vụ việc liên quan
            await VuViec.destroy({
                where: { id: { [Op.in]: vuViecIds } },
                transaction
            });
        }

        // 2. Xóa các đơn sửa đổi / gia hạn / chuyển quyền liên kết trực tiếp nếu có
        await DonSuaDoiGCN_NH_VN.destroy({
            where: { [Op.or]: [{ idGCN_NH: id }, { idGCN_NH_Goc: id }] },
            transaction
        }).catch(() => {});

        await DonGiaHan_NH_VN.destroy({
            where: { idGCN_NH: id },
            transaction
        }).catch(() => {});

        await DonCQSH_GCN_VN.destroy({
            where: { [Op.or]: [{ idGCN_NH: id }, { idGCN_NH_Goc: id }] },
            transaction
        }).catch(() => {});

        await DonCapLaiGCN_NH_VN.destroy({
            where: { idGCN_NH: id },
            transaction
        }).catch(() => {});

        // 3. Thực hiện xóa GCN (xóa cứng, nếu có lỗi ràng buộc khóa ngoại thì fallback sang soft delete daXoa = true)
        try {
            await gcn.destroy({ transaction });
        } catch (destroyError) {
            await gcn.update({ daXoa: true }, { transaction });
        }

        await transaction.commit();

        // Gửi thông báo nếu có mã nhân sự
        if (maNhanSuCapNhap) {
            sendGenericNotification({
                maNhanSuCapNhap,
                title: "Xóa Giấy chứng nhận nhãn hiệu",
                bodyTemplate: (tenNhanSu) =>
                    `${tenNhanSu} đã xóa Giấy chứng nhận nhãn hiệu '${tenGCN}'`,
                data: { idGCN: id, soBang },
            }).catch(() => {});
        }

        return res.status(200).json({
            message: "Xóa Giấy chứng nhận nhãn hiệu thành công!",
            data: { id, soBang }
        });
    } catch (error) {
        if (transaction && !transaction.finished) {
            await transaction.rollback();
        }
        console.error("❌ Lỗi xóa GCN_NH_VN:", error);
        return res.status(500).json({
            message: "Đã xảy ra lỗi khi xóa Giấy chứng nhận nhãn hiệu!",
            error: error.message
        });
    }
};

/**
 * Tạo Văn bằng (GCN) từ Đơn đăng ký (dùng chung cho VN và Campuchia)
 * - Không ghi đè bất kỳ thông tin gốc nào của Đơn đăng ký ngoài việc gắn `idGCN_NH`.
 */
const createGCNFromApplicationInternal = async (req, res, isCam = false) => {
    const transaction = await GCN_NH.sequelize.transaction();
    try {
        const {
            maDonDangKy,
            soBang,
            ngayCapBang,
            ngayHetHanBang,
            hanGiaHan,
            hanGiaHanBang,
            hanNopTuyenThe,
            autoSuggestHanNopTuyenThe,
            ngayNopYCTuyenThe,
            loaiTuyenThe,
            ngayGhiNhanTuyenThe,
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
        const DonModel = isCam ? DonDangKyNhanHieu_KH : DonDangKy;
        const GCNModel = isCam ? GCN_NH_KH : GCN_NH;
        const SPDVModel = isCam ? DonDK_SPDV_KH : DonDK_SPDV;

        const don = await DonModel.findOne({
            where: { maDonDangKy },
            transaction,
            lock: transaction.LOCK.UPDATE,
        });

        if (!don) {
            await transaction.rollback();
            return res.status(404).json({ message: "Không tìm thấy đơn đăng ký gốc!" });
        }

        if (don.idGCN_NH) {
            const existingLinkedGCN = await GCNModel.findOne({
                where: { id: don.idGCN_NH, daXoa: { [Op.ne]: true } },
                attributes: ["id", "soBang"],
                transaction,
            });
            if (existingLinkedGCN) {
                await transaction.rollback();
                return res.status(400).json({
                    message: `Đơn đăng ký "${maDonDangKy}" đã được cấp / gắn văn bằng số "${existingLinkedGCN.soBang}" (ID: ${existingLinkedGCN.id}).`,
                });
            }
        }

        const dupSoBang = await GCNModel.findOne({
            where: buildActiveSoBangWhere(cleanSoBang),
            transaction,
        });
        if (dupSoBang) {
            await transaction.rollback();
            return res.status(400).json({
                message: `Số bằng "${cleanSoBang}" đã tồn tại trong hệ thống!`,
            });
        }

        let resolvedDsNhomSPDV = dsNhomSPDV || null;
        if (!resolvedDsNhomSPDV) {
            const spdvRows = await SPDVModel.findAll({
                where: { maDonDangKy: don.maDonDangKy },
                attributes: ["maSPDV"],
                raw: true,
                transaction,
            }).catch(() => []);
            if (spdvRows.length > 0) {
                resolvedDsNhomSPDV = spdvRows.map((s) => s.maSPDV).filter(Boolean).join(", ");
            }
        }

        const effectiveNgayCapBang = ngayCapBang ?? don.ngayCapBang ?? null;
        const resolvedDates = resolveGCNDatesForSave({
            ngayNopDon: don.ngayNopDon,
            ngayHetHanBang: ngayHetHanBang ?? don.ngayHetHanBang,
            hanGiaHan: hanGiaHan ?? hanGiaHanBang,
        });

        const inheritedVN = !isCam ? await buildGCNInheritedPayloadFromDon(don, { transaction }) : {};

        const basePayload = {
            ...inheritedVN,
            soBang: cleanSoBang,
            maDonDangKy: don.maDonDangKy,
            soDon: don.soDon || null,
            maHoSo: don.maHoSo || don.maHoSoVuViec || null,
            idKhachHang: don.idKhachHang || null,
            idDoiTac: don.idDoiTac || null,
            idGUQ: don.idGUQ || null,
            idDaiDienSHTT: don.idDaiDienSHTT || inheritedVN.idDaiDienSHTT || null,
            daiDienSHTT: don.daiDienSHTT || inheritedVN.daiDienSHTT || null,
            clientsRef: don.clientsRef || null,
            maNhanHieu: don.maNhanHieu || null,
            maQuocGia: isCam ? "KH" : "VN",
            trangThaiDon: don.trangThaiDon || null,
            ngayNopDon: don.ngayNopDon || null,
            ngayCapBang: effectiveNgayCapBang,
            ngayHetHanBang: resolvedDates.ngayHetHanBang,
            hanGiaHan: resolvedDates.hanGiaHan,
            quyetDinhSo: quyetDinhSo ?? don.quyetDinhSo ?? null,
            ghiChu: ghiChu ?? don.ghiChu ?? null,
            dsNhomSPDV: resolvedDsNhomSPDV || inheritedVN.dsNhomSPDV || null,
            chiTietNhomSPDV: chiTietNhomSPDV || inheritedVN.chiTietNhomSPDV || null,
            mauSacNH: mauSacNH || inheritedVN.mauSacNH || null,
            anhBang: anhBang ?? anhBangBase64 ?? null,
            trangThaiBang: trangThaiBang || null,
            maNguoiXuLy1: don.maNguoiXuLy1 || null,
            maNguoiXuLy2: don.maNguoiXuLy2 || null,
            maNguoiTiepNhan: maNguoiTiepNhan ? String(maNguoiTiepNhan).trim() : null,
            tinhTrangPhapLy: tinhTrangPhapLy ? String(tinhTrangPhapLy).trim() : "CON_HIEU_LUC",
            laBangChiDinhNghiepVu: parseBoolFlag(laBangChiDinhNghiepVu, false),
            maNhanSuCapNhap: req.user?.maNhanSu || maNhanSuCapNhap || null,
            ...(isCam
                ? {
                      hanNopTuyenThe: resolveHanNopTuyenTheForSave({
                          hanNopTuyenThe,
                          autoSuggestHanNopTuyenThe: parseBoolFlag(autoSuggestHanNopTuyenThe, false),
                          baseDate: ngayGhiNhanTuyenThe || effectiveNgayCapBang,
                      }),
                      ngayNopYCTuyenThe: ngayNopYCTuyenThe || null,
                      loaiTuyenThe: loaiTuyenThe || null,
                      ngayGhiNhanTuyenThe: ngayGhiNhanTuyenThe || null,
                      tinhTrangAffidavit: tinhTrangAffidavit ? String(tinhTrangAffidavit).trim() : null,
                  }
                : {}),
        };

        const newGCN = await GCNModel.create(basePayload, { transaction });

        // Chỉ cập nhật liên kết idGCN_NH lên đơn gốc, KHÔNG ghi đè dữ liệu gốc của đơn
        await don.update({ idGCN_NH: newGCN.id }, { transaction });

        await transaction.commit();

        return res.status(201).json({
            message: "Tạo văn bằng từ đơn đăng ký thành công!",
            data: newGCN,
        });
    } catch (error) {
        if (transaction && !transaction.finished) {
            await transaction.rollback();
        }
        console.error("❌ Lỗi createGCNFromApplication:", error);
        return res.status(500).json({ message: error.message });
    }
};

export const createGCNFromApplication_VN = (req, res) => createGCNFromApplicationInternal(req, res, false);
export const createGCNFromApplication_CAM = (req, res) => createGCNFromApplicationInternal(req, res, true);

/**
 * Xóa (soft-delete) Giấy chứng nhận nhãn hiệu Campuchia (GCN_NH_KH)
 * Hỗ trợ cả DELETE /api/gcn_nh_cam/delete/:id và POST /api/gcn_nh_cam/delete
 */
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
