import { Op } from "sequelize";
import { sequelize } from "../../config/db.js";
import { HopDongLiXang_GCN_KH } from "../../models/KH/hopDongLiXang_GCN_KHModel.js";
import { GCN_NH_KH } from "../../models/GCN_NH_KHModel.js";
import { NhanHieu } from "../../models/nhanHieuModel.js";
import { KhachHangCuoi } from "../../models/khanhHangCuoiModel.js";
import { computeHanNopBanGocGUQ, todayKH } from "../../utils/gcnCamDateHelper.js";

const parseBoolFlag = (val) => val === true || val === "true" || val === 1 || val === "1";

const resolveLicenseOriginalDocs = ({
    ngayNopDangKy,
    trangThaiBanGocHopDong,
    trangThaiBanGocGUQ,
    hanNopBanGoc,
    ngayNopBanGoc,
}) => {
    const hdStatus = trangThaiBanGocHopDong || "CHUA_NOP";
    const guqStatus = trangThaiBanGocGUQ || "CHUA_NOP";
    const bothOriginals = hdStatus === "DA_NOP_BAN_GOC" && guqStatus === "DA_NOP_BAN_GOC";
    const hasScanPending = hdStatus === "DA_NOP_BAN_QUET" || guqStatus === "DA_NOP_BAN_QUET";

    if (bothOriginals) {
        return {
            hanNopBanGoc: null,
            ngayNopBanGoc: ngayNopBanGoc || todayKH(),
        };
    }
    if (hasScanPending && !hanNopBanGoc && ngayNopDangKy) {
        return {
            hanNopBanGoc: computeHanNopBanGocGUQ(ngayNopDangKy),
            ngayNopBanGoc: ngayNopBanGoc || null,
        };
    }
    return {
        hanNopBanGoc: hanNopBanGoc || null,
        ngayNopBanGoc: ngayNopBanGoc || null,
    };
};

