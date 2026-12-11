import xlsx from "xlsx";
import dayjs from "dayjs";
import customParseFormat from "dayjs/plugin/customParseFormat.js";

dayjs.extend(customParseFormat);

export const IMPORT_CODE_TO_NGUON = {
    "IMP-01": "CONG_BAO_A",
    "IMP-02": "CONG_BAO_B",
    "IMP-03": "CONG_VAN",
    "IMP-04": "EXCEL",
};

export const NGUON_TO_IMPORT_CODE = {
    CONG_BAO_A: "IMP-01",
    CONG_BAO_B: "IMP-02",
    CONG_VAN: "IMP-03",
    EXCEL: "IMP-04",
    TO_KHAI_EFILING: "IMP-04",
    TO_KHAI_CU: "IMP-04",
};

const normalizeHeaderKey = (raw) =>
    String(raw || "")
        .replace(/^\uFEFF/, "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/đ/g, "d")
        .replace(/Đ/g, "D")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "");

/**
 * Bảng ánh xạ alias header (tiếng Việt có/không dấu, tiếng Anh, camelCase) sang key chuẩn.
 */
const HEADER_ALIAS_MAP = {
    // Định danh đơn / văn bằng / công văn
    sodon: "soDon",
    so_don: "soDon",
    application_no: "soDon",
    so_don_dk: "soDon",
    mahosotthc: "maHoSoTTHC",
    ma_ho_so_tthc: "maHoSoTTHC",
    ma_tthc: "maHoSoTTHC",
    mathamchieutokhai: "maThamChieuToKhai",
    ma_tham_chieu_to_khai: "maThamChieuToKhai",
    ma_tham_chieu: "maThamChieuToKhai",
    mahosovuviec: "maHoSoVuViec",
    ma_ho_so_vu_viec: "maHoSoVuViec",
    ma_ho_so: "maHoSo",
    mahoso: "maHoSo",
    matter_no: "maHoSoVuViec",
    sobang: "soBang",
    so_bang: "soBang",
    so_van_bang: "soBang",
    so_gcn: "soBang",
    reg_no: "soBang",
    certificate_no: "soBang",
    socongvan: "soCongVan",
    so_cong_van: "soCongVan",
    so_thong_bao: "soCongVan",
    quyetdinhso: "quyetDinhSo",
    quyet_dinh_so: "quyetDinhSo",
    so_quyet_dinh: "quyetDinhSo",
    soquyetdinhchapnhanhople: "soQuyetDinhChapNhanHopLe",
    so_qd_chap_nhan_hop_le: "soQuyetDinhChapNhanHopLe",
    soquyetdinhtuchoi: "soQuyetDinhTuChoi",
    so_quyet_dinh_tu_choi: "soQuyetDinhTuChoi",
    sothongbaocapbang: "soThongBaoCapBang",
    so_thong_bao_cap_bang: "soThongBaoCapBang",
    socongbaodon: "soCongBaoDon",
    so_cong_bao_don: "soCongBaoDon",
    so_cong_bo_don: "soCongBaoDon",
    so_cong_bao_a: "soCongBaoDon",
    socongbao: "soCongBao",
    so_cong_bao: "soCongBao",
    so_cong_bo: "soCongBao",
    so_cong_bao_b: "soCongBao",

    // Ngày tháng
    ngaynopdon: "ngayNopDon",
    ngay_nop_don: "ngayNopDon",
    filing_date: "ngayNopDon",
    ngaykytokhai: "ngayKyToKhai",
    ngay_ky_to_khai: "ngayKyToKhai",
    ngaycongbodon: "ngayCongBoDon",
    ngay_cong_bo_don: "ngayCongBoDon",
    ngaycongbo: "ngayCongBo",
    ngay_cong_bo: "ngayCongBo",
    ngaycapbang: "ngayCapBang",
    ngay_cap_bang: "ngayCapBang",
    reg_date: "ngayCapBang",
    ngayhethanbang: "ngayHetHanBang",
    ngay_het_han_bang: "ngayHetHanBang",
    hangiahan: "hanGiaHan",
    han_gia_han: "hanGiaHan",
    ngayquyetdinhcapbang: "ngayQuyetDinhCapBang",
    ngay_quyet_dinh_cap_bang: "ngayQuyetDinhCapBang",
    ngaycongvan: "ngayCongVan",
    ngay_cong_van: "ngayCongVan",
    ngaynhanthongbaotuchoitd: "ngayNhanThongBaoTuChoiTD",
    ngay_nhan_thong_bao_tu_choi: "ngayNhanThongBaoTuChoiTD",
    ngay_thong_bao: "ngayNhanThongBaoTuChoiTD",
    ngayquyetdinhtuchoi: "ngayQuyetDinhTuChoi",
    ngay_quyet_dinh_tu_choi: "ngayQuyetDinhTuChoi",
    hantraloi: "hanTraLoi",
    han_tra_loi: "hanTraLoi",
    ngaythongbaocapbang: "ngayThongBaoCapBang",
    ngay_thong_bao_cap_bang: "ngayThongBaoCapBang",
    hannopphicapbang: "hanNopPhiCapBang",
    han_nop_phi_cap_bang: "hanNopPhiCapBang",
    hannopbangocguq: "hanNopBanGocGUQ",
    han_nop_ban_goc_guq: "hanNopBanGocGUQ",
    ngaynopbangocguq: "ngayNopBanGocGUQ",
    ngay_nop_ban_goc_guq: "ngayNopBanGocGUQ",

    // Thông tin nhãn hiệu & đơn
    tennhanhieu: "tenNhanHieu",
    ten_nhan_hieu: "tenNhanHieu",
    nhan_hieu: "tenNhanHieu",
    trademark: "tenNhanHieu",
    phanchunhanhieu: "phanChuNhanHieu",
    phan_chu_nhan_hieu: "phanChuNhanHieu",
    lanhanhinhthuantuy: "laNhanHinhThuanTuy",
    la_nhan_hinh_thuan_tuy: "laNhanHinhThuanTuy",
    loainhanhieu: "loaiNhanHieu",
    loai_nhan_hieu: "loaiNhanHieu",
    loaidauhieu: "loaiDauHieu",
    loai_dau_hieu: "loaiDauHieu",
    mausacyeucaubaoho: "mauSacYeuCauBaoHo",
    mau_sac_yeu_cau_bao_ho: "mauSacYeuCauBaoHo",
    mau_sac: "mauSacYeuCauBaoHo",
    motanhanhieu: "moTaNhanHieu",
    mo_ta_nhan_hieu: "moTaNhanHieu",
    tuyenboloaitrubaoho: "tuyenBoLoaiTruBaoHo",
    tuyen_bo_loai_tru_bao_ho: "tuyenBoLoaiTruBaoHo",
    yeu_to_loai_tru: "tuyenBoLoaiTruBaoHo",
    phienam: "phienAm",
    phien_am: "phienAm",
    dichnghia: "dichNghia",
    dich_nghia: "dichNghia",
    maphanloaivienna: "maPhanLoaiVienna",
    ma_phan_loai_vienna: "maPhanLoaiVienna",
    vienna: "maPhanLoaiVienna",
    kenhnopdon: "kenhNopDon",
    kenh_nop_don: "kenhNopDon",
    sodangkyquocte: "soDangKyQuocTe",
    so_dang_ky_quoc_te: "soDangKyQuocTe",
    trangthaidon: "trangThaiDon",
    trang_thai_don: "trangThaiDon",
    trangthaivuviec: "trangThaiVuViec",
    trang_thai_vu_viec: "trangThaiVuViec",
    loaidon: "loaiDon",
    loai_don: "loaiDon",

    // Chủ đơn & đại diện
    idkhachhang: "idKhachHang",
    id_khach_hang: "idKhachHang",
    makhachhang: "maKhachHang",
    ma_khach_hang: "maKhachHang",
    tenkhachhang: "tenKhachHang",
    ten_khach_hang: "tenKhachHang",
    tenchudontrendon: "tenChuDonTrenDon",
    ten_chu_don: "tenChuDonTrenDon",
    chu_don: "tenChuDonTrenDon",
    diachitrendon: "diaChiTrenDon",
    dia_chi_chu_don: "diaChiTrenDon",
    dia_chi: "diaChi",
    diachi: "diaChi",
    maquocgia: "maQuocGia",
    ma_quoc_gia: "maQuocGia",
    maquoctich: "maQuocTich",
    ma_quoc_tich: "maQuocTich",
    loaichudon: "loaiChuDon",
    loai_chu_don: "loaiChuDon",
    masothue: "maSoThue",
    ma_so_thue: "maSoThue",
    email: "email",
    sdt: "sdt",
    iddaidienshtt: "idDaiDienSHTT",
    id_dai_dien_shtt: "idDaiDienSHTT",
    daidienshtt: "daiDienSHTT",
    dai_dien_shtt: "daiDienSHTT",
    dai_dien_shcn: "daiDienSHTT",

    // SPDV, GUQ, Phí, Công văn
    nhomspdv: "nhomSPDV",
    nhom_spdv: "nhomSPDV",
    maspdvlist: "nhomSPDV",
    danhmucchitietspdv: "danhMucChiTietSPDV",
    danh_muc_chi_tiet_spdv: "danhMucChiTietSPDV",
    chitietspdv: "danhMucChiTietSPDV",
    giayuyquyengoc: "giayUyQuyenGoc",
    giay_uy_quyen_goc: "giayUyQuyenGoc",
    mauyquyen: "maUyQuyen",
    ma_uy_quyen: "maUyQuyen",
    trangthaibangocguq: "trangThaiBanGocGUQ",
    trang_thai_ban_goc_guq: "trangThaiBanGocGUQ",
    tonglephitokhai: "tongLePhiToKhai",
    tong_le_phi_to_khai: "tongLePhiToKhai",
    sodonuutien: "soDonUuTien",
    so_don_uu_tien: "soDonUuTien",
    ngayuutien: "ngayUuTien",
    ngay_uu_tien: "ngayUuTien",
    maquocgiauutien: "maQuocGiaUuTien",
    ma_quoc_gia_uu_tien: "maQuocGiaUuTien",
    cosouutien: "coSoUuTien",
    co_so_uu_tien: "coSoUuTien",

    loaithongbao: "loaiThongBao",
    loai_thong_bao: "loaiThongBao",
    loaithamdinh: "loaiThamDinh",
    loai_tham_dinh: "loaiThamDinh",
    ketquathamdinh: "ketQuaThamDinh",
    ket_qua_tham_dinh: "ketQuaThamDinh",
    lydotuchoi: "lyDoTuChoi",
    ly_do_tu_choi: "lyDoTuChoi",
    noidungtomtat: "noiDungTomTat",
    noi_dung_tom_tat: "noiDungTomTat",
    ghichu: "ghiChu",
    ghi_chu: "ghiChu",
};

