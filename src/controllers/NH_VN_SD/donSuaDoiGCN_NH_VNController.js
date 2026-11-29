import { Op, literal, fn, col } from "sequelize";
import { sequelize } from "../../config/db.js";
import { KhachHangCuoi } from "../../models/khanhHangCuoiModel.js";
import { GCN_NH } from "../../models/GCN_NHModel.js";
import { DonSuaDoiGCN_NH_VN } from "../../models/VN_SuaDoi_NH/donSuaDoiGCN_NH_VNModel.js";
import { LichSuPhanHoiSuaDoiGCN_NH_VN } from "../../models/VN_SuaDoi_NH/lichSuPhanHoiSuaDoiGCN_NH_VNModel.js";
import { NhanHieu } from "../../models/nhanHieuModel.js";
import { DoiTac } from "../../models/doiTacModel.js";
import { QuocGia } from "../../models/quocGiaModel.js";
import { GiayUyQuyen } from "../../models/GiayUyQuyenModel.js";
import { NhanSu } from "../../models/nhanSuModel.js";
import { generateUniqueMaKhachHang, todayVN } from "./donSuaDoi_NH_VNController.js";
import {
    rollbackSpawnedChildGCN,
    getGCNLineageGraph,
    expandGCNFamilyIds,
} from "../../utils/lineageHelper.js";

const parseBoolFlag = (val) => val === true || val === "true" || val === 1 || val === "1";

const normalizeOptionalSoDon = (val) => {
    if (val === undefined) return undefined;
    if (val === null) return null;
    const trimmed = String(val).trim();
    return trimmed === "" ? null : trimmed;
};

const normalizeOptionalText = normalizeOptionalSoDon;
const normalizeOptionalDate = normalizeOptionalSoDon;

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

