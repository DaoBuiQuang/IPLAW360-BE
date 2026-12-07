import { NhanHieu } from "../../models/nhanHieuModel.js";
import { Op } from "sequelize";
import { KhachHangCuoi } from "../../models/khanhHangCuoiModel.js";
import { TaiLieuGH_NH_KH } from "../../models/KH_GiaHan/taiLieuGH_NH_KHModel.js";
import { DoiTac } from "../../models/doiTacModel.js";
import { DonGiaHan_NH_KH } from "../../models/KH_GiaHan/DonGiaHan_NH_KHModel.js";
import { GCN_NH_KH } from "../../models/GCN_NH_KHModel.js";
import { Affidavit } from "../../models/affidavitModel.js";
import {
    computeAffidavitWindow,
    computeRenewalWindowKH,
    isLateRenewal,
} from "../../utils/gcnCamDateHelper.js";

const parseBoolFlag = (val) => val === true || val === "true" || val === 1 || val === "1";

const buildTokensSearchCondition = (value, fieldName) => {
    if (!value) return undefined;
    const tokens = String(value).trim().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return undefined;
    if (tokens.length === 1) return { [fieldName]: { [Op.like]: `%${tokens[0]}%` } };
    return {
        [Op.and]: tokens.map((tok) => ({ [fieldName]: { [Op.like]: `%${tok}%` } })),
    };
};

const verifyAffidavitForRenewal = async ({
    gcn,
    nopBuAffidavitKemTheo = false,
    idAffidavitLienKet = null,
    affidavitBuPayload = null,
    transaction,
}) => {
    const currentCycle = Number(gcn.chuKyHienTai) || 0;

    const recordedAffidavit = await Affidavit.findOne({
        where: {
            idGCN_NH: gcn.id,
            chuKyGiaHan: currentCycle,
            [Op.or]: [
                { ngayGhiNhan: { [Op.ne]: null } },
                { trangThaiAffidavit: "DA_GHI_NHAN" },
            ],
        },
        order: [["id", "DESC"]],
        transaction,
    });

    if (recordedAffidavit) {
        return {
            ok: true,
            idAffidavitLienKet: recordedAffidavit.id,
            daKiemTraAffidavit: true,
        };
    }

    if (parseBoolFlag(nopBuAffidavitKemTheo)) {
        if (idAffidavitLienKet) {
            const linked = await Affidavit.findOne({
                where: { id: idAffidavitLienKet, idGCN_NH: gcn.id },
                transaction,
            });
            if (linked) {
                return {
                    ok: true,
                    idAffidavitLienKet: linked.id,
                    daKiemTraAffidavit: true,
                };
            }
        }

        if (affidavitBuPayload && typeof affidavitBuPayload === "object") {
            const existingAffs = await Affidavit.findAll({
                where: { idGCN_NH: gcn.id },
                attributes: ["lanNop"],
                transaction,
            });
            const nextLanNop = existingAffs.length > 0
                ? Math.max(...existingAffs.map((a) => Number(a.lanNop) || 1)) + 1
                : 1;
            const buTrangThai = affidavitBuPayload.ngayGhiNhan ? "DA_GHI_NHAN" : (affidavitBuPayload.trangThaiAffidavit || "DA_NOP");
            const createdAff = await Affidavit.create(
                {
                    soAffidavit: affidavitBuPayload.soAffidavit || null,
                    idGCN_NH: gcn.id,
                    lanNop: affidavitBuPayload.lanNop || nextLanNop,
                    ngayNop: affidavitBuPayload.ngayNop || null,
                    ngayGhiNhan: affidavitBuPayload.ngayGhiNhan || null,
                    loaiTuyenThe: affidavitBuPayload.loaiTuyenThe || null,
                    ghiChu: affidavitBuPayload.ghiChu || "Nộp bù Affidavit kèm gia hạn",
                    chuKyGiaHan: currentCycle,
                    trangThaiAffidavit: buTrangThai,
                    lyDoKhongSuDungChinhDang: affidavitBuPayload.lyDoKhongSuDungChinhDang || null,
                    soThongBaoGhiNhan: affidavitBuPayload.soThongBaoGhiNhan || null,
                    fileThongBaoGhiNhan: affidavitBuPayload.fileThongBaoGhiNhan || null,
                },
                { transaction }
            );
            await gcn.update(
                {
                    ngayNopYCTuyenThe: affidavitBuPayload.ngayNop || gcn.ngayNopYCTuyenThe,
                    loaiTuyenThe: affidavitBuPayload.loaiTuyenThe || gcn.loaiTuyenThe,
                    ngayGhiNhanTuyenThe: affidavitBuPayload.ngayGhiNhan || gcn.ngayGhiNhanTuyenThe,
                    tinhTrangAffidavit: buTrangThai,
                },
                { transaction }
            );
            return {
                ok: true,
                idAffidavitLienKet: createdAff.id,
                daKiemTraAffidavit: true,
            };
        }
    }

    return {
        ok: false,
        status: 400,
        code: "AFFIDAVIT_REQUIRED",
        message: "Văn bằng chưa có xác nhận ghi nhận Bản tuyên thệ sử dụng/không sử dụng cho chu kỳ hiện tại. Vui lòng nộp hoặc nộp bù Affidavit trước khi gia hạn.",
    };
};