const FEE_HEADER_ALIAS_MAP = {
    sodon: "soDon",
    so_don: "soDon",
    mahosotthc: "maHoSoTTHC",
    ma_ho_so_tthc: "maHoSoTTHC",
    mahosovuviec: "maHoSoVuViec",
    ma_ho_so_vu_viec: "maHoSoVuViec",
    giaidoanphi: "giaiDoanPhi",
    giai_doan_phi: "giaiDoanPhi",
    loaiphi: "loaiPhi",
    loai_phi: "loaiPhi",
    tenkhoanphi: "tenKhoanPhi",
    ten_khoan_phi: "tenKhoanPhi",
    donvitinh: "donViTinh",
    don_vi_tinh: "donViTinh",
    soluong: "soLuong",
    so_luong: "soLuong",
    mucthu: "mucThu",
    muc_thu: "mucThu",
    sotien: "soTien",
    so_tien: "soTien",
    loaitiente: "loaiTienTe",
    loai_tien_te: "loaiTienTe",
    nguondulieu: "nguonDuLieu",
    nguon_du_lieu: "nguonDuLieu",
};

const DATE_FIELDS = new Set([
    "ngayNopDon",
    "ngayKyToKhai",
    "ngayCongBoDon",
    "ngayCongBo",
    "ngayCapBang",
    "ngayHetHanBang",
    "hanGiaHan",
    "ngayQuyetDinhCapBang",
    "ngayCongVan",
    "ngayNhanThongBaoTuChoiTD",
    "ngayQuyetDinhTuChoi",
    "hanTraLoi",
    "ngayThongBaoCapBang",
    "hanNopPhiCapBang",
    "hanNopBanGocGUQ",
    "ngayNopBanGocGUQ",
    "ngayUuTien",
]);

