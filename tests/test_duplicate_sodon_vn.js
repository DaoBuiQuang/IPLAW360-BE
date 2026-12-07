/**
 * Kiểm thử chặn trùng soDon khi tạo mới (createApplication) & đồng bộ batchCloneApplications:
 * 1. createApplication với soDon = null / "   " -> 201.
 * 2. createApplication với soDon mới -> 201.
 * 3. createApplication với soDon trùng chính xác và trùng biến thể (khoảng trắng, dấu '-', hoa-thường) -> 409 + rollback sạch (không sinh NhanHieu, TaiLieu, DonDK_SPDV rác).
 * 4. createApplication trùng đơn IPAC không có maHoSoVuViec -> 409 fallback về maDonDangKy.
 * 5. createApplication với soDon chỉ tồn tại ở đơn daXoa = true hoặc donGoc = 1 -> 201.
 * 6. batchCloneApplications: chặn biến thể soDon trùng đơn đang hoạt động / trùng nội bộ (rollback toàn bộ), và cho phép khi chỉ trùng ở daXoa = true hoặc donGoc = 1.
 *
 * Chạy: node tests/test_duplicate_sodon_vn.js
 */
import assert from "node:assert/strict";
import { Op } from "sequelize";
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
import {
    createApplication,
    batchCloneApplications,
} from "../src/controllers/donDangKyController.js";

