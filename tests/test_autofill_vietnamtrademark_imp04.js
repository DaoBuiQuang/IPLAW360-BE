/**
 * Kiểm thử toàn diện nâng cấp AutoFill IMP-04 (VietnamTrademarkNet):
 * 1. Parser Excel: ngày YYYY.MM.DD, header alias mới, tách `[N: ...]` (ngoặc vuông lồng & cắt cụt),
 *    lọc `no_logo.jpg`, nhãn thuần hình, nhận diện đơn Madrid, ánh xạ trạng thái (kể cả `1879`),
 *    `autoCreateGUQIfMissing = false` khi không có cột GUQ, chống trùng `soDon` trong cùng file.
 * 2. SSRF Validator & Remote Brand Image Helper (mock DNS + fetch):
 *    chặn http://, localhost, 127.0.0.1, 192.168.x.x, 169.254.169.254, ::1, fc00::1, fe80::1, ::ffff:127.0.0.1,
 *    domain ngoài whitelist, redirect sang host bị chặn, >2 redirects, >5MB, magic bytes không phải ảnh;
 *    cho phép URL hợp lệ & kiểm tra dedup / retry / dọn dẹp file.
 * 3. Integration DB:
 *    - Đơn không đổi -> `MATCH_UNCHANGED`, `BO_QUA`, `selectedForApply = false`, `TU_CHOI`.
 *    - Đơn thiếu `soBang`, `ngayCapBang`, `ngayHetHanBang`, SPDV mới, tiến độ `"1"` -> `"2"` -> `CAP_NHAT_BO_SUNG`,
 *      bảo vệ `maHoSoVuViec`, `idKhachHang`, `maNguoiXuLy1`, SPDV cũ; tạo `GCN_NH` và liên kết `idGCN_NH`.
 *    - Đơn `"Hết hạn"` -> `trangThaiVuViec = "5"`, `GCN_NH.tinhTrangPhapLy = "HET_HIEU_LUC"`.
 *    - Đơn Madrid mới không `soBang` -> tạo `DonDangKy` (`kenhNopDon = "MADRID"`), không tạo `GCN_NH` / `GiayUyQuyen`.
 *    - Bulk review API (`items` mode, `filter + updates` mode, chặn `409` khi batch đã khóa).
 *    - Rollback cleanup: khi `/apply` xung đột Optimistic Locking `409`, file ảnh tạm trong `uploads/brands/` bị xóa sạch.
 *    - Regression check cho `IMP-01` (`CONG_BAO_A`), `IMP-02` (`CONG_BAO_B`), `IMP-03` (`CONG_VAN`).
 *
 * Chạy: node tests/test_autofill_vietnamtrademark_imp04.js
 */
import assert from "node:assert/strict";
import fs from "fs";
import path from "path";
import xlsx from "xlsx";
import { Op } from "sequelize";
import { sequelize } from "../src/config/db.js";
import {
    syncDatabase,
    AutoFillImportBatch,
    AutoFillImportItem,
    AutoFillAuditLog,
    AuditLog,
    DonDangKy,
    DonDangKy_ChuDon,
    DonDK_SPDV,
    GCN_NH,
    KhachHangCuoi,
    LichSuThamDinh,
    NhanHieu,
    NhanSu,
    SanPham_DichVu,
    SystemSetting,
} from "../src/models/index.js";
import { GiayUyQuyen } from "../src/models/GiayUyQuyenModel.js";
import {
    parseAutoFillSpreadsheetBuffer,
    parseFlexibleDateValue,
    parseGroupedClassDescriptions,
    normalizeIncomingImageUrl,
    mapSourceStatusToTrademarkFields,
} from "../src/utils/autoFillFileParser.js";
import { safeUpsertNhanHieuForDon } from "../src/utils/vnTrademarkHelper.js";
import {
    cleanupSavedBrandImageFiles,
    downloadBatchBrandImages,
    downloadRemoteBrandImage,
    isBlockedIpAddress,
    validateRemoteImageUrl,
} from "../src/utils/remoteBrandImageHelper.js";
import { UPLOAD_ROOT_DIR } from "../src/utils/fileStorageHelper.js";
import {
    buildBatchResolutionContext,
    computeCompanyNameSimilarity,
    findFuzzyCustomerCandidates,
    normalizeCompanyName,
} from "../src/utils/autoFillResolutionHelper.js";
import {
    applyAutoFillBatchWithDeps,
    bulkReviewAutoFillItems,
    computeImp04FieldDiffs,
    createAutoFillBatch,
    getAutoFillSettings,
    rejectAutoFillBatch,
    reviewAutoFillItem,
    reviseAutoFillBatch,
    submitAutoFillBatch,
    updateAutoFillSettings,
} from "../src/controllers/autoFillController.js";
import { authorizeApplyRoles } from "../src/routers/autoFillRouter.js";
import { authorizeRoles } from "../src/middleware/authMiddleware.js";
import {
    AUTOFILL_REQUIRE_APPROVAL_KEY,
    getAutoFillApprovalSetting,
    invalidateAutoFillApprovalSettingCache,
    parseApprovalSettingValue,
} from "../src/utils/autoFillSettingsHelper.js";

// Minimal valid 1x1 JPEG bytes (SOI FF D8 FF E0)
const VALID_JPEG_BUFFER = Buffer.from([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46,
    0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01,
    0x00, 0x01, 0x00, 0x00, 0xff, 0xd9,
]);