const REQUIRED_GROUPS_BY_NGUON = {
    CONG_BAO_A: [["soDon"]],
    CONG_BAO_B: [["soBang"]],
    CONG_VAN: [["soDon"], ["soCongVan"]],
    EXCEL: [["soDon", "maHoSoTTHC", "maHoSoVuViec", "maHoSo"]],
    TO_KHAI_EFILING: [["soDon", "maHoSoTTHC", "maHoSoVuViec", "maHoSo"]],
    TO_KHAI_CU: [["soDon", "maHoSoTTHC", "maHoSoVuViec", "maHoSo"]],
};

/**
 * Parse giá trị ngày linh hoạt (YYYY-MM-DD, DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY, Excel serial).
 * Trả về { value: 'YYYY-MM-DD' | null, error: string | null }
 */
export const parseFlexibleDateValue = (raw, fieldName = "date") => {
    if (raw === undefined || raw === null || String(raw).trim() === "") {
        return { value: null, error: null };
    }

    if (raw instanceof Date && !isNaN(raw.getTime())) {
        return { value: dayjs(raw).format("YYYY-MM-DD"), error: null };
    }

    if (typeof raw === "number" && Number.isFinite(raw) && raw > 1000 && raw < 100000) {
        const utcDays = Math.floor(raw - 25569);
        const d = new Date(utcDays * 86400 * 1000);
        if (!isNaN(d.getTime())) {
            return { value: d.toISOString().slice(0, 10), error: null };
        }
    }

    const str = String(raw).trim();
    const formats = ["YYYY-MM-DD", "DD/MM/YYYY", "D/M/YYYY", "DD-MM-YYYY", "D-M-YYYY", "DD.MM.YYYY", "YYYY/MM/DD"];
    for (const fmt of formats) {
        const parsed = dayjs(str, fmt, true);
        if (parsed.isValid()) {
            return { value: parsed.format("YYYY-MM-DD"), error: null };
        }
    }

    return {
        value: null,
        error: `Sai định dạng ngày ở trường "${fieldName}": "${str}" (hỗ trợ YYYY-MM-DD hoặc DD/MM/YYYY)`,
    };
};