const applyRenewalApprovalToGCN = async ({
    gcn,
    donGiaHan,
    ngayHetHanCu,
    customNgayHetHanMoi = null,
    ngayQuyetDinhGiaHan = null,
    transaction,
}) => {
    const renewal = computeRenewalWindowKH({
        ngayNopDon: gcn.ngayNopDon,
        currentNgayHetHanBang: ngayHetHanCu,
        customNgayHetHanMoi,
    });
    const ngayHetHanMoi = renewal.ngayHetHanMoi;
    const chuKyMoi = (Number(gcn.chuKyHienTai) || 0) + 1;
    const ngayGiaHanMoc = ngayQuyetDinhGiaHan || donGiaHan.ngayQuyetDinhGiaHan || ngayHetHanCu;

    const newAffidavitWin = computeAffidavitWindow(ngayGiaHanMoc);
    const nextRenewalWin = computeRenewalWindowKH({
        currentNgayHetHanBang: ngayHetHanMoi,
    });

    await gcn.update(
        {
            ngayHetHanBang: ngayHetHanMoi,
            ngayMoGiaHan: nextRenewalWin.ngayMoGiaHan,
            hanGiaHan: nextRenewalWin.hanGiaHan,
            hanAnHanGiaHan: nextRenewalWin.hanAnHanGiaHan,
            chuKyHienTai: chuKyMoi,
            ngayGiaHanGanNhat: ngayGiaHanMoc,
            ngayMoNopTuyenThe: newAffidavitWin.ngayMoNopTuyenThe,
            hanChotNopTuyenThe: newAffidavitWin.hanChotNopTuyenThe,
            hanNopTuyenThe: newAffidavitWin.hanNopTuyenThe,
            tinhTrangAffidavit: "CHUA_DEN_HAN",
            trangThaiHieuLucKH: "DANG_CO_HIEU_LUC_ON_DINH",
            tinhTrangPhapLy: "CON_HIEU_LUC",
        },
        { transaction }
    );

    await donGiaHan.update(
        {
            lanGiaHan: chuKyMoi,
            ngayHetHanCu,
            ngayHetHanMoi,
            trangThaiDuyet: 1,
        },
        { transaction }
    );
};

