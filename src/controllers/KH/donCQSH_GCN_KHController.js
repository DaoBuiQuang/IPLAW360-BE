import { Op } from "sequelize";
import { sequelize } from "../../config/db.js";
import { DonCQSH_GCN_KH } from "../../models/KH_ChuyenQuyenSH/donCQSH_GCN_KHModel.js";
import { GCN_NH_KH } from "../../models/GCN_NH_KHModel.js";
import { KhachHangCuoi } from "../../models/khanhHangCuoiModel.js";
import { NhanHieu } from "../../models/nhanHieuModel.js";
import { computeHanNopBanGocGUQ, todayKH } from "../../utils/gcnCamDateHelper.js";

const parseBoolFlag = (val) => val === true || val === "true" || val === 1 || val === "1";

const resolveOriginalDocTracking = ({
    ngayYeuCau,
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
    if (hasScanPending && !hanNopBanGoc && ngayYeuCau) {
        return {
            hanNopBanGoc: computeHanNopBanGocGUQ(ngayYeuCau),
            ngayNopBanGoc: ngayNopBanGoc || null,
        };
    }
    return {
        hanNopBanGoc: hanNopBanGoc || null,
        ngayNopBanGoc: ngayNopBanGoc || null,
    };
};

const approveTransferAndCloneGCN = async ({ don, gcnGoc, ngayChapThuan, transaction }) => {
    const gcnData = gcnGoc.toJSON();
    delete gcnData.id;
    delete gcnData.createdAt;
    delete gcnData.updatedAt;

    const newKhachHangId = don.idKhachHangMoi || gcnGoc.idKhachHang;

    const gcnMoi = await GCN_NH_KH.create(
        {
            ...gcnData,
            maHoSo: don.maHoSo || gcnData.maHoSo,
            idKhachHang: newKhachHangId,
            loaiBang: 3,
            bangGoc: 0,
            daXoa: false,
            maNhanSuCapNhap: don.maNhanSuCapNhap || gcnData.maNhanSuCapNhap,
        },
        { transaction }
    );

    await gcnGoc.update({ bangGoc: 1 }, { transaction });

    await don.update(
        {
            idGCN_NH: gcnMoi.id,
            trangThaiDuyet: 1,
            ngayChapThuan: ngayChapThuan || don.ngayChapThuan || todayKH(),
        },
        { transaction }
    );

    return gcnMoi;
};

export const getDonCQSH_GCN_KHList = async (req, res) => {
    try {
        const {
            idGCN_NH_Goc,
            trangThaiDuyet,
            searchText,
            pageIndex = 1,
            pageSize = 20,
        } = req.body || {};
        const limit = Math.min(Math.max(Number(pageSize) || 20, 1), 1000);
        const offset = (Math.max(Number(pageIndex) || 1, 1) - 1) * limit;

        const whereCondition = {};
        if (idGCN_NH_Goc) whereCondition.idGCN_NH_Goc = Number(idGCN_NH_Goc);
        if (trangThaiDuyet !== undefined && trangThaiDuyet !== null && trangThaiDuyet !== "") {
            whereCondition.trangThaiDuyet = Number(trangThaiDuyet);
        }
        if (searchText && String(searchText).trim()) {
            const kw = String(searchText).trim();
            whereCondition[Op.or] = [
                { soDon: { [Op.like]: `%${kw}%` } },
                { soHopDong: { [Op.like]: `%${kw}%` } },
                { tenBenNhanChuyenNhuong: { [Op.like]: `%${kw}%` } },
                { maHoSo: { [Op.like]: `%${kw}%` } },
                { "$gcnGoc.soBang$": { [Op.like]: `%${kw}%` } },
            ];
        }

        const { count: totalItems, rows } = await DonCQSH_GCN_KH.findAndCountAll({
            where: whereCondition,
            include: [
                {
                    model: GCN_NH_KH,
                    as: "gcnGoc",
                    required: false,
                    attributes: ["id", "soBang", "soDon", "maHoSo", "ngayHetHanBang", "trangThaiHieuLucKH"],
                    include: [{ model: NhanHieu, as: "NhanHieu", attributes: ["tenNhanHieu"], required: false }],
                },
                {
                    model: GCN_NH_KH,
                    as: "gcnMoi",
                    required: false,
                    attributes: ["id", "soBang", "loaiBang", "bangGoc", "idKhachHang"],
                },
                {
                    model: KhachHangCuoi,
                    as: "khachHangMoi",
                    required: false,
                    attributes: ["id", "maKhachHang", "tenKhachHang", "diaChi"],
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

export const getDonCQSH_GCN_KHDetail = async (req, res) => {
    try {
        const id = req.params?.id || req.body?.id || req.query?.id;
        if (!id) {
            return res.status(400).json({ message: "Thiếu id đơn chuyển nhượng văn bằng KH!" });
        }

        const record = await DonCQSH_GCN_KH.findByPk(id, {
            include: [
                {
                    model: GCN_NH_KH,
                    as: "gcnGoc",
                    attributes: { exclude: ["anhBang"] },
                    include: [
                        { model: NhanHieu, as: "NhanHieu", attributes: ["tenNhanHieu", "linkAnh"], required: false },
                        { model: KhachHangCuoi, as: "KhachHangCuoi", attributes: ["id", "tenKhachHang", "maKhachHang"], required: false },
                    ],
                },
                {
                    model: GCN_NH_KH,
                    as: "gcnMoi",
                    attributes: { exclude: ["anhBang"] },
                    required: false,
                },
                {
                    model: KhachHangCuoi,
                    as: "khachHangMoi",
                    attributes: ["id", "maKhachHang", "tenKhachHang", "diaChi", "sdt"],
                    required: false,
                },
            ],
        });

        if (!record) {
            return res.status(404).json({ message: "Không tìm thấy đơn chuyển nhượng văn bằng KH!" });
        }

        return res.status(200).json({ data: record });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

export const addDonCQSH_GCN_KH = async (req, res) => {
    const transaction = await sequelize.transaction();
    try {
        const {
            maHoSo,
            idGCN_NH_Goc,
            soDon,
            idKhachHangMoi,
            tenBenNhanChuyenNhuong,
            diaChiBenNhan,
            ngayYeuCau,
            soHopDong,
            ngayKyHopDong,
            daCongChungHopDong,
            trangThaiBanGocHopDong,
            trangThaiBanGocGUQ,
            hanNopBanGoc,
            ngayNopBanGoc,
            lanChuyenQuyen,
            trangThaiDuyet = 0,
            ngayChapThuan,
            ngayTuChoi,
            lyDoTuChoi,
            soQuyetDinh,
            ngayQuyetDinh,
            fileHopDong,
            ghiChu,
            maNhanSuCapNhap,
        } = req.body || {};

        if (!idGCN_NH_Goc) {
            await transaction.rollback();
            return res.status(400).json({ message: "Thiếu idGCN_NH_Goc!" });
        }

        const gcnGoc = await GCN_NH_KH.findOne({
            where: { id: idGCN_NH_Goc, daXoa: { [Op.ne]: true } },
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
        if (!gcnGoc) {
            await transaction.rollback();
            return res.status(404).json({ message: "Không tìm thấy văn bằng KH gốc!" });
        }

        const tracking = resolveOriginalDocTracking({
            ngayYeuCau,
            trangThaiBanGocHopDong,
            trangThaiBanGocGUQ,
            hanNopBanGoc,
            ngayNopBanGoc,
        });

        const existingCount = await DonCQSH_GCN_KH.count({
            where: { idGCN_NH_Goc: gcnGoc.id },
            transaction,
        });

        const created = await DonCQSH_GCN_KH.create(
            {
                maHoSo: maHoSo || gcnGoc.maHoSo || null,
                idGCN_NH_Goc: gcnGoc.id,
                idGCN_NH: null,
                soDon: soDon || null,
                idKhachHangMoi: idKhachHangMoi || null,
                tenBenNhanChuyenNhuong: tenBenNhanChuyenNhuong || null,
                diaChiBenNhan: diaChiBenNhan || null,
                ngayYeuCau: ngayYeuCau || null,
                soHopDong: soHopDong || null,
                ngayKyHopDong: ngayKyHopDong || null,
                daCongChungHopDong: parseBoolFlag(daCongChungHopDong),
                trangThaiBanGocHopDong: trangThaiBanGocHopDong || "CHUA_NOP",
                trangThaiBanGocGUQ: trangThaiBanGocGUQ || "CHUA_NOP",
                hanNopBanGoc: tracking.hanNopBanGoc,
                ngayNopBanGoc: tracking.ngayNopBanGoc,
                lanChuyenQuyen: lanChuyenQuyen || existingCount + 1,
                trangThaiDuyet: Number(trangThaiDuyet) || 0,
                ngayChapThuan: ngayChapThuan || null,
                ngayTuChoi: ngayTuChoi || null,
                lyDoTuChoi: lyDoTuChoi || null,
                soQuyetDinh: soQuyetDinh || null,
                ngayQuyetDinh: ngayQuyetDinh || null,
                fileHopDong: fileHopDong || null,
                ghiChu: ghiChu || null,
                maNhanSuCapNhap: req.user?.maNhanSu || maNhanSuCapNhap || null,
            },
            { transaction }
        );

        let gcnMoi = null;
        if (Number(trangThaiDuyet) === 1) {
            gcnMoi = await approveTransferAndCloneGCN({
                don: created,
                gcnGoc,
                ngayChapThuan,
                transaction,
            });
        }

        await transaction.commit();

        return res.status(201).json({
            message: "Tạo đơn chuyển nhượng văn bằng KH thành công!",
            data: created,
            gcnMoi,
            gcnCu: gcnGoc,
        });
    } catch (error) {
        if (transaction && !transaction.finished) {
            await transaction.rollback();
        }
        return res.status(500).json({ message: error.message });
    }
};

export const updateDonCQSH_GCN_KH = async (req, res) => {
    const transaction = await sequelize.transaction();
    try {
        const {
            id,
            maHoSo,
            soDon,
            idKhachHangMoi,
            tenBenNhanChuyenNhuong,
            diaChiBenNhan,
            ngayYeuCau,
            soHopDong,
            ngayKyHopDong,
            daCongChungHopDong,
            trangThaiBanGocHopDong,
            trangThaiBanGocGUQ,
            hanNopBanGoc,
            ngayNopBanGoc,
            lanChuyenQuyen,
            trangThaiDuyet,
            ngayChapThuan,
            ngayTuChoi,
            lyDoTuChoi,
            soQuyetDinh,
            ngayQuyetDinh,
            fileHopDong,
            ghiChu,
            maNhanSuCapNhap,
        } = req.body || {};

        if (!id) {
            await transaction.rollback();
            return res.status(400).json({ message: "Thiếu id đơn chuyển nhượng văn bằng KH!" });
        }

        const don = await DonCQSH_GCN_KH.findByPk(id, {
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
        if (!don) {
            await transaction.rollback();
            return res.status(404).json({ message: "Không tìm thấy đơn chuyển nhượng văn bằng KH!" });
        }

        const gcnGoc = await GCN_NH_KH.findByPk(don.idGCN_NH_Goc, {
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
        if (!gcnGoc) {
            await transaction.rollback();
            return res.status(404).json({ message: "Không tìm thấy văn bằng KH gốc!" });
        }

        const wasApproved = Number(don.trangThaiDuyet) === 1;
        const nextStatus = trangThaiDuyet !== undefined ? Number(trangThaiDuyet) : Number(don.trangThaiDuyet);

        const effectiveNgayYC = ngayYeuCau !== undefined ? ngayYeuCau : don.ngayYeuCau;
        const effectiveHDStatus = trangThaiBanGocHopDong !== undefined ? trangThaiBanGocHopDong : don.trangThaiBanGocHopDong;
        const effectiveGUQStatus = trangThaiBanGocGUQ !== undefined ? trangThaiBanGocGUQ : don.trangThaiBanGocGUQ;
        const tracking = resolveOriginalDocTracking({
            ngayYeuCau: effectiveNgayYC,
            trangThaiBanGocHopDong: effectiveHDStatus,
            trangThaiBanGocGUQ: effectiveGUQStatus,
            hanNopBanGoc: hanNopBanGoc !== undefined ? hanNopBanGoc : don.hanNopBanGoc,
            ngayNopBanGoc: ngayNopBanGoc !== undefined ? ngayNopBanGoc : don.ngayNopBanGoc,
        });

        await don.update(
            {
                maHoSo: maHoSo !== undefined ? maHoSo : don.maHoSo,
                soDon: soDon !== undefined ? soDon : don.soDon,
                idKhachHangMoi: idKhachHangMoi !== undefined ? idKhachHangMoi : don.idKhachHangMoi,
                tenBenNhanChuyenNhuong: tenBenNhanChuyenNhuong !== undefined ? tenBenNhanChuyenNhuong : don.tenBenNhanChuyenNhuong,
                diaChiBenNhan: diaChiBenNhan !== undefined ? diaChiBenNhan : don.diaChiBenNhan,
                ngayYeuCau: effectiveNgayYC,
                soHopDong: soHopDong !== undefined ? soHopDong : don.soHopDong,
                ngayKyHopDong: ngayKyHopDong !== undefined ? ngayKyHopDong : don.ngayKyHopDong,
                daCongChungHopDong: daCongChungHopDong !== undefined ? parseBoolFlag(daCongChungHopDong) : don.daCongChungHopDong,
                trangThaiBanGocHopDong: effectiveHDStatus,
                trangThaiBanGocGUQ: effectiveGUQStatus,
                hanNopBanGoc: tracking.hanNopBanGoc,
                ngayNopBanGoc: tracking.ngayNopBanGoc,
                lanChuyenQuyen: lanChuyenQuyen !== undefined ? lanChuyenQuyen : don.lanChuyenQuyen,
                trangThaiDuyet: nextStatus,
                ngayChapThuan: ngayChapThuan !== undefined ? ngayChapThuan : don.ngayChapThuan,
                ngayTuChoi: ngayTuChoi !== undefined ? ngayTuChoi : don.ngayTuChoi,
                lyDoTuChoi: lyDoTuChoi !== undefined ? lyDoTuChoi : don.lyDoTuChoi,
                soQuyetDinh: soQuyetDinh !== undefined ? soQuyetDinh : don.soQuyetDinh,
                ngayQuyetDinh: ngayQuyetDinh !== undefined ? ngayQuyetDinh : don.ngayQuyetDinh,
                fileHopDong: fileHopDong !== undefined ? fileHopDong : don.fileHopDong,
                ghiChu: ghiChu !== undefined ? ghiChu : don.ghiChu,
                maNhanSuCapNhap: req.user?.maNhanSu || maNhanSuCapNhap || don.maNhanSuCapNhap,
            },
            { transaction }
        );

        let gcnMoi = null;
        if (nextStatus === 1 && !wasApproved) {
            gcnMoi = await approveTransferAndCloneGCN({
                don,
                gcnGoc,
                ngayChapThuan,
                transaction,
            });
        } else if (don.idGCN_NH) {
            gcnMoi = await GCN_NH_KH.findByPk(don.idGCN_NH, { transaction });
        }

        await transaction.commit();

        return res.status(200).json({
            message: "Cập nhật đơn chuyển nhượng văn bằng KH thành công!",
            data: don,
            gcnMoi,
            gcnCu: gcnGoc,
        });
    } catch (error) {
        if (transaction && !transaction.finished) {
            await transaction.rollback();
        }
        return res.status(500).json({ message: error.message });
    }
};
