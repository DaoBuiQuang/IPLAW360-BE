// controllers/KH/donSuaDoi_NH_KHController.js
import { sequelize } from "../../config/db.js";
import { Op, literal, fn, col } from "sequelize";
import crypto from "crypto";
import { DonDangKyNhanHieu_KH } from "../../models/KH/donDangKyNhanHieu_KHModel.js";
import { DonSuaDoi_NH_KH } from "../../models/KH_SuaDoi_NH/donSuaDoiNH_KHModel.js";
import { LichSuPhanHoiSuaDoi_NH_KH } from "../../models/KH_SuaDoi_NH/lichSuPhanHoiSuaDoiNH_KHModel.js";
import { DonDK_SPDV_KH } from "../../models/KH/donDK_SPDVModel_KHModel.js";
import { TaiLieu_KH } from "../../models/KH/taiLieuKH_Model.js";
import { LichSuThamDinh_KH } from "../../models/KH/lichSuThamDinh_KHModel.js";
import { LichSuGiaHan_KH } from "../../models/KH/lichSuGiaHan_KH.js";
import { DonTachNH_KH } from "../../models/KH_TachDon_NH/donTachNH_KHModel.js";
import { DonCQSH_KH } from "../../models/KH_ChuyenQuyenSH/donCQSH_KHModel.js";
import { KhachHangCuoi } from "../../models/khanhHangCuoiModel.js";
import { NhanHieu } from "../../models/nhanHieuModel.js";
import { DoiTac } from "../../models/doiTacModel.js";
import { GiayUyQuyen } from "../../models/GiayUyQuyenModel.js";
import { QuocGia } from "../../models/quocGiaModel.js";
import { SanPham_DichVu } from "../../models/sanPham_DichVuModel.js";
import { NhanSu } from "../../models/nhanSuModel.js";
import { saveBase64ToCategory } from "../../utils/fileStorageHelper.js";

/* =========================================================================
 * HELPERS CHUNG: ngày VN, parse JSON, đồng bộ hanTraLoi, tự động từ chối, phả hệ KH
 * ========================================================================= */

export const todayVN = () => new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);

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

const generateMaDonDangKyKH = (prefix) => {
    const safePrefix = prefix && String(prefix).trim() !== "" ? String(prefix).trim() : "SD_KH";
    const randomStr = crypto.randomBytes(3).toString("hex");
    return `${safePrefix}_${randomStr}`;
};

// Sinh mã khách hàng mới duy nhất từ mã cũ (tương đương VN)
export async function generateUniqueMaKhachHangKH(maCu, transaction = null) {
    const basePrefix = maCu ? String(maCu).split("-")[0] : "KH";
    let charCode = 65; // 'A'
    if (maCu && String(maCu).includes("-")) {
        const parts = String(maCu).split("-");
        const suffix = parts[parts.length - 1];
        if (/^[A-Z]$/.test(suffix)) {
            charCode = suffix.charCodeAt(0) + 1;
        }
    }

    for (let attempt = 0; attempt < 26; attempt++) {
        const candidate = `${basePrefix}-${String.fromCharCode(charCode + attempt)}`;
        const existed = await KhachHangCuoi.findOne({
            where: { maKhachHang: candidate },
            attributes: ["id"],
            transaction,
        });
        if (!existed) return candidate;
    }

    return `${basePrefix}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
}

// Tạo DonDangKyNhanHieu_KH kế thừa an toàn (tránh lỗi unique maHoSoVuViec khi maHoSoVuViec khác null)
export const createChildDonKHSafely = async (donPayload, transaction) => {
    try {
        return await DonDangKyNhanHieu_KH.create(donPayload, { transaction });
    } catch (err) {
        if (err?.name === "SequelizeUniqueConstraintError") {
            return await DonDangKyNhanHieu_KH.create(
                {
                    ...donPayload,
                    maHoSoVuViec: donPayload.maHoSoVuViec ? donPayload.maDonDangKy : null,
                },
                { transaction }
            );
        }
        throw err;
    }
};

// Đồ thị phả hệ đơn đăng ký KH (Sửa đổi + Tách đơn + Chuyển quyền)
export const getDonKHLineageGraph = async () => {
    const [sdRows, tdRows, cqRows] = await Promise.all([
        DonSuaDoi_NH_KH.findAll({
            where: {
                maDonDangKy: { [Op.and]: [{ [Op.not]: null }, { [Op.ne]: "" }] },
                maDonDangKyGoc: { [Op.and]: [{ [Op.not]: null }, { [Op.ne]: "" }] },
            },
            attributes: ["id", "maDonDangKy", "maDonDangKyGoc", "soDon", "ngayYeuCau", "createdAt"],
            raw: true,
        }).catch(() => []),
        DonTachNH_KH.findAll({
            where: {
                maDonDangKy: { [Op.and]: [{ [Op.not]: null }, { [Op.ne]: "" }] },
                maDonDangKyGoc: { [Op.and]: [{ [Op.not]: null }, { [Op.ne]: "" }] },
            },
            attributes: ["id", "maDonDangKy", "maDonDangKyGoc", "soDon", "ngayYeuCau", "createdAt"],
            raw: true,
        }).catch(() => []),
        DonCQSH_KH.findAll({
            where: {
                maDonDangKy: { [Op.and]: [{ [Op.not]: null }, { [Op.ne]: "" }] },
                maDonDangKyGoc: { [Op.and]: [{ [Op.not]: null }, { [Op.ne]: "" }] },
            },
            attributes: ["id", "maDonDangKy", "maDonDangKyGoc", "soDon", "ngayYeuCau", "createdAt"],
            raw: true,
        }).catch(() => []),
    ]);

    const parentOf = new Map();
    const childrenOf = new Map();

    const addEdge = (parentMaDon, childMaDon, loaiBienDong, row) => {
        if (!parentMaDon || !childMaDon || parentMaDon === childMaDon) return;
        const edgeInfo = {
            parentMaDon,
            childMaDon,
            loaiBienDong,
            id: row.id,
            soDonBienDong: row.soDon || null,
            ngayYeuCau: row.ngayYeuCau || null,
            createdAt: row.createdAt || null,
        };
        if (!parentOf.has(childMaDon)) parentOf.set(childMaDon, edgeInfo);
        if (!childrenOf.has(parentMaDon)) childrenOf.set(parentMaDon, []);
        const list = childrenOf.get(parentMaDon);
        if (!list.some((x) => x.childMaDon === childMaDon)) list.push(edgeInfo);
    };

    for (const r of sdRows) addEdge(r.maDonDangKyGoc, r.maDonDangKy, "SUA_DOI", r);
    for (const r of tdRows) addEdge(r.maDonDangKyGoc, r.maDonDangKy, "TACH_DON", r);
    for (const r of cqRows) addEdge(r.maDonDangKyGoc, r.maDonDangKy, "CHUYEN_QUYEN", r);

    const getRootAndDepth = (maDon) => {
        let curr = maDon;
        let depth = 0;
        const visited = new Set([curr]);
        while (parentOf.has(curr)) {
            const p = parentOf.get(curr).parentMaDon;
            if (!p || visited.has(p)) break;
            visited.add(p);
            curr = p;
            depth++;
        }
        return { rootMaDon: curr, depth };
    };

    return { parentOf, childrenOf, getRootAndDepth };
};

export const expandDonKHFamilyIds = (seedMaDonList, graph) => {
    const { parentOf, childrenOf } = graph;
    const expanded = new Set();
    const queue = [];

    for (const id of seedMaDonList || []) {
        if (id && !expanded.has(id)) {
            expanded.add(id);
            queue.push(id);
        }
    }
    while (queue.length > 0) {
        const curr = queue.shift();
        if (parentOf.has(curr)) {
            const p = parentOf.get(curr).parentMaDon;
            if (p && !expanded.has(p)) {
                expanded.add(p);
                queue.push(p);
            }
        }
        if (childrenOf.has(curr)) {
            for (const edge of childrenOf.get(curr)) {
                if (edge.childMaDon && !expanded.has(edge.childMaDon)) {
                    expanded.add(edge.childMaDon);
                    queue.push(edge.childMaDon);
                }
            }
        }
    }
    return Array.from(expanded);
};

const resolveFamilyKH = async (seedMaDonList) => {
    const graph = await getDonKHLineageGraph();
    const family = expandDonKHFamilyIds(seedMaDonList.filter(Boolean), graph);
    return { graph, family };
};

export const resolveOriginalLoaiDonKH = async (maDonDangKy, transaction = null) => {
    if (!maDonDangKy) return 1;
    const [inTach, inSuaDoi, inCQSH] = await Promise.all([
        DonTachNH_KH.findOne({ where: { maDonDangKy }, attributes: ["id"], transaction }).catch(() => null),
        DonSuaDoi_NH_KH.findOne({ where: { maDonDangKy, trangThaiDuyet: 1 }, attributes: ["id"], transaction }).catch(() => null),
        DonCQSH_KH.findOne({ where: { maDonDangKy, trangThaiDuyet: 1 }, attributes: ["id"], transaction }).catch(() => null),
    ]);
    if (inTach) return 3;
    if (inSuaDoi) return 2;
    if (inCQSH) return 4;
    return 1;
};

/**
 * Hoàn tác đơn kế thừa KH đã sinh khi chuyển trạng thái 1 -> 0 / 2 hoặc xóa tờ khai
 */
export const rollbackSpawnedChildDonKH = async (record, transaction = null) => {
    if (!record || !record.maDonDangKy) return;

    const parentMaDon = record.maDonDangKyGoc;
    const childMaDon = record.maDonDangKy;

    if (childMaDon && childMaDon !== parentMaDon) {
        // 1. Kiểm tra đơn con có phát sinh biến động cấp sau hay chưa (Sửa đổi / Tách đơn / Chuyển quyền)
        const [downstreamSD, downstreamTD, downstreamCQ] = await Promise.all([
            DonSuaDoi_NH_KH.count({ where: { maDonDangKyGoc: childMaDon }, transaction }),
            DonTachNH_KH.count({ where: { maDonDangKyGoc: childMaDon }, transaction }),
            DonCQSH_KH.count({ where: { maDonDangKyGoc: childMaDon }, transaction }),
        ]);

        if (downstreamSD > 0 || downstreamTD > 0 || downstreamCQ > 0) {
            throw new Error(
                `Đơn con (${childMaDon}) đã phát sinh tờ khai biến động cấp sau (Sửa đổi/Chuyển quyền/Tách đơn). Vui lòng hoàn tác hoặc xóa tờ khai cấp sau trước!`
            );
        }

        // 2. Lưu snapshot dữ liệu của đơn con vào duLieuThayDoi để khi duyệt lại vẫn đầy đủ
        const childDon = await DonDangKyNhanHieu_KH.findOne({
            where: { maDonDangKy: childMaDon },
            transaction,
        });

        const existingDuLieu = parseJsonObject(record.duLieuThayDoi);
        let mergedDuLieu = { ...existingDuLieu };

        if (childDon) {
            const childSPDVs = await DonDK_SPDV_KH.findAll({
                where: { maDonDangKy: childMaDon },
                attributes: ["maSPDV"],
                raw: true,
                transaction,
            }).catch(() => []);
            const spdvCodes = childSPDVs.map((s) => s.maSPDV).filter(Boolean);

            mergedDuLieu = {
                ...existingDuLieu,
                idKhachHangMoi: existingDuLieu.idKhachHangMoi ?? childDon.idKhachHang,
                idKhachHang: existingDuLieu.idKhachHang ?? childDon.idKhachHang,
                maNhanHieu: existingDuLieu.maNhanHieu ?? childDon.maNhanHieu,
                idDoiTac: existingDuLieu.idDoiTac ?? childDon.idDoiTac,
                idGUQ: existingDuLieu.idGUQ ?? childDon.idGUQ,
                daiDienSHTT: existingDuLieu.daiDienSHTT ?? childDon.daiDienSHTT,
                maHoSo: existingDuLieu.maHoSo ?? childDon.maHoSo ?? childDon.maHoSoVuViec,
                soDonMoi: existingDuLieu.soDonMoi ?? childDon.soDon,
                maSPDVList: existingDuLieu.maSPDVList ?? (spdvCodes.length > 0 ? spdvCodes : undefined),
            };
        }

        // 3. Gỡ FK maDonDangKy trên record trước khi xóa đơn con
        await record.update(
            {
                maDonDangKy: null,
                duLieuThayDoi: mergedDuLieu,
            },
            { transaction }
        );

        // 4. Xóa dữ liệu con phụ thuộc của đơn kế thừa và xóa đơn kế thừa
        await LichSuGiaHan_KH.destroy({ where: { maDonDangKy: childMaDon }, transaction }).catch(() => {});
        await LichSuThamDinh_KH.destroy({ where: { maDonDangKy: childMaDon }, transaction }).catch(() => {});
        await TaiLieu_KH.destroy({ where: { maDonDangKy: childMaDon }, transaction }).catch(() => {});
        await DonDK_SPDV_KH.destroy({ where: { maDonDangKy: childMaDon }, transaction }).catch(() => {});
        await DonDangKyNhanHieu_KH.destroy({ where: { maDonDangKy: childMaDon }, transaction });

        // 5. Khôi phục đơn cha (mở băng donGoc = 0)
        const originalLoaiDon = await resolveOriginalLoaiDonKH(parentMaDon, transaction);
        const parentDon = await DonDangKyNhanHieu_KH.findOne({
            where: { maDonDangKy: parentMaDon },
            transaction,
        });
        if (parentDon) {
            await parentDon.update({ donGoc: 0, loaiDon: originalLoaiDon }, { transaction });
        }
    }
};

/**
 * Đồng bộ DonSuaDoi_NH_KH.hanTraLoi theo vòng phản hồi mới nhất chưa có ngayTraLoi.
 */
export const syncActiveHanTraLoi_KH = async (idDonSuaDoi, transaction = null) => {
    const don = await DonSuaDoi_NH_KH.findByPk(idDonSuaDoi, {
        attributes: ["id", "trangThaiDuyet"],
        transaction,
    });
    if (!don) return null;

    let nextHan = null;
    if (Number(don.trangThaiDuyet) === 0) {
        const latestUnanswered = await LichSuPhanHoiSuaDoi_NH_KH.findOne({
            where: { idDonSuaDoi, ngayTraLoi: { [Op.is]: null } },
            attributes: ["id", "lanThongBao", "hanTraLoi"],
            order: [["lanThongBao", "DESC"], ["id", "DESC"]],
            transaction,
        });
        nextHan = latestUnanswered?.hanTraLoi || null;
    }
    await DonSuaDoi_NH_KH.update({ hanTraLoi: nextHan }, { where: { id: idDonSuaDoi }, transaction });
    return nextHan;
};

let lastAutoRejectKHAt = 0;
const AUTO_REJECT_KH_THROTTLE_MS = 60 * 1000;

/**
 * Tự động chuyển Từ chối các đơn sửa đổi KH đang chờ (0) đã quá hạn trả lời Cục.
 * 1 câu UPDATE duy nhất, idempotent, tận dụng idx_sd_kh_status_hantraloi.
 */
export const autoRejectExpiredDonSuaDoi_KH = async ({ force = false, id = null } = {}) => {
    const now = Date.now();
    if (!id && !force && now - lastAutoRejectKHAt < AUTO_REJECT_KH_THROTTLE_MS) return 0;
    if (!id) lastAutoRejectKHAt = now;

    try {
        const tbl = DonSuaDoi_NH_KH.getTableName();
        const tblName = typeof tbl === "string" ? tbl : tbl.tableName;
        const [, meta] = await sequelize.query(
            `UPDATE \`${tblName}\`
             SET trangThaiDuyet = 2,
                 tuDongTuChoi = 1,
                 duocGhiNhanSuaDoi = 0,
                 soDon = NULL,
                 ngayChapThuan = NULL,
                 ngayGhiNhanSuaDoi = NULL,
                 ngayTuChoi = :today,
                 lyDoTuChoi = COALESCE(NULLIF(TRIM(lyDoTuChoi), ''), 'Quá hạn trả lời thông báo của Cục'),
                 updatedAt = NOW()
             WHERE trangThaiDuyet = 0
               AND hanTraLoi IS NOT NULL
               AND hanTraLoi < :today
               ${id ? "AND id = :id" : ""}`,
            { replacements: { today: todayVN(), id } }
        );
        return Number(meta?.affectedRows ?? meta?.rowCount ?? meta ?? 0) || 0;
    } catch (err) {
        console.error("❌ autoRejectExpiredDonSuaDoi_KH:", err.message);
        return 0;
    }
};

