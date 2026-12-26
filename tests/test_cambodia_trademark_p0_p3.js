/**
 * Kiểm thử toàn diện Phân hệ Nhãn hiệu & Văn bằng Campuchia (P0 -> P3) + Smoke Test hồi quy VN
 * Chạy: node tests/test_cambodia_trademark_p0_p3.js
 */
import assert from "node:assert/strict";
import { Op } from "sequelize";
import { sequelize } from "../src/config/db.js";
import {
    syncDatabase,
    KhachHangCuoi,
    QuocGia,
    LoaiVuViec,
    LoaiDon,
    HoSo_VuViec,
    NhanHieu,
    SanPham_DichVu,
    DonDangKyNhanHieu_KH,
    DonDK_SPDV_KH,
    TaiLieu_KH,
    LichSuThamDinh_KH,
    LichSuGiaHan_KH,
    GCN_NH,
    GCN_NH_KH,
    Affidavit,
    TaiLieuAffidavit,
    DonGiaHan_NH_KH,
    TaiLieuGH_NH_KH,
    PhanDoiGCN_NH_KH,
    DonCQSH_GCN_KH,
    HopDongLiXang_GCN_KH,
    DonTachNH_KH,
} from "../src/models/index.js";
import { GiayUyQuyen } from "../src/models/GiayUyQuyenModel.js";

import * as camDates from "../src/utils/gcnCamDateHelper.js";
import * as vnDates from "../src/utils/gcnDateHelper.js";

import {
    createApplication_KH,
    updateApplication_KH,
    getAllApplication_KH,
    getApplicationById_KH,
    getFullApplicationDetail_KH,
    tinhHanTraLoi,
} from "../src/controllers/KH/donDangKyNhanHieu_KHController.js";
import { addGiayUyQuyen, updateGiayUyQuyen } from "../src/controllers/giayUyQuyenController.js";
import { addAffidavit, editAffidavit } from "../src/controllers/KH/affidavitController.js";
import { createApplication_GH_KH, updateApplication_GH_KH } from "../src/controllers/KH/giaHanNhanHieu_KHController.js";
import {
    addGCN_NH_Cam,
    createGCNFromApplication_CAM,
    getGCN_NHsCAM,
    getGCN_NH_CAMDetail,
    editGCN_NH_CAM,
    deleteGCN_NH_CAM,
} from "../src/controllers/KH/gcn_nh_KHController.js";
import {
    addPhanDoiGCN_KH,
    updatePhanDoiGCN_KH,
    getPhanDoiGCN_KHList,
} from "../src/controllers/KH/phanDoiGCN_KHController.js";
import {
    addDonCQSH_GCN_KH,
    updateDonCQSH_GCN_KH,
    getDonCQSH_GCN_KHDetail,
} from "../src/controllers/KH/donCQSH_GCN_KHController.js";
import {
    addHopDongLiXang_GCN_KH,
    updateHopDongLiXang_GCN_KH,
    getHopDongLiXang_GCN_KHDetail,
} from "../src/controllers/KH/hopDongLiXang_GCN_KHController.js";
import { getShortListGCN_NH, getShortListGCN_NH_CAM } from "../src/controllers/vanBangController.js";
import { getGCN_NHs } from "../src/controllers/gcn_nhController.js";
import { getDeadlineDashboard } from "../src/controllers/dashboardController.js";
import { tachDonDangKy_KH } from "../src/controllers/NH_VN_TD/donTach_NH_VNController.js";
import {
    runCambodiaDeadlineMaintenance,
    computeCambodiaAlertsSummary,
    getCambodiaAlertsSummary,
} from "../src/services/cambodiaDeadlineCron.js";

const call = async (handler, body = {}, params = {}, query = {}) => {
    let out = { status: 200, body: null };
    const res = {
        status(c) {
            out.status = c;
            return this;
        },
        json(b) {
            out.body = b;
            return this;
        },
    };
    await handler({ body, params, query, user: { maNhanSu: "TEST_CAM", role: "admin" } }, res);
    return out;
};

const cleanup = {
    hoSoMaList: [],
    khIds: [],
    guqIds: [],
    maDonList: [],
    gcnKhIds: [],
    nhanHieuIds: [],
};

async function runUnitDateFormulaTests() {
    // 1. GUQ & Priority original document +1 month (including leap year & month end)
    assert.equal(camDates.computeHanNopBanGocGUQ("2024-01-31"), "2024-02-29");
    assert.equal(camDates.computeHanNopBanGocGUQ("2025-01-31"), "2025-02-28");
    assert.equal(camDates.computeHanNopBanGocUuTien("2025-03-15"), "2025-04-15");

    // 1b. Compulsory doc completion deadline (+2 calendar months, NOT +60 days)
    assert.equal(camDates.computeHanHoanThanhTaiLieuKH("2024-12-31"), "2025-02-28");
    assert.equal(camDates.computeHanHoanThanhTaiLieuKH("2023-12-31"), "2024-02-29");
    assert.equal(camDates.computeHanHoanThanhTaiLieuKH("2025-03-15"), "2025-05-15");
    assert.equal(camDates.computeHanHoanThanhTaiLieuKH(null), null);
    assert.equal(camDates.computeHanHoanThanhTaiLieuKH(""), null);

    // 2. Paris Convention 6-month priority window
    const pValid = camDates.validatePriorityWindow("2025-01-10", "2025-07-10");
    assert.equal(pValid.valid, true);
    assert.equal(pValid.maxNgayNopDon, "2025-07-10");

    const pExpired = camDates.validatePriorityWindow("2025-01-10", "2025-07-11");
    assert.equal(pExpired.valid, false);

    const pBefore = camDates.validatePriorityWindow("2025-05-10", "2025-05-01");
    assert.equal(pBefore.valid, false);

    // 3. Office action deadlines (45/60 days) + 1 extension
    assert.equal(camDates.computeHanTraLoiTuChoiKH("2025-01-01", "HINH_THUC_45_NGAY"), "2025-02-15");
    assert.equal(camDates.computeHanTraLoiTuChoiKH("2025-01-01", "NOI_DUNG_60_NGAY"), "2025-03-02");
    assert.equal(camDates.computeHanGiaHanTuChoiKH("2025-03-02", 60), "2025-05-01");

    // 4. Post-grant opposition (90 days) & defense (45 days)
    assert.equal(camDates.computeHanPhanDoiSauCapBang("2025-01-01"), "2025-04-01");
    assert.equal(camDates.computeHanNopPhanBien("2025-04-01"), "2025-05-16");

    // 5. Affidavit window (+5y / +6y from ngayCapBang or ngayGiaHanGanNhat)
    const affWin1 = camDates.computeAffidavitWindow("2020-02-29");
    assert.equal(affWin1.ngayMoNopTuyenThe, "2025-02-28");
    assert.equal(affWin1.hanChotNopTuyenThe, "2026-02-28");
    assert.equal(affWin1.hanNopTuyenThe, "2026-02-28");

    assert.equal(
        camDates.resolveAffidavitStatus({
            ngayMoNopTuyenThe: "2025-02-28",
            hanChotNopTuyenThe: "2026-02-28",
            latestAffidavit: null,
            today: "2025-02-27",
        }),
        "CHUA_DEN_HAN"
    );
    assert.equal(
        camDates.resolveAffidavitStatus({
            ngayMoNopTuyenThe: "2025-02-28",
            hanChotNopTuyenThe: "2026-02-28",
            latestAffidavit: null,
            today: "2025-03-01",
        }),
        "TRONG_HAN_NOP"
    );
    assert.equal(
        camDates.resolveAffidavitStatus({
            ngayMoNopTuyenThe: "2025-02-28",
            hanChotNopTuyenThe: "2026-02-28",
            latestAffidavit: null,
            today: "2026-03-01",
        }),
        "QUA_HAN"
    );

    // 6. Renewal window & grace period
    const renWin = camDates.computeRenewalWindowKH({ ngayNopDon: "2020-06-15" });
    assert.equal(renWin.ngayHetHanBang, "2030-06-15");
    assert.equal(renWin.ngayMoGiaHan, "2029-12-15");
    assert.equal(renWin.hanAnHanGiaHan, "2030-12-15");
    assert.equal(renWin.ngayHetHanMoi, "2040-06-15");

    const grace = camDates.computeGracePeriodKH("2026-01-31");
    assert.equal(grace.ngayMoAnHan, "2026-02-01");
    assert.equal(grace.hanAnHanGiaHan, "2026-07-31");

    assert.deepEqual(camDates.isLateRenewal("2026-02-01", "2026-01-31"), {
        isLate: true,
        expiredBeyondGrace: false,
        ngayMoAnHan: "2026-02-01",
        hanAnHanGiaHan: "2026-07-31",
    });
    assert.equal(camDates.isLateRenewal("2026-08-01", "2026-01-31").expiredBeyondGrace, true);

    // 7. Đã gỡ logic tự tính hạn POA +10 năm của Campuchia
    assert.equal(typeof camDates.computeGeneralPOAKHExpiry, "undefined", "Không còn helper computeGeneralPOAKHExpiry");

    // 8. Paper vs e-cert default rule (mandatory e-cert from 2025-09-30)
    assert.equal(camDates.resolveLaVanBangDienTuKH(undefined, "2025-09-29"), false);
    assert.equal(camDates.resolveLaVanBangDienTuKH(undefined, "2025-09-30"), true);
    assert.equal(camDates.resolveLaVanBangDienTuKH(undefined, null), false);
    assert.equal(camDates.resolveLaVanBangDienTuKH(false, "2026-01-01"), false);
    assert.equal(camDates.resolveLaVanBangDienTuKH(true, "2020-01-01"), true);
    assert.equal(camDates.resolveLaVanBangDienTuKH(undefined, "2026-01-01", false), false);

    console.log("✅ Unit test: 9 công thức thời hạn & hình thức văn bằng Campuchia + năm nhuận/cuối tháng ĐẠT");
}

