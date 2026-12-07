// controllers/giayUyQuyenController.js
import { Op, Sequelize } from "sequelize";

import dayjs from "dayjs";
import { sendGenericNotification } from "../utils/notificationHelper.js";
import { GiayUyQuyen } from "../models/GiayUyQuyenModel.js";
import { DoiTac } from "../models/doiTacModel.js";
import { QuocGia } from "../models/quocGiaModel.js";
import { KhachHangCuoi } from "../models/khanhHangCuoiModel.js";
import { computeGeneralPOAKHExpiry } from "../utils/gcnCamDateHelper.js";
import { DonDangKy } from "../models/donDangKyModel.js";
import { DonDangKyNhanHieu_KH } from "../models/KH/donDangKyNhanHieu_KHModel.js";

const hasNonEmptyValue = (val) =>
    val !== undefined && val !== null && String(val).trim() !== "";

const cleanString = (val) => (hasNonEmptyValue(val) ? String(val).trim() : null);

const cleanDateOnly = (val) => {
    if (!hasNonEmptyValue(val)) return null;
    const d = dayjs(val);
    return d.isValid() ? d.format("YYYY-MM-DD") : null;
};

const normalizeSoDon = (val) => {
    const cleaned = cleanString(val);
    if (!cleaned) return null;
    const normalized = cleaned.replace(/[\s-]+/g, "").toUpperCase();
    return normalized || null;
};

const buildNormalizedSoDonSqlExpr = () =>
    Sequelize.fn(
        "REPLACE",
        Sequelize.fn(
            "REPLACE",
            Sequelize.fn("UPPER", Sequelize.fn("TRIM", Sequelize.col("soDon"))),
            "-",
            ""
        ),
        " ",
        ""
    );

const isActiveDon = (row) => Number(row?.donGoc) === 0;

const createEmptyAppIndex = () => ({
    exactMap: new Map(),
    normalizedMap: new Map(),
});

const mergeAppsIntoIndex = (index, rows, quocGia) => {
    const setIfPreferred = (map, key, candidate) => {
        if (!key) return;
        const existing = map.get(key);
        if (!existing || (!existing._isActive && candidate._isActive)) {
            map.set(key, candidate);
        }
    };

    for (const row of rows || []) {
        const cleanedSoDon = cleanString(row.soDon);
        if (!cleanedSoDon) continue;

        const candidate = {
            maDonDangKy: row.maDonDangKy,
            soDon: cleanedSoDon,
            maHoSoVuViec: row.maHoSoVuViec ?? null,
            quocGia,
            _isActive: isActiveDon(row),
        };

        setIfPreferred(index.exactMap, cleanedSoDon.toUpperCase(), candidate);
        setIfPreferred(index.normalizedMap, normalizeSoDon(cleanedSoDon), candidate);
    }

    return index;
};

const toPublicDonGocInfo = (entry) =>
    entry
        ? {
              maDonDangKy: entry.maDonDangKy,
              soDon: entry.soDon,
              maHoSoVuViec: entry.maHoSoVuViec,
              quocGia: entry.quocGia,
          }
        : null;

const findInAppIndex = (index, rawSoDon) => {
    const cleaned = cleanString(rawSoDon);
    if (!cleaned) return null;
    const exact = index.exactMap.get(cleaned.toUpperCase());
    if (exact) return exact;
    const normalized = normalizeSoDon(cleaned);
    return normalized ? index.normalizedMap.get(normalized) || null : null;
};

