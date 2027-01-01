/**
 * Kiểm thử toàn diện module Import Đối tác & Khách hàng (Mục Hệ thống):
 * - DOI_TAC: tạo mới, lỗi thiếu bắt buộc/sai maQuocGia (ROW_ERROR) + sửa review, bổ sung ô trống không xóa dữ liệu cũ,
 *   ghi đè có chọn lọc (rỗng -> 400; có chọn trường -> chỉ ghi đè trường đó), trùng mã nội bộ file,
 *   trùng mã khác tên (<60%), trùng tên khác mã (MATCH_CONFLICT + candidates).
 * - KHACH_HANG: tạo mới (tự sinh tenVietTatKH, chuẩn hóa loaiKhachHang, map FK theo tên), lỗi FK (ROW_ERROR),
 *   trùng mã bản ghi daXoa=true, trùng mã khác tên, fuzzy trùng tên >=85% khác mã (+ candidates),
 *   bổ sung ô trống không xóa trắng diaChi/maQuocGia/ghiChu, GHI_DE_CO_CHON_LOC yêu cầu selectedOverwriteFields.
 * - Vòng đời, bảo mật & cô lập 2 chiều: khóa snapshot (409), reject mở khóa + revise + delete unapplied (dọn file)
 *   / chặn delete applied (409), optimistic lock (409 APPLY_CONFLICT + rollback), checksum duplicate scoped theo loaiDoiTuong (409),
 *   phân quyền staff (403 APPROVAL_REQUIRED_CHANGED khi bật phê duyệt, direct apply khi tắt) & router chặn trainee/timesheet_only,
 *   cô lập 2 chiều giữa /autofill/* và /system-import/* + getAutoFillSettings tách pendingApprovalCount & pendingSystemApprovalCount.
 *
 * Chạy: node tests/test_system_import.js
 */
import assert from "node:assert/strict";
import fs from "fs";
import path from "path";
import xlsx from "xlsx";
import { Op } from "sequelize";
import { sequelize } from "../src/config/db.js";
import { UPLOAD_ROOT_DIR } from "../src/utils/fileStorageHelper.js";
import {
    AuditLog,
    AutoFillAuditLog,
    AutoFillImportBatch,
    AutoFillImportItem,
    DoiTac,
    KhachHangCuoi,
    NganhNghe,
    NhanSu,
    QuocGia,
    SystemSetting,
} from "../src/models/index.js";
import {
    AUTOFILL_REQUIRE_APPROVAL_KEY,
    invalidateAutoFillApprovalSettingCache,
} from "../src/utils/autoFillSettingsHelper.js";
import { NhomKhachHang } from "../src/models/nhomKhachHangModel.js";
import {
    createSystemImportBatch,
    getSystemImportBatches,
    getSystemImportBatchDetail,
    reviewSystemImportItem,
    bulkReviewSystemImportItems,
    submitSystemImportBatch,
    applySystemImportBatchWithDeps,
    rejectSystemImportBatch,
    resolveSystemImportRef,
    reviseSystemImportBatch,
    deleteSystemImportBatch,
    getSystemImportBatchAuditLogs,
} from "../src/controllers/systemImportController.js";
import {
    resolveDoiTacCode,
    resolveNhanSuCode,
} from "../src/services/systemImport/customerImportAdapter.js";
import {
    getAutoFillBatches,
    getAutoFillBatchDetail,
    getAutoFillSettings,
    reviewAutoFillItem,
    bulkReviewAutoFillItems,
    submitAutoFillBatch,
    applyAutoFillBatchWithDeps,
    rejectAutoFillBatch,
    reviseAutoFillBatch,
    deleteAutoFillBatch,
    getAutoFillBatchAuditLogs,
} from "../src/controllers/autoFillController.js";
import { parseSystemImportBuffer } from "../src/services/systemImport/systemImportFileParser.js";
import { authorizeApplyRoles } from "../src/routers/autoFillRouter.js";

const TAG = `TEST_SYSIMP_${Date.now()}`;

const call = async (
    handler,
    { body = {}, params = {}, query = {}, file = null, user = { maNhanSu: "admin", role: "admin" } } = {}
) => {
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
    await handler({ body, params, query, file, user }, res);
    return out;
};

const makeXlsxFile = (rows, { sheetName = "Nhập vào hệ thống", originalname = `${TAG}.xlsx` } = {}) => {
    const ws = xlsx.utils.aoa_to_sheet(rows);
    const wb = xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(wb, ws, sheetName);
    const buffer = xlsx.write(wb, { type: "buffer", bookType: "xlsx" });
    return {
        buffer,
        originalname,
        mimetype: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        size: buffer.length,
    };
};

const makeCsvFile = (csvText, originalname = `${TAG}.csv`) => {
    const buffer = Buffer.from("\uFEFF" + csvText, "utf8");
    return {
        buffer,
        originalname,
        mimetype: "text/csv",
        size: buffer.length,
    };
};

