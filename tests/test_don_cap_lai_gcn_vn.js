/**
 * Kiểm thử tích hợp nghiệp vụ Đơn cấp lại GCN (Văn bằng) Việt Nam (DonCapLaiGCN_NH_VN)
 * - Kiểm tra chặn bằng gốc đã đóng băng (bangGoc = 1), tự tăng lanCapLai
 * - Kiểm tra vòng phản hồi Cục SHTT (auto tính hanTraLoi = ngayThongBao + soThangGiaHan tháng, sync hanTraLoi cha)
 * - Kiểm tra /list không SELECT anhBang/anhBangCapLai/duLieuToKhai, /detail & /gcn_nh/detail trả dsDonCapLaiGCN
 * - Kiểm tra duyệt chấp thuận (1): KHÔNG đóng băng bằng gốc, KHÔNG sinh GCN mới; hỗ trợ capNhatAnhBangGoc
 * - Kiểm tra từ chối (2) & autoRejectExpiredDonCapLaiGCN_VN: xóa soDon = null, hanTraLoi = null
 * - Kiểm tra xóa đơn & xóa sạch lịch sử phản hồi
 * Chạy: node tests/test_don_cap_lai_gcn_vn.js
 */
import assert from "node:assert/strict";
import { sequelize } from "../src/config/db.js";
import {
    syncDatabase,
    GCN_NH,
    DonCapLaiGCN_NH_VN,
    LichSuPhanHoiCapLaiGCN_NH_VN,
    KhachHangCuoi,
    NhanHieu,
    DoiTac,
} from "../src/models/index.js";
import {
    addApplicationCL_GCN_NHVN,
    updateApplication_CL_GCN_VN,
    getAllApplication_CL_GCN_VN,
    getApplication_CL_GCN_VNDetail,
    deleteApplication_CL_GCN_VN,
    addFeedbackCapLaiGCN_VN,
    updateFeedbackCapLaiGCN_VN,
    deleteFeedbackCapLaiGCN_VN,
    autoRejectExpiredDonCapLaiGCN_VN,
} from "../src/controllers/NH_VN_CL/donCapLaiGCN_NH_VNController.js";
import { getGCN_NHDetail } from "../src/controllers/gcn_nhController.js";

const call = async (handler, body = {}, params = {}) => {
    const out = { status: 200, body: null };
    const res = {
        status(code) {
            out.status = code;
            return this;
        },
        json(data) {
            out.body = data;
            return this;
        },
    };
    await handler(
        {
            body,
            params,
            query: {},
            user: { maNhanSu: "TEST_CL_GCN", role: "admin" },
        },
        res
    );
    return out;
};

const addDaysVN = (days) =>
    new Date(Date.now() + 7 * 3600e3 + days * 86400e3).toISOString().slice(0, 10);

