import dayjs from "dayjs";
import { Op } from "sequelize";
import { sequelize } from "../config/db.js";
import { DonDangKyNhanHieu_KH } from "../models/KH/donDangKyNhanHieu_KHModel.js";
import { LichSuThamDinh_KH } from "../models/KH/lichSuThamDinh_KHModel.js";
import { LichSuGiaHan_KH } from "../models/KH/lichSuGiaHan_KH.js";
import { GCN_NH_KH } from "../models/GCN_NH_KHModel.js";
import { PhanDoiGCN_NH_KH } from "../models/KH/phanDoiGCN_KHModel.js";
import { todayKH } from "../utils/gcnCamDateHelper.js";

/**
 * Bảo trì & chuyển trạng thái tự động cho phân hệ Campuchia (KH):
 * 1. Đơn ĐK KH quá hạn trả lời từ chối tạm thời -> HET_HIEU_LUC_TU_BO + LichSuThamDinh_KH.daHetHanTuBo = true
 * 2. Văn bằng KH qua hanPhanDoi (90 ngày) mà không có phản đối đang giải quyết -> DANG_CO_HIEU_LUC_ON_DINH
 * 3. Phản đối sau cấp bằng quá hanNopPhanBien (45 ngày) chưa nộp phản biện -> TU_BO_DO_QUA_HAN + hủy bỏ văn bằng
 * 4. Đồng bộ GCN_NH_KH.tinhTrangAffidavit theo [ngayMoNopTuyenThe, hanChotNopTuyenThe]
 * 5. Chuyển văn bằng sang TRONG_AN_HAN_GIA_HAN / CHAM_DUT_HIEU_LUC khi quá ngày hết hạn / ân hạn
 */
