import { Op, literal, fn, col } from "sequelize";
import { sequelize } from "../../config/db.js";
import { sendGenericNotification } from "../../utils/notificationHelper.js";
import { NhanHieu } from "../../models/nhanHieuModel.js";
import { KhachHangCuoi } from "../../models/khanhHangCuoiModel.js";
import { DoiTac } from "../../models/doiTacModel.js";
import { QuocGia } from "../../models/quocGiaModel.js";
import { GiayUyQuyen } from "../../models/GiayUyQuyenModel.js";
import { NhanSu } from "../../models/nhanSuModel.js";
import { GCN_NH } from "../../models/GCN_NHModel.js";
import { DonGiaHan_NH_VN } from "../../models/VN_GiaHan_NH/donGiaHanNH_VNModel.js";
import { TaiLieuGH_NH_VN } from "../../models/VN_GiaHan_NH/taiLieuGH_NH_VN_Model.js";
import { LichSuPhanHoiGiaHan_NH_VN } from "../../models/VN_GiaHan_NH/lichSuPhanHoiGiaHanNH_VNModel.js";
import { computeRenewalDates } from "../../utils/gcnDateHelper.js";
import { todayVN } from "../NH_VN_SD/donSuaDoi_NH_VNController.js";

const parseBoolFlag = (val) => val === true || val === "true" || val === 1 || val === "1";

const normalizeOptionalText = (val) => {
    if (val === undefined) return undefined;
    if (val === null) return null;
    const trimmed = String(val).trim();
    return trimmed === "" ? null : trimmed;
};

const normalizeOptionalDate = normalizeOptionalText;

const parseJsonObject = (raw) => {
    if (!raw) return {};
    if (typeof raw === "string") {
        try {
            const p = JSON.parse(raw);
            return p && typeof p === "object" ? p : {};
        } catch {
            return {};
        }
    }
    return typeof raw === "object" ? raw : {};
};