const parseFlexibleBool = (raw) => {
    if (raw === undefined || raw === null || String(raw).trim() === "") return undefined;
    if (typeof raw === "boolean") return raw;
    const s = String(raw).trim().toLowerCase();
    if (["1", "true", "yes", "co", "có", "x"].includes(s)) return true;
    if (["0", "false", "no", "khong", "không"].includes(s)) return false;
    return undefined;
};

const parseFlexibleNumber = (raw, fieldName) => {
    if (raw === undefined || raw === null || String(raw).trim() === "") {
        return { value: null, error: null };
    }
    if (typeof raw === "number") {
        return Number.isFinite(raw) ? { value: raw, error: null } : { value: null, error: `Số không hợp lệ ở "${fieldName}"` };
    }
    const cleaned = String(raw).trim().replace(/,/g, "");
    const n = Number(cleaned);
    if (!Number.isFinite(n)) {
        return { value: null, error: `Giá trị số không hợp lệ ở "${fieldName}": "${raw}"` };
    }
    return { value: n, error: null };
};

const buildRowIdentityKeys = (row) => {
    const keys = [];
    if (row.soDon) keys.push(`DON:${String(row.soDon).replace(/[\s-]+/g, "").toUpperCase()}`);
    if (row.maHoSoTTHC) keys.push(`TTHC:${String(row.maHoSoTTHC).trim().toUpperCase()}`);
    if (row.maHoSoVuViec) keys.push(`HS:${String(row.maHoSoVuViec).trim().toUpperCase()}`);
    if (row.maHoSo) keys.push(`HS:${String(row.maHoSo).trim().toUpperCase()}`);
    return keys;
};