export const runCambodiaDeadlineMaintenance = async ({ today = todayKH() } = {}) => {
    const summary = {
        today,
        expiredApplicationsCount: 0,
        stabilizedGcnCount: 0,
        expiredOppositionsCount: 0,
        syncedAffidavitGcnCount: 0,
        graceGcnCount: 0,
        terminatedGcnCount: 0,
    };

    try {
        await sequelize.transaction(async (transaction) => {
            // 1. Quét thông báo từ chối tạm thời quá hạn chưa trả lời
            const unansweredExaminations = await LichSuThamDinh_KH.findAll({
                where: {
                    ngayTraLoiThongBaoTuChoi: { [Op.is]: null },
                    daHetHanTuBo: { [Op.ne]: true },
                },
                include: [
                    {
                        model: LichSuGiaHan_KH,
                        as: "giaHanList",
                        required: false,
                        attributes: ["id", "lanGiaHan", "hanTraLoiGiaHan"],
                    },
                ],
                transaction,
            });

            const expiredExamIds = [];
            const expiredMaDonList = new Set();

            for (const ls of unansweredExaminations) {
                const giaHanDates = (ls.giaHanList || [])
                    .map((g) => g.hanTraLoiGiaHan)
                    .filter(Boolean)
                    .sort();
                const latestGiaHanDate = giaHanDates.length > 0 ? giaHanDates[giaHanDates.length - 1] : null;
                const effectiveDeadline = latestGiaHanDate || ls.hanTraLoiGiaHan || ls.hanTraLoi;
                if (effectiveDeadline && effectiveDeadline < today) {
                    expiredExamIds.push(ls.id);
                    if (ls.maDonDangKy) expiredMaDonList.add(ls.maDonDangKy);
                }
            }

            if (expiredExamIds.length > 0) {
                await LichSuThamDinh_KH.update(
                    { daHetHanTuBo: true },
                    { where: { id: { [Op.in]: expiredExamIds } }, transaction }
                );
                const [updatedApps] = await DonDangKyNhanHieu_KH.update(
                    { trangThaiHoSoKH: "HET_HIEU_LUC_TU_BO" },
                    {
                        where: {
                            maDonDangKy: { [Op.in]: [...expiredMaDonList] },
                            idGCN_NH: { [Op.is]: null },
                            trangThaiVuViec: { [Op.ne]: "5" },
                            trangThaiHoSoKH: { [Op.notIn]: ["HET_HIEU_LUC_TU_BO", "DA_CAP_VAN_BANG_DIEN_TU"] },
                        },
                        transaction,
                    }
                );
                summary.expiredApplicationsCount = Number(updatedApps) || 0;
            }

            // 2. Văn bằng KH hết hạn phản đối (90 ngày) không có phản đối đang giải quyết -> DANG_CO_HIEU_LUC_ON_DINH
            const candidatePublishedGCNs = await GCN_NH_KH.findAll({
                where: {
                    daXoa: { [Op.ne]: true },
                    bangGoc: { [Op.ne]: 1 },
                    trangThaiHieuLucKH: "DA_CONG_BO_CHO_PHAN_DOI",
                    hanPhanDoi: { [Op.lt]: today },
                },
                attributes: ["id"],
                raw: true,
                transaction,
            });

            if (candidatePublishedGCNs.length > 0) {
                const candidateIds = candidatePublishedGCNs.map((g) => g.id);
                const activeOppositions = await PhanDoiGCN_NH_KH.findAll({
                    where: {
                        idGCN_NH: { [Op.in]: candidateIds },
                        ketQuaPhanDoi: "DANG_GIAI_QUYET",
                    },
                    attributes: ["idGCN_NH"],
                    raw: true,
                    transaction,
                });
                const busySet = new Set(activeOppositions.map((o) => o.idGCN_NH));
                const stabilizeIds = candidateIds.filter((id) => !busySet.has(id));
                if (stabilizeIds.length > 0) {
                    const [cnt] = await GCN_NH_KH.update(
                        { trangThaiHieuLucKH: "DANG_CO_HIEU_LUC_ON_DINH" },
                        { where: { id: { [Op.in]: stabilizeIds } }, transaction }
                    );
                    summary.stabilizedGcnCount = Number(cnt) || 0;
                }
            }

            // 3. Phản đối quá hạn nộp phản biện (45 ngày) -> TU_BO_DO_QUA_HAN + hủy văn bằng
            const expiredOppositions = await PhanDoiGCN_NH_KH.findAll({
                where: {
                    ketQuaPhanDoi: "DANG_GIAI_QUYET",
                    ngayNopPhanBien: { [Op.is]: null },
                    hanNopPhanBien: { [Op.lt]: today },
                },
                attributes: ["id", "idGCN_NH"],
                raw: true,
                transaction,
            });

            if (expiredOppositions.length > 0) {
                const oppIds = expiredOppositions.map((o) => o.id);
                const gcnIdsToCancel = [...new Set(expiredOppositions.map((o) => o.idGCN_NH))];
                await PhanDoiGCN_NH_KH.update(
                    { ketQuaPhanDoi: "TU_BO_DO_QUA_HAN", ngayQuyetDinh: today },
                    { where: { id: { [Op.in]: oppIds } }, transaction }
                );
                await GCN_NH_KH.update(
                    {
                        trangThaiHieuLucKH: "BI_HUY_BO",
                        tinhTrangPhapLy: "BI_HUY_BO",
                        lyDoChamDutHuyBo: "BI_HUY_BO_BEN_THU_BA",
                        ngayChamDutHuyBo: today,
                    },
                    { where: { id: { [Op.in]: gcnIdsToCancel } }, transaction }
                );
                summary.expiredOppositionsCount = oppIds.length;
            }

            // 4. Đồng bộ tinhTrangAffidavit cho văn bằng active chưa nộp/chưa ghi nhận
            const activeUnfiledGCNs = await GCN_NH_KH.findAll({
                where: {
                    daXoa: { [Op.ne]: true },
                    bangGoc: { [Op.ne]: 1 },
                    trangThaiHieuLucKH: { [Op.notIn]: ["CHAM_DUT_HIEU_LUC", "BI_HUY_BO"] },
                    [Op.or]: [
                        { tinhTrangAffidavit: { [Op.is]: null } },
                        { tinhTrangAffidavit: { [Op.notIn]: ["DA_NOP", "DA_GHI_NHAN"] } },
                    ],
                },
                attributes: ["id", "ngayMoNopTuyenThe", "hanChotNopTuyenThe", "tinhTrangAffidavit"],
                raw: true,
                transaction,
            });

            const toChuaDenHan = [];
            const toTrongHan = [];
            const toQuaHan = [];

            for (const g of activeUnfiledGCNs) {
                if (!g.ngayMoNopTuyenThe && !g.hanChotNopTuyenThe) continue;
                let targetStatus = null;
                if (g.hanChotNopTuyenThe && today > g.hanChotNopTuyenThe) {
                    targetStatus = "QUA_HAN";
                } else if (
                    g.ngayMoNopTuyenThe &&
                    g.hanChotNopTuyenThe &&
                    today >= g.ngayMoNopTuyenThe &&
                    today <= g.hanChotNopTuyenThe
                ) {
                    targetStatus = "TRONG_HAN_NOP";
                } else if (g.ngayMoNopTuyenThe && today < g.ngayMoNopTuyenThe) {
                    targetStatus = "CHUA_DEN_HAN";
                }

                if (targetStatus && targetStatus !== g.tinhTrangAffidavit) {
                    if (targetStatus === "CHUA_DEN_HAN") toChuaDenHan.push(g.id);
                    else if (targetStatus === "TRONG_HAN_NOP") toTrongHan.push(g.id);
                    else if (targetStatus === "QUA_HAN") toQuaHan.push(g.id);
                }
            }

            if (toChuaDenHan.length > 0) {
                await GCN_NH_KH.update({ tinhTrangAffidavit: "CHUA_DEN_HAN" }, { where: { id: { [Op.in]: toChuaDenHan } }, transaction });
            }
            if (toTrongHan.length > 0) {
                await GCN_NH_KH.update({ tinhTrangAffidavit: "TRONG_HAN_NOP" }, { where: { id: { [Op.in]: toTrongHan } }, transaction });
            }
            if (toQuaHan.length > 0) {
                await GCN_NH_KH.update({ tinhTrangAffidavit: "QUA_HAN" }, { where: { id: { [Op.in]: toQuaHan } }, transaction });
            }
            summary.syncedAffidavitGcnCount = toChuaDenHan.length + toTrongHan.length + toQuaHan.length;

            // 5. Đồng bộ TRONG_AN_HAN_GIA_HAN & CHAM_DUT_HIEU_LUC
            const [graceCount] = await GCN_NH_KH.update(
                { trangThaiHieuLucKH: "TRONG_AN_HAN_GIA_HAN" },
                {
                    where: {
                        daXoa: { [Op.ne]: true },
                        bangGoc: { [Op.ne]: 1 },
                        trangThaiHieuLucKH: { [Op.notIn]: ["TRONG_AN_HAN_GIA_HAN", "CHAM_DUT_HIEU_LUC", "BI_HUY_BO"] },
                        ngayHetHanBang: { [Op.lt]: today },
                        hanAnHanGiaHan: { [Op.gte]: today },
                    },
                    transaction,
                }
            );
            summary.graceGcnCount = Number(graceCount) || 0;

            const expiredBeyondGraceList = await GCN_NH_KH.findAll({
                where: {
                    daXoa: { [Op.ne]: true },
                    bangGoc: { [Op.ne]: 1 },
                    trangThaiHieuLucKH: { [Op.notIn]: ["CHAM_DUT_HIEU_LUC", "BI_HUY_BO"] },
                    hanAnHanGiaHan: { [Op.lt]: today },
                },
                attributes: ["id", "hanAnHanGiaHan"],
                raw: true,
                transaction,
            });

            if (expiredBeyondGraceList.length > 0) {
                for (const g of expiredBeyondGraceList) {
                    await GCN_NH_KH.update(
                        {
                            trangThaiHieuLucKH: "CHAM_DUT_HIEU_LUC",
                            tinhTrangPhapLy: "DA_CHAM_DUT",
                            lyDoChamDutHuyBo: "HET_HAN_KHONG_GIA_HAN",
                            ngayChamDutHuyBo: g.hanAnHanGiaHan || today,
                        },
                        { where: { id: g.id }, transaction }
                    );
                }
                summary.terminatedGcnCount = expiredBeyondGraceList.length;
            }
        });
    } catch (error) {
        console.error("❌ Lỗi runCambodiaDeadlineMaintenance:", error);
    }

    return summary;
};

