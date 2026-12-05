import { Op } from "sequelize";
import { sequelize } from "../../config/db.js";
import { PhanDoiGCN_NH_KH } from "../../models/KH/phanDoiGCN_KHModel.js";
import { GCN_NH_KH } from "../../models/GCN_NH_KHModel.js";
import { NhanHieu } from "../../models/nhanHieuModel.js";
import { KhachHangCuoi } from "../../models/khanhHangCuoiModel.js";
import { computeHanNopPhanBien, todayKH } from "../../utils/gcnCamDateHelper.js";

export const getPhanDoiGCN_KHList = async (req, res) => {
    try {
        const {
            idGCN_NH,
            ketQuaPhanDoi,
            searchText,
            pageIndex = 1,
            pageSize = 20,
        } = req.body || {};
        const limit = Math.min(Math.max(Number(pageSize) || 20, 1), 1000);
        const offset = (Math.max(Number(pageIndex) || 1, 1) - 1) * limit;

        const whereCondition = {};
        if (idGCN_NH) whereCondition.idGCN_NH = Number(idGCN_NH);
        if (ketQuaPhanDoi) whereCondition.ketQuaPhanDoi = String(ketQuaPhanDoi).trim();
        if (searchText && String(searchText).trim()) {
            const kw = String(searchText).trim();
            whereCondition[Op.or] = [
                { soVuViecPhanDoi: { [Op.like]: `%${kw}%` } },
                { benPhanDoi: { [Op.like]: `%${kw}%` } },
                { "$gcn.soBang$": { [Op.like]: `%${kw}%` } },
                { "$gcn.soDon$": { [Op.like]: `%${kw}%` } },
            ];
        }

        const { count: totalItems, rows } = await PhanDoiGCN_NH_KH.findAndCountAll({
            where: whereCondition,
            include: [
                {
                    model: GCN_NH_KH,
                    as: "gcn",
                    required: false,
                    attributes: ["id", "soBang", "soDon", "maHoSo", "ngayCongBo", "hanPhanDoi", "trangThaiHieuLucKH"],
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

export const getPhanDoiGCN_KHDetail = async (req, res) => {
    try {
        const id = req.params?.id || req.body?.id || req.query?.id;
        if (!id) {
            return res.status(400).json({ message: "Thiếu id vụ việc phản đối!" });
        }

        const record = await PhanDoiGCN_NH_KH.findByPk(id, {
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
            return res.status(404).json({ message: "Không tìm thấy hồ sơ phản đối!" });
        }

        return res.status(200).json({ data: record });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

export const addPhanDoiGCN_KH = async (req, res) => {
    const transaction = await sequelize.transaction();
    try {
        const {
            idGCN_NH,
            soVuViecPhanDoi,
            benPhanDoi,
            diaChiBenPhanDoi,
            ngayNopPhanDoi,
            ngayNhanThongBaoPhanDoi,
            hanNopPhanBien,
            ngayNopPhanBien,
            tomTatLyDoPhanDoi,
            tomTatPhanBien,
            ketQuaPhanDoi,
            ngayQuyetDinh,
            soQuyetDinh,
            fileTaiLieu,
            ghiChu,
            maNhanSuCapNhap,
        } = req.body || {};

        if (!idGCN_NH || !benPhanDoi || !ngayNhanThongBaoPhanDoi) {
            await transaction.rollback();
            return res.status(400).json({
                message: "Thiếu thông tin bắt buộc: idGCN_NH, benPhanDoi, ngayNhanThongBaoPhanDoi.",
            });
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

        const computedHanPhanBien = hanNopPhanBien || computeHanNopPhanBien(ngayNhanThongBaoPhanDoi);
        const resolvedKetQua = ketQuaPhanDoi || "DANG_GIAI_QUYET";

        const created = await PhanDoiGCN_NH_KH.create(
            {
                idGCN_NH: gcn.id,
                soVuViecPhanDoi: soVuViecPhanDoi || null,
                benPhanDoi: String(benPhanDoi).trim(),
                diaChiBenPhanDoi: diaChiBenPhanDoi || null,
                ngayNopPhanDoi: ngayNopPhanDoi || null,
                ngayNhanThongBaoPhanDoi,
                hanNopPhanBien: computedHanPhanBien,
                ngayNopPhanBien: ngayNopPhanBien || null,
                tomTatLyDoPhanDoi: tomTatLyDoPhanDoi || null,
                tomTatPhanBien: tomTatPhanBien || null,
                ketQuaPhanDoi: resolvedKetQua,
                ngayQuyetDinh: ngayQuyetDinh || null,
                soQuyetDinh: soQuyetDinh || null,
                fileTaiLieu: fileTaiLieu || null,
                ghiChu: ghiChu || null,
                maNhanSuCapNhap: req.user?.maNhanSu || maNhanSuCapNhap || null,
            },
            { transaction }
        );

        if (resolvedKetQua === "HUY_BO_VAN_BANG" || resolvedKetQua === "TU_BO_DO_QUA_HAN") {
            await gcn.update(
                {
                    trangThaiHieuLucKH: "BI_HUY_BO",
                    tinhTrangPhapLy: "BI_HUY_BO",
                    lyDoChamDutHuyBo: "BI_HUY_BO_BEN_THU_BA",
                    ngayChamDutHuyBo: ngayQuyetDinh || todayKH(),
                },
                { transaction }
            );
        } else if (resolvedKetQua === "DANG_GIAI_QUYET") {
            await gcn.update(
                {
                    trangThaiHieuLucKH: "DANG_GIAI_QUYET_PHAN_DOI",
                },
                { transaction }
            );
        }

        await transaction.commit();

        return res.status(201).json({
            message: "Tạo hồ sơ phản đối sau cấp bằng thành công!",
            data: created,
            gcn,
        });
    } catch (error) {
        if (transaction && !transaction.finished) {
            await transaction.rollback();
        }
        return res.status(500).json({ message: error.message });
    }
};

export const updatePhanDoiGCN_KH = async (req, res) => {
    const transaction = await sequelize.transaction();
    try {
        const {
            id,
            soVuViecPhanDoi,
            benPhanDoi,
            diaChiBenPhanDoi,
            ngayNopPhanDoi,
            ngayNhanThongBaoPhanDoi,
            hanNopPhanBien,
            ngayNopPhanBien,
            tomTatLyDoPhanDoi,
            tomTatPhanBien,
            ketQuaPhanDoi,
            ngayQuyetDinh,
            soQuyetDinh,
            fileTaiLieu,
            ghiChu,
            maNhanSuCapNhap,
        } = req.body || {};

        if (!id) {
            await transaction.rollback();
            return res.status(400).json({ message: "Thiếu id hồ sơ phản đối!" });
        }

        const record = await PhanDoiGCN_NH_KH.findByPk(id, {
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
        if (!record) {
            await transaction.rollback();
            return res.status(404).json({ message: "Không tìm thấy hồ sơ phản đối!" });
        }

        const gcn = await GCN_NH_KH.findByPk(record.idGCN_NH, {
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
        if (!gcn) {
            await transaction.rollback();
            return res.status(404).json({ message: "Không tìm thấy văn bằng KH liên quan!" });
        }

        const effectiveNgayTB = ngayNhanThongBaoPhanDoi !== undefined ? ngayNhanThongBaoPhanDoi : record.ngayNhanThongBaoPhanDoi;
        const effectiveHanPhanBien = hanNopPhanBien !== undefined
            ? hanNopPhanBien
            : (ngayNhanThongBaoPhanDoi !== undefined
                ? computeHanNopPhanBien(effectiveNgayTB)
                : record.hanNopPhanBien);
        const effectiveKetQua = ketQuaPhanDoi !== undefined ? ketQuaPhanDoi : record.ketQuaPhanDoi;
        const effectiveNgayQD = ngayQuyetDinh !== undefined ? ngayQuyetDinh : record.ngayQuyetDinh;

        await record.update(
            {
                soVuViecPhanDoi: soVuViecPhanDoi !== undefined ? soVuViecPhanDoi : record.soVuViecPhanDoi,
                benPhanDoi: benPhanDoi !== undefined ? benPhanDoi : record.benPhanDoi,
                diaChiBenPhanDoi: diaChiBenPhanDoi !== undefined ? diaChiBenPhanDoi : record.diaChiBenPhanDoi,
                ngayNopPhanDoi: ngayNopPhanDoi !== undefined ? ngayNopPhanDoi : record.ngayNopPhanDoi,
                ngayNhanThongBaoPhanDoi: effectiveNgayTB,
                hanNopPhanBien: effectiveHanPhanBien,
                ngayNopPhanBien: ngayNopPhanBien !== undefined ? ngayNopPhanBien : record.ngayNopPhanBien,
                tomTatLyDoPhanDoi: tomTatLyDoPhanDoi !== undefined ? tomTatLyDoPhanDoi : record.tomTatLyDoPhanDoi,
                tomTatPhanBien: tomTatPhanBien !== undefined ? tomTatPhanBien : record.tomTatPhanBien,
                ketQuaPhanDoi: effectiveKetQua,
                ngayQuyetDinh: effectiveNgayQD,
                soQuyetDinh: soQuyetDinh !== undefined ? soQuyetDinh : record.soQuyetDinh,
                fileTaiLieu: fileTaiLieu !== undefined ? fileTaiLieu : record.fileTaiLieu,
                ghiChu: ghiChu !== undefined ? ghiChu : record.ghiChu,
                maNhanSuCapNhap: req.user?.maNhanSu || maNhanSuCapNhap || record.maNhanSuCapNhap,
            },
            { transaction }
        );

        if (effectiveKetQua === "GIU_NGUYEN_HIEU_LUC") {
            const otherActiveCount = await PhanDoiGCN_NH_KH.count({
                where: {
                    idGCN_NH: gcn.id,
                    id: { [Op.ne]: record.id },
                    ketQuaPhanDoi: "DANG_GIAI_QUYET",
                },
                transaction,
            });
            if (otherActiveCount === 0) {
                await gcn.update(
                    {
                        trangThaiHieuLucKH: "DANG_CO_HIEU_LUC_ON_DINH",
                    },
                    { transaction }
                );
            }
        } else if (effectiveKetQua === "HUY_BO_VAN_BANG" || effectiveKetQua === "TU_BO_DO_QUA_HAN") {
            await gcn.update(
                {
                    trangThaiHieuLucKH: "BI_HUY_BO",
                    tinhTrangPhapLy: "BI_HUY_BO",
                    lyDoChamDutHuyBo: "BI_HUY_BO_BEN_THU_BA",
                    ngayChamDutHuyBo: effectiveNgayQD || todayKH(),
                },
                { transaction }
            );
        } else if (effectiveKetQua === "DANG_GIAI_QUYET") {
            await gcn.update(
                {
                    trangThaiHieuLucKH: "DANG_GIAI_QUYET_PHAN_DOI",
                },
                { transaction }
            );
        }

        await transaction.commit();

        return res.status(200).json({
            message: "Cập nhật hồ sơ phản đối thành công!",
            data: record,
            gcn,
        });
    } catch (error) {
        if (transaction && !transaction.finished) {
            await transaction.rollback();
        }
        return res.status(500).json({ message: error.message });
    }
};