export const attachDonGocInfoBatch = async (records) => {
    const plainList = (records || []).map((r) =>
        typeof r?.toJSON === "function" ? r.toJSON() : { ...r }
    );

    const exactList = [];
    const seenExact = new Set();

    for (const item of plainList) {
        const cleaned = cleanString(item.soDonGoc);
        if (!cleaned) continue;
        const exactUpper = cleaned.toUpperCase();
        if (!seenExact.has(exactUpper)) {
            seenExact.add(exactUpper);
            exactList.push(cleaned);
        }
    }

    if (exactList.length === 0) {
        return plainList.map((item) => ({ ...item, donGocInfo: null }));
    }

    const vnIndex = createEmptyAppIndex();
    const khIndex = createEmptyAppIndex();

    // Pha 1 (Fast Path): ăn thẳng B-Tree index trên cột soDon
    const [vnPhase1, khPhase1] = await Promise.all([
        DonDangKy.findAll({
            where: { daXoa: false, soDon: { [Op.in]: exactList } },
            attributes: ["maDonDangKy", "soDon", "maHoSoVuViec", "donGoc"],
            order: [["donGoc", "ASC"]],
            raw: true,
        }),
        DonDangKyNhanHieu_KH.findAll({
            where: { soDon: { [Op.in]: exactList } },
            attributes: ["maDonDangKy", "soDon", "maHoSoVuViec", "donGoc"],
            order: [["donGoc", "ASC"]],
            raw: true,
        }),
    ]);

    mergeAppsIntoIndex(vnIndex, vnPhase1, "VN");
    mergeAppsIntoIndex(khIndex, khPhase1, "KH");

    // Pha 2 (Fallback): chỉ query normalized cho các soDonGoc chưa khớp ở Pha 1
    const missingNormalizedList = [];
    const seenMissingNormalized = new Set();
    for (const rawSoDon of exactList) {
        if (findInAppIndex(vnIndex, rawSoDon) || findInAppIndex(khIndex, rawSoDon)) {
            continue;
        }
        const normalized = normalizeSoDon(rawSoDon);
        if (normalized && !seenMissingNormalized.has(normalized)) {
            seenMissingNormalized.add(normalized);
            missingNormalizedList.push(normalized);
        }
    }

    if (missingNormalizedList.length > 0) {
        const fallbackWhere = {
            soDon: { [Op.and]: [{ [Op.not]: null }, { [Op.ne]: "" }] },
            [Op.and]: [
                Sequelize.where(buildNormalizedSoDonSqlExpr(), {
                    [Op.in]: missingNormalizedList,
                }),
            ],
        };

        const [vnPhase2, khPhase2] = await Promise.all([
            DonDangKy.findAll({
                where: { daXoa: false, ...fallbackWhere },
                attributes: ["maDonDangKy", "soDon", "maHoSoVuViec", "donGoc"],
                order: [["donGoc", "ASC"]],
                raw: true,
            }),
            DonDangKyNhanHieu_KH.findAll({
                where: fallbackWhere,
                attributes: ["maDonDangKy", "soDon", "maHoSoVuViec", "donGoc"],
                order: [["donGoc", "ASC"]],
                raw: true,
            }),
        ]);

        mergeAppsIntoIndex(vnIndex, vnPhase2, "VN");
        mergeAppsIntoIndex(khIndex, khPhase2, "KH");
    }

    return plainList.map((item) => {
        if (!cleanString(item.soDonGoc)) {
            return { ...item, donGocInfo: null };
        }
        const preferKH = String(item.maQuocGia || "").trim().toUpperCase() === "KH";
        const matched = preferKH
            ? findInAppIndex(khIndex, item.soDonGoc) || findInAppIndex(vnIndex, item.soDonGoc)
            : findInAppIndex(vnIndex, item.soDonGoc) || findInAppIndex(khIndex, item.soDonGoc);

        return {
            ...item,
            donGocInfo: toPublicDonGocInfo(matched),
        };
    });
};