const classifyDeadline = (deadlineDate, today, aheadDate) => {
    if (!deadlineDate) return null;
    if (deadlineDate < today) return "overdue";
    if (deadlineDate <= aheadDate) return "upcoming";
    return null;
};

const initAlertBucket = () => ({ overdue: 0, upcoming: 0, total: 0 });

/**
 * Tổng hợp 8 mốc thời hạn cảnh báo Campuchia
 */
export const computeCambodiaAlertsSummary = async ({
    daysAhead = 30,
    includeItems = true,
    today = todayKH(),
} = {}) => {
    const safeDays = Math.max(Number(daysAhead) || 30, 0);
    const aheadDate = dayjs(today).add(safeDays, "day").format("YYYY-MM-DD");

    const counts = {
        banGocGUQ: initAlertBucket(),
        banGocUuTien: initAlertBucket(),
        traLoiTuChoiTamThoi: initAlertBucket(),
        phanDoiSauCapBang: initAlertBucket(),
        phanBienPhanDoi: initAlertBucket(),
        affidavit: initAlertBucket(),
        giaHanVanBang: initAlertBucket(),
        anHanGiaHan: initAlertBucket(),
    };
    const items = [];

    const activeDonWhere = {
        trangThaiVuViec: { [Op.ne]: "5" },
        trangThaiHoSoKH: { [Op.ne]: "HET_HIEU_LUC_TU_BO" },
    };

    const activeGcnWhere = {
        daXoa: { [Op.ne]: true },
        bangGoc: { [Op.ne]: 1 },
        trangThaiHieuLucKH: { [Op.notIn]: ["CHAM_DUT_HIEU_LUC", "BI_HUY_BO"] },
    };

    const [
        guqDons,
        prioDons,
        officeActionDons,
        oppositionWindowGcns,
        oppositionDefenseList,
        affidavitGcns,
        renewalGcns,
        graceGcns,
    ] = await Promise.all([
        DonDangKyNhanHieu_KH.findAll({
            where: {
                ...activeDonWhere,
                trangThaiBanGocGUQ: { [Op.ne]: "DA_NOP_BAN_GOC" },
                hanNopBanGocGUQ: { [Op.lte]: aheadDate },
            },
            attributes: ["maDonDangKy", "soDon", "maHoSo", "hanNopBanGocGUQ", "trangThaiBanGocGUQ"],
            raw: true,
        }),
        DonDangKyNhanHieu_KH.findAll({
            where: {
                ...activeDonWhere,
                coQuyenUuTien: true,
                daNopBanGocUuTien: { [Op.ne]: true },
                hanNopBanGocUuTien: { [Op.lte]: aheadDate },
            },
            attributes: ["maDonDangKy", "soDon", "maHoSo", "hanNopBanGocUuTien"],
            raw: true,
        }),
        DonDangKyNhanHieu_KH.findAll({
            where: {
                ...activeDonWhere,
                hanTraLoi: { [Op.lte]: aheadDate },
            },
            attributes: ["maDonDangKy", "soDon", "maHoSo", "hanTraLoi", "trangThaiDon"],
            raw: true,
        }),
        GCN_NH_KH.findAll({
            where: {
                ...activeGcnWhere,
                trangThaiHieuLucKH: "DA_CONG_BO_CHO_PHAN_DOI",
                hanPhanDoi: { [Op.lte]: aheadDate },
            },
            attributes: ["id", "soBang", "soDon", "maHoSo", "hanPhanDoi"],
            raw: true,
        }),
        PhanDoiGCN_NH_KH.findAll({
            where: {
                ketQuaPhanDoi: "DANG_GIAI_QUYET",
                ngayNopPhanBien: { [Op.is]: null },
                hanNopPhanBien: { [Op.lte]: aheadDate },
            },
            attributes: ["id", "idGCN_NH", "soVuViecPhanDoi", "benPhanDoi", "hanNopPhanBien"],
            raw: true,
        }),
        GCN_NH_KH.findAll({
            where: {
                ...activeGcnWhere,
                hanChotNopTuyenThe: { [Op.lte]: aheadDate },
                [Op.or]: [
                    { tinhTrangAffidavit: { [Op.is]: null } },
                    { tinhTrangAffidavit: { [Op.notIn]: ["DA_NOP", "DA_GHI_NHAN"] } },
                ],
            },
            attributes: ["id", "soBang", "soDon", "maHoSo", "ngayMoNopTuyenThe", "hanChotNopTuyenThe", "tinhTrangAffidavit"],
            raw: true,
        }),
        GCN_NH_KH.findAll({
            where: {
                ...activeGcnWhere,
                ngayHetHanBang: { [Op.gte]: today, [Op.lte]: aheadDate },
            },
            attributes: ["id", "soBang", "soDon", "maHoSo", "ngayMoGiaHan", "ngayHetHanBang"],
            raw: true,
        }),
        GCN_NH_KH.findAll({
            where: {
                ...activeGcnWhere,
                ngayHetHanBang: { [Op.lt]: today },
                hanAnHanGiaHan: { [Op.lte]: aheadDate },
            },
            attributes: ["id", "soBang", "soDon", "maHoSo", "ngayHetHanBang", "hanAnHanGiaHan"],
            raw: true,
        }),
    ]);

    const pushAlert = (bucketKey, deadline, meta) => {
        const status = classifyDeadline(deadline, today, aheadDate);
        if (!status) return;
        counts[bucketKey][status] += 1;
        counts[bucketKey].total += 1;
        if (includeItems) {
            items.push({
                loaiCanhBao: bucketKey,
                trangThaiHan: status,
                hanChot: deadline,
                ...meta,
            });
        }
    };

    for (const d of guqDons) {
        pushAlert("banGocGUQ", d.hanNopBanGocGUQ, {
            maDonDangKy: d.maDonDangKy,
            soDon: d.soDon,
            maHoSo: d.maHoSo,
        });
    }
    for (const d of prioDons) {
        pushAlert("banGocUuTien", d.hanNopBanGocUuTien, {
            maDonDangKy: d.maDonDangKy,
            soDon: d.soDon,
            maHoSo: d.maHoSo,
        });
    }
    for (const d of officeActionDons) {
        pushAlert("traLoiTuChoiTamThoi", d.hanTraLoi, {
            maDonDangKy: d.maDonDangKy,
            soDon: d.soDon,
            maHoSo: d.maHoSo,
        });
    }
    for (const g of oppositionWindowGcns) {
        pushAlert("phanDoiSauCapBang", g.hanPhanDoi, {
            idGCN_NH: g.id,
            soBang: g.soBang,
            soDon: g.soDon,
            maHoSo: g.maHoSo,
        });
    }
    for (const p of oppositionDefenseList) {
        pushAlert("phanBienPhanDoi", p.hanNopPhanBien, {
            idPhanDoi: p.id,
            idGCN_NH: p.idGCN_NH,
            soVuViecPhanDoi: p.soVuViecPhanDoi,
            benPhanDoi: p.benPhanDoi,
        });
    }
    for (const g of affidavitGcns) {
        pushAlert("affidavit", g.hanChotNopTuyenThe, {
            idGCN_NH: g.id,
            soBang: g.soBang,
            soDon: g.soDon,
            maHoSo: g.maHoSo,
            ngayMoNopTuyenThe: g.ngayMoNopTuyenThe,
        });
    }
    for (const g of renewalGcns) {
        pushAlert("giaHanVanBang", g.ngayHetHanBang, {
            idGCN_NH: g.id,
            soBang: g.soBang,
            soDon: g.soDon,
            maHoSo: g.maHoSo,
            ngayMoGiaHan: g.ngayMoGiaHan,
        });
    }
    for (const g of graceGcns) {
        pushAlert("anHanGiaHan", g.hanAnHanGiaHan, {
            idGCN_NH: g.id,
            soBang: g.soBang,
            soDon: g.soDon,
            maHoSo: g.maHoSo,
            ngayHetHanBang: g.ngayHetHanBang,
        });
    }

    items.sort((a, b) => String(a.hanChot || "").localeCompare(String(b.hanChot || "")));

    return {
        today,
        daysAhead: safeDays,
        counts,
        items,
    };
};

export const getCambodiaAlertsSummary = async (req, res) => {
    try {
        const daysAhead = req.query?.daysAhead ?? 30;
        const summary = await computeCambodiaAlertsSummary({
            daysAhead: Number(daysAhead) || 30,
            includeItems: true,
        });
        return res.status(200).json(summary);
    } catch (error) {
        console.error("❌ Lỗi getCambodiaAlertsSummary:", error);
        return res.status(500).json({ message: error.message });
    }
};
