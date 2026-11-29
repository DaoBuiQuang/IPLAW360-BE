import { Op, literal, fn, col } from "sequelize";
import { sequelize } from "../../config/db.js";
import { GCN_NH } from "../../models/GCN_NHModel.js";
import { DonCapLaiGCN_NH_VN } from "../../models/VN_CapLai_NH/donCapLaiGCN_NH_VNModel.js";
import { LichSuPhanHoiCapLaiGCN_NH_VN } from "../../models/VN_CapLai_NH/lichSuPhanHoiCapLaiGCN_NH_VNModel.js";
import { KhachHangCuoi } from "../../models/khanhHangCuoiModel.js";
import { DoiTac } from "../../models/doiTacModel.js";
import { NhanHieu } from "../../models/nhanHieuModel.js";
import { GiayUyQuyen } from "../../models/GiayUyQuyenModel.js";
import { NhanSu } from "../../models/nhanSuModel.js";
import { todayVN } from "../NH_VN_SD/donSuaDoi_NH_VNController.js";

const VALID_LOAI_CAP_LAI = new Set(["CAP_LAI", "CAP_PHO_BAN"]);
const VALID_LY_DO_CAP_LAI = new Set(["MAT", "HONG", "THAO_ROI", "PHO_BAN", "KHAC"]);

const parseBoolFlag = (val) => val === true || val === "true" || val === 1 || val === "1";

const normalizeOptionalText = (val) => {
    if (val === undefined) return undefined;
    if (val === null) return null;
    const trimmed = String(val).trim();
    return trimmed === "" ? null : trimmed;
};

const normalizeOptionalSoDon = normalizeOptionalText;
const normalizeOptionalDate = normalizeOptionalText;

const normalizeLoaiCapLai = (val) => {
    const clean = String(val || "CAP_LAI").trim().toUpperCase();
    return VALID_LOAI_CAP_LAI.has(clean) ? clean : "CAP_LAI";
};

const normalizeLyDoCapLai = (val) => {
    if (val === undefined) return undefined;
    if (val === null || String(val).trim() === "") return null;
    const clean = String(val).trim().toUpperCase();
    return VALID_LY_DO_CAP_LAI.has(clean) ? clean : "KHAC";
};

const parseJsonObject = (raw) => {
    if (!raw) return {};
    if (typeof raw === "string") {
        try {
            const parsed = JSON.parse(raw);
            return parsed && typeof parsed === "object" ? parsed : {};
        } catch {
            return {};
        }
    }
    return typeof raw === "object" ? raw : {};
};

const normalizeTaiLieus = (list) => {
    if (list === undefined) return undefined;
    if (!Array.isArray(list)) return [];
    return list
        .map((it) => {
            if (typeof it === "string") {
                const name = it.trim();
                return name ? { tenTaiLieu: name, linkTaiLieu: null, trangThai: "Chưa nộp" } : null;
            }
            if (!it || typeof it !== "object") return null;
            const tenTaiLieu = it.tenTaiLieu ?? it.ten ?? it.name ?? null;
            if (!tenTaiLieu) return null;
            return {
                tenTaiLieu,
                linkTaiLieu: it.linkTaiLieu ?? it.link ?? null,
                trangThai: it.trangThai ?? (it.linkTaiLieu || it.link ? "Đã nộp" : "Chưa nộp"),
            };
        })
        .filter(Boolean);
};

const addDays = (dateStr, days) => {
    const d = new Date(`${dateStr}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
};

const addMonths = (dateStr, months = 2) => {
    const d = new Date(`${dateStr}T00:00:00Z`);
    if (Number.isNaN(d.getTime())) return null;
    const targetDay = d.getUTCDate();
    d.setUTCMonth(d.getUTCMonth() + Number(months || 0));
    if (d.getUTCDate() < targetDay) {
        d.setUTCDate(0);
    }
    return d.toISOString().slice(0, 10);
};

const buildTokenOrFieldsCondition = (query, fields) => {
    if (!query) return null;
    const tokens = String(query).trim().split(/\s+/).filter(Boolean);
    if (!tokens.length) return null;
    return {
        [Op.and]: tokens.map((tok) => ({
            [Op.or]: fields.map((field) => ({ [field]: { [Op.like]: `%${tok}%` } })),
        })),
    };
};

/**
 * Đồng bộ DonCapLaiGCN_NH_VN.hanTraLoi theo vòng phản hồi mới nhất chưa trả lời.
 * Chỉ giữ hanTraLoi khi trangThaiDuyet === 0; ngược lại đặt NULL.
 */
export const syncActiveHanTraLoiCapLaiGCN_VN = async (idDonCapLaiGCN, transaction = null) => {
    const don = await DonCapLaiGCN_NH_VN.findByPk(idDonCapLaiGCN, {
        attributes: ["id", "trangThaiDuyet"],
        transaction,
    });
    if (!don) return null;

    let nextHan = null;
    if (Number(don.trangThaiDuyet) === 0) {
        const latestUnanswered = await LichSuPhanHoiCapLaiGCN_NH_VN.findOne({
            where: { idDonCapLaiGCN, ngayTraLoi: { [Op.is]: null } },
            attributes: ["id", "lanThongBao", "hanTraLoi"],
            order: [
                ["lanThongBao", "DESC"],
                ["id", "DESC"],
            ],
            transaction,
        });
        nextHan = latestUnanswered?.hanTraLoi || null;
    }

    await DonCapLaiGCN_NH_VN.update({ hanTraLoi: nextHan }, { where: { id: idDonCapLaiGCN }, transaction });
    return nextHan;
};

let lastAutoRejectCLGCNAt = 0;
const AUTO_REJECT_CL_GCN_THROTTLE_MS = 60 * 1000;

/**
 * Tự động chuyển Từ chối (2) các Đơn cấp lại GCN VN đang chờ (0) đã quá hạn trả lời Cục SHTT.
 */
export const autoRejectExpiredDonCapLaiGCN_VN = async ({ force = false, id = null } = {}) => {
    const now = Date.now();
    if (!id && !force && now - lastAutoRejectCLGCNAt < AUTO_REJECT_CL_GCN_THROTTLE_MS) return 0;
    if (!id) lastAutoRejectCLGCNAt = now;

    try {
        const tbl = DonCapLaiGCN_NH_VN.getTableName();
        const tblName = typeof tbl === "string" ? tbl : tbl.tableName;
        const [, meta] = await sequelize.query(
            `UPDATE \`${tblName}\`
             SET trangThaiDuyet = 2,
                 tuDongTuChoi = 1,
                 soDon = NULL,
                 ngayChapThuan = NULL,
                 ngayCapLai = NULL,
                 ngayTuChoi = hanTraLoi,
                 lyDoTuChoi = COALESCE(NULLIF(TRIM(lyDoTuChoi), ''),
                     CONCAT('Tự động từ chối do quá hạn trả lời thông báo của Cục SHTT (Hạn: ', DATE_FORMAT(hanTraLoi, '%d/%m/%Y'), ')')),
                 hanTraLoi = NULL,
                 updatedAt = NOW()
             WHERE trangThaiDuyet = 0
               AND hanTraLoi IS NOT NULL
               AND hanTraLoi < :today
               ${id ? "AND id = :id" : ""}`,
            { replacements: { today: todayVN(), id } }
        );
        return Number(meta?.affectedRows ?? meta?.rowCount ?? meta ?? 0) || 0;
    } catch (err) {
        console.error("❌ autoRejectExpiredDonCapLaiGCN_VN:", err.message);
        return 0;
    }
};