const normalizeTaiLieuSuaDoi = (list) => {
    if (!Array.isArray(list)) return undefined;
    return list
        .map((it) => {
            if (typeof it === "string") return { tenTaiLieu: it, linkTaiLieu: null, trangThai: "Chưa nộp" };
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
 * Đồng bộ DonSuaDoiGCN_NH_VN.hanTraLoi theo vòng phản hồi mới nhất chưa trả lời.
 */
export const syncActiveHanTraLoiSuaDoiGCN_VN = async (idDonSuaDoiGCN, transaction = null) => {
    const don = await DonSuaDoiGCN_NH_VN.findByPk(idDonSuaDoiGCN, {
        attributes: ["id", "trangThaiDuyet"],
        transaction,
    });
    if (!don) return null;

    let nextHan = null;
    if (Number(don.trangThaiDuyet) === 0) {
        const latestUnanswered = await LichSuPhanHoiSuaDoiGCN_NH_VN.findOne({
            where: { idDonSuaDoiGCN, ngayTraLoi: { [Op.is]: null } },
            attributes: ["id", "lanThongBao", "hanTraLoi"],
            order: [["lanThongBao", "DESC"], ["id", "DESC"]],
            transaction,
        });
        nextHan = latestUnanswered?.hanTraLoi || null;
    }
    await DonSuaDoiGCN_NH_VN.update({ hanTraLoi: nextHan }, { where: { id: idDonSuaDoiGCN }, transaction });
    return nextHan;
};

let lastAutoRejectSDGCNAt = 0;
const AUTO_REJECT_SD_GCN_THROTTLE_MS = 60 * 1000;

/**
 * Tự động chuyển Từ chối các tờ khai sửa đổi GCN VN đang chờ (0) đã quá hạn trả lời Cục SHTT.
 */
export const autoRejectExpiredDonSuaDoiGCN_VN = async ({ force = false, id = null } = {}) => {
    const now = Date.now();
    if (!id && !force && now - lastAutoRejectSDGCNAt < AUTO_REJECT_SD_GCN_THROTTLE_MS) return 0;
    if (!id) lastAutoRejectSDGCNAt = now;

    try {
        const tbl = DonSuaDoiGCN_NH_VN.getTableName();
        const tblName = typeof tbl === "string" ? tbl : tbl.tableName;
        const [, meta] = await sequelize.query(
            `UPDATE \`${tblName}\`
             SET trangThaiDuyet = 2,
                 tuDongTuChoi = 1,
                 duocGhiNhanSuaDoi = 0,
                 soDon = NULL,
                 ngayChapThuan = NULL,
                 ngayGhiNhanSuaDoi = NULL,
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
        console.error("❌ autoRejectExpiredDonSuaDoiGCN_VN:", err.message);
        return 0;
    }
};

/**
 * Helper duyệt Chấp thuận (trangThaiDuyet = 1) cho Tờ khai Sửa đổi GCN Nhãn hiệu VN
 */
export const approveDonSuaDoiGCN_NH_VN = async (record, payload = {}, transaction = null) => {
    const ngayChapThuan =
        normalizeOptionalDate(payload.ngayChapThuan) ||
        normalizeOptionalDate(payload.ngayGhiNhanSuaDoi) ||
        record.ngayChapThuan ||
        record.ngayGhiNhanSuaDoi ||
        todayVN();

    const incomingSoQD = normalizeOptionalText(payload.soQuyetDinh);
    const resolvedSoQuyetDinh = incomingSoQD !== undefined ? incomingSoQD : (record.soQuyetDinh ?? null);
    const incomingNgayQD = normalizeOptionalDate(payload.ngayQuyetDinh);
    const resolvedNgayQuyetDinh = incomingNgayQD !== undefined ? incomingNgayQD : (record.ngayQuyetDinh ?? null);

    if (record.idGCN_NH) {
        await record.update(
            {
                trangThaiDuyet: 1,
                ngayChapThuan,
                ngayGhiNhanSuaDoi: normalizeOptionalDate(payload.ngayGhiNhanSuaDoi) || ngayChapThuan,
                soQuyetDinh: resolvedSoQuyetDinh,
                ngayQuyetDinh: resolvedNgayQuyetDinh,
                duocGhiNhanSuaDoi: true,
                ngayTuChoi: null,
                lyDoTuChoi: null,
                hanTraLoi: null,
                tuDongTuChoi: false,
            },
            { transaction }
        );
        const existingGCNMoi = await GCN_NH.findByPk(record.idGCN_NH, { transaction });
        return { gcnMoi: existingGCNMoi, record };
    }

    const gcnCu = await GCN_NH.findByPk(record.idGCN_NH_Goc, {
        transaction,
        lock: transaction ? transaction.LOCK.UPDATE : undefined,
    });
    if (!gcnCu) {
        throw new Error("Không tìm thấy Giấy chứng nhận gốc để thực hiện chấp thuận sửa đổi.");
    }

    const savedChanges = parseJsonObject(record.duLieuThayDoi);
    const incomingChanges = parseJsonObject(payload.duLieuThayDoi);
    const duLieu = { ...savedChanges, ...incomingChanges };

    const suaDoiTenChuBang = payload.suaDoiTenChuBang ?? record.suaDoiTenChuBang ?? duLieu.suaDoiTenChuBang;
    const ndSuaDoiTenChuBang = payload.ndSuaDoiTenChuBang ?? record.ndSuaDoiTenChuBang ?? duLieu.ndSuaDoiTenChuBang;
    const suaDoiDiaChi = payload.suaDoiDiaChi ?? record.suaDoiDiaChi ?? duLieu.suaDoiDiaChi;
    const ndSuaDoiDiaChi = payload.ndSuaDoiDiaChi ?? record.ndSuaDoiDiaChi ?? duLieu.ndSuaDoiDiaChi;
    const suaDoiDaiDien = payload.suaDoiDaiDien ?? record.suaDoiDaiDien ?? duLieu.suaDoiDaiDien;
    const ndSuaDoiDaiDien = payload.ndSuaDoiDaiDien ?? record.ndSuaDoiDaiDien ?? duLieu.ndSuaDoiDaiDien;
    const suaNhan = payload.suaNhan ?? record.suaNhan ?? duLieu.suaNhan;
    const ndSuaNhan = payload.ndSuaNhan ?? record.ndSuaNhan ?? duLieu.ndSuaNhan;
    const suaNhomSPDV = payload.suaNhomSPDV ?? record.suaNhomSPDV ?? duLieu.suaNhomSPDV;
    const ndSuaNhomSPDV = payload.ndSuaNhomSPDV ?? record.ndSuaNhomSPDV ?? duLieu.ndSuaNhomSPDV;

    // 1. Xác định khách hàng mới
    let idKhachHangMoi = gcnCu.idKhachHang;
    const explicitKhachHangId = payload.idKhachHangMoi || payload.idKhachHang || duLieu.idKhachHangMoi || duLieu.idKhachHang;
    if (explicitKhachHangId && Number(explicitKhachHangId) !== Number(gcnCu.idKhachHang)) {
        idKhachHangMoi = Number(explicitKhachHangId);
    } else if (suaDoiTenChuBang || suaDoiDiaChi) {
        const khachCu = gcnCu.idKhachHang ? await KhachHangCuoi.findByPk(gcnCu.idKhachHang, { transaction }) : null;
        if (khachCu) {
            const maKhachHangMoi = await generateUniqueMaKhachHang(khachCu.maKhachHang, transaction);
            const khachMoi = await KhachHangCuoi.create(
                {
                    tenKhachHang: suaDoiTenChuBang && ndSuaDoiTenChuBang ? ndSuaDoiTenChuBang : khachCu.tenKhachHang,
                    diaChi: suaDoiDiaChi && ndSuaDoiDiaChi ? ndSuaDoiDiaChi : khachCu.diaChi,
                    maKhachHang: maKhachHangMoi,
                    maKhachHangCu: khachCu.maKhachHang,
                    sdt: khachCu.sdt,
                    maQuocGia: khachCu.maQuocGia,
                    nguoiLienHe: khachCu.nguoiLienHe,
                    ghiChu: khachCu.ghiChu,
                    tenVietTatKH: khachCu.tenVietTatKH,
                    maDoiTac: khachCu.maDoiTac,
                    moTa: khachCu.moTa,
                    maNganhNghe: khachCu.maNganhNghe,
                    idNhomKhachHang: khachCu.idNhomKhachHang,
                },
                { transaction }
            );
            idKhachHangMoi = khachMoi.id;
        }
    }

    // 2. Xác định nhãn hiệu mới (nếu có sửa nhãn)
    let maNhanHieuMoi = payload.maNhanHieu || duLieu.maNhanHieu || gcnCu.maNhanHieu;
    const nhanHieuMoiObj = payload.nhanHieu || duLieu.nhanHieu;
    if (!payload.maNhanHieu && !duLieu.maNhanHieu && suaNhan && (nhanHieuMoiObj?.tenNhanHieu || nhanHieuMoiObj?.linkAnh)) {
        const nhCu = gcnCu.maNhanHieu ? await NhanHieu.findByPk(gcnCu.maNhanHieu, { transaction }) : null;
        const createdNH = await NhanHieu.create(
            {
                tenNhanHieu: nhanHieuMoiObj?.tenNhanHieu || nhCu?.tenNhanHieu || ndSuaNhan || "Nhãn hiệu sửa đổi",
                linkAnh: nhanHieuMoiObj?.linkAnh || nhCu?.linkAnh || null,
            },
            { transaction }
        );
        maNhanHieuMoi = createdNH.maNhanHieu;
    }

    // 3. Đóng băng GCN cha: bangGoc = 1, giữ nguyên loaiBang của GCN cha
    await gcnCu.update({ bangGoc: 1 }, { transaction });

    // 4. Tạo GCN_NH mới kế thừa GCN cha
    const { id: _ignoreId, createdAt: _c, updatedAt: _u, ...gcnCuPlain } = gcnCu.get({ plain: true });

    const gcnMoi = await GCN_NH.create(
        {
            ...gcnCuPlain,
            soBang: payload.soBang || duLieu.soBang || gcnCuPlain.soBang,
            maHoSo: payload.maHoSo || duLieu.maHoSo || gcnCuPlain.maHoSo,
            loaiBang: 2, // 2 = Đã sửa đổi / Sau sửa đổi
            bangGoc: 0,
            idGCN_NH_Goc: gcnCu.id,
            idKhachHang: idKhachHangMoi,
            maNhanHieu: maNhanHieuMoi,
            idDoiTac: payload.idDoiTac ?? duLieu.idDoiTac ?? gcnCuPlain.idDoiTac,
            idGUQ: payload.idGUQ ?? record.idGUQ ?? duLieu.idGUQ ?? gcnCuPlain.idGUQ,
            daiDienSHTT:
                suaDoiDaiDien && ndSuaDoiDaiDien
                    ? ndSuaDoiDaiDien
                    : payload.daiDienSHTT ?? duLieu.daiDienSHTT ?? gcnCuPlain.daiDienSHTT,
            dsNhomSPDV:
                suaNhomSPDV && ndSuaNhomSPDV
                    ? ndSuaNhomSPDV
                    : payload.dsNhomSPDV ?? duLieu.dsNhomSPDV ?? gcnCuPlain.dsNhomSPDV,
            chiTietNhomSPDV: payload.chiTietNhomSPDV ?? duLieu.chiTietNhomSPDV ?? gcnCuPlain.chiTietNhomSPDV,
            mauSacNH: payload.mauSacNH ?? duLieu.mauSacNH ?? gcnCuPlain.mauSacNH,
            anhBang: payload.anhBang ?? duLieu.anhBang ?? gcnCuPlain.anhBang,
        },
        { transaction }
    );

    // 5. Cập nhật idGCN_NH mới và trạng thái duyệt vào bản ghi tờ khai
    await record.update(
        {
            idGCN_NH: gcnMoi.id,
            trangThaiDuyet: 1,
            ngayChapThuan,
            ngayGhiNhanSuaDoi: normalizeOptionalDate(payload.ngayGhiNhanSuaDoi) || ngayChapThuan,
            soQuyetDinh: resolvedSoQuyetDinh,
            ngayQuyetDinh: resolvedNgayQuyetDinh,
            duocGhiNhanSuaDoi: true,
            ngayTuChoi: null,
            lyDoTuChoi: null,
            hanTraLoi: null,
            tuDongTuChoi: false,
            duLieuThayDoi: duLieu,
        },
        { transaction }
    );

    return { gcnMoi, record };
};

/**
 * 1. TẠO MỚI TỜ KHAI SỬA ĐỔI GCN NHÃN HIỆU VN (Mẫu số 02 - phần Sửa đổi)
 * POST /api/gcn_nh_sd_vn/add | /api/application_sd_gcn_nh_vn/add
 */
export const addApplicationSD_GCN_NHVN = async (req, res) => {
    const transaction = await sequelize.transaction();
    try {
        const body = req.body || {};
        const {
            maHoSo,
            maHoSoTTHC,
            idGCN_NH_Cu,
            idGCN_NH_Goc: reqIdGCNGoc,
            soDonSD,
            soDon,
            ngayYeuCau,
            lanSuaDoi,
            ngayGhiNhanSuaDoi,
            duocGhiNhanSuaDoi,
            moTaSuaDoi,
            moTa,
            suaDoiDaiDien,
            ndSuaDoiDaiDien,
            suaDoiTenChuBang,
            ndSuaDoiTenChuBang,
            suaDoiDiaChi,
            ndSuaDoiDiaChi,
            suaNhan,
            ndSuaNhan,
            suaNhomSPDV,
            ndSuaNhomSPDV,
            suaQuyCheNhanHieu,
            ndSuaQuyCheNhanHieu,
            suaDoiNoiDungKhac,
            ndSuaDoiNoiDungKhac,
            taiLieuSuaDoi,
            taiLieuList,
            giayUyQuyenGoc,
            maUyQuyen,
            idGUQ,
            trangThaiDuyet = 0,
            ngayTuChoi,
            lyDoTuChoi,
            soQuyetDinh,
            ngayQuyetDinh,
            duLieuThayDoi,
            idKhachHangMoi,
            idKhachHang,
            idDoiTac,
            daiDienSHTT,
            maNhanHieu,
            nhanHieu,
            dsNhomSPDV,
            chiTietNhomSPDV,
            mauSacNH,
            anhBang,
            soBang,
            maNhanSuCapNhap,
        } = body;

        const targetIdGCNGoc = idGCN_NH_Cu || reqIdGCNGoc || body.idGCN_NH;
        if (!targetIdGCNGoc) {
            await transaction.rollback();
            return res.status(400).json({ message: "Thiếu thông tin bắt buộc: ID Giấy chứng nhận gốc (idGCN_NH_Cu / idGCN_NH_Goc)." });
        }

        const hasAnyAmendment = Boolean(
            suaDoiDaiDien ||
            suaDoiTenChuBang ||
            suaDoiDiaChi ||
            suaNhan ||
            suaNhomSPDV ||
            suaQuyCheNhanHieu ||
            suaDoiNoiDungKhac
        );
        if (!hasAnyAmendment) {
            await transaction.rollback();
            return res.status(400).json({ message: "Vui lòng chọn ít nhất một mục cần sửa đổi!" });
        }

        const gcnCu = await GCN_NH.findOne({
            where: { id: targetIdGCNGoc },
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
        if (!gcnCu) {
            await transaction.rollback();
            return res.status(404).json({ message: "Không tìm thấy giấy chứng nhận gốc." });
        }
        if ((Number(gcnCu.bangGoc) === 1 || gcnCu.bangGoc === true) && !flagKhongCoBangGoc) {
            await transaction.rollback();
            return res.status(400).json({
                message: "Giấy chứng nhận gốc này đã bị đóng băng (đã sửa đổi / chuyển nhượng), vui lòng thực hiện trên văn bằng kế thừa hiện hành.",
            });
        }

        const graph = await getGCNLineageGraph();
        const familyIds = expandGCNFamilyIds([targetIdGCNGoc], graph);
        const scopeIds = familyIds.length ? familyIds : [Number(targetIdGCNGoc)];
        const [maxLanInFamily, countInFamily] = await Promise.all([
            DonSuaDoiGCN_NH_VN.max("lanSuaDoi", { where: { idGCN_NH_Goc: { [Op.in]: scopeIds } }, transaction }),
            DonSuaDoiGCN_NH_VN.count({ where: { idGCN_NH_Goc: { [Op.in]: scopeIds } }, transaction }),
        ]);
        const computedLan = Math.max(Number(maxLanInFamily) || 0, countInFamily) + 1;
        const actualLanSuaDoi = lanSuaDoi ?? computedLan;

        const parsedTrangThaiDuyet = Number(trangThaiDuyet) || 0;
        const rawIncomingSoDon = soDonSD !== undefined ? soDonSD : soDon;
        const targetSoDon = parsedTrangThaiDuyet === 2 ? null : (normalizeOptionalSoDon(rawIncomingSoDon) ?? null);
        const actualMaHoSo = maHoSo || gcnCu.maHoSo;
        const taiLieuSuaDoiNorm = normalizeTaiLieuSuaDoi(taiLieuSuaDoi ?? taiLieuList);

        const baseDuLieu = parseJsonObject(duLieuThayDoi);
        const mergedDuLieuThayDoi = {
            ...baseDuLieu,
            maHoSo: actualMaHoSo,
            soBang: soBang || gcnCu.soBang,
            soDon: targetSoDon,
            idKhachHangMoi: idKhachHangMoi || idKhachHang || baseDuLieu.idKhachHangMoi || undefined,
            idDoiTac: idDoiTac ?? baseDuLieu.idDoiTac ?? undefined,
            daiDienSHTT: daiDienSHTT ?? ndSuaDoiDaiDien ?? baseDuLieu.daiDienSHTT ?? undefined,
            maNhanHieu: maNhanHieu ?? baseDuLieu.maNhanHieu ?? undefined,
            nhanHieu: nhanHieu ?? baseDuLieu.nhanHieu ?? undefined,
            dsNhomSPDV: dsNhomSPDV ?? ndSuaNhomSPDV ?? baseDuLieu.dsNhomSPDV ?? undefined,
            chiTietNhomSPDV: chiTietNhomSPDV ?? baseDuLieu.chiTietNhomSPDV ?? undefined,
            mauSacNH: mauSacNH ?? baseDuLieu.mauSacNH ?? undefined,
            anhBang: anhBang ?? baseDuLieu.anhBang ?? undefined,
            suaDoiDaiDien,
            ndSuaDoiDaiDien,
            suaDoiTenChuBang,
            ndSuaDoiTenChuBang,
            suaDoiDiaChi,
            ndSuaDoiDiaChi,
            suaNhan,
            ndSuaNhan,
            suaNhomSPDV,
            ndSuaNhomSPDV,
            suaQuyCheNhanHieu,
            ndSuaQuyCheNhanHieu,
            suaDoiNoiDungKhac,
            ndSuaDoiNoiDungKhac,
            ...(taiLieuSuaDoiNorm !== undefined ? { taiLieuSuaDoi: taiLieuSuaDoiNorm } : {}),
            giayUyQuyenGoc,
            maUyQuyen,
            idGUQ: idGUQ ?? undefined,
            moTa: moTaSuaDoi || moTa || null,
        };

        const todayStr = todayVN();
        const normSoQuyetDinh = normalizeOptionalText(soQuyetDinh) ?? null;
        const normNgayQuyetDinh = normalizeOptionalDate(ngayQuyetDinh) ?? null;

        const newSD = await DonSuaDoiGCN_NH_VN.create(
            {
                idGCN_NH: null,
                idGCN_NH_Goc: gcnCu.id,
                maHoSoTTHC: normalizeOptionalText(maHoSoTTHC) ?? null,
                soDon: targetSoDon,
                ngayYeuCau: ngayYeuCau || todayStr,
                lanSuaDoi: actualLanSuaDoi,
                ngayGhiNhanSuaDoi: parsedTrangThaiDuyet === 1 ? ngayGhiNhanSuaDoi || null : null,
                duocGhiNhanSuaDoi: parsedTrangThaiDuyet === 1 ? Boolean(duocGhiNhanSuaDoi) : false,
                moTa: moTaSuaDoi || moTa || null,
                suaDoiDaiDien: Boolean(suaDoiDaiDien),
                ndSuaDoiDaiDien: ndSuaDoiDaiDien || null,
                suaDoiTenChuBang: Boolean(suaDoiTenChuBang),
                ndSuaDoiTenChuBang: ndSuaDoiTenChuBang || null,
                suaDoiDiaChi: Boolean(suaDoiDiaChi),
                ndSuaDoiDiaChi: ndSuaDoiDiaChi || null,
                suaNhan: Boolean(suaNhan),
                ndSuaNhan: ndSuaNhan || null,
                suaNhomSPDV: Boolean(suaNhomSPDV),
                ndSuaNhomSPDV: ndSuaNhomSPDV || null,
                suaQuyCheNhanHieu: Boolean(suaQuyCheNhanHieu),
                ndSuaQuyCheNhanHieu: ndSuaQuyCheNhanHieu || null,
                suaDoiNoiDungKhac: Boolean(suaDoiNoiDungKhac),
                ndSuaDoiNoiDungKhac: ndSuaDoiNoiDungKhac || null,
                giayUyQuyenGoc: giayUyQuyenGoc === undefined || giayUyQuyenGoc === null ? null : Boolean(giayUyQuyenGoc),
                maUyQuyen: normalizeOptionalText(maUyQuyen) ?? null,
                idGUQ: idGUQ ? Number(idGUQ) : null,
                hanTraLoi: null,
                tuDongTuChoi: false,
                trangThaiDuyet: parsedTrangThaiDuyet === 2 ? 2 : 0,
                ngayChapThuan: null,
                ngayTuChoi: parsedTrangThaiDuyet === 2 ? (normalizeOptionalDate(ngayTuChoi) || normNgayQuyetDinh || todayStr) : null,
                lyDoTuChoi: parsedTrangThaiDuyet === 2 ? lyDoTuChoi || null : null,
                soQuyetDinh: parsedTrangThaiDuyet === 2 ? normSoQuyetDinh : null,
                ngayQuyetDinh: parsedTrangThaiDuyet === 2 ? normNgayQuyetDinh : null,
                duLieuThayDoi: mergedDuLieuThayDoi,
                maNhanSuCapNhap: req.user?.maNhanSu || maNhanSuCapNhap || null,
            },
            { transaction }
        );

        let gcnMoi = null;
        if (parsedTrangThaiDuyet === 1) {
            const approved = await approveDonSuaDoiGCN_NH_VN(newSD, body, transaction);
            gcnMoi = approved.gcnMoi;
        }

        await transaction.commit();

        return res.status(201).json({
            message:
                parsedTrangThaiDuyet === 1
                    ? "Thêm và chấp thuận tờ khai sửa đổi GCN thành công!"
                    : "Tiếp nhận tờ khai sửa đổi GCN thành công (Trạng thái: Chưa chấp thuận)!",
            gcnMoi,
            newSD,
            data: newSD,
        });
    } catch (error) {
        if (transaction && !transaction.finished) {
            await transaction.rollback();
        }
        console.error("❌ Lỗi thêm đơn sửa đổi GCN:", error);
        return res.status(500).json({ message: error.message });
    }
};

/**
 * 2. CẬP NHẬT / DUYỆT (0/1/2) TỜ KHAI SỬA ĐỔI GCN NHÃN HIỆU VN
 * PUT/POST /api/gcn_nh_sd_vn/update | /api/application_sd_gcn_nh_vn/update
 */
export const updateApplication_SD_GCN_VN = async (req, res) => {
    const transaction = await sequelize.transaction();
    try {
        const body = req.body || {};
        const {
            id,
            idDonSuaDoiGCN,
            idGCN_NH,
            idGCN_NH_Goc,
            maHoSoTTHC,
            soDonSD,
            soDon,
            ngayYeuCau,
            lanSuaDoi,
            ngayGhiNhanSuaDoi,
            duocGhiNhanSuaDoi,
            moTaSuaDoi,
            moTa,
            suaDoiDaiDien,
            ndSuaDoiDaiDien,
            suaDoiTenChuBang,
            ndSuaDoiTenChuBang,
            suaDoiDiaChi,
            ndSuaDoiDiaChi,
            suaNhan,
            ndSuaNhan,
            suaNhomSPDV,
            ndSuaNhomSPDV,
            suaQuyCheNhanHieu,
            ndSuaQuyCheNhanHieu,
            suaDoiNoiDungKhac,
            ndSuaDoiNoiDungKhac,
            giayUyQuyenGoc,
            maUyQuyen,
            idGUQ,
            trangThaiDuyet,
            ngayTuChoi,
            lyDoTuChoi,
            soQuyetDinh,
            ngayQuyetDinh,
            duLieuThayDoi,
            maNhanSuCapNhap,
        } = body;

        const targetId = id || idDonSuaDoiGCN;
        let record = null;
        if (targetId) {
            record = await DonSuaDoiGCN_NH_VN.findByPk(targetId, {
                transaction,
                lock: transaction.LOCK.UPDATE,
            });
        } else if (idGCN_NH) {
            record = await DonSuaDoiGCN_NH_VN.findOne({
                where: { idGCN_NH },
                transaction,
                lock: transaction.LOCK.UPDATE,
            });
        } else if (idGCN_NH_Goc) {
            record = await DonSuaDoiGCN_NH_VN.findOne({
                where: { idGCN_NH_Goc },
                order: [["createdAt", "DESC"]],
                transaction,
                lock: transaction.LOCK.UPDATE,
            });
        }

        if (!record) {
            await transaction.rollback();
            return res.status(404).json({ message: "Không tìm thấy tờ khai sửa đổi GCN nhãn hiệu!" });
        }

        const currentStatus = Number(record.trangThaiDuyet);
        const hasNextStatus = trangThaiDuyet !== undefined && trangThaiDuyet !== null && trangThaiDuyet !== "";
        const nextStatus = hasNextStatus ? Number(trangThaiDuyet) : currentStatus;
        if (![0, 1, 2].includes(nextStatus)) {
            await transaction.rollback();
            return res.status(400).json({ message: "trangThaiDuyet không hợp lệ (0, 1 hoặc 2)." });
        }
        const staysApproved = currentStatus === 1 && nextStatus === 1;

        const hasAnyFlagInBody = [
            suaDoiDaiDien,
            suaDoiTenChuBang,
            suaDoiDiaChi,
            suaNhan,
            suaNhomSPDV,
            suaQuyCheNhanHieu,
            suaDoiNoiDungKhac,
        ].some((v) => v !== undefined);
        if (hasAnyFlagInBody) {
            const mergedHasAny = Boolean(
                (suaDoiDaiDien ?? record.suaDoiDaiDien) ||
                (suaDoiTenChuBang ?? record.suaDoiTenChuBang) ||
                (suaDoiDiaChi ?? record.suaDoiDiaChi) ||
                (suaNhan ?? record.suaNhan) ||
                (suaNhomSPDV ?? record.suaNhomSPDV) ||
                (suaQuyCheNhanHieu ?? record.suaQuyCheNhanHieu) ||
                (suaDoiNoiDungKhac ?? record.suaDoiNoiDungKhac)
            );
            if (!mergedHasAny) {
                await transaction.rollback();
                return res.status(400).json({ message: "Vui lòng chọn ít nhất một mục cần sửa đổi!" });
            }
        }

        const existingDuLieu = parseJsonObject(record.duLieuThayDoi);
        const taiLieuSuaDoiNorm = normalizeTaiLieuSuaDoi(body.taiLieuSuaDoi ?? body.taiLieuList);

        if (staysApproved) {
            const normText = (v) => (v === undefined || v === null ? "" : String(v).trim());
            const normBool = (v) => Boolean(v);
            const coreChecks = [
                ["suaDoiDaiDien", suaDoiDaiDien, normBool],
                ["ndSuaDoiDaiDien", ndSuaDoiDaiDien, normText],
                ["suaDoiTenChuBang", suaDoiTenChuBang, normBool],
                ["ndSuaDoiTenChuBang", ndSuaDoiTenChuBang, normText],
                ["suaDoiDiaChi", suaDoiDiaChi, normBool],
                ["ndSuaDoiDiaChi", ndSuaDoiDiaChi, normText],
                ["suaNhan", suaNhan, normBool],
                ["ndSuaNhan", ndSuaNhan, normText],
                ["suaNhomSPDV", suaNhomSPDV, normBool],
                ["ndSuaNhomSPDV", ndSuaNhomSPDV, normText],
                ["suaQuyCheNhanHieu", suaQuyCheNhanHieu, normBool],
                ["ndSuaQuyCheNhanHieu", ndSuaQuyCheNhanHieu, normText],
                ["suaDoiNoiDungKhac", suaDoiNoiDungKhac, normBool],
                ["ndSuaDoiNoiDungKhac", ndSuaDoiNoiDungKhac, normText],
                ["giayUyQuyenGoc", giayUyQuyenGoc, (v) => (v === null || v === undefined ? "" : String(Boolean(v)))],
                ["maUyQuyen", maUyQuyen, normText],
                ["idGUQ", idGUQ, (v) => (v === null || v === undefined || v === "" ? "" : String(v))],
            ];
            const changed = coreChecks.filter(([key, incoming, norm]) => incoming !== undefined && norm(incoming) !== norm(record[key]));
            if (changed.length > 0) {
                await transaction.rollback();
                return res.status(400).json({
                    message:
                        "Tờ khai đã được chấp thuận, không thể sửa nội dung sửa đổi cốt lõi (" +
                        changed.map(([k]) => k).join(", ") +
                        "). Vui lòng chuyển trạng thái về 'Chưa chấp thuận' trước khi chỉnh sửa.",
                });
            }
        }

        let updatedDuLieu = existingDuLieu;
        if (staysApproved) {
            if (taiLieuSuaDoiNorm !== undefined) updatedDuLieu = { ...existingDuLieu, taiLieuSuaDoi: taiLieuSuaDoiNorm };
        } else {
            const extra = {};
            for (const k of [
                "idKhachHangMoi", "idKhachHang", "idDoiTac", "maNhanHieu", "nhanHieu",
                "dsNhomSPDV", "chiTietNhomSPDV", "mauSacNH", "anhBang", "soBang", "daiDienSHTT",
            ]) {
                if (body[k] !== undefined) extra[k] = body[k];
            }
            updatedDuLieu = {
                ...existingDuLieu,
                ...(duLieuThayDoi !== undefined ? parseJsonObject(duLieuThayDoi) : {}),
                ...extra,
                ...(taiLieuSuaDoiNorm !== undefined ? { taiLieuSuaDoi: taiLieuSuaDoiNorm } : {}),
            };
        }

        const rawIncomingSoDon = soDonSD !== undefined ? soDonSD : soDon;
        const incomingSoDon = normalizeOptionalSoDon(rawIncomingSoDon);
        const resolvedSoDon = nextStatus === 2 ? null : (incomingSoDon !== undefined ? incomingSoDon : record.soDon);

        const adminFields = {
            soDon: resolvedSoDon,
            maHoSoTTHC: maHoSoTTHC !== undefined ? normalizeOptionalText(maHoSoTTHC) : record.maHoSoTTHC,
            ngayYeuCau: ngayYeuCau ?? record.ngayYeuCau,
            moTa: moTaSuaDoi ?? moTa ?? record.moTa,
            duLieuThayDoi: updatedDuLieu,
            maNhanSuCapNhap: req.user?.maNhanSu || maNhanSuCapNhap || record.maNhanSuCapNhap,
        };
        const coreFields = staysApproved
            ? {}
            : {
                  lanSuaDoi: lanSuaDoi ?? record.lanSuaDoi,
                  suaDoiDaiDien: suaDoiDaiDien ?? record.suaDoiDaiDien,
                  ndSuaDoiDaiDien: ndSuaDoiDaiDien ?? record.ndSuaDoiDaiDien,
                  suaDoiTenChuBang: suaDoiTenChuBang ?? record.suaDoiTenChuBang,
                  ndSuaDoiTenChuBang: ndSuaDoiTenChuBang ?? record.ndSuaDoiTenChuBang,
                  suaDoiDiaChi: suaDoiDiaChi ?? record.suaDoiDiaChi,
                  ndSuaDoiDiaChi: ndSuaDoiDiaChi ?? record.ndSuaDoiDiaChi,
                  suaNhan: suaNhan ?? record.suaNhan,
                  ndSuaNhan: ndSuaNhan ?? record.ndSuaNhan,
                  suaNhomSPDV: suaNhomSPDV ?? record.suaNhomSPDV,
                  ndSuaNhomSPDV: ndSuaNhomSPDV ?? record.ndSuaNhomSPDV,
                  suaQuyCheNhanHieu: suaQuyCheNhanHieu ?? record.suaQuyCheNhanHieu,
                  ndSuaQuyCheNhanHieu: ndSuaQuyCheNhanHieu ?? record.ndSuaQuyCheNhanHieu,
                  suaDoiNoiDungKhac: suaDoiNoiDungKhac ?? record.suaDoiNoiDungKhac,
                  ndSuaDoiNoiDungKhac: ndSuaDoiNoiDungKhac ?? record.ndSuaDoiNoiDungKhac,
                  giayUyQuyenGoc: giayUyQuyenGoc ?? record.giayUyQuyenGoc,
                  maUyQuyen: maUyQuyen !== undefined ? normalizeOptionalText(maUyQuyen) : record.maUyQuyen,
                  idGUQ: idGUQ === undefined ? record.idGUQ : idGUQ ? Number(idGUQ) : null,
                  ngayGhiNhanSuaDoi: nextStatus === 1 ? ngayGhiNhanSuaDoi ?? record.ngayGhiNhanSuaDoi : null,
                  duocGhiNhanSuaDoi: nextStatus === 1 ? duocGhiNhanSuaDoi ?? record.duocGhiNhanSuaDoi : false,
              };
        if (staysApproved) {
            adminFields.ngayGhiNhanSuaDoi = ngayGhiNhanSuaDoi ?? record.ngayGhiNhanSuaDoi;
            const incSoQD = normalizeOptionalText(soQuyetDinh);
            const incNgayQD = normalizeOptionalDate(ngayQuyetDinh);
            if (incSoQD !== undefined) adminFields.soQuyetDinh = incSoQD;
            if (incNgayQD !== undefined) adminFields.ngayQuyetDinh = incNgayQD;
        }

        await record.update({ ...adminFields, ...coreFields }, { transaction });

        const incomingSoQD = normalizeOptionalText(soQuyetDinh);
        const incomingNgayQD = normalizeOptionalDate(ngayQuyetDinh);

        let gcnMoi = null;
        if (nextStatus === 1) {
            const approved = await approveDonSuaDoiGCN_NH_VN(record, body, transaction);
            gcnMoi = approved.gcnMoi;
            await record.update({ hanTraLoi: null, tuDongTuChoi: false }, { transaction });
        } else if (nextStatus === 2) {
            if (record.idGCN_NH) {
                await rollbackSpawnedChildGCN(record, transaction);
            }
            const resolvedSoQD = incomingSoQD !== undefined ? incomingSoQD : (record.soQuyetDinh ?? null);
            const resolvedNgayQD = incomingNgayQD !== undefined ? incomingNgayQD : (record.ngayQuyetDinh ?? null);
            await record.update(
                {
                    trangThaiDuyet: 2,
                    idGCN_NH: null,
                    soDon: null,
                    ngayChapThuan: null,
                    ngayGhiNhanSuaDoi: null,
                    ngayTuChoi: normalizeOptionalDate(ngayTuChoi) || resolvedNgayQD || record.ngayTuChoi || todayVN(),
                    lyDoTuChoi: lyDoTuChoi !== undefined ? lyDoTuChoi : record.lyDoTuChoi,
                    soQuyetDinh: resolvedSoQD,
                    ngayQuyetDinh: resolvedNgayQD,
                    duocGhiNhanSuaDoi: false,
                    hanTraLoi: null,
                    tuDongTuChoi: currentStatus === 2 && body.tuDongTuChoi !== false ? Boolean(record.tuDongTuChoi) : false,
                },
                { transaction }
            );
        } else {
            if (record.idGCN_NH) {
                await rollbackSpawnedChildGCN(record, transaction);
            }
            await record.update(
                {
                    trangThaiDuyet: 0,
                    idGCN_NH: null,
                    ngayChapThuan: null,
                    ngayGhiNhanSuaDoi: null,
                    ngayTuChoi: null,
                    lyDoTuChoi: null,
                    soQuyetDinh: null,
                    ngayQuyetDinh: null,
                    duocGhiNhanSuaDoi: false,
                    tuDongTuChoi: false,
                },
                { transaction }
            );
            await syncActiveHanTraLoiSuaDoiGCN_VN(record.id, transaction);
            await record.reload({ transaction });
        }

        await transaction.commit();

        return res.status(200).json({
            message: "Cập nhật tờ khai sửa đổi GCN nhãn hiệu thành công!",
            data: record,
            donSuaDoiGCN: record,
            gcnMoi,
        });
    } catch (error) {
        if (transaction && !transaction.finished) {
            await transaction.rollback();
        }
        console.error("❌ Lỗi cập nhật đơn sửa đổi GCN:", error);
        return res.status(500).json({ message: error.message });
    }
};

/**
 * 3. CHI TIẾT TỜ KHAI SỬA ĐỔI GCN NHÃN HIỆU VN
 * POST /api/gcn_nh_sd_vn/detail | GET /api/gcn_nh_sd_vn/detail/:id
 */
export const getApplication_SD_GCN_VNDetail = async (req, res) => {
    try {
        const id = req.params?.id || req.body?.id || req.body?.idDonSuaDoiGCN || req.query?.id;
        const { idGCN_NH, idGCN_NH_Goc } = req.body || {};

        const whereCondition = {};
        if (id) whereCondition.id = id;
        else if (idGCN_NH) whereCondition.idGCN_NH = idGCN_NH;
        else if (idGCN_NH_Goc) whereCondition.idGCN_NH_Goc = idGCN_NH_Goc;
        else {
            return res.status(400).json({ message: "Thiếu id hoặc idGCN_NH / idGCN_NH_Goc!" });
        }

        if (id) await autoRejectExpiredDonSuaDoiGCN_VN({ id: Number(id) });
        await autoRejectExpiredDonSuaDoiGCN_VN();

        const gcnInclude = () => [
            { model: NhanHieu, as: "NhanHieu", required: false, attributes: ["maNhanHieu", "tenNhanHieu", "linkAnh", "moTa"] },
            {
                model: KhachHangCuoi,
                as: "KhachHangCuoi",
                required: false,
                include: [{ model: QuocGia, as: "quocGia", required: false, attributes: ["maQuocGia", "tenQuocGia"] }],
            },
            {
                model: DoiTac,
                as: "DoiTac",
                required: false,
                attributes: ["id", "maDoiTac", "tenDoiTac", "maQuocGia", "diaChi", "sdt", "email"],
            },
            {
                model: GiayUyQuyen,
                as: "GiayUyQuyen",
                required: false,
                attributes: ["id", "soGUQ", "soDonGoc", "ngayUyQuyen", "ngayHetHan", "loaiGUQ"],
            },
        ];

        const record = await DonSuaDoiGCN_NH_VN.findOne({
            where: whereCondition,
            include: [
                { model: GCN_NH, as: "gcnMoi", required: false, include: gcnInclude() },
                { model: GCN_NH, as: "gcnGoc", required: false, include: gcnInclude() },
                { model: LichSuPhanHoiSuaDoiGCN_NH_VN, as: "lichSuPhanHoi", required: false },
                { model: GiayUyQuyen, as: "giayUyQuyen", required: false },
            ],
            order: [
                ["createdAt", "DESC"],
                [{ model: LichSuPhanHoiSuaDoiGCN_NH_VN, as: "lichSuPhanHoi" }, "lanThongBao", "ASC"],
                [{ model: LichSuPhanHoiSuaDoiGCN_NH_VN, as: "lichSuPhanHoi" }, "id", "ASC"],
            ],
        });

        if (!record) {
            return res.status(404).json({ message: "Không tìm thấy tờ khai sửa đổi GCN nhãn hiệu!" });
        }

        const plain = record.toJSON();
        const isApproved = Number(plain.trangThaiDuyet) === 1;
        const isRejected = Number(plain.trangThaiDuyet) === 2;

        let nhanSuCapNhap = null;
        if (plain.maNhanSuCapNhap) {
            nhanSuCapNhap = await NhanSu.findOne({
                where: { maNhanSu: plain.maNhanSuCapNhap },
                attributes: ["maNhanSu", "hoTen"],
                raw: true,
            }).catch(() => null);
        }

        const graph = await getGCNLineageGraph();
        const familyIds = expandGCNFamilyIds([plain.idGCN_NH_Goc, plain.idGCN_NH].filter(Boolean), graph);
        const { rootId } = graph.getRootAndDepth(plain.idGCN_NH_Goc);

        const [gcnGocBanDau, chainRows] = await Promise.all([
            GCN_NH.findByPk(rootId, {
                attributes: ["id", "soBang", "soDon", "ngayCapBang", "ngayNopDon", "loaiBang", "maHoSo"],
                raw: true,
            }),
            DonSuaDoiGCN_NH_VN.findAll({
                where: { idGCN_NH_Goc: { [Op.in]: familyIds.length ? familyIds : [plain.idGCN_NH_Goc] } },
                attributes: [
                    "id", "soDon", "maHoSoTTHC", "lanSuaDoi", "ngayYeuCau", "ngayGhiNhanSuaDoi", "trangThaiDuyet",
                    "idGCN_NH", "idGCN_NH_Goc", "ngayChapThuan", "ngayTuChoi", "hanTraLoi",
                    "soQuyetDinh", "ngayQuyetDinh", "tuDongTuChoi", "createdAt",
                ],
                order: [["lanSuaDoi", "ASC"], ["createdAt", "ASC"], ["id", "ASC"]],
                raw: true,
            }),
        ]);

        const chuoiSuaDoi = chainRows.map((item) => ({
            ...item,
            ngayGhiNhanSuaDoi: Number(item.trangThaiDuyet) === 1 ? item.ngayGhiNhanSuaDoi : null,
            ngayChapThuan: Number(item.trangThaiDuyet) === 1 ? item.ngayChapThuan : null,
            soQuyetDinh: Number(item.trangThaiDuyet) === 0 ? null : (item.soQuyetDinh || null),
            ngayQuyetDinh: Number(item.trangThaiDuyet) === 0 ? null : (item.ngayQuyetDinh || null),
            isCurrent: item.id === plain.id,
        }));

        const duLieu = parseJsonObject(plain.duLieuThayDoi);
        const dsPhanHoi = plain.lichSuPhanHoi || [];

        plain.gcn = plain.gcnMoi || plain.gcnGoc || null;
        plain.soBangGoc = plain.gcnGoc?.soBang || null;
        plain.ngayCapBangGoc = plain.gcnGoc?.ngayCapBang || null;
        plain.soDon = isRejected ? null : (normalizeOptionalSoDon(plain.soDon) ?? null);
        plain.soDonSD = plain.soDon;
        plain.ngayGhiNhanSuaDoi = isApproved ? plain.ngayGhiNhanSuaDoi : null;
        plain.ngayChapThuan = isApproved ? plain.ngayChapThuan : null;
        plain.gcnGocBanDau = gcnGocBanDau || null;
        plain.chuoiSuaDoi = chuoiSuaDoi;
        plain.capDoSuaDoi = plain.lanSuaDoi ?? chuoiSuaDoi.findIndex((x) => x.isCurrent) + 1;
        plain.dangChoTraLoiCuc = dsPhanHoi.some((p) => !p.ngayTraLoi);
        plain.taiLieuSuaDoi = Array.isArray(duLieu.taiLieuSuaDoi) ? duLieu.taiLieuSuaDoi : [];
        plain.giayUyQuyenSuaDoi = {
            giayUyQuyenGoc: plain.giayUyQuyenGoc ?? null,
            maUyQuyen: plain.maUyQuyen || null,
            idGUQ: plain.idGUQ ?? null,
            giayUyQuyen: plain.giayUyQuyen || null,
        };
        plain.nhanSuCapNhap = nhanSuCapNhap;
        plain.tenNhanSuCapNhap = nhanSuCapNhap?.hoTen || null;
        plain.soQuyetDinh = Number(plain.trangThaiDuyet) === 0 ? null : (plain.soQuyetDinh || null);
        plain.ngayQuyetDinh = Number(plain.trangThaiDuyet) === 0 ? null : (plain.ngayQuyetDinh || null);

        return res.status(200).json(plain);
    } catch (error) {
        console.error("❌ Lỗi lấy chi tiết đơn sửa đổi GCN:", error);
        return res.status(500).json({ message: error.message });
    }
};

/**
 * 4. DANH SÁCH TỜ KHAI SỬA ĐỔI GCN NHÃN HIỆU VN (SQL WHERE + LIMIT/OFFSET, KHÔNG load duLieuThayDoi / anhBang)
 * POST /api/gcn_nh_sd_vn/list | /api/application_sd_gcn_nh_vn/list
 */
export const getAllApplication_SD_GCN_VN = async (req, res) => {
    try {
        await autoRejectExpiredDonSuaDoiGCN_VN();

        const body = req.body || {};
        const {
            soBang,
            soDon,
            searchText,
            trangThaiDuyet,
            customerName,
            partnerName,
            brandName,
            filterCondition = {},
            pageIndex = 1,
            pageSize = 20,
        } = body;

        const safePageIndex = Math.max(Number(pageIndex) || 1, 1);
        const safePageSize = Math.min(Math.max(Number(pageSize) || 20, 1), 5000);
        const offset = (safePageIndex - 1) * safePageSize;

        const searchTerm = String(searchText || soBang || soDon || "").trim();
        const effectiveCustomerName = customerName || body.tenKhachHang || body.maKhachHang;
        const effectivePartnerName = partnerName || body.tenDoiTac || body.maDoiTac;
        const effectiveBrandName = brandName || body.tenNhanHieu || body.maNhanHieu;

        const hanTraLoiFilter = body.hanTraLoiFilter ?? filterCondition.hanTraLoiFilter;
        const sortByHanTraLoi = body.sortByHanTraLoi ?? filterCondition.sortByHanTraLoi;
        const selectedField = body.selectedField ?? filterCondition.selectedField;
        const fromDate = body.fromDate ?? filterCondition.fromDate;
        const toDate = body.toDate ?? filterCondition.toDate;

        const whereCondition = {};
        const andClauses = [];

        if (trangThaiDuyet !== undefined && trangThaiDuyet !== null && trangThaiDuyet !== "") {
            whereCondition.trangThaiDuyet = Number(trangThaiDuyet);
        }

        if (hanTraLoiFilter) {
            const today = todayVN();
            if (["<3", "<7", "<15", "<30"].includes(hanTraLoiFilter)) {
                whereCondition.hanTraLoi = { [Op.between]: [today, addDays(today, Number(hanTraLoiFilter.slice(1)))] };
            } else if (hanTraLoiFilter === "overdue") {
                whereCondition.hanTraLoi = { [Op.lt]: today };
            }
        }

        const ALLOWED_DATE_FIELDS = new Set(["ngayYeuCau", "ngayGhiNhanSuaDoi", "hanTraLoi"]);
        if (selectedField && ALLOWED_DATE_FIELDS.has(selectedField) && (fromDate || toDate)) {
            if (fromDate && toDate) {
                whereCondition[selectedField] = { [Op.between]: [fromDate, toDate] };
            } else if (fromDate) {
                whereCondition[selectedField] = { [Op.gte]: fromDate };
            } else if (toDate) {
                whereCondition[selectedField] = { [Op.lte]: toDate };
            }
        }

        if (effectiveBrandName) {
            const c = buildTokenOrFieldsCondition(effectiveBrandName, [
                "$gcnGoc.NhanHieu.tenNhanHieu$",
                "$gcnMoi.NhanHieu.tenNhanHieu$",
            ]);
            if (c) andClauses.push(c);
        }
        if (effectiveCustomerName) {
            const c = buildTokenOrFieldsCondition(effectiveCustomerName, [
                "$gcnGoc.KhachHangCuoi.tenKhachHang$",
                "$gcnGoc.KhachHangCuoi.maKhachHang$",
                "$gcnMoi.KhachHangCuoi.tenKhachHang$",
                "$gcnMoi.KhachHangCuoi.maKhachHang$",
                "$DonSuaDoiGCN_NH_VN.ndSuaDoiTenChuBang$",
            ]);
            if (c) andClauses.push(c);
        }
        if (effectivePartnerName) {
            const c = buildTokenOrFieldsCondition(effectivePartnerName, [
                "$gcnGoc.DoiTac.tenDoiTac$",
                "$gcnGoc.DoiTac.maDoiTac$",
                "$gcnMoi.DoiTac.tenDoiTac$",
                "$gcnMoi.DoiTac.maDoiTac$",
            ]);
            if (c) andClauses.push(c);
        }
        if (searchTerm) {
            const c = buildTokenOrFieldsCondition(searchTerm, [
                "$DonSuaDoiGCN_NH_VN.soDon$",
                "$DonSuaDoiGCN_NH_VN.maHoSoTTHC$",
                "$DonSuaDoiGCN_NH_VN.soQuyetDinh$",
                "$gcnGoc.soBang$",
                "$gcnGoc.soDon$",
                "$gcnGoc.maHoSo$",
                "$gcnMoi.soBang$",
                "$gcnMoi.soDon$",
                "$gcnMoi.maHoSo$",
            ]);
            if (c) andClauses.push(c);
        }

        if (andClauses.length > 0) {
            whereCondition[Op.and] = andClauses;
        }

        const gcnAttributes = [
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
            "idGCN_NH_Goc",
        ];

        const buildGcnIncludes = () => [
            { model: NhanHieu, as: "NhanHieu", attributes: ["tenNhanHieu", "linkAnh"], required: false },
            { model: KhachHangCuoi, as: "KhachHangCuoi", attributes: ["tenKhachHang", "maKhachHang"], required: false },
            { model: DoiTac, as: "DoiTac", attributes: ["tenDoiTac", "maDoiTac"], required: false },
        ];

        const listOrder = [];
        if (sortByHanTraLoi) {
            listOrder.push([literal("`DonSuaDoiGCN_NH_VN`.`hanTraLoi` IS NULL"), "ASC"]);
            listOrder.push(["hanTraLoi", String(sortByHanTraLoi).toLowerCase() === "desc" ? "DESC" : "ASC"]);
        }
        listOrder.push(["updatedAt", "DESC"], ["createdAt", "DESC"]);

        const { count: totalItems, rows: pagedRows } = await DonSuaDoiGCN_NH_VN.findAndCountAll({
            where: whereCondition,
            attributes: { exclude: ["duLieuThayDoi"] },
            distinct: true,
            col: "id",
            subQuery: false,
            include: [
                { model: GCN_NH, as: "gcnMoi", required: false, attributes: gcnAttributes, include: buildGcnIncludes() },
                { model: GCN_NH, as: "gcnGoc", required: false, attributes: gcnAttributes, include: buildGcnIncludes() },
            ],
            order: listOrder,
            limit: safePageSize,
            offset,
        });

        const pagedIds = pagedRows.map((r) => r.id);
        const phanHoiStats = pagedIds.length
            ? await LichSuPhanHoiSuaDoiGCN_NH_VN.findAll({
                  attributes: [
                      "idDonSuaDoiGCN",
                      [fn("COUNT", col("id")), "soLan"],
                      [fn("SUM", literal("CASE WHEN ngayTraLoi IS NULL THEN 1 ELSE 0 END")), "chuaTraLoi"],
                  ],
                  where: { idDonSuaDoiGCN: { [Op.in]: pagedIds } },
                  group: ["idDonSuaDoiGCN"],
                  raw: true,
              })
            : [];
        const phanHoiMap = new Map(phanHoiStats.map((s) => [s.idDonSuaDoiGCN, s]));

        const data = pagedRows.map((r) => {
            const plain = r.toJSON();
            const isApproved = Number(plain.trangThaiDuyet) === 1;
            const isRejected = Number(plain.trangThaiDuyet) === 2;
            const stat = phanHoiMap.get(plain.id);

            plain.gcn = plain.gcnMoi || plain.gcnGoc || null;
            plain.soBangGoc = plain.gcnGoc?.soBang || null;
            plain.ngayCapBangGoc = plain.gcnGoc?.ngayCapBang || null;
            plain.soDon = isRejected ? null : (normalizeOptionalSoDon(plain.soDon) ?? null);
            plain.soDonSD = plain.soDon;
            plain.ngayGhiNhanSuaDoi = isApproved ? plain.ngayGhiNhanSuaDoi : null;
            plain.ngayChapThuan = isApproved ? plain.ngayChapThuan : null;
            plain.soQuyetDinh = Number(plain.trangThaiDuyet) === 0 ? null : (plain.soQuyetDinh || null);
            plain.ngayQuyetDinh = Number(plain.trangThaiDuyet) === 0 ? null : (plain.ngayQuyetDinh || null);
            plain.soLanThongBaoCuc = Number(stat?.soLan) || 0;
            plain.dangChoTraLoiCuc = (Number(stat?.chuaTraLoi) || 0) > 0;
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
        console.error("Lỗi application_sd_gcn_nh_vn/list:", error);
        return res.status(500).json({
            message: "Lỗi khi lấy danh sách đơn sửa đổi GCN",
            error: error.message,
        });
    }
};

/**
 * 5. XÓA TỜ KHAI SỬA ĐỔI GCN NHÃN HIỆU VN
 * POST /api/gcn_nh_sd_vn/delete | DELETE /api/gcn_nh_sd_vn/delete/:id
 */
export const deleteApplication_SD_GCN_VN = async (req, res) => {
    const transaction = await sequelize.transaction();
    try {
        const id = req.params?.id || req.body?.id || req.body?.idDonSuaDoiGCN;
        if (!id) {
            await transaction.rollback();
            return res.status(400).json({ message: "Thiếu ID tờ khai sửa đổi GCN cần xóa!" });
        }

        const record = await DonSuaDoiGCN_NH_VN.findByPk(id, {
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
        if (!record) {
            await transaction.rollback();
            return res.status(404).json({ message: "Không tìm thấy tờ khai sửa đổi GCN!" });
        }

        if (record.idGCN_NH) {
            await rollbackSpawnedChildGCN(record, transaction);
        }
        await LichSuPhanHoiSuaDoiGCN_NH_VN.destroy({ where: { idDonSuaDoiGCN: id }, transaction });
        await record.destroy({ transaction });
        await transaction.commit();

        return res.status(200).json({
            message: "Đã xóa tờ khai sửa đổi GCN thành công!",
            data: { id: Number(id) },
        });
    } catch (error) {
        if (transaction && !transaction.finished) {
            await transaction.rollback();
        }
        return res.status(500).json({ message: error.message });
    }
};

/**
 * 6. VÒNG PHẢN HỒI VỚI CỤC SHTT (SỬA ĐỔI GCN VN)
 * POST /api/gcn_nh_sd_vn/phan-hoi/save | /api/application_sd_gcn_nh_vn/phan-hoi/save
 */
export const savePhanHoiSuaDoiGCN_VN = async (req, res) => {
    const transaction = await sequelize.transaction();
    try {
        const body = req.body || {};
        const idDonSuaDoiGCN = body.idDonSuaDoiGCN ?? body.idDonSuaDoi ?? body.donSuaDoiGCNId;
        const phanHoiId = body.id ?? body.phanHoiId ?? null;

        if (!idDonSuaDoiGCN) {
            await transaction.rollback();
            return res.status(400).json({ message: "Thiếu idDonSuaDoiGCN." });
        }

        const don = await DonSuaDoiGCN_NH_VN.findByPk(idDonSuaDoiGCN, {
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
        if (!don) {
            await transaction.rollback();
            return res.status(404).json({ message: "Không tìm thấy tờ khai sửa đổi GCN." });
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
                return res.status(400).json({ message: "Tờ khai đã được chấp thuận, không thể thêm vòng thông báo mới." });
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
            const maxLan = (await LichSuPhanHoiSuaDoiGCN_NH_VN.max("lanThongBao", { where: { idDonSuaDoiGCN }, transaction })) || 0;
            phanHoi = await LichSuPhanHoiSuaDoiGCN_NH_VN.create(
                { ...data, idDonSuaDoiGCN, lanThongBao: maxLan + 1, maNhanSuCapNhap },
                { transaction }
            );
        } else {
            phanHoi = await LichSuPhanHoiSuaDoiGCN_NH_VN.findOne({ where: { id: phanHoiId, idDonSuaDoiGCN }, transaction });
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

        const hanTraLoi = await syncActiveHanTraLoiSuaDoiGCN_VN(idDonSuaDoiGCN, transaction);
        await don.reload({ transaction });
        await transaction.commit();

        return res.status(200).json({
            message: reopened ? "Đã lưu vòng phản hồi và mở lại tờ khai sửa đổi GCN." : "Lưu vòng phản hồi thành công.",
            phanHoi,
            hanTraLoi,
            reopened,
            donSuaDoiGCN: {
                id: don.id,
                trangThaiDuyet: don.trangThaiDuyet,
                tuDongTuChoi: don.tuDongTuChoi,
                hanTraLoi: don.hanTraLoi,
            },
        });
    } catch (error) {
        if (transaction && !transaction.finished) await transaction.rollback();
        console.error("❌ Lỗi lưu vòng phản hồi sửa đổi GCN:", error);
        return res.status(500).json({ message: error.message });
    }
};

/**
 * POST /api/gcn_nh_sd_vn/phan-hoi/delete | DELETE /api/gcn_nh_sd_vn/phan-hoi/:phanHoiId
 */
export const deletePhanHoiSuaDoiGCN_VN = async (req, res) => {
    const transaction = await sequelize.transaction();
    try {
        const phanHoiId = req.params?.phanHoiId || req.body?.id || req.body?.phanHoiId;
        if (!phanHoiId) {
            await transaction.rollback();
            return res.status(400).json({ message: "Thiếu id vòng phản hồi cần xóa." });
        }

        const phanHoi = await LichSuPhanHoiSuaDoiGCN_NH_VN.findByPk(phanHoiId, { transaction });
        if (!phanHoi) {
            await transaction.rollback();
            return res.status(404).json({ message: "Không tìm thấy vòng phản hồi." });
        }

        const idDonSuaDoiGCN = phanHoi.idDonSuaDoiGCN;
        const don = await DonSuaDoiGCN_NH_VN.findByPk(idDonSuaDoiGCN, {
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
        if (!don) {
            await transaction.rollback();
            return res.status(404).json({ message: "Không tìm thấy tờ khai sửa đổi GCN." });
        }
        if (Number(don.trangThaiDuyet) === 1) {
            await transaction.rollback();
            return res.status(400).json({ message: "Tờ khai đã được chấp thuận, không thể xóa vòng phản hồi." });
        }

        await phanHoi.destroy({ transaction });

        const remaining = await LichSuPhanHoiSuaDoiGCN_NH_VN.findAll({
            where: { idDonSuaDoiGCN },
            attributes: ["id", "lanThongBao"],
            order: [["lanThongBao", "ASC"], ["id", "ASC"]],
            transaction,
        });
        for (let i = 0; i < remaining.length; i++) {
            if (remaining[i].lanThongBao !== i + 1) {
                await remaining[i].update({ lanThongBao: i + 1 }, { transaction });
            }
        }

        const hanTraLoi = await syncActiveHanTraLoiSuaDoiGCN_VN(idDonSuaDoiGCN, transaction);
        await transaction.commit();

        return res.status(200).json({
            message: "Đã xóa vòng phản hồi.",
            data: { id: Number(phanHoiId), idDonSuaDoiGCN },
            hanTraLoi,
        });
    } catch (error) {
        if (transaction && !transaction.finished) await transaction.rollback();
        console.error("❌ Lỗi xóa vòng phản hồi sửa đổi GCN:", error);
        return res.status(500).json({ message: error.message });
    }
};