// 📄 Lấy danh sách giấy ủy quyền (phân trang + tìm kiếm)
export const getGiayUyQuyen = async (req, res) => {
    try {
        const {
            soDonGoc,
            idKhachHang,
            idDoiTac,
            pageIndex = 1,
            pageSize = 20,
            tenKhachHang,
            tenDoiTac,
            includeDonGocInfo = true,
        } = req.body || {};

        const parsedPageIndex = Math.max(1, Number(pageIndex) || 1);
        const parsedPageSize = Math.max(1, Number(pageSize) || 20);
        const offset = (parsedPageIndex - 1) * parsedPageSize;
        const whereCondition = {};

        if (soDonGoc) {
            whereCondition[Op.or] = [
                { soDonGoc: { [Op.like]: `%${soDonGoc}%` } },
                { soGUQ: { [Op.like]: `%${soDonGoc}%` } },
            ];
        }
        if (idKhachHang) {
            whereCondition.idKhachHang = idKhachHang;
        }
        if (idDoiTac) {
            whereCondition.idDoiTac = idDoiTac;
        }

        // ✅ Lọc KhachHang theo CẢ tên VÀ mã
        const khachHangWhere = tenKhachHang ? {
            [Op.or]: [
                { tenKhachHang: { [Op.like]: `%${tenKhachHang}%` } },
                { maKhachHang: { [Op.like]: `%${tenKhachHang}%` } },
            ]
        } : undefined;

        // ✅ Lọc DoiTac theo CẢ tên VÀ mã
        const doiTacWhere = tenDoiTac ? {
            [Op.or]: [
                { tenDoiTac: { [Op.like]: `%${tenDoiTac}%` } },
                { maDoiTac: { [Op.like]: `%${tenDoiTac}%` } },
            ]
        } : undefined;

        const countInclude = [];
        if (tenKhachHang) {
            countInclude.push({
                model: KhachHangCuoi,
                as: "KhachHangCuoi",
                required: true,
                where: khachHangWhere,
            });
        }
        if (tenDoiTac) {
            countInclude.push({
                model: DoiTac,
                as: "DoiTac",
                required: true,
                where: doiTacWhere,
            });
        }

        const countOptions = {
            where: whereCondition,
            ...(countInclude.length > 0 ? { include: countInclude, distinct: true } : {}),
        };

        /* ================= COUNT + LIST SONG SONG ================= */
        const [totalItems, list] = await Promise.all([
            GiayUyQuyen.count(countOptions),
            GiayUyQuyen.findAll({
                where: whereCondition,
                attributes: [
                    "id",
                    "soGUQ",
                    "loaiGUQ",
                    "idKhachHang",
                    "idDoiTac",
                    "maQuocGia",
                    "soDonGoc",
                    "ngayUyQuyen",
                    "ngayHetHan",
                    "linkAnh",
                    "ghiChu",
                    "nguoiKy",
                    "chucDanh",
                    "maNhanSuCapNhap",
                    "createdAt",
                    "updatedAt",
                ],
                include: [
                    {
                        model: KhachHangCuoi,
                        as: "KhachHangCuoi",
                        attributes: ["tenKhachHang", "maKhachHang"],
                        required: !!tenKhachHang,
                        where: khachHangWhere,
                    },
                    {
                        model: DoiTac,
                        as: "DoiTac",
                        attributes: ["tenDoiTac", "maDoiTac"],
                        required: !!tenDoiTac,
                        where: doiTacWhere,
                    },
                    {
                        model: QuocGia,
                        as: "QuocGia",
                        attributes: ["tenQuocGia"],
                        required: false,
                    },
                ],
                order: [["ngayUyQuyen", "DESC"]],
                limit: parsedPageSize,
                offset,
            }),
        ]);

        if (!list.length) {
            return res
                .status(404)
                .json({ message: "Không có giấy ủy quyền nào phù hợp" });
        }

        const shouldIncludeDonGocInfo =
            includeDonGocInfo !== false && includeDonGocInfo !== "false";
        const responseData = shouldIncludeDonGocInfo
            ? await attachDonGocInfoBatch(list)
            : list;

        res.status(200).json({
            data: responseData,
            pagination: {
                totalItems,
                totalPages: Math.ceil(totalItems / parsedPageSize),
                pageIndex: parsedPageIndex,
                pageSize: parsedPageSize,
            },
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

export const getAllGiayUyQuyen = async (req, res) => {
    try {
        const { idKhachHang } = req.body;

        // kiểm tra có truyền idKhachHang không
        if (!idKhachHang) {
            return res
                .status(400)
                .json({ message: "Vui lòng truyền idKhachHang trong body" });
        }

        const list = await GiayUyQuyen.findAll({
            attributes: [
                "id",
                "soGUQ",
                "loaiGUQ",
                "idKhachHang",
            ],
            where: { idKhachHang }, // điều kiện lọc theo idKhachHang
            order: [["ngayUyQuyen", "DESC"]],
        });

        if (!list.length) {
            return res
                .status(404)
                .json({ message: "Không có giấy ủy quyền nào cho khách hàng này" });
        }

        res.status(200).json(list);
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};



// 🔍 Lấy giấy ủy quyền theo ID
export const getGiayUyQuyenById = async (req, res) => {
    try {
        const { id } = req.body;

        if (!id) {
            return res
                .status(400)
                .json({ message: "Thiếu id giấy ủy quyền" });
        }

        const record = await GiayUyQuyen.findByPk(id, {
            include: [
                {
                    model: KhachHangCuoi,
                    as: "KhachHangCuoi",
                    attributes: ["id", "tenKhachHang", "maKhachHang"],
                    required: false,
                },
                {
                    model: DoiTac,
                    as: "DoiTac",
                    attributes: ["id", "tenDoiTac", "maDoiTac"],
                    required: false,
                },
                {
                    model: QuocGia,
                    as: "QuocGia",
                    attributes: ["maQuocGia", "tenQuocGia"],
                    required: false,
                },
            ],
        });

        if (!record) {
            return res
                .status(404)
                .json({ message: "Giấy ủy quyền không tồn tại" });
        }

        const [enrichedRecord] = await attachDonGocInfoBatch([record]);

        res.status(200).json(enrichedRecord);
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

// ➕ Thêm giấy ủy quyền mới
export const addGiayUyQuyen = async (req, res) => {
    try {
        const {
            soGUQ,
            idKhachHang,
            idDoiTac,
            maQuocGia,
            soDonGoc,
            ngayUyQuyen,
            ngayHetHan,
            linkAnh,
            ghiChu,
            maNhanSuCapNhap,
            loaiGUQ,
            nguoiKy,
            chucDanh,
            chucDang,
        } = req.body;

        if (!idKhachHang) {
            return res
                .status(400)
                .json({ message: "Thiếu id khách hàng" });
        }

        const normalizedSoGUQ = cleanString(soGUQ);
        if (!normalizedSoGUQ) {
            return res
                .status(400)
                .json({ message: "Thiếu số giấy ủy quyền" });
        }

        const normalizedMaQuocGia = cleanString(maQuocGia);
        const normalizedSoDonGoc = cleanString(soDonGoc);
        const normalizedNguoiKy = cleanString(nguoiKy);
        const normalizedChucDanh = cleanString(chucDanh !== undefined ? chucDanh : chucDang);
        const normalizedNgayUyQuyen = cleanDateOnly(ngayUyQuyen);
        const normalizedNgayHetHan = cleanDateOnly(ngayHetHan);
        const normalizedIdDoiTac = hasNonEmptyValue(idDoiTac) ? idDoiTac : null;

        // Nếu có ràng unique soDonGoc thì có thể check trùng ở đây
        if (normalizedSoDonGoc) {
            const existing = await GiayUyQuyen.findOne({
                where: { soDonGoc: normalizedSoDonGoc },
            });
            if (existing) {
                return res
                    .status(409)
                    .json({ message: "Số đơn gốc đã tồn tại!" });
            }
        }

        // Đặc thù Campuchia: GUQ chung (loaiGUQ === 1) có thời hạn 10 năm nếu chưa nhập ngayHetHan
        const resolvedNgayHetHan =
            String(normalizedMaQuocGia || "").toUpperCase() === "KH" &&
            Number(loaiGUQ) === 1 &&
            normalizedNgayUyQuyen &&
            !normalizedNgayHetHan
                ? computeGeneralPOAKHExpiry(normalizedNgayUyQuyen)
                : normalizedNgayHetHan;

        const newRecord = await GiayUyQuyen.create({
            soGUQ: normalizedSoGUQ,
            idKhachHang,
            idDoiTac: normalizedIdDoiTac,
            maQuocGia: normalizedMaQuocGia,
            soDonGoc: normalizedSoDonGoc,
            ngayUyQuyen: normalizedNgayUyQuyen,
            ngayHetHan: resolvedNgayHetHan,
            linkAnh,
            ghiChu,
            maNhanSuCapNhap,
            loaiGUQ,
            nguoiKy: normalizedNguoiKy,
            chucDanh: normalizedChucDanh,
        });

        res.status(201).json(newRecord);
    } catch (error) {
        if (error instanceof Sequelize.UniqueConstraintError) {
            let message = "Dữ liệu đã tồn tại";
            const field = error.errors[0].path;
            if (field === "soDonGoc") message = "Số đơn gốc đã tồn tại.";
            return res.status(409).json({ message });
        }
        res.status(500).json({ message: error.message });
    }
};

// ✏️ Cập nhật giấy ủy quyền
export const updateGiayUyQuyen = async (req, res) => {
    try {
        const {
            id,
            soGUQ,
            idKhachHang,
            idDoiTac,
            maQuocGia,
            soDonGoc,
            ngayUyQuyen,
            ngayHetHan,
            loaiGUQ,
            linkAnh,
            ghiChu,
            nguoiKy,
            chucDanh,
            chucDang,
            maNhanSuCapNhap,
        } = req.body;

        const record = await GiayUyQuyen.findByPk(id);
        if (!record) {
            return res
                .status(404)
                .json({ message: "Giấy ủy quyền không tồn tại" });
        }

        const changedFields = [];

        const updateField = (field, newValue) => {
            if (newValue !== undefined && newValue !== record[field]) {
                changedFields.push({
                    field,
                    oldValue: record[field],
                    newValue,
                });
                record[field] = newValue;
            }
        };

        const normalizedSoGUQ = soGUQ !== undefined ? cleanString(soGUQ) : undefined;
        const normalizedMaQuocGia = maQuocGia !== undefined ? cleanString(maQuocGia) : undefined;
        const normalizedSoDonGoc = soDonGoc !== undefined ? cleanString(soDonGoc) : undefined;
        const normalizedNguoiKy = nguoiKy !== undefined ? cleanString(nguoiKy) : undefined;
        const rawChucDanh = chucDanh !== undefined ? chucDanh : chucDang;
        const normalizedChucDanh = rawChucDanh !== undefined ? cleanString(rawChucDanh) : undefined;
        const normalizedNgayUyQuyen = ngayUyQuyen !== undefined ? cleanDateOnly(ngayUyQuyen) : undefined;
        const normalizedNgayHetHan = ngayHetHan !== undefined ? cleanDateOnly(ngayHetHan) : undefined;
        const normalizedIdDoiTac = idDoiTac === "" ? null : idDoiTac;

        const effectiveMaQuocGia = normalizedMaQuocGia !== undefined ? normalizedMaQuocGia : record.maQuocGia;
        const effectiveLoaiGUQ = loaiGUQ !== undefined ? loaiGUQ : record.loaiGUQ;
        const effectiveNgayUyQuyen = normalizedNgayUyQuyen !== undefined ? normalizedNgayUyQuyen : record.ngayUyQuyen;
        const effectiveNgayHetHan = normalizedNgayHetHan !== undefined ? normalizedNgayHetHan : record.ngayHetHan;
        const isEmptyEffectiveExpiry = !hasNonEmptyValue(effectiveNgayHetHan);
        const resolvedNgayHetHan =
            String(effectiveMaQuocGia || "").trim().toUpperCase() === "KH" &&
            Number(effectiveLoaiGUQ) === 1 &&
            effectiveNgayUyQuyen &&
            isEmptyEffectiveExpiry
                ? computeGeneralPOAKHExpiry(effectiveNgayUyQuyen)
                : normalizedNgayHetHan;

        if (normalizedSoGUQ !== undefined && normalizedSoGUQ !== null) {
            updateField("soGUQ", normalizedSoGUQ);
        }
        updateField("idKhachHang", idKhachHang);
        updateField("idDoiTac", normalizedIdDoiTac);
        updateField("maQuocGia", normalizedMaQuocGia);
        updateField("soDonGoc", normalizedSoDonGoc);
        updateField("loaiGUQ", loaiGUQ);
        updateField("ngayUyQuyen", normalizedNgayUyQuyen);
        updateField("ngayHetHan", resolvedNgayHetHan);
        updateField("linkAnh", linkAnh);
        updateField("ghiChu", ghiChu);
        updateField("nguoiKy", normalizedNguoiKy);
        updateField("chucDanh", normalizedChucDanh);

        record.maNhanSuCapNhap = maNhanSuCapNhap;

        await record.save({ userId: maNhanSuCapNhap });

        if (changedFields.length > 0) {
            await sendGenericNotification({
                maNhanSuCapNhap,
                title: "Cập nhật giấy ủy quyền",
                bodyTemplate: (tenNhanSu) =>
                    `${tenNhanSu} đã cập nhật giấy ủy quyền${record.soDonGoc ? ` số '${record.soDonGoc}'` : ""}`,
                data: { id: record.id, soDonGoc: record.soDonGoc, changes: changedFields },
            });
        }

        res.status(200).json({
            message: "Cập nhật giấy ủy quyền thành công",
            giayUyQuyen: record,
            changes: changedFields,
        });
    } catch (error) {
        if (error instanceof Sequelize.UniqueConstraintError) {
            let message = "Dữ liệu đã tồn tại";
            const field = error.errors[0].path;
            if (field === "soDonGoc") message = "Số đơn gốc đã tồn tại.";
            return res.status(409).json({ message });
        }
        res.status(500).json({ message: error.message });
    }
};

// 🗑️ Xóa giấy ủy quyền
export const deleteGiayUyQuyen = async (req, res) => {
    try {
        const { id, maNhanSuCapNhap } = req.body;

        if (!id) {
            return res
                .status(400)
                .json({ message: "Thiếu id giấy ủy quyền" });
        }

        const record = await GiayUyQuyen.findByPk(id);
        if (!record) {
            return res
                .status(404)
                .json({ message: "Giấy ủy quyền không tồn tại" });
        }

        await record.destroy();

        await sendGenericNotification({
            maNhanSuCapNhap,
            title: "Xóa giấy ủy quyền",
            bodyTemplate: (tenNhanSu) =>
                `${tenNhanSu} đã xóa giấy ủy quyền${record.soDonGoc ? ` số '${record.soDonGoc}'` : ""}`,
            data: { id: record.id, soDonGoc: record.soDonGoc },
        });

        res.status(200).json({ message: "Xóa giấy ủy quyền thành công" });
    } catch (error) {
        if (error.name === "SequelizeForeignKeyConstraintError") {
            return res.status(400).json({
                message: "Giấy ủy quyền đang được sử dụng, không thể xóa.",
            });
        }
        res.status(500).json({ message: error.message });
    }
};