const addDays = (dateStr, days) => {
    const d = new Date(`${dateStr}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
};

const buildTokensSearch = (val, field) => {
    if (!val) return undefined;
    const tokens = String(val).trim().split(/\s+/).filter(Boolean);
    if (!tokens.length) return undefined;
    if (tokens.length === 1) return { [field]: { [Op.like]: `%${tokens[0]}%` } };
    return {
        [Op.and]: tokens.map((tok) => ({ [field]: { [Op.like]: `%${tok}%` } })),
    };
};

const buildCustomerSearch = (val) => {
    if (!val) return undefined;
    const tokens = String(val).trim().split(/\s+/).filter(Boolean);
    if (!tokens.length) return undefined;
    if (tokens.length === 1) {
        return {
            [Op.or]: [
                { tenKhachHang: { [Op.like]: `%${tokens[0]}%` } },
                { maKhachHang: { [Op.like]: `%${tokens[0]}%` } },
            ],
        };
    }
    return {
        [Op.and]: tokens.map((tok) => ({
            [Op.or]: [
                { tenKhachHang: { [Op.like]: `%${tok}%` } },
                { maKhachHang: { [Op.like]: `%${tok}%` } },
            ],
        })),
    };
};

const buildPartnerSearch = (val) => {
    if (!val) return undefined;
    const tokens = String(val).trim().split(/\s+/).filter(Boolean);
    if (!tokens.length) return undefined;
    if (tokens.length === 1) {
        return {
            [Op.or]: [
                { tenDoiTac: { [Op.like]: `%${tokens[0]}%` } },
                { maDoiTac: { [Op.like]: `%${tokens[0]}%` } },
            ],
        };
    }
    return {
        [Op.and]: tokens.map((tok) => ({
            [Op.or]: [
                { tenDoiTac: { [Op.like]: `%${tok}%` } },
                { maDoiTac: { [Op.like]: `%${tok}%` } },
            ],
        })),
    };
};

/**
 * Đồng bộ DonGiaHan_NH_VN.hanTraLoi theo vòng phản hồi mới nhất chưa trả lời.
 */
export const syncActiveHanTraLoiGiaHan_VN = async (idDonGiaHan, transaction = null) => {
    const don = await DonGiaHan_NH_VN.findByPk(idDonGiaHan, {
        attributes: ["id", "trangThaiDuyet"],
        transaction,
    });
    if (!don) return null;

    let nextHan = null;
    if (Number(don.trangThaiDuyet) === 0) {
        const latestUnanswered = await LichSuPhanHoiGiaHan_NH_VN.findOne({
            where: { idDonGiaHan, ngayTraLoi: { [Op.is]: null } },
            attributes: ["id", "lanThongBao", "hanTraLoi"],
            order: [["lanThongBao", "DESC"], ["id", "DESC"]],
            transaction,
        });
        nextHan = latestUnanswered?.hanTraLoi || null;
    }
    await DonGiaHan_NH_VN.update({ hanTraLoi: nextHan }, { where: { id: idDonGiaHan }, transaction });
    return nextHan;
};

let lastAutoRejectGHVNAt = 0;
const AUTO_REJECT_GH_VN_THROTTLE_MS = 60 * 1000;

/**
 * Tự động chuyển Từ chối các đơn gia hạn GCN VN đang chờ (0) đã quá hạn trả lời Cục SHTT.
 */
export const autoRejectExpiredDonGiaHan_VN = async ({ force = false, id = null } = {}) => {
    const now = Date.now();
    if (!id && !force && now - lastAutoRejectGHVNAt < AUTO_REJECT_GH_VN_THROTTLE_MS) return 0;
    if (!id) lastAutoRejectGHVNAt = now;

    try {
        const tbl = DonGiaHan_NH_VN.getTableName();
        const tblName = typeof tbl === "string" ? tbl : tbl.tableName;
        const [, meta] = await sequelize.query(
            `UPDATE \`${tblName}\`
             SET trangThaiDuyet = 2,
                 tuDongTuChoi = 1,
                 ngayChapThuan = NULL,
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
        console.error("❌ autoRejectExpiredDonGiaHan_VN:", err.message);
        return 0;
    }
};

/**
 * Kiểm tra xem có đơn gia hạn lần sau đã duyệt (trangThaiDuyet = 1) trên cùng GCN hay không
 */
const hasLaterApprovedRenewal = async (record, transaction) => {
    if (!record?.idGCN_NH) return false;
    const countLater = await DonGiaHan_NH_VN.count({
        where: {
            idGCN_NH: record.idGCN_NH,
            trangThaiDuyet: 1,
            id: { [Op.ne]: record.id },
            [Op.or]: [
                { lanGiaHan: { [Op.gt]: Number(record.lanGiaHan) || 1 } },
                {
                    lanGiaHan: Number(record.lanGiaHan) || 1,
                    id: { [Op.gt]: record.id },
                },
            ],
        },
        transaction,
    });
    return countLater > 0;
};

/**
 * Hoàn nguyên ngày hết hạn / hạn gia hạn của GCN về snapshot cũ nếu chưa có lần gia hạn sau duyệt
 */
const rollbackGCNDatesIfAllowed = async (record, gcn, transaction) => {
    if (!record || !gcn) return;
    if (Number(record.trangThaiDuyet) !== 1) return;
    if (record.ngayHetHanCu === undefined && record.hanGiaHanCu === undefined) return;
    if (record.ngayHetHanCu === null && record.hanGiaHanCu === null) return;

    const hasLater = await hasLaterApprovedRenewal(record, transaction);
    if (hasLater) return;

    await gcn.update(
        {
            ngayHetHanBang: record.ngayHetHanCu ?? gcn.ngayHetHanBang,
            hanGiaHan: record.hanGiaHanCu ?? gcn.hanGiaHan,
        },
        { transaction }
    );
};

/**
 * Helper duyệt Chấp thuận (trangThaiDuyet = 1) cho Đơn gia hạn GCN VN
 */
const approveDonGiaHan_VN = async (record, gcn, payload = {}, transaction) => {
    const ngayChapThuan =
        normalizeOptionalDate(payload.ngayChapThuan) ||
        normalizeOptionalDate(payload.ngayQuyetDinhGiaHan) ||
        normalizeOptionalDate(payload.ngayQuyetDinh) ||
        record.ngayChapThuan ||
        record.ngayQuyetDinhGiaHan ||
        todayVN();

    const incomingSoQD = normalizeOptionalText(payload.soQuyetDinh);
    const resolvedSoQuyetDinh = incomingSoQD !== undefined ? incomingSoQD : (record.soQuyetDinh ?? null);
    const incomingNgayQD = normalizeOptionalDate(payload.ngayQuyetDinh);
    const resolvedNgayQuyetDinh = incomingNgayQD !== undefined ? incomingNgayQD : (record.ngayQuyetDinh ?? ngayChapThuan);

    const shouldSnapshotOld = record.ngayHetHanCu === null || record.ngayHetHanCu === undefined;
    const ngayHetHanCu = shouldSnapshotOld ? (gcn.ngayHetHanBang || null) : record.ngayHetHanCu;
    const hanGiaHanCu = shouldSnapshotOld ? (gcn.hanGiaHan || null) : record.hanGiaHanCu;

    const { ngayHetHanMoi, hanGiaHanMoi } = computeRenewalDates({
        currentNgayHetHanBang: ngayHetHanCu ?? gcn.ngayHetHanBang,
        ngayNopDon: gcn.ngayNopDon,
        customNgayHetHanMoi: normalizeOptionalDate(payload.ngayHetHanMoi),
        customHanGiaHanMoi: normalizeOptionalDate(payload.hanGiaHanMoi),
    });

    if (ngayHetHanMoi) {
        await gcn.update(
            {
                ngayHetHanBang: ngayHetHanMoi,
                hanGiaHan: hanGiaHanMoi,
                tinhTrangPhapLy: "CON_HIEU_LUC",
            },
            { transaction }
        );
    }

    await record.update(
        {
            trangThaiDuyet: 1,
            ngayChapThuan,
            ngayQuyetDinhGiaHan: payload.ngayQuyetDinhGiaHan ?? record.ngayQuyetDinhGiaHan ?? ngayChapThuan,
            soQuyetDinh: resolvedSoQuyetDinh,
            ngayQuyetDinh: resolvedNgayQuyetDinh,
            ngayHetHanCu,
            hanGiaHanCu,
            ngayHetHanMoi: normalizeOptionalDate(payload.ngayHetHanMoi) ?? ngayHetHanMoi ?? record.ngayHetHanMoi,
            hanGiaHanMoi: normalizeOptionalDate(payload.hanGiaHanMoi) ?? hanGiaHanMoi ?? record.hanGiaHanMoi,
            ngayTuChoi: null,
            lyDoTuChoi: null,
            hanTraLoi: null,
            tuDongTuChoi: false,
        },
        { transaction }
    );
};

/**
 * 1. DANH SÁCH ĐƠN GIA HẠN GCN NHÃN HIỆU VN (SQL WHERE + Pagination)
 * POST /api/application_gh_nh_vn/list
 */
export const getAllApplication_GH_VN = async (req, res) => {
    try {
        await autoRejectExpiredDonGiaHan_VN();

        const body = req.body || {};
        const {
            soBang,
            searchText,
            customerName,
            partnerName,
            brandName,
            trangThaiDuyet,
            phamViGiaHan,
            idGCN_NH,
            filterCondition = {},
            pageIndex = 1,
            pageSize = 20,
        } = body;

        const safePageIndex = Math.max(Number(pageIndex) || 1, 1);
        const safePageSize = Math.min(Math.max(Number(pageSize) || 20, 1), 5000);
        const offset = (safePageIndex - 1) * safePageSize;

        const searchTerm = String(searchText || soBang || "").trim();
        const effectiveCustomerName = customerName || body.tenKhachHang || body.maKhachHang;
        const effectivePartnerName = partnerName || body.tenDoiTac || body.maDoiTac;
        const effectiveBrandName = brandName || body.tenNhanHieu || body.maNhanHieu;

        const hanTraLoiFilter = body.hanTraLoiFilter ?? filterCondition.hanTraLoiFilter;
        const sortByHanTraLoi = body.sortByHanTraLoi ?? filterCondition.sortByHanTraLoi;
        const selectedField = body.selectedField ?? filterCondition.selectedField;
        const fromDate = body.fromDate ?? filterCondition.fromDate;
        const toDate = body.toDate ?? filterCondition.toDate;

        const whereCondition = {};

        if (idGCN_NH) {
            whereCondition.idGCN_NH = Number(idGCN_NH);
        }
        if (trangThaiDuyet !== undefined && trangThaiDuyet !== null && trangThaiDuyet !== "") {
            whereCondition.trangThaiDuyet = Number(trangThaiDuyet);
        }
        if (phamViGiaHan) {
            whereCondition.phamViGiaHan = String(phamViGiaHan).trim().toUpperCase();
        }
        if (searchTerm) {
            whereCondition[Op.or] = [
                { soDon: { [Op.like]: `%${searchTerm}%` } },
                { maHoSoTTHC: { [Op.like]: `%${searchTerm}%` } },
                { soQuyetDinh: { [Op.like]: `%${searchTerm}%` } },
                { "$gcn.soBang$": { [Op.like]: `%${searchTerm}%` } },
                { "$gcn.soDon$": { [Op.like]: `%${searchTerm}%` } },
                { "$gcn.maHoSo$": { [Op.like]: `%${searchTerm}%` } },
            ];
        }

        if (hanTraLoiFilter) {
            const today = todayVN();
            if (["<3", "<7", "<15", "<30"].includes(hanTraLoiFilter)) {
                whereCondition.hanTraLoi = { [Op.between]: [today, addDays(today, Number(hanTraLoiFilter.slice(1)))] };
            } else if (hanTraLoiFilter === "overdue") {
                whereCondition.hanTraLoi = { [Op.lt]: today };
            }
        }

        const ALLOWED_DATE_FIELDS = new Set(["ngayNopYCGiaHan", "ngayChapThuan", "ngayDangBa", "hanTraLoi"]);
        if (selectedField && ALLOWED_DATE_FIELDS.has(selectedField) && (fromDate || toDate)) {
            if (fromDate && toDate) {
                whereCondition[selectedField] = { [Op.between]: [fromDate, toDate] };
            } else if (fromDate) {
                whereCondition[selectedField] = { [Op.gte]: fromDate };
            } else if (toDate) {
                whereCondition[selectedField] = { [Op.lte]: toDate };
            }
        }

        const order = [];
        if (sortByHanTraLoi) {
            order.push([literal("`DonGiaHan_NH_VN`.`hanTraLoi` IS NULL"), "ASC"]);
            order.push(["hanTraLoi", String(sortByHanTraLoi).toLowerCase() === "desc" ? "DESC" : "ASC"]);
        }
        order.push(["updatedAt", "DESC"], ["createdAt", "DESC"]);

        const { count: totalItems, rows } = await DonGiaHan_NH_VN.findAndCountAll({
            where: whereCondition,
            attributes: { exclude: ["duLieuToKhai"] },
            distinct: true,
            col: "id",
            subQuery: false,
            include: [
                {
                    model: GCN_NH,
                    as: "gcn",
                    required: !!(effectiveBrandName || effectiveCustomerName || effectivePartnerName),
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
                        "tinhTrangPhapLy",
                    ],
                    include: [
                        {
                            model: NhanHieu,
                            as: "NhanHieu",
                            attributes: ["tenNhanHieu", "linkAnh"],
                            required: !!effectiveBrandName,
                            where: buildTokensSearch(effectiveBrandName, "tenNhanHieu"),
                        },
                        {
                            model: KhachHangCuoi,
                            as: "KhachHangCuoi",
                            attributes: ["tenKhachHang", "maKhachHang"],
                            required: !!effectiveCustomerName,
                            where: buildCustomerSearch(effectiveCustomerName),
                        },
                        {
                            model: DoiTac,
                            as: "DoiTac",
                            attributes: ["tenDoiTac", "maDoiTac"],
                            required: !!effectivePartnerName,
                            where: buildPartnerSearch(effectivePartnerName),
                        },
                    ],
                },
            ],
            order,
            limit: safePageSize,
            offset,
        });

        const pagedIds = rows.map((r) => r.id);
        const phanHoiStats = pagedIds.length
            ? await LichSuPhanHoiGiaHan_NH_VN.findAll({
                  attributes: [
                      "idDonGiaHan",
                      [fn("COUNT", col("id")), "soLan"],
                      [fn("SUM", literal("CASE WHEN ngayTraLoi IS NULL THEN 1 ELSE 0 END")), "chuaTraLoi"],
                  ],
                  where: { idDonGiaHan: { [Op.in]: pagedIds } },
                  group: ["idDonGiaHan"],
                  raw: true,
              })
            : [];
        const phanHoiMap = new Map(phanHoiStats.map((s) => [s.idDonGiaHan, s]));

        const data = rows.map((r) => {
            const plain = r.toJSON();
            const stat = phanHoiMap.get(plain.id);
            plain.soLanThongBaoCuc = Number(stat?.soLan) || 0;
            plain.dangChoTraLoiCuc = (Number(stat?.chuaTraLoi) || 0) > 0;
            plain.soQuyetDinh = Number(plain.trangThaiDuyet) === 0 ? null : (plain.soQuyetDinh || null);
            plain.ngayQuyetDinh = Number(plain.trangThaiDuyet) === 0 ? null : (plain.ngayQuyetDinh || null);
            return plain;
        });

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
        console.error("❌ Lỗi khi lấy danh sách đơn gia hạn:", error);
        return res.status(500).json({
            message: "Lỗi khi lấy danh sách đơn gia hạn",
            error: error.message,
        });
    }
};

/**
 * 2. CHI TIẾT ĐƠN GIA HẠN GCN NHÃN HIỆU VN
 * POST /api/application_gh_nh_vn/detail | GET /api/application_gh_nh_vn/detail/:id | POST /api/application_gh_nh_vn/fulldetail
 */
export const getApplicationById_GH_VN = async (req, res) => {
    try {
        const id = req.params?.id || req.body?.id || req.body?.maDonGiaHan || req.query?.id;

        if (!id) {
            return res.status(400).json({
                message: "Thiếu id đơn gia hạn!",
            });
        }

        await autoRejectExpiredDonGiaHan_VN({ id: Number(id) });
        await autoRejectExpiredDonGiaHan_VN();

        const donGiaHan_NH_VN = await DonGiaHan_NH_VN.findByPk(id, {
            include: [
                {
                    model: TaiLieuGH_NH_VN,
                    as: "TaiLieuGH_NH_VN",
                    attributes: ["maTaiLieu", "tenTaiLieu", "linkTaiLieu", "trangThai"],
                },
                {
                    model: GiayUyQuyen,
                    as: "giayUyQuyen",
                    required: false,
                },
                {
                    model: LichSuPhanHoiGiaHan_NH_VN,
                    as: "lichSuPhanHoi",
                    required: false,
                },
                {
                    model: GCN_NH,
                    as: "gcn",
                    attributes: [
                        "id",
                        "soBang",
                        "soDon",
                        "maHoSo",
                        "maNhanHieu",
                        "ngayCapBang",
                        "ngayHetHanBang",
                        "hanGiaHan",
                        "idKhachHang",
                        "idDoiTac",
                        "idGUQ",
                        "ngayNopDon",
                        "ghiChu",
                        "dsNhomSPDV",
                        "tinhTrangPhapLy",
                        "bangGoc",
                    ],
                    include: [
                        { model: NhanHieu, as: "NhanHieu", required: false, attributes: ["maNhanHieu", "tenNhanHieu", "linkAnh"] },
                        {
                            model: KhachHangCuoi,
                            as: "KhachHangCuoi",
                            required: false,
                            include: [{ model: QuocGia, as: "quocGia", required: false, attributes: ["maQuocGia", "tenQuocGia"] }],
                        },
                        { model: DoiTac, as: "DoiTac", required: false, attributes: ["id", "maDoiTac", "tenDoiTac", "diaChi", "sdt", "email"] },
                        { model: GiayUyQuyen, as: "GiayUyQuyen", required: false },
                    ],
                },
            ],
            order: [
                [{ model: LichSuPhanHoiGiaHan_NH_VN, as: "lichSuPhanHoi" }, "lanThongBao", "ASC"],
                [{ model: LichSuPhanHoiGiaHan_NH_VN, as: "lichSuPhanHoi" }, "id", "ASC"],
            ],
        });

        if (!donGiaHan_NH_VN) {
            return res.status(404).json({
                message: "Không tìm thấy đơn gia hạn!",
            });
        }

        const data = donGiaHan_NH_VN.toJSON();

        const [lichSuGiaHanRows, nhanSuCapNhap] = await Promise.all([
            DonGiaHan_NH_VN.findAll({
                where: { idGCN_NH: data.idGCN_NH },
                attributes: { exclude: ["duLieuToKhai"] },
                order: [["lanGiaHan", "ASC"], ["id", "ASC"]],
                raw: true,
            }),
            data.maNhanSuCapNhap
                ? NhanSu.findOne({
                      where: { maNhanSu: data.maNhanSuCapNhap },
                      attributes: ["maNhanSu", "hoTen"],
                      raw: true,
                  }).catch(() => null)
                : null,
        ]);

        if (data.gcn) {
            data.gcn.tenNhanHieu = data.gcn.NhanHieu?.tenNhanHieu || null;
            data.gcn.linkAnh = data.gcn.NhanHieu?.linkAnh || null;
            data.gcn.tenKhachHang = data.gcn.KhachHangCuoi?.tenKhachHang || null;
            data.gcn.tenDoiTac = data.gcn.DoiTac?.tenDoiTac || null;
        }

        data.lichSuGiaHan = lichSuGiaHanRows.map((item) => ({
            ...item,
            isCurrent: item.id === data.id,
        }));
        data.nhanSuCapNhap = nhanSuCapNhap;
        data.tenNhanSuCapNhap = nhanSuCapNhap?.hoTen || null;
        data.dangChoTraLoiCuc = (data.lichSuPhanHoi || []).some((p) => !p.ngayTraLoi);
        data.soQuyetDinh = Number(data.trangThaiDuyet) === 0 ? null : (data.soQuyetDinh || null);
        data.ngayQuyetDinh = Number(data.trangThaiDuyet) === 0 ? null : (data.ngayQuyetDinh || null);

        return res.status(200).json({
            message: "Lấy chi tiết đơn gia hạn thành công!",
            data,
        });
    } catch (error) {
        console.error("❌ Lỗi khi lấy chi tiết đơn gia hạn:", error);
        return res.status(500).json({
            message: "Đã xảy ra lỗi khi lấy chi tiết đơn gia hạn!",
            error: error.message,
        });
    }
};

export const getFullApplicationDetail_GH_VN = getApplicationById_GH_VN;

/**
 * 3. TẠO MỚI ĐƠN GIA HẠN GCN NHÃN HIỆU VN (Mẫu số 01)
 * POST /api/application_gh_nh_vn/add
 */
export const createApplication_GH_VN = async (req, res) => {
    const transaction = await sequelize.transaction();
    try {
        const body = req.body || {};
        const {
            idGCN_NH,
            soDon,
            maHoSoTTHC,
            lanGiaHan,
            phamViGiaHan,
            noiDungGiaHanMotPhan,
            trangThaiDuyet = 0,
            ngayNopYCGiaHan,
            hanXuLy,
            donGoc,
            ngayKQThamDinh_DuKien,
            trangThaiThamDinh,
            ngayKQThamDinh,
            ngayThongBaoTuChoiGiaHan,
            hanTraLoiTuChoiGiaHan,
            ngayTraLoiThongBaoTuChoiGiaHan,
            trangThaiTuChoiGiaHan,
            ngayQuyetDinhTuChoiGiaHan,
            ngayQuyetDinhGiaHan_DuKien,
            ngayQuyetDinhGiaHan,
            ngayDangBa,
            ngayChapThuan,
            ngayTuChoi,
            lyDoTuChoi,
            soQuyetDinh,
            ngayQuyetDinh,
            giayUyQuyenGoc,
            maUyQuyen,
            idGUQ,
            ghiChu,
            maNhanSuCapNhap,
            duLieuToKhai,
            taiLieus,
        } = body;

        if (!idGCN_NH) {
            await transaction.rollback();
            return res.status(400).json({ message: "Thiếu thông tin bắt buộc: idGCN_NH!" });
        }

        const gcn = await GCN_NH.findByPk(idGCN_NH, {
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
        if (!gcn) {
            await transaction.rollback();
            return res.status(404).json({ message: "Không tìm thấy GCN Nhãn hiệu tương ứng!" });
        }

        const maxLan = (await DonGiaHan_NH_VN.max("lanGiaHan", { where: { idGCN_NH }, transaction })) || 0;
        const resolvedLanGiaHan =
            lanGiaHan !== undefined && lanGiaHan !== null && String(lanGiaHan).trim() !== ""
                ? Number(lanGiaHan)
                : Number(maxLan) + 1;

        const parsedStatus = Number(trangThaiDuyet) || 0;
        const normalizedPhamVi = String(phamViGiaHan || "TOAN_BO").trim().toUpperCase() === "MOT_PHAN" ? "MOT_PHAN" : "TOAN_BO";
        const normSoQD = normalizeOptionalText(soQuyetDinh) ?? null;
        const normNgayQD = normalizeOptionalDate(ngayQuyetDinh) ?? null;

        const newDon = await DonGiaHan_NH_VN.create(
            {
                idGCN_NH: gcn.id,
                idKhachHang: gcn.idKhachHang || null,
                maNhanHieu: gcn.maNhanHieu || null,
                soDon: normalizeOptionalText(soDon) ?? null,
                maHoSoTTHC: normalizeOptionalText(maHoSoTTHC) ?? null,
                lanGiaHan: resolvedLanGiaHan,
                phamViGiaHan: normalizedPhamVi,
                noiDungGiaHanMotPhan: normalizeOptionalText(noiDungGiaHanMotPhan) ?? null,
                ngayNopYCGiaHan: normalizeOptionalDate(ngayNopYCGiaHan) ?? null,
                hanXuLy: normalizeOptionalDate(hanXuLy) ?? null,
                donGoc: donGoc !== undefined ? Boolean(donGoc) : true,
                ngayKQThamDinh_DuKien: normalizeOptionalDate(ngayKQThamDinh_DuKien) ?? null,
                trangThaiThamDinh: trangThaiThamDinh ?? null,
                ngayKQThamDinh: normalizeOptionalDate(ngayKQThamDinh) ?? null,
                ngayThongBaoTuChoiGiaHan: normalizeOptionalDate(ngayThongBaoTuChoiGiaHan) ?? null,
                hanTraLoiTuChoiGiaHan: normalizeOptionalDate(hanTraLoiTuChoiGiaHan) ?? null,
                ngayTraLoiThongBaoTuChoiGiaHan: normalizeOptionalDate(ngayTraLoiThongBaoTuChoiGiaHan) ?? null,
                trangThaiTuChoiGiaHan: trangThaiTuChoiGiaHan ?? false,
                ngayQuyetDinhTuChoiGiaHan: normalizeOptionalDate(ngayQuyetDinhTuChoiGiaHan) ?? null,
                ngayQuyetDinhGiaHan_DuKien: normalizeOptionalDate(ngayQuyetDinhGiaHan_DuKien) ?? null,
                ngayQuyetDinhGiaHan: parsedStatus === 1 ? (normalizeOptionalDate(ngayQuyetDinhGiaHan) ?? null) : null,
                ngayDangBa: normalizeOptionalDate(ngayDangBa) ?? null,
                trangThaiDuyet: parsedStatus === 2 ? 2 : 0,
                ngayChapThuan: null,
                ngayTuChoi: parsedStatus === 2 ? (normalizeOptionalDate(ngayTuChoi) || normNgayQD || todayVN()) : null,
                lyDoTuChoi: parsedStatus === 2 ? (lyDoTuChoi || null) : null,
                soQuyetDinh: parsedStatus === 2 ? normSoQD : null,
                ngayQuyetDinh: parsedStatus === 2 ? normNgayQD : null,
                giayUyQuyenGoc: giayUyQuyenGoc === undefined || giayUyQuyenGoc === null ? null : Boolean(giayUyQuyenGoc),
                maUyQuyen: normalizeOptionalText(maUyQuyen) ?? null,
                idGUQ: idGUQ ? Number(idGUQ) : null,
                hanTraLoi: null,
                tuDongTuChoi: false,
                ghiChu: normalizeOptionalText(ghiChu) ?? null,
                maNhanSuCapNhap: req.user?.maNhanSu || maNhanSuCapNhap || null,
                duLieuToKhai: duLieuToKhai !== undefined ? parseJsonObject(duLieuToKhai) : null,
            },
            { transaction }
        );

        if (Array.isArray(taiLieus)) {
            for (const tl of taiLieus) {
                await TaiLieuGH_NH_VN.create(
                    {
                        idDonGiaHan: newDon.id,
                        tenTaiLieu: tl.tenTaiLieu,
                        trangThai: tl.trangThai,
                        linkTaiLieu: tl.linkTaiLieu || null,
                    },
                    { transaction }
                );
            }
        }

        if (parsedStatus === 1) {
            await approveDonGiaHan_VN(newDon, gcn, body, transaction);
            await newDon.reload({ transaction });
        }

        await transaction.commit();
        return res.status(201).json({
            message:
                parsedStatus === 1
                    ? "Tạo và chấp thuận đơn gia hạn GCN thành công!"
                    : "Tạo đơn gia hạn và tài liệu thành công",
            don: newDon,
            data: newDon,
        });
    } catch (error) {
        if (transaction && !transaction.finished) {
            await transaction.rollback();
        }
        console.error("❌ Lỗi createApplication_GH_VN:", error);
        return res.status(400).json({ message: error.message, errors: error.errors });
    }
};

/**
 * 4. CẬP NHẬT / DUYỆT (0/1/2) ĐƠN GIA HẠN GCN NHÃN HIỆU VN
 * PUT/POST /api/application_gh_nh_vn/update | /edit | /approve
 */
export const updateApplication_GH_VN = async (req, res) => {
    const transaction = await sequelize.transaction();
    try {
        const body = req.body || {};
        const {
            id,
            maDonGiaHan,
            idGCN_NH,
            soDon,
            maHoSoTTHC,
            lanGiaHan,
            phamViGiaHan,
            noiDungGiaHanMotPhan,
            trangThaiDuyet,
            ngayNopYCGiaHan,
            hanXuLy,
            donGoc,
            ngayKQThamDinh_DuKien,
            trangThaiThamDinh,
            ngayKQThamDinh,
            ngayThongBaoTuChoiGiaHan,
            hanTraLoiTuChoiGiaHan,
            ngayTraLoiThongBaoTuChoiGiaHan,
            trangThaiTuChoiGiaHan,
            ngayQuyetDinhTuChoiGiaHan,
            ngayQuyetDinhGiaHan_DuKien,
            ngayQuyetDinhGiaHan,
            ngayDangBa,
            ngayTuChoi,
            lyDoTuChoi,
            soQuyetDinh,
            ngayQuyetDinh,
            giayUyQuyenGoc,
            maUyQuyen,
            idGUQ,
            ghiChu,
            maNhanSuCapNhap,
            duLieuToKhai,
            taiLieus,
        } = body;

        const targetId = id || maDonGiaHan;
        if (!targetId) {
            await transaction.rollback();
            return res.status(400).json({ message: "Thiếu ID đơn gia hạn cần cập nhật!" });
        }

        const donGiaHan = await DonGiaHan_NH_VN.findByPk(targetId, {
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
        if (!donGiaHan) {
            await transaction.rollback();
            return res.status(404).json({ message: "Không tìm thấy đơn gia hạn tương ứng!" });
        }

        const targetGcnId = idGCN_NH || donGiaHan.idGCN_NH;
        const gcn = await GCN_NH.findByPk(targetGcnId, {
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
        if (!gcn) {
            await transaction.rollback();
            return res.status(404).json({ message: "Không tìm thấy GCN Nhãn hiệu tương ứng!" });
        }

        const currentStatus = Number(donGiaHan.trangThaiDuyet);
        const hasNextStatus = trangThaiDuyet !== undefined && trangThaiDuyet !== null && trangThaiDuyet !== "";
        const nextStatus = hasNextStatus ? Number(trangThaiDuyet) : currentStatus;
        if (![0, 1, 2].includes(nextStatus)) {
            await transaction.rollback();
            return res.status(400).json({ message: "trangThaiDuyet không hợp lệ (0, 1 hoặc 2)." });
        }

        const updatePayload = {
            ...(idGCN_NH !== undefined ? { idGCN_NH: gcn.id } : {}),
            ...(soDon !== undefined ? { soDon: normalizeOptionalText(soDon) } : {}),
            ...(maHoSoTTHC !== undefined ? { maHoSoTTHC: normalizeOptionalText(maHoSoTTHC) } : {}),
            ...(lanGiaHan !== undefined ? { lanGiaHan: Number(lanGiaHan) } : {}),
            ...(phamViGiaHan !== undefined
                ? { phamViGiaHan: String(phamViGiaHan).trim().toUpperCase() === "MOT_PHAN" ? "MOT_PHAN" : "TOAN_BO" }
                : {}),
            ...(noiDungGiaHanMotPhan !== undefined ? { noiDungGiaHanMotPhan: normalizeOptionalText(noiDungGiaHanMotPhan) } : {}),
            ...(ngayNopYCGiaHan !== undefined ? { ngayNopYCGiaHan: normalizeOptionalDate(ngayNopYCGiaHan) } : {}),
            ...(hanXuLy !== undefined ? { hanXuLy: normalizeOptionalDate(hanXuLy) } : {}),
            ...(donGoc !== undefined ? { donGoc: Boolean(donGoc) } : {}),
            ...(ngayKQThamDinh_DuKien !== undefined ? { ngayKQThamDinh_DuKien: normalizeOptionalDate(ngayKQThamDinh_DuKien) } : {}),
            ...(trangThaiThamDinh !== undefined ? { trangThaiThamDinh } : {}),
            ...(ngayKQThamDinh !== undefined ? { ngayKQThamDinh: normalizeOptionalDate(ngayKQThamDinh) } : {}),
            ...(ngayThongBaoTuChoiGiaHan !== undefined ? { ngayThongBaoTuChoiGiaHan: normalizeOptionalDate(ngayThongBaoTuChoiGiaHan) } : {}),
            ...(hanTraLoiTuChoiGiaHan !== undefined ? { hanTraLoiTuChoiGiaHan: normalizeOptionalDate(hanTraLoiTuChoiGiaHan) } : {}),
            ...(ngayTraLoiThongBaoTuChoiGiaHan !== undefined ? { ngayTraLoiThongBaoTuChoiGiaHan: normalizeOptionalDate(ngayTraLoiThongBaoTuChoiGiaHan) } : {}),
            ...(trangThaiTuChoiGiaHan !== undefined ? { trangThaiTuChoiGiaHan } : {}),
            ...(ngayQuyetDinhTuChoiGiaHan !== undefined ? { ngayQuyetDinhTuChoiGiaHan: normalizeOptionalDate(ngayQuyetDinhTuChoiGiaHan) } : {}),
            ...(ngayQuyetDinhGiaHan_DuKien !== undefined ? { ngayQuyetDinhGiaHan_DuKien: normalizeOptionalDate(ngayQuyetDinhGiaHan_DuKien) } : {}),
            ...(ngayQuyetDinhGiaHan !== undefined ? { ngayQuyetDinhGiaHan: normalizeOptionalDate(ngayQuyetDinhGiaHan) } : {}),
            ...(ngayDangBa !== undefined ? { ngayDangBa: normalizeOptionalDate(ngayDangBa) } : {}),
            ...(giayUyQuyenGoc !== undefined
                ? { giayUyQuyenGoc: giayUyQuyenGoc === null ? null : Boolean(giayUyQuyenGoc) }
                : {}),
            ...(maUyQuyen !== undefined ? { maUyQuyen: normalizeOptionalText(maUyQuyen) } : {}),
            ...(idGUQ !== undefined ? { idGUQ: idGUQ ? Number(idGUQ) : null } : {}),
            ...(ghiChu !== undefined ? { ghiChu: normalizeOptionalText(ghiChu) } : {}),
            ...(duLieuToKhai !== undefined
                ? {
                      duLieuToKhai: {
                          ...parseJsonObject(donGiaHan.duLieuToKhai),
                          ...parseJsonObject(duLieuToKhai),
                      },
                  }
                : {}),
            maNhanSuCapNhap: req.user?.maNhanSu || maNhanSuCapNhap || donGiaHan.maNhanSuCapNhap,
        };

        await donGiaHan.update(updatePayload, { transaction });

        // Đồng bộ danh sách tài liệu nếu FE truyền
        if (Array.isArray(taiLieus)) {
            const taiLieusHienTai = await TaiLieuGH_NH_VN.findAll({
                where: { idDonGiaHan: targetId },
                transaction,
            });
            const maTaiLieusTruyenLen = taiLieus.filter((tl) => tl.maTaiLieu).map((tl) => tl.maTaiLieu);
            for (const tlCu of taiLieusHienTai) {
                if (!maTaiLieusTruyenLen.includes(tlCu.maTaiLieu)) {
                    await tlCu.destroy({ transaction });
                }
            }
            for (const tl of taiLieus) {
                if (tl.maTaiLieu) {
                    await TaiLieuGH_NH_VN.update(
                        { tenTaiLieu: tl.tenTaiLieu, linkTaiLieu: tl.linkTaiLieu, trangThai: tl.trangThai },
                        { where: { maTaiLieu: tl.maTaiLieu }, transaction }
                    );
                } else {
                    await TaiLieuGH_NH_VN.create(
                        {
                            tenTaiLieu: tl.tenTaiLieu,
                            linkTaiLieu: tl.linkTaiLieu || null,
                            trangThai: tl.trangThai,
                            idDonGiaHan: targetId,
                        },
                        { transaction }
                    );
                }
            }
        }

        const incomingSoQD = normalizeOptionalText(soQuyetDinh);
        const incomingNgayQD = normalizeOptionalDate(ngayQuyetDinh);

        if (nextStatus === 1) {
            await approveDonGiaHan_VN(donGiaHan, gcn, body, transaction);
        } else if (nextStatus === 2) {
            if (currentStatus === 1) {
                await rollbackGCNDatesIfAllowed(donGiaHan, gcn, transaction);
            }
            const resolvedSoQD = incomingSoQD !== undefined ? incomingSoQD : (donGiaHan.soQuyetDinh ?? null);
            const resolvedNgayQD = incomingNgayQD !== undefined ? incomingNgayQD : (donGiaHan.ngayQuyetDinh ?? null);
            await donGiaHan.update(
                {
                    trangThaiDuyet: 2,
                    ngayChapThuan: null,
                    ngayTuChoi: normalizeOptionalDate(ngayTuChoi) || resolvedNgayQD || donGiaHan.ngayTuChoi || todayVN(),
                    lyDoTuChoi: lyDoTuChoi !== undefined ? lyDoTuChoi : donGiaHan.lyDoTuChoi,
                    soQuyetDinh: resolvedSoQD,
                    ngayQuyetDinh: resolvedNgayQD,
                    hanTraLoi: null,
                    tuDongTuChoi: currentStatus === 2 && body.tuDongTuChoi !== false ? Boolean(donGiaHan.tuDongTuChoi) : false,
                },
                { transaction }
            );
        } else {
            if (currentStatus === 1) {
                await rollbackGCNDatesIfAllowed(donGiaHan, gcn, transaction);
            }
            await donGiaHan.update(
                {
                    trangThaiDuyet: 0,
                    ngayChapThuan: null,
                    ngayTuChoi: null,
                    lyDoTuChoi: null,
                    soQuyetDinh: null,
                    ngayQuyetDinh: null,
                    tuDongTuChoi: false,
                },
                { transaction }
            );
            await syncActiveHanTraLoiGiaHan_VN(donGiaHan.id, transaction);
        }

        await donGiaHan.reload({ transaction });
        await gcn.reload({ transaction });
        await transaction.commit();

        return res.status(200).json({
            message: "Cập nhật đơn gia hạn thành công!",
            data: donGiaHan,
            donGiaHan,
            gcn,
        });
    } catch (error) {
        if (transaction && !transaction.finished) {
            await transaction.rollback();
        }
        console.error("❌ Lỗi khi cập nhật đơn gia hạn:", error);
        return res.status(500).json({
            message: "Đã xảy ra lỗi khi cập nhật đơn gia hạn!",
            error: error.message,
        });
    }
};

/**
 * 5. XÓA ĐƠN GIA HẠN GCN NHÃN HIỆU VN
 * POST /api/application_gh_nh_vn/delete | DELETE /api/application_gh_nh_vn/delete/:id
 */
export const deleteApplication_GH_VN = async (req, res) => {
    const transaction = await sequelize.transaction();
    try {
        const targetId = req.params?.id || req.body?.id || req.body?.maDonGiaHan;
        const maNhanSuCapNhap = req.user?.maNhanSu || req.body?.maNhanSuCapNhap;

        if (!targetId) {
            await transaction.rollback();
            return res.status(400).json({ message: "Thiếu mã/ID đơn gia hạn!" });
        }

        const don = await DonGiaHan_NH_VN.findByPk(targetId, {
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
        if (!don) {
            await transaction.rollback();
            return res.status(404).json({ message: "Không tìm thấy đơn gia hạn!" });
        }

        if (Number(don.trangThaiDuyet) === 1 && don.idGCN_NH) {
            const gcn = await GCN_NH.findByPk(don.idGCN_NH, {
                transaction,
                lock: transaction.LOCK.UPDATE,
            });
            if (gcn) {
                await rollbackGCNDatesIfAllowed(don, gcn, transaction);
            }
        }

        await TaiLieuGH_NH_VN.destroy({ where: { idDonGiaHan: targetId }, transaction });
        await LichSuPhanHoiGiaHan_NH_VN.destroy({ where: { idDonGiaHan: targetId }, transaction });
        await don.destroy({ transaction });

        await transaction.commit();

        if (maNhanSuCapNhap) {
            sendGenericNotification({
                maNhanSuCapNhap,
                title: "Xóa đơn gia hạn",
                bodyTemplate: (tenNhanSu) => `${tenNhanSu} đã xóa đơn gia hạn '${don.soDon || targetId}'`,
                data: { idDonGiaHan: targetId },
            }).catch(() => {});
        }

        return res.status(200).json({
            message: "Đã xoá đơn gia hạn và tài liệu liên quan",
            data: { id: Number(targetId) },
        });
    } catch (error) {
        if (transaction && !transaction.finished) {
            await transaction.rollback();
        }
        if (error.name === "SequelizeForeignKeyConstraintError") {
            return res.status(400).json({ message: "Đơn gia hạn đang được sử dụng, không thể xóa." });
        }
        return res.status(500).json({ message: error.message });
    }
};

/**
 * 6. VÒNG PHẢN HỒI VỚI CỤC SHTT (GIA HẠN GCN VN)
 * POST /api/application_gh_nh_vn/phan-hoi/save
 */
export const savePhanHoiGiaHan_VN = async (req, res) => {
    const transaction = await sequelize.transaction();
    try {
        const body = req.body || {};
        const idDonGiaHan = body.idDonGiaHan ?? body.donGiaHanId;
        const phanHoiId = body.id ?? body.phanHoiId ?? null;

        if (!idDonGiaHan) {
            await transaction.rollback();
            return res.status(400).json({ message: "Thiếu idDonGiaHan." });
        }

        const don = await DonGiaHan_NH_VN.findByPk(idDonGiaHan, {
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
        if (!don) {
            await transaction.rollback();
            return res.status(404).json({ message: "Không tìm thấy đơn gia hạn." });
        }

        const FIELDS = [
            "soThongBao", "ngayNhanThongBao", "hanTraLoi", "noiDungThongBao", "tenFileThongBao", "linkFileThongBao",
            "ngayTraLoi", "noiDungTraLoi", "tenFileTraLoi", "linkFileTraLoi",
        ];
        const pickFields = () => {
            const out = {};
            for (const k of FIELDS) {
                if (body[k] !== undefined) out[k] = body[k] === "" ? null : body[k];
            }
            return out;
        };
        const maNhanSuCapNhap = req.user?.maNhanSu || body.maNhanSuCapNhap || null;

        let phanHoi;
        if (!phanHoiId) {
            if (Number(don.trangThaiDuyet) === 1) {
                await transaction.rollback();
                return res.status(400).json({ message: "Đơn gia hạn đã được chấp thuận, không thể thêm vòng thông báo mới." });
            }
            const data = pickFields();
            if (!data.ngayNhanThongBao || !data.hanTraLoi) {
                await transaction.rollback();
                return res.status(400).json({ message: "Thiếu ngayNhanThongBao hoặc hanTraLoi của thông báo Cục." });
            }
            if (String(data.hanTraLoi) < String(data.ngayNhanThongBao)) {
                await transaction.rollback();
                return res.status(400).json({ message: "Hạn trả lời không được nhỏ hơn ngày nhận thông báo." });
            }
            const maxLan = (await LichSuPhanHoiGiaHan_NH_VN.max("lanThongBao", { where: { idDonGiaHan }, transaction })) || 0;
            phanHoi = await LichSuPhanHoiGiaHan_NH_VN.create(
                { ...data, idDonGiaHan, lanThongBao: maxLan + 1, maNhanSuCapNhap },
                { transaction }
            );
        } else {
            phanHoi = await LichSuPhanHoiGiaHan_NH_VN.findOne({ where: { id: phanHoiId, idDonGiaHan }, transaction });
            if (!phanHoi) {
                await transaction.rollback();
                return res.status(404).json({ message: "Không tìm thấy vòng phản hồi." });
            }
            const data = pickFields();
            const nhan = data.ngayNhanThongBao ?? phanHoi.ngayNhanThongBao;
            const han = data.hanTraLoi ?? phanHoi.hanTraLoi;
            if (!han || !nhan || String(han) < String(nhan)) {
                await transaction.rollback();
                return res.status(400).json({ message: "Hạn trả lời không hợp lệ (thiếu hoặc nhỏ hơn ngày nhận thông báo)." });
            }
            await phanHoi.update({ ...data, maNhanSuCapNhap: maNhanSuCapNhap || phanHoi.maNhanSuCapNhap }, { transaction });
        }

        let reopened = false;
        if (body.reopenIfAutoRejected === true && Number(don.trangThaiDuyet) === 2 && don.tuDongTuChoi) {
            await don.update(
                { trangThaiDuyet: 0, tuDongTuChoi: false, ngayTuChoi: null, lyDoTuChoi: null },
                { transaction }
            );
            reopened = true;
        }

        const hanTraLoi = await syncActiveHanTraLoiGiaHan_VN(idDonGiaHan, transaction);
        await don.reload({ transaction });
        await transaction.commit();

        return res.status(200).json({
            message: reopened ? "Đã lưu vòng phản hồi và mở lại đơn gia hạn." : "Lưu vòng phản hồi thành công.",
            phanHoi,
            hanTraLoi,
            reopened,
            donGiaHan: {
                id: don.id,
                trangThaiDuyet: don.trangThaiDuyet,
                tuDongTuChoi: don.tuDongTuChoi,
                hanTraLoi: don.hanTraLoi,
            },
        });
    } catch (error) {
        if (transaction && !transaction.finished) await transaction.rollback();
        console.error("❌ Lỗi lưu vòng phản hồi gia hạn VN:", error);
        return res.status(500).json({ message: error.message });
    }
};

/**
 * POST /api/application_gh_nh_vn/phan-hoi/delete | DELETE /api/application_gh_nh_vn/phan-hoi/:phanHoiId
 */
export const deletePhanHoiGiaHan_VN = async (req, res) => {
    const transaction = await sequelize.transaction();
    try {
        const phanHoiId = req.params?.phanHoiId || req.body?.id || req.body?.phanHoiId;
        if (!phanHoiId) {
            await transaction.rollback();
            return res.status(400).json({ message: "Thiếu id vòng phản hồi cần xóa." });
        }

        const phanHoi = await LichSuPhanHoiGiaHan_NH_VN.findByPk(phanHoiId, { transaction });
        if (!phanHoi) {
            await transaction.rollback();
            return res.status(404).json({ message: "Không tìm thấy vòng phản hồi." });
        }

        const idDonGiaHan = phanHoi.idDonGiaHan;
        const don = await DonGiaHan_NH_VN.findByPk(idDonGiaHan, {
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
        if (!don) {
            await transaction.rollback();
            return res.status(404).json({ message: "Không tìm thấy đơn gia hạn." });
        }
        if (Number(don.trangThaiDuyet) === 1) {
            await transaction.rollback();
            return res.status(400).json({ message: "Đơn gia hạn đã được chấp thuận, không thể xóa vòng phản hồi." });
        }

        await phanHoi.destroy({ transaction });

        const remaining = await LichSuPhanHoiGiaHan_NH_VN.findAll({
            where: { idDonGiaHan },
            attributes: ["id", "lanThongBao"],
            order: [["lanThongBao", "ASC"], ["id", "ASC"]],
            transaction,
        });
        for (let i = 0; i < remaining.length; i++) {
            if (remaining[i].lanThongBao !== i + 1) {
                await remaining[i].update({ lanThongBao: i + 1 }, { transaction });
            }
        }

        const hanTraLoi = await syncActiveHanTraLoiGiaHan_VN(idDonGiaHan, transaction);
        await transaction.commit();

        return res.status(200).json({
            message: "Đã xóa vòng phản hồi.",
            data: { id: Number(phanHoiId), idDonGiaHan },
            hanTraLoi,
        });
    } catch (error) {
        if (transaction && !transaction.finished) await transaction.rollback();
        console.error("❌ Lỗi xóa vòng phản hồi gia hạn VN:", error);
        return res.status(500).json({ message: error.message });
    }
};
