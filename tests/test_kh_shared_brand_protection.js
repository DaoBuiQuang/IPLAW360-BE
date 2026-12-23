/**
 * Kiểm thử tích hợp bảo vệ `NhanHieu` dùng chung (copy-on-write) & chuẩn hóa ảnh Base64
 * cho Đơn đăng ký nhãn hiệu Campuchia (KH).
 *
 * Kịch bản:
 * 1. createApplication_KH với ảnh Base64 + trường đặc thù Campuchia; Base64 lỗi -> 400 rollback; linkAnh: "" -> null.
 * 2. createApplication_KH chọn nhãn hiệu có sẵn + payload rỗng -> tái sử dụng maNhanHieu cũ;
 *    đơn tiếp nhận KH không truyền nhãn hiệu -> maNhanHieu = null.
 * 3. updateApplication_KH xóa ảnh khi nhãn dùng chung:
 *    - 3a: Dùng chung giữa 2 đơn KH -> copy-on-write, đơn 2 giữ nguyên ảnh & file vật lý.
 *    - 3b: Dùng chung xuyên bảng giữa đơn KH và đơn VN (DonDangKy) -> copy-on-write, đơn VN giữ nguyên.
 *    - 3c: Dùng chung giữa đơn KH và GCN_NH_KH (kèm soBang) -> copy-on-write, GCN_NH_KH giữ nguyên maNhanHieu cũ.
 *    - 3d: Tạo mới GCN_NH_KH trong updateApplication_KH khi gửi kèm soBang -> nhận đúng resolvedUpdatedMaNhanHieu.
 * 4. updateApplication_KH xóa ảnh khi nhãn dùng riêng (totalRefs === 1) -> cập nhật trực tiếp, không tạo rác, không xóa file;
 *    ảnh Base64 lỗi -> 400 rollback.
 * 5. updateApplication_KH trên đơn tiếp nhận KH (maNhanHieu = null) bổ sung nhãn + ảnh Base64 -> tạo mới NhanHieu & gán maNhanHieu.
 *
 * Chạy: node tests/test_kh_shared_brand_protection.js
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
    DonDangKy,
    DonDangKyNhanHieu_KH,
    DonDK_SPDV_KH,
    TaiLieu_KH,
    GCN_NH_KH,
} from "../src/models/index.js";
import { UPLOAD_ROOT_DIR } from "../src/utils/fileStorageHelper.js";
import {
    createApplication_KH,
    updateApplication_KH,
} from "../src/controllers/KH/donDangKyNhanHieu_KHController.js";

const VALID_PNG_DATA_URL =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
const INVALID_IMAGE_DATA_URL = "data:image/png;base64,AAAA";

const call = async (handler, body = {}, user = { maNhanSu: "TEST_KH_BRAND", role: "admin" }) => {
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
    maDonKHList: [],
    maDonVNList: [],
    gcnKHIdList: [],
    maNhanHieuList: [],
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
    const spdv = await SanPham_DichVu.findOne({ order: [["maSPDV", "ASC"]] });
    assert.ok(kh, "Cần ít nhất 1 KhachHangCuoi trong DB để chạy test");
    assert.ok(spdv, "Cần ít nhất 1 SanPham_DichVu trong DB để chạy test");

    const sampleSPDV = String(spdv.maSPDV);
    const stamp = Date.now();
    const needsLocalAgent = Boolean(kh.maQuocGia && String(kh.maQuocGia).trim().toUpperCase() !== "KH");
    const agentFields = needsLocalAgent
        ? {
              daiDienSHTT: "IPAC Cambodia Agent Test",
              diaChiGiaoDichDaiDienKH: "Phnom Penh, Cambodia",
          }
        : {};

    try {
        // =========================================================================
        // 1. createApplication_KH với ảnh Base64 + trường đặc thù KH + edge cases
        // =========================================================================
        const khSpecialFields = {
            loaiDauHieu: "CHU",
            mauSacYeuCauBaoHo: "Đỏ và Trắng",
            maPhanLoaiVienna: "26.1.1",
            phienAm: "AI-PI-E-SI",
            dichNghia: "Nhãn hiệu thử nghiệm",
            tuyenBoLoaiTruBaoHo: "Không bảo hộ riêng từ 'Test'",
        };

        let r = await call(createApplication_KH, {
            maHoSo: `TKH_B1_${stamp}`,
            idKhachHang: kh.id,
            ...agentFields,
            ...khSpecialFields,
            giayUyQuyenGoc: true,
            maSPDVList: [sampleSPDV],
            nhanHieu: {
                tenNhanHieu: `NH_KH_B1_${stamp}`,
                linkAnh: VALID_PNG_DATA_URL,
            },
        });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        const don1 = r.body.don;
        cleanup.maDonKHList.push(don1.maDonDangKy);
        cleanup.maNhanHieuList.push(don1.maNhanHieu);

        const brand1 = await NhanHieu.findByPk(don1.maNhanHieu);
        assert.ok(brand1, "Phải tạo được bản ghi NhanHieu");
        assert.match(brand1.linkAnh || "", /^brands\/[0-9a-f-]+\.png$/i, `linkAnh phải là relative path brands/*.png, thực tế: ${brand1.linkAnh}`);
        trackBrandFile(brand1.linkAnh);
        const brand1FilePath = path.resolve(UPLOAD_ROOT_DIR, brand1.linkAnh);
        assert.ok(fs.existsSync(brand1FilePath), "File ảnh Base64 phải tồn tại trong uploads/brands/");

        const don1Reloaded = await DonDangKyNhanHieu_KH.findByPk(don1.maDonDangKy);
        for (const [k, v] of Object.entries(khSpecialFields)) {
            assert.equal(don1Reloaded[k], v, `Trường đặc thù KH '${k}' phải được lưu nguyên vẹn`);
        }

        // 1b. Base64 lỗi -> HTTP 400 + rollback sạch
        const donCountBeforeBad = await DonDangKyNhanHieu_KH.count();
        const nhCountBeforeBad = await NhanHieu.count();
        r = await call(createApplication_KH, {
            maHoSo: `TKH_BADIMG_${stamp}`,
            idKhachHang: kh.id,
            ...agentFields,
            giayUyQuyenGoc: true,
            maSPDVList: [sampleSPDV],
            nhanHieu: {
                tenNhanHieu: `NH_KH_BAD_${stamp}`,
                linkAnh: INVALID_IMAGE_DATA_URL,
            },
        });
        assert.equal(r.status, 400, JSON.stringify(r.body));
        assert.equal(await DonDangKyNhanHieu_KH.count(), donCountBeforeBad, "Rollback thất bại: DonDangKyNhanHieu_KH bị ghi sót");
        assert.equal(await NhanHieu.count(), nhCountBeforeBad, "Rollback thất bại: NhanHieu bị ghi sót");

        // 1c. linkAnh: "" -> lưu null sạch sẽ
        r = await call(createApplication_KH, {
            maHoSo: `TKH_EMPTYIMG_${stamp}`,
            idKhachHang: kh.id,
            ...agentFields,
            giayUyQuyenGoc: true,
            maSPDVList: [sampleSPDV],
            nhanHieu: {
                tenNhanHieu: `NH_KH_EMPTY_${stamp}`,
                linkAnh: "",
            },
        });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        cleanup.maDonKHList.push(r.body.don.maDonDangKy);
        cleanup.maNhanHieuList.push(r.body.don.maNhanHieu);
        assert.equal((await NhanHieu.findByPk(r.body.don.maNhanHieu)).linkAnh, null, "linkAnh: '' phải lưu null");
        console.log("✅ Test 1: createApplication_KH Base64, trường đặc thù KH, reject invalid Base64, linkAnh='' -> null ĐẠT");

        // =========================================================================
        // 2. Chọn nhãn hiệu có sẵn kèm payload rỗng & đơn tiếp nhận không nhãn hiệu
        // =========================================================================
        const nhCountBeforeReuse = await NhanHieu.count();
        r = await call(createApplication_KH, {
            maHoSo: `TKH_REUSE_${stamp}`,
            idKhachHang: kh.id,
            ...agentFields,
            giayUyQuyenGoc: true,
            maSPDVList: [sampleSPDV],
            maNhanHieu: don1.maNhanHieu,
            nhanHieu: { tenNhanHieu: "", linkAnh: "" },
        });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        const don2 = r.body.don;
        cleanup.maDonKHList.push(don2.maDonDangKy);

        assert.equal(don2.maNhanHieu, don1.maNhanHieu, "Phải tái sử dụng nguyên maNhanHieu cũ");
        assert.equal(await NhanHieu.count(), nhCountBeforeReuse, "Không được tạo NhanHieu mới khi tái sử dụng payload rỗng");
        const brand1AfterReuse = await NhanHieu.findByPk(don1.maNhanHieu);
        assert.equal(brand1AfterReuse.tenNhanHieu, brand1.tenNhanHieu, "Không được xóa trắng tenNhanHieu gốc");
        assert.equal(brand1AfterReuse.linkAnh, brand1.linkAnh, "Không được xóa trắng linkAnh gốc");

        // Đơn tiếp nhận KH không truyền nhãn hiệu -> maNhanHieu = null
        r = await call(createApplication_KH, {
            laDonTiepNhan: true,
            soDon: `KH-TN-NOBRAND-${stamp}`,
            maSPDVList: [sampleSPDV],
        });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        const donTiepNhan = r.body.don;
        cleanup.maDonKHList.push(donTiepNhan.maDonDangKy);
        assert.equal(donTiepNhan.maNhanHieu, null, "Đơn tiếp nhận KH không nhập nhãn hiệu phải giữ maNhanHieu = null");
        console.log("✅ Test 2: Tái sử dụng nhãn hiệu có sẵn (payload rỗng) & đơn tiếp nhận KH maNhanHieu = null ĐẠT");

        // =========================================================================
        // 3. updateApplication_KH xóa ảnh khi nhãn dùng chung
        // =========================================================================
        // 3a. Dùng chung giữa 2 đơn KH (don1 & don2)
        r = await call(updateApplication_KH, {
            maDonDangKy: don1.maDonDangKy,
            nhanHieu: {
                tenNhanHieu: brand1.tenNhanHieu,
                linkAnh: "",
            },
        });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const don1AfterClear = await DonDangKyNhanHieu_KH.findByPk(don1.maDonDangKy);
        assert.notEqual(don1AfterClear.maNhanHieu, brand1.maNhanHieu, "Xóa ảnh trên nhãn dùng chung 2 đơn KH phải copy-on-write");
        cleanup.maNhanHieuList.push(don1AfterClear.maNhanHieu);
        assert.equal((await NhanHieu.findByPk(don1AfterClear.maNhanHieu)).linkAnh, null);

        const don2Reloaded = await DonDangKyNhanHieu_KH.findByPk(don2.maDonDangKy);
        assert.equal(don2Reloaded.maNhanHieu, brand1.maNhanHieu, "Đơn KH còn lại phải giữ nguyên maNhanHieu cũ");
        assert.equal((await NhanHieu.findByPk(brand1.maNhanHieu)).linkAnh, brand1.linkAnh, "linkAnh gốc phải giữ nguyên");
        assert.ok(fs.existsSync(brand1FilePath), "Không được xóa file vật lý của nhãn dùng chung");

        // 3b. Dùng chung xuyên bảng giữa 1 đơn KH và 1 đơn VN (DonDangKy)
        r = await call(createApplication_KH, {
            maHoSo: `TKH_XVN_${stamp}`,
            idKhachHang: kh.id,
            ...agentFields,
            giayUyQuyenGoc: true,
            maSPDVList: [sampleSPDV],
            nhanHieu: {
                tenNhanHieu: `NH_KH_XVN_${stamp}`,
                linkAnh: VALID_PNG_DATA_URL,
            },
        });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        const donKHXVN = r.body.don;
        cleanup.maDonKHList.push(donKHXVN.maDonDangKy);
        cleanup.maNhanHieuList.push(donKHXVN.maNhanHieu);
        const brandXVN = await NhanHieu.findByPk(donKHXVN.maNhanHieu);
        trackBrandFile(brandXVN.linkAnh);

        const maDonVN = `TVN_XKH_${stamp}`;
        await DonDangKy.create({
            maDonDangKy: maDonVN,
            maHoSo: maDonVN,
            maHoSoVuViec: maDonVN,
            idKhachHang: kh.id,
            maNhanHieu: donKHXVN.maNhanHieu,
            donGoc: 0,
            loaiDon: 1,
            trangThaiDon: "Nộp đơn",
            trangThaiVuViec: "1",
        });
        cleanup.maDonVNList.push(maDonVN);

        r = await call(updateApplication_KH, {
            maDonDangKy: donKHXVN.maDonDangKy,
            nhanHieu: {
                tenNhanHieu: brandXVN.tenNhanHieu,
                linkAnh: "",
            },
        });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const donKHXVNReloaded = await DonDangKyNhanHieu_KH.findByPk(donKHXVN.maDonDangKy);
        assert.notEqual(donKHXVNReloaded.maNhanHieu, brandXVN.maNhanHieu, "Dùng chung giữa đơn KH & đơn VN phải copy-on-write");
        cleanup.maNhanHieuList.push(donKHXVNReloaded.maNhanHieu);
        assert.equal((await NhanHieu.findByPk(donKHXVNReloaded.maNhanHieu)).linkAnh, null);
        assert.equal((await DonDangKy.findByPk(maDonVN)).maNhanHieu, brandXVN.maNhanHieu, "Đơn VN phải giữ nguyên maNhanHieu cũ");
        assert.equal((await NhanHieu.findByPk(brandXVN.maNhanHieu)).linkAnh, brandXVN.linkAnh, "linkAnh đơn VN phải giữ nguyên");

        // 3c. Dùng chung giữa đơn KH và GCN_NH_KH (kể cả khi gửi kèm soBang khi cập nhật)
        r = await call(createApplication_KH, {
            maHoSo: `TKH_XGCN_${stamp}`,
            idKhachHang: kh.id,
            ...agentFields,
            giayUyQuyenGoc: true,
            maSPDVList: [sampleSPDV],
            nhanHieu: {
                tenNhanHieu: `NH_KH_XGCN_${stamp}`,
                linkAnh: VALID_PNG_DATA_URL,
            },
        });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        const donKHGCN = r.body.don;
        cleanup.maDonKHList.push(donKHGCN.maDonDangKy);
        cleanup.maNhanHieuList.push(donKHGCN.maNhanHieu);
        const brandXGCN = await NhanHieu.findByPk(donKHGCN.maNhanHieu);
        trackBrandFile(brandXGCN.linkAnh);

        const gcnKH = await GCN_NH_KH.create({
            maDonDangKy: donKHGCN.maDonDangKy,
            soBang: `KH-GCN-${stamp}`,
            idKhachHang: kh.id,
            maNhanHieu: donKHGCN.maNhanHieu,
            maQuocGia: "KH",
        });
        cleanup.gcnKHIdList.push(gcnKH.id);
        await donKHGCN.update({ idGCN_NH: gcnKH.id });

        r = await call(updateApplication_KH, {
            maDonDangKy: donKHGCN.maDonDangKy,
            soBang: `KH-GCN-${stamp}`,
            nhanHieu: {
                tenNhanHieu: brandXGCN.tenNhanHieu,
                linkAnh: "",
            },
        });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const donKHGCNReloaded = await DonDangKyNhanHieu_KH.findByPk(donKHGCN.maDonDangKy);
        assert.notEqual(donKHGCNReloaded.maNhanHieu, brandXGCN.maNhanHieu, "Dùng chung giữa đơn KH & GCN_NH_KH phải copy-on-write");
        cleanup.maNhanHieuList.push(donKHGCNReloaded.maNhanHieu);
        assert.equal((await NhanHieu.findByPk(donKHGCNReloaded.maNhanHieu)).linkAnh, null);
        assert.equal((await GCN_NH_KH.findByPk(gcnKH.id)).maNhanHieu, brandXGCN.maNhanHieu, "GCN_NH_KH phải giữ nguyên maNhanHieu cũ");
        assert.equal((await NhanHieu.findByPk(brandXGCN.maNhanHieu)).linkAnh, brandXGCN.linkAnh, "Ảnh trên GCN_NH_KH phải giữ nguyên");

        // 3d. Nhánh tạo mới GCN_NH_KH trong updateApplication_KH khi gửi kèm soBang -> nhận đúng resolvedUpdatedMaNhanHieu
        r = await call(updateApplication_KH, {
            maDonDangKy: don2.maDonDangKy,
            soBang: `KH-NEWGCN-${stamp}`,
        });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const don2WithGCN = await DonDangKyNhanHieu_KH.findByPk(don2.maDonDangKy);
        assert.ok(don2WithGCN.idGCN_NH, "Phải tạo được GCN_NH_KH mới");
        cleanup.gcnKHIdList.push(don2WithGCN.idGCN_NH);
        const createdGCN2 = await GCN_NH_KH.findByPk(don2WithGCN.idGCN_NH);
        assert.equal(createdGCN2.maNhanHieu, don2.maNhanHieu, "GCN_NH_KH tạo mới phải nhận đúng resolvedUpdatedMaNhanHieu");
        console.log("✅ Test 3: updateApplication_KH copy-on-write (KH-KH, KH-VN, KH-GCN_NH_KH) & tạo mới GCN_NH_KH ĐẠT");

        // =========================================================================
        // 4. updateApplication_KH xóa ảnh khi nhãn dùng riêng (totalRefs === 1)
        // =========================================================================
        r = await call(createApplication_KH, {
            maHoSo: `TKH_SOLO_${stamp}`,
            idKhachHang: kh.id,
            ...agentFields,
            giayUyQuyenGoc: true,
            maSPDVList: [sampleSPDV],
            nhanHieu: {
                tenNhanHieu: `NH_KH_SOLO_${stamp}`,
                linkAnh: VALID_PNG_DATA_URL,
            },
        });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        const soloDon = r.body.don;
        cleanup.maDonKHList.push(soloDon.maDonDangKy);
        cleanup.maNhanHieuList.push(soloDon.maNhanHieu);
        const soloBrandBefore = await NhanHieu.findByPk(soloDon.maNhanHieu);
        trackBrandFile(soloBrandBefore.linkAnh);
        const soloFilePath = path.resolve(UPLOAD_ROOT_DIR, soloBrandBefore.linkAnh);

        const nhCountBeforeSoloClear = await NhanHieu.count();
        r = await call(updateApplication_KH, {
            maDonDangKy: soloDon.maDonDangKy,
            nhanHieu: {
                tenNhanHieu: soloBrandBefore.tenNhanHieu,
                linkAnh: "",
            },
        });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal(await NhanHieu.count(), nhCountBeforeSoloClear, "Nhãn dùng riêng phải cập nhật trực tiếp, không tạo rác");
        assert.equal((await DonDangKyNhanHieu_KH.findByPk(soloDon.maDonDangKy)).maNhanHieu, soloDon.maNhanHieu);
        assert.equal((await NhanHieu.findByPk(soloDon.maNhanHieu)).linkAnh, null);
        assert.ok(fs.existsSync(soloFilePath), "Không được xóa file vật lý khi clear ảnh đơn dùng riêng");

        // 4b. Ảnh Base64 sai định dạng khi update -> 400 + rollback
        r = await call(updateApplication_KH, {
            maDonDangKy: soloDon.maDonDangKy,
            nhanHieu: {
                tenNhanHieu: `NH_KH_SOLO_SHOULD_NOT_SAVE_${stamp}`,
                linkAnh: INVALID_IMAGE_DATA_URL,
            },
        });
        assert.equal(r.status, 400, JSON.stringify(r.body));
        assert.equal((await NhanHieu.findByPk(soloDon.maNhanHieu)).tenNhanHieu, soloBrandBefore.tenNhanHieu);
        console.log("✅ Test 4: updateApplication_KH nhãn dùng riêng (totalRefs === 1) & reject Base64 lỗi ĐẠT");

        // =========================================================================
        // 5. Đơn tiếp nhận KH (maNhanHieu = null) bổ sung nhãn hiệu + ảnh Base64
        // =========================================================================
        const nhCountBeforeTNUpdate = await NhanHieu.count();
        r = await call(updateApplication_KH, {
            maDonDangKy: donTiepNhan.maDonDangKy,
            nhanHieu: {
                tenNhanHieu: `NH_KH_TN_ADDED_${stamp}`,
                linkAnh: VALID_PNG_DATA_URL,
            },
        });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const donTNReloaded = await DonDangKyNhanHieu_KH.findByPk(donTiepNhan.maDonDangKy);
        assert.ok(donTNReloaded.maNhanHieu, "Đơn tiếp nhận KH phải được gán maNhanHieu mới");
        cleanup.maNhanHieuList.push(donTNReloaded.maNhanHieu);
        assert.equal((await NhanHieu.count()) - nhCountBeforeTNUpdate, 1);

        const tnBrand = await NhanHieu.findByPk(donTNReloaded.maNhanHieu);
        assert.equal(tnBrand.tenNhanHieu, `NH_KH_TN_ADDED_${stamp}`);
        assert.match(tnBrand.linkAnh || "", /^brands\/[0-9a-f-]+\.png$/i);
        trackBrandFile(tnBrand.linkAnh);
        assert.ok(fs.existsSync(path.resolve(UPLOAD_ROOT_DIR, tnBrand.linkAnh)));
        console.log("✅ Test 5: Đơn tiếp nhận KH bổ sung tên/ảnh nhãn hiệu tạo mới NhanHieu & gán maNhanHieu ĐẠT");
    } finally {
        if (cleanup.maDonKHList.length > 0) {
            await TaiLieu_KH.destroy({ where: { maDonDangKy: { [Op.in]: cleanup.maDonKHList } } }).catch(() => {});
            await DonDK_SPDV_KH.destroy({ where: { maDonDangKy: { [Op.in]: cleanup.maDonKHList } } }).catch(() => {});
            await DonDangKyNhanHieu_KH.destroy({ where: { maDonDangKy: { [Op.in]: cleanup.maDonKHList } } }).catch(() => {});
        }
        if (cleanup.maDonVNList.length > 0) {
            await DonDangKy.destroy({ where: { maDonDangKy: { [Op.in]: cleanup.maDonVNList } } }).catch(() => {});
        }
        if (cleanup.gcnKHIdList.length > 0) {
            await GCN_NH_KH.destroy({ where: { id: { [Op.in]: cleanup.gcnKHIdList } } }).catch(() => {});
        }
        if (cleanup.maNhanHieuList.length > 0) {
            const uniqueNHIds = [...new Set(cleanup.maNhanHieuList.filter(Boolean))];
            await NhanHieu.destroy({ where: { maNhanHieu: { [Op.in]: uniqueNHIds } } }).catch(() => {});
        }
        for (const filePath of cleanup.brandFiles) {
            try {
                if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
            } catch {
                // ignore cleanup errors
            }
        }
    }
}

main()
    .then(() => {
        console.log("🎉 Tất cả 5 kịch bản kiểm thử bảo vệ NhanHieu dùng chung (KH) đều ĐẠT!");
        process.exit(0);
    })
    .catch((err) => {
        console.error("❌ Kiểm thử thất bại:", err);
        process.exit(1);
    });
