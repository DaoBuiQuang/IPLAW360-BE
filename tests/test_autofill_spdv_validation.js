/**
 * Kiểm thử chuẩn hóa & kiểm tra sớm Nhóm SP/DV trong module AutoFill Import:
 * 1. Unit test parseNiceClassInput (tách khoảng trắng/xuống dòng, _x000d_, bỏ trùng, tiền tố Nhóm/Class,
 *    từ chối đoán tách "0505" / dải "03-05" / số ngoài 1–45 / chuỗi lạ, xử lý mảng cũ, chống ReDoS).
 * 2. Unit test validateNiceClassCodes (Set preload O(1) & fallback DB).
 * 3. Parser Excel test: cảnh báo auto-clean, báo lỗi invalidSPDVTokens, không làm mất lỗi khi có [05: ...].
 * 4. Integration DB test:
 *    - createAutoFillBatch với Excel chứa "05 05" (hợp lệ sau tự chuẩn hóa) và "03, abc" / "0505" (ROW_ERROR).
 *    - Batch cũ lưu trực tiếp maSPDVList: ["3", "05 05"] + spdvDetails đầy đủ:
 *      + Bị chặn 400 ở submitAutoFillBatch (rõ dòng, số đơn, mã lỗi) & batch giữ nguyên CHO_DOI_SOAT.
 *      + Bị chặn 400 ở applyAutoFillBatchWithDeps (requireApproval: false).
 *      + Sau reviewAutoFillItem sửa thành ["3", "5"]: gỡ ROW_ERROR, dsNhomSPDV = "3, 5", xóa invalidSPDVTokens,
 *        bảo toàn nguyên vẹn danhMucChiTietSPDV, danhMucSPDV_EN, soLuongSPDV của nhóm "3" và "5".
 *      + Sau đó submitAutoFillBatch thành công (HTTP 200, CHO_PHE_DUYET).
 *    - Sửa ROW_ERROR qua reviewAutoFillItem & bulkReviewAutoFillItems (2 chiều hợp lệ <-> lỗi).
 *
 * Chạy: node tests/test_autofill_spdv_validation.js
 */
import assert from "node:assert/strict";
import fs from "fs";
import path from "path";
import xlsx from "xlsx";
import { Op } from "sequelize";
import { sequelize } from "../src/config/db.js";
import { UPLOAD_ROOT_DIR } from "../src/utils/fileStorageHelper.js";
import {
    AutoFillAuditLog,
    AutoFillImportBatch,
    AutoFillImportItem,
    SanPham_DichVu,
    SystemSetting,
} from "../src/models/index.js";
import {
    AUTOFILL_REQUIRE_APPROVAL_KEY,
    invalidateAutoFillApprovalSettingCache,
} from "../src/utils/autoFillSettingsHelper.js";
import {
    normalizeNiceClassCode,
    parseNiceClassInput,
    validateNiceClassCodes,
} from "../src/utils/vnTrademarkHelper.js";
import { parseAutoFillSpreadsheetBuffer } from "../src/utils/autoFillFileParser.js";
import { buildBatchResolutionContext } from "../src/utils/autoFillResolutionHelper.js";
import {
    applyAutoFillBatchWithDeps,
    bulkReviewAutoFillItems,
    createAutoFillBatch,
    reviewAutoFillItem,
    submitAutoFillBatch,
} from "../src/controllers/autoFillController.js";