/**
 * Parse file Excel/CSV buffer thành headerValidationJson + parsedItems chuẩn hóa.
 */
export const parseAutoFillSpreadsheetBuffer = (buffer, { originalName = "", nguonDuLieu = "EXCEL", loaiImportCode = null } = {}) => {
    const resolvedNguon = IMPORT_CODE_TO_NGUON[loaiImportCode] || nguonDuLieu || "EXCEL";
    const workbook = xlsx.read(buffer, {
        type: "buffer",
        codepage: 65001,
        cellDates: true,
        raw: true,
    });

    if (!workbook.SheetNames || workbook.SheetNames.length === 0) {
        return {
            headerValidationJson: {
                valid: false,
                sheetName: null,
                feeSheetName: null,
                missingRequiredColumns: ["File không có sheet dữ liệu"],
                unknownColumns: [],
                mappedColumns: {},
            },
            parsedItems: [],
        };
    }

    // Chọn sheet chính (ưu tiên sheet có tên chứa "don" / "đơn" hoặc sheet đầu tiên)
    const primarySheetName =
        workbook.SheetNames.find((name) => {
            const norm = normalizeHeaderKey(name);
            return norm.includes("don") || norm.includes("cong_bao") || norm.includes("cong_van");
        }) || workbook.SheetNames[0];

    const sheet = workbook.Sheets[primarySheetName];
    const matrix = xlsx.utils.sheet_to_json(sheet, { header: 1, defval: "" });
    const nonEmptyRows = matrix.filter((r) => Array.isArray(r) && r.some((cell) => String(cell ?? "").trim() !== ""));

    if (nonEmptyRows.length === 0) {
        return {
            headerValidationJson: {
                valid: false,
                sheetName: primarySheetName,
                feeSheetName: null,
                missingRequiredColumns: ["File không có dòng tiêu đề/dữ liệu"],
                unknownColumns: [],
                mappedColumns: {},
            },
            parsedItems: [],
        };
    }

    const rawHeaders = nonEmptyRows[0].map((h) => String(h ?? "").trim());
    const mappedColumns = {};
    const unknownColumns = [];
    const presentCanonicalFields = new Set();

    rawHeaders.forEach((rawHeader, colIdx) => {
        if (!rawHeader) return;
        const norm = normalizeHeaderKey(rawHeader);
        const compact = norm.replace(/_/g, "");
        const canonical = HEADER_ALIAS_MAP[norm] || HEADER_ALIAS_MAP[compact] || null;
        if (canonical) {
            mappedColumns[rawHeader] = canonical;
            presentCanonicalFields.add(canonical);
        } else {
            unknownColumns.push(rawHeader);
        }
    });

    const requiredGroups = REQUIRED_GROUPS_BY_NGUON[resolvedNguon] || [["soDon"]];
    const missingRequiredColumns = [];
    for (const group of requiredGroups) {
        const hasAny = group.some((field) => presentCanonicalFields.has(field));
        if (!hasAny) {
            missingRequiredColumns.push(group.join(" / "));
        }
    }

    // Parse sheet phụ "Chi tiết phí" nếu có
    const feeSheetName = workbook.SheetNames.find((name) => {
        if (name === primarySheetName) return false;
        const norm = normalizeHeaderKey(name);
        return norm.includes("phi") || norm.includes("fee");
    }) || null;

    const feeRowsByKey = new Map();
    if (feeSheetName) {
        const feeMatrix = xlsx.utils.sheet_to_json(workbook.Sheets[feeSheetName], { header: 1, defval: "" });
        const feeNonEmpty = feeMatrix.filter((r) => Array.isArray(r) && r.some((cell) => String(cell ?? "").trim() !== ""));
        if (feeNonEmpty.length > 1) {
            const feeHeaders = feeNonEmpty[0].map((h) => String(h ?? "").trim());
            const feeColMap = feeHeaders.map((h) => {
                const norm = normalizeHeaderKey(h);
                return FEE_HEADER_ALIAS_MAP[norm] || FEE_HEADER_ALIAS_MAP[norm.replace(/_/g, "")] || null;
            });

            for (let rIdx = 1; rIdx < feeNonEmpty.length; rIdx++) {
                const rowCells = feeNonEmpty[rIdx];
                const feeObj = {};
                feeColMap.forEach((field, cIdx) => {
                    if (field && rowCells[cIdx] !== undefined && String(rowCells[cIdx]).trim() !== "") {
                        feeObj[field] = rowCells[cIdx];
                    }
                });
                if (!feeObj.tenKhoanPhi) continue;
                const keys = buildRowIdentityKeys(feeObj);
                const feeItem = {
                    giaiDoanPhi: feeObj.giaiDoanPhi ? String(feeObj.giaiDoanPhi).trim() : "NOP_DON",
                    loaiPhi: feeObj.loaiPhi ? String(feeObj.loaiPhi).trim() : null,
                    tenKhoanPhi: String(feeObj.tenKhoanPhi).trim(),
                    donViTinh: feeObj.donViTinh ? String(feeObj.donViTinh).trim() : null,
                    soLuong: Number(feeObj.soLuong) || 1,
                    mucThu: feeObj.mucThu !== undefined ? Number(String(feeObj.mucThu).replace(/,/g, "")) || null : null,
                    soTien: feeObj.soTien !== undefined ? Number(String(feeObj.soTien).replace(/,/g, "")) || 0 : 0,
                    loaiTienTe: feeObj.loaiTienTe ? String(feeObj.loaiTienTe).trim() : "VND",
                    nguonDuLieu: feeObj.nguonDuLieu ? String(feeObj.nguonDuLieu).trim() : "TO_KHAI",
                };
                for (const k of keys) {
                    if (!feeRowsByKey.has(k)) feeRowsByKey.set(k, []);
                    feeRowsByKey.get(k).push(feeItem);
                }
            }
        }
    }

    const headerValidationJson = {
        valid: missingRequiredColumns.length === 0,
        fileName: originalName,
        sheetName: primarySheetName,
        feeSheetName,
        missingRequiredColumns,
        unknownColumns,
        mappedColumns,
    };

    if (!headerValidationJson.valid) {
        return { headerValidationJson, parsedItems: [] };
    }

    const parsedItems = [];
    for (let rIdx = 1; rIdx < nonEmptyRows.length; rIdx++) {
        const cells = nonEmptyRows[rIdx];
        const rawExtracted = {};
        const normalized = {};
        const rowErrors = [];

        rawHeaders.forEach((rawHeader, colIdx) => {
            if (!rawHeader) return;
            const cellVal = cells[colIdx];
            if (cellVal !== undefined && cellVal !== null && String(cellVal).trim() !== "") {
                rawExtracted[rawHeader] = cellVal;
            }
            const canonical = mappedColumns[rawHeader];
            if (!canonical) return;

            if (DATE_FIELDS.has(canonical)) {
                const parsedDate = parseFlexibleDateValue(cellVal, rawHeader);
                if (parsedDate.error) {
                    rowErrors.push(parsedDate.error);
                } else if (parsedDate.value !== null) {
                    normalized[canonical] = parsedDate.value;
                }
                return;
            }

            if (canonical === "laNhanHinhThuanTuy" || canonical === "giayUyQuyenGoc") {
                const boolVal = parseFlexibleBool(cellVal);
                if (boolVal !== undefined) normalized[canonical] = boolVal;
                return;
            }

            if (canonical === "tongLePhiToKhai" || canonical === "loaiDon") {
                const numRes = parseFlexibleNumber(cellVal, rawHeader);
                if (numRes.error) {
                    rowErrors.push(numRes.error);
                } else if (numRes.value !== null) {
                    normalized[canonical] = numRes.value;
                }
                return;
            }

            if (canonical === "nhomSPDV") {
                const text = String(cellVal ?? "").trim();
                if (text) {
                    normalized.maSPDVList = text
                        .split(/[;,|]+/)
                        .map((s) => s.trim())
                        .filter(Boolean);
                }
                return;
            }

            const strVal = cellVal !== undefined && cellVal !== null ? String(cellVal).trim() : "";
            if (strVal !== "") {
                normalized[canonical] = strVal;
            }
        });

        // Gắn quyền ưu tiên nếu có cột quyền ưu tiên phẳng
        if (normalized.soDonUuTien) {
            normalized.quyenUuTiens = [
                {
                    thuTu: 1,
                    soDonUuTien: normalized.soDonUuTien,
                    ngayUuTien: normalized.ngayUuTien || null,
                    maQuocGiaUuTien: normalized.maQuocGiaUuTien || null,
                    coSoUuTien: normalized.coSoUuTien || "CONG_UOC_PARIS",
                },
            ];
        }

        // Gắn spdvDetails nếu có danhMucChiTietSPDV đi kèm maSPDVList
        if (Array.isArray(normalized.maSPDVList) && normalized.maSPDVList.length > 0 && normalized.danhMucChiTietSPDV) {
            normalized.spdvDetails = normalized.maSPDVList.map((maSPDV, i) => ({
                maSPDV,
                danhMucChiTietSPDV: i === 0 ? normalized.danhMucChiTietSPDV : null,
            }));
        }

        // Gắn chi tiết phí từ sheet phụ nếu khớp định danh
        const idKeys = buildRowIdentityKeys(normalized);
        for (const k of idKeys) {
            if (feeRowsByKey.has(k)) {
                normalized.chiTietPhis = feeRowsByKey.get(k);
                break;
            }
        }

        // Validate tối thiểu theo loại import
        if (resolvedNguon === "CONG_BAO_A" && !normalized.soDon) {
            rowErrors.push("Thiếu số đơn (soDon)");
        } else if (resolvedNguon === "CONG_BAO_B" && !normalized.soBang) {
            rowErrors.push("Thiếu số bằng (soBang)");
        } else if (resolvedNguon === "CONG_VAN" && (!normalized.soDon || !normalized.soCongVan)) {
            rowErrors.push("Thiếu số đơn hoặc số công văn");
        } else if (["EXCEL", "TO_KHAI_EFILING", "TO_KHAI_CU"].includes(resolvedNguon)) {
            if (!normalized.soDon && !normalized.maHoSoTTHC && !normalized.maHoSoVuViec && !normalized.maHoSo) {
                rowErrors.push("Thiếu số đơn / mã TTHC / mã hồ sơ");
            }
        }

        parsedItems.push({
            dongSo: rIdx + 1,
            rawExtractedJson: rawExtracted,
            normalizedPayloadJson: normalized,
            rowErrors,
        });
    }

    return { headerValidationJson, parsedItems };
};