async function main() {
    await sequelize.authenticate();
    await syncDatabase();

    const [kh, nh, dt] = await Promise.all([
        KhachHangCuoi.findOne(),
        NhanHieu.findOne(),
        DoiTac.findOne(),
    ]);
    assert.ok(kh && nh, "Cần ít nhất 1 KhachHangCuoi và 1 NhanHieu trong DB để test");

    const stamp = Date.now();
    let activeGcn = null;
    let frozenGcn = null;
    const createdCapLaiIds = [];

    try {
        activeGcn = await GCN_NH.create({
            soBang: `CL-TEST-ACT-${stamp}`,
            soDon: `4-2026-CL-${stamp}`,
            maHoSo: `HS-CL-${stamp}`,
            idKhachHang: kh.id,
            idDoiTac: dt?.id || null,
            maNhanHieu: nh.maNhanHieu,
            maQuocGia: "VN",
            ngayCapBang: "2024-01-10",
            ngayHetHanBang: "2034-01-10",
            hanGiaHan: "2033-07-10",
            bangGoc: false,
            daXoa: false,
            anhBang: "data:image/png;base64,OLD_IMG",
        });

        frozenGcn = await GCN_NH.create({
            soBang: `CL-TEST-FRZ-${stamp}`,
            soDon: `4-2026-FRZ-${stamp}`,
            idKhachHang: kh.id,
            maNhanHieu: nh.maNhanHieu,
            maQuocGia: "VN",
            bangGoc: true,
            daXoa: false,
        });

        // 1. Validation: thiếu idGCN_NH và chặn bằng gốc đã đóng băng
        const missingRes = await call(addApplicationCL_GCN_NHVN, {});
        assert.equal(missingRes.status, 400);

        const frozenRes = await call(addApplicationCL_GCN_NHVN, {
            idGCN_NH: frozenGcn.id,
            loaiCapLai: "CAP_LAI",
        });
        assert.equal(frozenRes.status, 400);

        // 2. Tạo đơn cấp lại lần 1 (CAP_LAI) và lần 2 (CAP_PHO_BAN)
        const add1 = await call(addApplicationCL_GCN_NHVN, {
            idGCN_NH: activeGcn.id,
            soDon: `CL-SD1-${stamp}`,
            maHoSoTTHC: `TTHC-CL1-${stamp}`,
            loaiCapLai: "CAP_LAI",
            lyDoCapLai: "MAT",
            chiTietLyDo: "Thất lạc bản gốc",
            ngayNopYeuCau: "2026-10-01",
            taiLieus: [{ tenTaiLieu: "Tờ khai Mẫu 03", trangThai: "Đã nộp" }],
        });
        assert.equal(add1.status, 201, add1.body?.message);
        const rec1 = add1.body.data;
        createdCapLaiIds.push(rec1.id);
        assert.equal(Number(rec1.lanCapLai), 1);
        assert.equal(Number(rec1.trangThaiDuyet), 0);

        const add2 = await call(addApplicationCL_GCN_NHVN, {
            idGCN_NH: activeGcn.id,
            soDon: `CL-SD2-${stamp}`,
            loaiCapLai: "CAP_PHO_BAN",
            lyDoCapLai: "PHO_BAN",
            ngayNopYeuCau: "2026-10-05",
        });
        assert.equal(add2.status, 201, add2.body?.message);
        const rec2 = add2.body.data;
        createdCapLaiIds.push(rec2.id);
        assert.equal(Number(rec2.lanCapLai), 2);

        // 3. Feedback rounds: thêm (tự tính hanTraLoi +2 tháng), cập nhật ngayTraLoi -> xóa hanTraLoi cha, thêm & xóa vòng 2
        const fbAdd1 = await call(addFeedbackCapLaiGCN_VN, {
            idDonCapLaiGCN: rec1.id,
            soThongBao: "TB-01",
            ngayThongBao: "2026-10-01",
            soThangGiaHan: 2,
            noiDungThongBao: "Yêu cầu bổ sung lệ phí",
        });
        assert.equal(fbAdd1.status, 200, fbAdd1.body?.message);
        assert.equal(fbAdd1.body.hanTraLoi, "2026-12-01");
        assert.equal(fbAdd1.body.donCapLaiGCN.hanTraLoi, "2026-12-01");

        const fbUpdate1 = await call(updateFeedbackCapLaiGCN_VN, {
            id: fbAdd1.body.phanHoi.id,
            idDonCapLaiGCN: rec1.id,
            ngayTraLoi: "2026-10-12",
            noiDungTraLoi: "Đã nộp bổ sung",
            ketQua: "Đạt",
        });
        assert.equal(fbUpdate1.status, 200, fbUpdate1.body?.message);
        assert.equal(fbUpdate1.body.hanTraLoi, null);

        const fbAdd2 = await call(addFeedbackCapLaiGCN_VN, {
            idDonCapLaiGCN: rec1.id,
            soThongBao: "TB-02",
            ngayThongBao: "2026-10-20",
            hanTraLoi: "2026-12-20",
        });
        assert.equal(fbAdd2.status, 200);
        assert.equal(fbAdd2.body.hanTraLoi, "2026-12-20");

        const fbDel2 = await call(deleteFeedbackCapLaiGCN_VN, { id: fbAdd2.body.phanHoi.id });
        assert.equal(fbDel2.status, 200);
        assert.equal(fbDel2.body.hanTraLoi, null);

        // 4. Kiểm tra /list (không chứa anhBangCapLai / duLieuToKhai / gcn.anhBang)
        const listRes = await call(getAllApplication_CL_GCN_VN, {
            searchText: `CL-SD1-${stamp}`,
            loaiCapLai: "CAP_LAI",
            trangThaiDuyet: 0,
            pageIndex: 1,
            pageSize: 10,
        });
        assert.equal(listRes.status, 200);
        assert.equal(listRes.body.data.length, 1);
        const listItem = listRes.body.data[0];
        assert.equal(listItem.id, rec1.id);
        assert.equal("anhBangCapLai" in listItem, false);
        assert.equal("duLieuToKhai" in listItem, false);
        assert.equal("anhBang" in (listItem.gcn || {}), false);

        // 5. Kiểm tra /detail & /gcn_nh/detail trả dsDonCapLaiGCN
        const detailRes = await call(getApplication_CL_GCN_VNDetail, { id: rec1.id });
        assert.equal(detailRes.status, 200);
        assert.equal(detailRes.body.taiLieus.length, 1);
        assert.equal(detailRes.body.lichSuPhanHoi.length, 1);
        assert.equal(detailRes.body.lichSuCapLai.length, 2);

        const gcnDetailRes = await call(getGCN_NHDetail, { id: activeGcn.id });
        assert.equal(gcnDetailRes.status, 200);
        assert.equal("nguoiYeuCauDichVu" in gcnDetailRes.body, false);
        assert.equal(gcnDetailRes.body.dsDonCapLaiGCN.length, 2);
        assert.equal(gcnDetailRes.body.dsDonCapLaiGCN[0].lanCapLai, 2);

        // 6. Duyệt chấp thuận (1) với capNhatAnhBangGoc = true -> KHÔNG đóng băng bằng gốc, KHÔNG tạo GCN con
        const approveRes = await call(updateApplication_CL_GCN_VN, {
            id: rec1.id,
            trangThaiDuyet: 1,
            soQuyetDinh: `QD-CL-${stamp}`,
            ngayQuyetDinh: "2026-11-01",
            ngayCapLai: "2026-11-05",
            anhBangCapLai: "data:image/png;base64,NEW_CAPLAI_IMG",
            capNhatAnhBangGoc: true,
        });
        assert.equal(approveRes.status, 200, approveRes.body?.message);
        assert.equal(Number(approveRes.body.data.trangThaiDuyet), 1);
        assert.equal(approveRes.body.data.ngayCapLai, "2026-11-05");
        assert.equal(approveRes.body.data.hanTraLoi, null);

        await activeGcn.reload();
        assert.equal(Boolean(activeGcn.bangGoc), false, "GCN gốc KHÔNG được đóng băng khi cấp lại");
        assert.equal(activeGcn.anhBang, "data:image/png;base64,NEW_CAPLAI_IMG");
        const childCount = await GCN_NH.count({ where: { idGCN_NH_Goc: activeGcn.id } });
        assert.equal(childCount, 0, "Đơn cấp lại KHÔNG được sinh thêm bản ghi GCN_NH mới");

        // 7. Chuyển sang từ chối cuối cùng (2) -> xóa soDon = null, ngayCapLai = null, ngayChapThuan = null
        const rejectRes = await call(updateApplication_CL_GCN_VN, {
            id: rec1.id,
            trangThaiDuyet: 2,
            lyDoTuChoi: "Không đủ hồ sơ gốc",
        });
        assert.equal(rejectRes.status, 200);
        assert.equal(Number(rejectRes.body.data.trangThaiDuyet), 2);
        assert.equal(rejectRes.body.data.soDon, null);
        assert.equal(rejectRes.body.data.ngayChapThuan, null);
        assert.equal(rejectRes.body.data.ngayCapLai, null);
        assert.equal(rejectRes.body.data.hanTraLoi, null);

        // 8. Kiểm tra autoRejectExpiredDonCapLaiGCN_VN với phản hồi quá hạn trên rec2
        const yesterday = addDaysVN(-1);
        const fbExpired = await call(addFeedbackCapLaiGCN_VN, {
            idDonCapLaiGCN: rec2.id,
            ngayThongBao: addDaysVN(-65),
            hanTraLoi: yesterday,
        });
        assert.equal(fbExpired.status, 200);
        const autoCount = await autoRejectExpiredDonCapLaiGCN_VN({ force: true, id: rec2.id });
        assert.equal(autoCount, 1);

        const rec2After = await DonCapLaiGCN_NH_VN.findByPk(rec2.id);
        assert.equal(Number(rec2After.trangThaiDuyet), 2);
        assert.equal(Boolean(rec2After.tuDongTuChoi), true);
        assert.equal(rec2After.soDon, null);
        assert.equal(rec2After.hanTraLoi, null);

        // 9. Xóa đơn -> dọn sạch LichSuPhanHoiCapLaiGCN_NH_VN và không ảnh hưởng GCN gốc
        for (const clId of createdCapLaiIds) {
            const delRes = await call(deleteApplication_CL_GCN_VN, { id: clId });
            assert.equal(delRes.status, 200);
            const leftFb = await LichSuPhanHoiCapLaiGCN_NH_VN.count({ where: { idDonCapLaiGCN: clId } });
            assert.equal(leftFb, 0);
        }
        const gcnStillExists = await GCN_NH.findByPk(activeGcn.id);
        assert.ok(gcnStillExists, "GCN gốc phải còn nguyên sau khi xóa đơn cấp lại");

        console.log("✅ ALL DON CAP LAI GCN VN INTEGRATION TESTS PASSED!");
    } finally {
        for (const clId of createdCapLaiIds) {
            await LichSuPhanHoiCapLaiGCN_NH_VN.destroy({ where: { idDonCapLaiGCN: clId } }).catch(() => {});
            await DonCapLaiGCN_NH_VN.destroy({ where: { id: clId } }).catch(() => {});
        }
        if (activeGcn?.id) await GCN_NH.destroy({ where: { id: activeGcn.id } }).catch(() => {});
        if (frozenGcn?.id) await GCN_NH.destroy({ where: { id: frozenGcn.id } }).catch(() => {});
        await sequelize.close();
    }
}

main().catch((err) => {
    console.error("❌ Test thất bại:", err);
    process.exit(1);
});