async function main() {
    await sequelize.authenticate();
    await syncDatabase();

    await runUnitDateFormulaTests();

    const stamp = Date.now();
    const spdv = await SanPham_DichVu.findOne();
    const loaiVV = await LoaiVuViec.findOne();
    const loaiDon = await LoaiDon.findOne();
    const quocGiaList = await QuocGia.findAll();
    assert.ok(spdv && loaiVV && loaiDon && quocGiaList.length >= 1, "Thiếu dữ liệu danh mục cơ bản trong DB");

    const qgForeign = quocGiaList.find((q) => String(q.maQuocGia).toUpperCase() !== "KH") || quocGiaList[0];
    const qgKH = quocGiaList.find((q) => String(q.maQuocGia).toUpperCase() === "KH");

    try {
        // Tạo 2 khách hàng test: 1 nước ngoài, 1 khách hàng nhận chuyển nhượng
        const khForeign = await KhachHangCuoi.create({
            maKhachHang: `TEST_KH_FG_${stamp}`,
            tenKhachHang: `Foreign Owner ${stamp}`,
            maQuocGia: qgForeign.maQuocGia,
        });
        cleanup.khIds.push(khForeign.id);

        const khAssignee = await KhachHangCuoi.create({
            maKhachHang: `TEST_KH_AS_${stamp}`,
            tenKhachHang: `Assignee Owner ${stamp}`,
            maQuocGia: qgKH ? qgKH.maQuocGia : qgForeign.maQuocGia,
        });
        cleanup.khIds.push(khAssignee.id);

        const hsMa = `HS_CAM_TEST_${stamp}`;
        await HoSo_VuViec.create({
            maHoSoVuViec: hsMa,
            maKhachHang: khForeign.maKhachHang,
            maLoaiVuViec: loaiVV.maLoaiVuViec,
            maLoaiDon: loaiDon.maLoaiDon,
            maQuocGiaVuViec: qgKH ? qgKH.maQuocGia : qgForeign.maQuocGia,
            trangThaiVuViec: "1",
        });
        cleanup.hoSoMaList.push(hsMa);

        // =========================================================================
        // 1. KIỂM TRA QUY TRÌNH THỰC TẾ ĐƠN ĐK KH + GUQ (KHÔNG ÉP +10 NĂM)
        // =========================================================================
        // 1a. GUQ chung KH bỏ trống ngayHetHan -> giữ null (không tự ép +10 năm); truyền tay -> lưu đúng; GUQ VN giữ nguyên
        let r = await call(addGiayUyQuyen, {
            soGUQ: `GUQ-KH-${stamp}`,
            idKhachHang: khForeign.id,
            maQuocGia: "KH",
            loaiGUQ: 1,
            ngayUyQuyen: "2024-03-01",
        });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        const guqKhId = r.body.id;
        cleanup.guqIds.push(guqKhId);
        assert.equal(r.body.ngayHetHan ?? null, null, "GUQ chung KH không được tự ép +10 năm");

        r = await call(updateGiayUyQuyen, {
            id: guqKhId,
            maQuocGia: "KH",
            loaiGUQ: 1,
            ngayUyQuyen: "2024-06-15",
            ngayHetHan: "",
        });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal(r.body.giayUyQuyen.ngayHetHan ?? null, null, "updateGiayUyQuyen KH bỏ trống ngayHetHan phải giữ null");

        r = await call(addGiayUyQuyen, {
            soGUQ: `GUQ-KH-EXP-${stamp}`,
            idKhachHang: khForeign.id,
            maQuocGia: "KH",
            loaiGUQ: 1,
            ngayUyQuyen: "2024-03-01",
            ngayHetHan: "2026-03-01",
        });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        cleanup.guqIds.push(r.body.id);
        assert.equal(r.body.ngayHetHan, "2026-03-01", "GUQ KH phải lưu đúng ngày hết hạn do nhân viên nhập");

        r = await call(addGiayUyQuyen, {
            soGUQ: `GUQ-VN-${stamp}`,
            idKhachHang: khForeign.id,
            maQuocGia: "VN",
            loaiGUQ: 1,
            ngayUyQuyen: "2024-03-01",
        });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        cleanup.guqIds.push(r.body.id);
        assert.equal(r.body.ngayHetHan ?? null, null, "GUQ VN tuyệt đối không được tự tính 10 năm");

        // 1b & 1c. KHÔNG còn chặn cứng INVALID_MARK_TYPE & LOCAL_AGENT_REQUIRED
        r = await call(createApplication_KH, {
            maHoSo: `${hsMa}_NO_AGENT`,
            soDon: `KH-NO-AGENT-${stamp}`,
            idKhachHang: khForeign.id,
            nhanHieu: { tenNhanHieu: `NH NoAgent ${stamp}` },
        });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        cleanup.maDonList.push(r.body.don.maDonDangKy);
        cleanup.nhanHieuIds.push(r.body.don.maNhanHieu);

        // Chặn trùng maHoSoVuViec trong createApplication_KH trả HTTP 400 tiếng Việt
        r = await call(createApplication_KH, {
            maHoSo: `${hsMa}_NO_AGENT`,
            soDon: `KH-DUP-HS-${stamp}`,
            idKhachHang: khForeign.id,
            nhanHieu: { tenNhanHieu: `NH DupHS ${stamp}` },
        });
        assert.equal(r.status, 400, JSON.stringify(r.body));
        assert.ok(r.body.message.includes("đã tồn tại trong hệ thống"), JSON.stringify(r.body));

        // 1d. Giữ lại kiểm tra quá hạn quyền ưu tiên 6 tháng (PRIORITY_EXPIRED)
        r = await call(createApplication_KH, {
            maHoSo: `${hsMa}_PRIO_EXP`,
            soDon: `KH-PRIO-EXP-${stamp}`,
            idKhachHang: khForeign.id,
            coQuyenUuTien: true,
            ngayUuTien: "2024-01-01",
            ngayNopDon: "2024-08-01",
            nhanHieu: { tenNhanHieu: `NH Test ${stamp}` },
        });
        assert.equal(r.status, 400);
        assert.equal(r.body.code, "PRIORITY_EXPIRED");

        // 1e. Chặn tiêu đề nhóm Nice chung chung (GENERIC_CLASS_HEADING_NOT_ALLOWED)
        r = await call(createApplication_KH, {
            maHoSo: `${hsMa}_GEN_NICE`,
            soDon: `KH-GEN-NICE-${stamp}`,
            idKhachHang: khForeign.id,
            spdvDetails: [{ maSPDV: spdv.maSPDV, danhMucChiTietSPDV: spdv.tenSPDV }],
            nhanHieu: { tenNhanHieu: `NH Test ${stamp}` },
        });
        assert.equal(r.status, 400);
        assert.equal(r.body.code, "GENERIC_CLASS_HEADING_NOT_ALLOWED");

        // 1f. Validate soNgayGiaHan không hợp lệ (INVALID_EXTENSION_DAYS)
        r = await call(createApplication_KH, {
            maHoSo: `${hsMa}_INV_EXT`,
            soDon: `KH-INV-EXT-${stamp}`,
            idKhachHang: khForeign.id,
            nhanHieu: { tenNhanHieu: `NH Test ${stamp}` },
            lichSuThamDinh: [
                {
                    lanThamDinh: 1,
                    ngayNhanThongBaoTuChoiTD: "2025-01-01",
                    loaiThongBao: "NOI_DUNG_60_NGAY",
                    giaHanList: [{ lanGiaHan: 1, ngayYeuCauGiaHan: "2025-02-01", soNgayGiaHan: 0 }],
                },
            ],
        });
        assert.equal(r.status, 400);
        assert.equal(r.body.code, "INVALID_EXTENSION_DAYS");

        // 1f-b. Cho phép gia hạn liên tiếp 3 lần (ưu tiên ngayCapGiaHan + soNgayGiaHan, fallback nối tiếp) & xóa sạch gia hạn không lỗi FK
        r = await call(createApplication_KH, {
            maHoSo: `${hsMa}_MULTI_EXT`,
            soDon: `KH-MULTI-EXT-${stamp}`,
            idKhachHang: khForeign.id,
            trangThaiDon: "Thông báo từ chối tạm thời / Yêu cầu sửa đổi",
            trangThaiHoSoKH: "THONG_BAO_TU_CHOI_TAM_THOI",
            trangThaiVuViec: "1",
            nhanHieu: { tenNhanHieu: `NH MultiExt ${stamp}` },
            lichSuThamDinh: [
                {
                    lanThamDinh: 1,
                    ngayNhanThongBaoTuChoiTD: "2025-01-01",
                    loaiThongBao: "NOI_DUNG_60_NGAY",
                    giaHanList: [
                        // Lần 1 có ngayCapGiaHan: 2025-03-10 + 60 = 2025-05-09
                        { ngayYeuCauGiaHan: "2025-02-20", ngayCapGiaHan: "2025-03-10", soNgayGiaHan: 60 },
                        // Lần 2 không có ngayCapGiaHan: nối tiếp 2025-05-09 + 60 = 2025-07-08
                        { ngayYeuCauGiaHan: "2025-05-01", soNgayGiaHan: 60 },
                        // Lần 3 có ngayCapGiaHan: 2025-07-15 + 30 = 2025-08-14
                        { ngayYeuCauGiaHan: "2025-07-01", ngayCapGiaHan: "2025-07-15", soNgayGiaHan: 30 },
                    ],
                },
            ],
        });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        const donMultiExt = r.body.don;
        cleanup.maDonList.push(donMultiExt.maDonDangKy);
        cleanup.nhanHieuIds.push(donMultiExt.maNhanHieu);

        assert.equal(donMultiExt.hanTraLoi, "2025-08-14", "tinhHanTraLoi phải trả đúng hạn lần gia hạn thứ 3");
        assert.equal(await tinhHanTraLoi(donMultiExt), "2025-08-14");

        const multiDetail = await call(getApplicationById_KH, { maDonDangKy: donMultiExt.maDonDangKy });
        assert.equal(multiDetail.status, 200);
        const ghSaved = multiDetail.body.lichSuThamDinh[0].giaHanList;
        assert.equal(ghSaved.length, 3);
        assert.deepEqual(ghSaved.map((g) => g.lanGiaHan), [1, 2, 3]);
        assert.deepEqual(ghSaved.map((g) => g.soNgayGiaHan), [60, 60, 30]);
        assert.deepEqual(ghSaved.map((g) => g.hanTraLoiGiaHan), ["2025-05-09", "2025-07-08", "2025-08-14"]);
        assert.equal(multiDetail.body.laVanBangDienTu, false, "Đơn chưa có GCN phải trả laVanBangDienTu: false");

        // Xóa sạch toàn bộ gia hạn -> không lỗi FK, hanTraLoi quay về hạn gốc 2025-03-02
        r = await call(updateApplication_KH, {
            maDonDangKy: donMultiExt.maDonDangKy,
            lichSuThamDinh: [
                {
                    lanThamDinh: 1,
                    ngayNhanThongBaoTuChoiTD: "2025-01-01",
                    loaiThongBao: "NOI_DUNG_60_NGAY",
                    giaHanList: [],
                },
            ],
        });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal(r.body.data.hanTraLoi, "2025-03-02", "Sau khi xóa hết gia hạn, hanTraLoi phải quay về hạn gốc");
        assert.equal(await LichSuGiaHan_KH.count({ where: { maDonDangKy: donMultiExt.maDonDangKy } }), 0);

        // Phục hồi trạng thái khi gia hạn tiếp vượt qua hôm nay trên đơn HET_HIEU_LUC_TU_BO
        const futureDate = camDates.todayKH().replace(/^\d{4}/, (y) => String(Number(y) + 1));
        await DonDangKyNhanHieu_KH.update(
            { trangThaiHoSoKH: "HET_HIEU_LUC_TU_BO" },
            { where: { maDonDangKy: donMultiExt.maDonDangKy } }
        );
        r = await call(updateApplication_KH, {
            maDonDangKy: donMultiExt.maDonDangKy,
            lichSuThamDinh: [
                {
                    lanThamDinh: 1,
                    ngayNhanThongBaoTuChoiTD: "2025-01-01",
                    loaiThongBao: "NOI_DUNG_60_NGAY",
                    daHetHanTuBo: true,
                    giaHanList: [{ ngayYeuCauGiaHan: camDates.todayKH(), soNgayGiaHan: 30, hanTraLoiGiaHan: futureDate }],
                },
            ],
        });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal(r.body.data.trangThaiHoSoKH, "THONG_BAO_TU_CHOI_TAM_THOI");
        const recoveredLS = await LichSuThamDinh_KH.findOne({ where: { maDonDangKy: donMultiExt.maDonDangKy } });
        assert.equal(Boolean(recoveredLS.daHetHanTuBo), false);

        // 1f-c. Quá hạn TB từ chối với trạng thái viết khác hoa/thường & sắp xếp NULLS LAST + filter + chống SQLi
        r = await call(createApplication_KH, {
            laDonTiepNhan: true,
            soDon: `KH-OVERDUE-${stamp}`,
            kenhNopDon: "MADRID",
            trangThaiDon: "Đang thẩm định (Hình thức & Nội dung)",
            trangThaiHoSoKH: "DANG_THAM_DINH",
            trangThaiVuViec: "1",
            nhanHieu: { tenNhanHieu: `NH Overdue ${stamp}` },
            lichSuThamDinh: [
                {
                    lanThamDinh: 1,
                    ngayNhanThongBaoTuChoiTD: "2020-01-01",
                    loaiThongBao: "NOI_DUNG_60_NGAY",
                },
            ],
        });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        const donOverdue = r.body.don;
        cleanup.maDonList.push(donOverdue.maDonDangKy);
        cleanup.nhanHieuIds.push(donOverdue.maNhanHieu);
        assert.equal(donOverdue.hanTraLoi, "2020-03-01", "Không phụ thuộc chữ hoa/thường trạng thái đơn");
        assert.equal(donOverdue.hanXuLy, null, "Đang chờ trả lời TB từ chối thì hanXuLy phải null");

        const listSortRes = await call(getAllApplication_KH, {
            searchText: `KH-OVERDUE-${stamp}`,
            fields: ["maDonDangKy", "soDon", "hanTraLoi", "trangThaiHoSoKH", "kenhNopDon"],
            filterCondition: { sortByHanTraLoi: true },
            pageIndex: 1,
            pageSize: 10,
        });
        assert.equal(listSortRes.status, 200, JSON.stringify(listSortRes.body));
        assert.equal(listSortRes.body.data[0].maDonDangKy, donOverdue.maDonDangKy);

        // Kiểm tra sắp xếp NULLS LAST trên tập chứa cả đơn quá hạn lẫn đơn hanTraLoi = NULL
        const listNullsLastRes = await call(getAllApplication_KH, {
            searchText: String(stamp),
            fields: ["maDonDangKy", "hanTraLoi", "trangThaiHoSoKH", "kenhNopDon"],
            filterCondition: { sortByHanTraLoi: true },
            pageIndex: 1,
            pageSize: 20,
        });
        assert.equal(listNullsLastRes.status, 200, JSON.stringify(listNullsLastRes.body));
        const firstNonNullIdx = listNullsLastRes.body.data.findIndex((x) => x.maDonDangKy === donOverdue.maDonDangKy);
        assert.equal(firstNonNullIdx, 0, "Đơn quá hạn TB từ chối phải nổi lên đầu danh sách trước các dòng NULL");

        // Filter trangThaiHoSoKH & kenhNopDon
        const listFilterRes = await call(getAllApplication_KH, {
            trangThaiHoSoKH: "DANG_THAM_DINH",
            kenhNopDon: "MADRID",
            searchText: String(stamp),
            fields: ["maDonDangKy", "trangThaiHoSoKH", "kenhNopDon"],
            pageIndex: 1,
            pageSize: 10,
        });
        assert.equal(listFilterRes.status, 200, JSON.stringify(listFilterRes.body));
        assert.equal(listFilterRes.body.data.length, 1);
        assert.equal(listFilterRes.body.data[0].maDonDangKy, donOverdue.maDonDangKy);

        // Chống SQL Injection trong searchText
        const sqliRes = await call(getAllApplication_KH, {
            searchText: "1' OR '1'='1",
            pageIndex: 1,
            pageSize: 5,
        });
        assert.ok([200, 404].includes(sqliRes.status), "searchText chứa nháy đơn không được gây lỗi SQL 500");

        // 1g. Tạo đơn KH hợp lệ với spdvDetails, bản quét GUQ (KHÔNG tự tính hạn +1 tháng), quyền ưu tiên & 1 lần gia hạn từ chối
        r = await call(createApplication_KH, {
            maHoSo: hsMa,
            soDon: `KH-VALID-${stamp}`,
            idKhachHang: khForeign.id,
            daiDienSHTT: "IPAC Cambodia",
            ngayNopDon: "2020-05-10",
            trangThaiDon: "Thẩm định nội dung",
            trangThaiVuViec: "1",
            trangThaiBanGocGUQ: "DA_NOP_BAN_QUET",
            coQuyenUuTien: true,
            soDonUuTien: "VN-PRIO-01",
            ngayUuTien: "2020-01-10",
            maQuocGiaUuTien: "VN",
            daNopBanGocUuTien: false,
            tuyenBoLoaiTruBaoHo: "Không bảo hộ riêng chữ COFFEE",
            spdvDetails: [{ maSPDV: spdv.maSPDV, danhMucChiTietSPDV: "Roasted coffee beans; coffee-based beverages" }],
            taiLieus: [{ tenTaiLieu: "POA", trangThai: "Đã nộp", loaiBanNop: "DA_NOP_BAN_QUET", daCongChung: true }],
            nhanHieu: { tenNhanHieu: `NH Valid KH ${stamp}` },
            lichSuThamDinh: [
                {
                    lanThamDinh: 1,
                    ngayNhanThongBaoTuChoiTD: "2025-01-01",
                    loaiThongBao: "NOI_DUNG_60_NGAY",
                    giaHanList: [{ lanGiaHan: 1, ngayYeuCauGiaHan: "2025-02-20" }],
                },
            ],
        });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        const donKH = r.body.don;
        cleanup.maDonList.push(donKH.maDonDangKy);
        cleanup.nhanHieuIds.push(donKH.maNhanHieu);

        assert.equal(donKH.hanNopBanGocGUQ ?? null, null, "Không tự sinh hạn bản gốc GUQ +1 tháng");
        assert.equal(donKH.hanNopBanGocUuTien ?? null, null, "Không tự sinh hạn bản gốc ưu tiên +1 tháng");
        assert.equal(donKH.soLuongNhomNice, 1);
        assert.equal(donKH.hanTraLoi, "2025-05-01", "tinhHanTraLoi phải lấy từ LichSuGiaHan_KH.hanTraLoiGiaHan");

        const hanCheck = await tinhHanTraLoi(donKH);
        assert.equal(hanCheck, "2025-05-01");

        const detailDon = await call(getFullApplicationDetail_KH, { maDonDangKy: donKH.maDonDangKy });
        assert.equal(detailDon.status, 200);
        assert.equal(detailDon.body.spdvDetails.length, 1);
        assert.equal(detailDon.body.spdvDetails[0].tenSPDV, spdv.tenSPDV, "spdvDetails phải kèm tenSPDV");
        assert.equal(detailDon.body.spdvDetails[0].danhMucChiTietSPDV, "Roasted coffee beans; coffee-based beverages");
        assert.equal(detailDon.body.lichSuThamDinh[0].giaHanList.length, 1);
        assert.equal(donKH.ngayHoanThanhHoSoTaiLieu_DuKien, "2020-07-10", "Đơn ĐK KH phải tự tính hạn hoàn thành tài liệu +2 tháng");

        // 1g-b. Tương thích ngược spdvDetails[].danhSachChiTiet & không chặn 400 khi để trống ở DA_NOP_DON
        r = await call(createApplication_KH, {
            maHoSo: `${hsMa}_SPDV_COMPAT`,
            soDon: `KH-SPDV-COMPAT-${stamp}`,
            idKhachHang: khForeign.id,
            trangThaiHoSoKH: "DA_NOP_DON",
            soBang: `KH-PAPER-${stamp}`,
            ngayCapBang: "2024-06-15",
            ngayNopDon: "2023-06-15",
            laVanBangDienTu: false,
            soCongBao: `CB-PAPER-${stamp}`,
            ngayCongBo: "2024-07-01",
            spdvDetails: [{ maSPDV: spdv.maSPDV, danhSachChiTiet: "Packaged instant noodles" }],
            nhanHieu: { tenNhanHieu: `NH Paper SPDV ${stamp}` },
        });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        const donPaper = r.body.don;
        cleanup.maDonList.push(donPaper.maDonDangKy);
        cleanup.nhanHieuIds.push(donPaper.maNhanHieu);
        assert.ok(donPaper.idGCN_NH, "Tạo đơn kèm soBang phải tạo GCN_NH_KH");
        cleanup.gcnKhIds.push(donPaper.idGCN_NH);

        const paperGcn = await GCN_NH_KH.findByPk(donPaper.idGCN_NH);
        assert.equal(Boolean(paperGcn.laVanBangDienTu), false, "ngayCapBang < 2025-09-30 & client truyền false phải lưu false");
        assert.equal(paperGcn.dsNhomSPDV, spdv.maSPDV);
        assert.equal(paperGcn.chiTietNhomSPDV, `Nhóm ${spdv.maSPDV}: Packaged instant noodles`);
        assert.equal(paperGcn.ngayMoNopTuyenThe, "2029-06-15");
        assert.equal(paperGcn.hanChotNopTuyenThe, "2030-06-15");
        assert.equal(paperGcn.soCongBao, `CB-PAPER-${stamp}`);

        // Kiểm tra getApplicationById_KH & getFullApplicationDetail_KH trả phẳng metadata GCN (không kéo anhBang)
        const paperDetailById = await call(getApplicationById_KH, { maDonDangKy: donPaper.maDonDangKy });
        assert.equal(paperDetailById.status, 200);
        assert.equal(paperDetailById.body.laVanBangDienTu, false);
        assert.equal(paperDetailById.body.ngayMoNopTuyenThe, "2029-06-15");
        assert.equal(paperDetailById.body.hanChotNopTuyenThe, "2030-06-15");
        assert.equal(paperDetailById.body.soCongBao, `CB-PAPER-${stamp}`);
        assert.equal("anhBang" in paperDetailById.body, false, "Không được select anhBang base64 vào chi tiết đơn");
        assert.equal(paperDetailById.body.spdvDetails[0].tenSPDV, spdv.tenSPDV);
        assert.equal(paperDetailById.body.spdvDetails[0].danhMucChiTietSPDV, "Packaged instant noodles");

        const paperFullDetail = await call(getFullApplicationDetail_KH, { maDonDangKy: donPaper.maDonDangKy });
        assert.equal(paperFullDetail.status, 200);
        assert.equal(paperFullDetail.body.laVanBangDienTu, false);
        assert.equal(paperFullDetail.body.ngayMoNopTuyenThe, "2029-06-15");
        assert.equal(paperFullDetail.body.hanChotNopTuyenThe, "2030-06-15");
        assert.equal("anhBang" in paperFullDetail.body, false);

        // Kiểm tra getAllApplication_KH batch trả hanNopTuyenThe / ngayMoNopTuyenThe / laVanBangDienTu
        const paperListRes = await call(getAllApplication_KH, {
            searchText: `KH-SPDV-COMPAT-${stamp}`,
            fields: ["maDonDangKy", "ngayMoNopTuyenThe", "hanChotNopTuyenThe", "hanNopTuyenThe", "laVanBangDienTu"],
            pageIndex: 1,
            pageSize: 5,
        });
        assert.equal(paperListRes.status, 200);
        assert.equal(paperListRes.body.data[0].ngayMoNopTuyenThe, "2029-06-15");
        assert.equal(paperListRes.body.data[0].hanChotNopTuyenThe, "2030-06-15");
        assert.equal(paperListRes.body.data[0].hanNopTuyenThe, "2030-06-15");
        assert.equal(paperListRes.body.data[0].laVanBangDienTu, false);

        // Đổi ngayCapBang khi CHƯA từng gia hạn -> tự tính lại mốc Affidavit
        r = await call(updateApplication_KH, {
            maDonDangKy: donPaper.maDonDangKy,
            soBang: `KH-PAPER-${stamp}`,
            ngayCapBang: "2024-08-20",
            laVanBangDienTu: false,
            spdvDetails: [{ maSPDV: spdv.maSPDV, danhMucChiTietSPDV: "Dried rice noodles" }],
        });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const paperGcnRecomputed = await GCN_NH_KH.findByPk(donPaper.idGCN_NH);
        assert.equal(paperGcnRecomputed.ngayMoNopTuyenThe, "2029-08-20");
        assert.equal(paperGcnRecomputed.hanChotNopTuyenThe, "2030-08-20");
        assert.equal(paperGcnRecomputed.chiTietNhomSPDV, `Nhóm ${spdv.maSPDV}: Dried rice noodles`);

        // Khi ĐÃ có ngayGiaHanGanNhat -> KHÔNG được ghi đè ngược về ngayCapBang
        await paperGcnRecomputed.update({
            ngayGiaHanGanNhat: "2034-01-10",
            ngayMoNopTuyenThe: "2039-01-10",
            hanChotNopTuyenThe: "2040-01-10",
            hanNopTuyenThe: "2040-01-10",
        });
        r = await call(updateApplication_KH, {
            maDonDangKy: donPaper.maDonDangKy,
            soBang: `KH-PAPER-${stamp}`,
            ngayCapBang: "2024-09-01",
            laVanBangDienTu: false,
        });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const paperGcnProtected = await GCN_NH_KH.findByPk(donPaper.idGCN_NH);
        assert.equal(paperGcnProtected.ngayMoNopTuyenThe, "2039-01-10", "Không được ghi đè Affidavit khi đã có ngayGiaHanGanNhat");
        assert.equal(paperGcnProtected.hanChotNopTuyenThe, "2040-01-10");

        // Không chặn 400 khi để trống danhMucChiTietSPDV ở trạng thái DA_NOP_DON
        r = await call(createApplication_KH, {
            maHoSo: `${hsMa}_SPDV_EMPTY`,
            soDon: `KH-SPDV-EMPTY-${stamp}`,
            idKhachHang: khForeign.id,
            trangThaiHoSoKH: "DA_NOP_DON",
            spdvDetails: [{ maSPDV: spdv.maSPDV, danhMucChiTietSPDV: "" }],
            nhanHieu: { tenNhanHieu: `NH Empty SPDV ${stamp}` },
        });
        assert.equal(r.status, 201, "Để trống danhMucChiTietSPDV ở DA_NOP_DON phải lưu được, không chặn 400");
        cleanup.maDonList.push(r.body.don.maDonDangKy);
        cleanup.nhanHieuIds.push(r.body.don.maNhanHieu);

        // Kiểm tra addGCN_NH_Cam mặc định bản giấy cho ngayCapBang < 2025-09-30 & quyetDinhSo tùy chọn
        r = await call(addGCN_NH_Cam, {
            soBang: `KH-ADD-PAPER-${stamp}`,
            ngayCapBang: "2024-01-10",
            ngayNopDon: "2023-01-10",
        });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        const addedPaperGcnId = r.body.data.id;
        cleanup.gcnKhIds.push(addedPaperGcnId);
        assert.equal(Boolean(r.body.data.laVanBangDienTu), false);
        assert.equal(r.body.data.quyetDinhSo, null, "Không gửi quyetDinhSo khi thêm mới GCN KH phải lưu null");

        // editGCN_NH_CAM: lưu giá trị cũ nếu không gửi quyetDinhSo; chuẩn hóa "" -> null
        r = await call(editGCN_NH_CAM, { id: addedPaperGcnId, quyetDinhSo: `QD-OLD-${stamp}` });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal(r.body.data.quyetDinhSo, `QD-OLD-${stamp}`);

        r = await call(editGCN_NH_CAM, { id: addedPaperGcnId, ghiChu: "Không gửi quyetDinhSo" });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal(r.body.data.quyetDinhSo, `QD-OLD-${stamp}`, "Không truyền quyetDinhSo phải giữ nguyên giá trị cũ");

        r = await call(editGCN_NH_CAM, { id: addedPaperGcnId, quyetDinhSo: "   " });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal(r.body.data.quyetDinhSo, null, "Gửi quyetDinhSo rỗng phải chuẩn hóa thành null");

        // Kiểm tra chống lỗi NOT NULL cho kenhNopDon (thiếu / null / "") & alias ngayKQThamDinhND_DuKien
        r = await call(createApplication_KH, {
            maHoSo: `${hsMa}_KENH_NULL`,
            soDon: `KH-KENH-NULL-${stamp}`,
            idKhachHang: khForeign.id,
            kenhNopDon: null,
            ngayNopDon: "2026-01-10",
            ngayKQThamDinhND_DuKien: "2026-10-10",
            nhanHieu: { tenNhanHieu: `NH KenhNull ${stamp}` },
        });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        const donKenhNull = r.body.don;
        cleanup.maDonList.push(donKenhNull.maDonDangKy);
        cleanup.nhanHieuIds.push(donKenhNull.maNhanHieu);
        assert.equal(donKenhNull.kenhNopDon, "QUOC_GIA", "kenhNopDon: null phải fallback QUOC_GIA");
        assert.equal(donKenhNull.ngayKQThamDinh_DuKien, "2026-10-10", "Phải hỗ trợ alias ngayKQThamDinhND_DuKien");

        // Cập nhật với kenhNopDon: "" và gửi cả 2 key (ưu tiên ngayKQThamDinh_DuKien)
        r = await call(updateApplication_KH, {
            maDonDangKy: donKenhNull.maDonDangKy,
            kenhNopDon: "",
            ngayKQThamDinh_DuKien: "2026-11-20",
            ngayKQThamDinhND_DuKien: "2026-12-30",
        });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal(r.body.data.kenhNopDon, "QUOC_GIA", "updateApplication_KH không được ghi rỗng vào kenhNopDon");
        assert.equal(r.body.data.ngayKQThamDinh_DuKien, "2026-11-20", "Phải ưu tiên ngayKQThamDinh_DuKien khi gửi cả 2");

        // Xóa ngayKQThamDinh_DuKien về null -> không tự cộng +3/+9 tháng
        r = await call(updateApplication_KH, {
            maDonDangKy: donKenhNull.maDonDangKy,
            ngayHoanThanhHoSoTaiLieu: "2026-02-01",
            ngayKQThamDinh_DuKien: "",
        });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal(r.body.data.ngayKQThamDinh_DuKien, null);
        assert.equal(r.body.data.hanXuLy, null);

        // 1h. Kiểm tra createApplication_KH, updateApplication_KH và tachDonDangKy_KH với quy tắc +2 tháng & đồng bộ hanXuLy
        r = await call(createApplication_KH, {
            laDonTiepNhan: true,
            soDon: `KH-DOC2M-${stamp}`,
            ngayNopDon: "2025-03-15",
            trangThaiDon: "Hoàn thành hồ sơ tài liệu",
            trangThaiHoSoKH: "DA_NOP_DON",
            trangThaiVuViec: "1",
            nhanHieu: { tenNhanHieu: `NH Doc2M ${stamp}` },
        });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        const donDoc2M = r.body.don;
        cleanup.maDonList.push(donDoc2M.maDonDangKy);
        cleanup.nhanHieuIds.push(donDoc2M.maNhanHieu);
        assert.equal(donDoc2M.ngayHoanThanhHoSoTaiLieu_DuKien, "2025-05-15");
        assert.equal(donDoc2M.hanXuLy, "2025-05-15");

        r = await call(updateApplication_KH, {
            maDonDangKy: donDoc2M.maDonDangKy,
            ngayNopDon: "2023-12-31",
            trangThaiDon: "Đã nộp đơn",
        });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal(r.body.data.ngayHoanThanhHoSoTaiLieu_DuKien, "2024-02-29");
        assert.equal(r.body.data.hanXuLy, "2024-02-29");

        // Kiểm tra quy tắc tinhHanXuLy: đã hoàn thành tài liệu + có ngayKQThamDinh_DuKien -> lấy soft deadline; xóa null -> null
        r = await call(updateApplication_KH, {
            maDonDangKy: donDoc2M.maDonDangKy,
            ngayHoanThanhHoSoTaiLieu: "2024-02-15",
            ngayKQThamDinh_DuKien: "2024-09-15",
        });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal(r.body.data.hanXuLy, "2024-09-15");

        r = await call(updateApplication_KH, {
            maDonDangKy: donDoc2M.maDonDangKy,
            ngayKQThamDinh_DuKien: null,
        });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal(r.body.data.ngayKQThamDinh_DuKien, null);
        assert.equal(r.body.data.hanXuLy, null);

        r = await call(tachDonDangKy_KH, {
            maDonDangKyCu: donKH.maDonDangKy,
            listDonTach: [
                {
                    soDon: `KH-TD-2M-${stamp}`,
                    nhomSPDV: spdv.maSPDV,
                    ngayNopDon: "2024-12-31",
                    trangThaiDon: "Hoàn thành hồ sơ tài liệu",
                },
            ],
        });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        const splitDonKH = r.body.danhSachDonMoi?.[0];
        assert.ok(splitDonKH?.maDonDangKy);
        cleanup.maDonList.push(splitDonKH.maDonDangKy);
        assert.equal(splitDonKH.ngayHoanThanhHoSoTaiLieu_DuKien, "2025-02-28", "Đơn tách KH phải tự tính hạn hoàn thành tài liệu +2 tháng");
        assert.equal(splitDonKH.hanXuLy, "2025-02-28");

        console.log("✅ P0 & P2 Đơn ĐK KH: validate pháp lý, GUQ 10 năm, spdvDetails, tinhHanTraLoi, deadline tài liệu +2 tháng ĐẠT");

        // =========================================================================
        // 2. VĂN BẰNG ĐIỆN TỬ KH + 1-1 CHECK + AFFIDAVIT + GIA HẠN KH
        // =========================================================================
        r = await call(createGCNFromApplication_CAM, {
            maDonDangKy: donKH.maDonDangKy,
            soBang: `KH-REG-${stamp}`,
            ngayCapBang: "2016-01-15",
            ngayCongBo: "2026-11-20",
            soCongBao: `CB-${stamp}`,
            laVanBangDienTu: true,
            fileVanBangDienTu: "ecert-kh.pdf",
            maXacThucDienTu: `QR-${stamp}`,
        });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        const gcnKH = r.body.data;
        cleanup.gcnKhIds.push(gcnKH.id);

        assert.equal(Boolean(gcnKH.laVanBangDienTu), true);
        assert.equal(gcnKH.ngayMoNopTuyenThe, "2021-01-15");
        assert.equal(gcnKH.hanChotNopTuyenThe, "2022-01-15");
        assert.equal(gcnKH.ngayHetHanBang, "2030-05-10");
        assert.equal(gcnKH.ngayMoGiaHan, "2029-11-10");
        assert.equal(gcnKH.hanAnHanGiaHan, "2030-11-10");
        assert.equal(gcnKH.hanPhanDoi, "2027-02-18");
        assert.equal(gcnKH.trangThaiHieuLucKH, "DA_CONG_BO_CHO_PHAN_DOI");
        assert.equal(gcnKH.tuyenBoLoaiTruBaoHo, "Không bảo hộ riêng chữ COFFEE");

        // Chặn tạo bằng thứ 2 cho cùng maDonDangKy
        r = await call(createGCNFromApplication_CAM, {
            maDonDangKy: donKH.maDonDangKy,
            soBang: `KH-REG-DUP-${stamp}`,
        });
        assert.equal(r.status, 400);

        // Chặn gia hạn khi chưa có Affidavit (AFFIDAVIT_REQUIRED)
        r = await call(createApplication_GH_KH, {
            idGCN_NH: gcnKH.id,
            soDon: `GH-BLOCK-${stamp}`,
            ngayNopYCGiaHan: "2030-02-01",
        });
        assert.equal(r.status, 400);
        assert.equal(r.body.code, "AFFIDAVIT_REQUIRED");

        // Chặn gia hạn quá ân hạn 6 tháng (GRACE_PERIOD_EXPIRED) khi có nộp bù Affidavit
        r = await call(createApplication_GH_KH, {
            idGCN_NH: gcnKH.id,
            soDon: `GH-GRACE-EXP-${stamp}`,
            ngayNopYCGiaHan: "2030-11-11",
            nopBuAffidavitKemTheo: true,
            affidavitBuPayload: {
                soAffidavit: `AFF-BU-${stamp}`,
                ngayNop: "2030-11-11",
                ngayGhiNhan: "2030-11-11",
                loaiTuyenThe: "Sử dụng",
            },
        });
        assert.equal(r.status, 400);
        assert.equal(r.body.code, "GRACE_PERIOD_EXPIRED");

        // Thêm Affidavit bình thường -> KHÔNG được ghi đè hanNopTuyenThe sang ngayGhiNhan + 5 năm!
        r = await call(addAffidavit, {
            idGCN_NH: gcnKH.id,
            soAffidavit: `AFF-1-${stamp}`,
            lanNop: 1,
            ngayNop: "2021-06-01",
            ngayGhiNhan: "2021-07-01",
            loaiTuyenThe: "Sử dụng",
            lyDoKhongSuDungChinhDang: null,
            soThongBaoGhiNhan: `TB-AFF-${stamp}`,
        });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        const gcnAfterAff = await GCN_NH_KH.findByPk(gcnKH.id);
        assert.equal(gcnAfterAff.tinhTrangAffidavit, "DA_GHI_NHAN");
        assert.equal(gcnAfterAff.hanChotNopTuyenThe, "2022-01-15", "Affidavit không được ghi đè hanChotNopTuyenThe");
        assert.equal(gcnAfterAff.hanNopTuyenThe, "2022-01-15", "Affidavit không được ghi đè hanNopTuyenThe sang 2026-07-01");

        // Tạo đơn gia hạn trong thời gian ân hạn muộn (2030-07-01) kèm tài liệu TaiLieuGH_NH_KH
        r = await call(createApplication_GH_KH, {
            idGCN_NH: gcnKH.id,
            soDon: `GH-LATE-${stamp}`,
            ngayNopYCGiaHan: "2030-07-01",
            taiLieus: [{ tenTaiLieu: "Đơn gia hạn", trangThai: "Đã nộp", loaiBanNop: "DA_NOP_BAN_GOC" }],
        });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        const ghDon = r.body.don;
        assert.equal(Boolean(ghDon.laGiaHanMuon), true);
        assert.equal(Boolean(ghDon.coPhuPhiGiaHanMuon), true);
        assert.equal(Boolean(ghDon.daKiemTraAffidavit), true);

        // Xác minh tài liệu đã lưu vào TaiLieuGH_NH_KH (không phải TaiLieuGH_NH_VN)
        const ghDocs = await TaiLieuGH_NH_KH.findAll({ where: { idDonGiaHan: ghDon.id } });
        assert.equal(ghDocs.length, 1);

        // Duyệt gia hạn -> ngayHetHanMoi = 2040-05-10, kích hoạt chu kỳ Affidavit mới
        r = await call(updateApplication_GH_KH, {
            id: ghDon.id,
            trangThaiDuyet: 1,
            ngayQuyetDinhGiaHan: "2030-08-01",
            ngayDangBa: "2030-09-15",
            soQuyetDinh: `QD-GH-${stamp}`,
        });
        assert.equal(r.status, 200, JSON.stringify(r.body));

        const gcnAfterGH = await GCN_NH_KH.findByPk(gcnKH.id);
        assert.equal(gcnAfterGH.ngayHetHanBang, "2040-05-10", "Phải cộng +10 năm từ ngayHetHanCu, KHÔNG cộng từ ngayDangBa");
        assert.equal(gcnAfterGH.chuKyHienTai, 1);
        assert.equal(gcnAfterGH.ngayGiaHanGanNhat, "2030-08-01");
        assert.equal(gcnAfterGH.ngayMoNopTuyenThe, "2035-08-01");
        assert.equal(gcnAfterGH.hanChotNopTuyenThe, "2036-08-01");
        assert.equal(gcnAfterGH.tinhTrangAffidavit, "CHUA_DEN_HAN");
        console.log("✅ P0 & P1 Văn bằng điện tử + Affidavit + Gia hạn KH + TaiLieuGH_NH_KH ĐẠT");

        // =========================================================================
        // 3. P1 PHẢN ĐỐI SAU CẤP BẰNG + P3 CHUYỂN NHƯỢNG VB KH + LI-XĂNG VB KH
        // =========================================================================
        r = await call(addPhanDoiGCN_KH, {
            idGCN_NH: gcnKH.id,
            soVuViecPhanDoi: `OPP-${stamp}`,
            benPhanDoi: "Đối thủ XYZ",
            ngayNhanThongBaoPhanDoi: "2026-11-25",
        });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        const opp1 = r.body.data;
        assert.equal(opp1.hanNopPhanBien, "2027-01-09");
        assert.equal((await GCN_NH_KH.findByPk(gcnKH.id)).trangThaiHieuLucKH, "DANG_GIAI_QUYET_PHAN_DOI");

        // Giữ nguyên hiệu lực -> DANG_CO_HIEU_LUC_ON_DINH
        r = await call(updatePhanDoiGCN_KH, {
            id: opp1.id,
            ngayNopPhanBien: "2026-12-15",
            ketQuaPhanDoi: "GIU_NGUYEN_HIEU_LUC",
            ngayQuyetDinh: "2027-02-01",
        });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal((await GCN_NH_KH.findByPk(gcnKH.id)).trangThaiHieuLucKH, "DANG_CO_HIEU_LUC_ON_DINH");

        // Li-xăng VB KH
        r = await call(addHopDongLiXang_GCN_KH, {
            idGCN_NH: gcnKH.id,
            soDon: `LX-${stamp}`,
            benNhanLiXang: "Công ty Nhận Li-xăng Campuchia",
            phamViLiXang: "DOC_QUYEN",
            ngayNopDangKy: "2027-03-01",
            trangThaiBanGocHopDong: "DA_NOP_BAN_QUET",
            daCongChungHopDong: true,
        });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        assert.equal(r.body.data.hanNopBanGoc, "2027-04-01");

        // Chuyển nhượng VB KH -> duyệt 1 nhân bản VB mới (loaiBang = 3), đóng băng VB cũ (bangGoc = 1)
        r = await call(addDonCQSH_GCN_KH, {
            idGCN_NH_Goc: gcnKH.id,
            soDon: `CQ-VB-${stamp}`,
            idKhachHangMoi: khAssignee.id,
            tenBenNhanChuyenNhuong: khAssignee.tenKhachHang,
            ngayYeuCau: "2027-05-01",
            daCongChungHopDong: true,
            trangThaiBanGocHopDong: "DA_NOP_BAN_QUET",
        });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        const cqDon = r.body.data;
        assert.equal(cqDon.hanNopBanGoc, "2027-06-01");

        r = await call(updateDonCQSH_GCN_KH, {
            id: cqDon.id,
            trangThaiDuyet: 1,
            ngayChapThuan: "2027-06-15",
            soQuyetDinh: `QD-CQ-${stamp}`,
        });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const gcnMoiCQ = r.body.gcnMoi;
        assert.ok(gcnMoiCQ && gcnMoiCQ.id);
        cleanup.gcnKhIds.push(gcnMoiCQ.id);
        assert.equal(gcnMoiCQ.loaiBang, 3);
        assert.equal(gcnMoiCQ.bangGoc, 0);
        assert.equal(gcnMoiCQ.idKhachHang, khAssignee.id);
        assert.equal((await GCN_NH_KH.findByPk(gcnKH.id)).bangGoc, 1, "Bằng cũ phải đóng băng bangGoc = 1");

        // Kiểm tra Detail trả đủ dữ liệu liên kết + shortlist KH + Alerts + Dashboard
        r = await call(getGCN_NH_CAMDetail, {}, { id: gcnMoiCQ.id });
        assert.equal(r.status, 200);
        r = await call(getGCN_NH_CAMDetail, {}, { id: gcnKH.id });
        assert.equal(r.status, 200);
        assert.equal(r.body.affidavits.length, 1);
        assert.equal(r.body.phanDois.length, 1);
        assert.equal(r.body.donGiaHans.length, 1);
        assert.equal(r.body.donChuyenNhuongs.length, 1);
        assert.equal(r.body.hopDongLiXangs.length, 1);

        r = await call(getShortListGCN_NH_CAM);
        assert.equal(r.status, 200);
        assert.ok(r.body.some((x) => x.id === gcnMoiCQ.id), "getShortListGCN_NH_CAM phải đọc từ GCN_NH_KH");

        const alertsRes = await call(getCambodiaAlertsSummary, {}, {}, { daysAhead: 30 });
        assert.equal(alertsRes.status, 200);
        assert.ok(alertsRes.body.counts && "affidavit" in alertsRes.body.counts);
        assert.ok("hoanThanhTaiLieu" in alertsRes.body.counts, "Phải có cảnh báo hoanThanhTaiLieu (+2 tháng)");
        assert.equal("banGocGUQ" in alertsRes.body.counts, false, "Đã bỏ cảnh báo giả banGocGUQ (+1 tháng)");
        assert.equal("banGocUuTien" in alertsRes.body.counts, false, "Đã bỏ cảnh báo giả banGocUuTien (+1 tháng)");

        const dashRes = await call(getDeadlineDashboard);
        assert.equal(dashRes.status, 200);
        assert.ok(dashRes.body.khAlerts && "hoanThanhTaiLieu" in dashRes.body.khAlerts);
        assert.equal("banGocGUQ" in dashRes.body.khAlerts, false);
        assert.ok(dashRes.body.vanBang.VN && dashRes.body.vanBang.VN.hanGiaHan);

        // Kiểm tra cron maintenance KHÔNG tự đổi đơn quá hạn sang HET_HIEU_LUC_TU_BO
        const cronSummary = await runCambodiaDeadlineMaintenance();
        assert.ok(cronSummary && cronSummary.today);
        assert.equal(cronSummary.expiredApplicationsCount, 0);
        assert.equal(cronSummary.expiredOppositionsCount, 0);
        const donOverdueAfterCron = await DonDangKyNhanHieu_KH.findByPk(donOverdue.maDonDangKy);
        assert.notEqual(donOverdueAfterCron.trangThaiHoSoKH, "HET_HIEU_LUC_TU_BO", "Cron không được tự hủy đơn quá hạn");
        const lsOverdueAfterCron = await LichSuThamDinh_KH.findOne({ where: { maDonDangKy: donOverdue.maDonDangKy } });
        assert.equal(Boolean(lsOverdueAfterCron.daHetHanTuBo), false);

        console.log("✅ P1 & P3 Phản đối, Chuyển nhượng VB KH, Li-xăng VB KH, Alerts, Dashboard, Cron ĐẠT");

        // =========================================================================
        // 4. SMOKE TEST HỒI QUY NHÃN HIỆU VIỆT NAM (100% BẤT BIẾN)
        // =========================================================================
        assert.equal(vnDates.computeNgayHetHanBang("2020-01-15"), "2030-01-15");
        assert.equal(vnDates.computeHanGiaHan("2020-01-15"), "2029-07-15");
        const vnShortRes = await call(getShortListGCN_NH);
        assert.ok([200, 404].includes(vnShortRes.status));
        const vnListRes = await call(getGCN_NHs, { pageIndex: 1, pageSize: 5 });
        assert.equal(vnListRes.status, 200);
        console.log("✅ Smoke test hồi quy Nhãn hiệu Việt Nam ĐẠT (100% không đổi hành vi)");
    } finally {
        for (const gcnId of cleanup.gcnKhIds.reverse()) {
            await HopDongLiXang_GCN_KH.destroy({ where: { idGCN_NH: gcnId } }).catch(() => {});
            await DonCQSH_GCN_KH.destroy({ where: { [Op.or]: [{ idGCN_NH: gcnId }, { idGCN_NH_Goc: gcnId }] } }).catch(() => {});
            await PhanDoiGCN_NH_KH.destroy({ where: { idGCN_NH: gcnId } }).catch(() => {});
            const ghIds = (await DonGiaHan_NH_KH.findAll({ where: { idGCN_NH: gcnId }, attributes: ["id"], raw: true })).map((x) => x.id);
            if (ghIds.length) {
                await TaiLieuGH_NH_KH.destroy({ where: { idDonGiaHan: { [Op.in]: ghIds } } }).catch(() => {});
                await DonGiaHan_NH_KH.destroy({ where: { id: { [Op.in]: ghIds } } }).catch(() => {});
            }
            const affIds = (await Affidavit.findAll({ where: { idGCN_NH: gcnId }, attributes: ["id"], raw: true })).map((x) => x.id);
            if (affIds.length) {
                await TaiLieuAffidavit.destroy({ where: { idAffidavit: { [Op.in]: affIds } } }).catch(() => {});
                await Affidavit.destroy({ where: { id: { [Op.in]: affIds } } }).catch(() => {});
            }
        }
        await DonDangKyNhanHieu_KH.update({ idGCN_NH: null }, { where: { maDonDangKy: { [Op.in]: cleanup.maDonList } } }).catch(() => {});
        for (const gcnId of cleanup.gcnKhIds) {
            await GCN_NH_KH.destroy({ where: { id: gcnId } }).catch(() => {});
        }
        for (const ma of cleanup.maDonList) {
            await DonTachNH_KH.destroy({ where: { [Op.or]: [{ maDonDangKy: ma }, { maDonDangKyGoc: ma }] } }).catch(() => {});
            await LichSuGiaHan_KH.destroy({ where: { maDonDangKy: ma } }).catch(() => {});
            await LichSuThamDinh_KH.destroy({ where: { maDonDangKy: ma } }).catch(() => {});
            await TaiLieu_KH.destroy({ where: { maDonDangKy: ma } }).catch(() => {});
            await DonDK_SPDV_KH.destroy({ where: { maDonDangKy: ma } }).catch(() => {});
            await DonDangKyNhanHieu_KH.destroy({ where: { maDonDangKy: ma } }).catch(() => {});
        }
        for (const hoSo of cleanup.hoSoMaList) {
            await HoSo_VuViec.destroy({ where: { maHoSoVuViec: hoSo } }).catch(() => {});
        }
        for (const nhId of cleanup.nhanHieuIds) {
            await NhanHieu.destroy({ where: { maNhanHieu: nhId } }).catch(() => {});
        }
        for (const guqId of cleanup.guqIds) {
            await GiayUyQuyen.destroy({ where: { id: guqId } }).catch(() => {});
        }
        for (const khId of cleanup.khIds) {
            await KhachHangCuoi.destroy({ where: { id: khId } }).catch(() => {});
        }
    }
}

main()
    .then(() => {
        console.log("🎉 Toàn bộ kiểm thử Campuchia P0 -> P3 & Hồi quy VN đều ĐẠT!");
        process.exit(0);
    })
    .catch((err) => {
        console.error("❌ Kiểm thử thất bại:", err);
        process.exit(1);
    });