export const getHopDongLiXang_GCN_KHList = async (req, res) => {
    try {
        const {
            idGCN_NH,
            trangThaiDuyet,
            phamViLiXang,
            searchText,
            pageIndex = 1,
            pageSize = 20,
        } = req.body || {};
        const limit = Math.min(Math.max(Number(pageSize) || 20, 1), 1000);
        const offset = (Math.max(Number(pageIndex) || 1, 1) - 1) * limit;

        const whereCondition = {};
        if (idGCN_NH) whereCondition.idGCN_NH = Number(idGCN_NH);
        if (trangThaiDuyet !== undefined && trangThaiDuyet !== null && trangThaiDuyet !== "") {
            whereCondition.trangThaiDuyet = Number(trangThaiDuyet);
        }
        if (phamViLiXang) whereCondition.phamViLiXang = String(phamViLiXang).trim();
        if (searchText && String(searchText).trim()) {
            const kw = String(searchText).trim();
            whereCondition[Op.or] = [
                { soDon: { [Op.like]: `%${kw}%` } },
                { benNhanLiXang: { [Op.like]: `%${kw}%` } },
                { soQuyetDinhGhiNhan: { [Op.like]: `%${kw}%` } },
                { "$gcn.soBang$": { [Op.like]: `%${kw}%` } },
            ];
        }

        const { count: totalItems, rows } = await HopDongLiXang_GCN_KH.findAndCountAll({
            where: whereCondition,
            include: [
                {
                    model: GCN_NH_KH,
                    as: "gcn",
                    required: false,
                    attributes: ["id", "soBang", "soDon", "maHoSo", "ngayHetHanBang", "trangThaiHieuLucKH"],
                    include: [
                        { model: NhanHieu, as: "NhanHieu", attributes: ["tenNhanHieu"], required: false },
                        { model: KhachHangCuoi, as: "KhachHangCuoi", attributes: ["tenKhachHang"], required: false },
                    ],
                },
            ],
            order: [["createdAt", "DESC"], ["id", "DESC"]],
            limit,
            offset,
            subQuery: false,
            distinct: true,
        });

        return res.status(200).json({
            data: rows,
            pagination: {
                totalItems,
                totalPages: Math.ceil(totalItems / limit),
                pageIndex: Number(pageIndex) || 1,
                pageSize: limit,
            },
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

export const getHopDongLiXang_GCN_KHDetail = async (req, res) => {
    try {
        const id = req.params?.id || req.body?.id || req.query?.id;
        if (!id) {
            return res.status(400).json({ message: "Thiếu id hợp đồng li-xăng KH!" });
        }

        const record = await HopDongLiXang_GCN_KH.findByPk(id, {
            include: [
                {
                    model: GCN_NH_KH,
                    as: "gcn",
                    attributes: { exclude: ["anhBang"] },
                    include: [
                        { model: NhanHieu, as: "NhanHieu", attributes: ["tenNhanHieu", "linkAnh"], required: false },
                        { model: KhachHangCuoi, as: "KhachHangCuoi", attributes: ["id", "tenKhachHang", "maKhachHang"], required: false },
                    ],
                },
            ],
        });

        if (!record) {
            return res.status(404).json({ message: "Không tìm thấy hợp đồng li-xăng KH!" });
        }

        return res.status(200).json({ data: record });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

export const addHopDongLiXang_GCN_KH = async (req, res) => {
    const transaction = await sequelize.transaction();
    try {
        const {
            idGCN_NH,
            soDon,
            benNhanLiXang,
            diaChiBenNhanLiXang,
            phamViLiXang,
            tuNgay,
            denNgay,
            ngayNopDangKy,
            daCongChungHopDong,
            trangThaiBanGocHopDong,
            trangThaiBanGocGUQ,
            hanNopBanGoc,
            ngayNopBanGoc,
            trangThaiDuyet = 0,
            soQuyetDinhGhiNhan,
            ngayGhiNhan,
            fileHopDong,
            ghiChu,
            maNhanSuCapNhap,
        } = req.body || {};

        if (!idGCN_NH || !benNhanLiXang || String(benNhanLiXang).trim() === "") {
            await transaction.rollback();
            return res.status(400).json({ message: "Thiếu thông tin bắt buộc: idGCN_NH và benNhanLiXang!" });
        }

        const gcn = await GCN_NH_KH.findOne({
            where: { id: idGCN_NH, daXoa: { [Op.ne]: true } },
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
        if (!gcn) {
            await transaction.rollback();
            return res.status(404).json({ message: "Không tìm thấy văn bằng KH tương ứng!" });
        }

        const tracking = resolveLicenseOriginalDocs({
            ngayNopDangKy,
            trangThaiBanGocHopDong,
            trangThaiBanGocGUQ,
            hanNopBanGoc,
            ngayNopBanGoc,
        });

        const created = await HopDongLiXang_GCN_KH.create(
            {
                idGCN_NH: gcn.id,
                soDon: soDon || null,
                benNhanLiXang: String(benNhanLiXang).trim(),
                diaChiBenNhanLiXang: diaChiBenNhanLiXang || null,
                phamViLiXang: phamViLiXang || "KHONG_DOC_QUYEN",
                tuNgay: tuNgay || null,
                denNgay: denNgay || null,
                ngayNopDangKy: ngayNopDangKy || null,
                daCongChungHopDong: parseBoolFlag(daCongChungHopDong),
                trangThaiBanGocHopDong: trangThaiBanGocHopDong || "CHUA_NOP",
                trangThaiBanGocGUQ: trangThaiBanGocGUQ || "CHUA_NOP",
                hanNopBanGoc: tracking.hanNopBanGoc,
                ngayNopBanGoc: tracking.ngayNopBanGoc,
                trangThaiDuyet: Number(trangThaiDuyet) || 0,
                soQuyetDinhGhiNhan: soQuyetDinhGhiNhan || null,
                ngayGhiNhan: ngayGhiNhan || null,
                fileHopDong: fileHopDong || null,
                ghiChu: ghiChu || null,
                maNhanSuCapNhap: req.user?.maNhanSu || maNhanSuCapNhap || null,
            },
            { transaction }
        );

        await transaction.commit();

        return res.status(201).json({
            message: "Tạo hợp đồng li-xăng văn bằng KH thành công!",
            data: created,
        });
    } catch (error) {
        if (transaction && !transaction.finished) {
            await transaction.rollback();
        }
        return res.status(500).json({ message: error.message });
    }
};

export const updateHopDongLiXang_GCN_KH = async (req, res) => {
    const transaction = await sequelize.transaction();
    try {
        const {
            id,
            soDon,
            benNhanLiXang,
            diaChiBenNhanLiXang,
            phamViLiXang,
            tuNgay,
            denNgay,
            ngayNopDangKy,
            daCongChungHopDong,
            trangThaiBanGocHopDong,
            trangThaiBanGocGUQ,
            hanNopBanGoc,
            ngayNopBanGoc,
            trangThaiDuyet,
            soQuyetDinhGhiNhan,
            ngayGhiNhan,
            fileHopDong,
            ghiChu,
            maNhanSuCapNhap,
        } = req.body || {};

        if (!id) {
            await transaction.rollback();
            return res.status(400).json({ message: "Thiếu id hợp đồng li-xăng KH!" });
        }

        const record = await HopDongLiXang_GCN_KH.findByPk(id, {
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
        if (!record) {
            await transaction.rollback();
            return res.status(404).json({ message: "Không tìm thấy hợp đồng li-xăng KH!" });
        }

        const effectiveNgayNopDK = ngayNopDangKy !== undefined ? ngayNopDangKy : record.ngayNopDangKy;
        const effectiveHDStatus = trangThaiBanGocHopDong !== undefined ? trangThaiBanGocHopDong : record.trangThaiBanGocHopDong;
        const effectiveGUQStatus = trangThaiBanGocGUQ !== undefined ? trangThaiBanGocGUQ : record.trangThaiBanGocGUQ;
        const tracking = resolveLicenseOriginalDocs({
            ngayNopDangKy: effectiveNgayNopDK,
            trangThaiBanGocHopDong: effectiveHDStatus,
            trangThaiBanGocGUQ: effectiveGUQStatus,
            hanNopBanGoc: hanNopBanGoc !== undefined ? hanNopBanGoc : record.hanNopBanGoc,
            ngayNopBanGoc: ngayNopBanGoc !== undefined ? ngayNopBanGoc : record.ngayNopBanGoc,
        });

        await record.update(
            {
                soDon: soDon !== undefined ? soDon : record.soDon,
                benNhanLiXang: benNhanLiXang !== undefined ? benNhanLiXang : record.benNhanLiXang,
                diaChiBenNhanLiXang: diaChiBenNhanLiXang !== undefined ? diaChiBenNhanLiXang : record.diaChiBenNhanLiXang,
                phamViLiXang: phamViLiXang !== undefined ? phamViLiXang : record.phamViLiXang,
                tuNgay: tuNgay !== undefined ? tuNgay : record.tuNgay,
                denNgay: denNgay !== undefined ? denNgay : record.denNgay,
                ngayNopDangKy: effectiveNgayNopDK,
                daCongChungHopDong: daCongChungHopDong !== undefined ? parseBoolFlag(daCongChungHopDong) : record.daCongChungHopDong,
                trangThaiBanGocHopDong: effectiveHDStatus,
                trangThaiBanGocGUQ: effectiveGUQStatus,
                hanNopBanGoc: tracking.hanNopBanGoc,
                ngayNopBanGoc: tracking.ngayNopBanGoc,
                trangThaiDuyet: trangThaiDuyet !== undefined ? Number(trangThaiDuyet) : record.trangThaiDuyet,
                soQuyetDinhGhiNhan: soQuyetDinhGhiNhan !== undefined ? soQuyetDinhGhiNhan : record.soQuyetDinhGhiNhan,
                ngayGhiNhan: ngayGhiNhan !== undefined ? ngayGhiNhan : record.ngayGhiNhan,
                fileHopDong: fileHopDong !== undefined ? fileHopDong : record.fileHopDong,
                ghiChu: ghiChu !== undefined ? ghiChu : record.ghiChu,
                maNhanSuCapNhap: req.user?.maNhanSu || maNhanSuCapNhap || record.maNhanSuCapNhap,
            },
            { transaction }
        );

        await transaction.commit();

        return res.status(200).json({
            message: "Cập nhật hợp đồng li-xăng văn bằng KH thành công!",
            data: record,
        });
    } catch (error) {
        if (transaction && !transaction.finished) {
            await transaction.rollback();
        }
        return res.status(500).json({ message: error.message });
    }
};