/**
 * Duyệt Chấp thuận (trangThaiDuyet = 1) cho Tờ khai Sửa đổi Đơn đăng ký NH Campuchia
 * - Đóng băng đơn gốc (donGoc = 1)
 * - Sinh đơn mới kế thừa thông tin & tiến trình (loaiDon = 2, donGoc = 0)
 * - Clone DonDK_SPDV_KH, TaiLieu_KH (+ taiLieuSuaDoi), LichSuThamDinh_KH + LichSuGiaHan_KH
 */
export const approveDonSuaDoi_NH_KH = async (record, payload = {}, transaction = null) => {
    const ngayChapThuan =
        payload.ngayChapThuan ||
        payload.ngayGhiNhanSuaDoi ||
        record.ngayChapThuan ||
        record.ngayGhiNhanSuaDoi ||
        todayVN();

    const isKhongCoDonGocIPAC =
        payload.khongCoDonGocIPAC !== undefined
            ? parseBoolFlag(payload.khongCoDonGocIPAC)
            : Boolean(record.khongCoDonGocIPAC);
    const isKhongTheoDuoiDonGoc =
        payload.khongTheoDuoiDonGoc !== undefined
            ? parseBoolFlag(payload.khongTheoDuoiDonGoc)
            : Boolean(record.khongTheoDuoiDonGoc);

    const incomingSoQD = normalizeOptionalText(payload.soQuyetDinh);
    const resolvedSoQuyetDinh = incomingSoQD !== undefined ? incomingSoQD : (record.soQuyetDinh ?? null);
    const incomingNgayQD = normalizeOptionalDate(payload.ngayQuyetDinh);
    const resolvedNgayQuyetDinh = incomingNgayQD !== undefined ? incomingNgayQD : (record.ngayQuyetDinh ?? null);

    // Kịch bản B: Không có đơn đăng ký gốc do IPAC quản lý -> KHÔNG sinh DonDangKyNhanHieu_KH mới, KHÔNG đóng băng donCu
    if (isKhongCoDonGocIPAC) {
        await record.update(
            {
                maDonDangKy: null,
                khongCoDonGocIPAC: true,
                khongTheoDuoiDonGoc: isKhongTheoDuoiDonGoc,
                trangThaiDuyet: 1,
                ngayChapThuan,
                ngayGhiNhanSuaDoi: payload.ngayGhiNhanSuaDoi || ngayChapThuan,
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
        return { donMoi: null, record };
    }

    if (record.maDonDangKy) {
        await record.update(
            {
                trangThaiDuyet: 1,
                ngayChapThuan,
                ngayGhiNhanSuaDoi: payload.ngayGhiNhanSuaDoi || ngayChapThuan,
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
        const existingDonMoi = await DonDangKyNhanHieu_KH.findOne({
            where: { maDonDangKy: record.maDonDangKy },
            transaction,
        });
        return { donMoi: existingDonMoi, record };
    }

    const donCu = await DonDangKyNhanHieu_KH.findOne({
        where: { maDonDangKy: record.maDonDangKyGoc },
        transaction,
    });
    if (!donCu) {
        throw new Error("Không tìm thấy đơn đăng ký KH gốc để thực hiện chấp thuận sửa đổi.");
    }

    const savedChanges = parseJsonObject(record.duLieuThayDoi);
    const incomingChanges =
        typeof payload.duLieuThayDoi === "object" && payload.duLieuThayDoi !== null ? payload.duLieuThayDoi : {};
    const duLieu = { ...savedChanges, ...incomingChanges };

    const suaDoiTenChuDon = payload.suaDoiTenChuDon ?? record.suaDoiTenChuDon ?? duLieu.suaDoiTenChuDon;
    const ndSuaDoiTenChuDon = payload.ndSuaDoiTenChuDon ?? record.ndSuaDoiTenChuDon ?? duLieu.ndSuaDoiTenChuDon;
    const suaDoiDiaChi = payload.suaDoiDiaChi ?? record.suaDoiDiaChi ?? duLieu.suaDoiDiaChi;
    const ndSuaDoiDiaChi = payload.ndSuaDoiDiaChi ?? record.ndSuaDoiDiaChi ?? duLieu.ndSuaDoiDiaChi;
    const suaDoiDaiDien = payload.suaDoiDaiDien ?? record.suaDoiDaiDien ?? duLieu.suaDoiDaiDien;
    const ndSuaDoiDaiDien = payload.ndSuaDoiDaiDien ?? record.ndSuaDoiDaiDien ?? duLieu.ndSuaDoiDaiDien;
    const suaNhan = payload.suaNhan ?? record.suaNhan ?? duLieu.suaNhan;
    const ndSuaNhan = payload.ndSuaNhan ?? record.ndSuaNhan ?? duLieu.ndSuaNhan;

    // 1. Xác định khách hàng mới
    let idKhachHangMoi = donCu.idKhachHang;
    const explicitKhachHangId = payload.idKhachHangMoi || payload.idKhachHang || duLieu.idKhachHangMoi || duLieu.idKhachHang;
    if (explicitKhachHangId && Number(explicitKhachHangId) !== Number(donCu.idKhachHang)) {
        idKhachHangMoi = Number(explicitKhachHangId);
    } else if ((suaDoiTenChuDon || suaDoiDiaChi) && donCu.idKhachHang) {
        const khachCu = await KhachHangCuoi.findByPk(donCu.idKhachHang, { transaction });
        if (khachCu) {
            const maKhachHangMoi = await generateUniqueMaKhachHangKH(khachCu.maKhachHang, transaction);
            const khachMoi = await KhachHangCuoi.create(
                {
                    tenKhachHang: suaDoiTenChuDon && ndSuaDoiTenChuDon ? ndSuaDoiTenChuDon : khachCu.tenKhachHang,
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
    let maNhanHieuMoi = payload.maNhanHieu || duLieu.maNhanHieu || donCu.maNhanHieu;
    const nhanHieuMoiObj = payload.nhanHieu || duLieu.nhanHieu;
    if (!payload.maNhanHieu && !duLieu.maNhanHieu && suaNhan && (nhanHieuMoiObj?.tenNhanHieu || nhanHieuMoiObj?.linkAnh)) {
        const nhCu = await NhanHieu.findByPk(donCu.maNhanHieu, { transaction });
        const normalizedLinkAnh = nhanHieuMoiObj?.linkAnh
            ? saveBase64ToCategory(nhanHieuMoiObj.linkAnh, { category: "brands", imagesOnly: true })
            : null;
        const createdNH = await NhanHieu.create(
            {
                tenNhanHieu: nhanHieuMoiObj?.tenNhanHieu || nhCu?.tenNhanHieu || ndSuaNhan || "Nhãn hiệu sửa đổi",
                linkAnh: normalizedLinkAnh || nhCu?.linkAnh || null,
            },
            { transaction }
        );
        maNhanHieuMoi = createdNH.maNhanHieu;
    }

    // 3. Đóng băng đơn cha: donGoc = 1
    await donCu.update({ donGoc: 1 }, { transaction });

    // 4. Tạo đơn KH mới kế thừa đơn cha
    const { id: _ignoreId, createdAt: _c, updatedAt: _u, ...donCuPlain } = donCu.get({ plain: true });
    const maHoSo = payload.maHoSo || duLieu.maHoSo || donCuPlain.maHoSo || donCuPlain.maHoSoVuViec || null;
    const prefix = maHoSo || (donCuPlain.soDon ? `SD_KH_${String(donCuPlain.soDon).replace(/[^a-zA-Z0-9]/g, "")}` : "SD_KH");
    const maDonDangKyMoi = generateMaDonDangKyKH(prefix);

    const isScenarioA = !isKhongCoDonGocIPAC && (isKhongTheoDuoiDonGoc || String(donCu.trangThaiVuViec) === "6");

    const donMoiPayload = {
        ...donCuPlain,
        maDonDangKy: maDonDangKyMoi,
        loaiDon: 2,
        donGoc: 0,
        ...(isScenarioA ? { trangThaiVuViec: "6" } : {}),
        idKhachHang: idKhachHangMoi,
        maNhanHieu: maNhanHieuMoi,
        idDoiTac: payload.idDoiTac ?? duLieu.idDoiTac ?? donCuPlain.idDoiTac,
        idGUQ: payload.idGUQ ?? record.idGUQ ?? duLieu.idGUQ ?? donCuPlain.idGUQ,
        maUyQuyen: payload.maUyQuyen ?? record.maUyQuyen ?? duLieu.maUyQuyen ?? donCuPlain.maUyQuyen,
        daiDienSHTT:
            suaDoiDaiDien && ndSuaDoiDaiDien
                ? ndSuaDoiDaiDien
                : payload.daiDienSHTT ?? duLieu.daiDienSHTT ?? donCuPlain.daiDienSHTT,
        maHoSo,
        maHoSoVuViec: maHoSo,
        soDon: payload.soDonMoi || duLieu.soDonMoi || donCuPlain.soDon,
    };

    const donMoi = await createChildDonKHSafely(donMoiPayload, transaction);

    // 5. Copy DonDK_SPDV_KH sang đơn mới
    const maSPDVListMoi = payload.maSPDVList || duLieu.maSPDVList;
    if (Array.isArray(maSPDVListMoi) && maSPDVListMoi.length > 0) {
        const spdvRecords = maSPDVListMoi.map((maSPDV) => {
            const isObj = typeof maSPDV === "object" && maSPDV !== null;
            const rawDetail = isObj
                ? (maSPDV.danhMucChiTietSPDV !== undefined ? maSPDV.danhMucChiTietSPDV : maSPDV.danhSachChiTiet)
                : null;
            return {
                maDonDangKy: maDonDangKyMoi,
                maSPDV: isObj ? maSPDV.maSPDV : maSPDV,
                danhMucChiTietSPDV: rawDetail !== undefined && rawDetail !== null && String(rawDetail).trim() !== ""
                    ? String(rawDetail).trim()
                    : null,
                isAutoImport: false,
                createdAt: new Date(),
                updatedAt: new Date(),
            };
        });
        await DonDK_SPDV_KH.bulkCreate(spdvRecords, { transaction });
    } else {
        const spdvCuList = await DonDK_SPDV_KH.findAll({
            where: { maDonDangKy: donCu.maDonDangKy },
            transaction,
        });
        if (spdvCuList.length > 0) {
            await DonDK_SPDV_KH.bulkCreate(
                spdvCuList.map((sp) => ({
                    maDonDangKy: maDonDangKyMoi,
                    maSPDV: sp.maSPDV,
                    danhMucChiTietSPDV: sp.danhMucChiTietSPDV ?? null,
                    isAutoImport: sp.isAutoImport,
                    createdAt: new Date(),
                    updatedAt: new Date(),
                })),
                { transaction }
            );
        }
    }

    // 6. Copy TaiLieu_KH sang đơn mới + bổ sung taiLieuSuaDoi (không xóa tài liệu cũ)
    const taiLieuCuList = await TaiLieu_KH.findAll({
        where: { maDonDangKy: donCu.maDonDangKy },
        transaction,
    });
    for (const tl of taiLieuCuList) {
        await TaiLieu_KH.create(
            {
                maDonDangKy: maDonDangKyMoi,
                tenTaiLieu: tl.tenTaiLieu,
                linkTaiLieu: tl.linkTaiLieu,
                trangThai: tl.trangThai,
            },
            { transaction }
        );
    }
    const taiLieuSuaDoiList =
        normalizeTaiLieuSuaDoi(payload.taiLieuSuaDoi ?? payload.taiLieuList) ??
        normalizeTaiLieuSuaDoi(duLieu.taiLieuSuaDoi) ??
        [];
    for (const tl of taiLieuSuaDoiList) {
        await TaiLieu_KH.create(
            {
                maDonDangKy: maDonDangKyMoi,
                tenTaiLieu: tl.tenTaiLieu,
                linkTaiLieu: tl.linkTaiLieu,
                trangThai: tl.trangThai,
            },
            { transaction }
        );
    }

    // 7. Copy LichSuThamDinh_KH + LichSuGiaHan_KH sang đơn mới
    const lichSuCuList = await LichSuThamDinh_KH.findAll({
        where: { maDonDangKy: donCu.maDonDangKy },
        include: [{ model: LichSuGiaHan_KH, as: "giaHanList", required: false }],
        transaction,
    });
    for (const ls of lichSuCuList) {
        const { id: _lsId, createdAt: _lsC, updatedAt: _lsU, giaHanList, ...lsPlain } = ls.get({ plain: true });
        const createdTD = await LichSuThamDinh_KH.create(
            { ...lsPlain, maDonDangKy: maDonDangKyMoi },
            { transaction }
        );
        if (Array.isArray(giaHanList) && giaHanList.length > 0) {
            for (const gh of giaHanList) {
                const { id: _ghId, createdAt: _ghC, updatedAt: _ghU, ...ghPlain } = gh;
                await LichSuGiaHan_KH.create(
                    {
                        ...ghPlain,
                        idLichSuThamDinh: createdTD.id,
                        maDonDangKy: maDonDangKyMoi,
                    },
                    { transaction }
                );
            }
        }
    }

    // 8. Cập nhật tờ khai sang trạng thái 1 (Được chấp thuận)
    await record.update(
        {
            maDonDangKy: donMoi.maDonDangKy,
            trangThaiDuyet: 1,
            ngayChapThuan,
            ngayGhiNhanSuaDoi: payload.ngayGhiNhanSuaDoi || ngayChapThuan,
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

    return { donMoi, record };
};

/**
 * =========================================================================
 * 1. TẠO MỚI TỜ KHAI SỬA ĐỔI ĐƠN ĐĂNG KÝ NHÃN HIỆU CAMPUCHIA
 * Endpoint: POST /api/application_sd_nh_kh/add
 * =========================================================================
 */
export const addApplicationSDNHKH = async (req, res) => {
    const transaction = await sequelize.transaction();
    try {
        const {
            maHoSo,
            maDonDangKyCu,
            maDonDangKyGoc: reqMaDonGoc,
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
            suaDoiTenChuDon,
            ndSuaDoiTenChuDon,
            suaDoiDiaChi,
            ndSuaDoiDiaChi,
            suaNhan,
            ndSuaNhan,
            suaNhomSPDV,
            ndSuaNhomSPDV,
            suaDoiNoiDungKhac,
            ndSuaDoiNoiDungKhac,
            taiLieuList,
            taiLieuSuaDoi,
            giayUyQuyenGoc,
            maUyQuyen,
            idGUQ,
            trangThaiDuyet = 0,
            ngayChapThuan,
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
            maSPDVList,
            maNhanSuCapNhap,
            khongTheoDuoiDonGoc = false,
            khongCoDonGocIPAC = false,
        } = req.body;

        const flagKhongTheoDuoiDonGoc = parseBoolFlag(khongTheoDuoiDonGoc);
        const flagKhongCoDonGocIPAC = parseBoolFlag(khongCoDonGocIPAC);

        const targetMaDonGoc = maDonDangKyCu || reqMaDonGoc || req.body.maDonDangKy;
        const rawIncomingSoDon = soDonSD !== undefined ? soDonSD : soDon;
        const parsedTrangThaiDuyet = Number(trangThaiDuyet) || 0;
        const targetSoDon = parsedTrangThaiDuyet === 2 ? null : (normalizeOptionalSoDon(rawIncomingSoDon) ?? null);

        if (!targetMaDonGoc) {
            await transaction.rollback();
            return res.status(400).json({ message: "Thiếu thông tin bắt buộc: mã đơn đăng ký gốc (maDonDangKyCu / maDonDangKyGoc)." });
        }

        const hasAnyAmendment = Boolean(
            suaDoiDaiDien || suaDoiTenChuDon || suaDoiDiaChi || suaNhan || suaNhomSPDV || suaDoiNoiDungKhac
        );
        if (!hasAnyAmendment) {
            await transaction.rollback();
            return res.status(400).json({ message: "Vui lòng chọn ít nhất một mục cần sửa đổi!" });
        }

        const donCu = await DonDangKyNhanHieu_KH.findOne({
            where: { maDonDangKy: targetMaDonGoc },
            transaction,
        });
        if (!donCu) {
            await transaction.rollback();
            return res.status(404).json({ message: "Không tìm thấy đơn đăng ký KH gốc." });
        }
        if (Number(donCu.donGoc) === 1) {
            await transaction.rollback();
            return res.status(400).json({
                message: "Đơn đăng ký gốc này đã bị đóng băng (đã sửa đổi), vui lòng lập tờ khai trên đơn kế thừa hiện hành.",
            });
        }
        const statusStr = donCu.trangThaiVuViec ? String(donCu.trangThaiVuViec).trim() : "";
        const isAllowedTrangThai =
            !statusStr ||
            statusStr === "1" ||
            statusStr === "6" ||
            flagKhongTheoDuoiDonGoc ||
            flagKhongCoDonGocIPAC;
        if (!isAllowedTrangThai) {
            await transaction.rollback();
            return res.status(400).json({
                message: "Trạng thái đơn phải là Đang giải quyết hoặc Không theo đuổi mới được lập đơn sửa đổi.",
            });
        }

        // Sửa đổi nối tiếp: tính lanSuaDoi trên toàn bộ chuỗi phả hệ KH
        const { family: familyMaDon } = await resolveFamilyKH([targetMaDonGoc]);
        const [maxLanInFamily, countInFamily] = await Promise.all([
            DonSuaDoi_NH_KH.max("lanSuaDoi", { where: { maDonDangKyGoc: { [Op.in]: familyMaDon } }, transaction }),
            DonSuaDoi_NH_KH.count({ where: { maDonDangKyGoc: { [Op.in]: familyMaDon } }, transaction }),
        ]);
        const computedLan = Math.max(Number(maxLanInFamily) || 0, countInFamily) + 1;
        const parsedLan = lanSuaDoi !== undefined && lanSuaDoi !== null && String(lanSuaDoi).trim() !== "" ? Number(lanSuaDoi) : computedLan;
        const actualMaHoSo = maHoSo || donCu.maHoSo || donCu.maHoSoVuViec || null;

        const taiLieuSuaDoiNorm = normalizeTaiLieuSuaDoi(taiLieuSuaDoi ?? taiLieuList);

        const mergedDuLieuThayDoi = {
            ...(typeof duLieuThayDoi === "object" && duLieuThayDoi !== null ? duLieuThayDoi : {}),
            maHoSo: actualMaHoSo,
            soDon: targetSoDon,
            idKhachHangMoi: idKhachHangMoi || idKhachHang || undefined,
            idDoiTac: idDoiTac ?? undefined,
            daiDienSHTT: daiDienSHTT ?? ndSuaDoiDaiDien ?? undefined,
            maNhanHieu: maNhanHieu ?? undefined,
            nhanHieu: nhanHieu ?? undefined,
            maSPDVList: maSPDVList ?? undefined,
            suaDoiDaiDien,
            ndSuaDoiDaiDien,
            suaDoiTenChuDon,
            ndSuaDoiTenChuDon,
            suaDoiDiaChi,
            ndSuaDoiDiaChi,
            suaNhan,
            ndSuaNhan,
            suaNhomSPDV,
            ndSuaNhomSPDV,
            suaDoiNoiDungKhac,
            ndSuaDoiNoiDungKhac,
            taiLieuSuaDoi: taiLieuSuaDoiNorm,
            giayUyQuyenGoc,
            maUyQuyen,
            idGUQ: idGUQ ?? undefined,
            moTa: moTaSuaDoi || moTa || null,
        };

        const todayStr = todayVN();
        const normSoQuyetDinh = normalizeOptionalText(soQuyetDinh) ?? null;
        const normNgayQuyetDinh = normalizeOptionalDate(ngayQuyetDinh) ?? null;

        const newSD = await DonSuaDoi_NH_KH.create(
            {
                maDonDangKy: null,
                maDonDangKyGoc: targetMaDonGoc,
                soDon: targetSoDon,
                ngayYeuCau: ngayYeuCau || todayStr,
                lanSuaDoi: parsedLan,
                ngayGhiNhanSuaDoi: parsedTrangThaiDuyet === 1 ? ngayGhiNhanSuaDoi || null : null,
                duocGhiNhanSuaDoi: parsedTrangThaiDuyet === 1 ? Boolean(duocGhiNhanSuaDoi) : false,
                moTa: moTaSuaDoi || moTa || null,
                suaDoiDaiDien: Boolean(suaDoiDaiDien),
                ndSuaDoiDaiDien: ndSuaDoiDaiDien || null,
                suaDoiTenChuDon: Boolean(suaDoiTenChuDon),
                ndSuaDoiTenChuDon: ndSuaDoiTenChuDon || null,
                suaDoiDiaChi: Boolean(suaDoiDiaChi),
                ndSuaDoiDiaChi: ndSuaDoiDiaChi || null,
                suaNhan: Boolean(suaNhan),
                ndSuaNhan: ndSuaNhan || null,
                suaNhomSPDV: Boolean(suaNhomSPDV),
                ndSuaNhomSPDV: ndSuaNhomSPDV || null,
                suaDoiNoiDungKhac: Boolean(suaDoiNoiDungKhac),
                ndSuaDoiNoiDungKhac: ndSuaDoiNoiDungKhac || null,
                giayUyQuyenGoc: giayUyQuyenGoc === undefined || giayUyQuyenGoc === null ? null : Boolean(giayUyQuyenGoc),
                maUyQuyen: maUyQuyen || null,
                idGUQ: idGUQ || null,
                hanTraLoi: null,
                tuDongTuChoi: false,
                khongTheoDuoiDonGoc: flagKhongTheoDuoiDonGoc,
                khongCoDonGocIPAC: flagKhongCoDonGocIPAC,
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

        let donMoi = null;
        if (parsedTrangThaiDuyet === 1) {
            const approved = await approveDonSuaDoi_NH_KH(newSD, req.body, transaction);
            donMoi = approved.donMoi;
        }

        await transaction.commit();

        return res.status(201).json({
            message:
                parsedTrangThaiDuyet === 1
                    ? "Thêm và chấp thuận tờ khai sửa đổi đơn KH thành công!"
                    : "Tiếp nhận tờ khai sửa đổi đơn KH thành công (Trạng thái: Chưa chấp thuận)!",
            donMoi,
            newSD,
            data: newSD,
        });
    } catch (error) {
        if (transaction && !transaction.finished) await transaction.rollback();
        console.error("❌ Lỗi thêm đơn sửa đổi KH:", error);
        return res.status(500).json({ message: error.message });
    }
};

/**
 * =========================================================================
 * 2. CẬP NHẬT / DUYỆT TỜ KHAI SỬA ĐỔI ĐƠN ĐĂNG KÝ NHÃN HIỆU KH
 * Endpoint: PUT/POST /api/application_sd_nh_kh/update (/edit, /approve)
 * =========================================================================
 */
export const updateApplicationSD_KH = async (req, res) => {
    const transaction = await sequelize.transaction();
    try {
        const {
            id,
            idDonSuaDoi,
            maDonDangKy,
            maDonDangKyGoc,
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
            suaDoiTenChuDon,
            ndSuaDoiTenChuDon,
            suaDoiDiaChi,
            ndSuaDoiDiaChi,
            suaNhan,
            ndSuaNhan,
            suaNhomSPDV,
            ndSuaNhomSPDV,
            suaDoiNoiDungKhac,
            ndSuaDoiNoiDungKhac,
            giayUyQuyenGoc,
            maUyQuyen,
            idGUQ,
            trangThaiDuyet,
            ngayChapThuan,
            ngayTuChoi,
            lyDoTuChoi,
            soQuyetDinh,
            ngayQuyetDinh,
            duLieuThayDoi,
            maNhanSuCapNhap,
            khongTheoDuoiDonGoc,
            khongCoDonGocIPAC,
        } = req.body || {};

        const targetId = id || idDonSuaDoi;
        let record = null;
        if (targetId) {
            record = await DonSuaDoi_NH_KH.findByPk(targetId, { transaction });
        } else if (maDonDangKy) {
            record = await DonSuaDoi_NH_KH.findOne({ where: { maDonDangKy }, transaction });
        } else if (maDonDangKyGoc) {
            record = await DonSuaDoi_NH_KH.findOne({
                where: { maDonDangKyGoc },
                order: [["createdAt", "DESC"]],
                transaction,
            });
        }

        if (!record) {
            await transaction.rollback();
            return res.status(404).json({ message: "Không tìm thấy tờ khai sửa đổi đơn đăng ký nhãn hiệu KH!" });
        }

        const currentStatus = Number(record.trangThaiDuyet);
        const hasNextStatus = trangThaiDuyet !== undefined && trangThaiDuyet !== null && trangThaiDuyet !== "";
        const nextStatus = hasNextStatus ? Number(trangThaiDuyet) : currentStatus;
        if (![0, 1, 2].includes(nextStatus)) {
            await transaction.rollback();
            return res.status(400).json({ message: "trangThaiDuyet không hợp lệ (0, 1 hoặc 2)." });
        }
        const staysApproved = currentStatus === 1 && nextStatus === 1;

        // Kiểm tra ít nhất 1 mục sửa đổi nếu request có cập nhật các cờ sửa đổi
        const hasAnyFlagInBody = [
            suaDoiDaiDien,
            suaDoiTenChuDon,
            suaDoiDiaChi,
            suaNhan,
            suaNhomSPDV,
            suaDoiNoiDungKhac,
        ].some((v) => v !== undefined);
        if (hasAnyFlagInBody) {
            const mergedHasAny = Boolean(
                (suaDoiDaiDien ?? record.suaDoiDaiDien) ||
                (suaDoiTenChuDon ?? record.suaDoiTenChuDon) ||
                (suaDoiDiaChi ?? record.suaDoiDiaChi) ||
                (suaNhan ?? record.suaNhan) ||
                (suaNhomSPDV ?? record.suaNhomSPDV) ||
                (suaDoiNoiDungKhac ?? record.suaDoiNoiDungKhac)
            );
            if (!mergedHasAny) {
                await transaction.rollback();
                return res.status(400).json({ message: "Vui lòng chọn ít nhất một mục cần sửa đổi!" });
            }
        }

        const existingDuLieu = parseJsonObject(record.duLieuThayDoi);
        const taiLieuSuaDoiNorm = normalizeTaiLieuSuaDoi(req.body.taiLieuSuaDoi ?? req.body.taiLieuList);

        // Nếu đang ở trạng thái 1 và giữ nguyên 1 -> chỉ cho phép sửa các trường hành chính
        if (staysApproved) {
            const normText = (v) => (v === undefined || v === null ? "" : String(v).trim());
            const normBool = (v) => Boolean(v);
            const coreChecks = [
                ["suaDoiDaiDien", suaDoiDaiDien, normBool],
                ["ndSuaDoiDaiDien", ndSuaDoiDaiDien, normText],
                ["suaDoiTenChuDon", suaDoiTenChuDon, normBool],
                ["ndSuaDoiTenChuDon", ndSuaDoiTenChuDon, normText],
                ["suaDoiDiaChi", suaDoiDiaChi, normBool],
                ["ndSuaDoiDiaChi", ndSuaDoiDiaChi, normText],
                ["suaNhan", suaNhan, normBool],
                ["ndSuaNhan", ndSuaNhan, normText],
                ["suaNhomSPDV", suaNhomSPDV, normBool],
                ["ndSuaNhomSPDV", ndSuaNhomSPDV, normText],
                ["suaDoiNoiDungKhac", suaDoiNoiDungKhac, normBool],
                ["ndSuaDoiNoiDungKhac", ndSuaDoiNoiDungKhac, normText],
                ["giayUyQuyenGoc", giayUyQuyenGoc, (v) => (v === null || v === undefined ? "" : String(Boolean(v)))],
                ["maUyQuyen", maUyQuyen, normText],
                ["idGUQ", idGUQ, (v) => (v === null || v === undefined || v === "" ? "" : String(v))],
                ["khongTheoDuoiDonGoc", khongTheoDuoiDonGoc, parseBoolFlag],
                ["khongCoDonGocIPAC", khongCoDonGocIPAC, parseBoolFlag],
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
            for (const k of ["idKhachHangMoi", "idKhachHang", "idDoiTac", "maNhanHieu", "nhanHieu", "maSPDVList", "daiDienSHTT"]) {
                if (req.body[k] !== undefined) extra[k] = req.body[k];
            }
            updatedDuLieu = {
                ...existingDuLieu,
                ...(duLieuThayDoi !== undefined && typeof duLieuThayDoi === "object" && duLieuThayDoi !== null ? duLieuThayDoi : {}),
                ...extra,
                ...(taiLieuSuaDoiNorm !== undefined ? { taiLieuSuaDoi: taiLieuSuaDoiNorm } : {}),
            };
        }

        const rawIncomingSoDon = soDonSD !== undefined ? soDonSD : soDon;
        const incomingSoDon = normalizeOptionalSoDon(rawIncomingSoDon);
        const resolvedSoDon = nextStatus === 2 ? null : (incomingSoDon !== undefined ? incomingSoDon : record.soDon);

        const adminFields = {
            soDon: resolvedSoDon,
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
                  suaDoiTenChuDon: suaDoiTenChuDon ?? record.suaDoiTenChuDon,
                  ndSuaDoiTenChuDon: ndSuaDoiTenChuDon ?? record.ndSuaDoiTenChuDon,
                  suaDoiDiaChi: suaDoiDiaChi ?? record.suaDoiDiaChi,
                  ndSuaDoiDiaChi: ndSuaDoiDiaChi ?? record.ndSuaDoiDiaChi,
                  suaNhan: suaNhan ?? record.suaNhan,
                  ndSuaNhan: ndSuaNhan ?? record.ndSuaNhan,
                  suaNhomSPDV: suaNhomSPDV ?? record.suaNhomSPDV,
                  ndSuaNhomSPDV: ndSuaNhomSPDV ?? record.ndSuaNhomSPDV,
                  suaDoiNoiDungKhac: suaDoiNoiDungKhac ?? record.suaDoiNoiDungKhac,
                  ndSuaDoiNoiDungKhac: ndSuaDoiNoiDungKhac ?? record.ndSuaDoiNoiDungKhac,
                  giayUyQuyenGoc: giayUyQuyenGoc ?? record.giayUyQuyenGoc,
                  maUyQuyen: maUyQuyen ?? record.maUyQuyen,
                  idGUQ: idGUQ === undefined ? record.idGUQ : idGUQ || null,
                  khongTheoDuoiDonGoc:
                      khongTheoDuoiDonGoc !== undefined
                          ? parseBoolFlag(khongTheoDuoiDonGoc)
                          : Boolean(record.khongTheoDuoiDonGoc),
                  khongCoDonGocIPAC:
                      khongCoDonGocIPAC !== undefined
                          ? parseBoolFlag(khongCoDonGocIPAC)
                          : Boolean(record.khongCoDonGocIPAC),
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

        let donMoi = null;
        if (nextStatus === 1) {
            const approved = await approveDonSuaDoi_NH_KH(record, req.body, transaction);
            donMoi = approved.donMoi;
            await record.update({ hanTraLoi: null, tuDongTuChoi: false }, { transaction });
        } else if (nextStatus === 2) {
            if (record.maDonDangKy) {
                await rollbackSpawnedChildDonKH(record, transaction);
            }
            const resolvedSoQD = incomingSoQD !== undefined ? incomingSoQD : (record.soQuyetDinh ?? null);
            const resolvedNgayQD = incomingNgayQD !== undefined ? incomingNgayQD : (record.ngayQuyetDinh ?? null);
            await record.update(
                {
                    trangThaiDuyet: 2,
                    maDonDangKy: null,
                    soDon: null,
                    ngayChapThuan: null,
                    ngayGhiNhanSuaDoi: null,
                    ngayTuChoi: normalizeOptionalDate(ngayTuChoi) || resolvedNgayQD || record.ngayTuChoi || todayVN(),
                    lyDoTuChoi: lyDoTuChoi !== undefined ? lyDoTuChoi : record.lyDoTuChoi,
                    soQuyetDinh: resolvedSoQD,
                    ngayQuyetDinh: resolvedNgayQD,
                    duocGhiNhanSuaDoi: false,
                    hanTraLoi: null,
                    tuDongTuChoi: currentStatus === 2 && req.body.tuDongTuChoi !== false ? Boolean(record.tuDongTuChoi) : false,
                },
                { transaction }
            );
        } else {
            if (record.maDonDangKy) {
                await rollbackSpawnedChildDonKH(record, transaction);
            }
            await record.update(
                {
                    trangThaiDuyet: 0,
                    maDonDangKy: null,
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
            await syncActiveHanTraLoi_KH(record.id, transaction);
            await record.reload({ transaction });
        }

        await transaction.commit();

        return res.status(200).json({
            message: "Cập nhật tờ khai sửa đổi đơn đăng ký nhãn hiệu KH thành công!",
            data: record,
            donSuaDoi: record,
            donMoi,
        });
    } catch (error) {
        if (transaction && !transaction.finished) await transaction.rollback();
        console.error("❌ Lỗi cập nhật đơn sửa đổi KH:", error);
        return res.status(500).json({ message: error.message });
    }
};

/**
 * =========================================================================
 * 3. CHI TIẾT TỜ KHAI SỬA ĐỔI ĐƠN ĐĂNG KÝ NHÃN HIỆU KH
 * Endpoint: POST /api/application_sd_nh_kh/detail | GET .../detail/:id
 * =========================================================================
 */
export const getApplicationSD_KHDetail = async (req, res) => {
    try {
        const id = req.params?.id || req.body?.id || req.body?.idDonSuaDoi || req.query?.id;
        const { maDonDangKy, maDonDangKyGoc } = req.body || {};

        const whereCondition = {};
        if (id) whereCondition.id = id;
        else if (maDonDangKy) whereCondition.maDonDangKy = maDonDangKy;
        else if (maDonDangKyGoc) whereCondition.maDonDangKyGoc = maDonDangKyGoc;
        else {
            return res.status(400).json({ message: "Thiếu id hoặc maDonDangKy / maDonDangKyGoc!" });
        }

        if (id) await autoRejectExpiredDonSuaDoi_KH({ id: Number(id) });
        await autoRejectExpiredDonSuaDoi_KH();

        const donInclude = () => [
            { model: NhanHieu, as: "nhanHieu", required: false, attributes: ["maNhanHieu", "tenNhanHieu", "linkAnh", "moTa"] },
            {
                model: KhachHangCuoi,
                as: "khachHang",
                required: false,
                include: [{ model: QuocGia, as: "quocGia", required: false, attributes: ["maQuocGia", "tenQuocGia"] }],
            },
            {
                model: DoiTac,
                as: "doitac",
                required: false,
                attributes: ["id", "maDoiTac", "tenDoiTac", "maQuocGia", "diaChi", "sdt", "email"],
            },
            {
                model: GiayUyQuyen,
                as: "GiayUyQuyen",
                required: false,
                attributes: ["id", "soGUQ", "soDonGoc", "ngayUyQuyen", "ngayHetHan", "loaiGUQ"],
            },
            {
                model: DonDK_SPDV_KH,
                as: "DonDK_SPDV_KH",
                attributes: ["maSPDV"],
                required: false,
                include: [{ model: SanPham_DichVu, as: "SanPham_DichVu", required: false, attributes: ["maSPDV", "tenSPDV"] }],
            },
        ];

        const record = await DonSuaDoi_NH_KH.findOne({
            where: whereCondition,
            include: [
                { model: DonDangKyNhanHieu_KH, as: "donMoi", required: false, include: donInclude() },
                { model: DonDangKyNhanHieu_KH, as: "donGoc", required: false, include: donInclude() },
                { model: LichSuPhanHoiSuaDoi_NH_KH, as: "lichSuPhanHoi", required: false },
                { model: GiayUyQuyen, as: "giayUyQuyen", required: false },
            ],
            order: [
                ["createdAt", "DESC"],
                [{ model: LichSuPhanHoiSuaDoi_NH_KH, as: "lichSuPhanHoi" }, "lanThongBao", "ASC"],
                [{ model: LichSuPhanHoiSuaDoi_NH_KH, as: "lichSuPhanHoi" }, "id", "ASC"],
            ],
        });

        if (!record) {
            return res.status(404).json({ message: "Không tìm thấy tờ khai sửa đổi đơn đăng ký nhãn hiệu KH!" });
        }

        const plain = record.toJSON();
        const isApproved = Number(plain.trangThaiDuyet) === 1;

        // Đồng bộ khóa DonDK_SPDVs song song DonDK_SPDV_KH để FE dùng chung component VN/KH dễ dàng
        if (plain.donGoc && Array.isArray(plain.donGoc.DonDK_SPDV_KH)) {
            plain.donGoc.DonDK_SPDVs = plain.donGoc.DonDK_SPDV_KH;
        }
        if (plain.donMoi && Array.isArray(plain.donMoi.DonDK_SPDV_KH)) {
            plain.donMoi.DonDK_SPDVs = plain.donMoi.DonDK_SPDV_KH;
        }

        let nhanSuCapNhap = null;
        if (plain.maNhanSuCapNhap) {
            nhanSuCapNhap = await NhanSu.findOne({
                where: { maNhanSu: plain.maNhanSuCapNhap },
                attributes: ["maNhanSu", "hoTen"],
                raw: true,
            }).catch(() => null);
        }

        // Phả hệ sửa đổi nối tiếp (không select cột LONGTEXT / JSON)
        const seedList = [plain.maDonDangKyGoc, plain.maDonDangKy].filter(Boolean);
        const { graph, family } = await resolveFamilyKH(seedList);
        const { rootMaDon } = graph.getRootAndDepth(plain.maDonDangKyGoc);
        const [donGocBanDau, chainRows] = await Promise.all([
            DonDangKyNhanHieu_KH.findOne({
                where: { maDonDangKy: rootMaDon },
                attributes: ["maDonDangKy", "soDon", "ngayNopDon", "loaiDon", "maHoSo", "maHoSoVuViec"],
                raw: true,
            }),
            DonSuaDoi_NH_KH.findAll({
                where: { maDonDangKyGoc: { [Op.in]: family.length ? family : [plain.maDonDangKyGoc] } },
                attributes: [
                    "id", "soDon", "lanSuaDoi", "ngayYeuCau", "ngayGhiNhanSuaDoi", "trangThaiDuyet",
                    "maDonDangKy", "maDonDangKyGoc", "ngayChapThuan", "ngayTuChoi", "hanTraLoi",
                    "soQuyetDinh", "ngayQuyetDinh",
                    "tuDongTuChoi", "khongTheoDuoiDonGoc", "khongCoDonGocIPAC", "createdAt",
                ],
                order: [["lanSuaDoi", "ASC"], ["createdAt", "ASC"], ["id", "ASC"]],
                raw: true,
            }),
        ]);

        const chuoiSuaDoi = chainRows.map((item) => ({
            ...item,
            ngayGhiNhanSuaDoi: Number(item.trangThaiDuyet) === 1 ? item.ngayGhiNhanSuaDoi : null,
            isCurrent: item.id === plain.id,
        }));

        const duLieu = parseJsonObject(plain.duLieuThayDoi);
        const dsPhanHoi = plain.lichSuPhanHoi || [];

        const isRejected = Number(plain.trangThaiDuyet) === 2;
        plain.soDon = isRejected ? null : (normalizeOptionalSoDon(plain.soDon) ?? null);
        plain.ngayGhiNhanSuaDoi = isApproved ? plain.ngayGhiNhanSuaDoi : null;
        plain.soDonSD = plain.soDon;
        plain.soDonGoc = plain.donGoc?.soDon || null;
        plain.ngayNopDonGoc = plain.donGoc?.ngayNopDon || null;
        plain.donGocBanDau = donGocBanDau || null;
        plain.loaiDonGoc = donGocBanDau?.loaiDon ?? null;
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
        plain.khongTheoDuoiDonGoc = Boolean(plain.khongTheoDuoiDonGoc);
        plain.khongCoDonGocIPAC = Boolean(plain.khongCoDonGocIPAC);

        return res.status(200).json(plain);
    } catch (error) {
        console.error("❌ Lỗi lấy chi tiết đơn sửa đổi KH:", error);
        return res.status(500).json({ message: error.message });
    }
};

/**
 * =========================================================================
 * VÒNG PHẢN HỒI VỚI CỤC SHTT (KH)
 * POST /api/application_sd_nh_kh/phan-hoi/save
 * =========================================================================
 */
export const savePhanHoiSuaDoi_KH = async (req, res) => {
    const transaction = await sequelize.transaction();
    try {
        const body = req.body || {};
        const idDonSuaDoi = body.idDonSuaDoi ?? body.donSuaDoiId;
        const phanHoiId = body.id ?? body.phanHoiId ?? null;

        if (!idDonSuaDoi) {
            await transaction.rollback();
            return res.status(400).json({ message: "Thiếu idDonSuaDoi." });
        }

        const don = await DonSuaDoi_NH_KH.findByPk(idDonSuaDoi, {
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
        if (!don) {
            await transaction.rollback();
            return res.status(404).json({ message: "Không tìm thấy tờ khai sửa đổi KH." });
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
            const maxLan = (await LichSuPhanHoiSuaDoi_NH_KH.max("lanThongBao", { where: { idDonSuaDoi }, transaction })) || 0;
            phanHoi = await LichSuPhanHoiSuaDoi_NH_KH.create(
                { ...data, idDonSuaDoi, lanThongBao: maxLan + 1, maNhanSuCapNhap },
                { transaction }
            );
        } else {
            phanHoi = await LichSuPhanHoiSuaDoi_NH_KH.findOne({ where: { id: phanHoiId, idDonSuaDoi }, transaction });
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

        const hanTraLoi = await syncActiveHanTraLoi_KH(idDonSuaDoi, transaction);
        await don.reload({ transaction });
        await transaction.commit();

        const warning =
            hanTraLoi && String(hanTraLoi) < todayVN()
                ? "Hạn trả lời của vòng chưa trả lời đã quá hạn, hệ thống sẽ tự động chuyển Từ chối nếu không nhập ngày trả lời."
                : null;

        return res.status(200).json({
            message: reopened ? "Đã lưu vòng phản hồi và mở lại tờ khai." : "Lưu vòng phản hồi thành công.",
            phanHoi,
            hanTraLoi,
            reopened,
            warning,
            donSuaDoi: {
                id: don.id,
                trangThaiDuyet: don.trangThaiDuyet,
                tuDongTuChoi: don.tuDongTuChoi,
                hanTraLoi: don.hanTraLoi,
            },
        });
    } catch (error) {
        if (transaction && !transaction.finished) await transaction.rollback();
        console.error("❌ Lỗi lưu vòng phản hồi sửa đổi KH:", error);
        return res.status(500).json({ message: error.message });
    }
};

/**
 * POST /api/application_sd_nh_kh/phan-hoi/delete | DELETE /api/application_sd_nh_kh/phan-hoi/:phanHoiId
 */
export const deletePhanHoiSuaDoi_KH = async (req, res) => {
    const transaction = await sequelize.transaction();
    try {
        const phanHoiId = req.params?.phanHoiId || req.body?.id || req.body?.phanHoiId;
        if (!phanHoiId) {
            await transaction.rollback();
            return res.status(400).json({ message: "Thiếu id vòng phản hồi cần xóa." });
        }

        const phanHoi = await LichSuPhanHoiSuaDoi_NH_KH.findByPk(phanHoiId, { transaction });
        if (!phanHoi) {
            await transaction.rollback();
            return res.status(404).json({ message: "Không tìm thấy vòng phản hồi." });
        }
        const idDonSuaDoi = phanHoi.idDonSuaDoi;
        const don = await DonSuaDoi_NH_KH.findByPk(idDonSuaDoi, { transaction, lock: transaction.LOCK.UPDATE });
        if (!don) {
            await transaction.rollback();
            return res.status(404).json({ message: "Không tìm thấy tờ khai sửa đổi KH." });
        }
        if (Number(don.trangThaiDuyet) === 1) {
            await transaction.rollback();
            return res.status(400).json({ message: "Tờ khai đã được chấp thuận, không thể xóa vòng phản hồi." });
        }

        await phanHoi.destroy({ transaction });

        const remaining = await LichSuPhanHoiSuaDoi_NH_KH.findAll({
            where: { idDonSuaDoi },
            attributes: ["id", "lanThongBao"],
            order: [["lanThongBao", "ASC"], ["id", "ASC"]],
            transaction,
        });
        for (let i = 0; i < remaining.length; i++) {
            if (remaining[i].lanThongBao !== i + 1) {
                await remaining[i].update({ lanThongBao: i + 1 }, { transaction });
            }
        }

        const hanTraLoi = await syncActiveHanTraLoi_KH(idDonSuaDoi, transaction);
        await transaction.commit();

        return res.status(200).json({
            message: "Đã xóa vòng phản hồi.",
            data: { id: Number(phanHoiId), idDonSuaDoi },
            hanTraLoi,
        });
    } catch (error) {
        if (transaction && !transaction.finished) await transaction.rollback();
        console.error("❌ Lỗi xóa vòng phản hồi sửa đổi KH:", error);
        return res.status(500).json({ message: error.message });
    }
};

/**
 * =========================================================================
 * 4. DANH SÁCH TỜ KHAI SỬA ĐỔI ĐƠN ĐĂNG KÝ NHÃN HIỆU KH
 * Endpoint: POST /api/application_sd_nh_kh/list
 * =========================================================================
 */
export const getAllApplicationSD_KH = async (req, res) => {
    try {
        await autoRejectExpiredDonSuaDoi_KH();

        const {
            maSPDVList,
            trangThaiDon,
            trangThaiDuyet,
            searchText,
            soDon,
            maHoSo,
            fields = [],
            filterCondition = {},
            customerName,
            partnerName,
            brandName,
            pageIndex = 1,
            pageSize = 20,
        } = req.body || {};

        const {
            selectedField,
            fromDate,
            toDate,
            hanXuLyFilter,
            sortByHanXuLy,
        } = filterCondition || {};
        const hanTraLoiFilter = filterCondition?.hanTraLoiFilter ?? req.body?.hanTraLoiFilter;
        const sortByHanTraLoi = filterCondition?.sortByHanTraLoi ?? req.body?.sortByHanTraLoi;

        const effectiveCustomerName = customerName || req.body?.tenKhachHang || req.body?.maKhachHang;
        const effectivePartnerName = partnerName || req.body?.tenDoiTac || req.body?.maDoiTac;
        const effectiveBrandName = brandName || req.body?.tenNhanHieu || req.body?.maNhanHieu;

        if (!fields.includes("maDonDangKy")) fields.push("maDonDangKy");
        if (!fields.includes("donGoc")) fields.push("donGoc");

        const offset = (Number(pageIndex) - 1) * Number(pageSize);
        const whereCondition = {};

        if (trangThaiDuyet !== undefined && trangThaiDuyet !== null && trangThaiDuyet !== "") {
            whereCondition.trangThaiDuyet = Number(trangThaiDuyet);
        }
        if (soDon) {
            whereCondition.soDon = { [Op.like]: `%${String(soDon).trim()}%` };
        }

        // Lọc hạn trả lời dựa trên DonSuaDoi_NH_KH.hanTraLoi (tận dụng idx_sd_kh_status_hantraloi)
        if (hanTraLoiFilter) {
            const today = todayVN();
            const addDays = (n) => new Date(new Date(`${today}T00:00:00Z`).getTime() + n * 86400000).toISOString().slice(0, 10);
            if (["<3", "<7", "<15", "<30"].includes(hanTraLoiFilter)) {
                whereCondition.hanTraLoi = { [Op.between]: [today, addDays(Number(hanTraLoiFilter.slice(1)))] };
            } else if (hanTraLoiFilter === "overdue") {
                whereCondition.hanTraLoi = { [Op.lt]: today };
            }
        }

        const listOrder = [];
        if (sortByHanTraLoi) {
            listOrder.push([literal("`DonSuaDoi_NH_KH`.`hanTraLoi` IS NULL"), "ASC"]);
            listOrder.push(["hanTraLoi", String(sortByHanTraLoi).toLowerCase() === "desc" ? "DESC" : "ASC"]);
        }
        listOrder.push(["updatedAt", "DESC"], ["createdAt", "DESC"]);

        const allRecords = await DonSuaDoi_NH_KH.findAll({
            where: whereCondition,
            include: [
                {
                    model: DonDangKyNhanHieu_KH,
                    as: "donMoi",
                    required: false,
                    include: [
                        { model: DonDK_SPDV_KH, as: "DonDK_SPDV_KH", required: false, attributes: ["maSPDV"] },
                        { model: TaiLieu_KH, where: { trangThai: "Chưa nộp" }, required: false, as: "taiLieuChuaNop_KH", attributes: ["tenTaiLieu"] },
                        { model: NhanHieu, as: "nhanHieu", required: false, attributes: ["tenNhanHieu", "linkAnh"] },
                        { model: KhachHangCuoi, as: "khachHang", required: false, attributes: ["tenKhachHang", "maKhachHang"] },
                        { model: DoiTac, as: "doitac", required: false, attributes: ["tenDoiTac", "maDoiTac"] },
                    ],
                },
                {
                    model: DonDangKyNhanHieu_KH,
                    as: "donGoc",
                    required: false,
                    include: [
                        { model: DonDK_SPDV_KH, as: "DonDK_SPDV_KH", required: false, attributes: ["maSPDV"] },
                        { model: TaiLieu_KH, where: { trangThai: "Chưa nộp" }, required: false, as: "taiLieuChuaNop_KH", attributes: ["tenTaiLieu"] },
                        { model: NhanHieu, as: "nhanHieu", required: false, attributes: ["tenNhanHieu", "linkAnh"] },
                        { model: KhachHangCuoi, as: "khachHang", required: false, attributes: ["tenKhachHang", "maKhachHang"] },
                        { model: DoiTac, as: "doitac", required: false, attributes: ["tenDoiTac", "maDoiTac"] },
                    ],
                },
            ],
            order: listOrder,
        });

        const matchTokens = (textVal, query) => {
            if (!query) return true;
            const hay = String(textVal || "").toLowerCase();
            const hayNorm = hay.replace(/-/g, "");
            const tokens = String(query).trim().toLowerCase().split(/\s+/).filter(Boolean);
            return tokens.every((tok) => hay.includes(tok) || hayNorm.includes(tok.replace(/-/g, "")));
        };

        const todayStr = todayVN();
        const addDaysStr = (n) => new Date(new Date(`${todayStr}T00:00:00Z`).getTime() + n * 86400000).toISOString().slice(0, 10);

        let filtered = allRecords.filter((rec) => {
            const activeApp = rec.donMoi || rec.donGoc;
            const rootApp = rec.donGoc || rec.donMoi;
            if (!activeApp && !rootApp) return false;

            if (trangThaiDon && activeApp?.trangThaiDon !== trangThaiDon) return false;
            if (maHoSo) {
                const hs = `${activeApp?.maHoSo || ""} ${activeApp?.maHoSoVuViec || ""} ${rootApp?.maHoSo || ""}`;
                if (!matchTokens(hs, maHoSo)) return false;
            }
            if (Array.isArray(maSPDVList) && maSPDVList.length > 0) {
                const spList = (activeApp?.DonDK_SPDV_KH || []).map((s) => s.maSPDV);
                if (!maSPDVList.some((m) => spList.includes(m))) return false;
            }
            if (effectiveBrandName) {
                const bName = `${activeApp?.nhanHieu?.tenNhanHieu || ""} ${rootApp?.nhanHieu?.tenNhanHieu || ""}`;
                if (!matchTokens(bName, effectiveBrandName)) return false;
            }
            if (effectiveCustomerName) {
                const cName = `${activeApp?.khachHang?.tenKhachHang || ""} ${activeApp?.khachHang?.maKhachHang || ""} ${rootApp?.khachHang?.tenKhachHang || ""} ${rec.ndSuaDoiTenChuDon || ""}`;
                if (!matchTokens(cName, effectiveCustomerName)) return false;
            }
            if (effectivePartnerName) {
                const pName = `${activeApp?.doitac?.tenDoiTac || ""} ${activeApp?.doitac?.maDoiTac || ""} ${rootApp?.doitac?.tenDoiTac || ""}`;
                if (!matchTokens(pName, effectivePartnerName)) return false;
            }
            if (selectedField && fromDate && toDate) {
                const dateVal = rec[selectedField] ?? activeApp?.[selectedField];
                if (!dateVal) return false;
                const d = String(dateVal).slice(0, 10);
                if (d < String(fromDate).slice(0, 10) || d > String(toDate).slice(0, 10)) return false;
            }
            if (hanXuLyFilter) {
                const hxl = activeApp?.hanXuLy ? String(activeApp.hanXuLy).slice(0, 10) : null;
                if (!hxl) return false;
                if (hanXuLyFilter === "overdue" && !(hxl < todayStr)) return false;
                if (["<3", "<7", "<15", "<30"].includes(hanXuLyFilter)) {
                    const maxD = addDaysStr(Number(hanXuLyFilter.slice(1)));
                    if (hxl < todayStr || hxl > maxD) return false;
                }
            }
            if (searchText) {
                const combined = [
                    rec.soDon,
                    rec.maDonDangKy,
                    rec.maDonDangKyGoc,
                    activeApp?.soDon,
                    activeApp?.maHoSo,
                    activeApp?.maHoSoVuViec,
                    activeApp?.clientsRef,
                    activeApp?.nhanHieu?.tenNhanHieu,
                    rootApp?.soDon,
                    rootApp?.maHoSoVuViec,
                ].join(" ");
                if (!matchTokens(combined, searchText)) return false;
            }
            return true;
        });

        if (sortByHanXuLy) {
            filtered = filtered.sort((a, b) => {
                const ha = (a.donMoi || a.donGoc)?.hanXuLy || null;
                const hb = (b.donMoi || b.donGoc)?.hanXuLy || null;
                if (!ha && !hb) return 0;
                if (!ha) return 1;
                if (!hb) return -1;
                return String(ha).localeCompare(String(hb));
            });
        }

        const totalItems = filtered.length;
        const pagedRecords = filtered.slice(offset, offset + Number(pageSize));

        // Thống kê vòng phản hồi (1 truy vấn GROUP BY) + loại đơn gốc ban đầu (1 truy vấn Op.in) - tránh N+1
        const pagedIds = pagedRecords.map((r) => r.id);
        const phanHoiStats = pagedIds.length
            ? await LichSuPhanHoiSuaDoi_NH_KH.findAll({
                  attributes: [
                      "idDonSuaDoi",
                      [fn("COUNT", col("id")), "soLan"],
                      [fn("SUM", literal("CASE WHEN ngayTraLoi IS NULL THEN 1 ELSE 0 END")), "chuaTraLoi"],
                  ],
                  where: { idDonSuaDoi: { [Op.in]: pagedIds } },
                  group: ["idDonSuaDoi"],
                  raw: true,
              })
            : [];
        const phanHoiStatMap = new Map(phanHoiStats.map((s) => [s.idDonSuaDoi, s]));

        const loaiDonGocMap = new Map();
        if (pagedRecords.length) {
            const graph = await getDonKHLineageGraph();
            const rootOf = new Map();
            for (const r of pagedRecords) {
                rootOf.set(r.id, graph.getRootAndDepth(r.maDonDangKyGoc).rootMaDon);
            }
            const rootDons = await DonDangKyNhanHieu_KH.findAll({
                where: { maDonDangKy: { [Op.in]: [...new Set(rootOf.values())] } },
                attributes: ["maDonDangKy", "loaiDon"],
                raw: true,
            });
            const loaiByMa = new Map(rootDons.map((d) => [d.maDonDangKy, d.loaiDon]));
            for (const [recId, rootMa] of rootOf) loaiDonGocMap.set(recId, loaiByMa.get(rootMa) ?? null);
        }

        const result = pagedRecords.map((rec) => {
            const app = rec.donMoi || rec.donGoc || {};
            const donGocObj = rec.donGoc || null;
            const isApproved = Number(rec.trangThaiDuyet) === 1;
            const isRejected = Number(rec.trangThaiDuyet) === 2;
            const effectiveSoDonSD = isRejected ? null : (normalizeOptionalSoDon(rec.soDon) ?? null);
            const phanHoiStat = phanHoiStatMap.get(rec.id);

            const fieldMap = {
                maDonDangKy: () => rec.maDonDangKy || app.maDonDangKy,
                loaiDon: () => app.loaiDon,
                maHoSoVuViec: () => app.maHoSoVuViec || app.maHoSo || null,
                soDon: () => app.soDon || rec.soDon,
                tenNhanHieu: () => app.nhanHieu?.tenNhanHieu || null,
                tenKhachHang: () => app.khachHang?.tenKhachHang || null,
                tenDoiTac: () => app.doitac?.tenDoiTac || null,
                tinhTrangDon: () => app.trangThaiDon || null,
                trangThaiDon: () => app.trangThaiDon || null,
                trangThaiVuViec: () => app.trangThaiVuViec || null,
                ngayNopDon: () => app.ngayNopDon || null,
                ngayHoanThanhHoSoTaiLieu: () => app.ngayHoanThanhHoSoTaiLieu || null,
                ngayKQThamDinh: () => app.ngayKQThamDinh || null,
                ngayNhanBang: () => app.ngayNhanBang || null,
                soBang: () => app.soBang || null,
                ngayCapBang: () => app.ngayCapBang || null,
                ngayHetHanBang: () => app.ngayHetHanBang || null,
                ngayGuiBangChoKhachHang: () => app.ngayGuiBangChoKhachHang || null,
                trangThaiHoanThienHoSoTaiLieu: () => {
                    if (app.ngayHoanThanhHoSoTaiLieu) return "Hoàn thành";
                    return app.trangThaiHoanThienHoSoTaiLieu || "Chưa hoàn thành";
                },
                ngayHoanThanhHoSoTaiLieu_DuKien: () => app.ngayHoanThanhHoSoTaiLieu_DuKien || null,
                taiLieuChuaNop: () => app.taiLieuChuaNop_KH?.map((tl) => ({ tenTaiLieu: tl.tenTaiLieu })) || [],
                dsSPDV: () => app.DonDK_SPDV_KH?.map((sp) => ({ maSPDV: sp.maSPDV })) || [],
                hanXuLy: () => app.hanXuLy || null,
                hanTraLoi: () => rec.hanTraLoi || null,
                linkAnh: () => app.nhanHieu?.linkAnh || null,
                donGoc: () => app.donGoc ?? 0,
                soDonSD: () => effectiveSoDonSD,
                ngayYeuCau: () => rec.ngayYeuCau || null,
                lanSuaDoi: () => rec.lanSuaDoi ?? null,
                ngayGhiNhanSuaDoi: () => (isApproved ? rec.ngayGhiNhanSuaDoi || null : null),
                duocGhiNhanSuaDoi: () => rec.duocGhiNhanSuaDoi ?? null,
                moTaSuaDoi: () => rec.moTa || null,
                moTa: () => rec.moTa || null,
                suaDoiDaiDien: () => rec.suaDoiDaiDien ?? null,
                ndSuaDoiDaiDien: () => rec.ndSuaDoiDaiDien || null,
                suaDoiTenChuDon: () => rec.suaDoiTenChuDon ?? null,
                ndSuaDoiTenChuDon: () => rec.ndSuaDoiTenChuDon || null,
                suaDoiDiaChi: () => rec.suaDoiDiaChi ?? null,
                ndSuaDoiDiaChi: () => rec.ndSuaDoiDiaChi || null,
                suaNhan: () => rec.suaNhan ?? null,
                ndSuaNhan: () => rec.ndSuaNhan || null,
                suaNhomSPDV: () => rec.suaNhomSPDV ?? null,
                ndSuaNhomSPDV: () => rec.ndSuaNhomSPDV || null,
                suaDoiNoiDungKhac: () => rec.suaDoiNoiDungKhac ?? null,
                ndSuaDoiNoiDungKhac: () => rec.ndSuaDoiNoiDungKhac || null,
                soQuyetDinh: () => (Number(rec.trangThaiDuyet) === 0 ? null : rec.soQuyetDinh || null),
                ngayQuyetDinh: () => (Number(rec.trangThaiDuyet) === 0 ? null : rec.ngayQuyetDinh || null),
                khongTheoDuoiDonGoc: () => Boolean(rec.khongTheoDuoiDonGoc),
                khongCoDonGocIPAC: () => Boolean(rec.khongCoDonGocIPAC),
            };

            const row = {
                id: rec.id,
                idDonSuaDoi: rec.id,
                maDonDangKy: rec.maDonDangKy,
                maDonDangKyGoc: rec.maDonDangKyGoc,
                soDonGoc: donGocObj?.soDon || null,
                ngayNopDonGoc: donGocObj?.ngayNopDon || null,
                soDonSD: effectiveSoDonSD,
                ngayYeuCau: rec.ngayYeuCau,
                lanSuaDoi: rec.lanSuaDoi,
                ngayGhiNhanSuaDoi: isApproved ? rec.ngayGhiNhanSuaDoi : null,
                duocGhiNhanSuaDoi: rec.duocGhiNhanSuaDoi,
                moTa: rec.moTa,
                trangThaiDuyet: rec.trangThaiDuyet,
                ngayChapThuan: rec.ngayChapThuan,
                ngayTuChoi: rec.ngayTuChoi,
                lyDoTuChoi: rec.lyDoTuChoi,
                soQuyetDinh: Number(rec.trangThaiDuyet) === 0 ? null : (rec.soQuyetDinh || null),
                ngayQuyetDinh: Number(rec.trangThaiDuyet) === 0 ? null : (rec.ngayQuyetDinh || null),
                hanTraLoi: rec.hanTraLoi || null,
                tuDongTuChoi: Boolean(rec.tuDongTuChoi),
                khongTheoDuoiDonGoc: Boolean(rec.khongTheoDuoiDonGoc),
                khongCoDonGocIPAC: Boolean(rec.khongCoDonGocIPAC),
                soLanThongBaoCuc: Number(phanHoiStat?.soLan) || 0,
                dangChoTraLoiCuc: (Number(phanHoiStat?.chuaTraLoi) || 0) > 0,
                loaiDonGoc: loaiDonGocMap.get(rec.id) ?? null,
                suaDoiDaiDien: Boolean(rec.suaDoiDaiDien),
                suaDoiTenChuDon: Boolean(rec.suaDoiTenChuDon),
                suaDoiDiaChi: Boolean(rec.suaDoiDiaChi),
                suaNhan: Boolean(rec.suaNhan),
                suaNhomSPDV: Boolean(rec.suaNhomSPDV),
                suaDoiNoiDungKhac: Boolean(rec.suaDoiNoiDungKhac),
                tenKhachHang: app.khachHang?.tenKhachHang || null,
                tenDoiTac: app.doitac?.tenDoiTac || null,
                tenNhanHieu: app.nhanHieu?.tenNhanHieu || null,
                linkAnh: app.nhanHieu?.linkAnh || null,
                trangThaiDon: app.trangThaiDon || null,
                trangThaiVuViec: app.trangThaiVuViec || null,
                maHoSoVuViec: app.maHoSoVuViec || app.maHoSo || null,
                duLieuThayDoi: rec.duLieuThayDoi,
                donMoi: rec.donMoi || null,
                donCha: donGocObj
                    ? {
                          maDonDangKy: donGocObj.maDonDangKy,
                          soDon: donGocObj.soDon,
                          ngayNopDon: donGocObj.ngayNopDon,
                      }
                    : null,
            };

            fields.forEach((field) => {
                if (fieldMap[field]) row[field] = fieldMap[field]();
            });

            return row;
        });

        return res.status(200).json({
            data: result,
            pagination: {
                totalItems,
                totalPages: Math.ceil(totalItems / Number(pageSize)),
                pageIndex: Number(pageIndex),
                pageSize: Number(pageSize),
            },
        });
    } catch (error) {
        console.error("Lỗi getAllApplicationSD_KH:", error);
        return res.status(500).json({ message: error.message });
    }
};

/**
 * =========================================================================
 * 5. XÓA TỜ KHAI SỬA ĐỔI ĐƠN ĐĂNG KÝ NHÃN HIỆU KH
 * Endpoint: POST /api/application_sd_nh_kh/delete | DELETE .../delete/:id
 * =========================================================================
 */
export const deleteApplicationSD_KH = async (req, res) => {
    const transaction = await sequelize.transaction();
    try {
        const id = req.params?.id || req.body?.id || req.body?.idDonSuaDoi;
        if (!id) {
            await transaction.rollback();
            return res.status(400).json({ message: "Thiếu ID tờ khai sửa đổi KH cần xóa!" });
        }

        const record = await DonSuaDoi_NH_KH.findByPk(id, { transaction });
        if (!record) {
            await transaction.rollback();
            return res.status(404).json({ message: "Không tìm thấy tờ khai sửa đổi KH!" });
        }

        if (record.maDonDangKy) {
            await rollbackSpawnedChildDonKH(record, transaction);
        }
        await record.destroy({ transaction });
        await transaction.commit();

        return res.status(200).json({
            message: "Đã xóa tờ khai sửa đổi đơn đăng ký KH thành công!",
            data: { id },
        });
    } catch (error) {
        if (transaction && !transaction.finished) await transaction.rollback();
        return res.status(500).json({ message: error.message });
    }
};