const call = async (
    handler,
    { body = {}, params = {}, query = {}, file = null, user = { maNhanSu: "TEST_SPDV", role: "admin" } } = {}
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

const makeXlsxBuffer = (rows, sheetName = "Sheet1") => {
    const ws = xlsx.utils.aoa_to_sheet(rows);
    const wb = xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(wb, ws, sheetName);
    return xlsx.write(wb, { type: "buffer", bookType: "xlsx" });
};

async function runParseNiceClassInputTests() {
    // Tương thích ngược normalizeNiceClassCode
    assert.equal(normalizeNiceClassCode("05"), "5");
    assert.equal(normalizeNiceClassCode("003"), "3");
    assert.equal(normalizeNiceClassCode("Nhóm 09"), "9");
    assert.equal(normalizeNiceClassCode("Class 35"), "35");
    assert.equal(normalizeNiceClassCode("05 05"), "05 05");

    // 1. "05 05" -> ["5"], wasAutoCleaned = true
    const r1 = parseNiceClassInput("05 05");
    assert.deepEqual(r1.validCodes, ["5"]);
    assert.deepEqual(r1.invalidTokens, []);
    assert.equal(r1.hadDuplicates, true);
    assert.equal(r1.hadLooseSeparator, true);
    assert.equal(r1.wasAutoCleaned, true);

    // 2. "03\n05\r\n05" -> ["3", "5"], wasAutoCleaned = true
    const r2 = parseNiceClassInput("03\n05\r\n05");
    assert.deepEqual(r2.validCodes, ["3", "5"]);
    assert.deepEqual(r2.invalidTokens, []);
    assert.equal(r2.hadDuplicates, true);
    assert.equal(r2.hadLooseSeparator, true);
    assert.equal(r2.wasAutoCleaned, true);

    // 3. "03_x000d_\n05" -> ["3", "5"], wasAutoCleaned = true
    const r3 = parseNiceClassInput("03_x000d_\n05");
    assert.deepEqual(r3.validCodes, ["3", "5"]);
    assert.deepEqual(r3.invalidTokens, []);
    assert.equal(r3.hadLooseSeparator, true);
    assert.equal(r3.wasAutoCleaned, true);

    // 4. "Nhóm 03, Nhóm 05," -> ["3", "5"], wasAutoCleaned = false
    const r4 = parseNiceClassInput("Nhóm 03, Nhóm 05,");
    assert.deepEqual(r4.validCodes, ["3", "5"]);
    assert.deepEqual(r4.invalidTokens, []);
    assert.equal(r4.wasAutoCleaned, false);

    // 5. Đa dạng dấu phân cách & tiền tố
    const r5 = parseNiceClassInput("Class 09; Nhom: 35 / 41 & 42 + 45 và 1");
    assert.deepEqual(r5.validCodes, ["9", "35", "41", "42", "45", "1"]);
    assert.deepEqual(r5.invalidTokens, []);
    assert.equal(r5.wasAutoCleaned, false);

    // 6. Các giá trị không hợp lệ: tuyệt đối không tự đoán tách hoặc mở rộng dải
    for (const bad of ["0505", "99", "0", "3.5", "03-05", "-5"]) {
        const res = parseNiceClassInput(bad);
        assert.deepEqual(res.validCodes, [], `Không được chấp nhận "${bad}" là mã hợp lệ`);
        assert.deepEqual(res.invalidTokens, [bad], `Phải đưa "${bad}" vào invalidTokens`);
    }

    const rMix = parseNiceClassInput("03, abc");
    assert.deepEqual(rMix.validCodes, ["3"]);
    assert.deepEqual(rMix.invalidTokens, ["abc"]);

    const rPrefixRepeat = parseNiceClassInput("Nhóm Nhóm 03, 05.");
    assert.deepEqual(rPrefixRepeat.validCodes, ["3", "5"]);
    assert.deepEqual(rPrefixRepeat.invalidTokens, []);

    const rBarePrefix = parseNiceClassInput("Nhóm");
    assert.deepEqual(rBarePrefix.validCodes, []);
    assert.deepEqual(rBarePrefix.invalidTokens, ["Nhóm"]);

    // 7. Rỗng / null / dấu gạch ngang
    for (const empty of ["-", "—", "", "   ", null, undefined, []]) {
        const res = parseNiceClassInput(empty);
        assert.deepEqual(res.validCodes, []);
        assert.deepEqual(res.invalidTokens, []);
        assert.equal(res.wasAutoCleaned, false);
    }

    // 8. Mảng payload lô cũ chứa chuỗi có khoảng trắng / xuống dòng
    const rArr = parseNiceClassInput(["3", "05 05", "09\n35"]);
    assert.deepEqual(rArr.validCodes, ["3", "5", "9", "35"]);
    assert.deepEqual(rArr.invalidTokens, []);
    assert.equal(rArr.wasAutoCleaned, true);

    // 9. ReDoS guard: chuỗi rất dài chạy tuyến tính < 50ms
    const longInput = `${"Nhóm ".repeat(2000)}03 ${"05 ".repeat(2000)}`;
    const t0 = Date.now();
    const rLong = parseNiceClassInput(longInput);
    const elapsed = Date.now() - t0;
    assert.ok(elapsed < 50, `parseNiceClassInput chạy quá chậm (${elapsed}ms)`);
    assert.ok(Array.isArray(rLong.validCodes));

    console.log("✅ Unit test parseNiceClassInput: ĐẠT");
}

async function runValidateNiceClassCodesTests() {
    // O(1) với Set preload (không đụng DB)
    const preload = new Set(["1", "3", "5", "9", "35"]);
    const res1 = await validateNiceClassCodes(["03", "5", "99", "05 05", "5"], preload);
    assert.deepEqual(res1.validCodes, ["3", "5"]);
    assert.deepEqual(res1.invalidCodes, ["99", "05 05"]);

    // Fallback DB khi không truyền Set
    const res2 = await validateNiceClassCodes(["03", "05", "05 05"]);
    assert.deepEqual(res2.validCodes, ["3", "5"]);
    assert.deepEqual(res2.invalidCodes, ["05 05"]);

    // Mảng rỗng
    const res3 = await validateNiceClassCodes([]);
    assert.deepEqual(res3, { validCodes: [], invalidCodes: [] });

    console.log("✅ Unit test validateNiceClassCodes: ĐẠT");
}

async function runParserExcelTests() {
    const buf = makeXlsxBuffer([
        ["Số đơn", "Tên nhãn hiệu", "Nhóm hàng hóa/dịch vụ", "Chi tiết nhóm", "Trạng thái"],
        ["4-2026-90001", "SPDV CLEAN", "05 05", "[05: Thực phẩm chức năng]", "Đang giải quyết"],
        ["4-2026-90002", "SPDV MIXED", "03\n05, abc", "[05: Dược phẩm]", "Đang giải quyết"],
        ["4-2026-90003", "SPDV 0505", "0505", "[05: Mỹ phẩm]", "Đang giải quyết"],
        ["4-2026-90004", "SPDV RANGE", "03-05", "", "Đang giải quyết"],
    ]);

    const parsed = parseAutoFillSpreadsheetBuffer(buf, {
        originalName: "Test_SPDV.xlsx",
        loaiImportCode: "IMP-04",
    });
    assert.equal(parsed.headerValidationJson.valid, true);
    assert.equal(parsed.parsedItems.length, 4);

    // Dòng 1: "05 05" tự chuẩn hóa thành ["5"], cảnh báo auto-clean, không lỗi
    const it1 = parsed.parsedItems[0];
    assert.deepEqual(it1.normalizedPayloadJson.maSPDVList, ["5"]);
    assert.equal(it1.normalizedPayloadJson.dsNhomSPDV, "5");
    assert.equal(it1.normalizedPayloadJson.invalidSPDVTokens, undefined);
    assert.equal(it1.rowErrors.length, 0);
    assert.ok(String(it1.luuYTraSoat || "").includes("Đã tự chuẩn hóa nhóm SP/DV thành: 5"));

    // Dòng 2: "03\n05, abc" -> giữ lỗi abc dù có [05: Dược phẩm]
    const it2 = parsed.parsedItems[1];
    assert.deepEqual(it2.normalizedPayloadJson.invalidSPDVTokens, ["abc"]);
    assert.ok(it2.rowErrors.some((e) => e.includes("abc")));
    assert.ok(it2.normalizedPayloadJson.spdvDetails.some((d) => d.maSPDV === "5" && d.danhMucChiTietSPDV === "Dược phẩm"));

    // Dòng 3: "0505" -> giữ invalidSPDVTokens và rowErrors dù có [05: Mỹ phẩm]
    const it3 = parsed.parsedItems[2];
    assert.deepEqual(it3.normalizedPayloadJson.invalidSPDVTokens, ["0505"]);
    assert.ok(it3.rowErrors.some((e) => e.includes("0505")));

    // Dòng 4: "03-05" -> invalidSPDVTokens ["03-05"]
    const it4 = parsed.parsedItems[3];
    assert.deepEqual(it4.normalizedPayloadJson.invalidSPDVTokens, ["03-05"]);
    assert.ok(it4.rowErrors.some((e) => e.includes("03-05")));

    console.log("✅ Parser Excel SP/DV tests: ĐẠT");
}

async function runIntegrationTests() {
    const stamp = Date.now();
    const cleanupBatchIds = [];
    const originalSetting = await SystemSetting.findOne({
        where: { settingKey: AUTOFILL_REQUIRE_APPROVAL_KEY },
        raw: true,
    });

    try {
        await SystemSetting.upsert({
            settingKey: AUTOFILL_REQUIRE_APPROVAL_KEY,
            settingValue: "true",
            description: "Temporary enable approval for SPDV test",
            updatedBy: "TEST_SPDV",
        });
        invalidateAutoFillApprovalSettingCache();

        // Kiểm tra DB có mã 3 và 5
        const spdvCheck = await SanPham_DichVu.findAll({
            where: { maSPDV: { [Op.in]: ["3", "5"] } },
            raw: true,
        });
        assert.equal(spdvCheck.length, 2, "Cần mã SP/DV 3 và 5 trong DB để chạy test");

        // 0. Kiểm tra buildBatchResolutionContext preload validSpdvSet
        const ctx = await buildBatchResolutionContext([]);
        assert.equal(ctx.spdvCatalogPreloaded, true);
        assert.ok(ctx.validSpdvSet instanceof Set && ctx.validSpdvSet.has("3") && ctx.validSpdvSet.has("5"));

        // 1. createAutoFillBatch qua file Excel có "05 05" (auto-clean), "03, abc" và "0505" (ROW_ERROR)
        const soDonClean = `4-2099-${String(stamp).slice(-5)}`;
        const soDonBad1 = `4-2098-${String(stamp).slice(-5)}`;
        const soDonBad2 = `4-2097-${String(stamp).slice(-5)}`;
        const soDonBulk1 = `4-2096-${String(stamp).slice(-5)}`;

        const buf = makeXlsxBuffer([
            ["Số đơn", "Tên nhãn hiệu", "Nhóm hàng hóa/dịch vụ", "Chi tiết nhóm", "Trạng thái"],
            [soDonClean, "CLEAN MARK", "05 05", "[05: Dược phẩm sạch]", "Đang giải quyết"],
            [soDonBad1, "BAD ABC MARK", "03, abc", "[03: Mỹ phẩm]", "Đang giải quyết"],
            [soDonBad2, "BAD 0505 MARK", "0505", "", "Đang giải quyết"],
            [soDonBulk1, "BAD BULK MARK", "03, 99", "", "Đang giải quyết"],
        ]);

        const createRes = await call(createAutoFillBatch, {
            body: {
                loaiImportCode: "IMP-04",
                forceReimport: true,
            },
            file: {
                originalname: `spdv_test_${stamp}.xlsx`,
                mimetype: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                buffer: buf,
            },
        });
        assert.equal(createRes.status, 201, JSON.stringify(createRes.body));
        const batchId = createRes.body.data.id;
        cleanupBatchIds.push(batchId);

        const items = createRes.body.data.items;
        const itemClean = items.find((i) => i.soDon === soDonClean);
        const itemBad1 = items.find((i) => i.soDon === soDonBad1);
        const itemBad2 = items.find((i) => i.soDon === soDonBad2);
        const itemBulk1 = items.find((i) => i.soDon === soDonBulk1);

        assert.notEqual(itemClean.matchStatus, "ROW_ERROR");
        assert.deepEqual(itemClean.normalizedPayloadJson.maSPDVList, ["5"]);
        assert.equal(itemClean.normalizedPayloadJson.dsNhomSPDV, "5");

        for (const badItem of [itemBad1, itemBad2, itemBulk1]) {
            assert.equal(badItem.matchStatus, "ROW_ERROR", `Dòng ${badItem.soDon} phải là ROW_ERROR`);
            assert.equal(badItem.trangThaiDoiSoat, "LOI", `Dòng ${badItem.soDon} phải ở trạng thái LOI`);
            assert.equal(Boolean(badItem.selectedForApply), false, `Dòng ${badItem.soDon} phải bỏ chọn`);
        }

        // 2. Sửa itemBad1 từ "03, abc" -> "03, 05" qua reviewAutoFillItem: gỡ ROW_ERROR, khôi phục selectedForApply = true
        const fixBad1Res = await call(reviewAutoFillItem, {
            params: { id: String(itemBad1.id) },
            body: {
                normalizedPayloadJson: {
                    ...itemBad1.normalizedPayloadJson,
                    maSPDVList: ["03", "05"],
                    dsNhomSPDV: "03, 05",
                },
                lyDoHieuChinh: "Sửa mã nhóm sai",
            },
        });
        assert.equal(fixBad1Res.status, 200, JSON.stringify(fixBad1Res.body));
        assert.notEqual(fixBad1Res.body.data.matchStatus, "ROW_ERROR");
        assert.notEqual(fixBad1Res.body.data.trangThaiDoiSoat, "LOI");
        assert.equal(Boolean(fixBad1Res.body.data.selectedForApply), true);
        assert.deepEqual(fixBad1Res.body.data.normalizedPayloadJson.maSPDVList, ["3", "5"]);
        assert.equal(fixBad1Res.body.data.normalizedPayloadJson.dsNhomSPDV, "3, 5");
        assert.equal(fixBad1Res.body.data.normalizedPayloadJson.invalidSPDVTokens, undefined);
        assert.equal(
            fixBad1Res.body.data.normalizedPayloadJson.spdvDetails.find((d) => d.maSPDV === "3")?.danhMucChiTietSPDV,
            "Mỹ phẩm"
        );

        // Ngược lại sửa itemClean sang mã sai "03, 99" -> phải thành ROW_ERROR, LOI, selectedForApply = false
        const breakCleanRes = await call(reviewAutoFillItem, {
            params: { id: String(itemClean.id) },
            body: {
                normalizedPayloadJson: {
                    ...itemClean.normalizedPayloadJson,
                    maSPDVList: ["03", "99"],
                },
                lyDoHieuChinh: "Thử nhập sai",
            },
        });
        assert.equal(breakCleanRes.status, 200);
        assert.equal(breakCleanRes.body.data.matchStatus, "ROW_ERROR");
        assert.equal(breakCleanRes.body.data.trangThaiDoiSoat, "LOI");
        assert.equal(Boolean(breakCleanRes.body.data.selectedForApply), false);
        assert.deepEqual(breakCleanRes.body.data.normalizedPayloadJson.invalidSPDVTokens, ["99"]);

        // 3. bulkReviewAutoFillItems sửa itemBulk1 từ "03, 99" -> "03, 05"
        const bulkFixRes = await call(bulkReviewAutoFillItems, {
            params: { id: String(batchId) },
            body: {
                items: [
                    {
                        id: itemBulk1.id,
                        normalizedPayloadJson: { maSPDVList: ["03", "05"] },
                        lyDoHieuChinh: "Bulk fix",
                    },
                ],
            },
        });
        assert.equal(bulkFixRes.status, 200, JSON.stringify(bulkFixRes.body));
        const bulkFixed = bulkFixRes.body.items[0];
        assert.notEqual(bulkFixed.matchStatus, "ROW_ERROR");
        assert.equal(Boolean(bulkFixed.selectedForApply), true);
        assert.deepEqual(bulkFixed.normalizedPayloadJson.maSPDVList, ["3", "5"]);
        assert.equal(bulkFixed.normalizedPayloadJson.invalidSPDVTokens, undefined);

        // 4. Batch cũ tạo trực tiếp trong DB có maSPDVList: ["3", "05 05"] + spdvDetails đầy đủ
        const legacySoDon = `4-2095-${String(stamp).slice(-5)}`;
        const legacyBatch = await AutoFillImportBatch.create({
            maBatch: `AF_LEGACY_SPDV_${stamp}`,
            loaiImportCode: "IMP-04",
            nguonDuLieu: "EXCEL",
            tenFileNguon: `legacy_${stamp}.xlsx`,
            checksumSha256: `legacy_${stamp}`,
            trangThaiBatch: "CHO_DOI_SOAT",
            maNhanSuTao: "TEST_SPDV",
            tongSoBanGhi: 1,
            soBanGhiHopLe: 1,
        });
        cleanupBatchIds.push(legacyBatch.id);

        const legacyItem = await AutoFillImportItem.create({
            idBatch: legacyBatch.id,
            dongSo: 2,
            soDon: legacySoDon,
            hanhDongDuKien: "TAO_MOI",
            trangThaiDoiSoat: "CHO_DUYET",
            matchStatus: "MATCH_NEW",
            selectedForApply: true,
            normalizedPayloadJson: {
                soDon: legacySoDon,
                tenNhanHieu: "LEGACY SPDV MARK",
                maSPDVList: ["3", "05 05"],
                dsNhomSPDV: "3, 05 05",
                autoCreateGUQIfMissing: false,
                approveCreateNewCustomer: false,
                createNewCustomerIfMissing: false,
                spdvDetails: [
                    {
                        maSPDV: "3",
                        danhMucChiTietSPDV: "Mỹ phẩm và chế phẩm chăm sóc da",
                        danhMucSPDV_EN: "Cosmetics and skin care preparations",
                        soLuongSPDV: 2,
                    },
                    {
                        maSPDV: "05 05",
                        danhMucChiTietSPDV: "Dược phẩm và thực phẩm chức năng",
                        danhMucSPDV_EN: "Pharmaceuticals and dietary supplements",
                        soLuongSPDV: 4,
                    },
                ],
            },
        });

        // 4a. Bị chặn HTTP 400 ở submitAutoFillBatch
        const submitBlocked = await call(submitAutoFillBatch, {
            params: { id: String(legacyBatch.id) },
            user: { maNhanSu: "TEST_SPDV", role: "staff" },
        });
        assert.equal(submitBlocked.status, 400, JSON.stringify(submitBlocked.body));
        assert.ok(submitBlocked.body.message.includes(`dòng 2 (${legacySoDon})`), submitBlocked.body.message);
        assert.ok(submitBlocked.body.message.includes("05 05"), submitBlocked.body.message);
        assert.equal(submitBlocked.body.invalidSpdvItems.length, 1);

        const batchAfterBlockedSubmit = await AutoFillImportBatch.findByPk(legacyBatch.id);
        assert.equal(batchAfterBlockedSubmit.trangThaiBatch, "CHO_DOI_SOAT");

        // 4b. Bị chặn HTTP 400 ở applyAutoFillBatchWithDeps (chế độ tắt duyệt)
        const applyBlocked = await call(
            (req, res) => applyAutoFillBatchWithDeps(req, res, { requireApproval: false }),
            {
                params: { id: String(legacyBatch.id) },
                user: { maNhanSu: "TEST_SPDV", role: "staff" },
            }
        );
        assert.equal(applyBlocked.status, 400, JSON.stringify(applyBlocked.body));
        assert.ok(applyBlocked.body.message.includes("05 05"), applyBlocked.body.message);

        // 4c. Review sửa maSPDVList thành ["3", "5"] -> gỡ lỗi & bảo toàn spdvDetails
        const fixLegacyRes = await call(reviewAutoFillItem, {
            params: { id: String(legacyItem.id) },
            body: {
                normalizedPayloadJson: {
                    ...legacyItem.normalizedPayloadJson,
                    maSPDVList: ["3", "5"],
                },
                lyDoHieuChinh: "Tách trùng nhóm 05 05 thành 5",
            },
        });
        assert.equal(fixLegacyRes.status, 200, JSON.stringify(fixLegacyRes.body));
        const fixedLegacyPayload = fixLegacyRes.body.data.normalizedPayloadJson;
        assert.notEqual(fixLegacyRes.body.data.matchStatus, "ROW_ERROR");
        assert.equal(Boolean(fixLegacyRes.body.data.selectedForApply), true);
        assert.deepEqual(fixedLegacyPayload.maSPDVList, ["3", "5"]);
        assert.equal(fixedLegacyPayload.dsNhomSPDV, "3, 5");
        assert.equal(fixedLegacyPayload.invalidSPDVTokens, undefined);

        const detail3 = fixedLegacyPayload.spdvDetails.find((d) => d.maSPDV === "3");
        const detail5 = fixedLegacyPayload.spdvDetails.find((d) => d.maSPDV === "5");
        assert.deepEqual(detail3, {
            maSPDV: "3",
            danhMucChiTietSPDV: "Mỹ phẩm và chế phẩm chăm sóc da",
            danhMucSPDV_EN: "Cosmetics and skin care preparations",
            soLuongSPDV: 2,
        });
        assert.deepEqual(detail5, {
            maSPDV: "5",
            danhMucChiTietSPDV: "Dược phẩm và thực phẩm chức năng",
            danhMucSPDV_EN: "Pharmaceuticals and dietary supplements",
            soLuongSPDV: 4,
        });

        // 4d. Submit thành công sau khi đã sửa sạch lỗi
        const submitOk = await call(submitAutoFillBatch, {
            params: { id: String(legacyBatch.id) },
            user: { maNhanSu: "TEST_SPDV", role: "staff" },
        });
        assert.equal(submitOk.status, 200, JSON.stringify(submitOk.body));
        assert.equal(submitOk.body.data.trangThaiBatch, "CHO_PHE_DUYET");

        console.log("✅ Integration DB tests (create, review, bulkReview, legacy submit/apply block & preserve spdvDetails): ĐẠT");
    } finally {
        if (cleanupBatchIds.length > 0) {
            const batchesForCleanup = await AutoFillImportBatch.findAll({
                where: { id: { [Op.in]: cleanupBatchIds } },
                attributes: ["duongDanFileNguon"],
                raw: true,
            }).catch(() => []);
            for (const b of batchesForCleanup) {
                const rel = b?.duongDanFileNguon ? String(b.duongDanFileNguon).trim() : "";
                if (!rel || path.isAbsolute(rel)) continue;
                const full = path.resolve(UPLOAD_ROOT_DIR, rel);
                if (full.startsWith(path.resolve(UPLOAD_ROOT_DIR) + path.sep) && fs.existsSync(full)) {
                    try {
                        fs.unlinkSync(full);
                    } catch {}
                }
            }
            await AutoFillAuditLog.destroy({ where: { batchId: { [Op.in]: cleanupBatchIds } } }).catch(() => {});
            await AutoFillImportItem.destroy({ where: { idBatch: { [Op.in]: cleanupBatchIds } } }).catch(() => {});
            await AutoFillImportBatch.destroy({ where: { id: { [Op.in]: cleanupBatchIds } } }).catch(() => {});
        }
        if (originalSetting) {
            await SystemSetting.upsert({
                settingKey: originalSetting.settingKey,
                settingValue: originalSetting.settingValue,
                description: originalSetting.description,
                updatedBy: originalSetting.updatedBy,
            }).catch(() => {});
        } else {
            await SystemSetting.destroy({ where: { settingKey: AUTOFILL_REQUIRE_APPROVAL_KEY } }).catch(() => {});
        }
        invalidateAutoFillApprovalSettingCache();
    }
}

async function main() {
    await runParseNiceClassInputTests();
    await runValidateNiceClassCodesTests();
    await runParserExcelTests();
    await runIntegrationTests();
    console.log("🎉 Tất cả kiểm thử chuẩn hóa & kiểm tra sớm Nhóm SP/DV đều ĐẠT!");
}

main()
    .then(async () => {
        await sequelize.close().catch(() => {});
        process.exit(0);
    })
    .catch(async (err) => {
        console.error("❌ Kiểm thử thất bại:", err);
        await sequelize.close().catch(() => {});
        process.exit(1);
    });