const call = async (handler, { body = {}, params = {}, query = {}, file = null, user = { maNhanSu: "TEST_VTN", role: "admin" } } = {}) => {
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

async function runParserUnitTests() {
    // 1. Date parsing YYYY.MM.DD
    assert.deepEqual(parseFlexibleDateValue("2019.04.26", "ngayNopDon"), { value: "2019-04-26", error: null });
    assert.deepEqual(parseFlexibleDateValue("2026.07.09", "ngayHetHanBang"), { value: "2026-07-09", error: null });
    assert.deepEqual(parseFlexibleDateValue("2021.3.5", "ngayCapBang"), { value: "2021-03-05", error: null });

    // 2. parseGroupedClassDescriptions with nested brackets & truncated end
    const grouped = parseGroupedClassDescriptions(
        "[09: Phần mềm [máy tính] và thiết bị], [35: Quảng cáo trực tuyến], [41: Dịch vụ quản lý [về nghệ thuật], biểu diễn",
        ["09", "35", "41", "45"]
    );
    assert.equal(grouped.matched, true);
    assert.deepEqual(grouped.maSPDVList, ["9", "35", "41", "45"]);
    assert.equal(grouped.spdvDetails[0].danhMucChiTietSPDV, "Phần mềm [máy tính] và thiết bị");
    assert.equal(grouped.spdvDetails[1].danhMucChiTietSPDV, "Quảng cáo trực tuyến");
    assert.equal(grouped.spdvDetails[2].danhMucChiTietSPDV, "Dịch vụ quản lý [về nghệ thuật], biểu diễn");
    assert.equal(grouped.spdvDetails[3].danhMucChiTietSPDV, null);

    // Fallback when text has no `[N: ...]`
    assert.equal(parseGroupedClassDescriptions("Phần mềm quản lý thông thường", ["9"]), null);

    // 3. Placeholder image filter
    assert.equal(normalizeIncomingImageUrl("https://vietnamtrademark.net/Content/img/no_logo.jpg"), null);
    assert.equal(normalizeIncomingImageUrl("not-a-url"), null);
    assert.equal(
        normalizeIncomingImageUrl("https://r37.vietnamtrademark.net/trademarks/abc.jpg"),
        "https://r37.vietnamtrademark.net/trademarks/abc.jpg"
    );

    // 4. Status mapping
    assert.deepEqual(mapSourceStatusToTrademarkFields("Đang giải quyết"), { trangThaiVuViec: "1" });
    assert.deepEqual(mapSourceStatusToTrademarkFields("Cấp bằng"), {
        trangThaiVuViec: "2",
        trangThaiDon: "Hoàn tất nhận bằng",
    });
    assert.deepEqual(mapSourceStatusToTrademarkFields("Từ chối"), { trangThaiVuViec: "3" });
    assert.deepEqual(mapSourceStatusToTrademarkFields("Rút đơn"), { trangThaiVuViec: "4" });
    assert.deepEqual(mapSourceStatusToTrademarkFields("Hết hạn"), {
        trangThaiVuViec: "5",
        tinhTrangPhapLy: "HET_HIEU_LUC",
    });
    const st1879 = mapSourceStatusToTrademarkFields("1879");
    assert.equal(st1879.trangThaiVuViec, "1");
    assert.equal(st1879.trangThaiDon, "Thẩm định nội dung");
    assert.equal(st1879.needsReview, true);
    assert.ok(st1879.warning.includes("1879"));

    // 5. Full Excel parsing (aliases, no_logo, pure image, Madrid, 1879, no GUQ, duplicate soDon)
    const buf = makeXlsxBuffer([
        [
            "Số đơn",
            "Tên nhãn hiệu",
            "Mẫu nhãn",
            "Mẫu nhãn hiệu",
            "Nhóm",
            "Chi tiết nhóm",
            "Ngày nộp đơn",
            "Ngày cấp bằng",
            "Ngày hết hạn",
            "Trạng thái",
            "Link web",
        ],
        [
            "4-2019-12345",
            "",
            "https://r37.vietnamtrademark.net/trademarks/logo1.jpg",
            "",
            "09, 35",
            "[09: Thiết bị [điện tử]], [35: Mua bán trực tuyến]",
            "2019.04.26",
            "2021.05.10",
            "2029.04.26",
            "Cấp bằng",
            "https://vietnamtrademark.net/4-2019-12345",
        ],
        [
            "1246607",
            "MADRID MARK",
            "https://vietnamtrademark.net/Content/img/no_logo.jpg",
            "",
            "41",
            "[41: Đào tạo",
            "2020.01.15",
            "",
            "",
            "1879",
            "https://vietnamtrademark.net/1246607",
        ],
        [
            "4 2019 12345",
            "DUPLICATE ROW",
            "",
            "https://r37.vietnamtrademark.net/trademarks/dup.jpg",
            "9",
            "",
            "2019.04.26",
            "",
            "",
            "Đang giải quyết",
            "",
        ],
    ]);

    const parsed = parseAutoFillSpreadsheetBuffer(buf, {
        originalName: "VietnamTrademarkNet_Export.xlsx",
        loaiImportCode: "IMP-04",
    });
    assert.equal(parsed.headerValidationJson.valid, true);
    assert.equal(parsed.parsedItems.length, 3);

    const row1 = parsed.parsedItems[0].normalizedPayloadJson;
    assert.equal(row1.laNhanHinhThuanTuy, true);
    assert.equal(row1.linkAnhUrl, "https://r37.vietnamtrademark.net/trademarks/logo1.jpg");
    assert.equal(row1.ngayNopDon, "2019-04-26");
    assert.equal(row1.ngayCapBang, "2021-05-10");
    assert.equal(row1.ngayHetHanBang, "2029-04-26");
    assert.equal(row1.trangThaiVuViec, "2");
    assert.equal(row1.trangThaiDon, "Hoàn tất nhận bằng");
    assert.equal(row1.autoCreateGUQIfMissing, false);
    assert.equal(row1.spdvDetails[0].maSPDV, "9");
    assert.equal(row1.spdvDetails[0].danhMucChiTietSPDV, "Thiết bị [điện tử]");
    assert.equal(row1.spdvDetails[1].maSPDV, "35");

    const row2 = parsed.parsedItems[1].normalizedPayloadJson;
    assert.equal(row2.linkAnhUrl, null);
    assert.equal(row2.kenhNopDon, "MADRID");
    assert.equal(row2.soDangKyQuocTe, "1246607");
    assert.equal(row2.trangThaiVuViec, "1");
    assert.equal(row2.canTraSoatTrangThai, true);
    assert.ok(parsed.parsedItems[1].luuYTraSoat.includes("1879"));
    assert.equal(row2.spdvDetails[0].danhMucChiTietSPDV, "Đào tạo");

    const row3 = parsed.parsedItems[2];
    assert.ok(row3.rowErrors.some((e) => e.includes("Trùng số đơn trong cùng tệp")));
    assert.equal(row3.normalizedPayloadJson.linkAnhUrl, "https://r37.vietnamtrademark.net/trademarks/dup.jpg");

    console.log("✅ Parser unit tests: ĐẠT");
}

async function runSsrfAndImageHelperTests() {
    // 1. Blocked URLs
    const badUrls = [
        "http://r37.vietnamtrademark.net/trademarks/a.jpg",
        "https://localhost/a.jpg",
        "https://127.0.0.1/a.jpg",
        "https://192.168.1.10/a.jpg",
        "https://169.254.169.254/latest/meta-data/",
        "https://evil.com/a.jpg",
        "https://vietnamtrademark.net.evil.com/a.jpg",
        "https://r37.vietnamtrademark.net:8443/a.jpg",
        "https://user:pass@r37.vietnamtrademark.net/a.jpg",
        "https://vietnamtrademark.net/Content/img/no_logo.jpg",
    ];
    for (const url of badUrls) {
        const res = validateRemoteImageUrl(url);
        assert.equal(res.ok, false, `URL phải bị chặn: ${url}`);
    }

    // 2. Blocked IPs
    const badIps = [
        "127.0.0.1",
        "10.0.0.1",
        "172.16.5.4",
        "192.168.0.1",
        "169.254.169.254",
        "0.0.0.0",
        "::1",
        "fc00::1",
        "fe80::1",
        "::ffff:127.0.0.1",
        "::ffff:192.168.1.2",
        "::ffff:7f00:1",
    ];
    for (const ip of badIps) {
        assert.equal(isBlockedIpAddress(ip), true, `IP phải bị chặn: ${ip}`);
    }
    assert.equal(isBlockedIpAddress("103.90.220.15"), false);

    // 3. Valid URL + DNS rebinding blocked
    await assert.rejects(
        () =>
            downloadRemoteBrandImage("https://r37.vietnamtrademark.net/trademarks/ok.jpg", {
                lookupFn: async () => [{ address: "127.0.0.1", family: 4 }],
                fetchFn: async () => {
                    throw new Error("Không được gọi fetch khi IP bị chặn");
                },
            }),
        /chặn|an toàn/i
    );

    // 4. Redirect to disallowed host
    await assert.rejects(
        () =>
            downloadRemoteBrandImage("https://r37.vietnamtrademark.net/trademarks/redir.jpg", {
                lookupFn: async () => [{ address: "103.90.220.15", family: 4 }],
                fetchFn: async () => ({
                    status: 302,
                    ok: false,
                    headers: new Headers({ location: "https://169.254.169.254/secret" }),
                }),
            }),
        /không nằm trong danh sách|không hợp lệ/i
    );

    // 5. Too many redirects (>2)
    await assert.rejects(
        () =>
            downloadRemoteBrandImage("https://r37.vietnamtrademark.net/trademarks/loop.jpg", {
                lookupFn: async () => [{ address: "103.90.220.15", family: 4 }],
                fetchFn: async () => ({
                    status: 302,
                    ok: false,
                    headers: new Headers({ location: "https://r37.vietnamtrademark.net/trademarks/loop2.jpg" }),
                }),
            }),
        /chuyển hướng/i
    );

    // 6. Oversized payload (>5MB)
    await assert.rejects(
        () =>
            downloadRemoteBrandImage("https://r37.vietnamtrademark.net/trademarks/big.jpg", {
                lookupFn: async () => [{ address: "103.90.220.15", family: 4 }],
                fetchFn: async () => ({
                    status: 200,
                    ok: true,
                    headers: new Headers({ "content-length": String(6 * 1024 * 1024) }),
                    arrayBuffer: async () => new ArrayBuffer(0),
                }),
            }),
        /5MB/i
    );

    // 7. Non-image magic bytes rejected
    await assert.rejects(
        () =>
            downloadRemoteBrandImage("https://r37.vietnamtrademark.net/trademarks/html.jpg", {
                lookupFn: async () => [{ address: "103.90.220.15", family: 4 }],
                fetchFn: async () => ({
                    status: 200,
                    ok: true,
                    headers: new Headers(),
                    arrayBuffer: async () => Buffer.from("<html>not an image</html>"),
                }),
            }),
        /Định dạng file|ảnh/i
    );

    // 8. Valid download saves to uploads/brands/<uuid>.jpg
    const saved = await downloadRemoteBrandImage("https://r37.vietnamtrademark.net/trademarks/valid.jpg", {
        lookupFn: async () => [{ address: "103.90.220.15", family: 4 }],
        fetchFn: async () => ({
            status: 200,
            ok: true,
            headers: new Headers(),
            arrayBuffer: async () => VALID_JPEG_BUFFER,
        }),
    });
    assert.match(saved.relativePath, /^brands\/[0-9a-f-]+\.jpg$/i);
    assert.equal(fs.existsSync(saved.fullPath), true);
    cleanupSavedBrandImageFiles([saved.fullPath]);
    assert.equal(fs.existsSync(saved.fullPath), false);

    // 9. Worker pool dedup, retry on transient 500, partial failure
    const callCounts = new Map();
    const poolRes = await downloadBatchBrandImages(
        [
            { itemId: 1, soDon: "D1", url: "https://r37.vietnamtrademark.net/trademarks/shared.jpg" },
            { itemId: 2, soDon: "D2", url: "https://r37.vietnamtrademark.net/trademarks/shared.jpg" },
            { itemId: 3, soDon: "D3", url: "https://r37.vietnamtrademark.net/trademarks/flaky.jpg" },
            { itemId: 4, soDon: "D4", url: "https://r37.vietnamtrademark.net/trademarks/missing.jpg" },
        ],
        {
            concurrency: 2,
            maxRetries: 1,
            skippedExisting: 1,
            downloadFn: async (url) => {
                const count = (callCounts.get(url) || 0) + 1;
                callCounts.set(url, count);
                if (url.includes("flaky") && count === 1) {
                    const err = new Error("HTTP 500");
                    err.statusCode = 500;
                    err.retryable = true;
                    throw err;
                }
                if (url.includes("missing")) {
                    const err = new Error("HTTP 404");
                    err.statusCode = 404;
                    err.retryable = false;
                    throw err;
                }
                return { relativePath: `brands/mock_${url.split("/").pop()}`, fullPath: null };
            },
        }
    );
    assert.equal(callCounts.get("https://r37.vietnamtrademark.net/trademarks/shared.jpg"), 1);
    assert.equal(callCounts.get("https://r37.vietnamtrademark.net/trademarks/flaky.jpg"), 2);
    assert.equal(callCounts.get("https://r37.vietnamtrademark.net/trademarks/missing.jpg"), 1);
    assert.equal(poolRes.summary.totalRequested, 4);
    assert.equal(poolRes.summary.downloaded, 3);
    assert.equal(poolRes.summary.skippedExisting, 1);
    assert.equal(poolRes.summary.failed, 1);

    console.log("✅ SSRF & remoteBrandImageHelper tests: ĐẠT");
}

async function runFuzzyMatchAndSeverityUnitTests() {
    // 1. normalizeCompanyName checks (VN & EN abbreviations, _x000d_, full-width punctuation)
    assert.equal(normalizeCompanyName("CTCP LEPINE"), "cong ty co phan lepine");
    assert.equal(normalizeCompanyName("CÔNG TY CỔ PHẦN LEPINE"), "cong ty co phan lepine");
    assert.equal(normalizeCompanyName("Cty CP ABC"), "cong ty co phan abc");
    assert.equal(normalizeCompanyName("Công ty Trách Nhiệm Hữu Hạn XYZ"), "cong ty tnhh xyz");
    assert.equal(normalizeCompanyName("Cty TNHH XYZ"), "cong ty tnhh xyz");
    assert.equal(normalizeCompanyName("Trách nhiệm hữu hạn ABC"), "tnhh abc");
    assert.equal(normalizeCompanyName("DNTN Minh Tâm"), "doanh nghiep tu nhan minh tam");
    assert.equal(normalizeCompanyName("ABC Co., Ltd."), "abc co ltd");
    assert.equal(normalizeCompanyName("ABC Company Limited"), "abc co ltd");
    assert.equal(normalizeCompanyName("XYZ Pte. Ltd."), "xyz pte ltd");
    assert.equal(normalizeCompanyName("Acme L.L.C."), "acme llc");
    assert.equal(normalizeCompanyName("Foo Incorporated"), "foo inc");
    assert.equal(normalizeCompanyName("Bar Inc."), "bar inc");
    assert.equal(normalizeCompanyName("Baz Sdn. Bhd."), "baz sdn bhd");
    assert.equal(
        normalizeCompanyName("Công ty_x000d_\n TNHH，Mylan（VN）"),
        "cong ty tnhh mylan vn"
    );

    // 2. Similarity scoring checks across real-world pairs
    assert.equal(computeCompanyNameSimilarity("CTCP LEPINE", "CÔNG TY CỔ PHẦN LEPINE"), 100);
    assert.ok(
        computeCompanyNameSimilarity("Công ty TNHH giấy MYLAN", "CÔNG TY TNHH SẢN XUẤT GIẤY MYLAN") >= 95
    );
    assert.ok(
        computeCompanyNameSimilarity("Nguyễn Thị Hiệu", "Nguyễn Thị Hiệu (Nhà thuốc Minh Đường)") >= 90
    );
    assert.ok(computeCompanyNameSimilarity("EVER AUSTRALIA PTY LTD", "Ever Australia") >= 95);
    assert.equal(computeCompanyNameSimilarity("ChangQing, YE", "YE CHANGQING"), 96);

    // 3. Inverted Index & cache in findFuzzyCustomerCandidates
    const fakeCustomers = [
        { id: 1, maKhachHang: "L00001", tenKhachHang: "CÔNG TY CỔ PHẦN LEPINE", diaChi: "Hà Nội", maSoThue: "0101" },
        { id: 2, maKhachHang: "M00001", tenKhachHang: "CÔNG TY TNHH SẢN XUẤT GIẤY MYLAN", diaChi: "Trà Vinh", maSoThue: "0102" },
        { id: 3, maKhachHang: "N00001", tenKhachHang: "Nguyễn Thị Hiệu (Nhà thuốc Minh Đường)", diaChi: "Hà Nội", maSoThue: null },
        { id: 4, maKhachHang: "E00001", tenKhachHang: "Ever Australia", diaChi: "Sydney", maSoThue: null },
        { id: 5, maKhachHang: "Y00001", tenKhachHang: "YE CHANGQING", diaChi: "China", maSoThue: null },
        { id: 6, maKhachHang: "Z00001", tenKhachHang: "Công ty TNHH Alpha One", diaChi: "HCM", maSoThue: null },
        { id: 7, maKhachHang: "Z00002", tenKhachHang: "Công ty TNHH Alpha Two", diaChi: "HCM", maSoThue: null },
        { id: 8, maKhachHang: "Z00003", tenKhachHang: "Công ty TNHH Alpha Three", diaChi: "HCM", maSoThue: null },
        { id: 9, maKhachHang: "Z00004", tenKhachHang: "Công ty TNHH Alpha Four", diaChi: "HCM", maSoThue: null },
    ];
    // Build context via direct fuzzyIndex-less fallback using mock? Wait: reuse real DB test for findFuzzyCustomerCandidates in integration test,
    // and check computeCompanyNameSimilarity ranking here.
    assert.ok(computeCompanyNameSimilarity("Alpha One", fakeCustomers[5].tenKhachHang) >= 95);
    assert.ok(computeCompanyNameSimilarity("Công ty Hoàn Toàn Khác", fakeCustomers[0].tenKhachHang) < 65);

    // 4. computeImp04FieldDiffs severity & normalization checks
    const baseDon = {
        maDonDangKy: "TEST_DIFF",
        soDon: "4-2024-99999",
        ngayNopDon: "2024-01-10",
        trangThaiVuViec: "1",
        daiDienSHTT: "IPAC",
        soBang: null,
        ngayCapBang: null,
        ngayHetHanBang: null,
    };
    const baseSnapshot = {
        tenNhanHieu: "TESTMARK",
        linkAnh: "brands/existing.jpg",
        tenKhachHang: "CÔNG TY CỔ PHẦN LEPINE",
        diaChiKhachHang: "Số 12, Phố Huế, Hà Nội.",
    };
    const baseSpdv = [{ maSPDV: "35", danhMucChiTietSPDV: "Quảng cáo, tiếp thị." }];

    // Benign diffs: IPAC vs SHTT IPAC, CTCP LEPINE vs CÔNG TY CỔ PHẦN LEPINE, punctuation-only SPDV & address
    const benign = computeImp04FieldDiffs({
        don: baseDon,
        gcn: null,
        snapshot: baseSnapshot,
        spdvRows: baseSpdv,
        chuDonRow: {
            tenChuDonTrenDon: "CÔNG TY CỔ PHẦN LEPINE",
            diaChiTrenDon: "Số 12, Phố Huế, Hà Nội.",
        },
        normalized: {
            daiDienSHTT: "SHTT IPAC",
            tenChuDonTrenDon: "CTCP LEPINE",
            diaChiTrenDon: "Số 12 Phố Huế Hà Nội",
            maSPDVList: ["35"],
            spdvDetails: [{ maSPDV: "35", danhMucChiTietSPDV: "Quảng cáo; tiếp thị" }],
        },
    });
    assert.equal(benign.fieldDiffs.length, 0, `Benign diffs phải rỗng, nhận: ${JSON.stringify(benign.fieldDiffs)}`);
    assert.equal(benign.hasCriticalValueDiff, false);

    // INFO-only diffs: different SPDV description, different address, different representative text
    const infoOnly = computeImp04FieldDiffs({
        don: baseDon,
        gcn: null,
        snapshot: baseSnapshot,
        spdvRows: baseSpdv,
        chuDonRow: {
            tenChuDonTrenDon: "CÔNG TY CỔ PHẦN LEPINE",
            diaChiTrenDon: "Số 12, Phố Huế, Hà Nội",
        },
        normalized: {
            daiDienSHTT: "Công ty Luật Bình Minh",
            diaChiTrenDon: "Số 99 Đường Láng, Đống Đa, Hà Nội",
            maSPDVList: ["35"],
            spdvDetails: [{ maSPDV: "35", danhMucChiTietSPDV: "Quản lý kinh doanh thương mại" }],
        },
    });
    assert.equal(infoOnly.hasValueDiff, true);
    assert.equal(infoOnly.hasCriticalValueDiff, false);
    assert.ok(infoOnly.fieldDiffs.every((d) => d.severity === "INFO"));

    // CRITICAL diffs: ngayNopDon, owner completely different, missing existing class
    const crit = computeImp04FieldDiffs({
        don: { ...baseDon, trangThaiVuViec: "2" },
        gcn: null,
        snapshot: baseSnapshot,
        spdvRows: [{ maSPDV: "9", danhMucChiTietSPDV: "A" }, { maSPDV: "35", danhMucChiTietSPDV: "B" }],
        chuDonRow: { tenChuDonTrenDon: "CÔNG TY CỔ PHẦN LEPINE" },
        normalized: {
            ngayNopDon: "2024-02-20",
            trangThaiVuViec: "1",
            tenChuDonTrenDon: "TẬP ĐOÀN ĐẠI DƯƠNG XANH",
            maSPDVList: ["35"],
        },
    });
    assert.equal(crit.hasCriticalValueDiff, true);
    assert.equal(crit.fieldDiffs.find((d) => d.field === "ngayNopDon").severity, "CRITICAL");
    assert.equal(crit.fieldDiffs.find((d) => d.field === "trangThaiVuViec").severity, "CRITICAL");
    assert.equal(crit.fieldDiffs.find((d) => d.field === "tenChuDonTrenDon").severity, "CRITICAL");
    assert.equal(crit.fieldDiffs.find((d) => d.field === "dsNhomSPDV").severity, "CRITICAL");

    console.log("✅ Fuzzy match & severity unit tests: ĐẠT");
}

async function runIntegrationTests() {
    await sequelize.authenticate();
    await syncDatabase();

    // Lưu trạng thái cấu hình phê duyệt hiện tại và tạm bật true cho bộ test Maker-Checker cũ
    const originalSetting = await SystemSetting.findByPk(AUTOFILL_REQUIRE_APPROVAL_KEY);
    const originalSettingSnapshot = originalSetting ? originalSetting.toJSON() : null;
    if (originalSetting) {
        await originalSetting.update({ settingValue: { enabled: true } });
    } else {
        await SystemSetting.create({
            settingKey: AUTOFILL_REQUIRE_APPROVAL_KEY,
            settingValue: { enabled: true },
            description: "Test snapshot",
            updatedBy: "TEST_VTN",
        });
    }
    invalidateAutoFillApprovalSettingCache();

    const stamp = Date.now();
    const kh = await KhachHangCuoi.findOne({ where: { daXoa: false }, order: [["id", "ASC"]] });
    const spdvRows = await SanPham_DichVu.findAll({ order: [["maSPDV", "ASC"]], limit: 2 });
    const nhanSu = await NhanSu.findOne({ order: [["maNhanSu", "ASC"]] });
    assert.ok(kh && spdvRows.length >= 2, "Cần dữ liệu nền KhachHangCuoi & SanPham_DichVu");
    const c1 = String(spdvRows[0].maSPDV).trim();
    const c2 = String(spdvRows[1].maSPDV).trim();

    const cleanup = {
        batchIds: [],
        maDonList: [],
        gcnIds: [],
        maNhanHieuList: [],
        guqIds: [],
        khIds: [],
        files: [],
    };

    try {
        // --- Seed 3 đơn hiện có ---
        const nhUnchanged = await NhanHieu.create({
            tenNhanHieu: `VTN_UNCHANGED_${stamp}`,
            linkAnh: "brands/existing-internal-mock.jpg",
        });
        cleanup.maNhanHieuList.push(nhUnchanged.maNhanHieu);

        const donUnchanged = await DonDangKy.create({
            maDonDangKy: `VTN_UNC_${stamp}`,
            maHoSo: `HSVTN_UNC_${stamp}`,
            maHoSoVuViec: `HSVTN_UNC_${stamp}`,
            soDon: `4-2024-U${String(stamp).slice(-5)}`,
            idKhachHang: kh.id,
            maNhanHieu: nhUnchanged.maNhanHieu,
            ngayNopDon: "2024-02-01",
            trangThaiVuViec: "1",
            trangThaiDon: "Nộp đơn",
            daiDienSHTT: "IPAC",
            maNguoiXuLy1: nhanSu?.maNhanSu || null,
            donGoc: 0,
            daXoa: false,
        });
        cleanup.maDonList.push(donUnchanged.maDonDangKy);
        await DonDK_SPDV.create({
            maDonDangKy: donUnchanged.maDonDangKy,
            maSPDV: c1,
            danhMucChiTietSPDV: "Mô tả cũ giữ nguyên",
        });
        await DonDangKy_ChuDon.create({
            maDonDangKy: donUnchanged.maDonDangKy,
            idKhachHang: kh.id,
            thuTu: 1,
            laChuDonChinh: true,
            tenChuDonTrenDon: kh.tenKhachHang,
            diaChiTrenDon: kh.diaChi || "Hà Nội",
        });

        // Đơn 2: đang giải quyết, thiếu số bằng, thêm nhóm c2
        const nhGrant = await NhanHieu.create({ tenNhanHieu: `VTN_GRANT_${stamp}` });
        cleanup.maNhanHieuList.push(nhGrant.maNhanHieu);
        const donGrant = await DonDangKy.create({
            maDonDangKy: `VTN_GR_${stamp}`,
            maHoSo: `HSVTN_GR_${stamp}`,
            maHoSoVuViec: `HSVTN_GR_${stamp}`,
            soDon: `4-2024-G${String(stamp).slice(-5)}`,
            idKhachHang: kh.id,
            maNhanHieu: nhGrant.maNhanHieu,
            ngayNopDon: "2024-03-10",
            trangThaiVuViec: "1",
            trangThaiDon: "Thẩm định nội dung",
            maNguoiXuLy1: nhanSu?.maNhanSu || null,
            clientsRef: "CLIENT-REF-KEEP",
            donGoc: 0,
            daXoa: false,
        });
        cleanup.maDonList.push(donGrant.maDonDangKy);
        await DonDK_SPDV.create({
            maDonDangKy: donGrant.maDonDangKy,
            maSPDV: c1,
            danhMucChiTietSPDV: "Mô tả gốc cần bảo vệ",
        });

        // Đơn 3: hết hạn
        const nhExp = await NhanHieu.create({ tenNhanHieu: `VTN_EXP_${stamp}` });
        cleanup.maNhanHieuList.push(nhExp.maNhanHieu);
        const soBangExp = `4-EXP-${String(stamp).slice(-5)}`;
        const gcnExp = await GCN_NH.create({
            soBang: soBangExp,
            soDon: `4-2014-E${String(stamp).slice(-5)}`,
            idKhachHang: kh.id,
            maNhanHieu: nhExp.maNhanHieu,
            tinhTrangPhapLy: "CON_HIEU_LUC",
            bangGoc: 0,
            daXoa: false,
        });
        cleanup.gcnIds.push(gcnExp.id);
        const donExp = await DonDangKy.create({
            maDonDangKy: `VTN_EX_${stamp}`,
            maHoSo: `HSVTN_EX_${stamp}`,
            maHoSoVuViec: `HSVTN_EX_${stamp}`,
            soDon: gcnExp.soDon,
            soBang: soBangExp,
            idGCN_NH: gcnExp.id,
            idKhachHang: kh.id,
            maNhanHieu: nhExp.maNhanHieu,
            trangThaiVuViec: "1",
            donGoc: 0,
            daXoa: false,
        });
        cleanup.maDonList.push(donExp.maDonDangKy);

        const soBangGrant = `4-GR-${String(stamp).slice(-5)}`;
        const madridSoDon = `1${String(stamp).slice(-6)}`; // 7 digits -> MADRID

        // Tạo batch IMP-04
        const createRes = await call(createAutoFillBatch, {
            body: {
                loaiImportCode: "IMP-04",
                forceReimport: true,
                items: [
                    // 1. Unchanged item (DB has brands/existing-internal-mock.jpg -> no diff!)
                    {
                        soDon: donUnchanged.soDon,
                        tenNhanHieu: nhUnchanged.tenNhanHieu,
                        linkAnhUrl: "https://r37.vietnamtrademark.net/trademarks/should-skip.jpg",
                        ngayNopDon: "2024-02-01",
                        trangThaiVuViec: "1",
                        daiDienSHTT: "IPAC",
                        tenChuDonTrenDon: kh.tenKhachHang,
                        diaChiTrenDon: kh.diaChi || "Hà Nội",
                        maSPDVList: [c1],
                        spdvDetails: [{ maSPDV: c1, danhMucChiTietSPDV: "Mô tả cũ giữ nguyên" }],
                        autoCreateGUQIfMissing: false,
                    },
                    // 2. Grant update: fill soBang, ngayCapBang, ngayHetHanBang, new SPDV c2, status 1 -> 2
                    {
                        soDon: donGrant.soDon,
                        soBang: soBangGrant,
                        ngayCapBang: "2026-01-15",
                        ngayHetHanBang: "2034-03-10",
                        trangThaiNguon: "Cấp bằng",
                        trangThaiVuViec: "2",
                        trangThaiDon: "Hoàn tất nhận bằng",
                        linkAnhUrl: "https://r37.vietnamtrademark.net/trademarks/grant.jpg",
                        maSPDVList: [c1, c2],
                        spdvDetails: [
                            { maSPDV: c1, danhMucChiTietSPDV: "Mô tả mới không được ghi đè" },
                            { maSPDV: c2, danhMucChiTietSPDV: "Dịch vụ nhóm mới" },
                        ],
                        autoCreateGUQIfMissing: false,
                    },
                    // 3. Expired status
                    {
                        soDon: donExp.soDon,
                        soBang: soBangExp,
                        trangThaiNguon: "Hết hạn",
                        trangThaiVuViec: "5",
                        tinhTrangPhapLy: "HET_HIEU_LUC",
                        autoCreateGUQIfMissing: false,
                    },
                    // 4. New Madrid application without soBang
                    {
                        soDon: madridSoDon,
                        tenNhanHieu: `VTN_MADRID_${stamp}`,
                        kenhNopDon: "MADRID",
                        soDangKyQuocTe: madridSoDon,
                        trangThaiVuViec: "1",
                        maSPDVList: [c1],
                        autoCreateGUQIfMissing: false,
                    },
                ],
            },
        });
        assert.equal(createRes.status, 201, JSON.stringify(createRes.body));
        const batchId = createRes.body.data.id;
        cleanup.batchIds.push(batchId);
        const batchItems = createRes.body.data.items;

        const itemUnc = batchItems.find((i) => i.soDon === donUnchanged.soDon);
        const itemGrant = batchItems.find((i) => i.soDon === donGrant.soDon);
        const itemExp = batchItems.find((i) => i.soDon === donExp.soDon);
        const itemMadrid = batchItems.find((i) => i.soDon === madridSoDon);

        assert.equal(itemUnc.matchStatus, "MATCH_UNCHANGED");
        assert.equal(itemUnc.hanhDongDuKien, "BO_QUA");
        assert.equal(itemUnc.selectedForApply, false);
        assert.equal(itemUnc.trangThaiDoiSoat, "TU_CHOI");
        assert.deepEqual(itemUnc.currentDbSnapshotJson.fieldDiffs, []);

        assert.equal(itemGrant.hanhDongDuKien, "CAP_NHAT_BO_SUNG");
        assert.equal(itemGrant.selectedForApply, true);
        assert.ok(itemGrant.currentDbSnapshotJson.fieldDiffs.some((d) => d.field === "soBang" && d.kind === "FILL_EMPTY"));

        // Bulk review test (items mode + filter mode)
        const bulkRes1 = await call(bulkReviewAutoFillItems, {
            params: { id: String(batchId) },
            body: {
                items: [{ id: itemExp.id, lyDoHieuChinh: "Xác nhận hết hạn" }],
            },
        });
        assert.equal(bulkRes1.status, 200, JSON.stringify(bulkRes1.body));
        assert.equal(bulkRes1.body.updatedCount, 1);

        const bulkRes2 = await call(bulkReviewAutoFillItems, {
            params: { id: String(batchId) },
            body: {
                filter: { matchStatus: "MATCH_UNCHANGED" },
                updates: { lyDoHieuChinh: "Không sai khác" },
            },
        });
        assert.equal(bulkRes2.status, 200, JSON.stringify(bulkRes2.body));
        assert.equal(bulkRes2.body.updatedCount, 1);

        // Submit batch (locks snapshot)
        const submitRes = await call(submitAutoFillBatch, { params: { id: String(batchId) } });
        assert.equal(submitRes.status, 200, JSON.stringify(submitRes.body));

        // Locked batch blocks bulk-review (409)
        const lockedBulk = await call(bulkReviewAutoFillItems, {
            params: { id: String(batchId) },
            body: { filter: { matchStatus: "MATCH_NEW" }, updates: { selectedForApply: false } },
        });
        assert.equal(lockedBulk.status, 409);

        // Apply batch with fake image download
        const tempBrandPath = path.resolve(UPLOAD_ROOT_DIR, "brands", `test_grant_${stamp}.jpg`);
        fs.mkdirSync(path.dirname(tempBrandPath), { recursive: true });
        fs.writeFileSync(tempBrandPath, VALID_JPEG_BUFFER);
        cleanup.files.push(tempBrandPath);

        const applyRes = await call(
            (req, res) =>
                applyAutoFillBatchWithDeps(req, res, {
                    downloadBatchImagesFn: async (tasks, opts) => {
                        const map = new Map();
                        const paths = new Set();
                        for (const task of tasks) {
                            map.set(task.itemId, `brands/test_grant_${stamp}.jpg`);
                            paths.add(tempBrandPath);
                        }
                        return {
                            downloadedImageMap: map,
                            savedFilePaths: paths,
                            failedImageList: [],
                            summary: {
                                totalRequested: tasks.length,
                                downloaded: map.size,
                                skippedExisting: opts.skippedExisting || 0,
                                failed: 0,
                                failedItems: [],
                            },
                        };
                    },
                }),
            { params: { id: String(batchId) } }
        );
        assert.equal(applyRes.status, 200, JSON.stringify(applyRes.body));
        assert.equal(applyRes.body.imageDownloadSummary.downloaded, 1);

        // Verify grant application updated DonDangKy, protected fields, created GCN_NH, preserved c1 description & added c2
        const reloadedGrant = await DonDangKy.findByPk(donGrant.maDonDangKy);
        assert.equal(reloadedGrant.maHoSoVuViec, `HSVTN_GR_${stamp}`);
        assert.equal(reloadedGrant.idKhachHang, kh.id);
        assert.equal(reloadedGrant.maNguoiXuLy1, nhanSu?.maNhanSu || null);
        assert.equal(reloadedGrant.clientsRef, "CLIENT-REF-KEEP");
        assert.equal(reloadedGrant.trangThaiVuViec, "2");
        assert.equal(reloadedGrant.soBang, soBangGrant);
        assert.ok(reloadedGrant.idGCN_NH, "Phải liên kết idGCN_NH sau khi tạo văn bằng");

        const createdGCN = await GCN_NH.findByPk(reloadedGrant.idGCN_NH);
        cleanup.gcnIds.push(createdGCN.id);
        assert.equal(createdGCN.soBang, soBangGrant);
        assert.equal(createdGCN.maNhanHieu, nhGrant.maNhanHieu);
        assert.equal(createdGCN.tinhTrangPhapLy, "CON_HIEU_LUC");
        assert.equal(createdGCN.ngayHetHanBang, "2034-03-10");
        assert.equal(createdGCN.hanGiaHan, "2033-09-10");

        const grantSpdvs = await DonDK_SPDV.findAll({ where: { maDonDangKy: donGrant.maDonDangKy } });
        const spdv1 = grantSpdvs.find((s) => String(s.maSPDV).trim() === c1);
        const spdv2 = grantSpdvs.find((s) => String(s.maSPDV).trim() === c2);
        assert.equal(spdv1.danhMucChiTietSPDV, "Mô tả gốc cần bảo vệ");
        assert.equal(spdv2.danhMucChiTietSPDV, "Dịch vụ nhóm mới");

        const reloadedNHGrant = await NhanHieu.findByPk(nhGrant.maNhanHieu);
        assert.equal(reloadedNHGrant.linkAnh, `brands/test_grant_${stamp}.jpg`);

        // Verify expired update
        const reloadedExpDon = await DonDangKy.findByPk(donExp.maDonDangKy);
        const reloadedExpGcn = await GCN_NH.findByPk(gcnExp.id);
        assert.equal(reloadedExpDon.trangThaiVuViec, "5");
        assert.equal(reloadedExpGcn.tinhTrangPhapLy, "HET_HIEU_LUC");

        // Verify new Madrid application created WITHOUT GCN_NH or empty GUQ
        const createdMadrid = await DonDangKy.findOne({ where: { soDon: madridSoDon, daXoa: false } });
        assert.ok(createdMadrid);
        cleanup.maDonList.push(createdMadrid.maDonDangKy);
        if (createdMadrid.maNhanHieu) cleanup.maNhanHieuList.push(createdMadrid.maNhanHieu);
        assert.equal(createdMadrid.kenhNopDon, "MADRID");
        assert.equal(createdMadrid.soDangKyQuocTe, madridSoDon);
        assert.equal(createdMadrid.idGCN_NH, null);
        assert.equal(createdMadrid.idGUQ, null);

        // --- Rollback cleanup test on Optimistic Locking 409 ---
        const nhLock = await NhanHieu.create({ tenNhanHieu: `VTN_LOCK_${stamp}` });
        cleanup.maNhanHieuList.push(nhLock.maNhanHieu);
        const donLock = await DonDangKy.create({
            maDonDangKy: `VTN_LK_${stamp}`,
            maHoSo: `HSVTN_LK_${stamp}`,
            maHoSoVuViec: `HSVTN_LK_${stamp}`,
            soDon: `4-2024-L${String(stamp).slice(-5)}`,
            idKhachHang: kh.id,
            maNhanHieu: nhLock.maNhanHieu,
            trangThaiVuViec: "1",
            donGoc: 0,
            daXoa: false,
        });
        cleanup.maDonList.push(donLock.maDonDangKy);

        const lockBatchRes = await call(createAutoFillBatch, {
            body: {
                loaiImportCode: "IMP-04",
                forceReimport: true,
                items: [
                    {
                        soDon: donLock.soDon,
                        linkAnhUrl: "https://r37.vietnamtrademark.net/trademarks/rollback.jpg",
                        ngayNopDon: "2024-05-01",
                        autoCreateGUQIfMissing: false,
                    },
                ],
            },
        });
        const lockBatchId = lockBatchRes.body.data.id;
        cleanup.batchIds.push(lockBatchId);
        await call(submitAutoFillBatch, { params: { id: String(lockBatchId) } });

        // Force stale expectedUpdatedAt by shifting it back 10 seconds
        await AutoFillImportItem.update(
            { expectedUpdatedAt: new Date(Date.now() - 10_000) },
            { where: { idBatch: lockBatchId } }
        );

        const orphanFile = path.resolve(UPLOAD_ROOT_DIR, "brands", `test_rollback_${stamp}.jpg`);
        fs.writeFileSync(orphanFile, VALID_JPEG_BUFFER);
        cleanup.files.push(orphanFile);

        const conflictRes = await call(
            (req, res) =>
                applyAutoFillBatchWithDeps(req, res, {
                    downloadBatchImagesFn: async (tasks) => {
                        const map = new Map();
                        const paths = new Set([orphanFile]);
                        for (const task of tasks) map.set(task.itemId, `brands/test_rollback_${stamp}.jpg`);
                        return {
                            downloadedImageMap: map,
                            savedFilePaths: paths,
                            failedImageList: [],
                            summary: { totalRequested: tasks.length, downloaded: map.size, skippedExisting: 0, failed: 0, failedItems: [] },
                        };
                    },
                }),
            { params: { id: String(lockBatchId) } }
        );
        assert.equal(conflictRes.status, 409, JSON.stringify(conflictRes.body));
        assert.equal(fs.existsSync(orphanFile), false, "File ảnh tạm phải bị xóa khi transaction bị rollback 409");

        // --- Quick regression check for IMP-01 / IMP-02 / IMP-03 ---
        const imp01 = await call(createAutoFillBatch, {
            body: {
                loaiImportCode: "IMP-01",
                forceReimport: true,
                items: [{ soDon: donUnchanged.soDon, soCongBaoDon: "450", ngayCongBoDon: "2024-06-01" }],
            },
        });
        assert.equal(imp01.status, 201);
        cleanup.batchIds.push(imp01.body.data.id);
        assert.equal(imp01.body.data.items[0].matchStatus, "MATCH_EXACT");

        const imp02 = await call(createAutoFillBatch, {
            body: {
                loaiImportCode: "IMP-02",
                forceReimport: true,
                items: [{ soBang: soBangExp, soCongBao: "451", ngayCongBo: "2024-07-01" }],
            },
        });
        assert.equal(imp02.status, 201);
        cleanup.batchIds.push(imp02.body.data.id);
        assert.equal(imp02.body.data.items[0].matchStatus, "MATCH_EXACT");

        const imp03 = await call(createAutoFillBatch, {
            body: {
                loaiImportCode: "IMP-03",
                forceReimport: true,
                items: [{ soDon: donUnchanged.soDon, soCongVan: `CV-${stamp}`, ngayCongVan: "2024-08-01" }],
            },
        });
        assert.equal(imp03.status, 201);
        cleanup.batchIds.push(imp03.body.data.id);
        assert.equal(imp03.body.data.items[0].matchStatus, "MATCH_EXACT");

        // --- Bulk-review payload re-evaluation: resolutionPreview, SKIPPED_NO_INFO (staff), sequential case codes ---
        const khCountBeforeBulk = await KhachHangCuoi.count();
        const bulkKhBatchRes = await call(createAutoFillBatch, {
            body: {
                loaiImportCode: "IMP-04",
                forceReimport: true,
                items: [
                    {
                        soDon: `4-2025-B1${String(stamp).slice(-4)}`,
                        tenNhanHieu: `VTN_B1_${stamp}`,
                        tenChuDonTrenDon: `CONG TY MOI CHUA CO ${stamp}`,
                        diaChiTrenDon: "123 Phố Huế, Hà Nội",
                        maThamChieuToKhai: `${kh.maKhachHang}-99001`,
                        trangThaiBanGocGUQ: "BAN_GOC_KEM_THEO",
                        createNewCustomerIfMissing: true,
                        autoCreateGUQIfMissing: true,
                    },
                    {
                        soDon: `4-2025-B2${String(stamp).slice(-4)}`,
                        tenNhanHieu: `VTN_B2_${stamp}`,
                        tenChuDonTrenDon: `CONG TY MOI KHAC ${stamp}`,
                        diaChiTrenDon: "456 Nguyễn Huệ, TP.HCM",
                        trangThaiBanGocGUQ: "BAN_GOC_KEM_THEO",
                        createNewCustomerIfMissing: true,
                        autoCreateGUQIfMissing: true,
                    },
                    {
                        soDon: `4-2025-B3${String(stamp).slice(-4)}`,
                        tenNhanHieu: `VTN_B3_${stamp}`,
                        tenChuDonTrenDon: `CONG TY BO QUA KH ${stamp}`,
                        diaChiTrenDon: "789 Lê Lợi, Đà Nẵng",
                        createNewCustomerIfMissing: true,
                        autoCreateGUQIfMissing: false,
                    },
                ],
            },
        });
        assert.equal(bulkKhBatchRes.status, 201, JSON.stringify(bulkKhBatchRes.body));
        const bulkKhBatchId = bulkKhBatchRes.body.data.id;
        cleanup.batchIds.push(bulkKhBatchId);
        const [bItem1, bItem2, bItem3] = bulkKhBatchRes.body.data.items;

        // 1) Staff toggles createNewCustomerIfMissing=false + idKhachHang=null via bulk-review (items mode) -> 200 (no 400!)
        const staffSkipRes = await call(bulkReviewAutoFillItems, {
            params: { id: String(bulkKhBatchId) },
            user: { maNhanSu: "STAFF_VTN", role: "staff" },
            body: {
                items: [
                    {
                        id: bItem3.id,
                        normalizedPayloadJson: {
                            idKhachHang: null,
                            createNewCustomerIfMissing: false,
                            autoCreateGUQIfMissing: false,
                        },
                    },
                ],
            },
        });
        assert.equal(staffSkipRes.status, 200, JSON.stringify(staffSkipRes.body));
        assert.equal(staffSkipRes.body.reevaluatedCount, 1);
        const skippedItem3 = staffSkipRes.body.items[0];
        assert.equal(skippedItem3.currentDbSnapshotJson.resolutionPreview.customerStatus, "SKIPPED_NO_INFO");
        assert.equal(skippedItem3.currentDbSnapshotJson.resolutionPreview.proposedCustomer, null);
        assert.equal(skippedItem3.currentDbSnapshotJson.resolutionPreview.guqStatus, "NOT_APPLICABLE");

        // 2) Assign the SAME idKhachHang + ignoreRefPrefixForCustomer=true + autoCreateGUQIfMissing=false to 2 new items via filter+updates
        const bulkAssignRes = await call(bulkReviewAutoFillItems, {
            params: { id: String(bulkKhBatchId) },
            user: { maNhanSu: "STAFF_VTN", role: "staff" },
            body: {
                filter: { ids: [bItem1.id, bItem2.id] },
                updates: {
                    normalizedPayloadJson: {
                        idKhachHang: kh.id,
                        ignoreRefPrefixForCustomer: true,
                        autoCreateGUQIfMissing: false,
                    },
                },
            },
        });
        assert.equal(bulkAssignRes.status, 200, JSON.stringify(bulkAssignRes.body));
        assert.equal(bulkAssignRes.body.updatedCount, 2);
        assert.equal(bulkAssignRes.body.reevaluatedCount, 2);

        const [reItem1, reItem2] = bulkAssignRes.body.items;
        const preview1 = reItem1.currentDbSnapshotJson.resolutionPreview;
        const preview2 = reItem2.currentDbSnapshotJson.resolutionPreview;
        assert.equal(preview1.customerStatus, "MATCHED_EXISTING");
        assert.equal(preview1.matchedCustomer.id, kh.id);
        assert.equal(preview2.customerStatus, "MATCHED_EXISTING");
        assert.equal(preview2.matchedCustomer.id, kh.id);
        assert.equal(preview1.guqStatus, "NOT_APPLICABLE");
        assert.equal(preview2.guqStatus, "NOT_APPLICABLE");
        assert.ok(preview1.proposedMaHoSoVuViec && preview2.proposedMaHoSoVuViec);
        assert.notEqual(
            preview1.proposedMaHoSoVuViec,
            preview2.proposedMaHoSoVuViec,
            "2 dòng cùng idKhachHang phải nhận mã hồ sơ nối tiếp không trùng ở bước Preview"
        );
        const suffix1 = Number.parseInt(preview1.proposedMaHoSoVuViec.split("-").pop(), 10);
        const suffix2 = Number.parseInt(preview2.proposedMaHoSoVuViec.split("-").pop(), 10);
        assert.equal(suffix2, suffix1 + 1, "proposedMaHoSoVuViec phải tăng nối tiếp +1");

        // 3) Single reviewAutoFillItem also preserves sibling reserved codes & lets staff toggle resolution controls without reason
        const singleReviewRes = await call(reviewAutoFillItem, {
            params: { id: String(bItem2.id) },
            user: { maNhanSu: "STAFF_VTN", role: "staff" },
            body: {
                normalizedPayloadJson: {
                    ...reItem2.normalizedPayloadJson,
                    idKhachHang: kh.id,
                    autoCreateGUQIfMissing: false,
                },
            },
        });
        assert.equal(singleReviewRes.status, 200, JSON.stringify(singleReviewRes.body));
        assert.equal(
            singleReviewRes.body.data.currentDbSnapshotJson.resolutionPreview.proposedMaHoSoVuViec,
            preview2.proposedMaHoSoVuViec,
            "reviewAutoFillItem đơn lẻ phải giữ chỗ mã của dòng anh em, không trùng preview1"
        );

        // Verify AuditLog recorded BULK_ITEM_REVIEWED with reevaluatedCount
        const bulkLogs = await AutoFillAuditLog.findAll({
            where: { batchId: bulkKhBatchId, action: "BULK_ITEM_REVIEWED" },
            order: [["id", "ASC"]],
        });
        assert.equal(bulkLogs.length, 2);
        assert.equal(bulkLogs[0].detailJson.reevaluatedCount, 1);
        assert.equal(bulkLogs[1].detailJson.reevaluatedCount, 2);

        // Submit -> both reviewAutoFillItem and bulkReviewAutoFillItems must return 409
        const submitBulkKh = await call(submitAutoFillBatch, { params: { id: String(bulkKhBatchId) } });
        assert.equal(submitBulkKh.status, 200, JSON.stringify(submitBulkKh.body));
        const lockedSingle = await call(reviewAutoFillItem, {
            params: { id: String(bItem1.id) },
            body: { selectedForApply: false },
        });
        assert.equal(lockedSingle.status, 409);
        const lockedBulk2 = await call(bulkReviewAutoFillItems, {
            params: { id: String(bulkKhBatchId) },
            body: { items: [{ id: bItem1.id, selectedForApply: false }] },
        });
        assert.equal(lockedBulk2.status, 409);

        // Apply -> verify sequential maHoSoVuViec in DB, item3 has idKhachHang=null + preserved DonDangKy_ChuDon, 0 new KhachHangCuoi
        const applyBulkKh = await call(applyAutoFillBatchWithDeps, {
            params: { id: String(bulkKhBatchId) },
        });
        assert.equal(applyBulkKh.status, 200, JSON.stringify(applyBulkKh.body));

        const appliedDons = await DonDangKy.findAll({
            where: { soDon: { [Op.in]: [bItem1.soDon, bItem2.soDon, bItem3.soDon] }, daXoa: false },
        });
        assert.equal(appliedDons.length, 3);
        for (const d of appliedDons) {
            cleanup.maDonList.push(d.maDonDangKy);
            if (d.maNhanHieu) cleanup.maNhanHieuList.push(d.maNhanHieu);
        }
        const donB1 = appliedDons.find((d) => d.soDon === bItem1.soDon);
        const donB2 = appliedDons.find((d) => d.soDon === bItem2.soDon);
        const donB3 = appliedDons.find((d) => d.soDon === bItem3.soDon);
        assert.equal(donB1.maHoSoVuViec, preview1.proposedMaHoSoVuViec);
        assert.equal(donB2.maHoSoVuViec, preview2.proposedMaHoSoVuViec);
        assert.notEqual(donB1.maHoSoVuViec, donB2.maHoSoVuViec);
        assert.equal(donB3.idKhachHang, null);
        const donB3ChuDon = await DonDangKy_ChuDon.findOne({ where: { maDonDangKy: donB3.maDonDangKy, thuTu: 1 } });
        assert.ok(donB3ChuDon, "DonDangKy_ChuDon phải được giữ lại dù idKhachHang = null");
        assert.equal(donB3ChuDon.tenChuDonTrenDon, `CONG TY BO QUA KH ${stamp}`);
        assert.equal(donB3ChuDon.idKhachHang, null);
        assert.equal(await KhachHangCuoi.count(), khCountBeforeBulk, "Không được tạo KhachHangCuoi rác");

        // --- Orphan maNhanHieu & inherited GCN_NH FK sanitization + per-item error context ---
        // 1. Unit test safeUpsertNhanHieuForDon directly with orphan ID
        const orphanId = 999999991;
        const clearedRes = await safeUpsertNhanHieuForDon({
            existingMaNhanHieu: orphanId,
            nhanHieuInput: null,
            isUpdate: true,
            isRelaxedIPACMode: true,
        });
        assert.equal(clearedRes.ok, true);
        assert.equal(clearedRes.maNhanHieu, null);
        assert.equal(clearedRes.orphanedCleared, true);

        const strictOrphanRes = await safeUpsertNhanHieuForDon({
            existingMaNhanHieu: orphanId,
            nhanHieuInput: null,
            isUpdate: true,
            isRelaxedIPACMode: false,
        });
        assert.equal(strictOrphanRes.ok, false);

        const healedRes = await safeUpsertNhanHieuForDon({
            existingMaNhanHieu: orphanId,
            nhanHieuInput: { tenNhanHieu: `VTN_HEAL_UNIT_${stamp}` },
            isUpdate: true,
            isRelaxedIPACMode: true,
        });
        assert.equal(healedRes.ok, true);
        assert.equal(healedRes.repairedFromOrphan, true);
        assert.ok(healedRes.maNhanHieu && healedRes.maNhanHieu !== orphanId);
        cleanup.maNhanHieuList.push(healedRes.maNhanHieu);

        // 2. Seed synthetic legacy DonDangKy rows with orphan FKs (using a single transaction so FOREIGN_KEY_CHECKS stays scoped)
        const orphanDon1Code = `VTN_ORPH1_${stamp}`;
        const orphanDon2Code = `VTN_ORPH2_${stamp}`;
        const orphanDon3Code = `VTN_ORPH3_${stamp}`;
        const orphanSoDon1 = `4-2025-O1${String(stamp).slice(-4)}`;
        const orphanSoDon2 = `4-2025-O2${String(stamp).slice(-4)}`;
        const orphanSoDon3 = `4-2025-O3${String(stamp).slice(-4)}`;
        const seedTx = await sequelize.transaction();
        try {
            await sequelize.query("SET FOREIGN_KEY_CHECKS = 0", { transaction: seedTx });
            await DonDangKy.create(
                {
                    maDonDangKy: orphanDon1Code,
                    maHoSo: `HS_${orphanDon1Code}`,
                    maHoSoVuViec: `HS_${orphanDon1Code}`,
                    soDon: orphanSoDon1,
                    idKhachHang: 0,
                    maNhanHieu: orphanId,
                    trangThaiVuViec: "1",
                    donGoc: 0,
                    daXoa: false,
                },
                { transaction: seedTx }
            );
            await DonDangKy.create(
                {
                    maDonDangKy: orphanDon2Code,
                    maHoSo: `HS_${orphanDon2Code}`,
                    maHoSoVuViec: `HS_${orphanDon2Code}`,
                    soDon: orphanSoDon2,
                    idKhachHang: kh.id,
                    maNhanHieu: orphanId,
                    trangThaiVuViec: "1",
                    donGoc: 0,
                    daXoa: false,
                },
                { transaction: seedTx }
            );
            await DonDangKy.create(
                {
                    maDonDangKy: orphanDon3Code,
                    maHoSo: `HS_${orphanDon3Code}`,
                    maHoSoVuViec: `HS_${orphanDon3Code}`,
                    soDon: orphanSoDon3,
                    idKhachHang: 0,
                    idDoiTac: 999999992,
                    maNhanHieu: orphanId,
                    trangThaiVuViec: "1",
                    donGoc: 0,
                    daXoa: false,
                },
                { transaction: seedTx }
            );
            await sequelize.query("SET FOREIGN_KEY_CHECKS = 1", { transaction: seedTx });
            await seedTx.commit();
        } catch (seedErr) {
            await sequelize.query("SET FOREIGN_KEY_CHECKS = 1", { transaction: seedTx }).catch(() => {});
            await seedTx.rollback();
            throw seedErr;
        }
        cleanup.maDonList.push(orphanDon1Code, orphanDon2Code, orphanDon3Code);

        const orphanSoBang1 = `4-OP1-${String(stamp).slice(-5)}`;
        const orphanSoBang2 = `4-OP2-${String(stamp).slice(-5)}`;
        const orphanSoBang3 = `4-OP3-${String(stamp).slice(-5)}`;

        const orphanBatchRes = await call(createAutoFillBatch, {
            body: {
                loaiImportCode: "IMP-04",
                forceReimport: true,
                items: [
                    // With brandInput -> creates new NhanHieu, heals don.maNhanHieu, creates GCN_NH with idKhachHang = null
                    {
                        soDon: orphanSoDon1,
                        soBang: orphanSoBang1,
                        tenNhanHieu: `VTN_ORPHAN_HEALED_${stamp}`,
                        ngayCapBang: "2026-02-01",
                        trangThaiNguon: "Cấp bằng",
                        trangThaiVuViec: "2",
                        autoCreateGUQIfMissing: false,
                    },
                    // Without brandInput -> clears don.maNhanHieu = null, creates GCN_NH with maNhanHieu = null
                    {
                        soDon: orphanSoDon2,
                        soBang: orphanSoBang2,
                        ngayCapBang: "2026-02-02",
                        trangThaiNguon: "Cấp bằng",
                        trangThaiVuViec: "2",
                        autoCreateGUQIfMissing: false,
                    },
                ],
            },
        });
        assert.equal(orphanBatchRes.status, 201, JSON.stringify(orphanBatchRes.body));
        const orphanBatchId = orphanBatchRes.body.data.id;
        cleanup.batchIds.push(orphanBatchId);
        await call(submitAutoFillBatch, { params: { id: String(orphanBatchId) } });

        const applyOrphanRes = await call(applyAutoFillBatchWithDeps, {
            params: { id: String(orphanBatchId) },
        });
        assert.equal(applyOrphanRes.status, 200, JSON.stringify(applyOrphanRes.body));

        const healedDon1 = await DonDangKy.findByPk(orphanDon1Code);
        assert.ok(healedDon1.maNhanHieu && healedDon1.maNhanHieu !== orphanId, "don1.maNhanHieu phải được chữa bằng ID mới");
        cleanup.maNhanHieuList.push(healedDon1.maNhanHieu);
        assert.ok(healedDon1.idGCN_NH);
        const orphanGcn1 = await GCN_NH.findByPk(healedDon1.idGCN_NH);
        cleanup.gcnIds.push(orphanGcn1.id);
        assert.equal(orphanGcn1.maNhanHieu, healedDon1.maNhanHieu);
        assert.equal(orphanGcn1.idKhachHang, null);

        const healedDon2 = await DonDangKy.findByPk(orphanDon2Code);
        assert.equal(healedDon2.maNhanHieu, null, "don2.maNhanHieu mồ côi không có brandInput phải được làm sạch về null");
        assert.ok(healedDon2.idGCN_NH);
        const orphanGcn2 = await GCN_NH.findByPk(healedDon2.idGCN_NH);
        cleanup.gcnIds.push(orphanGcn2.id);
        assert.equal(orphanGcn2.maNhanHieu, null);
        assert.equal(orphanGcn2.idKhachHang, kh.id);

        // 3. CONG_BAO_B creates GCN_NH from legacy DonDangKy with orphan idKhachHang=0, idDoiTac, maNhanHieu=2470
        const cbBatchRes = await call(createAutoFillBatch, {
            body: {
                loaiImportCode: "IMP-02",
                forceReimport: true,
                items: [
                    {
                        soDon: orphanSoDon3,
                        soBang: orphanSoBang3,
                        soCongBao: "460",
                        ngayCongBo: "2026-03-01",
                    },
                ],
            },
        });
        assert.equal(cbBatchRes.status, 201, JSON.stringify(cbBatchRes.body));
        const cbBatchId = cbBatchRes.body.data.id;
        cleanup.batchIds.push(cbBatchId);
        await call(submitAutoFillBatch, { params: { id: String(cbBatchId) } });
        const applyCbRes = await call(applyAutoFillBatchWithDeps, {
            params: { id: String(cbBatchId) },
        });
        assert.equal(applyCbRes.status, 200, JSON.stringify(applyCbRes.body));
        const orphanGcn3 = await GCN_NH.findOne({ where: { soBang: orphanSoBang3 } });
        assert.ok(orphanGcn3);
        cleanup.gcnIds.push(orphanGcn3.id);
        assert.equal(orphanGcn3.maNhanHieu, null);
        assert.equal(orphanGcn3.idKhachHang, null);
        assert.equal(orphanGcn3.idDoiTac, null);

        // 4. Per-item error context on applyAutoFillBatch failure (invalid optional FK idDoiTac)
        const errBatchRes = await call(createAutoFillBatch, {
            body: {
                loaiImportCode: "IMP-04",
                forceReimport: true,
                items: [
                    {
                        dongSo: 7,
                        soDon: `4-2025-ERR${String(stamp).slice(-4)}`,
                        tenNhanHieu: `VTN_ERR_${stamp}`,
                        idDoiTac: 999999999,
                        autoCreateGUQIfMissing: false,
                    },
                ],
            },
        });
        assert.equal(errBatchRes.status, 201);
        const errBatchId = errBatchRes.body.data.id;
        cleanup.batchIds.push(errBatchId);
        await call(submitAutoFillBatch, { params: { id: String(errBatchId) } });
        const errApplyRes = await call(applyAutoFillBatchWithDeps, { params: { id: String(errBatchId) } });
        assert.equal(errApplyRes.status, 400);
        assert.ok(
            errApplyRes.body.message.startsWith(`Dòng 7 (Số đơn 4-2025-ERR${String(stamp).slice(-4)}):`),
            `Thông báo lỗi phải gắn ngữ cảnh dòng/số đơn, nhận: ${errApplyRes.body.message}`
        );
        const failLog = await AutoFillAuditLog.findOne({
            where: { batchId: errBatchId, action: "APPLY_FAILED" },
        });
        assert.ok(failLog);
        assert.equal(failLog.detailJson.failedItem.dongSo, 7);

        // --- Fuzzy Match + Mandatory New Customer Approval Gate (IMP-04) ---
        const fuzzyTargetKH = await KhachHangCuoi.create({
            maKhachHang: `FZ${String(stamp).slice(-5)}`,
            tenVietTatKH: `LEPINE_${String(stamp).slice(-4)}`,
            tenKhachHang: `CÔNG TY TNHH SẢN XUẤT GIẤY MYLAN ${stamp}`,
            diaChi: "Hà Nội",
            daXoa: false,
        });
        cleanup.khIds.push(fuzzyTargetKH.id);

        const khCountBeforeGate = await KhachHangCuoi.count();
        const gateSoDonFuzzy = `4-2025-F1${String(stamp).slice(-4)}`;
        const gateSoDonNew = `4-2025-N1${String(stamp).slice(-4)}`;
        const gateBatchRes = await call(createAutoFillBatch, {
            body: {
                loaiImportCode: "IMP-04",
                forceReimport: true,
                items: [
                    {
                        soDon: gateSoDonFuzzy,
                        tenNhanHieu: `VTN_FUZZY_${stamp}`,
                        tenChuDonTrenDon: `Công ty TNHH giấy MYLAN ${stamp}`,
                        diaChiTrenDon: "Hà Nội",
                        autoCreateGUQIfMissing: false,
                    },
                    {
                        soDon: gateSoDonNew,
                        tenNhanHieu: `VTN_BRANDNEW_${stamp}`,
                        tenChuDonTrenDon: `ZORBAX QUANTUM ENTERPRISE ${stamp}`,
                        diaChiTrenDon: "Đà Nẵng",
                        autoCreateGUQIfMissing: false,
                    },
                ],
            },
        });
        assert.equal(gateBatchRes.status, 201, JSON.stringify(gateBatchRes.body));
        const gateBatchId = gateBatchRes.body.data.id;
        cleanup.batchIds.push(gateBatchId);

        const gItemFuzzy = gateBatchRes.body.data.items.find((i) => i.soDon === gateSoDonFuzzy);
        const gItemNew = gateBatchRes.body.data.items.find((i) => i.soDon === gateSoDonNew);
        const rpFuzzy = gItemFuzzy.currentDbSnapshotJson.resolutionPreview;
        const rpNew = gItemNew.currentDbSnapshotJson.resolutionPreview;

        assert.equal(rpFuzzy.customerStatus, "NEEDS_REVIEW_FUZZY");
        assert.ok(rpFuzzy.candidateCustomers.length >= 1 && rpFuzzy.candidateCustomers.length <= 3);
        assert.equal(rpFuzzy.candidateCustomers[0].id, fuzzyTargetKH.id);
        assert.ok(rpFuzzy.candidateCustomers[0].score >= 90);
        assert.equal(gItemFuzzy.trangThaiDoiSoat, "CAN_TRA_SOAT");

        assert.equal(rpNew.customerStatus, "PENDING_NEW_CUSTOMER");
        assert.deepEqual(rpNew.candidateCustomers, []);
        assert.equal(gItemNew.trangThaiDoiSoat, "CAN_TRA_SOAT");

        // Submit AND Apply MUST return 400 while unapproved
        const blockedSubmit = await call(submitAutoFillBatch, { params: { id: String(gateBatchId) } });
        assert.equal(blockedSubmit.status, 400, JSON.stringify(blockedSubmit.body));
        assert.equal(blockedSubmit.body.unapprovedCustomerItems.length, 2);

        const blockedApply = await call(applyAutoFillBatchWithDeps, { params: { id: String(gateBatchId) } });
        assert.equal(blockedApply.status, 400, JSON.stringify(blockedApply.body));
        assert.equal(await KhachHangCuoi.count(), khCountBeforeGate, "Không được tạo KH mới khi chưa duyệt");

        // Direct findFuzzyCustomerCandidates with preloaded context + caching check
        const testCtx = await buildBatchResolutionContext([{ soDon: gateSoDonFuzzy }]);
        const firstFuzzy = await findFuzzyCustomerCandidates(`Công ty TNHH giấy MYLAN ${stamp}`, { context: testCtx });
        const secondFuzzy = await findFuzzyCustomerCandidates(`Công ty TNHH giấy MYLAN ${stamp}`, { context: testCtx });
        assert.equal(firstFuzzy[0].id, fuzzyTargetKH.id);
        assert.deepEqual(firstFuzzy, secondFuzzy);

        // Bulk-review: select existing KH for fuzzy item, approveCreateNewCustomer=true for brand-new item
        const approveBulkRes = await call(bulkReviewAutoFillItems, {
            params: { id: String(gateBatchId) },
            user: { maNhanSu: "STAFF_VTN", role: "staff" },
            body: {
                items: [
                    {
                        id: gItemFuzzy.id,
                        normalizedPayloadJson: { idKhachHang: fuzzyTargetKH.id },
                    },
                    {
                        id: gItemNew.id,
                        normalizedPayloadJson: { approveCreateNewCustomer: true },
                    },
                ],
            },
        });
        assert.equal(approveBulkRes.status, 200, JSON.stringify(approveBulkRes.body));
        const appItemFuzzy = approveBulkRes.body.items.find((i) => i.id === gItemFuzzy.id);
        const appItemNew = approveBulkRes.body.items.find((i) => i.id === gItemNew.id);
        assert.equal(appItemFuzzy.currentDbSnapshotJson.resolutionPreview.customerStatus, "MATCHED_EXISTING");
        assert.equal(appItemFuzzy.currentDbSnapshotJson.resolutionPreview.customerMatchBy, "MANUAL_SELECTED");
        assert.equal(appItemFuzzy.normalizedPayloadJson.approveCreateNewCustomer, false);
        assert.equal(appItemFuzzy.trangThaiDoiSoat, "CHO_DUYET");

        assert.equal(appItemNew.currentDbSnapshotJson.resolutionPreview.customerStatus, "WILL_CREATE_NEW");
        assert.equal(appItemNew.trangThaiDoiSoat, "CHO_DUYET");

        // Now submit & apply succeed, creating EXACTLY 1 new KhachHangCuoi
        const okSubmit = await call(submitAutoFillBatch, { params: { id: String(gateBatchId) } });
        assert.equal(okSubmit.status, 200, JSON.stringify(okSubmit.body));
        const okApply = await call(applyAutoFillBatchWithDeps, { params: { id: String(gateBatchId) } });
        assert.equal(okApply.status, 200, JSON.stringify(okApply.body));
        assert.equal(await KhachHangCuoi.count(), khCountBeforeGate + 1, "Chỉ được tạo đúng 1 KH đã duyệt tạo mới");

        const gateDonFuzzy = await DonDangKy.findOne({ where: { soDon: gateSoDonFuzzy, daXoa: false } });
        const gateDonNew = await DonDangKy.findOne({ where: { soDon: gateSoDonNew, daXoa: false } });
        assert.ok(gateDonFuzzy && gateDonNew);
        cleanup.maDonList.push(gateDonFuzzy.maDonDangKy, gateDonNew.maDonDangKy);
        if (gateDonFuzzy.maNhanHieu) cleanup.maNhanHieuList.push(gateDonFuzzy.maNhanHieu);
        if (gateDonNew.maNhanHieu) cleanup.maNhanHieuList.push(gateDonNew.maNhanHieu);
        assert.equal(gateDonFuzzy.idKhachHang, fuzzyTargetKH.id);
        assert.ok(gateDonNew.idKhachHang && gateDonNew.idKhachHang !== fuzzyTargetKH.id);
        cleanup.khIds.push(gateDonNew.idKhachHang);

        // Verify benign existing-don diffs do NOT push to CAN_TRA_SOAT
        const benignBatchRes = await call(createAutoFillBatch, {
            body: {
                loaiImportCode: "IMP-04",
                forceReimport: true,
                items: [
                    {
                        soDon: donUnchanged.soDon,
                        tenNhanHieu: nhUnchanged.tenNhanHieu,
                        ngayNopDon: "2024-02-01",
                        trangThaiVuViec: "1",
                        daiDienSHTT: "SHTT IPAC",
                        tenChuDonTrenDon: kh.tenKhachHang,
                        diaChiTrenDon: (kh.diaChi || "Hà Nội") + "...",
                        maSPDVList: [c1],
                        spdvDetails: [{ maSPDV: c1, danhMucChiTietSPDV: "Mô tả cũ giữ nguyên!!!" }],
                        autoCreateGUQIfMissing: false,
                    },
                ],
            },
        });
        assert.equal(benignBatchRes.status, 201, JSON.stringify(benignBatchRes.body));
        cleanup.batchIds.push(benignBatchRes.body.data.id);
        assert.equal(benignBatchRes.body.data.items[0].matchStatus, "MATCH_UNCHANGED");
        assert.notEqual(benignBatchRes.body.data.items[0].trangThaiDoiSoat, "CAN_TRA_SOAT");

        console.log("✅ Integration & regression tests (IMP-01/02/03/04, GCN sync, bulk-review, orphan FK self-heal, fuzzy gate, benign diff suppression, error context, rollback cleanup): ĐẠT");
    } finally {
        for (const fp of cleanup.files) {
            if (fs.existsSync(fp)) {
                try {
                    fs.unlinkSync(fp);
                } catch {}
            }
        }
        if (cleanup.batchIds.length > 0) {
            await AutoFillAuditLog.destroy({ where: { batchId: { [Op.in]: cleanup.batchIds } } }).catch(() => {});
            await AutoFillImportItem.destroy({ where: { idBatch: { [Op.in]: cleanup.batchIds } } }).catch(() => {});
            await AutoFillImportBatch.destroy({ where: { id: { [Op.in]: cleanup.batchIds } } }).catch(() => {});
        }
        if (cleanup.maDonList.length > 0) {
            await AuditLog.destroy({
                where: { tableName: "DonDangKy", recordId: { [Op.in]: cleanup.maDonList } },
            }).catch(() => {});
            await LichSuThamDinh.destroy({ where: { maDonDangKy: { [Op.in]: cleanup.maDonList } } }).catch(() => {});
            await DonDangKy_ChuDon.destroy({ where: { maDonDangKy: { [Op.in]: cleanup.maDonList } } }).catch(() => {});
            await DonDK_SPDV.destroy({ where: { maDonDangKy: { [Op.in]: cleanup.maDonList } } }).catch(() => {});
            await DonDangKy.update({ idGCN_NH: null }, { where: { maDonDangKy: { [Op.in]: cleanup.maDonList } } }).catch(() => {});
        }
        if (cleanup.gcnIds.length > 0) {
            await AuditLog.destroy({
                where: { tableName: "GCN_NH", recordId: { [Op.in]: cleanup.gcnIds.map(String) } },
            }).catch(() => {});
            await GCN_NH.destroy({ where: { id: { [Op.in]: cleanup.gcnIds } } }).catch(() => {});
        }
        if (cleanup.maDonList.length > 0) {
            await DonDangKy.destroy({ where: { maDonDangKy: { [Op.in]: cleanup.maDonList } } }).catch(() => {});
        }
        if (cleanup.maNhanHieuList.length > 0) {
            await NhanHieu.destroy({ where: { maNhanHieu: { [Op.in]: cleanup.maNhanHieuList } } }).catch(() => {});
        }
        if (cleanup.guqIds.length > 0) {
            await GiayUyQuyen.destroy({ where: { id: { [Op.in]: cleanup.guqIds } } }).catch(() => {});
        }
        if (cleanup.khIds.length > 0) {
            await KhachHangCuoi.destroy({ where: { id: { [Op.in]: cleanup.khIds } } }).catch(() => {});
        }
        // Khôi phục đúng trạng thái ban đầu của AUTOFILL_REQUIRE_APPROVAL
        if (originalSettingSnapshot) {
            await SystemSetting.upsert({
                settingKey: originalSettingSnapshot.settingKey,
                settingValue: originalSettingSnapshot.settingValue,
                description: originalSettingSnapshot.description,
                updatedBy: originalSettingSnapshot.updatedBy,
            }).catch(() => {});
        } else {
            await SystemSetting.destroy({ where: { settingKey: AUTOFILL_REQUIRE_APPROVAL_KEY } }).catch(() => {});
        }
        invalidateAutoFillApprovalSettingCache();
    }
}

const callMiddleware = async (mw, { req = {}, user = { maNhanSu: "TEST_MW", role: "staff" } } = {}) => {
    let calledNext = false;
    const out = { status: 200, body: null, nextCalled: false };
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
    await mw({ ...req, user }, res, () => {
        calledNext = true;
    });
    out.nextCalled = calledNext;
    return out;
};

async function runApprovalToggleTests() {
    await sequelize.authenticate();
    await syncDatabase();

    // 1. Unit tests: parseApprovalSettingValue (object, boolean, string, fail-closed)
    assert.equal(parseApprovalSettingValue({ enabled: false }), false);
    assert.equal(parseApprovalSettingValue({ enabled: true }), true);
    assert.equal(parseApprovalSettingValue(false), false);
    assert.equal(parseApprovalSettingValue(true), true);
    assert.equal(parseApprovalSettingValue('{"enabled":false}'), false);
    assert.equal(parseApprovalSettingValue('{"enabled":true}'), true);
    assert.equal(parseApprovalSettingValue(null), true);
    assert.equal(parseApprovalSettingValue("not-json"), true);
    assert.equal(parseApprovalSettingValue({}), true);

    const originalSetting = await SystemSetting.findByPk(AUTOFILL_REQUIRE_APPROVAL_KEY);
    const originalSettingSnapshot = originalSetting ? originalSetting.toJSON() : null;
    const maxAuditLogIdBefore = (await AuditLog.max("id")) || 0;
    const stamp = Date.now();
    const kh = await KhachHangCuoi.findOne({ where: { daXoa: false }, order: [["id", "ASC"]] });
    assert.ok(kh, "Cần dữ liệu nền KhachHangCuoi");

    const cleanup = {
        batchIds: [],
        maDonList: [],
        maNhanHieuList: [],
        files: [],
    };
    const prevSelfApproveEnv = process.env.AUTOFILL_ALLOW_STAFF_SELF_APPROVE;
    delete process.env.AUTOFILL_ALLOW_STAFF_SELF_APPROVE;

    try {
        // 2. RBAC & validation cho GET/PUT /autofill/settings
        const putGuard = authorizeRoles("admin", "ceo");
        for (const deniedRole of ["staff", "manager", "trainee", "timesheet_staff"]) {
            const denied = await callMiddleware(putGuard, { user: { maNhanSu: "USER_X", role: deniedRole } });
            assert.equal(denied.nextCalled, false);
            assert.equal(denied.status, 403, `Role ${deniedRole} phải bị chặn 403 trên PUT /autofill/settings`);
        }
        for (const okRole of ["admin", "ceo"]) {
            const allowed = await callMiddleware(putGuard, { user: { maNhanSu: "USER_OK", role: okRole } });
            assert.equal(allowed.nextCalled, true, `Role ${okRole} phải được phép PUT /autofill/settings`);
        }

        for (const badVal of ["false", 1, 0, null, undefined, {}]) {
            const badRes = await call(updateAutoFillSettings, {
                body: { requireApproval: badVal },
                user: { maNhanSu: "ADMIN_TOGGLE", role: "admin" },
            });
            assert.equal(badRes.status, 400, `Giá trị ${JSON.stringify(badVal)} phải trả 400`);
        }

        // Toggle true -> false -> true và kiểm tra AuditLog
        const setTrueRes = await call(updateAutoFillSettings, {
            body: { requireApproval: true },
            user: { maNhanSu: "ADMIN_TOGGLE", role: "admin" },
        });
        assert.equal(setTrueRes.status, 200, JSON.stringify(setTrueRes.body));
        assert.equal(setTrueRes.body.data.requireApproval, true);
        assert.equal(setTrueRes.body.data.updatedBy, "ADMIN_TOGGLE");

        // Cache hit vs bypassCache
        const cachedBeforeRaw = await getAutoFillApprovalSetting({ bypassCache: false });
        assert.equal(cachedBeforeRaw.requireApproval, true);
        await SystemSetting.update(
            { settingValue: { enabled: false }, updatedBy: "RAW_DB" },
            { where: { settingKey: AUTOFILL_REQUIRE_APPROVAL_KEY } }
        );
        const stillCached = await getAutoFillApprovalSetting({ bypassCache: false });
        assert.equal(stillCached.requireApproval, true, "Cache TTL phải giữ giá trị cũ khi bypassCache=false");
        const bypassed = await getAutoFillApprovalSetting({ bypassCache: true });
        assert.equal(bypassed.requireApproval, false, "bypassCache=true phải đọc thẳng DB");

        // Admin PUT false (invalidate cache ngay lập tức)
        const setFalseRes = await call(updateAutoFillSettings, {
            body: { requireApproval: false },
            user: { maNhanSu: "CEO_TOGGLE", role: "ceo" },
        });
        assert.equal(setFalseRes.status, 200, JSON.stringify(setFalseRes.body));
        assert.equal(setFalseRes.body.data.requireApproval, false);
        assert.equal(setFalseRes.body.data.updatedBy, "CEO_TOGGLE");
        const afterInvalidate = await getAutoFillApprovalSetting({ bypassCache: false });
        assert.equal(afterInvalidate.requireApproval, false, "Sau khi update phải xóa cache ngay");

        const settingAuditLogs = await AuditLog.findAll({
            where: {
                id: { [Op.gt]: maxAuditLogIdBefore },
                tableName: "SystemSettings",
                recordId: AUTOFILL_REQUIRE_APPROVAL_KEY,
            },
            order: [["id", "ASC"]],
        });
        assert.equal(settingAuditLogs.length, 2);
        assert.equal(settingAuditLogs[0].action, "UPDATE");
        assert.equal(settingAuditLogs[0].changedBy, "ADMIN_TOGGLE");
        assert.equal(settingAuditLogs[1].changedBy, "CEO_TOGGLE");
        assert.deepEqual(settingAuditLogs[1].newData.settingValue, { enabled: false });

        // Tạo 1 batch CHO_PHE_DUYET để test pendingApprovalCount
        const pendingBatch = await AutoFillImportBatch.create({
            maBatch: `AF_PEND_${stamp}`,
            loaiImportCode: "IMP-04",
            nguonDuLieu: "EXCEL",
            tenFileNguon: "pending.xlsx",
            checksumSha256: String(stamp).padEnd(64, "0"),
            trangThaiBatch: "CHO_PHE_DUYET",
            maNhanSuTao: "STAFF_TOGGLE",
            maNhanSuTrinh: "STAFF_TOGGLE",
        });
        cleanup.batchIds.push(pendingBatch.id);

        const getByStaff = await call(getAutoFillSettings, { user: { maNhanSu: "STAFF_1", role: "staff" } });
        assert.equal(getByStaff.status, 200);
        assert.equal(getByStaff.body.requireApproval, false);
        assert.equal(getByStaff.body.pendingApprovalCount, 0);

        const getByManager = await call(getAutoFillSettings, { user: { maNhanSu: "MGR_1", role: "manager" } });
        assert.equal(getByManager.status, 200);
        assert.equal(getByManager.body.pendingApprovalCount, 0);

        const getByAdmin = await call(getAutoFillSettings, { user: { maNhanSu: "ADM_1", role: "admin" } });
        assert.equal(getByAdmin.status, 200);
        assert.ok(getByAdmin.body.pendingApprovalCount >= 1);

        // 3. Chế độ requireApproval = false
        for (const allowedRole of ["staff", "manager", "admin", "ceo"]) {
            const mwRes = await callMiddleware(authorizeApplyRoles, {
                user: { maNhanSu: `U_${allowedRole}`, role: allowedRole },
            });
            assert.equal(mwRes.nextCalled, true, `Khi tắt duyệt, ${allowedRole} phải được gọi /apply`);
        }
        for (const blockedRole of ["trainee", "timesheet_staff"]) {
            const mwRes = await callMiddleware(authorizeApplyRoles, {
                user: { maNhanSu: `U_${blockedRole}`, role: blockedRole },
            });
            assert.equal(mwRes.nextCalled, false);
            assert.equal(mwRes.status, 403);
        }

        // Seed 1 đơn IMP-04 để test direct apply kèm tải ảnh & kiểm tra preUseSelectedMode
        const nhDirect = await NhanHieu.create({ tenNhanHieu: `VTN_DIRECT_${stamp}` });
        cleanup.maNhanHieuList.push(nhDirect.maNhanHieu);
        const donDirect = await DonDangKy.create({
            maDonDangKy: `VTN_DR_${stamp}`,
            maHoSo: `HSVTN_DR_${stamp}`,
            maHoSoVuViec: `HSVTN_DR_${stamp}`,
            soDon: `4-2025-D${String(stamp).slice(-5)}`,
            idKhachHang: kh.id,
            maNhanHieu: nhDirect.maNhanHieu,
            trangThaiVuViec: "1",
            donGoc: 0,
            daXoa: false,
        });
        cleanup.maDonList.push(donDirect.maDonDangKy);

        const directBatchRes = await call(createAutoFillBatch, {
            user: { maNhanSu: "STAFF_TOGGLE", role: "staff" },
            body: {
                loaiImportCode: "IMP-04",
                forceReimport: true,
                items: [
                    {
                        soDon: donDirect.soDon,
                        ngayNopDon: "2025-02-15",
                        linkAnhUrl: "https://r37.vietnamtrademark.net/trademarks/direct.jpg",
                        autoCreateGUQIfMissing: false,
                    },
                ],
            },
        });
        assert.equal(directBatchRes.status, 201, JSON.stringify(directBatchRes.body));
        const directBatchId = directBatchRes.body.data.id;
        cleanup.batchIds.push(directBatchId);

        // submit phải trả 409 APPROVAL_DISABLED
        const disabledSubmit = await call(submitAutoFillBatch, {
            params: { id: String(directBatchId) },
            user: { maNhanSu: "STAFF_TOGGLE", role: "staff" },
        });
        assert.equal(disabledSubmit.status, 409);
        assert.equal(disabledSubmit.body.code, "APPROVAL_DISABLED");

        // Staff apply trực tiếp từ CHO_DOI_SOAT
        const directImgPath = path.resolve(UPLOAD_ROOT_DIR, "brands", `test_direct_${stamp}.jpg`);
        fs.mkdirSync(path.dirname(directImgPath), { recursive: true });
        fs.writeFileSync(directImgPath, VALID_JPEG_BUFFER);
        cleanup.files.push(directImgPath);

        const directApplyRes = await call(
            (req, res) =>
                applyAutoFillBatchWithDeps(req, res, {
                    downloadBatchImagesFn: async (tasks) => {
                        const map = new Map();
                        const paths = new Set([directImgPath]);
                        for (const task of tasks) {
                            map.set(task.itemId, `brands/test_direct_${stamp}.jpg`);
                        }
                        return {
                            downloadedImageMap: map,
                            savedFilePaths: paths,
                            failedImageList: [],
                            summary: {
                                totalRequested: tasks.length,
                                downloaded: map.size,
                                skippedExisting: 0,
                                failed: 0,
                                failedItems: [],
                            },
                        };
                    },
                }),
            {
                params: { id: String(directBatchId) },
                user: { maNhanSu: "STAFF_TOGGLE", role: "staff" },
            }
        );
        assert.equal(directApplyRes.status, 200, JSON.stringify(directApplyRes.body));
        assert.equal(directApplyRes.body.imageDownloadSummary.downloaded, 1);

        const directBatchDb = await AutoFillImportBatch.findByPk(directBatchId);
        assert.equal(directBatchDb.trangThaiBatch, "DA_AP_DUNG");
        assert.equal(directBatchDb.maNhanSuTrinh, "STAFF_TOGGLE");
        assert.equal(directBatchDb.maNhanSuDuyet, null);

        const directAudit = await AutoFillAuditLog.findOne({
            where: { batchId: directBatchId, action: "DIRECT_APPLIED" },
        });
        assert.ok(directAudit, "Phải ghi audit log DIRECT_APPLIED");
        assert.equal(directAudit.detailJson.directApply, true);
        assert.equal(directAudit.detailJson.requireApproval, false);

        const reloadedDirectNH = await NhanHieu.findByPk(nhDirect.maNhanHieu);
        assert.equal(reloadedDirectNH.linkAnh, `brands/test_direct_${stamp}.jpg`);

        // Các chốt an toàn vẫn hoạt động khi tắt duyệt:
        // (a) Dòng lỗi / CHUA_XAC_DINH -> 400
        const errBatchRes = await call(createAutoFillBatch, {
            user: { maNhanSu: "STAFF_TOGGLE", role: "staff" },
            body: {
                loaiImportCode: "IMP-04",
                forceReimport: true,
                items: [
                    {
                        soDon: `4-2025-ER${String(stamp).slice(-4)}`,
                        ngayNopDon: "2025-02-01",
                        autoCreateGUQIfMissing: false,
                    },
                ],
            },
        });
        assert.equal(errBatchRes.status, 201);
        const errBatchId = errBatchRes.body.data.id;
        cleanup.batchIds.push(errBatchId);
        await AutoFillImportItem.update(
            { selectedForApply: true, matchStatus: "ROW_ERROR", hanhDongDuKien: "CHUA_XAC_DINH", trangThaiDoiSoat: "LOI" },
            { where: { idBatch: errBatchId } }
        );
        const blockedErrApply = await call(applyAutoFillBatchWithDeps, {
            params: { id: String(errBatchId) },
            user: { maNhanSu: "STAFF_TOGGLE", role: "staff" },
        });
        assert.equal(blockedErrApply.status, 400);

        // (b) Chưa duyệt KH mới -> 400
        const unappKhBatchRes = await call(createAutoFillBatch, {
            user: { maNhanSu: "STAFF_TOGGLE", role: "staff" },
            body: {
                loaiImportCode: "IMP-04",
                forceReimport: true,
                items: [
                    {
                        soDon: `4-2025-NK${String(stamp).slice(-4)}`,
                        tenNhanHieu: `VTN_NK_${stamp}`,
                        tenChuDonTrenDon: `OMEGA UNKNOWN CORP ${stamp}`,
                        autoCreateGUQIfMissing: false,
                    },
                ],
            },
        });
        assert.equal(unappKhBatchRes.status, 201);
        cleanup.batchIds.push(unappKhBatchRes.body.data.id);
        const blockedKhApply = await call(applyAutoFillBatchWithDeps, {
            params: { id: String(unappKhBatchRes.body.data.id) },
            user: { maNhanSu: "STAFF_TOGGLE", role: "staff" },
        });
        assert.equal(blockedKhApply.status, 400);

        // (c) Optimistic Locking conflict -> 409
        const lockBatchRes = await call(createAutoFillBatch, {
            user: { maNhanSu: "STAFF_TOGGLE", role: "staff" },
            body: {
                loaiImportCode: "IMP-04",
                forceReimport: true,
                items: [{ soDon: donDirect.soDon, ghiChuNoiBo: "check lock", autoCreateGUQIfMissing: false }],
            },
        });
        assert.equal(lockBatchRes.status, 201);
        const lockBatchId = lockBatchRes.body.data.id;
        cleanup.batchIds.push(lockBatchId);
        await AutoFillImportItem.update(
            { selectedForApply: true, trangThaiDoiSoat: "CHO_DUYET", hanhDongDuKien: "CAP_NHAT_BO_SUNG", expectedUpdatedAt: new Date(Date.now() - 15_000) },
            { where: { idBatch: lockBatchId } }
        );
        const lockConflictRes = await call(applyAutoFillBatchWithDeps, {
            params: { id: String(lockBatchId) },
            user: { maNhanSu: "STAFF_TOGGLE", role: "staff" },
        });
        assert.equal(lockConflictRes.status, 409);

        // (d) Lô BI_TU_CHOI -> 409
        const rejBatch = await AutoFillImportBatch.create({
            maBatch: `AF_REJ_${stamp}`,
            loaiImportCode: "IMP-04",
            nguonDuLieu: "EXCEL",
            tenFileNguon: "rejected.xlsx",
            checksumSha256: String(stamp + 1).padEnd(64, "1"),
            trangThaiBatch: "BI_TU_CHOI",
            maNhanSuTao: "STAFF_TOGGLE",
            lyDoTuChoi: "Test reject",
        });
        cleanup.batchIds.push(rejBatch.id);
        const blockedRejApply = await call(applyAutoFillBatchWithDeps, {
            params: { id: String(rejBatch.id) },
            user: { maNhanSu: "STAFF_TOGGLE", role: "staff" },
        });
        assert.equal(blockedRejApply.status, 409);

        // 4. Chế độ requireApproval = true
        const reEnableRes = await call(updateAutoFillSettings, {
            body: { requireApproval: true },
            user: { maNhanSu: "ADMIN_TOGGLE", role: "admin" },
        });
        assert.equal(reEnableRes.status, 200);

        const staffBlockedMw = await callMiddleware(authorizeApplyRoles, {
            user: { maNhanSu: "STAFF_TOGGLE", role: "staff" },
        });
        assert.equal(staffBlockedMw.nextCalled, false);
        assert.equal(staffBlockedMw.status, 403);
        assert.equal(staffBlockedMw.body.code, "APPROVAL_REQUIRED_CHANGED");

        for (const mgrRole of ["manager", "admin", "ceo"]) {
            const mwRes = await callMiddleware(authorizeApplyRoles, {
                user: { maNhanSu: `U_${mgrRole}`, role: mgrRole },
            });
            assert.equal(mwRes.nextCalled, true, `Khi bật duyệt, ${mgrRole} phải được phép apply`);
        }

        // Luồng submit -> 4-eyes block cho staff -> manager approve & apply
        const onBatchRes = await call(createAutoFillBatch, {
            user: { maNhanSu: "STAFF_MAKER", role: "staff" },
            body: {
                loaiImportCode: "IMP-04",
                forceReimport: true,
                items: [
                    {
                        soDon: donDirect.soDon,
                        soBang: `4-ON-${String(stamp).slice(-5)}`,
                        ngayCapBang: "2026-06-01",
                        autoCreateGUQIfMissing: false,
                    },
                ],
            },
        });
        assert.equal(onBatchRes.status, 201);
        const onBatchId = onBatchRes.body.data.id;
        cleanup.batchIds.push(onBatchId);

        const submitOn = await call(submitAutoFillBatch, {
            params: { id: String(onBatchId) },
            user: { maNhanSu: "STAFF_MAKER", role: "staff" },
        });
        assert.equal(submitOn.status, 200, JSON.stringify(submitOn.body));

        const selfApproveBlocked = await call(applyAutoFillBatchWithDeps, {
            params: { id: String(onBatchId) },
            user: { maNhanSu: "STAFF_MAKER", role: "staff" },
        });
        assert.equal(selfApproveBlocked.status, 403, "Nhân viên không được tự duyệt lô mình trình khi bật chế độ duyệt");

        const mgrApplyOn = await call(applyAutoFillBatchWithDeps, {
            params: { id: String(onBatchId) },
            user: { maNhanSu: "MGR_CHECKER", role: "manager" },
        });
        assert.equal(mgrApplyOn.status, 200, JSON.stringify(mgrApplyOn.body));

        const onBatchDb = await AutoFillImportBatch.findByPk(onBatchId);
        assert.equal(onBatchDb.trangThaiBatch, "DA_AP_DUNG");
        assert.equal(onBatchDb.maNhanSuTrinh, "STAFF_MAKER");
        assert.equal(onBatchDb.maNhanSuDuyet, "MGR_CHECKER");

        const approvedAudit = await AutoFillAuditLog.findOne({
            where: { batchId: onBatchId, action: "APPROVED_AND_APPLIED" },
        });
        assert.ok(approvedAudit, "Phải ghi audit log APPROVED_AND_APPLIED khi bật duyệt");

        // Kiểm tra reject/revise vẫn hoạt động bình thường trên lô CHO_PHE_DUYET tồn đọng
        const rejectPending = await call(rejectAutoFillBatch, {
            params: { id: String(pendingBatch.id) },
            body: { lyDoTuChoi: "Kiểm tra reject lô tồn đọng" },
            user: { maNhanSu: "MGR_CHECKER", role: "manager" },
        });
        assert.equal(rejectPending.status, 200);
        const revisePending = await call(reviseAutoFillBatch, {
            params: { id: String(pendingBatch.id) },
            body: { ghiChu: "Mở lại" },
            user: { maNhanSu: "STAFF_TOGGLE", role: "staff" },
        });
        assert.equal(revisePending.status, 200);

        console.log("✅ Approval toggle tests (settings API, RBAC, direct apply, safety gates, 4-eyes re-enable): ĐẠT");
    } finally {
        if (prevSelfApproveEnv === undefined) {
            delete process.env.AUTOFILL_ALLOW_STAFF_SELF_APPROVE;
        } else {
            process.env.AUTOFILL_ALLOW_STAFF_SELF_APPROVE = prevSelfApproveEnv;
        }
        for (const fp of cleanup.files) {
            if (fs.existsSync(fp)) {
                try {
                    fs.unlinkSync(fp);
                } catch {}
            }
        }
        if (cleanup.batchIds.length > 0) {
            await AutoFillAuditLog.destroy({ where: { batchId: { [Op.in]: cleanup.batchIds } } }).catch(() => {});
            await AutoFillImportItem.destroy({ where: { idBatch: { [Op.in]: cleanup.batchIds } } }).catch(() => {});
            await AutoFillImportBatch.destroy({ where: { id: { [Op.in]: cleanup.batchIds } } }).catch(() => {});
        }
        if (cleanup.maDonList.length > 0) {
            const dons = await DonDangKy.findAll({
                where: { maDonDangKy: { [Op.in]: cleanup.maDonList } },
                attributes: ["maDonDangKy", "idGCN_NH"],
            }).catch(() => []);
            const gcnIds = dons.map((d) => d.idGCN_NH).filter(Boolean);
            await AuditLog.destroy({
                where: { tableName: "DonDangKy", recordId: { [Op.in]: cleanup.maDonList } },
            }).catch(() => {});
            await LichSuThamDinh.destroy({ where: { maDonDangKy: { [Op.in]: cleanup.maDonList } } }).catch(() => {});
            await DonDangKy_ChuDon.destroy({ where: { maDonDangKy: { [Op.in]: cleanup.maDonList } } }).catch(() => {});
            await DonDK_SPDV.destroy({ where: { maDonDangKy: { [Op.in]: cleanup.maDonList } } }).catch(() => {});
            await DonDangKy.update({ idGCN_NH: null }, { where: { maDonDangKy: { [Op.in]: cleanup.maDonList } } }).catch(() => {});
            if (gcnIds.length > 0) {
                await AuditLog.destroy({
                    where: { tableName: "GCN_NH", recordId: { [Op.in]: gcnIds.map(String) } },
                }).catch(() => {});
                await GCN_NH.destroy({ where: { id: { [Op.in]: gcnIds } } }).catch(() => {});
            }
            await DonDangKy.destroy({ where: { maDonDangKy: { [Op.in]: cleanup.maDonList } } }).catch(() => {});
        }
        if (cleanup.maNhanHieuList.length > 0) {
            await NhanHieu.destroy({ where: { maNhanHieu: { [Op.in]: cleanup.maNhanHieuList } } }).catch(() => {});
        }
        await AuditLog.destroy({
            where: {
                id: { [Op.gt]: maxAuditLogIdBefore },
                tableName: "SystemSettings",
                recordId: AUTOFILL_REQUIRE_APPROVAL_KEY,
            },
        }).catch(() => {});
        if (originalSettingSnapshot) {
            await SystemSetting.upsert({
                settingKey: originalSettingSnapshot.settingKey,
                settingValue: originalSettingSnapshot.settingValue,
                description: originalSettingSnapshot.description,
                updatedBy: originalSettingSnapshot.updatedBy,
            }).catch(() => {});
        } else {
            await SystemSetting.destroy({ where: { settingKey: AUTOFILL_REQUIRE_APPROVAL_KEY } }).catch(() => {});
        }
        invalidateAutoFillApprovalSettingCache();
    }
}

async function main() {
    await runParserUnitTests();
    await runSsrfAndImageHelperTests();
    await runFuzzyMatchAndSeverityUnitTests();
    await runIntegrationTests();
    await runApprovalToggleTests();
    console.log("🎉 Tất cả kiểm thử AutoFill IMP-04 (VietnamTrademarkNet) đều ĐẠT!");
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
