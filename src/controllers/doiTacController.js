import { Op } from "sequelize";
import { DoiTac } from "../models/doiTacModel.js";
import { QuocGia } from "../models/quocGiaModel.js";
import { sendGenericNotification } from "../utils/notificationHelper.js";
import { Sequelize } from "sequelize";
import { fixMojibake } from "../utils/fixEncoding.js";

const escapeLike = (val) =>
    String(val ?? "")
        .trim()
        .replace(/\\/g, "\\\\")
        .replace(/%/g, "\\%")
        .replace(/_/g, "\\_");
export const getPartners = async (req, res) => {
    try {
        const { tenDoiTac, maQuocGia, pageIndex = 1, pageSize = 20 } = req.body;
        const offset = (pageIndex - 1) * pageSize;

        const whereCondition = {};
        if (tenDoiTac) whereCondition.tenDoiTac = { [Op.like]: `%${tenDoiTac}%` };
        if (maQuocGia) whereCondition.maQuocGia = maQuocGia;

        const totalItems = await DoiTac.count({ where: whereCondition });

        const partners = await DoiTac.findAll({
            where: whereCondition,
            attributes: ["id", "maDoiTac", "tenDoiTac","maQuocGia", "diaChi", "sdt", "nguoiLienHe", "email", "moTa"],
            include: [
                {
                    model: QuocGia,
                    as: "quocGia",
                    attributes: ["tenQuocGia"],
                },
            ],
            limit: pageSize,
            offset: offset,
            order: [["updatedAt", "DESC"], ["createdAt", "DESC"]],
        });

        if (!partners.length) {
            return res.status(404).json({ message: "Không có đối tác nào phù hợp" });
        }

        const result = partners.map(partner => ({
            id: partner.id,
            maDoiTac: partner.maDoiTac,
            tenDoiTac: partner.tenDoiTac,
            maQuocGia: partner.maQuocGia,
            diaChi: partner.diaChi,
            sdt: partner.sdt,
            nguoiLienHe: partner.nguoiLienHe,
            email: partner.email,
            tenQuocGia: partner.quocGia?.tenQuocGia || null,
            moTa: partner.moTa,
        }));

        res.status(200).json({
            data: result,
            pagination: {
                totalItems,
                totalPages: Math.ceil(totalItems / pageSize),
                pageIndex: Number(pageIndex),
                pageSize: Number(pageSize)
            }
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

export const getAllPartners = async (req, res) => {
    try {
        const { tenDoiTac, searchText, query, maDoiTac, limit } = req.body || {};
        const searchVal = String(tenDoiTac || searchText || query || maDoiTac || "").trim();
        const whereCondition = {};

        if (searchVal) {
            const tokens = searchVal.split(/\s+/).filter(Boolean).map(escapeLike);
            if (tokens.length === 1) {
                whereCondition[Op.or] = [
                    { tenDoiTac: { [Op.like]: `%${tokens[0]}%` } },
                    { maDoiTac: { [Op.like]: `%${tokens[0]}%` } },
                ];
            } else if (tokens.length > 1) {
                whereCondition[Op.and] = tokens.map(tok => ({
                    [Op.or]: [
                        { tenDoiTac: { [Op.like]: `%${tok}%` } },
                        { maDoiTac: { [Op.like]: `%${tok}%` } },
                    ]
                }));
            }
        }

        const queryOptions = {
            where: whereCondition,
            attributes: ["id", "maDoiTac", "tenDoiTac", "maQuocGia", "diaChi", "sdt", "nguoiLienHe", "email", "moTa"],
            order: [["updatedAt", "DESC"], ["createdAt", "DESC"]],
            raw: true,
        };

        if (limit !== undefined && limit !== null && String(limit).trim() !== "") {
            queryOptions.limit = Math.min(Math.max(Number.parseInt(limit, 10) || 50, 1), 1000);
        }

        const partners = await DoiTac.findAll(queryOptions);
        const result = partners.map((p) => ({
            ...p,
            tenDoiTac: p.tenDoiTac != null ? fixMojibake(p.tenDoiTac) : p.tenDoiTac,
        }));

        res.status(200).json(result);
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};


// Lấy đối tác theo ID
export const getPartnerById = async (req, res) => {
    try {
        const { id } = req.body;

        if (!id) {
            return res.status(400).json({ message: "Thiếu id đối tác" });
        }

        const partner = await DoiTac.findByPk(id, {
            include: [{ model: QuocGia, as: "quocGia" }],
        });

        if (!partner) {
            return res.status(404).json({ message: "Đối tác không tồn tại" });
        }

        res.status(200).json(partner);
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};


// Thêm đối tác mới
export const addPartner = async (req, res) => {
    try {
        const { maDoiTac, tenDoiTac, maQuocGia, moTa, diaChi, sdt,  nguoiLienHe, ghiChu, email } = req.body;

        if (!maDoiTac || !tenDoiTac || !maQuocGia) {
            return res.status(400).json({ message: "Vui lòng điền đầy đủ thông tin" });
        }
        const existingPartner = await DoiTac.findOne({ where: { maDoiTac } });
        if (existingPartner) {
            return res.status(409).json({ message: "Mã đối tác đã tồn tại!" });
        }

        const newPartner = await DoiTac.create({ maDoiTac, tenDoiTac, maQuocGia, moTa, diaChi, sdt, nguoiLienHe, ghiChu, email });

        res.status(201).json(newPartner);
    } catch (error) {
        if (error instanceof Sequelize.UniqueConstraintError) {
            let message = "Dữ liệu đã tồn tại";
            const field = error.errors[0].path;
            if (field === "tenDoiTac") message = "Tên đối tác đã tồn tại.";
            return res.status(409).json({ message });
        }
        res.status(500).json({ message: error.message });
    }
};


// Cập nhật đối tác
export const updatePartner = async (req, res) => {
    try {
        const {
            id,
            maDoiTac,
            tenDoiTac,
            maQuocGia,
            maNhanSuCapNhap,
            moTa,
            diaChi,
            sdt,
            nguoiLienHe,
            ghiChu,
            email
        } = req.body;

        const partner = await DoiTac.findByPk(id);
        if (!partner) {
            return res.status(404).json({ message: "Đối tác không tồn tại" });
        }

        const changedFields = [];

        // Hàm tiện ích để so sánh và cập nhật field
        const updateField = (fieldName, newValue) => {
            if (newValue !== undefined && newValue !== partner[fieldName]) {
                changedFields.push({
                    field: fieldName,
                    oldValue: partner[fieldName],
                    newValue
                });
                partner[fieldName] = newValue;
            }
        };

        // Cập nhật tất cả các field
        updateField("maDoiTac", maDoiTac);
        updateField("tenDoiTac", tenDoiTac);
        updateField("maQuocGia", maQuocGia);
        updateField("moTa", moTa);
        updateField("diaChi", diaChi);
        updateField("sdt", sdt);
        updateField("nguoiLienHe", nguoiLienHe);
        updateField("ghiChu", ghiChu);
        updateField("email", email);

        // Người cập nhật
        partner.maNhanSuCapNhap = maNhanSuCapNhap;

        // Lưu thay đổi
        await partner.save({ userId: maNhanSuCapNhap });

        // Gửi thông báo nếu có thay đổi
        if (changedFields.length > 0) {
            await sendGenericNotification({
                maNhanSuCapNhap,
                title: "Cập nhật đối tác",
                bodyTemplate: (tenNhanSu) =>
                    `${tenNhanSu} đã cập nhật đối tác '${partner.tenDoiTac}'`,
                data: {
                    maDoiTac: partner.maDoiTac,
                    changes: changedFields
                }
            });
        }

        res.status(200).json({
            message: "Cập nhật đối tác thành công",
            partner,
            changes: changedFields
        });
    } catch (error) {
        if (error instanceof Sequelize.UniqueConstraintError) {
            let message = "Dữ liệu đã tồn tại";
            const field = error.errors[0].path;
            if (field === "tenDoiTac") message = "Tên đối tác đã tồn tại.";
            if (field === "maDoiTac") message = "Mã đối tác đã tồn tại.";
            return res.status(409).json({ message });
        }
        res.status(500).json({ message: error.message });
    }
};

// Xóa đối tác
export const deletePartner = async (req, res) => {
    try {
        const { id, maNhanSuCapNhap } = req.body;

        if (!id) {
            return res.status(400).json({ message: "Thiếu id đối tác" });
        }

        const partner = await DoiTac.findByPk(id);

        if (!partner) {
            return res.status(404).json({ message: "Đối tác không tồn tại" });
        }
        await partner.destroy();
        await sendGenericNotification({
            maNhanSuCapNhap,
            title: "Xóa đối tác",
            bodyTemplate: (tenNhanSu) =>
                `${tenNhanSu} đã xóa đối tác '${partner.tenDoiTac}'`,
            data: { id: id, maDoiTac: partner.maDoiTac },
        });
        res.status(200).json({ message: "Xóa đối tác thành công" });
    } catch (error) {
        if (error.name === "SequelizeForeignKeyConstraintError") {
            return res.status(400).json({ message: "Đối tác đang được sử dụng, không thể xóa." });
        }
        res.status(500).json({ message: error.message });
    }
};