async function run() {
    await sequelize.authenticate();

    const createdBatchIds = [];
    const createdPartnerIds = [];
    const createdCustomerIds = [];
    const createdSourcePaths = [];
    const createdRecordIdsForAudit = [];
    const prevSettingRow = await SystemSetting.findByPk(AUTOFILL_REQUIRE_APPROVAL_KEY, { raw: true });

    const trackBatch = (batch) => {
        if (!batch?.id) return;
        createdBatchIds.push(batch.id);
        if (batch.duongDanFileNguon) createdSourcePaths.push(batch.duongDanFileNguon);
    };

    try {
        // Bật tạm chế độ phê duyệt để test vòng đời submit -> reject -> revise -> apply
        if (prevSettingRow) {
            await SystemSetting.update(
                { settingValue: { enabled: true } },
                { where: { settingKey: AUTOFILL_REQUIRE_APPROVAL_KEY } }
            );
        } else {
            await SystemSetting.create({
                settingKey: AUTOFILL_REQUIRE_APPROVAL_KEY,
                settingValue: { enabled: true },
                description: "Temporary test setting",
            });
        }
        invalidateAutoFillApprovalSettingCache();
        // Lấy dữ liệu danh mục thực tế trong DB để kiểm thử map FK
        const [qgVN, nnFirst, nsFirst, nhomFirst] = await Promise.all([
            QuocGia.findOne({ where: { maQuocGia: "VN" }, raw: true }),
            NganhNghe.findOne({ raw: true }),
            NhanSu.findOne({ raw: true }),
            NhomKhachHang.findOne({ where: { daXoa: false }, raw: true }),
        ]);
        assert.ok(qgVN, "Cần có quốc gia VN trong DB");
        assert.ok(nnFirst, "Cần có ít nhất 1 NganhNghe trong DB");
        assert.ok(nsFirst, "Cần có ít nhất 1 NhanSu trong DB");

        // 0. Tạo dữ liệu seed riêng cho test
        const seedPartnerCode = `${TAG}_DT_EX`;
        const seedPartner = await DoiTac.create({
            maDoiTac: seedPartnerCode,
            tenDoiTac: "Alpha Global IP Partners Ltd",
            maQuocGia: "VN",
            diaChi: "123 Đường Cũ, Hà Nội",
            email: null,
            sdt: "0901000111",
            ghiChu: "Ghi chú gốc đối tác",
            maNhanSuCapNhap: "admin",
        });
        createdPartnerIds.push(seedPartner.id);
        createdRecordIdsForAudit.push({ table: "DoiTac", id: String(seedPartner.id) });

        const seedKhActiveCode = `${TAG}_KH_EX`;
        const seedKhActive = await KhachHangCuoi.create({
            maKhachHang: seedKhActiveCode,
            tenKhachHang: "Công ty Cổ phần Công nghệ Sao Mai Việt Nam",
            tenVietTatKH: "SAO_MAI",
            maQuocGia: "VN",
            diaChi: "456 Phố Cũ, TP HCM",
            ghiChu: "Ghi chú gốc KH",
            email: null,
            sdt: null,
            daXoa: false,
            maNhanSuCapNhap: "admin",
        });
        createdCustomerIds.push(seedKhActive.id);

        const seedKhDeletedCode = `${TAG}_KH_DEL`;
        const seedKhDeleted = await KhachHangCuoi.create({
            maKhachHang: seedKhDeletedCode,
            tenKhachHang: "Công ty Đã Xóa Mềm Test",
            tenVietTatKH: "DA_XOA",
            daXoa: true,
            maNhanSuCapNhap: "admin",
        });
        createdCustomerIds.push(seedKhDeleted.id);

        // =========================================================================
        // 1. TEST PARSER: preferred sheet, CSV UTF-8, header normalization, garbage cleanup
        // =========================================================================
        const multiWb = xlsx.utils.book_new();
        xlsx.utils.book_append_sheet(multiWb, xlsx.utils.aoa_to_sheet([["Dummy"]]), "Hướng dẫn");
        xlsx.utils.book_append_sheet(
            multiWb,
            xlsx.utils.aoa_to_sheet([
                ["Mã đối tác (*)", "Tên đối tác (*)", "Country", "Email", "Note"],
                ["DT_P1", "  Beta Firm  ", "Cambodia", "undefined", "null"],
                ["", "", "", "", ""],
            ]),
            "Nhập vào hệ thống"
        );
        const multiBuf = xlsx.write(multiWb, { type: "buffer", bookType: "xlsx" });
        const parsedMulti = parseSystemImportBuffer(multiBuf, { loaiDoiTuong: "DOI_TAC", originalName: "multi.xlsx" });
        assert.equal(parsedMulti.sheetName, "Nhập vào hệ thống");
        assert.equal(parsedMulti.rows.length, 1);
        assert.equal(parsedMulti.rows[0].normalizedPayloadJson.tenDoiTac, "Beta Firm");
        assert.equal(parsedMulti.rows[0].normalizedPayloadJson.email, undefined);
        assert.equal(parsedMulti.rows[0].normalizedPayloadJson.ghiChu, undefined);

        const csvParsed = parseSystemImportBuffer(
            makeCsvFile("Client Code,Client Name,Country,Title,Note\nKH_CSV_1,Công ty Việt Nam,Vietnam,Giám đốc,NaN").buffer,
            { loaiDoiTuong: "KHACH_HANG", originalName: "kh.csv" }
        );
        assert.equal(csvParsed.rows.length, 1);
        assert.equal(csvParsed.rows[0].normalizedPayloadJson.tenKhachHang, "Công ty Việt Nam");
        assert.equal(csvParsed.rows[0].normalizedPayloadJson.moTa, "Giám đốc");
        assert.equal(csvParsed.rows[0].normalizedPayloadJson.ghiChu, undefined);
        console.log("✔ 1. Parser (preferred sheet, CSV UTF-8, header alias, garbage cleanup) OK");

        // =========================================================================
        // 2. TEST DOI_TAC: create, ROW_ERROR, duplicates, name mismatch, name match, checksum scoped
        // =========================================================================
        const dtRows = [
            ["Mã đối tác (*)", "Tên đối tác (*)", "Quốc gia (*)", "Địa chỉ", "Email", "Ghi chú"],
            [`${TAG}_DT_NEW`, "Omega Law Firm", "Viet Nam(VN)", "10 Nguyễn Huệ", "a@omega.vn; b@omega.vn", "Mới hoàn toàn"],
            [`${TAG}_DT_BAD_QG`, "Bad Country Firm", "KHONG_TON_TAI", "HN", "x@y.com", ""],
            [seedPartnerCode, "Alpha Global IP Partners Ltd", "VN", "999 Địa Chỉ Mới", "contact@alpha.vn", "Ghi chú mới"],
            [`${TAG}_DT_DUP`, "Dup Firm A", "VN", "", "", ""],
            [`${TAG}_DT_DUP`, "Dup Firm B", "VN", "", "", ""],
            [`${TAG}_DT_NAME_MATCH`, "Alpha Global IP Partners Ltd", "VN", "", "", ""],
        ];
        const dtFile = makeXlsxFile(dtRows, { originalname: `${TAG}_partners.xlsx` });
        const resDtCreate = await call(createSystemImportBatch, {
            body: { loaiDoiTuong: "DOI_TAC", ghiChu: "Lô test đối tác" },
            file: dtFile,
        });
        assert.equal(resDtCreate.status, 201, JSON.stringify(resDtCreate.body));
        const dtBatch = resDtCreate.body.data;
        trackBatch(dtBatch);
        assert.equal(dtBatch.loaiImportCode, "IMP-DT");
        assert.equal(dtBatch.nguonDuLieu, "SYSTEM_DOI_TAC");

        // Checksum duplicate scoped theo loaiDoiTuong -> 409 kèm existingBatch
        const resDtDup = await call(createSystemImportBatch, {
            body: { loaiDoiTuong: "DOI_TAC" },
            file: dtFile,
        });
        assert.equal(resDtDup.status, 409);
        assert.equal(resDtDup.body.existingBatch?.id, dtBatch.id);

        const dtDetail = await call(getSystemImportBatchDetail, {
            params: { id: dtBatch.id },
            query: { pageIndex: 1, pageSize: 50 },
        });
        assert.equal(dtDetail.status, 200);
        const dtItems = dtDetail.body.items;
        assert.equal(dtItems.length, 6);

        const itemDtNew = dtItems.find((i) => i.targetEntityCode === `${TAG}_DT_NEW`);
        const itemDtBadQg = dtItems.find((i) => i.targetEntityCode === `${TAG}_DT_BAD_QG`);
        const itemDtExact = dtItems.find((i) => i.targetEntityCode === seedPartnerCode);
        const itemsDtDup = dtItems.filter((i) => i.targetEntityCode === `${TAG}_DT_DUP`);
        const itemDtNameMatch = dtItems.find((i) => i.normalizedPayloadJson?.maDoiTac === `${TAG}_DT_NAME_MATCH`);

        assert.equal(itemDtNew.matchStatus, "MATCH_NEW");
        assert.equal(itemDtNew.hanhDongDuKien, "TAO_MOI");
        assert.equal(itemDtBadQg.matchStatus, "ROW_ERROR");
        assert.equal(itemDtBadQg.selectedForApply, false);
        assert.equal(itemDtExact.matchStatus, "MATCH_EXACT");
        assert.equal(itemDtExact.hanhDongDuKien, "CAP_NHAT_BO_SUNG");
        assert.equal(itemsDtDup.length, 2);
        assert.ok(itemsDtDup.every((x) => x.matchStatus === "MATCH_CONFLICT"));
        assert.equal(itemDtNameMatch.matchStatus, "MATCH_CONFLICT");
        assert.ok(itemDtNameMatch.currentDbSnapshotJson?.candidates?.length >= 1);

        // Chặn submit khi còn MATCH_CONFLICT / ROW_ERROR đang chọn
        await call(reviewSystemImportItem, {
            params: { id: itemDtNameMatch.id },
            body: { selectedForApply: true, hanhDongDuKien: "TAO_MOI" },
        });
        const resBlockedSubmit = await call(submitSystemImportBatch, { params: { id: dtBatch.id } });
        assert.equal(resBlockedSubmit.status, 400);
        assert.ok(resBlockedSubmit.body.blockingItems?.length >= 1);

        // Bỏ chọn các dòng conflict & sửa lỗi itemDtBadQg thành mã VN hợp lệ
        await call(reviewSystemImportItem, {
            params: { id: itemDtBadQg.id },
            body: { normalizedPayloadJson: { maQuocGia: "Cambodia" }, lyDoHieuChinh: "Chọn lại KH" },
        });
        await call(bulkReviewSystemImportItems, {
            params: { id: dtBatch.id },
            body: {
                itemIds: [...itemsDtDup.map((x) => x.id), itemDtNameMatch.id],
                selectedForApply: false,
                hanhDongDuKien: "BO_QUA",
                trangThaiDoiSoat: "TU_CHOI",
            },
        });

        // Kiểm tra GHI_DE_CO_CHON_LOC rỗng -> 400
        const resEmptyOverwriteDt = await call(reviewSystemImportItem, {
            params: { id: itemDtExact.id },
            body: { hanhDongDuKien: "GHI_DE_CO_CHON_LOC", selectedOverwriteFields: [] },
        });
        assert.equal(resEmptyOverwriteDt.status, 400);

        // Submit khóa snapshot -> chặn review (409)
        const resDtSubmit = await call(submitSystemImportBatch, { params: { id: dtBatch.id } });
        assert.equal(resDtSubmit.status, 200, JSON.stringify(resDtSubmit.body));
        assert.equal(resDtSubmit.body.data.trangThaiBatch, "CHO_PHE_DUYET");

        const resLockedReview = await call(reviewSystemImportItem, {
            params: { id: itemDtNew.id },
            body: { lyDoHieuChinh: "Thử sửa khi đã khóa" },
        });
        assert.equal(resLockedReview.status, 409);

        // Cô lập 2 chiều: gọi /autofill/* trên batch DOI_TAC -> 400
        assert.equal((await call(getAutoFillBatches, { query: { loaiDoiTuong: "DOI_TAC" } })).status, 400);
        const afList = await call(getAutoFillBatches, { query: { pageSize: 50 } });
        assert.equal(afList.status, 200);
        assert.ok(!afList.body.data.some((b) => b.id === dtBatch.id), "getAutoFillBatches không được trả batch DOI_TAC");
        assert.equal((await call(getAutoFillBatchDetail, { params: { id: dtBatch.id } })).status, 400);
        assert.equal((await call(reviewAutoFillItem, { params: { id: itemDtNew.id }, body: {} })).status, 400);
        assert.equal((await call(bulkReviewAutoFillItems, { params: { id: dtBatch.id }, body: {} })).status, 400);
        assert.equal((await call(submitAutoFillBatch, { params: { id: dtBatch.id } })).status, 400);
        assert.equal((await call(applyAutoFillBatchWithDeps, { params: { id: dtBatch.id } })).status, 400);
        assert.equal((await call(rejectAutoFillBatch, { params: { id: dtBatch.id }, body: { lyDoTuChoi: "x" } })).status, 400);
        assert.equal((await call(reviseAutoFillBatch, { params: { id: dtBatch.id } })).status, 400);
        assert.equal((await call(deleteAutoFillBatch, { params: { id: dtBatch.id } })).status, 400);
        assert.equal((await call(getAutoFillBatchAuditLogs, { params: { id: dtBatch.id } })).status, 400);

        // getAutoFillSettings tách pendingApprovalCount & pendingSystemApprovalCount
        const settingsRes = await call(getAutoFillSettings, { user: { maNhanSu: "admin", role: "admin" } });
        assert.equal(settingsRes.status, 200);
        assert.ok(settingsRes.body.pendingSystemApprovalCount >= 1);

        // Staff bị chặn apply khi requireApproval=true (403 APPROVAL_REQUIRED_CHANGED)
        const resStaffBlocked = await call(
            (req, res) => applySystemImportBatchWithDeps(req, res, { requireApproval: true }),
            { params: { id: dtBatch.id }, user: { maNhanSu: "staff1", role: "staff" } }
        );
        assert.equal(resStaffBlocked.status, 403);
        assert.equal(resStaffBlocked.body.code, "APPROVAL_REQUIRED_CHANGED");

        // Reject (bắt buộc lý do) -> mở khóa snapshot -> revise -> tăng revision
        assert.equal((await call(rejectSystemImportBatch, { params: { id: dtBatch.id }, body: {} })).status, 400);
        const resReject = await call(rejectSystemImportBatch, {
            params: { id: dtBatch.id },
            body: { lyDoTuChoi: "Kiểm tra lại email" },
            user: { maNhanSu: "mgr1", role: "manager" },
        });
        assert.equal(resReject.status, 200);
        assert.equal(resReject.body.data.trangThaiBatch, "BI_TU_CHOI");
        assert.equal(resReject.body.data.snapshotLockedAt, null);

        const resRevise = await call(reviseSystemImportBatch, {
            params: { id: dtBatch.id },
            user: { maNhanSu: "staff1", role: "staff" },
        });
        assert.equal(resRevise.status, 200);
        assert.equal(resRevise.body.data.trangThaiBatch, "CHO_DOI_SOAT");
        assert.equal(resRevise.body.data.revision, 2);

        // Chuyển lại submit & test Optimistic Conflict (409 APPLY_CONFLICT)
        await call(submitSystemImportBatch, { params: { id: dtBatch.id } });
        await sequelize.query(
            "UPDATE DoiTac SET updatedAt = DATE_ADD(NOW(), INTERVAL 10 SECOND) WHERE id = :id",
            { replacements: { id: seedPartner.id } }
        );
        const resDtConflict = await call(
            (req, res) => applySystemImportBatchWithDeps(req, res, { requireApproval: true }),
            { params: { id: dtBatch.id } }
        );
        assert.equal(resDtConflict.status, 409, JSON.stringify(resDtConflict.body));
        assert.equal(resDtConflict.body.code, "APPLY_CONFLICT");

        // Xác nhận rollback: đối tác mới chưa bị tạo
        assert.equal(await DoiTac.findOne({ where: { maDoiTac: `${TAG}_DT_NEW` } }), null);

        // Re-submit để refresh expectedUpdatedAt rồi Apply thành công
        await call(reviseSystemImportBatch, { params: { id: dtBatch.id } });
        await call(submitSystemImportBatch, { params: { id: dtBatch.id } });
        const resDtApply = await call(
            (req, res) => applySystemImportBatchWithDeps(req, res, { requireApproval: true }),
            { params: { id: dtBatch.id } }
        );
        assert.equal(resDtApply.status, 200, JSON.stringify(resDtApply.body));
        assert.ok(resDtApply.body.commitCode?.startsWith("IMP-DT-"));

        const createdDtNew = await DoiTac.findOne({ where: { maDoiTac: `${TAG}_DT_NEW` } });
        const createdDtFixed = await DoiTac.findOne({ where: { maDoiTac: `${TAG}_DT_BAD_QG` } });
        assert.ok(createdDtNew);
        assert.ok(createdDtFixed);
        assert.equal(createdDtFixed.maQuocGia, "KH");
        createdPartnerIds.push(createdDtNew.id, createdDtFixed.id);

        // Xác nhận CAP_NHAT_BO_SUNG chỉ điền ô trống (email), giữ nguyên diaChi & ghiChu cũ
        await seedPartner.reload();
        assert.equal(seedPartner.email, "contact@alpha.vn");
        assert.equal(seedPartner.diaChi, "123 Đường Cũ, Hà Nội");
        assert.equal(seedPartner.ghiChu, "Ghi chú gốc đối tác");

        // Chặn xóa lô đã áp dụng -> 409
        assert.equal((await call(deleteSystemImportBatch, { params: { id: dtBatch.id } })).status, 409);

        // Kiểm tra trùng mã khác tên (similarity < 60%) & GHI_DE_CO_CHON_LOC trên DOI_TAC
        const dtOverwriteFile = makeXlsxFile([
            ["maDoiTac", "tenDoiTac", "maQuocGia", "diaChi", "ghiChu"],
            [seedPartnerCode, "Công Ty Hoàn Toàn Khác Biệt XYZ", "VN", "777 Địa Chỉ Ghi Đè", "Ghi chú mới không chọn"],
        ], { originalname: `${TAG}_dt_overwrite.xlsx` });
        const resDtOwCreate = await call(createSystemImportBatch, {
            body: { loaiDoiTuong: "DOI_TAC" },
            file: dtOverwriteFile,
        });
        assert.equal(resDtOwCreate.status, 201);
        trackBatch(resDtOwCreate.body.data);
        const dtOwItem = (await call(getSystemImportBatchDetail, { params: { id: resDtOwCreate.body.data.id } })).body.items[0];
        assert.equal(dtOwItem.matchStatus, "MATCH_CONFLICT");
        assert.equal(dtOwItem.currentDbSnapshotJson?.conflictReason, "CODE_MATCH_NAME_MISMATCH");

        await call(reviewSystemImportItem, {
            params: { id: dtOwItem.id },
            body: {
                targetEntityId: seedPartner.id,
                hanhDongDuKien: "GHI_DE_CO_CHON_LOC",
                selectedOverwriteFields: ["diaChi"],
                selectedForApply: true,
                trangThaiDoiSoat: "DA_DUYET",
            },
        });
        const resDtOwApply = await call(
            (req, res) => applySystemImportBatchWithDeps(req, res, { requireApproval: false }),
            { params: { id: resDtOwCreate.body.data.id }, user: { maNhanSu: "staff1", role: "staff" } }
        );
        assert.equal(resDtOwApply.status, 200, JSON.stringify(resDtOwApply.body));
        await seedPartner.reload();
        assert.equal(seedPartner.diaChi, "777 Địa Chỉ Ghi Đè");
        assert.equal(seedPartner.ghiChu, "Ghi chú gốc đối tác");
        console.log("✔ 2. DOI_TAC full lifecycle, conflict rules, selective overwrite & optimistic locking OK");

        // =========================================================================
        // 3. TEST KHACH_HANG: auto short name, smart match, group A/B unresolvedRefs, resolve-ref
        // =========================================================================
        // 3a. Unit test resolveNhanSuCode (gồm 2 nhân sự trùng tên ngắn -> không tự đoán)
        const fakeStaffLookup = {
            byCodeUpper: new Map([
                ["MAIPHUONG", { maNhanSu: "maiphuong", hoTen: "Mai Phương", hoTenKey: "mai phuong" }],
                ["AN1", { maNhanSu: "an1", hoTen: "Nguyễn Văn An", hoTenKey: "nguyen van an" }],
                ["AN2", { maNhanSu: "an2", hoTen: "Trần Thị An", hoTenKey: "tran thi an" }],
            ]),
            byNameKey: new Map([
                ["mai phuong", [{ maNhanSu: "maiphuong", hoTen: "Mai Phương", hoTenKey: "mai phuong" }]],
                ["nguyen van an", [{ maNhanSu: "an1", hoTen: "Nguyễn Văn An", hoTenKey: "nguyen van an" }]],
                ["tran thi an", [{ maNhanSu: "an2", hoTen: "Trần Thị An", hoTenKey: "tran thi an" }]],
            ]),
            staffList: [
                { maNhanSu: "maiphuong", hoTen: "Mai Phương", hoTenKey: "mai phuong" },
                { maNhanSu: "an1", hoTen: "Nguyễn Văn An", hoTenKey: "nguyen van an" },
                { maNhanSu: "an2", hoTen: "Trần Thị An", hoTenKey: "tran thi an" },
            ],
        };
        assert.equal(resolveNhanSuCode("Nguyễn Mai Phương", fakeStaffLookup).code, "maiphuong");
        assert.equal(resolveNhanSuCode("Mai Phương/Hùng", fakeStaffLookup).code, "maiphuong");
        assert.equal(resolveNhanSuCode("Ms. Mai Phương", fakeStaffLookup).code, "maiphuong");
        assert.equal(resolveNhanSuCode("Chị Mai Phương", fakeStaffLookup).code, "maiphuong");
        const ambiguousAn = resolveNhanSuCode("An", fakeStaffLookup);
        assert.equal(ambiguousAn.matched, false);
        assert.equal(ambiguousAn.candidates.length, 2);

        // 3b. Test thực tế trên dữ liệu DB của DoiTac & NhanSu
        const { customerImportAdapter } = await import("../src/services/systemImport/customerImportAdapter.js");
        const liveCtx = await customerImportAdapter.buildContext();
        assert.equal(
            resolveDoiTacCode("Way Insight IP Services Limited (Company Number: 13585084)", liveCtx.doiTacLookup).code,
            "W00009"
        );
        assert.equal(resolveDoiTacCode("BMVN", liveCtx.doiTacLookup).code, "B00004");
        assert.equal(resolveDoiTacCode("Viet IP", liveCtx.doiTacLookup).code, "V00003");
        assert.equal(resolveDoiTacCode("ATA", liveCtx.doiTacLookup).code, "A00006");
        assert.equal(resolveDoiTacCode("BC", liveCtx.doiTacLookup).code, "B00005");
        assert.equal(resolveDoiTacCode("Henan Zhaohui Patent Agency", liveCtx.doiTacLookup).code, "H00030");
        assert.equal(resolveDoiTacCode("Lee and Corp Legal", liveCtx.doiTacLookup).code, "L00022");
        assert.equal(resolveNhanSuCode("Nguyễn Mai Phương", liveCtx.nhanSuLookup).code, "maiphuong");
        assert.equal(resolveNhanSuCode("Mai Phương/Hùng", liveCtx.nhanSuLookup).code, "maiphuong");
        console.log("✔ 3a. Smart matching NhanSu & DoiTac (live DB + ambiguous check) OK");

        const khRows = [
            ["Mã khách hàng (*)", "Tên khách hàng (*)", "Tên viết tắt", "Đối tác", "Quốc gia", "Ngành nghề", "Nhân sự phụ trách", "Nhóm KH", "Loại KH", "Địa chỉ", "Email", "SĐT", "Ghi chú"],
            [`${TAG}_KH_NEW`, "Công ty Cổ phần Thực phẩm Xanh Việt", "", seedPartner.tenDoiTac, "Viet Nam(VN)", nnFirst.tenNganhNghe, "Nguyễn Mai Phương", nhomFirst?.tenNhom || "", "Tổ chức / Doanh nghiệp", "1 Lê Lợi", "info@xanhviet.vn", "090222333", "Mới KH"],
            [`${TAG}_KH_GRP_A`, "Công ty Nhóm A Không Chặn", "NHOM_A", "", "BAD_COUNTRY", "BAD_INDUSTRY", "Đặng Trọng Hùng", "", "Cá nhân", "", "", "", ""],
            [`${TAG}_KH_BAD_EMAIL`, "Công ty Lỗi Email Thật", "LOI_EM", "", "VN", "", "", "", "Cá nhân", "", "not-an-email", "", ""],
            [`${TAG}_KH_GRP_B1`, "Công ty Thiếu Đối Tác Một", "TDT_1", "CARRY INTELLECTUAL PROPERTY", "VN", "", "Đặng Trọng Hùng", "", "TO_CHUC", "", "", "", ""],
            [`${TAG}_KH_GRP_B2`, "Công ty Thiếu Đối Tác Hai", "TDT_2", "CARRY INTELLECTUAL PROPERTY", "VN", "", "", "", "TO_CHUC", "", "", "", ""],
            [`${TAG}_KH_GRP_B3`, "Công ty Thiếu Đối Tác Ba", "TDT_3", "UNKNOWN PARTNER CLEAR ME", "VN", "", "", "", "TO_CHUC", "", "", "", ""],
            [`${TAG}_KH_GRP_B4`, "Công ty Thiếu Đối Tác Bốn", "TDT_4", "UNKNOWN PARTNER MAP ME", "VN", "", "", "", "TO_CHUC", "", "", "", ""],
            [seedKhDeletedCode, "Công ty Đã Xóa Mềm Test", "", "", "VN", "", "", "", "", "", "", "", ""],
            [`${TAG}_KH_FUZZY`, "Công ty Cổ phần Công nghệ Sao Mai Việt Nam (Chi nhánh)", "", "", "VN", "", "", "", "", "", "", "", ""],
            [seedKhActiveCode, "Công ty Cổ phần Công nghệ Sao Mai Việt Nam", "", "", "KH", "BAD_INDUSTRY_KEEP_OLD", "Mai Phương/Hùng", "", "", "999 Địa chỉ mới", "sao@mai.vn", "090999888", "Ghi chú mới KH"],
        ];
        const khFile = makeXlsxFile(khRows, { originalname: `${TAG}_customers.xlsx` });
        const resKhCreate = await call(createSystemImportBatch, {
            body: { loaiDoiTuong: "KHACH_HANG" },
            file: khFile,
        });
        assert.equal(resKhCreate.status, 201, JSON.stringify(resKhCreate.body));
        const khBatch = resKhCreate.body.data;
        trackBatch(khBatch);
        assert.equal(khBatch.loaiImportCode, "IMP-KH");
        assert.equal(khBatch.nguonDuLieu, "SYSTEM_KHACH_HANG");

        const khDetail = await call(getSystemImportBatchDetail, { params: { id: khBatch.id } });
        const khItems = khDetail.body.items;

        const itemKhNew = khItems.find((i) => i.targetEntityCode === `${TAG}_KH_NEW`);
        const itemKhGrpA = khItems.find((i) => i.normalizedPayloadJson?.maKhachHang === `${TAG}_KH_GRP_A`);
        const itemKhBadEmail = khItems.find((i) => i.normalizedPayloadJson?.maKhachHang === `${TAG}_KH_BAD_EMAIL`);
        const itemKhB1 = khItems.find((i) => i.normalizedPayloadJson?.maKhachHang === `${TAG}_KH_GRP_B1`);
        const itemKhDel = khItems.find((i) => i.normalizedPayloadJson?.maKhachHang === seedKhDeletedCode);
        const itemKhFuzzy = khItems.find((i) => i.normalizedPayloadJson?.maKhachHang === `${TAG}_KH_FUZZY`);
        const itemKhExact = khItems.find((i) => i.normalizedPayloadJson?.maKhachHang === seedKhActiveCode);

        assert.equal(itemKhNew.matchStatus, "MATCH_NEW");
        assert.ok(itemKhNew.normalizedPayloadJson.tenVietTatKH, "Phải tự sinh tenVietTatKH");
        assert.equal(itemKhNew.normalizedPayloadJson.loaiKhachHang, "TO_CHUC");
        assert.equal(itemKhNew.normalizedPayloadJson.maDoiTac, seedPartnerCode);
        assert.equal(itemKhNew.normalizedPayloadJson.maQuocGia, "VN");
        assert.equal(itemKhNew.normalizedPayloadJson.maNganhNghe, nnFirst.maNganhNghe);
        assert.equal(itemKhNew.normalizedPayloadJson.maNhanSu, "maiphuong");
        if (nhomFirst) assert.equal(itemKhNew.normalizedPayloadJson.idNhomKhachHang, nhomFirst.id);

        // Nhóm A: KHÔNG ROW_ERROR, tạm để null, vẫn CHO_DUYET & selectedForApply=true
        assert.equal(itemKhGrpA.matchStatus, "MATCH_NEW");
        assert.equal(itemKhGrpA.trangThaiDoiSoat, "CHO_DUYET");
        assert.equal(itemKhGrpA.selectedForApply, true);
        assert.equal(itemKhGrpA.normalizedPayloadJson.maQuocGia, null);
        assert.equal(itemKhGrpA.normalizedPayloadJson.maNganhNghe, null);
        assert.equal(itemKhGrpA.normalizedPayloadJson.maNhanSu, null);
        assert.equal(itemKhGrpA.diffJson?.unresolvedRefs?.maNhanSu?.blocking, false);
        assert.equal(itemKhGrpA.diffJson?.unresolvedRefs?.maNganhNghe?.blocking, false);
        assert.equal(itemKhGrpA.diffJson?.unresolvedRefs?.maQuocGia?.blocking, false);

        // Lỗi nghiêm trọng vẫn ROW_ERROR
        assert.equal(itemKhBadEmail.matchStatus, "ROW_ERROR");
        assert.equal(itemKhBadEmail.selectedForApply, false);

        // Nhóm B (maDoiTac): không ROW_ERROR, gắn CAN_TRA_SOAT, blocking=true
        assert.equal(itemKhB1.matchStatus, "MATCH_NEW");
        assert.equal(itemKhB1.trangThaiDoiSoat, "CAN_TRA_SOAT");
        assert.equal(itemKhB1.normalizedPayloadJson.maDoiTac, null);
        assert.equal(itemKhB1.diffJson?.unresolvedRefs?.maDoiTac?.blocking, true);

        // Kiểm tra summary.unresolvedRefsSummary
        const uSummary = khDetail.body.summary?.unresolvedRefsSummary;
        assert.ok(uSummary, "Phải có summary.unresolvedRefsSummary");
        const carryGroup = uSummary.maDoiTac.find((g) => g.rawValue === "CARRY INTELLECTUAL PROPERTY");
        assert.ok(carryGroup);
        assert.equal(carryGroup.itemCount, 2);
        assert.equal(carryGroup.blocking, true);
        assert.ok(carryGroup.sampleCodes.includes(`${TAG}_KH_GRP_B1`));
        const hungGroup = uSummary.maNhanSu.find((g) => g.rawValue === "Đặng Trọng Hùng");
        assert.ok(hungGroup);
        assert.equal(hungGroup.itemCount, 2);
        assert.equal(hungGroup.blocking, false);

        assert.equal(itemKhDel.matchStatus, "MATCH_CONFLICT");
        assert.equal(itemKhDel.currentDbSnapshotJson?.conflictReason, "MATCHED_SOFT_DELETED");

        assert.equal(itemKhFuzzy.matchStatus, "MATCH_CONFLICT");
        assert.ok(itemKhFuzzy.currentDbSnapshotJson?.candidates?.some((c) => c.id === seedKhActive.id));

        // Kiểm tra khớp thông minh maNhanSu trên KH DB đang trống -> FILL_EMPTY -> MATCH_EXACT
        assert.equal(itemKhExact.matchStatus, "MATCH_EXACT");
        assert.equal(itemKhExact.hanhDongDuKien, "CAP_NHAT_BO_SUNG");
        assert.ok(itemKhExact.diffJson?.fillEmptyFields?.includes("maNhanSu"));
        assert.equal(itemKhExact.normalizedPayloadJson.maNhanSu, "maiphuong");

        // Chặn submit & apply khi còn Nhóm B (maDoiTac chưa xử lý)
        const resBlockedByPartner = await call(submitSystemImportBatch, { params: { id: khBatch.id } });
        assert.equal(resBlockedByPartner.status, 400);
        const resApplyBlockedByPartner = await call(
            (req, res) => applySystemImportBatchWithDeps(req, res, { requireApproval: false }),
            { params: { id: khBatch.id } }
        );
        assert.equal(resApplyBlockedByPartner.status, 400);

        // CREATE_PARTNER rollback sạch khi sai maQuocGia (400) hoặc trùng maDoiTac (409)
        const resCreateBadQg = await call(resolveSystemImportRef, {
            params: { id: khBatch.id },
            body: {
                field: "maDoiTac",
                rawValue: "CARRY INTELLECTUAL PROPERTY",
                mode: "CREATE_PARTNER",
                partnerData: { maDoiTac: `${TAG}_DT_ROLLBACK`, tenDoiTac: "Rollback Firm", maQuocGia: "NO_SUCH_COUNTRY" },
            },
        });
        assert.equal(resCreateBadQg.status, 400);
        assert.equal(await DoiTac.findOne({ where: { maDoiTac: `${TAG}_DT_ROLLBACK` } }), null);

        const resCreateDupCode = await call(resolveSystemImportRef, {
            params: { id: khBatch.id },
            body: {
                field: "maDoiTac",
                rawValue: "CARRY INTELLECTUAL PROPERTY",
                mode: "CREATE_PARTNER",
                partnerData: { maDoiTac: seedPartnerCode, tenDoiTac: "Dup Code Firm", maQuocGia: "VN" },
            },
        });
        assert.equal(resCreateDupCode.status, 409);

        // CREATE_PARTNER thành công -> gỡ blocking cho cả 2 dòng B1, B2
        const createdPartnerCode = `${TAG}_DT_CARRY`;
        const resCreatePartnerOk = await call(resolveSystemImportRef, {
            params: { id: khBatch.id },
            body: {
                field: "maDoiTac",
                rawValue: "CARRY INTELLECTUAL PROPERTY",
                mode: "CREATE_PARTNER",
                partnerData: {
                    maDoiTac: createdPartnerCode,
                    tenDoiTac: "Carry Intellectual Property Ltd",
                    maQuocGia: "Cambodia",
                    email: "carry@ip.com",
                },
            },
        });
        assert.equal(resCreatePartnerOk.status, 200, JSON.stringify(resCreatePartnerOk.body));
        assert.equal(resCreatePartnerOk.body.updatedCount, 2);
        assert.ok(resCreatePartnerOk.body.createdPartner?.id);
        createdPartnerIds.push(resCreatePartnerOk.body.createdPartner.id);

        // MAP_EXISTING cho UNKNOWN PARTNER MAP ME
        const resMapOk = await call(resolveSystemImportRef, {
            params: { id: khBatch.id },
            body: {
                field: "maDoiTac",
                rawValue: "UNKNOWN PARTNER MAP ME",
                mode: "MAP_EXISTING",
                targetCode: seedPartnerCode,
            },
        });
        assert.equal(resMapOk.status, 200, JSON.stringify(resMapOk.body));
        assert.equal(resMapOk.body.updatedCount, 1);

        // CLEAR_FIELD cho UNKNOWN PARTNER CLEAR ME
        const resClearOk = await call(resolveSystemImportRef, {
            params: { id: khBatch.id },
            body: {
                field: "maDoiTac",
                rawValue: "UNKNOWN PARTNER CLEAR ME",
                mode: "CLEAR_FIELD",
            },
        });
        assert.equal(resClearOk.status, 200, JSON.stringify(resClearOk.body));
        assert.equal(resClearOk.body.updatedCount, 1);

        // Kiểm tra sau khi xử lý hết Nhóm B, unresolvedRefsSummary.maDoiTac rỗng
        const khDetailAfter = await call(getSystemImportBatchDetail, { params: { id: khBatch.id } });
        assert.equal(khDetailAfter.body.summary.unresolvedRefsSummary.maDoiTac.length, 0);

        // Kiểm tra GHI_DE_CO_CHON_LOC rỗng -> 400
        assert.equal(
            (await call(reviewSystemImportItem, {
                params: { id: itemKhExact.id },
                body: { hanhDongDuKien: "GHI_DE_CO_CHON_LOC", selectedOverwriteFields: [] },
            })).status,
            400
        );

        // Apply trực tiếp (requireApproval: false) — dù vẫn còn Nhóm A chưa khớp vẫn cho Apply!
        const resKhApply = await call(
            (req, res) => applySystemImportBatchWithDeps(req, res, { requireApproval: false }),
            { params: { id: khBatch.id }, user: { maNhanSu: "admin", role: "admin" } }
        );
        assert.equal(resKhApply.status, 200, JSON.stringify(resKhApply.body));
        assert.ok(resKhApply.body.commitCode?.startsWith("IMP-KH-"));

        const createdKhNew = await KhachHangCuoi.findOne({ where: { maKhachHang: `${TAG}_KH_NEW`, daXoa: false } });
        const createdKhGrpA = await KhachHangCuoi.findOne({ where: { maKhachHang: `${TAG}_KH_GRP_A`, daXoa: false } });
        const createdKhB1 = await KhachHangCuoi.findOne({ where: { maKhachHang: `${TAG}_KH_GRP_B1`, daXoa: false } });
        const createdKhB2 = await KhachHangCuoi.findOne({ where: { maKhachHang: `${TAG}_KH_GRP_B2`, daXoa: false } });
        const createdKhB3 = await KhachHangCuoi.findOne({ where: { maKhachHang: `${TAG}_KH_GRP_B3`, daXoa: false } });
        const createdKhB4 = await KhachHangCuoi.findOne({ where: { maKhachHang: `${TAG}_KH_GRP_B4`, daXoa: false } });
        assert.ok(createdKhNew && createdKhGrpA && createdKhB1 && createdKhB2 && createdKhB3 && createdKhB4);
        assert.equal(createdKhB1.maDoiTac, createdPartnerCode);
        assert.equal(createdKhB2.maDoiTac, createdPartnerCode);
        assert.equal(createdKhB3.maDoiTac, null);
        assert.equal(createdKhB4.maDoiTac, seedPartnerCode);
        assert.equal(createdKhGrpA.maNhanSu, null);
        createdCustomerIds.push(
            createdKhNew.id,
            createdKhGrpA.id,
            createdKhB1.id,
            createdKhB2.id,
            createdKhB3.id,
            createdKhB4.id
        );

        // Xác nhận bảo toàn dữ liệu cũ & bổ sung maNhanSu khi CAP_NHAT_BO_SUNG
        await seedKhActive.reload();
        assert.equal(seedKhActive.email, "sao@mai.vn");
        assert.equal(seedKhActive.sdt, "090999888");
        assert.equal(seedKhActive.maNhanSu, "maiphuong");
        assert.equal(seedKhActive.diaChi, "456 Phố Cũ, TP HCM");
        assert.equal(seedKhActive.maQuocGia, "VN");
        assert.equal(seedKhActive.ghiChu, "Ghi chú gốc KH");
        console.log("✔ 3. KHACH_HANG Group A/B, unresolvedRefsSummary, resolve-ref (CREATE/MAP/CLEAR/rollback) & data preservation OK");

        // =========================================================================
        // 4. TEST DELETE unapplied + dọn file, cô lập ngược lại (/system-import/* chặn batch Nhãn hiệu), audit logs
        // =========================================================================
        const unappliedFile = makeXlsxFile(
            [
                ["maDoiTac", "tenDoiTac", "maQuocGia"],
                [`${TAG}_DT_TEMP`, "Temp Delete Firm", "VN"],
            ],
            { originalname: `${TAG}_temp_del.xlsx` }
        );
        const resTemp = await call(createSystemImportBatch, {
            body: { loaiDoiTuong: "DOI_TAC" },
            file: unappliedFile,
        });
        assert.equal(resTemp.status, 201);
        const tempBatch = resTemp.body.data;
        const tempFullPath = path.resolve(UPLOAD_ROOT_DIR, tempBatch.duongDanFileNguon);
        assert.ok(fs.existsSync(tempFullPath), "File nguồn phải tồn tại trước khi xóa");

        const resDelOk = await call(deleteSystemImportBatch, { params: { id: tempBatch.id } });
        assert.equal(resDelOk.status, 200);
        assert.ok(!fs.existsSync(tempFullPath), "File nguồn phải được xóa sau khi xóa lô");

        const resSysList = await call(getSystemImportBatches, { query: { pageSize: 50 } });
        assert.equal(resSysList.status, 200);
        assert.ok(resSysList.body.data.every((b) => ["DOI_TAC", "KHACH_HANG"].includes(b.loaiDoiTuong)));
        assert.equal((await call(getSystemImportBatches, { query: { loaiDoiTuong: "NHAN_HIEU" } })).status, 400);

        const existingTrademarkBatch = await AutoFillImportBatch.findOne({
            where: { loaiDoiTuong: { [Op.notIn]: ["DOI_TAC", "KHACH_HANG"] } },
            raw: true,
        });
        if (existingTrademarkBatch) {
            assert.equal((await call(getSystemImportBatchDetail, { params: { id: existingTrademarkBatch.id } })).status, 400);
            assert.equal((await call(submitSystemImportBatch, { params: { id: existingTrademarkBatch.id } })).status, 400);
            assert.equal((await call(deleteSystemImportBatch, { params: { id: existingTrademarkBatch.id } })).status, 400);
            assert.equal((await call(getSystemImportBatchAuditLogs, { params: { id: existingTrademarkBatch.id } })).status, 400);
        }

        const logsRes = await call(getSystemImportBatchAuditLogs, { params: { id: dtBatch.id } });
        assert.equal(logsRes.status, 200);
        assert.ok(logsRes.body.data.length >= 4);

        // Kiểm tra trainee / timesheet_only bị chặn ở authorizeApplyRoles
        let nextCalled = false;
        const mockRes = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json() { return this; } };
        await authorizeApplyRoles({ user: { role: "trainee" } }, mockRes, () => { nextCalled = true; });
        assert.equal(nextCalled, false);
        assert.equal(mockRes.statusCode, 403);
        console.log("✔ 4. Delete cleanup, reverse isolation, audit logs & RBAC OK");
    } finally {
        // Khôi phục cài đặt phê duyệt gốc
        if (prevSettingRow) {
            await SystemSetting.update(
                { settingValue: prevSettingRow.settingValue, updatedBy: prevSettingRow.updatedBy },
                { where: { settingKey: AUTOFILL_REQUIRE_APPROVAL_KEY } }
            );
        } else {
            await SystemSetting.destroy({ where: { settingKey: AUTOFILL_REQUIRE_APPROVAL_KEY } });
        }
        invalidateAutoFillApprovalSettingCache();

        // Dọn sạch 100% dữ liệu test & file tạm
        if (createdBatchIds.length > 0) {
            await AutoFillImportItem.destroy({ where: { idBatch: { [Op.in]: createdBatchIds } } });
            await AutoFillAuditLog.destroy({ where: { batchId: { [Op.in]: createdBatchIds } } });
            await AutoFillImportBatch.destroy({ where: { id: { [Op.in]: createdBatchIds } } });
        }
        if (createdCustomerIds.length > 0) {
            await AuditLog.destroy({
                where: { tableName: "KhachHangCuoi", recordId: { [Op.in]: createdCustomerIds.map(String) } },
            });
            await KhachHangCuoi.destroy({ where: { id: { [Op.in]: createdCustomerIds } } });
        }
        if (createdPartnerIds.length > 0) {
            await AuditLog.destroy({
                where: { tableName: "DoiTac", recordId: { [Op.in]: createdPartnerIds.map(String) } },
            });
            await DoiTac.destroy({ where: { id: { [Op.in]: createdPartnerIds } } });
        }
        for (const rel of createdSourcePaths) {
            const p = path.resolve(UPLOAD_ROOT_DIR, rel);
            if (fs.existsSync(p)) {
                try {
                    fs.unlinkSync(p);
                } catch {}
            }
        }
        await sequelize.close();
    }
}

run()
    .then(() => {
        console.log("\n✅ ALL SYSTEM IMPORT TESTS PASSED!");
        process.exit(0);
    })
    .catch((err) => {
        console.error("\n❌ TEST FAILED:", err);
        process.exit(1);
    });
