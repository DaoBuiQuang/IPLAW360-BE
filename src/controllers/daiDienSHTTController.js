import { Op } from "sequelize";
import { DaiDienSHTT } from "../models/daiDienSHTTModel.js";
import { DonDangKy } from "../models/donDangKyModel.js";
import { GCN_NH } from "../models/GCN_NHModel.js";

const cleanStr = (v) => (v !== undefined && v !== null && String(v).trim() !== "" ? String(v).trim() : null);
const parseBool = (v, def = false) => {
    if (v === undefined || v === null || v === "") return def;
    return v === true || v === "true" || v === 1 || v === "1";
};

export const getDaiDienSHTTList = async (req, res) => {
    try {
        const { searchText, maQuocGia, includeDeleted = false, pageIndex = 1, pageSize = 20 } = req.body || {};
        const page = Math.max(1, parseInt(pageIndex, 10) || 1);
        const size = Math.min(Math.max(1, parseInt(pageSize, 10) || 20), 200);
        const offset = (page - 1) * size;

        const where = {};
        if (!parseBool(includeDeleted, false)) {
            where.daXoa = false;
        }
        if (cleanStr(maQuocGia)) {
            where.maQuocGia = cleanStr(maQuocGia).toUpperCase();
        }
        if (cleanStr(searchText)) {
            const q = cleanStr(searchText);
            where[Op.or] = [
                { tenDaiDien: { [Op.like]: `%${q}%` } },
                { maSoDaiDien: { [Op.like]: `%${q}%` } },
                { email: { [Op.like]: `%${q}%` } },
            ];
        }

        const { count: totalItems, rows } = await DaiDienSHTT.findAndCountAll({
            where,
            order: [
                ["laMacDinh", "DESC"],
                ["updatedAt", "DESC"],
                ["id", "ASC"],
            ],
            limit: size,
            offset,
        });

        return res.status(200).json({
            data: rows,
            pagination: {
                totalItems,
                totalPages: Math.ceil(totalItems / size),
                pageIndex: page,
                pageSize: size,
            },
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

export const getDaiDienSHTTShortlist = async (req, res) => {
    try {
        const { searchText, maQuocGia, limit = 50 } = req.body || {};
        const where = { daXoa: false };
        if (cleanStr(maQuocGia)) {
            where.maQuocGia = cleanStr(maQuocGia).toUpperCase();
        }
        if (cleanStr(searchText)) {
            const q = cleanStr(searchText);
            where[Op.or] = [
                { tenDaiDien: { [Op.like]: `%${q}%` } },
                { maSoDaiDien: { [Op.like]: `%${q}%` } },
            ];
        }

        const rows = await DaiDienSHTT.findAll({
            where,
            attributes: ["id", "maSoDaiDien", "tenDaiDien", "maQuocGia", "laMacDinh"],
            order: [
                ["laMacDinh", "DESC"],
                ["tenDaiDien", "ASC"],
            ],
            limit: Math.min(Math.max(1, parseInt(limit, 10) || 50), 200),
        });

        return res.status(200).json(rows);
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

export const getDaiDienSHTTDetail = async (req, res) => {
    try {
        const id = req.params?.id || req.body?.id || req.query?.id;
        if (!id) {
            return res.status(400).json({ message: "Thiếu id đại diện SHTT" });
        }

        const record = await DaiDienSHTT.findOne({ where: { id, daXoa: false } });
        if (!record) {
            return res.status(404).json({ message: "Không tìm thấy tổ chức đại diện SHTT" });
        }

        return res.status(200).json(record);
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

export const addDaiDienSHTT = async (req, res) => {
    const t = await DaiDienSHTT.sequelize.transaction();
    try {
        const { maSoDaiDien, tenDaiDien, diaChi, sdt, email, maQuocGia = "VN", laMacDinh = false, ghiChu } = req.body || {};
        const cleanTen = cleanStr(tenDaiDien);
        if (!cleanTen) {
            await t.rollback();
            return res.status(400).json({ message: "Vui lòng nhập tên tổ chức đại diện SHTT" });
        }

        const cleanQG = cleanStr(maQuocGia)?.toUpperCase() || "VN";
        const isDefault = parseBool(laMacDinh, false);

        if (isDefault) {
            await DaiDienSHTT.update(
                { laMacDinh: false },
                { where: { maQuocGia: cleanQG, laMacDinh: true }, transaction: t }
            );
        }

        const created = await DaiDienSHTT.create(
            {
                maSoDaiDien: cleanStr(maSoDaiDien),
                tenDaiDien: cleanTen,
                diaChi: cleanStr(diaChi),
                sdt: cleanStr(sdt),
                email: cleanStr(email),
                maQuocGia: cleanQG,
                laMacDinh: isDefault,
                ghiChu: cleanStr(ghiChu),
                daXoa: false,
            },
            { transaction: t }
        );

        await t.commit();
        return res.status(201).json({ message: "Thêm tổ chức đại diện SHTT thành công", data: created });
    } catch (error) {
        if (t && !t.finished) await t.rollback();
        return res.status(500).json({ message: error.message });
    }
};

export const updateDaiDienSHTT = async (req, res) => {
    const t = await DaiDienSHTT.sequelize.transaction();
    try {
        const { id, maSoDaiDien, tenDaiDien, diaChi, sdt, email, maQuocGia, laMacDinh, ghiChu } = req.body || {};
        if (!id) {
            await t.rollback();
            return res.status(400).json({ message: "Thiếu id tổ chức đại diện SHTT" });
        }

        const record = await DaiDienSHTT.findOne({ where: { id, daXoa: false }, transaction: t });
        if (!record) {
            await t.rollback();
            return res.status(404).json({ message: "Không tìm thấy tổ chức đại diện SHTT" });
        }

        const nextQG = maQuocGia !== undefined ? (cleanStr(maQuocGia)?.toUpperCase() || "VN") : record.maQuocGia;
        const nextDefault = laMacDinh !== undefined ? parseBool(laMacDinh, false) : record.laMacDinh;

        if (nextDefault && !record.laMacDinh) {
            await DaiDienSHTT.update(
                { laMacDinh: false },
                { where: { maQuocGia: nextQG, laMacDinh: true, id: { [Op.ne]: record.id } }, transaction: t }
            );
        }

        if (maSoDaiDien !== undefined) record.maSoDaiDien = cleanStr(maSoDaiDien);
        if (tenDaiDien !== undefined) {
            const cleanTen = cleanStr(tenDaiDien);
            if (!cleanTen) {
                await t.rollback();
                return res.status(400).json({ message: "Tên tổ chức đại diện không được để trống" });
            }
            record.tenDaiDien = cleanTen;
        }
        if (diaChi !== undefined) record.diaChi = cleanStr(diaChi);
        if (sdt !== undefined) record.sdt = cleanStr(sdt);
        if (email !== undefined) record.email = cleanStr(email);
        if (maQuocGia !== undefined) record.maQuocGia = nextQG;
        if (laMacDinh !== undefined) record.laMacDinh = nextDefault;
        if (ghiChu !== undefined) record.ghiChu = cleanStr(ghiChu);

        await record.save({ transaction: t, userId: req.user?.maNhanSu || null });
        await t.commit();

        return res.status(200).json({ message: "Cập nhật tổ chức đại diện SHTT thành công", data: record });
    } catch (error) {
        if (t && !t.finished) await t.rollback();
        return res.status(500).json({ message: error.message });
    }
};

export const deleteDaiDienSHTT = async (req, res) => {
    const t = await DaiDienSHTT.sequelize.transaction();
    try {
        const id = req.params?.id || req.body?.id;
        if (!id) {
            await t.rollback();
            return res.status(400).json({ message: "Thiếu id tổ chức đại diện SHTT" });
        }

        const record = await DaiDienSHTT.findOne({ where: { id, daXoa: false }, transaction: t });
        if (!record) {
            await t.rollback();
            return res.status(404).json({ message: "Không tìm thấy tổ chức đại diện SHTT" });
        }

        if (record.laMacDinh) {
            await t.rollback();
            return res.status(400).json({ message: "Không thể xóa tổ chức đại diện SHTT mặc định" });
        }

        const [donRefCount, gcnRefCount] = await Promise.all([
            DonDangKy.count({ where: { idDaiDienSHTT: record.id, daXoa: false }, transaction: t }),
            GCN_NH.count({ where: { idDaiDienSHTT: record.id, daXoa: { [Op.ne]: true } }, transaction: t }),
        ]);

        if (donRefCount + gcnRefCount > 0) {
            await t.rollback();
            return res.status(400).json({
                message: `Tổ chức đại diện đang được tham chiếu bởi ${donRefCount} đơn và ${gcnRefCount} văn bằng, không thể xóa.`,
            });
        }

        record.daXoa = true;
        await record.save({ transaction: t, userId: req.user?.maNhanSu || null });
        await t.commit();

        return res.status(200).json({ message: "Xóa tổ chức đại diện SHTT thành công", data: { id: record.id } });
    } catch (error) {
        if (t && !t.finished) await t.rollback();
        return res.status(500).json({ message: error.message });
    }
};

export const getIncompleteDaiDienSHTTSummary = async (req, res) => {
    try {
        const items = await DaiDienSHTT.findAll({
            where: {
                daXoa: false,
                laMacDinh: false,
                [Op.or]: [
                    { maSoDaiDien: { [Op.is]: null } },
                    { maSoDaiDien: "" },
                    { diaChi: { [Op.is]: null } },
                    { diaChi: "" },
                ],
            },
            order: [["updatedAt", "DESC"], ["id", "ASC"]],
        });

        return res.status(200).json({
            totalIncomplete: items.length,
            items,
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};
