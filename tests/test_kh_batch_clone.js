/**
 * Kiểm thử tích hợp Sao chép đơn lẻ & Nhân bản hàng loạt (batch-clone) Nhãn hiệu Campuchia (KH)
 *
 * Kịch bản:
 * 1. Sao chép đơn lẻ qua createApplication_KH:
 *    - giayUyQuyenGoc: false + maUyQuyen + idGUQ
 *    - Tái sử dụng NhanHieu dùng chung; copy-on-write khi xóa/đổi ảnh bảo toàn đơn nguồn & file ảnh vật lý
 *    - Chặn trùng maHoSoVuViec trả HTTP 400 thông báo tiếng Việt rõ ràng
 * 2. batchCloneApplications_KH thành công:
 *    - 3 dòng từ sourceDon: 2 dòng tái sử dụng 1 NhanHieu, 1 dòng override tạo mới NhanHieu + Base64 -> brands/*.png
 *    - Hạn hoàn thành tài liệu +2 tháng, hanXuLy đúng quy tắc, KHÔNG tự sinh hạn GUQ/ưu tiên +1 tháng
 *    - Lưu đủ DonDK_SPDV_KH.danhMucChiTietSPDV (kể cả khi rỗng), danhSachChiTiet tương thích ngược, TaiLieu_KH
 *    - Fallback maUyQuyen từ sourceDon.soDon, kế thừa mauSacYeuCauBaoHo & tuyenBoLoaiTruBaoHo
 * 3. batchCloneApplications_KH với clearBrandImage / sharedData.nhanHieu.linkAnh = null / item.linkAnh = ""
 *    - Tạo NhanHieu mới (copy-on-write), không làm mất ảnh đơn nguồn
 * 4. batchCloneApplications_KH rollback nguyên tử:
 *    - Trùng maHoSoVuViec trong DB, trùng nội bộ maHoSoVuViec/soDon, thiếu maUyQuyen khi giayUyQuyenGoc=false,
 *      ảnh Base64 lỗi, mảng items rỗng / > 100 dòng
 *
 * Chạy: node tests/test_kh_batch_clone.js
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { Op } from "sequelize";
import { sequelize } from "../src/config/db.js";
import {
    syncDatabase,
    KhachHangCuoi,
    NhanHieu,
    SanPham_DichVu,
    DonDangKyNhanHieu_KH,
    DonDK_SPDV_KH,
    TaiLieu_KH,
} from "../src/models/index.js";
import { GiayUyQuyen } from "../src/models/GiayUyQuyenModel.js";
import { UPLOAD_ROOT_DIR } from "../src/utils/fileStorageHelper.js";
import {
    createApplication_KH,
    batchCloneApplications_KH,
} from "../src/controllers/KH/donDangKyNhanHieu_KHController.js";

const VALID_PNG_DATA_URL =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
const INVALID_IMAGE_DATA_URL = "data:image/png;base64,AAAA";

const call = async (handler, body = {}, user = { maNhanSu: "TEST_KH_BATCH", role: "admin" }) => {
    const out = { status: 200, body: null };
    const res = {
        status(code) {
            out.status = code;
            return this;
        },
        json(payload) {
            out.body = payload;
            return this;
        },
    };
    await handler({ body, params: {}, query: {}, user }, res);
    return out;
};

const cleanup = {
    maDonList: [],
    maNhanHieuList: [],
    guqIds: [],
    brandFiles: new Set(),
};

const trackBrandFile = (linkAnh) => {
    if (typeof linkAnh === "string" && linkAnh.startsWith("brands/")) {
        cleanup.brandFiles.add(path.resolve(UPLOAD_ROOT_DIR, linkAnh));
    }
};

async function main() {
    await sequelize.authenticate();
    await syncDatabase();

    const kh = await KhachHangCuoi.findOne({ order: [["id", "ASC"]] });
    const spdvList = await SanPham_DichVu.findAll({ limit: 2, order: [["maSPDV", "ASC"]] });
    assert.ok(kh, "Cần ít nhất 1 KhachHangCuoi trong DB");
    assert.ok(spdvList.length >= 1, "Cần ít nhất 1 SanPham_DichVu trong DB");

    const sp1 = String(spdvList[0].maSPDV);
    const sp2 = String(spdvList[1]?.maSPDV || spdvList[0].maSPDV);
    const stamp = Date.now();

    try {
        // Tạo 1 GUQ dùng chung cho test
        const guq = await GiayUyQuyen.create({
            soGUQ: `GUQ-KH-BC-${stamp}`,
            idKhachHang: kh.id,
            maQuocGia: "KH",
            loaiGUQ: 1,
            ngayUyQuyen: "2026-01-10",
            ngayHetHan: "2028-01-10",
        });
        cleanup.guqIds.push(guq.id);

        // =========================================================================
        // 1. Tạo đơn nguồn & Sao chép đơn lẻ qua createApplication_KH
        // =========================================================================
        const srcMaHoSo = `KHBC_SRC_${stamp}`;
        const srcSoDon = `KH-BC-SRC-${stamp}`;
        let r = await call(createApplication_KH, {
            maHoSo: srcMaHoSo,
            soDon: srcSoDon,
            idKhachHang: kh.id,
            idGUQ: guq.id,
            daiDienSHTT: "IPAC Cambodia",
            ngayNopDon: "2026-10-15",
            giayUyQuyenGoc: true,
            trangThaiBanGocGUQ: "DA_NOP_BAN_QUET",
            mauSacYeuCauBaoHo: "Xanh dương & Trắng",
            tuyenBoLoaiTruBaoHo: "Không bảo hộ riêng từ GROUP",
            spdvDetails: [{ maSPDV: sp1, danhMucChiTietSPDV: "Roasted coffee beans" }],
            taiLieus: [{ tenTaiLieu: "POA", trangThai: "Đã nộp", loaiBanNop: "DA_NOP_BAN_QUET" }],
            nhanHieu: { tenNhanHieu: `NH_KH_BC_SRC_${stamp}`, linkAnh: VALID_PNG_DATA_URL },
        });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        const srcDon = r.body.don;
        cleanup.maDonList.push(srcDon.maDonDangKy);
        cleanup.maNhanHieuList.push(srcDon.maNhanHieu);

        const srcBrand = await NhanHieu.findByPk(srcDon.maNhanHieu);
        assert.ok(srcBrand?.linkAnh?.startsWith("brands/"));
        trackBrandFile(srcBrand.linkAnh);
        const srcBrandPath = path.resolve(UPLOAD_ROOT_DIR, srcBrand.linkAnh);
        assert.ok(fs.existsSync(srcBrandPath));
        assert.equal(srcDon.ngayHoanThanhHoSoTaiLieu_DuKien, "2026-12-15");
        assert.equal(srcDon.hanXuLy, "2026-12-15");
        assert.equal(srcDon.hanNopBanGocGUQ ?? null, null, "Không được tự sinh hạn GUQ +1 tháng");

        // 1a. Chặn trùng maHoSoVuViec trả HTTP 400 tiếng Việt rõ ràng
        r = await call(createApplication_KH, {
            maHoSo: srcMaHoSo,
            soDon: `KH-BC-DUP-${stamp}`,
            idKhachHang: kh.id,
            maNhanHieu: srcDon.maNhanHieu,
            giayUyQuyenGoc: true,
        });
        assert.equal(r.status, 400, JSON.stringify(r.body));
        assert.equal(r.body.message, `Mã hồ sơ vụ việc "${srcMaHoSo}" đã tồn tại trong hệ thống.`);

        // 1b. Sao chép đơn lẻ: tái sử dụng NhanHieu & trỏ bản sao GUQ về đơn gốc
        r = await call(createApplication_KH, {
            maHoSo: `KHBC_CLONE1_${stamp}`,
            soDon: `KH-BC-CLONE1-${stamp}`,
            idKhachHang: kh.id,
            idGUQ: guq.id,
            maNhanHieu: srcDon.maNhanHieu,
            giayUyQuyenGoc: false,
            maUyQuyen: srcSoDon,
            mauSacYeuCauBaoHo: srcDon.mauSacYeuCauBaoHo,
            tuyenBoLoaiTruBaoHo: srcDon.tuyenBoLoaiTruBaoHo,
            spdvDetails: [{ maSPDV: sp1, danhMucChiTietSPDV: "Instant tea bags" }],
        });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        const clone1 = r.body.don;
        cleanup.maDonList.push(clone1.maDonDangKy);
        assert.equal(clone1.maNhanHieu, srcDon.maNhanHieu);
        assert.equal(clone1.giayUyQuyenGoc, false);
        assert.equal(clone1.maUyQuyen, srcSoDon);
        assert.equal(clone1.idGUQ, guq.id);

        // 1c. Sao chép đơn lẻ + xóa ảnh -> copy-on-write, bảo toàn đơn nguồn & file vật lý
        r = await call(createApplication_KH, {
            maHoSo: `KHBC_CLONE2_${stamp}`,
            idKhachHang: kh.id,
            maNhanHieu: srcDon.maNhanHieu,
            nhanHieu: { tenNhanHieu: srcBrand.tenNhanHieu, linkAnh: "" },
            giayUyQuyenGoc: false,
            maUyQuyen: srcSoDon,
        });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        const clone2 = r.body.don;
        cleanup.maDonList.push(clone2.maDonDangKy);
        cleanup.maNhanHieuList.push(clone2.maNhanHieu);
        assert.notEqual(clone2.maNhanHieu, srcDon.maNhanHieu);
        assert.equal((await NhanHieu.findByPk(clone2.maNhanHieu)).linkAnh, null);
        assert.equal((await NhanHieu.findByPk(srcDon.maNhanHieu)).linkAnh, srcBrand.linkAnh);
        assert.ok(fs.existsSync(srcBrandPath));
        console.log("✅ Test 1: Sao chép đơn lẻ KH (GUQ bản sao, copy-on-write, chặn trùng maHoSoVuViec 400) ĐẠT");

        // =========================================================================
        // 2. batchCloneApplications_KH thành công (3 dòng: 2 reuse + 1 override Base64)
        // =========================================================================
        const batchPrefix = `KHBC_LOT_${stamp}`;
        const nhBeforeBatch = await NhanHieu.count();

        r = await call(batchCloneApplications_KH, {
            sourceMaDonDangKy: srcDon.maDonDangKy,
            sharedData: {
                idKhachHang: kh.id,
                idGUQ: guq.id,
                ngayNopDon: "2026-12-31",
                giayUyQuyenGoc: false,
                maUyQuyen: "", // trống -> fallback sourceDon.soDon
                trangThaiBanGocGUQ: "DA_NOP_BAN_QUET",
                taiLieus: [
                    { tenTaiLieu: "POA", trangThai: "Đã nộp", loaiBanNop: "DA_NOP_BAN_QUET" },
                    { tenTaiLieu: "DOS", trangThai: "Chưa nộp", loaiBanNop: "CHUA_NOP" },
                ],
                ghiChu: "Lô nhân bản KH",
            },
            items: [
                {
                    maHoSoVuViec: `${batchPrefix}-001`,
                    soDon: `KH-LOT1-${stamp}`,
                    kenhNopDon: null,
                    ngayKQThamDinhND_DuKien: "2027-09-15",
                    spdvDetails: [{ maSPDV: sp1, danhMucChiTietSPDV: "Sparkling mineral water" }],
                    clientsRef: "KH-REF-1",
                },
                {
                    maHoSoVuViec: `${batchPrefix}-002`,
                    soDon: `KH-LOT2-${stamp}`,
                    kenhNopDon: "",
                    spdvDetails: [
                        { maSPDV: sp1, danhSachChiTiet: "Fruit juices" },
                        ...(sp2 !== sp1 ? [{ maSPDV: sp2, danhMucChiTietSPDV: "" }] : []),
                    ],
                    clientsRef: "KH-REF-2",
                },
                {
                    maHoSoVuViec: `${batchPrefix}-003`,
                    soDon: "",
                    maSPDVList: [sp1], // để trống danh mục chi tiết vẫn phải lưu được
                    tenNhanHieu: `NH_KH_BC_OVR_${stamp}`,
                    linkAnh: VALID_PNG_DATA_URL,
                    ngayNopDon: null,
                    ngayKQThamDinh_DuKien: null,
                },
            ],
        });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        assert.equal(r.body.createdCount, 3);
        assert.equal(r.body.created.length, 3);

        const createdIds = r.body.created.map((x) => x.maDonDangKy);
        cleanup.maDonList.push(...createdIds);
        assert.equal((await NhanHieu.count()) - nhBeforeBatch, 1, "Chỉ được tạo thêm 1 NhanHieu cho dòng override");

        assert.equal(r.body.created[0].maNhanHieu, srcDon.maNhanHieu);
        assert.equal(r.body.created[1].maNhanHieu, srcDon.maNhanHieu);
        assert.notEqual(r.body.created[2].maNhanHieu, srcDon.maNhanHieu);
        cleanup.maNhanHieuList.push(r.body.created[2].maNhanHieu);
        const ovrBrand = await NhanHieu.findByPk(r.body.created[2].maNhanHieu);
        assert.ok(ovrBrand?.linkAnh?.startsWith("brands/"));
        trackBrandFile(ovrBrand.linkAnh);

        const dbDons = await DonDangKyNhanHieu_KH.findAll({
            where: { maDonDangKy: { [Op.in]: createdIds } },
            order: [["maHoSoVuViec", "ASC"]],
        });
        assert.equal(dbDons.length, 3);

        for (const d of [dbDons[0], dbDons[1]]) {
            assert.equal(d.ngayHoanThanhHoSoTaiLieu_DuKien, "2027-02-28", "Hạn tài liệu +2 tháng lịch dương");
            assert.equal(d.hanXuLy, "2027-02-28");
            assert.equal(d.hanNopBanGocGUQ ?? null, null, "Không tự sinh hạn GUQ +1 tháng");
            assert.equal(d.hanNopBanGocUuTien ?? null, null, "Không tự sinh hạn ưu tiên +1 tháng");
            assert.equal(d.maUyQuyen, srcSoDon, "Fallback maUyQuyen từ sourceDon.soDon");
            assert.equal(d.mauSacYeuCauBaoHo, srcDon.mauSacYeuCauBaoHo);
            assert.equal(d.tuyenBoLoaiTruBaoHo, srcDon.tuyenBoLoaiTruBaoHo);
            assert.equal(d.trangThaiHoSoKH, "DA_NOP_DON");
            assert.equal(d.kenhNopDon, "QUOC_GIA", "kenhNopDon null/rỗng trong batch-clone phải lưu QUOC_GIA");
        }
        assert.equal(dbDons[0].ngayKQThamDinh_DuKien, "2027-09-15", "batch-clone phải hỗ trợ alias ngayKQThamDinhND_DuKien");
        assert.equal(dbDons[1].ngayKQThamDinh_DuKien, null, "batch-clone không truyền ngayKQThamDinh_DuKien phải lưu null");
        assert.equal(dbDons[2].kenhNopDon, "QUOC_GIA");
        assert.equal(dbDons[2].soDon, null);
        assert.equal(dbDons[2].ngayHoanThanhHoSoTaiLieu_DuKien, null);
        assert.equal(dbDons[2].ngayKQThamDinh_DuKien, null);
        assert.equal(dbDons[2].hanXuLy, null);
        assert.equal(dbDons[2].trangThaiHoSoKH, "KHOI_TAO_TRA_CUU");

        const spdvRow0 = await DonDK_SPDV_KH.findOne({ where: { maDonDangKy: dbDons[0].maDonDangKy, maSPDV: sp1 } });
        assert.equal(spdvRow0.danhMucChiTietSPDV, "Sparkling mineral water");
        const spdvRow1 = await DonDK_SPDV_KH.findOne({ where: { maDonDangKy: dbDons[1].maDonDangKy, maSPDV: sp1 } });
        assert.equal(spdvRow1.danhMucChiTietSPDV, "Fruit juices");
        const spdvRow2 = await DonDK_SPDV_KH.findOne({ where: { maDonDangKy: dbDons[2].maDonDangKy, maSPDV: sp1 } });
        assert.equal(spdvRow2.danhMucChiTietSPDV, null);

        const tlRows = await TaiLieu_KH.findAll({ where: { maDonDangKy: { [Op.in]: createdIds } } });
        assert.equal(tlRows.length, 6);
        assert.ok(tlRows.every((t) => t.hanNopBanGoc === null), "TaiLieu_KH không được tự sinh hạn +1 tháng");
        console.log("✅ Test 2: batchCloneApplications_KH (reuse, override Base64, +2m deadline, no +1m, SPDV details) ĐẠT");

        // =========================================================================
        // 3. clearBrandImage / sharedData.nhanHieu.linkAnh = null / item.linkAnh = ""
        // =========================================================================
        const nhBeforeClear = await NhanHieu.count();
        r = await call(batchCloneApplications_KH, {
            sourceMaDonDangKy: srcDon.maDonDangKy,
            sharedData: {
                idKhachHang: kh.id,
                maNhanHieu: srcDon.maNhanHieu,
                clearBrandImage: true,
                giayUyQuyenGoc: true,
            },
            items: [
                { maHoSoVuViec: `${batchPrefix}-CB1`, maSPDVList: [sp1] },
                { maHoSoVuViec: `${batchPrefix}-CB2`, maSPDVList: [sp1] },
            ],
        });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        cleanup.maDonList.push(...r.body.created.map((x) => x.maDonDangKy));
        cleanup.maNhanHieuList.push(r.body.created[0].maNhanHieu);
        assert.equal((await NhanHieu.count()) - nhBeforeClear, 1);
        assert.equal(r.body.created[0].maNhanHieu, r.body.created[1].maNhanHieu);
        assert.notEqual(r.body.created[0].maNhanHieu, srcDon.maNhanHieu);
        assert.equal((await NhanHieu.findByPk(r.body.created[0].maNhanHieu)).linkAnh, null);
        assert.equal((await NhanHieu.findByPk(srcDon.maNhanHieu)).linkAnh, srcBrand.linkAnh);

        const nhBeforeNullLink = await NhanHieu.count();
        r = await call(batchCloneApplications_KH, {
            sourceMaDonDangKy: srcDon.maDonDangKy,
            sharedData: {
                idKhachHang: kh.id,
                maNhanHieu: srcDon.maNhanHieu,
                nhanHieu: { linkAnh: null },
                giayUyQuyenGoc: true,
            },
            items: [{ maHoSoVuViec: `${batchPrefix}-NL1`, maSPDVList: [sp1] }],
        });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        cleanup.maDonList.push(r.body.created[0].maDonDangKy);
        cleanup.maNhanHieuList.push(r.body.created[0].maNhanHieu);
        assert.equal((await NhanHieu.count()) - nhBeforeNullLink, 1);
        assert.equal((await NhanHieu.findByPk(r.body.created[0].maNhanHieu)).linkAnh, null);
        assert.equal((await NhanHieu.findByPk(srcDon.maNhanHieu)).linkAnh, srcBrand.linkAnh);

        const nhBeforeRowClear = await NhanHieu.count();
        r = await call(batchCloneApplications_KH, {
            sourceMaDonDangKy: srcDon.maDonDangKy,
            sharedData: {
                idKhachHang: kh.id,
                maNhanHieu: srcDon.maNhanHieu,
                giayUyQuyenGoc: true,
            },
            items: [
                { maHoSoVuViec: `${batchPrefix}-RC1`, maSPDVList: [sp1] },
                { maHoSoVuViec: `${batchPrefix}-RC2`, maSPDVList: [sp1], linkAnh: "" },
            ],
        });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        cleanup.maDonList.push(...r.body.created.map((x) => x.maDonDangKy));
        cleanup.maNhanHieuList.push(r.body.created[1].maNhanHieu);
        assert.equal((await NhanHieu.count()) - nhBeforeRowClear, 1);
        assert.equal(r.body.created[0].maNhanHieu, srcDon.maNhanHieu);
        assert.equal((await NhanHieu.findByPk(r.body.created[1].maNhanHieu)).linkAnh, null);
        assert.equal((await NhanHieu.findByPk(srcDon.maNhanHieu)).linkAnh, srcBrand.linkAnh);
        console.log("✅ Test 3: batchCloneApplications_KH clearBrandImage / null linkAnh / item linkAnh='' (copy-on-write) ĐẠT");

        // =========================================================================
        // 4. Rollback nguyên tử khi dữ liệu lỗi
        // =========================================================================
        const donCountBefore = await DonDangKyNhanHieu_KH.count();
        const spdvCountBefore = await DonDK_SPDV_KH.count();
        const tlCountBefore = await TaiLieu_KH.count();
        const nhCountBefore = await NhanHieu.count();

        // 4a. Trùng maHoSoVuViec trong DB
        r = await call(batchCloneApplications_KH, {
            sharedData: {
                idKhachHang: kh.id,
                nhanHieu: { tenNhanHieu: `NH_RB1_${stamp}` },
                giayUyQuyenGoc: true,
                taiLieus: [{ tenTaiLieu: "POA", trangThai: "Đã nộp" }],
            },
            items: [
                { maHoSoVuViec: `${batchPrefix}-RB1-OK`, maSPDVList: [sp1] },
                { maHoSoVuViec: `${batchPrefix}-001`, maSPDVList: [sp1] },
            ],
        });
        assert.equal(r.status, 400);
        assert.ok(r.body.errors.some((e) => e.rowIndex === 1 && e.field === "maHoSoVuViec"));

        // 4b. Trùng nội bộ maHoSoVuViec & soDon
        r = await call(batchCloneApplications_KH, {
            sharedData: { idKhachHang: kh.id, maNhanHieu: srcDon.maNhanHieu, giayUyQuyenGoc: true },
            items: [
                { maHoSoVuViec: `${batchPrefix}-DUP`, soDon: "KH-DUP-INT", maSPDVList: [sp1] },
                { maHoSoVuViec: `${batchPrefix}-DUP`, soDon: "KH-DUP-INT", maSPDVList: [sp1] },
            ],
        });
        assert.equal(r.status, 400);
        assert.ok(r.body.errors.some((e) => e.rowIndex === 1 && e.field === "maHoSoVuViec"));
        assert.ok(r.body.errors.some((e) => e.rowIndex === 1 && e.field === "soDon"));

        // 4c. Thiếu maUyQuyen khi giayUyQuyenGoc = false
        r = await call(batchCloneApplications_KH, {
            sharedData: { idKhachHang: kh.id, maNhanHieu: srcDon.maNhanHieu, giayUyQuyenGoc: false },
            items: [{ maHoSoVuViec: `${batchPrefix}-NOGUQ`, maSPDVList: [sp1] }],
        });
        assert.equal(r.status, 400);
        assert.ok(r.body.errors.some((e) => e.rowIndex === 0 && e.field === "maUyQuyen"));

        // 4d. Ảnh Base64 lỗi
        r = await call(batchCloneApplications_KH, {
            sharedData: { idKhachHang: kh.id, maNhanHieu: srcDon.maNhanHieu, giayUyQuyenGoc: true },
            items: [
                { maHoSoVuViec: `${batchPrefix}-BI1`, maSPDVList: [sp1] },
                { maHoSoVuViec: `${batchPrefix}-BI2`, maSPDVList: [sp1], linkAnh: INVALID_IMAGE_DATA_URL },
            ],
        });
        assert.equal(r.status, 400);
        assert.ok(r.body.errors.some((e) => e.rowIndex === 1 && e.field === "linkAnh"));

        // 4e. items rỗng / > 100
        assert.equal((await call(batchCloneApplications_KH, { sharedData: {}, items: [] })).status, 400);
        const tooMany = Array.from({ length: 101 }, (_, i) => ({ maHoSoVuViec: `TM_${i}`, maSPDVList: [sp1] }));
        assert.equal((await call(batchCloneApplications_KH, { sharedData: {}, items: tooMany })).status, 400);

        assert.equal(await DonDangKyNhanHieu_KH.count(), donCountBefore);
        assert.equal(await DonDK_SPDV_KH.count(), spdvCountBefore);
        assert.equal(await TaiLieu_KH.count(), tlCountBefore);
        assert.equal(await NhanHieu.count(), nhCountBefore);
        console.log("✅ Test 4: batchCloneApplications_KH rollback nguyên tử & validate items ĐẠT");
    } finally {
        if (cleanup.maDonList.length > 0) {
            await TaiLieu_KH.destroy({ where: { maDonDangKy: { [Op.in]: cleanup.maDonList } } }).catch(() => {});
            await DonDK_SPDV_KH.destroy({ where: { maDonDangKy: { [Op.in]: cleanup.maDonList } } }).catch(() => {});
            await DonDangKyNhanHieu_KH.destroy({ where: { maDonDangKy: { [Op.in]: cleanup.maDonList } } }).catch(() => {});
        }
        if (cleanup.maNhanHieuList.length > 0) {
            const uniqueNHIds = [...new Set(cleanup.maNhanHieuList.filter(Boolean))];
            await NhanHieu.destroy({ where: { maNhanHieu: { [Op.in]: uniqueNHIds } } }).catch(() => {});
        }
        if (cleanup.guqIds.length > 0) {
            await GiayUyQuyen.destroy({ where: { id: { [Op.in]: cleanup.guqIds } } }).catch(() => {});
        }
        for (const filePath of cleanup.brandFiles) {
            try {
                if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
            } catch {
                // ignore
            }
        }
    }
}

main()
    .then(() => {
        console.log("🎉 Toàn bộ kiểm thử Sao chép & Nhân bản hàng loạt KH đều ĐẠT!");
        process.exit(0);
    })
    .catch((err) => {
        console.error("❌ Kiểm thử KH batch-clone thất bại:", err);
        process.exit(1);
    });