const decorateCapLaiListItem = (plain, stat = null) => {
    const status = Number(plain.trangThaiDuyet);
    const isApproved = status === 1;
    const isRejected = status === 2;
    return {
        ...plain,
        soBang: plain.gcn?.soBang || null,
        soBangGoc: plain.gcn?.soBang || null,
        soDonGoc: plain.gcn?.soDon || null,
        maHoSo: plain.gcn?.maHoSo || null,
        tenNhanHieu: plain.gcn?.NhanHieu?.tenNhanHieu || null,
        linkAnh: plain.gcn?.NhanHieu?.linkAnh || null,
        tenKhachHang: plain.gcn?.KhachHangCuoi?.tenKhachHang || null,
        tenDoiTac: plain.gcn?.DoiTac?.tenDoiTac || null,
        soDon: isRejected ? null : (normalizeOptionalSoDon(plain.soDon) ?? null),
        ngayChapThuan: isApproved ? plain.ngayChapThuan : null,
        ngayCapLai: isApproved ? plain.ngayCapLai : null,
        soQuyetDinh: status === 0 ? null : (plain.soQuyetDinh || null),
        ngayQuyetDinh: status === 0 ? null : (plain.ngayQuyetDinh || null),
        tuDongTuChoi: Boolean(plain.tuDongTuChoi),
        giayUyQuyenGoc: Boolean(plain.giayUyQuyenGoc),
        soLanThongBaoCuc: Number(stat?.soLan) || 0,
        dangChoTraLoiCuc: (Number(stat?.chuaTraLoi) || 0) > 0,
    };
};

/**
 * 1. DANH SÁCH ĐƠN CẤP LẠI GCN NHÃN HIỆU VN (Truy vấn 2 pha + SQL WHERE)
 * POST /api/application_cl_gcn_nh_vn/list
 */