const call = async (handler, body = {}, user = { maNhanSu: "TEST_SODON", role: "admin" }) => {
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
    const spdv = await SanPham_DichVu.findOne({ order: [["maSPDV", "ASC"]] });
    assert.ok(kh, "Cần ít nhất 1 KhachHangCuoi trong DB để chạy test");
    assert.ok(spdv, "Cần ít nhất 1 SanPham_DichVu trong DB để chạy test");

    const sp1 = String(spdv.maSPDV);
    const stamp = Date.now();

    try {
        // 1. Tạo đơn với soDon null & chuỗi rỗng -> 201
        let r = await call(createApplication, {
            maHoSo: `TSD_NULL_${stamp}`,
            idKhachHang: kh.id,
            soDon: null,
            nhanHieu: { tenNhanHieu: `NH_NULL_${stamp}` },
            maSPDVList: [sp1],
        });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        cleanup.maDonList.push(r.body.don.maDonDangKy);
        cleanup.maNhanHieuList.push(r.body.don.maNhanHieu);

        r = await call(createApplication, {
            maHoSo: `TSD_EMPTY_${stamp}`,
            idKhachHang: kh.id,
            soDon: "   ",
            nhanHieu: { tenNhanHieu: `NH_EMPTY_${stamp}` },
            maSPDVList: [sp1],
        });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        cleanup.maDonList.push(r.body.don.maDonDangKy);
        cleanup.maNhanHieuList.push(r.body.don.maNhanHieu);
        console.log("✅ Test 1: Tạo đơn với soDon null / rỗng -> 201 ĐẠT");

        // 2. Tạo đơn mới với soDon chưa tồn tại -> 201
        const activeMaHoSo = `TSD_ACTIVE_${stamp}`;
        const activeSoDon = `4-2026-DUPTEST-${stamp}`;
        r = await call(createApplication, {
            maHoSo: activeMaHoSo,
            idKhachHang: kh.id,
            soDon: activeSoDon,
            nhanHieu: { tenNhanHieu: `NH_ACTIVE_${stamp}` },
            maSPDVList: [sp1],
        });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        const activeDon = r.body.don;
        cleanup.maDonList.push(activeDon.maDonDangKy);
        cleanup.maNhanHieuList.push(activeDon.maNhanHieu);
        console.log("✅ Test 2: Tạo đơn mới với soDon chưa tồn tại -> 201 ĐẠT");

        // 3 & 4. Trùng chính xác & trùng biến thể (dấu '-', khoảng trắng, hoa-thường) -> 409 & không tạo rác
        const countsBefore = {
            don: await DonDangKy.count(),
            nh: await NhanHieu.count(),
            tl: await TaiLieu.count(),
            spdv: await DonDK_SPDV.count(),
        };

        const variants = [
            activeSoDon,
            ` 4 2026 duptest ${stamp} `,
            `42026DUPTEST${stamp}`,
        ];

        for (let i = 0; i < variants.length; i += 1) {
            const variant = variants[i];
            r = await call(createApplication, {
                maHoSo: `TSD_DUPVAR_${i}_${stamp}`,
                idKhachHang: kh.id,
                soDon: variant,
                nhanHieu: { tenNhanHieu: `NH_ORPHAN_${i}_${stamp}`, linkAnh: "data:image/png;base64,ORPHAN" },
                taiLieus: [{ tenTaiLieu: "Tài liệu rác", trangThai: "Đã nộp" }],
                maSPDVList: [sp1],
            });
            assert.equal(r.status, 409, `Biến thể "${variant}" phải trả 409, nhận ${r.status}: ${JSON.stringify(r.body)}`);
            assert.equal(
                r.body.message,
                `Số đơn "${variant.trim()}" đã tồn tại ở hồ sơ "${activeMaHoSo}".`
            );
        }

        assert.equal(await DonDangKy.count(), countsBefore.don, "Không được tạo DonDangKy rác khi trùng soDon");
        assert.equal(await NhanHieu.count(), countsBefore.nh, "Không được tạo NhanHieu rác khi trùng soDon");
        assert.equal(await TaiLieu.count(), countsBefore.tl, "Không được tạo TaiLieu rác khi trùng soDon");
        assert.equal(await DonDK_SPDV.count(), countsBefore.spdv, "Không được tạo DonDK_SPDV rác khi trùng soDon");
        console.log("✅ Test 3 & 4: Chặn trùng chính xác & biến thể soDon -> 409, không tạo dữ liệu rác ĐẠT");

        // 5. Trùng với đơn tiếp nhận IPAC không có maHoSoVuViec -> fallback maDonDangKy
        const ipacSoDon = `4-2026-IPAC-${stamp}`;
        r = await call(createApplication, {
            laDonTiepNhan: true,
            soDon: ipacSoDon,
            maSPDVList: [sp1],
        });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        const ipacDon = r.body.don;
        cleanup.maDonList.push(ipacDon.maDonDangKy);

        r = await call(createApplication, {
            maHoSo: `TSD_IPAC_DUP_${stamp}`,
            idKhachHang: kh.id,
            soDon: ipacSoDon,
            nhanHieu: { tenNhanHieu: `NH_IPAC_DUP_${stamp}` },
        });
        assert.equal(r.status, 409, JSON.stringify(r.body));
        assert.equal(
            r.body.message,
            `Số đơn "${ipacSoDon}" đã tồn tại ở hồ sơ "${ipacDon.maDonDangKy}".`
        );
        console.log("✅ Test 5: Trùng soDon đơn không có maHoSoVuViec -> 409 fallback maDonDangKy ĐẠT");

        // 6 & 7. soDon chỉ tồn tại ở bản ghi daXoa = true hoặc donGoc = 1 -> vẫn cho phép tạo (201)
        const deletedSoDon = `4-2026-DELETED-${stamp}`;
        const deletedMaDon = `TDEL_${stamp}`;
        await DonDangKy.create({
            maDonDangKy: deletedMaDon,
            maHoSo: `HS_DEL_${stamp}`,
            maHoSoVuViec: `HS_DEL_${stamp}`,
            soDon: deletedSoDon,
            idKhachHang: kh.id,
            donGoc: 0,
            daXoa: true,
            loaiDon: 1,
            trangThaiDon: "Nộp đơn",
            trangThaiVuViec: "1",
        });
        cleanup.maDonList.push(deletedMaDon);

        const frozenSoDon = `4-2026-FROZEN-${stamp}`;
        const frozenMaDon = `TFROZEN_${stamp}`;
        await DonDangKy.create({
            maDonDangKy: frozenMaDon,
            maHoSo: `HS_FRZ_${stamp}`,
            maHoSoVuViec: `HS_FRZ_${stamp}`,
            soDon: frozenSoDon,
            idKhachHang: kh.id,
            donGoc: 1,
            daXoa: false,
            loaiDon: 1,
            trangThaiDon: "Đã sửa đổi",
            trangThaiVuViec: "1",
        });
        cleanup.maDonList.push(frozenMaDon);

        r = await call(createApplication, {
            maHoSo: `TSD_REUSE_DEL_${stamp}`,
            idKhachHang: kh.id,
            soDon: deletedSoDon,
            nhanHieu: { tenNhanHieu: `NH_RDEL_${stamp}` },
        });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        cleanup.maDonList.push(r.body.don.maDonDangKy);
        cleanup.maNhanHieuList.push(r.body.don.maNhanHieu);

        r = await call(createApplication, {
            maHoSo: `TSD_REUSE_FRZ_${stamp}`,
            idKhachHang: kh.id,
            soDon: frozenSoDon,
            nhanHieu: { tenNhanHieu: `NH_RFRZ_${stamp}` },
        });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        cleanup.maDonList.push(r.body.don.maDonDangKy);
        cleanup.maNhanHieuList.push(r.body.don.maNhanHieu);
        console.log("✅ Test 6 & 7: Cho phép tạo mới khi soDon chỉ ở đơn daXoa=true hoặc donGoc=1 -> 201 ĐẠT");

        // 8. Đồng bộ batchCloneApplications
        const donCountBeforeBatch = await DonDangKy.count();

        // 8a. Biến thể soDon trùng đơn đang hoạt động -> 400 + rollback toàn bộ
        r = await call(batchCloneApplications, {
            sharedData: {
                idKhachHang: kh.id,
                maNhanHieu: activeDon.maNhanHieu,
                giayUyQuyenGoc: true,
            },
            items: [
                { maHoSoVuViec: `TBC_OK_${stamp}`, soDon: `4-2026-BCOK-${stamp}`, maSPDVList: [sp1] },
                { maHoSoVuViec: `TBC_DUP_${stamp}`, soDon: `4 2026 duptest ${stamp}`, maSPDVList: [sp1] },
            ],
        });
        assert.equal(r.status, 400, JSON.stringify(r.body));
        const dupErr = r.body.errors.find((e) => e.rowIndex === 1 && e.field === "soDon");
        assert.ok(dupErr, JSON.stringify(r.body));
        assert.equal(
            dupErr.message,
            `Số đơn "4 2026 duptest ${stamp}" đã tồn tại ở hồ sơ "${activeMaHoSo}".`
        );
        assert.equal(await DonDangKy.count(), donCountBeforeBatch);

        // 8b. Trùng biến thể nội bộ trong cùng items -> 400 + rollback
        r = await call(batchCloneApplications, {
            sharedData: {
                idKhachHang: kh.id,
                maNhanHieu: activeDon.maNhanHieu,
                giayUyQuyenGoc: true,
            },
            items: [
                { maHoSoVuViec: `TBC_INT1_${stamp}`, soDon: `4-2026-INT-${stamp}`, maSPDVList: [sp1] },
                { maHoSoVuViec: `TBC_INT2_${stamp}`, soDon: `42026int${stamp}`, maSPDVList: [sp1] },
            ],
        });
        assert.equal(r.status, 400, JSON.stringify(r.body));
        assert.ok(r.body.errors.some((e) => e.rowIndex === 1 && e.field === "soDon"));
        assert.equal(await DonDangKy.count(), donCountBeforeBatch);

        // 8c. soDon chỉ nằm ở bản ghi daXoa=true hoặc donGoc=1 -> batchCloneApplications cho phép (201)
        const deletedOnlySoDon = `4-2026-DELONLY-${stamp}`;
        const delOnlyMaDon = `TDELONLY_${stamp}`;
        await DonDangKy.create({
            maDonDangKy: delOnlyMaDon,
            maHoSo: `HS_DELONLY_${stamp}`,
            maHoSoVuViec: `HS_DELONLY_${stamp}`,
            soDon: deletedOnlySoDon,
            idKhachHang: kh.id,
            donGoc: 0,
            daXoa: true,
            loaiDon: 1,
            trangThaiDon: "Nộp đơn",
            trangThaiVuViec: "1",
        });
        cleanup.maDonList.push(delOnlyMaDon);

        const frozenOnlySoDon = `4-2026-FRZONLY-${stamp}`;
        const frzOnlyMaDon = `TFRZONLY_${stamp}`;
        await DonDangKy.create({
            maDonDangKy: frzOnlyMaDon,
            maHoSo: `HS_FRZONLY_${stamp}`,
            maHoSoVuViec: `HS_FRZONLY_${stamp}`,
            soDon: frozenOnlySoDon,
            idKhachHang: kh.id,
            donGoc: 1,
            daXoa: false,
            loaiDon: 1,
            trangThaiDon: "Đã chuyển quyền",
            trangThaiVuViec: "1",
        });
        cleanup.maDonList.push(frzOnlyMaDon);

        r = await call(batchCloneApplications, {
            sharedData: {
                idKhachHang: kh.id,
                maNhanHieu: activeDon.maNhanHieu,
                giayUyQuyenGoc: true,
            },
            items: [
                { maHoSoVuViec: `TBC_ALLOW_DEL_${stamp}`, soDon: deletedOnlySoDon, maSPDVList: [sp1] },
                { maHoSoVuViec: `TBC_ALLOW_FRZ_${stamp}`, soDon: frozenOnlySoDon, maSPDVList: [sp1] },
            ],
        });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        cleanup.maDonList.push(...r.body.created.map((x) => x.maDonDangKy));
        console.log("✅ Test 8: batchCloneApplications đồng bộ rule chuẩn hóa & trạng thái đơn ĐẠT");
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
        console.log("🎉 Tất cả kịch bản kiểm thử chặn trùng soDon đều ĐẠT!");
        process.exit(0);
    })
    .catch((err) => {
        console.error("❌ Kiểm thử thất bại:", err);
        process.exit(1);
    });
