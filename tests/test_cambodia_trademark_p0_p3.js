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
    getApplicationById_KH,
    getFullApplicationDetail_KH,
    tinhHanTraLoi,
} from "../src/controllers/KH/donDangKyNhanHieu_KHController.js";
import { addGiayUyQuyen, updateGiayUyQuyen } from "../src/controllers/giayUyQuyenController.js";
import { addAffidavit, editAffidavit } from "../src/controllers/KH/affidavitController.js";
import { createApplication_GH_KH, updateApplication_GH_KH } from "../src/controllers/KH/giaHanNhanHieu_KHController.js";
import {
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

    // 7. General POA KH 10 years
    assert.equal(camDates.computeGeneralPOAKHExpiry("2024-02-29"), "2034-02-28");

    console.log("✅ Unit test: 8 công thức thời hạn Campuchia + năm nhuận/cuối tháng ĐẠT");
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
        // 1. KIỂM TRA VALIDATION PHÁP LÝ ĐƠN ĐK KH + GUQ 10 NĂM
        // =========================================================================
        // 1a. GUQ chung KH tự tính 10 năm; GUQ VN KHÔNG tự tính
        let r = await call(addGiayUyQuyen, {
            soGUQ: `GUQ-KH-${stamp}`,
            idKhachHang: khForeign.id,
            maQuocGia: "KH",
            loaiGUQ: 1,
            ngayUyQuyen: "2024-03-01",
        });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        cleanup.guqIds.push(r.body.id);
        assert.equal(r.body.ngayHetHan, "2034-03-01", "GUQ chung KH phải tự tính +10 năm");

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

        // 1b. Chặn dấu hiệu không nhìn thấy / màu đơn lẻ (INVALID_MARK_TYPE)
        r = await call(createApplication_KH, {
            maHoSo: hsMa,
            soDon: `KH-INV-MARK-${stamp}`,
            idKhachHang: khForeign.id,
            daiDienSHTT: "IPAC",
            diaChiGiaoDichDaiDienKH: "Phnom Penh, Cambodia",
            loaiDauHieu: "AM_THANH",
            nhanHieu: { tenNhanHieu: `NH Test ${stamp}` },
        });
        assert.equal(r.status, 400);
        assert.equal(r.body.code, "INVALID_MARK_TYPE");

        // 1c. Chặn chủ đơn nước ngoài thiếu đại diện KH (LOCAL_AGENT_REQUIRED)
        r = await call(createApplication_KH, {
            maHoSo: hsMa,
            soDon: `KH-NO-AGENT-${stamp}`,
            idKhachHang: khForeign.id,
            loaiDauHieu: "CHU",
            nhanHieu: { tenNhanHieu: `NH Test ${stamp}` },
        });
        assert.equal(r.status, 400);
        assert.equal(r.body.code, "LOCAL_AGENT_REQUIRED");

        // 1d. Chặn quá hạn quyền ưu tiên 6 tháng (PRIORITY_EXPIRED)
        r = await call(createApplication_KH, {
            maHoSo: hsMa,
            soDon: `KH-PRIO-EXP-${stamp}`,
            idKhachHang: khForeign.id,
            daiDienSHTT: "IPAC",
            diaChiGiaoDichDaiDienKH: "Phnom Penh, Cambodia",
            loaiDauHieu: "CHU",
            coQuyenUuTien: true,
            ngayUuTien: "2024-01-01",
            ngayNopDon: "2024-08-01",
            nhanHieu: { tenNhanHieu: `NH Test ${stamp}` },
        });
        assert.equal(r.status, 400);
        assert.equal(r.body.code, "PRIORITY_EXPIRED");

        // 1e. Chặn tiêu đề nhóm Nice chung chung (GENERIC_CLASS_HEADING_NOT_ALLOWED)
        r = await call(createApplication_KH, {
            maHoSo: hsMa,
            soDon: `KH-GEN-NICE-${stamp}`,
            idKhachHang: khForeign.id,
            daiDienSHTT: "IPAC",
            diaChiGiaoDichDaiDienKH: "Phnom Penh, Cambodia",
            loaiDauHieu: "CHU",
            spdvDetails: [{ maSPDV: spdv.maSPDV, danhMucChiTietSPDV: spdv.tenSPDV }],
            nhanHieu: { tenNhanHieu: `NH Test ${stamp}` },
        });
        assert.equal(r.status, 400);
        assert.equal(r.body.code, "GENERIC_CLASS_HEADING_NOT_ALLOWED");

        // 1f. Chặn gia hạn từ chối lần 2 (MAX_EXTENSION_EXCEEDED)
        r = await call(createApplication_KH, {
            maHoSo: hsMa,
            soDon: `KH-MAX-EXT-${stamp}`,
            idKhachHang: khForeign.id,
            daiDienSHTT: "IPAC",
            diaChiGiaoDichDaiDienKH: "Phnom Penh, Cambodia",
            loaiDauHieu: "CHU",
            nhanHieu: { tenNhanHieu: `NH Test ${stamp}` },
            lichSuThamDinh: [
                {
                    lanThamDinh: 1,
                    ngayNhanThongBaoTuChoiTD: "2025-01-01",
                    loaiThongBao: "NOI_DUNG_60_NGAY",
                    giaHanList: [
                        { lanGiaHan: 1, ngayYeuCauGiaHan: "2025-02-01" },
                        { lanGiaHan: 2, ngayYeuCauGiaHan: "2025-03-01" },
                    ],
                },
            ],
        });
        assert.equal(r.status, 400);
        assert.equal(r.body.code, "MAX_EXTENSION_EXCEEDED");

        // 1g. Tạo đơn KH hợp lệ với spdvDetails, bản quét GUQ, quyền ưu tiên & 1 lần gia hạn từ chối
        r = await call(createApplication_KH, {
            maHoSo: hsMa,
            soDon: `KH-VALID-${stamp}`,
            idKhachHang: khForeign.id,
            daiDienSHTT: "IPAC Cambodia",
            diaChiGiaoDichDaiDienKH: "No. 10, Street 240, Phnom Penh",
            loaiDauHieu: "KET_HOP",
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

        assert.equal(donKH.hanNopBanGocGUQ, "2020-06-10");
        assert.equal(donKH.hanNopBanGocUuTien, "2020-06-10");
        assert.equal(donKH.soLuongNhomNice, 1);
        assert.equal(donKH.hanTraLoi, "2025-05-01", "tinhHanTraLoi phải lấy từ LichSuGiaHan_KH.hanTraLoiGiaHan");

        const hanCheck = await tinhHanTraLoi(donKH);
        assert.equal(hanCheck, "2025-05-01");

        const detailDon = await call(getFullApplicationDetail_KH, { maDonDangKy: donKH.maDonDangKy });
        assert.equal(detailDon.status, 200);
        assert.equal(detailDon.body.spdvDetails.length, 1);
        assert.equal(detailDon.body.lichSuThamDinh[0].giaHanList.length, 1);
        assert.equal(donKH.ngayHoanThanhHoSoTaiLieu_DuKien, "2020-07-10", "Đơn ĐK KH phải tự tính hạn hoàn thành tài liệu +2 tháng");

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

        const dashRes = await call(getDeadlineDashboard);
        assert.equal(dashRes.status, 200);
        assert.ok(dashRes.body.khAlerts && "banGocGUQ" in dashRes.body.khAlerts);
        assert.ok(dashRes.body.vanBang.VN && dashRes.body.vanBang.VN.hanGiaHan);

        // Kiểm tra cron maintenance không lỗi
        const cronSummary = await runCambodiaDeadlineMaintenance();
        assert.ok(cronSummary && cronSummary.today);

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
