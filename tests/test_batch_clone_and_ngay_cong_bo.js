/**
 * Kiểm thử tích hợp cho:
 * 1. POST /case/generate-code-case (count=1, count=5, STT nhảy cóc, validate count).
 * 2. POST /application/batch-clone (nhân bản N đơn, tái sử dụng NhanHieu, override NhanHieu,
 *    tạo DonDK_SPDV + TaiLieu, ngayCongBoDonDuKien = null, rollback nguyên tử khi trùng mã / thiếu maUyQuyen).
 * 3. POST /application/add & PUT /application/edit (ép ngayCongBoDonDuKien = null khi chưa có ngayKQThamDinhHinhThuc & ngayCongBoDon,
 *    validate GUQ, xử lý 409 SequelizeUniqueConstraintError).
 *
 * Chạy: node tests/test_batch_clone_and_ngay_cong_bo.js
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { Sequelize, Op } from "sequelize";
import { sequelize } from "../src/config/db.js";
import {
    syncDatabase,
    KhachHangCuoi,
    NhanHieu,
    SanPham_DichVu,
    DonDangKy,
    DonDK_SPDV,
    TaiLieu,
    GCN_NH,
} from "../src/models/index.js";
import { UPLOAD_ROOT_DIR } from "../src/utils/fileStorageHelper.js";
import { generateCaseCode } from "../src/controllers/hoSoVuViecController.js";
import {
    createApplication,
    updateApplication,
    batchCloneApplications,
} from "../src/controllers/donDangKyController.js";

const VALID_PNG_DATA_URL =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
const INVALID_IMAGE_DATA_URL = "data:image/png;base64,AAAA";

const call = async (handler, body = {}, user = { maNhanSu: "TEST_BATCH", role: "admin" }) => {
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
    gcnIdList: [],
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
    assert.ok(kh, "Cần ít nhất 1 KhachHangCuoi trong DB để chạy test");
    assert.ok(spdvList.length >= 1, "Cần ít nhất 1 SanPham_DichVu trong DB để chạy test");

    const sp1 = String(spdvList[0].maSPDV);
    const sp2 = String(spdvList[1]?.maSPDV || spdvList[0].maSPDV);
    const stamp = Date.now();

    try {
        // =========================================================================
        // 1. Kiểm thử generateCaseCode (count=1, count=5, STT nhảy cóc)
        // =========================================================================
        let r = await call(generateCaseCode, { maKhachHang: kh.maKhachHang });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal(r.body.idKhachHang, kh.id);
        assert.ok(Array.isArray(r.body.maHoSoVuViecList));
        assert.equal(r.body.maHoSoVuViecList.length, 1);
        assert.equal(r.body.maHoSoVuViec, r.body.maHoSoVuViecList[0]);

        r = await call(generateCaseCode, { maKhachHang: kh.maKhachHang, count: 5 });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal(r.body.maHoSoVuViecList.length, 5);
        assert.equal(r.body.maHoSoVuViec, r.body.maHoSoVuViecList[0]);

        // Tạo bản ghi nhảy cóc STT = 99000 để đảm bảo không trùng
        const jumpMaDon = `TJUMP_${stamp}`;
        const jumpMaHoSo = `${kh.maKhachHang}-99000`;
        await DonDangKy.create({
            maDonDangKy: jumpMaDon,
            maHoSo: jumpMaHoSo,
            maHoSoVuViec: jumpMaHoSo,
            idKhachHang: kh.id,
            donGoc: 0,
            loaiDon: 1,
            trangThaiDon: "Nộp đơn",
            trangThaiVuViec: "1",
        });
        cleanup.maDonList.push(jumpMaDon);

        r = await call(generateCaseCode, { maKhachHang: kh.maKhachHang, count: 5 });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.deepEqual(r.body.maHoSoVuViecList, [
            `${kh.maKhachHang}-99001`,
            `${kh.maKhachHang}-99002`,
            `${kh.maKhachHang}-99003`,
            `${kh.maKhachHang}-99004`,
            `${kh.maKhachHang}-99005`,
        ]);
        assert.equal(r.body.maHoSoVuViec, `${kh.maKhachHang}-99001`);

        for (const badCount of [0, 101, 1.5, "abc"]) {
            r = await call(generateCaseCode, { maKhachHang: kh.maKhachHang, count: badCount });
            assert.equal(r.status, 400, `count=${badCount} phải trả 400`);
        }
        console.log("✅ Test 1: generateCaseCode (count=1, count=5, nhảy cóc 99000, validate count) ĐẠT");

        // =========================================================================
        // 2. Kiểm thử createApplication & updateApplication (ngayCongBoDonDuKien, GUQ, 409)
        // =========================================================================
        const maHoSoAdd = `TADD_${stamp}`;
        const soDonAdd = `4-2026-ADD-${stamp}`;

        // 2a. GUQ bản sao thiếu maUyQuyen -> 400
        r = await call(createApplication, {
            maHoSo: `${maHoSoAdd}_BADGUQ`,
            idKhachHang: kh.id,
            nhanHieu: { tenNhanHieu: `NH_BADGUQ_${stamp}` },
            giayUyQuyenGoc: false,
            maUyQuyen: "   ",
        });
        assert.equal(r.status, 400, JSON.stringify(r.body));
        assert.equal(
            r.body.message,
            "Vui lòng nhập số đơn có giấy ủy quyền gốc hoặc chọn trạng thái nộp bản gốc sau (BAN_SAO_NOP_GOC_SAU)."
        );

        // 2b. Tạo đơn hợp lệ nhưng cố tình gửi kèm ngayCongBoDonDuKien khi chưa có ngayKQThamDinhHinhThuc & ngayCongBoDon -> ép null
        r = await call(createApplication, {
            maHoSo: maHoSoAdd,
            idKhachHang: kh.id,
            soDon: soDonAdd,
            loaiDon: 1,
            ngayNopDon: "2026-12-05",
            ngayKQThamDinhHinhThuc: null,
            ngayCongBoDon: null,
            ngayCongBoDonDuKien: "2027-03-15",
            giayUyQuyenGoc: true,
            maUyQuyen: "4-2026-SHOULD-CLEAR",
            trangThaiVuViec: "1",
            nhanHieu: { tenNhanHieu: `NH_ADD_${stamp}`, linkAnh: VALID_PNG_DATA_URL },
            maSPDVList: [sp1],
        });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        const createdDon = r.body.don;
        cleanup.maDonList.push(createdDon.maDonDangKy);
        cleanup.maNhanHieuList.push(createdDon.maNhanHieu);
        const createdDonBrand = await NhanHieu.findByPk(createdDon.maNhanHieu);
        trackBrandFile(createdDonBrand?.linkAnh);

        assert.ok(createdDon.maDonDangKy);
        assert.ok(createdDon.maNhanHieu);
        assert.equal(createdDon.soDon, soDonAdd);
        assert.equal(createdDon.maHoSoVuViec, maHoSoAdd);
        assert.equal(createdDon.ngayCongBoDonDuKien, null, "createApplication phải ép ngayCongBoDonDuKien = null");
        assert.equal(createdDon.maUyQuyen, null, "giayUyQuyenGoc = true phải ép maUyQuyen = null");

        // 2c. updateApplication cố tình gửi ngayCongBoDonDuKien khi vẫn chưa có ngayKQThamDinhHinhThuc -> ép null
        r = await call(updateApplication, {
            maDonDangKy: createdDon.maDonDangKy,
            ngayCongBoDonDuKien: "2027-04-20",
        });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal(
            (await DonDangKy.findByPk(createdDon.maDonDangKy)).ngayCongBoDonDuKien,
            null,
            "updateApplication phải ép ngayCongBoDonDuKien = null khi chưa có KQ TĐHT & ngày công bố"
        );

        // 2d. updateApplication khi có ngayKQThamDinhHinhThuc hợp lệ -> giữ nguyên ngayCongBoDonDuKien
        r = await call(updateApplication, {
            maDonDangKy: createdDon.maDonDangKy,
            ngayKQThamDinhHinhThuc: "2026-12-20",
            ngayCongBoDonDuKien: "2027-02-20",
        });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal(
            (await DonDangKy.findByPk(createdDon.maDonDangKy)).ngayCongBoDonDuKien,
            "2027-02-20"
        );

        // 2e. SequelizeUniqueConstraintError -> 409
        const origCreate = DonDangKy.create;
        DonDangKy.create = async () => {
            throw new Sequelize.UniqueConstraintError({
                errors: [{ path: "maHoSoVuViec", value: maHoSoAdd }],
            });
        };
        try {
            r = await call(createApplication, {
                maHoSo: maHoSoAdd,
                idKhachHang: kh.id,
                maNhanHieu: createdDon.maNhanHieu,
            });
            assert.equal(r.status, 409, JSON.stringify(r.body));
            assert.ok(r.body.message.includes(maHoSoAdd));
        } finally {
            DonDangKy.create = origCreate;
        }
        console.log("✅ Test 2: createApplication & updateApplication (ngayCongBoDonDuKien, GUQ, 409) ĐẠT");

        // =========================================================================
        // 3. Kiểm thử batchCloneApplications: thành công (tái sử dụng & override NhanHieu)
        // =========================================================================
        const batchPrefix = `TBATCH_${stamp}`;
        const nhCountBefore = await NhanHieu.count();

        r = await call(batchCloneApplications, {
            sourceMaDonDangKy: createdDon.maDonDangKy,
            sharedData: {
                idKhachHang: kh.id,
                loaiDon: 1,
                daiDienSHTT: "Công ty tư vấn SHTT IPAC",
                ngayTiepNhan: "2026-12-05",
                ngayXuLy: "2026-12-05",
                ngayNopDon: "2026-12-05",
                trangThaiVuViec: "1",
                maNhanHieu: createdDon.maNhanHieu,
                giayUyQuyenGoc: false,
                maUyQuyen: "", // trống -> tự lấy sourceDon.soDon
                ghiChu: "Ghi chú dùng chung",
                taiLieus: [
                    { tenTaiLieu: "Giấy ủy quyền", trangThai: "Đã nộp", linkTaiLieu: null },
                    { tenTaiLieu: "Mẫu nhãn hiệu", trangThai: "Đã nộp", linkTaiLieu: "https://example.com/logo.png" },
                ],
            },
            items: [
                {
                    maHoSoVuViec: `${batchPrefix}-00001`,
                    soDon: `4-2026-BC1-${stamp}`,
                    maSPDVList: [sp1],
                    clientsRef: "REF-01",
                },
                {
                    maHoSoVuViec: `${batchPrefix}-00002`,
                    soDon: `4-2026-BC2-${stamp}`,
                    maSPDVList: [sp1, sp2].filter((v, i, a) => a.indexOf(v) === i),
                    clientsRef: "REF-02",
                    tenNhanHieu: `NH_ADD_${stamp}`, // giống tên nhãn gốc -> vẫn tái sử dụng
                },
                {
                    maHoSoVuViec: `${batchPrefix}-00003`,
                    soDon: "",
                    maSPDVList: [sp1],
                    clientsRef: "REF-03",
                    tenNhanHieu: `NH_OVERRIDE_${stamp}`,
                    ngayNopDon: null, // chưa nộp đơn
                },
            ],
        });

        assert.equal(r.status, 201, JSON.stringify(r.body));
        assert.equal(r.body.createdCount, 3);
        assert.equal(r.body.created.length, 3);

        const createdIds = r.body.created.map((x) => x.maDonDangKy);
        cleanup.maDonList.push(...createdIds);

        const nhCountAfter = await NhanHieu.count();
        assert.equal(nhCountAfter - nhCountBefore, 1, "Chỉ được tạo thêm đúng 1 NhanHieu cho dòng override");

        assert.equal(r.body.created[0].maNhanHieu, createdDon.maNhanHieu);
        assert.equal(r.body.created[1].maNhanHieu, createdDon.maNhanHieu);
        assert.notEqual(r.body.created[2].maNhanHieu, createdDon.maNhanHieu);
        cleanup.maNhanHieuList.push(r.body.created[2].maNhanHieu);

        const dbDons = await DonDangKy.findAll({
            where: { maDonDangKy: { [Op.in]: createdIds } },
            order: [["maHoSoVuViec", "ASC"]],
        });
        assert.equal(dbDons.length, 3);

        // Dòng 0 & 1 có ngayNopDon = 2026-12-05
        for (const d of [dbDons[0], dbDons[1]]) {
            assert.equal(d.ngayHoanThanhHoSoTaiLieu_DuKien, "2027-01-05");
            assert.equal(d.ngayKQThamDinhHinhThuc_DuKien, "2027-01-05");
            assert.equal(d.trangThaiDon, "Thẩm định hình thức");
            assert.equal(d.hanXuLy, "2027-01-05");
            assert.equal(d.ngayCongBoDonDuKien, null);
            assert.equal(d.maUyQuyen, soDonAdd);
            assert.equal(d.maNhanSuCapNhap, "TEST_BATCH");
        }
        // Dòng 2 không có ngayNopDon
        assert.equal(dbDons[2].soDon, null);
        assert.equal(dbDons[2].trangThaiDon, "Nộp đơn");
        assert.equal(dbDons[2].hanXuLy, null);
        assert.equal(dbDons[2].ngayCongBoDonDuKien, null);
        assert.equal(dbDons[2].maUyQuyen, soDonAdd);

        const spdvCreatedCount = await DonDK_SPDV.count({ where: { maDonDangKy: { [Op.in]: createdIds } } });
        const tlCreatedCount = await TaiLieu.count({ where: { maDonDangKy: { [Op.in]: createdIds } } });
        const expectedSpdvCount = 1 + new Set([sp1, sp2]).size + 1;
        assert.equal(spdvCreatedCount, expectedSpdvCount);
        assert.equal(tlCreatedCount, 6);

        // 3b. Tạo mới đúng 1 NhanHieu dùng chung khi không truyền maNhanHieu
        const nhCountBeforeSharedNew = await NhanHieu.count();
        r = await call(batchCloneApplications, {
            sharedData: {
                idKhachHang: kh.id,
                nhanHieu: { tenNhanHieu: `NH_SHARED_NEW_${stamp}`, linkAnh: VALID_PNG_DATA_URL },
                giayUyQuyenGoc: true,
            },
            items: [
                { maHoSoVuViec: `${batchPrefix}-S1`, maSPDVList: [sp1] },
                { maHoSoVuViec: `${batchPrefix}-S2`, maSPDVList: [sp1] },
            ],
        });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        cleanup.maDonList.push(...r.body.created.map((x) => x.maDonDangKy));
        cleanup.maNhanHieuList.push(r.body.created[0].maNhanHieu);
        const sharedNewBrand = await NhanHieu.findByPk(r.body.created[0].maNhanHieu);
        trackBrandFile(sharedNewBrand?.linkAnh);
        assert.equal(r.body.created[0].maNhanHieu, r.body.created[1].maNhanHieu);
        assert.equal((await NhanHieu.count()) - nhCountBeforeSharedNew, 1);
        console.log("✅ Test 3: batchCloneApplications thành công & tối ưu tái sử dụng NhanHieu ĐẠT");

        // =========================================================================
        // 4. Kiểm thử rollback khi trùng maHoSoVuViec hoặc thiếu maUyQuyen
        // =========================================================================
        const donCountBeforeRollback = await DonDangKy.count();
        const spdvCountBeforeRollback = await DonDK_SPDV.count();
        const tlCountBeforeRollback = await TaiLieu.count();
        const nhCountBeforeRollback = await NhanHieu.count();

        // 4a. Dòng 1 trùng maHoSoVuViec đã tồn tại trong DB
        r = await call(batchCloneApplications, {
            sharedData: {
                idKhachHang: kh.id,
                nhanHieu: { tenNhanHieu: `NH_ROLLBACK1_${stamp}` },
                giayUyQuyenGoc: true,
                taiLieus: [{ tenTaiLieu: "Tài liệu test", trangThai: "Đã nộp" }],
            },
            items: [
                { maHoSoVuViec: `${batchPrefix}-RB1-OK`, maSPDVList: [sp1] },
                { maHoSoVuViec: `${batchPrefix}-00001`, maSPDVList: [sp1] },
            ],
        });
        assert.equal(r.status, 400, JSON.stringify(r.body));
        assert.ok(r.body.errors.some((e) => e.rowIndex === 1 && e.field === "maHoSoVuViec"));

        // 4b. Dòng 1 giayUyQuyenGoc = false và thiếu maUyQuyen
        r = await call(batchCloneApplications, {
            sharedData: {
                idKhachHang: kh.id,
                nhanHieu: { tenNhanHieu: `NH_ROLLBACK2_${stamp}` },
                giayUyQuyenGoc: false,
            },
            items: [
                { maHoSoVuViec: `${batchPrefix}-RB2-OK`, maSPDVList: [sp1], maUyQuyen: "4-2026-00001" },
                { maHoSoVuViec: `${batchPrefix}-RB2-BAD`, maSPDVList: [sp1] },
            ],
        });
        assert.equal(r.status, 400, JSON.stringify(r.body));
        assert.ok(r.body.errors.some((e) => e.rowIndex === 1 && e.field === "maUyQuyen"));

        // 4c. Trùng nội bộ trong items & sai số lượng items
        r = await call(batchCloneApplications, {
            sharedData: { idKhachHang: kh.id, maNhanHieu: createdDon.maNhanHieu, giayUyQuyenGoc: true },
            items: [
                { maHoSoVuViec: `${batchPrefix}-DUP`, soDon: "4-2026-DUP-INT", maSPDVList: [sp1] },
                { maHoSoVuViec: `${batchPrefix}-DUP`, soDon: "4-2026-DUP-INT", maSPDVList: [sp1] },
            ],
        });
        assert.equal(r.status, 400);
        assert.ok(r.body.errors.some((e) => e.rowIndex === 1 && e.field === "maHoSoVuViec"));
        assert.ok(r.body.errors.some((e) => e.rowIndex === 1 && e.field === "soDon"));

        r = await call(batchCloneApplications, { sharedData: {}, items: [] });
        assert.equal(r.status, 400);

        assert.equal(await DonDangKy.count(), donCountBeforeRollback, "Rollback thất bại: DonDangKy bị ghi sót");
        assert.equal(await DonDK_SPDV.count(), spdvCountBeforeRollback, "Rollback thất bại: DonDK_SPDV bị ghi sót");
        assert.equal(await TaiLieu.count(), tlCountBeforeRollback, "Rollback thất bại: TaiLieu bị ghi sót");
        assert.equal(await NhanHieu.count(), nhCountBeforeRollback, "Rollback thất bại: NhanHieu bị ghi sót");
        console.log("✅ Test 4: batchCloneApplications rollback toàn vẹn dữ liệu ĐẠT");

        // =========================================================================
        // 5. Sao chép đơn + xóa ảnh (createApplication, isUpdate: false)
        // =========================================================================
        const origBrandBeforeClone = await NhanHieu.findByPk(createdDon.maNhanHieu);
        assert.ok(origBrandBeforeClone?.linkAnh?.startsWith("brands/"), "Đơn gốc phải có file ảnh brands/...");
        const origBrandFilePath = path.resolve(UPLOAD_ROOT_DIR, origBrandBeforeClone.linkAnh);
        assert.ok(fs.existsSync(origBrandFilePath), "File ảnh gốc phải tồn tại trên ổ đĩa");

        for (const [idx, clearedVal] of ["", null].entries()) {
            r = await call(createApplication, {
                maHoSo: `TCLONE_CLR_${idx}_${stamp}`,
                idKhachHang: kh.id,
                maNhanHieu: createdDon.maNhanHieu,
                nhanHieu: {
                    tenNhanHieu: origBrandBeforeClone.tenNhanHieu,
                    linkAnh: clearedVal,
                },
                giayUyQuyenGoc: true,
                maSPDVList: [sp1],
            });
            assert.equal(r.status, 201, JSON.stringify(r.body));
            cleanup.maDonList.push(r.body.don.maDonDangKy);
            cleanup.maNhanHieuList.push(r.body.don.maNhanHieu);

            assert.notEqual(
                r.body.don.maNhanHieu,
                createdDon.maNhanHieu,
                "Sao chép đơn + xóa ảnh phải tạo maNhanHieu mới"
            );
            const clonedBrand = await NhanHieu.findByPk(r.body.don.maNhanHieu);
            assert.equal(clonedBrand.linkAnh, null);
            assert.equal(clonedBrand.tenNhanHieu, origBrandBeforeClone.tenNhanHieu);

            const origBrandReloaded = await NhanHieu.findByPk(createdDon.maNhanHieu);
            assert.equal(origBrandReloaded.tenNhanHieu, origBrandBeforeClone.tenNhanHieu);
            assert.equal(origBrandReloaded.linkAnh, origBrandBeforeClone.linkAnh);
            assert.ok(fs.existsSync(origBrandFilePath), "Không được xóa file vật lý của đơn gốc");
        }
        console.log("✅ Test 5: Sao chép đơn + xóa ảnh (createApplication) bảo toàn đơn gốc & file vật lý ĐẠT");

        // =========================================================================
        // 6. Tạo đơn chọn nhãn hiệu có sẵn kèm object rỗng ({ tenNhanHieu: "", linkAnh: "" })
        // =========================================================================
        const nhCountBeforeEmptyReuse = await NhanHieu.count();
        r = await call(createApplication, {
            maHoSo: `TREUSE_EMPTY_${stamp}`,
            idKhachHang: kh.id,
            maNhanHieu: createdDon.maNhanHieu,
            nhanHieu: { tenNhanHieu: "", linkAnh: "" },
            giayUyQuyenGoc: true,
            maSPDVList: [sp1],
        });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        cleanup.maDonList.push(r.body.don.maDonDangKy);
        assert.equal(r.body.don.maNhanHieu, createdDon.maNhanHieu, "Phải tái sử dụng đúng maNhanHieu cũ");
        assert.equal(await NhanHieu.count(), nhCountBeforeEmptyReuse, "Không được tạo rác NhanHieu mới");

        const origAfterEmptyReuse = await NhanHieu.findByPk(createdDon.maNhanHieu);
        assert.equal(origAfterEmptyReuse.tenNhanHieu, origBrandBeforeClone.tenNhanHieu);
        assert.equal(origAfterEmptyReuse.linkAnh, origBrandBeforeClone.linkAnh);
        console.log("✅ Test 6: Chọn nhãn hiệu có sẵn gửi kèm object rỗng tái sử dụng nguyên bản ĐẠT");

        // =========================================================================
        // 7. Sửa đơn (updateApplication, isUpdate: true) xóa ảnh trên nhãn dùng chung vs dùng riêng
        // =========================================================================
        // 7a. Dùng chung giữa 2 DonDangKy (> 1 tham chiếu) -> copy-on-write
        r = await call(updateApplication, {
            maDonDangKy: createdDon.maDonDangKy,
            nhanHieu: {
                tenNhanHieu: origBrandBeforeClone.tenNhanHieu,
                linkAnh: null,
            },
        });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const editedDon = await DonDangKy.findByPk(createdDon.maDonDangKy);
        assert.notEqual(
            editedDon.maNhanHieu,
            origBrandBeforeClone.maNhanHieu,
            "Sửa đơn xóa ảnh trên nhãn dùng chung phải tạo NhanHieu mới"
        );
        cleanup.maNhanHieuList.push(editedDon.maNhanHieu);
        assert.equal((await NhanHieu.findByPk(editedDon.maNhanHieu)).linkAnh, null);
        assert.equal(
            (await NhanHieu.findByPk(origBrandBeforeClone.maNhanHieu)).linkAnh,
            origBrandBeforeClone.linkAnh,
            "Nhãn gốc dùng chung vẫn phải giữ nguyên ảnh"
        );
        assert.ok(fs.existsSync(origBrandFilePath), "Không được xóa file vật lý khi copy-on-write");

        // 7b. Dùng chung xuyên bảng giữa 1 DonDangKy và 1 GCN_NH -> copy-on-write
        r = await call(createApplication, {
            maHoSo: `TXTABLE_DON_${stamp}`,
            idKhachHang: kh.id,
            nhanHieu: { tenNhanHieu: `NH_XTABLE_${stamp}`, linkAnh: VALID_PNG_DATA_URL },
            giayUyQuyenGoc: true,
            maSPDVList: [sp1],
        });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        const xTableDon = r.body.don;
        const xTableOrigBrand = await NhanHieu.findByPk(xTableDon.maNhanHieu);
        cleanup.maDonList.push(xTableDon.maDonDangKy);
        cleanup.maNhanHieuList.push(xTableDon.maNhanHieu);
        trackBrandFile(xTableOrigBrand?.linkAnh);

        const xTableGCN = await GCN_NH.create({
            maDonDangKy: xTableDon.maDonDangKy,
            soBang: `TEST-GCN-${stamp}`,
            idKhachHang: kh.id,
            maNhanHieu: xTableDon.maNhanHieu,
            maQuocGia: "VN",
        });
        cleanup.gcnIdList.push(xTableGCN.id);

        r = await call(updateApplication, {
            maDonDangKy: xTableDon.maDonDangKy,
            nhanHieu: {
                tenNhanHieu: xTableOrigBrand.tenNhanHieu,
                linkAnh: "",
            },
        });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const xTableDonReloaded = await DonDangKy.findByPk(xTableDon.maDonDangKy);
        assert.notEqual(
            xTableDonReloaded.maNhanHieu,
            xTableOrigBrand.maNhanHieu,
            "Nhãn dùng chung giữa DonDangKy và GCN_NH phải copy-on-write"
        );
        cleanup.maNhanHieuList.push(xTableDonReloaded.maNhanHieu);
        assert.equal((await NhanHieu.findByPk(xTableDonReloaded.maNhanHieu)).linkAnh, null);
        assert.equal((await GCN_NH.findByPk(xTableGCN.id)).maNhanHieu, xTableOrigBrand.maNhanHieu);
        assert.equal((await NhanHieu.findByPk(xTableOrigBrand.maNhanHieu)).linkAnh, xTableOrigBrand.linkAnh);

        // 7c. Dùng riêng (totalRefs === 1) -> cập nhật trực tiếp bản ghi hiện tại
        const nhCountBeforeSoloUpdate = await NhanHieu.count();
        const soloDon = r = await call(createApplication, {
            maHoSo: `TSOLO_${stamp}`,
            idKhachHang: kh.id,
            nhanHieu: { tenNhanHieu: `NH_SOLO_${stamp}`, linkAnh: VALID_PNG_DATA_URL },
            giayUyQuyenGoc: true,
            maSPDVList: [sp1],
        });
        assert.equal(soloDon.status, 201, JSON.stringify(soloDon.body));
        const soloMaDon = soloDon.body.don.maDonDangKy;
        const soloMaNH = soloDon.body.don.maNhanHieu;
        cleanup.maDonList.push(soloMaDon);
        cleanup.maNhanHieuList.push(soloMaNH);
        const soloBrandBefore = await NhanHieu.findByPk(soloMaNH);
        trackBrandFile(soloBrandBefore?.linkAnh);

        const nhCountAfterSoloCreate = await NhanHieu.count();
        assert.equal(nhCountAfterSoloCreate - nhCountBeforeSoloUpdate, 1);

        r = await call(updateApplication, {
            maDonDangKy: soloMaDon,
            nhanHieu: {
                tenNhanHieu: soloBrandBefore.tenNhanHieu,
                linkAnh: null,
            },
        });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal(await NhanHieu.count(), nhCountAfterSoloCreate, "Nhãn dùng riêng phải cập nhật trực tiếp");
        assert.equal((await DonDangKy.findByPk(soloMaDon)).maNhanHieu, soloMaNH);
        assert.equal((await NhanHieu.findByPk(soloMaNH)).linkAnh, null);
        assert.ok(
            fs.existsSync(path.resolve(UPLOAD_ROOT_DIR, soloBrandBefore.linkAnh)),
            "Không được xóa file vật lý khi clear ảnh đơn dùng riêng"
        );
        console.log("✅ Test 7: updateApplication xóa ảnh (dùng chung Don/GCN & dùng riêng) ĐẠT");

        // =========================================================================
        // 8. Nhãn hình thuần túy (laNhanHinhThuanTuy: true, tenNhanHieu: "") khi xóa ảnh
        // =========================================================================
        r = await call(createApplication, {
            maHoSo: `TPURE_ORIG_${stamp}`,
            idKhachHang: kh.id,
            nhanHieu: {
                tenNhanHieu: "",
                laNhanHinhThuanTuy: true,
                linkAnh: VALID_PNG_DATA_URL,
            },
            giayUyQuyenGoc: true,
            maSPDVList: [sp1],
        });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        const pureDon = r.body.don;
        cleanup.maDonList.push(pureDon.maDonDangKy);
        cleanup.maNhanHieuList.push(pureDon.maNhanHieu);
        const pureBrandOrig = await NhanHieu.findByPk(pureDon.maNhanHieu);
        trackBrandFile(pureBrandOrig?.linkAnh);

        // 8a. Sao chép nhãn thuần hình nhưng xóa ảnh -> HTTP 400
        r = await call(createApplication, {
            maHoSo: `TPURE_CLONE_BAD_${stamp}`,
            idKhachHang: kh.id,
            maNhanHieu: pureDon.maNhanHieu,
            nhanHieu: {
                tenNhanHieu: "",
                laNhanHinhThuanTuy: true,
                linkAnh: "",
            },
            giayUyQuyenGoc: true,
            maSPDVList: [sp1],
        });
        assert.equal(r.status, 400, JSON.stringify(r.body));
        assert.equal((await NhanHieu.findByPk(pureDon.maNhanHieu)).linkAnh, pureBrandOrig.linkAnh);

        // 8b. Cập nhật nhãn thuần hình xóa ảnh -> HTTP 400
        r = await call(updateApplication, {
            maDonDangKy: pureDon.maDonDangKy,
            nhanHieu: {
                tenNhanHieu: "",
                laNhanHinhThuanTuy: true,
                linkAnh: null,
            },
        });
        assert.equal(r.status, 400, JSON.stringify(r.body));
        assert.equal((await NhanHieu.findByPk(pureDon.maNhanHieu)).linkAnh, pureBrandOrig.linkAnh);

        // 8c. Đơn tiếp nhận IPAC (laDonTiepNhan: true) -> cho phép 201 & vẫn bảo toàn ảnh gốc
        r = await call(createApplication, {
            laDonTiepNhan: true,
            soDon: `4-2026-PURE-TN-${stamp}`,
            maNhanHieu: pureDon.maNhanHieu,
            nhanHieu: {
                tenNhanHieu: "",
                laNhanHinhThuanTuy: true,
                linkAnh: null,
            },
            maSPDVList: [sp1],
        });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        cleanup.maDonList.push(r.body.don.maDonDangKy);
        cleanup.maNhanHieuList.push(r.body.don.maNhanHieu);
        assert.notEqual(r.body.don.maNhanHieu, pureDon.maNhanHieu);
        assert.equal((await NhanHieu.findByPk(r.body.don.maNhanHieu)).linkAnh, null);
        assert.equal((await NhanHieu.findByPk(pureDon.maNhanHieu)).linkAnh, pureBrandOrig.linkAnh);
        console.log("✅ Test 8: Nhãn hình thuần túy khi xóa ảnh (400 thường / 201 tiếp nhận IPAC) ĐẠT");

        // =========================================================================
        // 9. batchCloneApplications: clearBrandImage, sharedData.nhanHieu.linkAnh = null,
        //    per-row linkAnh override & chuẩn hóa/reject Base64
        // =========================================================================
        const srcBrand = origBrandBeforeClone;
        const nhCountBeforeClearFlag = await NhanHieu.count();

        // 9a. sharedData.clearBrandImage = true -> tạo đúng 1 NhanHieu không ảnh dùng chung cho cả lô
        r = await call(batchCloneApplications, {
            sourceMaDonDangKy: createdDon.maDonDangKy,
            sharedData: {
                idKhachHang: kh.id,
                maNhanHieu: srcBrand.maNhanHieu,
                clearBrandImage: true,
                giayUyQuyenGoc: true,
            },
            items: [
                { maHoSoVuViec: `${batchPrefix}-CB1`, maSPDVList: [sp1] },
                { maHoSoVuViec: `${batchPrefix}-CB2`, maSPDVList: [sp1] },
                { maHoSoVuViec: `${batchPrefix}-CB3`, maSPDVList: [sp1], linkAnh: VALID_PNG_DATA_URL },
            ],
        });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        cleanup.maDonList.push(...r.body.created.map((x) => x.maDonDangKy));
        cleanup.maNhanHieuList.push(r.body.created[0].maNhanHieu, r.body.created[2].maNhanHieu);

        assert.equal((await NhanHieu.count()) - nhCountBeforeClearFlag, 2, "1 nhãn chung không ảnh + 1 nhãn override ảnh mới");
        assert.equal(r.body.created[0].maNhanHieu, r.body.created[1].maNhanHieu);
        assert.notEqual(r.body.created[0].maNhanHieu, srcBrand.maNhanHieu);
        assert.notEqual(r.body.created[2].maNhanHieu, r.body.created[0].maNhanHieu);
        assert.equal((await NhanHieu.findByPk(r.body.created[0].maNhanHieu)).linkAnh, null);

        const overrideBrandRow = await NhanHieu.findByPk(r.body.created[2].maNhanHieu);
        trackBrandFile(overrideBrandRow?.linkAnh);
        assert.ok(overrideBrandRow?.linkAnh?.startsWith("brands/"), "item.linkAnh Base64 phải lưu thành file brands/...");
        assert.equal((await NhanHieu.findByPk(srcBrand.maNhanHieu)).linkAnh, srcBrand.linkAnh);

        // 9b. sharedData.nhanHieu.linkAnh = null -> tạo đúng 1 NhanHieu không ảnh dùng chung
        const nhCountBeforeNullLink = await NhanHieu.count();
        r = await call(batchCloneApplications, {
            sourceMaDonDangKy: createdDon.maDonDangKy,
            sharedData: {
                idKhachHang: kh.id,
                maNhanHieu: srcBrand.maNhanHieu,
                nhanHieu: { linkAnh: null },
                giayUyQuyenGoc: true,
            },
            items: [
                { maHoSoVuViec: `${batchPrefix}-NL1`, maSPDVList: [sp1] },
                { maHoSoVuViec: `${batchPrefix}-NL2`, maSPDVList: [sp1] },
            ],
        });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        cleanup.maDonList.push(...r.body.created.map((x) => x.maDonDangKy));
        cleanup.maNhanHieuList.push(r.body.created[0].maNhanHieu);

        assert.equal((await NhanHieu.count()) - nhCountBeforeNullLink, 1);
        assert.equal(r.body.created[0].maNhanHieu, r.body.created[1].maNhanHieu);
        assert.notEqual(r.body.created[0].maNhanHieu, srcBrand.maNhanHieu);
        assert.equal((await NhanHieu.findByPk(r.body.created[0].maNhanHieu)).linkAnh, null);
        assert.equal((await NhanHieu.findByPk(srcBrand.maNhanHieu)).linkAnh, srcBrand.linkAnh);

        // 9c. Dòng riêng lẻ gửi item.linkAnh = "" khi shared vẫn giữ ảnh gốc
        const nhCountBeforeRowClear = await NhanHieu.count();
        r = await call(batchCloneApplications, {
            sourceMaDonDangKy: createdDon.maDonDangKy,
            sharedData: {
                idKhachHang: kh.id,
                maNhanHieu: srcBrand.maNhanHieu,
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

        assert.equal((await NhanHieu.count()) - nhCountBeforeRowClear, 1);
        assert.equal(r.body.created[0].maNhanHieu, srcBrand.maNhanHieu);
        assert.notEqual(r.body.created[1].maNhanHieu, srcBrand.maNhanHieu);
        assert.equal((await NhanHieu.findByPk(r.body.created[1].maNhanHieu)).linkAnh, null);
        assert.equal((await NhanHieu.findByPk(srcBrand.maNhanHieu)).linkAnh, srcBrand.linkAnh);

        // 9d. Ảnh Base64 không hợp lệ ở sharedData & item -> HTTP 400 + errors[] + rollback sạch
        const donCountBeforeBadImg = await DonDangKy.count();
        const nhCountBeforeBadImg = await NhanHieu.count();

        r = await call(batchCloneApplications, {
            sharedData: {
                idKhachHang: kh.id,
                nhanHieu: { tenNhanHieu: `NH_BAD_SHARED_${stamp}`, linkAnh: INVALID_IMAGE_DATA_URL },
                giayUyQuyenGoc: true,
            },
            items: [{ maHoSoVuViec: `${batchPrefix}-BADIMG-S`, maSPDVList: [sp1] }],
        });
        assert.equal(r.status, 400, JSON.stringify(r.body));
        assert.ok(r.body.errors.some((e) => e.rowIndex === 0 && e.field === "nhanHieu.linkAnh"));

        r = await call(batchCloneApplications, {
            sharedData: {
                idKhachHang: kh.id,
                maNhanHieu: srcBrand.maNhanHieu,
                giayUyQuyenGoc: true,
            },
            items: [
                { maHoSoVuViec: `${batchPrefix}-BADIMG-OK`, maSPDVList: [sp1] },
                { maHoSoVuViec: `${batchPrefix}-BADIMG-R`, maSPDVList: [sp1], linkAnh: INVALID_IMAGE_DATA_URL },
            ],
        });
        assert.equal(r.status, 400, JSON.stringify(r.body));
        assert.ok(r.body.errors.some((e) => e.rowIndex === 1 && e.field === "linkAnh"));

        assert.equal(await DonDangKy.count(), donCountBeforeBadImg);
        assert.equal(await NhanHieu.count(), nhCountBeforeBadImg);
        console.log("✅ Test 9: batchCloneApplications clearBrandImage / null linkAnh / Base64 normalization & validation ĐẠT");
    } finally {
        if (cleanup.gcnIdList.length > 0) {
            await GCN_NH.destroy({ where: { id: { [Op.in]: cleanup.gcnIdList } } }).catch(() => {});
        }
        if (cleanup.maDonList.length > 0) {
            await TaiLieu.destroy({ where: { maDonDangKy: { [Op.in]: cleanup.maDonList } } }).catch(() => {});
            await DonDK_SPDV.destroy({ where: { maDonDangKy: { [Op.in]: cleanup.maDonList } } }).catch(() => {});
            await DonDangKy.destroy({ where: { maDonDangKy: { [Op.in]: cleanup.maDonList } } }).catch(() => {});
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
        console.log("🎉 Tất cả kiểm thử batch-clone, generateCaseCode và ngayCongBoDonDuKien đều ĐẠT!");
        process.exit(0);
    })
    .catch((err) => {
        console.error("❌ Kiểm thử thất bại:", err);
        process.exit(1);
    });
