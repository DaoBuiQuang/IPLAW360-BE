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
} from "../src/models/index.js";
import { generateCaseCode } from "../src/controllers/hoSoVuViecController.js";
import {
    createApplication,
    updateApplication,
    batchCloneApplications,
} from "../src/controllers/donDangKyController.js";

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
            "Vui lòng nhập số đơn có giấy ủy quyền gốc khi sử dụng bản sao giấy ủy quyền."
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
            nhanHieu: { tenNhanHieu: `NH_ADD_${stamp}`, linkAnh: "data:image/png;base64,AAAA" },
            maSPDVList: [sp1],
        });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        const createdDon = r.body.don;
        cleanup.maDonList.push(createdDon.maDonDangKy);
        cleanup.maNhanHieuList.push(createdDon.maNhanHieu);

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
                nhanHieu: { tenNhanHieu: `NH_SHARED_NEW_${stamp}`, linkAnh: "data:image/png;base64,BBBB" },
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
    } finally {
        if (cleanup.maDonList.length > 0) {
            await TaiLieu.destroy({ where: { maDonDangKy: { [Op.in]: cleanup.maDonList } } }).catch(() => {});
            await DonDK_SPDV.destroy({ where: { maDonDangKy: { [Op.in]: cleanup.maDonList } } }).catch(() => {});
            await DonDangKy.destroy({ where: { maDonDangKy: { [Op.in]: cleanup.maDonList } } }).catch(() => {});
        }
        if (cleanup.maNhanHieuList.length > 0) {
            await NhanHieu.destroy({ where: { maNhanHieu: { [Op.in]: cleanup.maNhanHieuList } } }).catch(() => {});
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