export const getAllApplication_GH_KH = async (req, res) => {
    try {
        const {
            soBang,
            searchTerm,
            customerName,
            partnerName,
            brandName,
            trangThaiDuyet,
            pageIndex = 1,
            pageSize = 20,
        } = req.body;
        const limit = Number(pageSize) || 20;
        const offset = ((Number(pageIndex) || 1) - 1) * limit;

        const whereCondition = {};
        const searchKeyword = String(soBang || searchTerm || "").trim();

        if (searchKeyword) {
            whereCondition[Op.or] = [
                { soDon: { [Op.like]: `%${searchKeyword}%` } },
                { "$gcn.soBang$": { [Op.like]: `%${searchKeyword}%` } },
                { "$gcn.soDon$": { [Op.like]: `%${searchKeyword}%` } },
                { "$gcn.maHoSo$": { [Op.like]: `%${searchKeyword}%` } },
            ];
        }
        if (trangThaiDuyet !== undefined && trangThaiDuyet !== null && trangThaiDuyet !== "") {
            whereCondition.trangThaiDuyet = Number(trangThaiDuyet);
        }

        const hasGcnNestedFilter = Boolean(
            String(customerName || "").trim() ||
            String(partnerName || "").trim() ||
            String(brandName || "").trim()
        );

        const { count: totalItems, rows } = await DonGiaHan_NH_KH.findAndCountAll({
            where: whereCondition,
            include: [
                {
                    model: GCN_NH_KH,
                    as: "gcn",
                    required: hasGcnNestedFilter,
                    attributes: [
                        "id",
                        "soBang",
                        "soDon",
                        "maHoSo",
                        "maNhanHieu",
                        "ngayCapBang",
                        "ngayHetHanBang",
                        "hanGiaHan",
                        "ngayMoGiaHan",
                        "hanAnHanGiaHan",
                        "chuKyHienTai",
                        "tinhTrangAffidavit",
                        "trangThaiHieuLucKH",
                        "dsNhomSPDV",
                        "ngayNopDon",
                    ],
                    include: [
                        {
                            model: NhanHieu,
                            as: "NhanHieu",
                            attributes: ["tenNhanHieu"],
                            required: Boolean(String(brandName || "").trim()),
                            where: buildTokensSearchCondition(brandName, "tenNhanHieu"),
                        },
                        {
                            model: KhachHangCuoi,
                            as: "KhachHangCuoi",
                            attributes: ["tenKhachHang"],
                            required: Boolean(String(customerName || "").trim()),
                            where: buildTokensSearchCondition(customerName, "tenKhachHang"),
                        },
                        {
                            model: DoiTac,
                            as: "DoiTac",
                            attributes: ["tenDoiTac"],
                            required: Boolean(String(partnerName || "").trim()),
                            where: buildTokensSearchCondition(partnerName, "tenDoiTac"),
                        },
                    ],
                },
            ],
            order: [["updatedAt", "DESC"], ["createdAt", "DESC"]],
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
                pageIndex: Number(pageIndex),
                pageSize: limit,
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

export const getApplicationById_GH_KH = async (req, res) => {
    try {
        const { id } = req.body;

        if (!id) {
            return res.status(400).json({
                message: "Thiếu id đơn gia hạn!",
            });
        }

        const donGiaHan_NH_KH = await DonGiaHan_NH_KH.findByPk(id, {
            include: [
                {
                    model: TaiLieuGH_NH_KH,
                    as: "TaiLieuGH_NH_KH",
                    attributes: ["maTaiLieu", "tenTaiLieu", "linkTaiLieu", "trangThai", "loaiBanNop"],
                },
                {
                    model: GCN_NH_KH,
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
                        "ngayMoGiaHan",
                        "hanAnHanGiaHan",
                        "ngayMoNopTuyenThe",
                        "hanChotNopTuyenThe",
                        "chuKyHienTai",
                        "tinhTrangAffidavit",
                        "trangThaiHieuLucKH",
                        "idKhachHang",
                        "idDoiTac",
                        "ngayNopDon",
                        "ghiChu",
                        "dsNhomSPDV",
                    ],
                    include: [
                        { model: NhanHieu, as: "NhanHieu", required: false, attributes: ["tenNhanHieu", "linkAnh"] },
                        { model: KhachHangCuoi, as: "KhachHangCuoi", required: false, attributes: ["tenKhachHang"] },
                        { model: DoiTac, as: "DoiTac", required: false, attributes: ["tenDoiTac"] },
                    ],
                },
            ],
        });

        if (!donGiaHan_NH_KH) {
            return res.status(404).json({
                message: "Không tìm thấy đơn gia hạn!",
            });
        }

        const data = donGiaHan_NH_KH.toJSON();

        if (data.gcn) {
            data.gcn.tenNhanHieu = data.gcn.NhanHieu?.tenNhanHieu || null;
            data.gcn.linkAnh = data.gcn.NhanHieu?.linkAnh || null;
            data.gcn.tenKhachHang = data.gcn.KhachHangCuoi?.tenKhachHang || null;
            data.gcn.tenDoiTac = data.gcn.DoiTac?.tenDoiTac || null;

            delete data.gcn.NhanHieu;
            delete data.gcn.KhachHangCuoi;
            delete data.gcn.DoiTac;
        }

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

export const createApplication_GH_KH = async (req, res) => {
    const transaction = await DonGiaHan_NH_KH.sequelize.transaction();
    try {
        const {
            maHoSo,
            taiLieus,
            nopBuAffidavitKemTheo = false,
            idAffidavitLienKet = null,
            affidavitBuPayload = null,
            ngayHetHanMoi: customNgayHetHanMoi = null,
            ...donData
        } = req.body;

        if (!donData.idGCN_NH) {
            await transaction.rollback();
            return res.status(400).json({ message: "Thiếu idGCN_NH!" });
        }
        if (!donData.soDon || String(donData.soDon).trim() === "") {
            await transaction.rollback();
            return res.status(400).json({ message: "Thiếu số đơn gia hạn (soDon)!" });
        }

        const gcn = await GCN_NH_KH.findByPk(donData.idGCN_NH, {
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
        if (!gcn) {
            await transaction.rollback();
            return res.status(404).json({ message: "Không tìm thấy GCN Nhãn hiệu Campuchia tương ứng!" });
        }

        // 1. Kiểm tra ràng buộc Affidavit
        const affCheck = await verifyAffidavitForRenewal({
            gcn,
            nopBuAffidavitKemTheo,
            idAffidavitLienKet,
            affidavitBuPayload,
            transaction,
        });
        if (!affCheck.ok) {
            await transaction.rollback();
            return res.status(affCheck.status).json({
                code: affCheck.code,
                message: affCheck.message,
            });
        }

        // 2. Kiểm tra thời hạn gia hạn & ân hạn 6 tháng
        const ngayHetHanCu =
            gcn.ngayHetHanBang ||
            computeRenewalWindowKH({ ngayNopDon: gcn.ngayNopDon }).ngayHetHanBang;

        let laGiaHanMuon = parseBoolFlag(donData.laGiaHanMuon);
        let coPhuPhiGiaHanMuon = parseBoolFlag(donData.coPhuPhiGiaHanMuon);

        if (donData.ngayNopYCGiaHan && ngayHetHanCu) {
            const lateCheck = isLateRenewal(donData.ngayNopYCGiaHan, ngayHetHanCu);
            if (lateCheck.expiredBeyondGrace) {
                await transaction.rollback();
                return res.status(400).json({
                    code: "GRACE_PERIOD_EXPIRED",
                    message: `Đã quá thời hạn ân hạn gia hạn 6 tháng (hạn chót ân hạn: ${lateCheck.hanAnHanGiaHan}).`,
                });
            }
            if (lateCheck.isLate) {
                laGiaHanMuon = true;
                coPhuPhiGiaHanMuon = true;
            }
        }

        const renewalPreview = computeRenewalWindowKH({
            ngayNopDon: gcn.ngayNopDon,
            currentNgayHetHanBang: ngayHetHanCu,
            customNgayHetHanMoi,
        });

        const isApprovedOnCreate =
            Number(donData.trangThaiDuyet) === 1 ||
            Boolean(donData.ngayQuyetDinhGiaHan) ||
            Boolean(donData.ngayDangBa);

        const newDon = await DonGiaHan_NH_KH.create(
            {
                ...donData,
                soDon: String(donData.soDon).trim(),
                lanGiaHan: donData.lanGiaHan || (Number(gcn.chuKyHienTai) || 0) + 1,
                ngayHetHanCu,
                ngayHetHanMoi: renewalPreview.ngayHetHanMoi,
                laGiaHanMuon,
                coPhuPhiGiaHanMuon,
                daKiemTraAffidavit: affCheck.daKiemTraAffidavit,
                nopBuAffidavitKemTheo: parseBoolFlag(nopBuAffidavitKemTheo),
                idAffidavitLienKet: affCheck.idAffidavitLienKet,
                trangThaiDuyet: isApprovedOnCreate ? 1 : (donData.trangThaiDuyet ?? 0),
            },
            { transaction }
        );

        if (Array.isArray(taiLieus)) {
            for (const tl of taiLieus) {
                await TaiLieuGH_NH_KH.create(
                    {
                        idDonGiaHan: newDon.id,
                        tenTaiLieu: tl.tenTaiLieu,
                        trangThai: tl.trangThai,
                        linkTaiLieu: tl.linkTaiLieu || null,
                        loaiBanNop: tl.loaiBanNop || "CHUA_NOP",
                    },
                    { transaction }
                );
            }
        }

        if (isApprovedOnCreate) {
            await applyRenewalApprovalToGCN({
                gcn,
                donGiaHan: newDon,
                ngayHetHanCu,
                customNgayHetHanMoi,
                ngayQuyetDinhGiaHan: donData.ngayQuyetDinhGiaHan,
                transaction,
            });
        }

        await transaction.commit();
        return res.status(201).json({
            message: "Tạo đơn gia hạn và tài liệu thành công",
            don: newDon,
            gcn,
        });
    } catch (error) {
        if (transaction && !transaction.finished) {
            await transaction.rollback();
        }
        console.error("Sequelize error:", JSON.stringify(error, null, 2));
        return res.status(400).json({ message: error.message, errors: error.errors });
    }
};

export const updateApplication_GH_KH = async (req, res) => {
    const transaction = await DonGiaHan_NH_KH.sequelize.transaction();
    try {
        const {
            id,
            idGCN_NH,
            soDon,
            ngayNopYCGiaHan,
            donGoc,
            ngayKQThamDinh_DuKien,
            trangThaiThamDinh,
            ngayThongBaoTuChoiGiaHan,
            hanTraLoiTuChoiGiaHan,
            ngayTraLoiThongBaoTuChoiGiaHan,
            trangThaiTuChoiGiaHan,
            ngayQuyetDinhTuChoiGiaHan,
            ngayQuyetDinhGiaHan_DuKien,
            ngayQuyetDinhGiaHan,
            ngayDangBa,
            trangThaiDuyet,
            soQuyetDinh,
            ghiChu,
            nopBuAffidavitKemTheo,
            idAffidavitLienKet,
            affidavitBuPayload,
            ngayHetHanMoi: customNgayHetHanMoi,
            taiLieus,
        } = req.body;

        if (!id) {
            await transaction.rollback();
            return res.status(400).json({ message: "Thiếu ID đơn gia hạn cần cập nhật!" });
        }

        const donGiaHan = await DonGiaHan_NH_KH.findByPk(id, {
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
        if (!donGiaHan) {
            await transaction.rollback();
            return res.status(404).json({ message: "Không tìm thấy đơn gia hạn tương ứng!" });
        }

        const targetGcnId = idGCN_NH || donGiaHan.idGCN_NH;
        const gcn = await GCN_NH_KH.findByPk(targetGcnId, {
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
        if (!gcn) {
            await transaction.rollback();
            return res.status(404).json({ message: "Không tìm thấy GCN Nhãn hiệu tương ứng!" });
        }

        const wasApproved = Number(donGiaHan.trangThaiDuyet) === 1;
        const isApprovingNow =
            Number(trangThaiDuyet) === 1 ||
            Boolean(ngayQuyetDinhGiaHan) ||
            Boolean(ngayDangBa);

        // 1. Kiểm tra ràng buộc Affidavit khi chưa duyệt hoặc đang duyệt
        let resolvedAffId = idAffidavitLienKet !== undefined ? idAffidavitLienKet : donGiaHan.idAffidavitLienKet;
        let resolvedDaKiemTraAff = donGiaHan.daKiemTraAffidavit;
        if (!wasApproved && (isApprovingNow || nopBuAffidavitKemTheo !== undefined || !donGiaHan.daKiemTraAffidavit)) {
            const affCheck = await verifyAffidavitForRenewal({
                gcn,
                nopBuAffidavitKemTheo: nopBuAffidavitKemTheo !== undefined ? nopBuAffidavitKemTheo : donGiaHan.nopBuAffidavitKemTheo,
                idAffidavitLienKet: resolvedAffId,
                affidavitBuPayload,
                transaction,
            });
            if (!affCheck.ok) {
                await transaction.rollback();
                return res.status(affCheck.status).json({
                    code: affCheck.code,
                    message: affCheck.message,
                });
            }
            resolvedAffId = affCheck.idAffidavitLienKet;
            resolvedDaKiemTraAff = affCheck.daKiemTraAffidavit;
        }

        // 2. Kiểm tra ân hạn 6 tháng
        const ngayHetHanCu =
            donGiaHan.ngayHetHanCu ||
            gcn.ngayHetHanBang ||
            computeRenewalWindowKH({ ngayNopDon: gcn.ngayNopDon }).ngayHetHanBang;

        const effectiveNgayNopYCGiaHan = ngayNopYCGiaHan !== undefined ? ngayNopYCGiaHan : donGiaHan.ngayNopYCGiaHan;
        let laGiaHanMuon = donGiaHan.laGiaHanMuon;
        let coPhuPhiGiaHanMuon = donGiaHan.coPhuPhiGiaHanMuon;

        if (effectiveNgayNopYCGiaHan && ngayHetHanCu && !wasApproved) {
            const lateCheck = isLateRenewal(effectiveNgayNopYCGiaHan, ngayHetHanCu);
            if (lateCheck.expiredBeyondGrace) {
                await transaction.rollback();
                return res.status(400).json({
                    code: "GRACE_PERIOD_EXPIRED",
                    message: `Đã quá thời hạn ân hạn gia hạn 6 tháng (hạn chót ân hạn: ${lateCheck.hanAnHanGiaHan}).`,
                });
            }
            if (lateCheck.isLate) {
                laGiaHanMuon = true;
                coPhuPhiGiaHanMuon = true;
            }
        }

        await donGiaHan.update(
            {
                idGCN_NH: targetGcnId,
                soDon: soDon !== undefined ? soDon : donGiaHan.soDon,
                ngayNopYCGiaHan: effectiveNgayNopYCGiaHan,
                donGoc: donGoc !== undefined ? donGoc : donGiaHan.donGoc,
                ngayKQThamDinh_DuKien: ngayKQThamDinh_DuKien !== undefined ? ngayKQThamDinh_DuKien : donGiaHan.ngayKQThamDinh_DuKien,
                trangThaiThamDinh: trangThaiThamDinh !== undefined ? trangThaiThamDinh : donGiaHan.trangThaiThamDinh,
                ngayThongBaoTuChoiGiaHan: ngayThongBaoTuChoiGiaHan !== undefined ? ngayThongBaoTuChoiGiaHan : donGiaHan.ngayThongBaoTuChoiGiaHan,
                hanTraLoiTuChoiGiaHan: hanTraLoiTuChoiGiaHan !== undefined ? hanTraLoiTuChoiGiaHan : donGiaHan.hanTraLoiTuChoiGiaHan,
                ngayTraLoiThongBaoTuChoiGiaHan: ngayTraLoiThongBaoTuChoiGiaHan !== undefined ? ngayTraLoiThongBaoTuChoiGiaHan : donGiaHan.ngayTraLoiThongBaoTuChoiGiaHan,
                trangThaiTuChoiGiaHan: trangThaiTuChoiGiaHan !== undefined ? trangThaiTuChoiGiaHan : donGiaHan.trangThaiTuChoiGiaHan,
                ngayQuyetDinhTuChoiGiaHan: ngayQuyetDinhTuChoiGiaHan !== undefined ? ngayQuyetDinhTuChoiGiaHan : donGiaHan.ngayQuyetDinhTuChoiGiaHan,
                ngayQuyetDinhGiaHan_DuKien: ngayQuyetDinhGiaHan_DuKien !== undefined ? ngayQuyetDinhGiaHan_DuKien : donGiaHan.ngayQuyetDinhGiaHan_DuKien,
                ngayQuyetDinhGiaHan: ngayQuyetDinhGiaHan !== undefined ? ngayQuyetDinhGiaHan : donGiaHan.ngayQuyetDinhGiaHan,
                ngayDangBa: ngayDangBa !== undefined ? ngayDangBa : donGiaHan.ngayDangBa,
                soQuyetDinh: soQuyetDinh !== undefined ? soQuyetDinh : donGiaHan.soQuyetDinh,
                ghiChu: ghiChu !== undefined ? ghiChu : donGiaHan.ghiChu,
                laGiaHanMuon,
                coPhuPhiGiaHanMuon,
                daKiemTraAffidavit: resolvedDaKiemTraAff,
                nopBuAffidavitKemTheo: nopBuAffidavitKemTheo !== undefined ? parseBoolFlag(nopBuAffidavitKemTheo) : donGiaHan.nopBuAffidavitKemTheo,
                idAffidavitLienKet: resolvedAffId,
                trangThaiDuyet: trangThaiDuyet !== undefined
                    ? Number(trangThaiDuyet)
                    : (isApprovingNow ? 1 : donGiaHan.trangThaiDuyet),
            },
            { transaction }
        );

        // 3. Nếu duyệt chấp thuận lần đầu (chống duyệt đúp), cập nhật GCN_NH_KH + kích hoạt chu kỳ Affidavit mới
        if (isApprovingNow && !wasApproved) {
            await applyRenewalApprovalToGCN({
                gcn,
                donGiaHan,
                ngayHetHanCu,
                customNgayHetHanMoi,
                ngayQuyetDinhGiaHan,
                transaction,
            });
        }

        // 4. Cập nhật danh sách tài liệu
        if (Array.isArray(taiLieus)) {
            const taiLieusHienTai = await TaiLieuGH_NH_KH.findAll({
                where: { idDonGiaHan: id },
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
                    await TaiLieuGH_NH_KH.update(
                        {
                            tenTaiLieu: tl.tenTaiLieu,
                            linkTaiLieu: tl.linkTaiLieu,
                            trangThai: tl.trangThai,
                            loaiBanNop: tl.loaiBanNop || "CHUA_NOP",
                        },
                        {
                            where: { maTaiLieu: tl.maTaiLieu },
                            transaction,
                        }
                    );
                } else {
                    await TaiLieuGH_NH_KH.create(
                        {
                            tenTaiLieu: tl.tenTaiLieu,
                            linkTaiLieu: tl.linkTaiLieu,
                            trangThai: tl.trangThai,
                            loaiBanNop: tl.loaiBanNop || "CHUA_NOP",
                            idDonGiaHan: id,
                        },
                        { transaction }
                    );
                }
            }
        }

        await transaction.commit();

        return res.status(200).json({
            message: "Cập nhật đơn gia hạn thành công!",
            data: donGiaHan,
            gcn,
        });
    } catch (error) {
        console.error("❌ Lỗi khi cập nhật đơn gia hạn:", error);
        if (transaction && !transaction.finished) {
            await transaction.rollback();
        }
        return res.status(500).json({
            message: "Đã xảy ra lỗi khi cập nhật đơn gia hạn!",
            error: error.message,
        });
    }
};

export const getFullApplicationDetail_GH_KH = async (req, res) => {
    try {
        const targetId = req.body.id || req.body.maDonGiaHan;
        if (!targetId) return res.status(400).json({ message: "Thiếu mã đơn gia hạn" });

        const don = await DonGiaHan_NH_KH.findByPk(targetId, {
            include: [
                {
                    model: TaiLieuGH_NH_KH,
                    as: "TaiLieuGH_NH_KH",
                    attributes: ["maTaiLieu", "tenTaiLieu", "linkTaiLieu", "trangThai", "loaiBanNop"],
                },
                {
                    model: GCN_NH_KH,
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
                        "ngayMoGiaHan",
                        "hanAnHanGiaHan",
                        "ngayMoNopTuyenThe",
                        "hanChotNopTuyenThe",
                        "chuKyHienTai",
                        "tinhTrangAffidavit",
                        "trangThaiHieuLucKH",
                        "idKhachHang",
                        "idDoiTac",
                        "ngayNopDon",
                        "ghiChu",
                        "dsNhomSPDV",
                    ],
                    include: [
                        {
                            model: NhanHieu,
                            as: "NhanHieu",
                            attributes: ["maNhanHieu", "tenNhanHieu", "linkAnh"],
                        },
                        {
                            model: KhachHangCuoi,
                            as: "KhachHangCuoi",
                            attributes: ["id", "maKhachHang", "tenKhachHang", "diaChi", "sdt"],
                        },
                        {
                            model: DoiTac,
                            as: "DoiTac",
                            attributes: ["tenDoiTac"],
                        },
                    ],
                },
            ],
        });

        if (!don) return res.status(404).json({ message: "Không tìm thấy đơn gia hạn" });

        const plainDon = don.toJSON();

        if (plainDon.gcn?.KhachHangCuoi) {
            plainDon.maKhachHang = plainDon.gcn.KhachHangCuoi.maKhachHang;
            plainDon.tenKhachHang = plainDon.gcn.KhachHangCuoi.tenKhachHang;
            plainDon.diaChi = plainDon.gcn.KhachHangCuoi.diaChi;
            plainDon.sdt = plainDon.gcn.KhachHangCuoi.sdt;
        }

        return res.json(plainDon);
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};