export const getAllApplication_CL_GCN_VN = async (req, res) => {
    try {
        await autoRejectExpiredDonCapLaiGCN_VN();

        const {
            searchText,
            soDon,
            soBang,
            customerName,
            partnerName,
            brandName,
            idGCN_NH,
            trangThaiDuyet,
            loaiCapLai,
            lyDoCapLai,
            hanTraLoiFilter,
            sortByHanTraLoi,
            selectedField,
            fromDate,
            toDate,
            pageIndex = 1,
            pageSize = 20,
        } = req.body || {};

        const safePageIndex = Math.max(1, Number(pageIndex) || 1);
        const safePageSize = Math.max(1, Number(pageSize) || 20);
        const offset = (safePageIndex - 1) * safePageSize;

        const whereCondition = {};
        const andClauses = [];

        if (idGCN_NH) {
            whereCondition.idGCN_NH = Number(idGCN_NH);
        }
        if (trangThaiDuyet !== undefined && trangThaiDuyet !== null && trangThaiDuyet !== "") {
            whereCondition.trangThaiDuyet = Number(trangThaiDuyet);
        }
        if (loaiCapLai) {
            whereCondition.loaiCapLai = normalizeLoaiCapLai(loaiCapLai);
        }
        if (lyDoCapLai) {
            whereCondition.lyDoCapLai = normalizeLyDoCapLai(lyDoCapLai);
        }

        if (hanTraLoiFilter) {
            const todayStr = todayVN();
            whereCondition.trangThaiDuyet = 0;
            const normFilter = String(hanTraLoiFilter).trim().toLowerCase();
            if (normFilter === "pending") {
                whereCondition.hanTraLoi = { [Op.not]: null };
            } else if (normFilter === "overdue") {
                whereCondition.hanTraLoi = { [Op.and]: [{ [Op.not]: null }, { [Op.lt]: todayStr }] };
            } else if (normFilter === "upcoming" || normFilter === "<30") {
                whereCondition.hanTraLoi = { [Op.between]: [todayStr, addDays(todayStr, 30)] };
            } else if (["<3", "<7", "<15"].includes(normFilter)) {
                const days = Number(normFilter.replace("<", ""));
                whereCondition.hanTraLoi = { [Op.between]: [todayStr, addDays(todayStr, days)] };
            }
        }

        const ALLOWED_DATE_FIELDS = new Set(["ngayNopYeuCau", "ngayChapThuan", "ngayCapLai", "hanTraLoi"]);
        if (selectedField && ALLOWED_DATE_FIELDS.has(selectedField) && (fromDate || toDate)) {
            if (fromDate && toDate) {
                whereCondition[selectedField] = { [Op.between]: [fromDate, toDate] };
            } else if (fromDate) {
                whereCondition[selectedField] = { [Op.gte]: fromDate };
            } else if (toDate) {
                whereCondition[selectedField] = { [Op.lte]: toDate };
            }
        }

        if (brandName) {
            const c = buildTokenOrFieldsCondition(brandName, ["$gcn.NhanHieu.tenNhanHieu$"]);
            if (c) andClauses.push(c);
        }
        if (customerName) {
            const c = buildTokenOrFieldsCondition(customerName, [
                "$gcn.KhachHangCuoi.tenKhachHang$",
                "$gcn.KhachHangCuoi.maKhachHang$",
            ]);
            if (c) andClauses.push(c);
        }
        if (partnerName) {
            const c = buildTokenOrFieldsCondition(partnerName, [
                "$gcn.DoiTac.tenDoiTac$",
                "$gcn.DoiTac.maDoiTac$",
            ]);
            if (c) andClauses.push(c);
        }
        if (soDon && soDon !== searchText) {
            const c = buildTokenOrFieldsCondition(soDon, ["$DonCapLaiGCN_NH_VN.soDon$", "$gcn.soDon$"]);
            if (c) andClauses.push(c);
        }
        if (soBang && soBang !== searchText) {
            const c = buildTokenOrFieldsCondition(soBang, ["$gcn.soBang$"]);
            if (c) andClauses.push(c);
        }
        if (searchText) {
            const c = buildTokenOrFieldsCondition(searchText, [
                "$DonCapLaiGCN_NH_VN.soDon$",
                "$DonCapLaiGCN_NH_VN.maHoSoTTHC$",
                "$DonCapLaiGCN_NH_VN.soQuyetDinh$",
                "$gcn.soBang$",
                "$gcn.soDon$",
                "$gcn.maHoSo$",
            ]);
            if (c) andClauses.push(c);
        }

        if (andClauses.length > 0) {
            whereCondition[Op.and] = andClauses;
        }

        const filterIncludes = [
            {
                model: GCN_NH,
                as: "gcn",
                required: false,
                attributes: [],
                include: [
                    { model: NhanHieu, as: "NhanHieu", attributes: [], required: false },
                    { model: KhachHangCuoi, as: "KhachHangCuoi", attributes: [], required: false },
                    { model: DoiTac, as: "DoiTac", attributes: [], required: false },
                ],
            },
        ];

        const listOrder = [];
        if (sortByHanTraLoi) {
            listOrder.push([literal("`DonCapLaiGCN_NH_VN`.`hanTraLoi` IS NULL"), "ASC"]);
            listOrder.push(["hanTraLoi", String(sortByHanTraLoi).toLowerCase() === "desc" ? "DESC" : "ASC"]);
        }
        listOrder.push(["updatedAt", "DESC"], ["createdAt", "DESC"], ["id", "DESC"]);

        // Pha 1: Đếm và lấy ID trang hiện tại (tránh nhân bản dòng & đọc cột nặng)
        const { count: totalItems, rows: idRows } = await DonCapLaiGCN_NH_VN.findAndCountAll({
            where: whereCondition,
            attributes: ["id", "hanTraLoi", "updatedAt", "createdAt"],
            include: filterIncludes,
            distinct: true,
            col: "id",
            subQuery: false,
            order: listOrder,
            limit: safePageSize,
            offset,
        });

        const pagedIds = idRows.map((r) => r.id);
        if (pagedIds.length === 0) {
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

        // Pha 2: Lấy chi tiết theo pagedIds (loại trừ anhBang, anhBangCapLai, duLieuToKhai)
        const [detailRows, phanHoiStats] = await Promise.all([
            DonCapLaiGCN_NH_VN.findAll({
                where: { id: { [Op.in]: pagedIds } },
                attributes: { exclude: ["anhBangCapLai", "duLieuToKhai"] },
                include: [
                    {
                        model: GCN_NH,
                        as: "gcn",
                        required: false,
                        attributes: [
                            "id",
                            "soBang",
                            "soDon",
                            "maHoSo",
                            "maNhanHieu",
                            "ngayCapBang",
                            "ngayHetHanBang",
                            "hanGiaHan",
                            "dsNhomSPDV",
                            "ngayNopDon",
                            "loaiBang",
                            "bangGoc",
                            "tinhTrangPhapLy",
                        ],
                        include: [
                            { model: NhanHieu, as: "NhanHieu", attributes: ["maNhanHieu", "tenNhanHieu", "linkAnh"], required: false },
                            { model: KhachHangCuoi, as: "KhachHangCuoi", attributes: ["id", "tenKhachHang", "maKhachHang"], required: false },
                            { model: DoiTac, as: "DoiTac", attributes: ["id", "tenDoiTac", "maDoiTac"], required: false },
                        ],
                    },
                ],
            }),
            LichSuPhanHoiCapLaiGCN_NH_VN.findAll({
                attributes: [
                    "idDonCapLaiGCN",
                    [fn("COUNT", col("id")), "soLan"],
                    [fn("SUM", literal("CASE WHEN ngayTraLoi IS NULL THEN 1 ELSE 0 END")), "chuaTraLoi"],
                ],
                where: { idDonCapLaiGCN: { [Op.in]: pagedIds } },
                group: ["idDonCapLaiGCN"],
                raw: true,
            }),
        ]);

        const detailMap = new Map(detailRows.map((row) => [Number(row.id), row.toJSON()]));
        const phanHoiMap = new Map(phanHoiStats.map((s) => [Number(s.idDonCapLaiGCN), s]));

        const data = pagedIds
            .map((id) => {
                const plain = detailMap.get(Number(id));
                if (!plain) return null;
                return decorateCapLaiListItem(plain, phanHoiMap.get(Number(id)));
            })
            .filter(Boolean);

        return res.status(200).json({
            data,
            pagination: {
                totalItems,
                totalPages: Math.ceil(totalItems / safePageSize),
                pageIndex: safePageIndex,
                pageSize: safePageSize,
            },
        });
    } catch (error) {
        console.error("❌ Lỗi lấy danh sách Đơn cấp lại GCN VN:", error);
        return res.status(500).json({ message: error.message });
    }
};

/**
 * 2. CHI TIẾT ĐƠN CẤP LẠI GCN NHÃN HIỆU VN
 * POST /api/application_cl_gcn_nh_vn/detail | GET /api/application_cl_gcn_nh_vn/detail/:id
 */
export const getApplication_CL_GCN_VNDetail = async (req, res) => {
    try {
        const id = req.params?.id || req.body?.id || req.body?.idDonCapLaiGCN;
        if (!id) {
            return res.status(400).json({ message: "Thiếu ID Đơn cấp lại GCN cần xem chi tiết!" });
        }

        await autoRejectExpiredDonCapLaiGCN_VN({ id });

        const record = await DonCapLaiGCN_NH_VN.findByPk(id, {
            include: [
                {
                    model: GCN_NH,
                    as: "gcn",
                    required: false,
                    attributes: { exclude: ["anhBang"] },
                    include: [
                        { model: KhachHangCuoi, as: "KhachHangCuoi", required: false },
                        { model: DoiTac, as: "DoiTac", required: false },
                        { model: NhanHieu, as: "NhanHieu", required: false },
                        { model: GiayUyQuyen, as: "GiayUyQuyen", required: false },
                    ],
                },
                { model: GiayUyQuyen, as: "giayUyQuyen", required: false },
                {
                    model: LichSuPhanHoiCapLaiGCN_NH_VN,
                    as: "lichSuPhanHoi",
                    required: false,
                },
            ],
            order: [
                [{ model: LichSuPhanHoiCapLaiGCN_NH_VN, as: "lichSuPhanHoi" }, "lanThongBao", "ASC"],
                [{ model: LichSuPhanHoiCapLaiGCN_NH_VN, as: "lichSuPhanHoi" }, "id", "ASC"],
            ],
        });

        if (!record) {
            return res.status(404).json({ message: "Không tìm thấy Đơn cấp lại GCN!" });
        }

        const plain = record.toJSON();
        const status = Number(plain.trangThaiDuyet);
        const isApproved = status === 1;
        const isRejected = status === 2;

        const [lichSuCapLai, nhanSuCapNhap] = await Promise.all([
            DonCapLaiGCN_NH_VN.findAll({
                where: { idGCN_NH: plain.idGCN_NH },
                attributes: { exclude: ["anhBangCapLai", "duLieuToKhai"] },
                order: [
                    ["lanCapLai", "DESC"],
                    ["id", "DESC"],
                ],
                raw: true,
            }),
            plain.maNhanSuCapNhap
                ? NhanSu.findOne({
                      where: { maNhanSu: plain.maNhanSuCapNhap },
                      attributes: ["maNhanSu", "hoTen"],
                      raw: true,
                  }).catch(() => null)
                : null,
        ]);

        const duLieu = parseJsonObject(plain.duLieuToKhai);
        const dsPhanHoi = plain.lichSuPhanHoi || [];

        plain.soDon = isRejected ? null : (normalizeOptionalSoDon(plain.soDon) ?? null);
        plain.ngayChapThuan = isApproved ? plain.ngayChapThuan : null;
        plain.ngayCapLai = isApproved ? plain.ngayCapLai : null;
        plain.soQuyetDinh = status === 0 ? null : (plain.soQuyetDinh || null);
        plain.ngayQuyetDinh = status === 0 ? null : (plain.ngayQuyetDinh || null);
        plain.tuDongTuChoi = Boolean(plain.tuDongTuChoi);
        plain.giayUyQuyenGoc = Boolean(plain.giayUyQuyenGoc);
        plain.taiLieus = Array.isArray(duLieu.taiLieus) ? duLieu.taiLieus : [];
        plain.dangChoTraLoiCuc = dsPhanHoi.some((p) => !p.ngayTraLoi);
        plain.lichSuCapLai = lichSuCapLai.map((item) => {
            const st = Number(item.trangThaiDuyet);
            return {
                ...item,
                soDon: st === 2 ? null : (item.soDon || null),
                ngayChapThuan: st === 1 ? item.ngayChapThuan : null,
                ngayCapLai: st === 1 ? item.ngayCapLai : null,
                soQuyetDinh: st === 0 ? null : (item.soQuyetDinh || null),
                ngayQuyetDinh: st === 0 ? null : (item.ngayQuyetDinh || null),
                tuDongTuChoi: Boolean(item.tuDongTuChoi),
                isCurrent: Number(item.id) === Number(plain.id),
            };
        });
        plain.nhanSuCapNhap = nhanSuCapNhap;
        plain.tenNhanSuCapNhap = nhanSuCapNhap?.hoTen || null;

        return res.status(200).json(plain);
    } catch (error) {
        console.error("❌ Lỗi lấy chi tiết Đơn cấp lại GCN VN:", error);
        return res.status(500).json({ message: error.message });
    }
};

/**
 * 3. TẠO MỚI ĐƠN CẤP LẠI GCN NHÃN HIỆU VN
 * POST /api/application_cl_gcn_nh_vn/add
 */
export const addApplicationCL_GCN_NHVN = async (req, res) => {
    const transaction = await sequelize.transaction();
    try {
        const body = req.body || {};
        const {
            idGCN_NH,
            soDon,
            maHoSoTTHC,
            lanCapLai,
            loaiCapLai = "CAP_LAI",
            lyDoCapLai,
            chiTietLyDo,
            ngayNopYeuCau,
            trangThaiDuyet = 0,
            ngayChapThuan,
            ngayCapLai,
            soQuyetDinh,
            ngayQuyetDinh,
            ngayTuChoi,
            lyDoTuChoi,
            giayUyQuyenGoc = false,
            maUyQuyen,
            idGUQ,
            anhBangCapLai,
            capNhatAnhBangGoc = false,
            duLieuToKhai,
            taiLieus,
            ghiChu,
            maNhanSuCapNhap,
        } = body;

        if (!idGCN_NH) {
            await transaction.rollback();
            return res.status(400).json({ message: "Thiếu thông tin bắt buộc: idGCN_NH!" });
        }

        const gcn = await GCN_NH.findByPk(idGCN_NH, {
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
        if (!gcn || gcn.daXoa === true || Number(gcn.daXoa) === 1) {
            await transaction.rollback();
            return res.status(404).json({ message: "Không tìm thấy Giấy chứng nhận nhãn hiệu tương ứng!" });
        }
        if (Number(gcn.bangGoc) === 1 || gcn.bangGoc === true) {
            await transaction.rollback();
            return res.status(400).json({
                message: "Giấy chứng nhận gốc này đã bị đóng băng, vui lòng lập đơn trên văn bằng kế thừa hiện hành.",
            });
        }

        const parsedStatus = Number(trangThaiDuyet) || 0;
        if (![0, 1, 2].includes(parsedStatus)) {
            await transaction.rollback();
            return res.status(400).json({ message: "trangThaiDuyet không hợp lệ (0, 1 hoặc 2)." });
        }

        const maxLan = (await DonCapLaiGCN_NH_VN.max("lanCapLai", { where: { idGCN_NH: gcn.id }, transaction })) || 0;
        const resolvedLanCapLai =
            lanCapLai !== undefined && lanCapLai !== null && String(lanCapLai).trim() !== ""
                ? Number(lanCapLai)
                : Number(maxLan) + 1;

        const todayStr = todayVN();
        const normSoDon = parsedStatus === 2 ? null : (normalizeOptionalSoDon(soDon) ?? null);
        const normSoQD = normalizeOptionalText(soQuyetDinh) ?? null;
        const normNgayQD = normalizeOptionalDate(ngayQuyetDinh) ?? null;
        const cleanAnhBangCapLai = normalizeOptionalText(anhBangCapLai) ?? null;

        let resolvedNgayChapThuan = null;
        let resolvedNgayCapLai = null;
        let resolvedNgayTuChoi = null;
        let resolvedLyDoTuChoi = null;

        if (parsedStatus === 1) {
            resolvedNgayChapThuan = normalizeOptionalDate(ngayChapThuan) || normNgayQD || todayStr;
            resolvedNgayCapLai = normalizeOptionalDate(ngayCapLai) || resolvedNgayChapThuan;
        } else if (parsedStatus === 2) {
            resolvedNgayTuChoi = normalizeOptionalDate(ngayTuChoi) || normNgayQD || todayStr;
            resolvedLyDoTuChoi = normalizeOptionalText(lyDoTuChoi) ?? null;
        }

        const baseMeta = parseJsonObject(duLieuToKhai);
        const normTaiLieus = normalizeTaiLieus(taiLieus ?? baseMeta.taiLieus);
        const mergedDuLieuToKhai =
            duLieuToKhai !== undefined || taiLieus !== undefined
                ? {
                      ...baseMeta,
                      ...(normTaiLieus !== undefined ? { taiLieus: normTaiLieus } : {}),
                  }
                : null;

        const newRecord = await DonCapLaiGCN_NH_VN.create(
            {
                idGCN_NH: gcn.id,
                soDon: normSoDon,
                maHoSoTTHC: normalizeOptionalText(maHoSoTTHC) ?? null,
                lanCapLai: resolvedLanCapLai,
                loaiCapLai: normalizeLoaiCapLai(loaiCapLai),
                lyDoCapLai: normalizeLyDoCapLai(lyDoCapLai) ?? null,
                chiTietLyDo: normalizeOptionalText(chiTietLyDo) ?? null,
                ngayNopYeuCau: normalizeOptionalDate(ngayNopYeuCau) ?? null,
                trangThaiDuyet: parsedStatus,
                ngayChapThuan: resolvedNgayChapThuan,
                ngayCapLai: resolvedNgayCapLai,
                soQuyetDinh: parsedStatus === 0 ? null : normSoQD,
                ngayQuyetDinh: parsedStatus === 0 ? null : normNgayQD,
                ngayTuChoi: resolvedNgayTuChoi,
                lyDoTuChoi: resolvedLyDoTuChoi,
                hanTraLoi: null,
                tuDongTuChoi: false,
                giayUyQuyenGoc: Boolean(giayUyQuyenGoc),
                maUyQuyen: normalizeOptionalText(maUyQuyen) ?? null,
                idGUQ: idGUQ ? Number(idGUQ) : null,
                anhBangCapLai: cleanAnhBangCapLai,
                duLieuToKhai: mergedDuLieuToKhai,
                ghiChu: normalizeOptionalText(ghiChu) ?? null,
                maNhanSuCapNhap: req.user?.maNhanSu || maNhanSuCapNhap || null,
            },
            { transaction }
        );

        // Tuyệt đối KHÔNG đóng băng gcn.bangGoc và KHÔNG tạo GCN mới;
        // Chỉ cập nhật ảnh bằng gốc nếu được chấp thuận và payload yêu cầu capNhatAnhBangGoc === true
        if (parsedStatus === 1 && parseBoolFlag(capNhatAnhBangGoc) && cleanAnhBangCapLai) {
            await gcn.update({ anhBang: cleanAnhBangCapLai }, { transaction });
        }

        await transaction.commit();

        return res.status(201).json({
            message:
                parsedStatus === 1
                    ? "Tạo và chấp thuận Đơn cấp lại GCN thành công!"
                    : "Tạo Đơn cấp lại GCN thành công!",
            data: newRecord,
            newDon: newRecord,
        });
    } catch (error) {
        if (transaction && !transaction.finished) {
            await transaction.rollback();
        }
        console.error("❌ Lỗi thêm Đơn cấp lại GCN VN:", error);
        return res.status(500).json({ message: error.message });
    }
};

/**
 * 4. CẬP NHẬT / XÉT DUYỆT (0/1/2) ĐƠN CẤP LẠI GCN NHÃN HIỆU VN
 * PUT/POST /api/application_cl_gcn_nh_vn/update
 */
export const updateApplication_CL_GCN_VN = async (req, res) => {
    const transaction = await sequelize.transaction();
    try {
        const body = req.body || {};
        const {
            id,
            idDonCapLaiGCN,
            soDon,
            maHoSoTTHC,
            lanCapLai,
            loaiCapLai,
            lyDoCapLai,
            chiTietLyDo,
            ngayNopYeuCau,
            trangThaiDuyet,
            ngayChapThuan,
            ngayCapLai,
            soQuyetDinh,
            ngayQuyetDinh,
            ngayTuChoi,
            lyDoTuChoi,
            giayUyQuyenGoc,
            maUyQuyen,
            idGUQ,
            anhBangCapLai,
            capNhatAnhBangGoc = false,
            duLieuToKhai,
            taiLieus,
            ghiChu,
            maNhanSuCapNhap,
        } = body;

        const targetId = id || idDonCapLaiGCN;
        if (!targetId) {
            await transaction.rollback();
            return res.status(400).json({ message: "Thiếu ID Đơn cấp lại GCN cần cập nhật!" });
        }

        const record = await DonCapLaiGCN_NH_VN.findByPk(targetId, {
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
        if (!record) {
            await transaction.rollback();
            return res.status(404).json({ message: "Không tìm thấy Đơn cấp lại GCN tương ứng!" });
        }

        const currentStatus = Number(record.trangThaiDuyet);
        const hasNextStatus = trangThaiDuyet !== undefined && trangThaiDuyet !== null && trangThaiDuyet !== "";
        const nextStatus = hasNextStatus ? Number(trangThaiDuyet) : currentStatus;
        if (![0, 1, 2].includes(nextStatus)) {
            await transaction.rollback();
            return res.status(400).json({ message: "trangThaiDuyet không hợp lệ (0, 1 hoặc 2)." });
        }

        const todayStr = todayVN();
        const incomingSoDon = normalizeOptionalSoDon(soDon);
        const resolvedSoDon = nextStatus === 2 ? null : (incomingSoDon !== undefined ? incomingSoDon : record.soDon);
        const incomingSoQD = normalizeOptionalText(soQuyetDinh);
        const resolvedSoQD = incomingSoQD !== undefined ? incomingSoQD : record.soQuyetDinh;
        const incomingNgayQD = normalizeOptionalDate(ngayQuyetDinh);
        const resolvedNgayQD = incomingNgayQD !== undefined ? incomingNgayQD : record.ngayQuyetDinh;
        const resolvedAnhBangCapLai =
            anhBangCapLai !== undefined ? normalizeOptionalText(anhBangCapLai) : record.anhBangCapLai;

        const updateData = {
            soDon: resolvedSoDon,
            ...(maHoSoTTHC !== undefined ? { maHoSoTTHC: normalizeOptionalText(maHoSoTTHC) } : {}),
            ...(lanCapLai !== undefined && lanCapLai !== null && String(lanCapLai).trim() !== ""
                ? { lanCapLai: Number(lanCapLai) }
                : {}),
            ...(loaiCapLai !== undefined ? { loaiCapLai: normalizeLoaiCapLai(loaiCapLai) } : {}),
            ...(lyDoCapLai !== undefined ? { lyDoCapLai: normalizeLyDoCapLai(lyDoCapLai) } : {}),
            ...(chiTietLyDo !== undefined ? { chiTietLyDo: normalizeOptionalText(chiTietLyDo) } : {}),
            ...(ngayNopYeuCau !== undefined ? { ngayNopYeuCau: normalizeOptionalDate(ngayNopYeuCau) } : {}),
            ...(giayUyQuyenGoc !== undefined ? { giayUyQuyenGoc: Boolean(giayUyQuyenGoc) } : {}),
            ...(maUyQuyen !== undefined ? { maUyQuyen: normalizeOptionalText(maUyQuyen) } : {}),
            ...(idGUQ !== undefined ? { idGUQ: idGUQ ? Number(idGUQ) : null } : {}),
            ...(anhBangCapLai !== undefined ? { anhBangCapLai: resolvedAnhBangCapLai } : {}),
            ...(ghiChu !== undefined ? { ghiChu: normalizeOptionalText(ghiChu) } : {}),
            maNhanSuCapNhap: req.user?.maNhanSu || maNhanSuCapNhap || record.maNhanSuCapNhap,
            trangThaiDuyet: nextStatus,
        };

        if (duLieuToKhai !== undefined || taiLieus !== undefined) {
            const existingMeta = parseJsonObject(record.duLieuToKhai);
            const incomingMeta = duLieuToKhai !== undefined ? parseJsonObject(duLieuToKhai) : {};
            const normTaiLieus = normalizeTaiLieus(taiLieus !== undefined ? taiLieus : incomingMeta.taiLieus);
            updateData.duLieuToKhai = {
                ...existingMeta,
                ...incomingMeta,
                ...(normTaiLieus !== undefined ? { taiLieus: normTaiLieus } : {}),
            };
        }

        if (nextStatus === 1) {
            const resolvedNgayChapThuan =
                normalizeOptionalDate(ngayChapThuan) ||
                resolvedNgayQD ||
                record.ngayChapThuan ||
                todayStr;
            updateData.ngayChapThuan = resolvedNgayChapThuan;
            updateData.ngayCapLai =
                normalizeOptionalDate(ngayCapLai) || record.ngayCapLai || resolvedNgayChapThuan;
            updateData.soQuyetDinh = resolvedSoQD;
            updateData.ngayQuyetDinh = resolvedNgayQD;
            updateData.ngayTuChoi = null;
            updateData.lyDoTuChoi = null;
            updateData.hanTraLoi = null;
            updateData.tuDongTuChoi = false;
        } else if (nextStatus === 2) {
            updateData.soDon = null;
            updateData.ngayChapThuan = null;
            updateData.ngayCapLai = null;
            updateData.hanTraLoi = null;
            updateData.ngayTuChoi =
                normalizeOptionalDate(ngayTuChoi) || resolvedNgayQD || record.ngayTuChoi || todayStr;
            updateData.lyDoTuChoi =
                lyDoTuChoi !== undefined ? normalizeOptionalText(lyDoTuChoi) : record.lyDoTuChoi;
            updateData.soQuyetDinh = resolvedSoQD;
            updateData.ngayQuyetDinh = resolvedNgayQD;
            updateData.tuDongTuChoi = false;
        } else {
            updateData.ngayChapThuan = null;
            updateData.ngayCapLai = null;
            updateData.ngayTuChoi = null;
            updateData.lyDoTuChoi = null;
            updateData.soQuyetDinh = resolvedSoQD;
            updateData.ngayQuyetDinh = resolvedNgayQD;
            updateData.tuDongTuChoi = false;
        }

        await record.update(updateData, { transaction });

        if (nextStatus === 0) {
            await syncActiveHanTraLoiCapLaiGCN_VN(record.id, transaction);
        }

        if (nextStatus === 1 && parseBoolFlag(capNhatAnhBangGoc) && resolvedAnhBangCapLai) {
            const gcn = await GCN_NH.findByPk(record.idGCN_NH, {
                transaction,
                lock: transaction.LOCK.UPDATE,
            });
            if (gcn) {
                await gcn.update({ anhBang: resolvedAnhBangCapLai }, { transaction });
            }
        }

        await record.reload({ transaction });
        await transaction.commit();

        return res.status(200).json({
            message: "Cập nhật Đơn cấp lại GCN thành công!",
            data: record,
        });
    } catch (error) {
        if (transaction && !transaction.finished) {
            await transaction.rollback();
        }
        console.error("❌ Lỗi cập nhật Đơn cấp lại GCN VN:", error);
        return res.status(500).json({ message: error.message });
    }
};

/**
 * 5. XÓA ĐƠN CẤP LẠI GCN NHÃN HIỆU VN
 * POST /api/application_cl_gcn_nh_vn/delete | DELETE /api/application_cl_gcn_nh_vn/delete/:id
 */
export const deleteApplication_CL_GCN_VN = async (req, res) => {
    const transaction = await sequelize.transaction();
    try {
        const targetId = req.params?.id || req.body?.id || req.body?.idDonCapLaiGCN;
        if (!targetId) {
            await transaction.rollback();
            return res.status(400).json({ message: "Thiếu ID Đơn cấp lại GCN cần xóa!" });
        }

        const record = await DonCapLaiGCN_NH_VN.findByPk(targetId, {
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
        if (!record) {
            await transaction.rollback();
            return res.status(404).json({ message: "Không tìm thấy Đơn cấp lại GCN!" });
        }

        await LichSuPhanHoiCapLaiGCN_NH_VN.destroy({
            where: { idDonCapLaiGCN: targetId },
            transaction,
        });
        await record.destroy({ transaction });
        await transaction.commit();

        return res.status(200).json({
            message: "Đã xóa Đơn cấp lại GCN thành công!",
            data: { id: Number(targetId) },
        });
    } catch (error) {
        if (transaction && !transaction.finished) {
            await transaction.rollback();
        }
        console.error("❌ Lỗi xóa Đơn cấp lại GCN VN:", error);
        return res.status(500).json({ message: error.message });
    }
};

/**
 * 6. VÒNG PHẢN HỒI VỚI CỤC SHTT (ĐƠN CẤP LẠI GCN VN)
 * - POST /api/application_cl_gcn_nh_vn/feedback/add
 * - PUT/POST /api/application_cl_gcn_nh_vn/feedback/update
 * - POST /api/application_cl_gcn_nh_vn/feedback/delete
 */
const upsertFeedbackCapLaiCore = async (req, res, forceCreate = null) => {
    const transaction = await sequelize.transaction();
    try {
        const body = req.body || {};
        const idDonCapLaiGCN = body.idDonCapLaiGCN ?? body.idDonCapLai ?? body.donCapLaiGCNId;
        const phanHoiId = forceCreate === true ? null : (body.id ?? body.phanHoiId ?? null);

        if (!idDonCapLaiGCN) {
            await transaction.rollback();
            return res.status(400).json({ message: "Thiếu idDonCapLaiGCN." });
        }
        if (forceCreate === false && !phanHoiId) {
            await transaction.rollback();
            return res.status(400).json({ message: "Thiếu id vòng phản hồi cần cập nhật." });
        }

        const don = await DonCapLaiGCN_NH_VN.findByPk(idDonCapLaiGCN, {
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
        if (!don) {
            await transaction.rollback();
            return res.status(404).json({ message: "Không tìm thấy Đơn cấp lại GCN." });
        }

        const normalizedNgayThongBao =
            body.ngayThongBao !== undefined
                ? normalizeOptionalDate(body.ngayThongBao)
                : body.ngayNhanThongBao !== undefined
                ? normalizeOptionalDate(body.ngayNhanThongBao)
                : undefined;

        const incomingSoThang =
            body.soThangGiaHan !== undefined && body.soThangGiaHan !== null && body.soThangGiaHan !== ""
                ? Number(body.soThangGiaHan)
                : undefined;

        const maNhanSuCapNhap = req.user?.maNhanSu || body.maNhanSuCapNhap || null;

        let phanHoi;
        if (!phanHoiId) {
            if (Number(don.trangThaiDuyet) === 1) {
                await transaction.rollback();
                return res.status(400).json({ message: "Đơn đã được chấp thuận, không thể thêm vòng thông báo mới." });
            }
            if (!normalizedNgayThongBao) {
                await transaction.rollback();
                return res.status(400).json({ message: "Thiếu ngày thông báo (ngayThongBao)." });
            }
            const soThang = incomingSoThang !== undefined ? incomingSoThang : 2;
            const computedHan =
                normalizeOptionalDate(body.hanTraLoi) || addMonths(normalizedNgayThongBao, soThang);

            if (!computedHan || String(computedHan) < String(normalizedNgayThongBao)) {
                await transaction.rollback();
                return res.status(400).json({ message: "Hạn trả lời không hợp lệ (nhỏ hơn ngày thông báo)." });
            }

            const maxLan =
                (await LichSuPhanHoiCapLaiGCN_NH_VN.max("lanThongBao", { where: { idDonCapLaiGCN }, transaction })) || 0;

            phanHoi = await LichSuPhanHoiCapLaiGCN_NH_VN.create(
                {
                    idDonCapLaiGCN: don.id,
                    lanThongBao: maxLan + 1,
                    soThongBao: normalizeOptionalText(body.soThongBao) ?? null,
                    ngayThongBao: normalizedNgayThongBao,
                    soThangGiaHan: soThang,
                    hanTraLoi: computedHan,
                    ngayTraLoi: normalizeOptionalDate(body.ngayTraLoi) ?? null,
                    noiDungThongBao: normalizeOptionalText(body.noiDungThongBao) ?? null,
                    noiDungTraLoi: normalizeOptionalText(body.noiDungTraLoi) ?? null,
                    ketQua: normalizeOptionalText(body.ketQua) ?? null,
                    ghiChu: normalizeOptionalText(body.ghiChu) ?? null,
                    tenFileThongBao: normalizeOptionalText(body.tenFileThongBao) ?? null,
                    linkFileThongBao: normalizeOptionalText(body.linkFileThongBao) ?? null,
                    tenFileTraLoi: normalizeOptionalText(body.tenFileTraLoi) ?? null,
                    linkFileTraLoi: normalizeOptionalText(body.linkFileTraLoi) ?? null,
                    maNhanSuCapNhap,
                },
                { transaction }
            );
        } else {
            phanHoi = await LichSuPhanHoiCapLaiGCN_NH_VN.findOne({
                where: { id: phanHoiId, idDonCapLaiGCN },
                transaction,
                lock: transaction.LOCK.UPDATE,
            });
            if (!phanHoi) {
                await transaction.rollback();
                return res.status(404).json({ message: "Không tìm thấy vòng phản hồi." });
            }

            const nextNgayTB =
                normalizedNgayThongBao !== undefined ? normalizedNgayThongBao : phanHoi.ngayThongBao;
            const nextSoThang =
                incomingSoThang !== undefined ? incomingSoThang : phanHoi.soThangGiaHan;

            let nextHan = phanHoi.hanTraLoi;
            if (body.hanTraLoi !== undefined) {
                nextHan = normalizeOptionalDate(body.hanTraLoi) || (nextNgayTB ? addMonths(nextNgayTB, nextSoThang) : null);
            } else if ((normalizedNgayThongBao !== undefined || incomingSoThang !== undefined) && nextNgayTB) {
                nextHan = addMonths(nextNgayTB, nextSoThang);
            }

            if (!nextNgayTB || !nextHan || String(nextHan) < String(nextNgayTB)) {
                await transaction.rollback();
                return res.status(400).json({ message: "Hạn trả lời không hợp lệ (thiếu hoặc nhỏ hơn ngày thông báo)." });
            }

            await phanHoi.update(
                {
                    ...(body.soThongBao !== undefined ? { soThongBao: normalizeOptionalText(body.soThongBao) } : {}),
                    ngayThongBao: nextNgayTB,
                    soThangGiaHan: nextSoThang,
                    hanTraLoi: nextHan,
                    ...(body.ngayTraLoi !== undefined ? { ngayTraLoi: normalizeOptionalDate(body.ngayTraLoi) } : {}),
                    ...(body.noiDungThongBao !== undefined ? { noiDungThongBao: normalizeOptionalText(body.noiDungThongBao) } : {}),
                    ...(body.noiDungTraLoi !== undefined ? { noiDungTraLoi: normalizeOptionalText(body.noiDungTraLoi) } : {}),
                    ...(body.ketQua !== undefined ? { ketQua: normalizeOptionalText(body.ketQua) } : {}),
                    ...(body.ghiChu !== undefined ? { ghiChu: normalizeOptionalText(body.ghiChu) } : {}),
                    ...(body.tenFileThongBao !== undefined ? { tenFileThongBao: normalizeOptionalText(body.tenFileThongBao) } : {}),
                    ...(body.linkFileThongBao !== undefined ? { linkFileThongBao: normalizeOptionalText(body.linkFileThongBao) } : {}),
                    ...(body.tenFileTraLoi !== undefined ? { tenFileTraLoi: normalizeOptionalText(body.tenFileTraLoi) } : {}),
                    ...(body.linkFileTraLoi !== undefined ? { linkFileTraLoi: normalizeOptionalText(body.linkFileTraLoi) } : {}),
                    maNhanSuCapNhap: maNhanSuCapNhap || phanHoi.maNhanSuCapNhap,
                },
                { transaction }
            );
        }

        let reopened = false;
        if (body.reopenIfAutoRejected === true && Number(don.trangThaiDuyet) === 2 && don.tuDongTuChoi) {
            await don.update(
                { trangThaiDuyet: 0, tuDongTuChoi: false, ngayTuChoi: null, lyDoTuChoi: null },
                { transaction }
            );
            reopened = true;
        }

        const hanTraLoi = await syncActiveHanTraLoiCapLaiGCN_VN(idDonCapLaiGCN, transaction);
        await don.reload({ transaction });
        await transaction.commit();

        return res.status(200).json({
            message: reopened ? "Đã lưu vòng phản hồi và mở lại Đơn cấp lại GCN." : "Lưu vòng phản hồi thành công.",
            phanHoi,
            data: phanHoi,
            hanTraLoi,
            reopened,
            donCapLaiGCN: {
                id: don.id,
                trangThaiDuyet: don.trangThaiDuyet,
                tuDongTuChoi: don.tuDongTuChoi,
                hanTraLoi: don.hanTraLoi,
            },
        });
    } catch (error) {
        if (transaction && !transaction.finished) {
            await transaction.rollback();
        }
        console.error("❌ Lỗi lưu vòng phản hồi Đơn cấp lại GCN VN:", error);
        return res.status(500).json({ message: error.message });
    }
};

export const addFeedbackCapLaiGCN_VN = (req, res) => upsertFeedbackCapLaiCore(req, res, true);
export const updateFeedbackCapLaiGCN_VN = (req, res) => upsertFeedbackCapLaiCore(req, res, false);
export const saveFeedbackCapLaiGCN_VN = (req, res) => upsertFeedbackCapLaiCore(req, res, null);

export const deleteFeedbackCapLaiGCN_VN = async (req, res) => {
    const transaction = await sequelize.transaction();
    try {
        const phanHoiId = req.params?.phanHoiId || req.body?.id || req.body?.phanHoiId;
        if (!phanHoiId) {
            await transaction.rollback();
            return res.status(400).json({ message: "Thiếu id vòng phản hồi cần xóa." });
        }

        const phanHoi = await LichSuPhanHoiCapLaiGCN_NH_VN.findByPk(phanHoiId, { transaction });
        if (!phanHoi) {
            await transaction.rollback();
            return res.status(404).json({ message: "Không tìm thấy vòng phản hồi." });
        }

        const idDonCapLaiGCN = phanHoi.idDonCapLaiGCN;
        const don = await DonCapLaiGCN_NH_VN.findByPk(idDonCapLaiGCN, {
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
        if (!don) {
            await transaction.rollback();
            return res.status(404).json({ message: "Không tìm thấy Đơn cấp lại GCN." });
        }
        if (Number(don.trangThaiDuyet) === 1) {
            await transaction.rollback();
            return res.status(400).json({ message: "Đơn đã được chấp thuận, không thể xóa vòng phản hồi." });
        }

        await phanHoi.destroy({ transaction });

        const remaining = await LichSuPhanHoiCapLaiGCN_NH_VN.findAll({
            where: { idDonCapLaiGCN },
            attributes: ["id", "lanThongBao"],
            order: [
                ["lanThongBao", "ASC"],
                ["id", "ASC"],
            ],
            transaction,
        });
        for (let i = 0; i < remaining.length; i++) {
            if (remaining[i].lanThongBao !== i + 1) {
                await remaining[i].update({ lanThongBao: i + 1 }, { transaction });
            }
        }

        const hanTraLoi = await syncActiveHanTraLoiCapLaiGCN_VN(idDonCapLaiGCN, transaction);
        await transaction.commit();

        return res.status(200).json({
            message: "Đã xóa vòng phản hồi thành công.",
            data: { id: Number(phanHoiId), idDonCapLaiGCN },
            hanTraLoi,
        });
    } catch (error) {
        if (transaction && !transaction.finished) {
            await transaction.rollback();
        }
        console.error("❌ Lỗi xóa vòng phản hồi Đơn cấp lại GCN VN:", error);
        return res.status(500).json({ message: error.message });
    }
};
