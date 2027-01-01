import crypto from "crypto";
import path from "path";
import xlsx from "xlsx";
import { cleanStr, createSystemImportError, normalizeLookupKey } from "./systemImportShared.js";

export const MAX_SYSTEM_IMPORT_FILE_BYTES = 20 * 1024 * 1024;
export const MAX_SYSTEM_IMPORT_ROWS = 5000;
export const PREFERRED_SHEET_NAME = "Nhập vào hệ thống";

const normalizeHeaderKey = (raw) =>
    String(raw ?? "")
        .replace(/^\uFEFF/, "")
        .replace(/\(\s*\*+\s*\)/g, " ")
        .replace(/\(\s*bắt\s*buộc\s*\)/gi, " ")
        .replace(/\(\s*bat\s*buoc\s*\)/gi, " ")
        .replace(/\(\s*required\s*\)/gi, " ")
        .replace(/\*/g, " ")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/đ/g, "d")
        .replace(/Đ/g, "D")
        .replace(/\u00A0/g, " ")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "");

const PARTNER_HEADER_ALIASES = {
    // maDoiTac
    madoitac: "maDoiTac",
    ma_doi_tac: "maDoiTac",
    ma_dt: "maDoiTac",
    partner_code: "maDoiTac",
    instructing_firm_code: "maDoiTac",
    firm_code: "maDoiTac",
    code: "maDoiTac",
    // tenDoiTac
    tendoitac: "tenDoiTac",
    ten_doi_tac: "tenDoiTac",
    doi_tac: "tenDoiTac",
    partner_name: "tenDoiTac",
    instructing_firm: "tenDoiTac",
    firm_name: "tenDoiTac",
    name: "tenDoiTac",
    // maQuocGia
    maquocgia: "maQuocGia",
    ma_quoc_gia: "maQuocGia",
    quoc_gia: "maQuocGia",
    quocgia: "maQuocGia",
    ten_quoc_gia: "maQuocGia",
    country: "maQuocGia",
    country_code: "maQuocGia",
    // nguoiLienHe
    nguoilienhe: "nguoiLienHe",
    nguoi_lien_he: "nguoiLienHe",
    lien_he: "nguoiLienHe",
    contact_person: "nguoiLienHe",
    contact: "nguoiLienHe",
    // diaChi
    diachi: "diaChi",
    dia_chi: "diaChi",
    address: "diaChi",
    // sdt
    sdt: "sdt",
    so_dien_thoai: "sdt",
    sodienthoai: "sdt",
    dien_thoai: "sdt",
    tel: "sdt",
    tel_no: "sdt",
    phone: "sdt",
    phone_no: "sdt",
    telephone: "sdt",
    // email
    email: "email",
    e_mail: "email",
    mail: "email",
    // moTa
    mota: "moTa",
    mo_ta: "moTa",
    description: "moTa",
    desc: "moTa",
    // ghiChu
    ghichu: "ghiChu",
    ghi_chu: "ghiChu",
    note: "ghiChu",
    notes: "ghiChu",
    remark: "ghiChu",
    remarks: "ghiChu",
};

const CUSTOMER_HEADER_ALIASES = {
    // maKhachHang
    makhachhang: "maKhachHang",
    ma_khach_hang: "maKhachHang",
    ma_kh: "maKhachHang",
    client_code: "maKhachHang",
    customer_code: "maKhachHang",
    code: "maKhachHang",
    // tenKhachHang
    tenkhachhang: "tenKhachHang",
    ten_khach_hang: "tenKhachHang",
    khach_hang: "tenKhachHang",
    client_name: "tenKhachHang",
    customer_name: "tenKhachHang",
    client: "tenKhachHang",
    name: "tenKhachHang",
    // tenVietTatKH
    tenviettatkh: "tenVietTatKH",
    ten_viet_tat_kh: "tenVietTatKH",
    ten_viet_tat: "tenVietTatKH",
    viet_tat: "tenVietTatKH",
    short_name: "tenVietTatKH",
    abbreviation: "tenVietTatKH",
    // maDoiTac
    madoitac: "maDoiTac",
    ma_doi_tac: "maDoiTac",
    doi_tac: "maDoiTac",
    ten_doi_tac: "maDoiTac",
    partner: "maDoiTac",
    partner_code: "maDoiTac",
    partner_name: "maDoiTac",
    instructing_firm: "maDoiTac",
    firm: "maDoiTac",
    // maQuocGia
    maquocgia: "maQuocGia",
    ma_quoc_gia: "maQuocGia",
    quoc_gia: "maQuocGia",
    quocgia: "maQuocGia",
    ten_quoc_gia: "maQuocGia",
    country: "maQuocGia",
    country_code: "maQuocGia",
    // maNganhNghe
    manganhnghe: "maNganhNghe",
    ma_nganh_nghe: "maNganhNghe",
    nganh_nghe: "maNganhNghe",
    nganhnghe: "maNganhNghe",
    ten_nganh_nghe: "maNganhNghe",
    linh_vuc: "maNganhNghe",
    industry: "maNganhNghe",
    sector: "maNganhNghe",
    // nguoiLienHe
    nguoilienhe: "nguoiLienHe",
    nguoi_lien_he: "nguoiLienHe",
    lien_he: "nguoiLienHe",
    contact_person: "nguoiLienHe",
    contact: "nguoiLienHe",
    // diaChi
    diachi: "diaChi",
    dia_chi: "diaChi",
    address: "diaChi",
    // sdt
    sdt: "sdt",
    so_dien_thoai: "sdt",
    sodienthoai: "sdt",
    dien_thoai: "sdt",
    tel: "sdt",
    tel_no: "sdt",
    phone: "sdt",
    phone_no: "sdt",
    telephone: "sdt",
    // email
    email: "email",
    e_mail: "email",
    mail: "email",
    // loaiKhachHang
    loaikhachhang: "loaiKhachHang",
    loai_khach_hang: "loaiKhachHang",
    loai_kh: "loaiKhachHang",
    client_type: "loaiKhachHang",
    customer_type: "loaiKhachHang",
    type: "loaiKhachHang",
    // maSoThue
    masothue: "maSoThue",
    ma_so_thue: "maSoThue",
    mst: "maSoThue",
    tax_code: "maSoThue",
    tax_id: "maSoThue",
    // maQuocTich
    maquoctich: "maQuocTich",
    ma_quoc_tich: "maQuocTich",
    quoc_tich: "maQuocTich",
    nationality: "maQuocTich",
    // trangThai
    trangthai: "trangThai",
    trang_thai: "trangThai",
    tinh_trang: "trangThai",
    status: "trangThai",
    // moTa
    mota: "moTa",
    mo_ta: "moTa",
    description: "moTa",
    desc: "moTa",
    // ghiChu
    ghichu: "ghiChu",
    ghi_chu: "ghiChu",
    note: "ghiChu",
    notes: "ghiChu",
    remark: "ghiChu",
    remarks: "ghiChu",
    // maKhachHangCu
    makhachhangcu: "maKhachHangCu",
    ma_khach_hang_cu: "maKhachHangCu",
    ma_kh_cu: "maKhachHangCu",
    old_client_code: "maKhachHangCu",
    old_code: "maKhachHangCu",
    // maNhanSu
    manhansu: "maNhanSu",
    ma_nhan_su: "maNhanSu",
    nhan_su: "maNhanSu",
    nhan_su_phu_trach: "maNhanSu",
    nguoi_phu_trach: "maNhanSu",
    pic: "maNhanSu",
    person_in_charge: "maNhanSu",
    staff: "maNhanSu",
    // idNhomKhachHang
    idnhomkhachhang: "idNhomKhachHang",
    id_nhom_khach_hang: "idNhomKhachHang",
    ma_nhom_khach_hang: "idNhomKhachHang",
    nhom_khach_hang: "idNhomKhachHang",
    nhom_kh: "idNhomKhachHang",
    nhom: "idNhomKhachHang",
    ma_nhom: "idNhomKhachHang",
    client_group: "idNhomKhachHang",
    customer_group: "idNhomKhachHang",
    group: "idNhomKhachHang",
};

const CUSTOMER_AUX_HEADER_ALIASES = {
    title: "title",
    chuc_danh: "title",
    chuc_vu: "title",
    type_of_ip: "typeOfIp",
    loai_ip: "typeOfIp",
    ip_type: "typeOfIp",
    year: "year",
    nam: "year",
    first_instruction: "firstInstruction",
    ngay_chi_thi_dau_tien: "firstInstruction",
    chi_thi_dau_tien: "firstInstruction",
};

const DIRTY_PARTNER_VALUES = new Set(["n/a", "x", "2026"]);
const EMAIL_EXTRACT_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const DOI_THANH_RE = /[đd][ổo]i\s+th[àa]nh/i;
const DATE_LIKE_RE =
    /^(?:\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\d{1,2}[-/]\d{2,4}|\d{1,2}[-/\s]+[A-Za-z]{3,9}[-/\s]+\d{2,4}|[A-Za-z]{3,9}[-/\s]+\d{4}|\d{4})$/;

const isDateLikeValue = (val) => {
    const s = cleanStr(val);
    if (!s) return false;
    return DATE_LIKE_RE.test(s);
};

const appendCustomerNote = (payload, text) => {
    const note = cleanStr(text);
    if (!note) return;
    const cur = cleanStr(payload.ghiChu);
    if (!cur) {
        payload.ghiChu = note;
        return;
    }
    if (cur.toLowerCase().includes(note.toLowerCase())) return;
    payload.ghiChu = `${cur} | ${note}`;
};

const uniqueEmails = (text) => {
    const matches = String(text || "").match(EMAIL_EXTRACT_RE) || [];
    const seen = new Set();
    const out = [];
    for (const m of matches) {
        const lower = m.toLowerCase();
        if (seen.has(lower)) continue;
        seen.add(lower);
        out.push(m);
    }
    return out;
};

const sanitizeCustomerEmail = (rawEmail, payload) => {
    const raw = cleanStr(rawEmail);
    if (!raw) return null;

    if (DOI_THANH_RE.test(raw)) {
        const parts = raw.split(DOI_THANH_RE);
        const afterPart = parts.slice(1).join(" ");
        const afterEmails = uniqueEmails(afterPart);
        if (afterEmails.length > 0) {
            appendCustomerNote(payload, raw);
            return afterEmails.join("; ");
        }
    }

    const found = uniqueEmails(raw);
    if (found.length === 0) {
        // Không chứa email hợp lệ nào -> giữ nguyên để adapter bắt ROW_ERROR
        return raw;
    }

    const leftover = raw
        .replace(EMAIL_EXTRACT_RE, " ")
        .replace(/[<>]/g, " ")
        .replace(/[\r\n;,/]+/g, " ")
        .replace(/\s+/g, " ")
        .trim();

    if (leftover && !/^[-–—:()\[\]]*$/.test(leftover)) {
        appendCustomerNote(payload, `Email gốc: ${leftover}`);
    }

    return found.join("; ");
};

const sanitizeCustomerPhone = (rawPhone, payload) => {
    const raw = cleanStr(rawPhone);
    if (!raw) return null;

    const hasPhoneLabelOrNote =
        /^\s*(?:phone|tel|sđt|sdt|dt|call)\b/i.test(raw) ||
        /\((?=[^)]*[a-zA-Z])[^)]*\)/.test(raw) ||
        /\b(?:wechat|zalo|whatsapp|viber|skype|ext\.?)\b/i.test(raw);

    if (!hasPhoneLabelOrNote) return raw;

    const notes = [];
    let working = raw.replace(/^\s*(?:phone|tel|sđt|sdt|dt|call)\s*[:.]?\s*/i, "");

    // Chỉ tách ngoặc có chữ cái (tránh tách mã vùng kiểu (+84))
    working = working.replace(/\(([^)]*[a-zA-Z][^)]*)\)/g, (full) => {
        notes.push(full.trim());
        return " ";
    });

    // Tách hậu tố ghi chú kiểu "WeChat: abc" / "Zalo xxx"
    const trailMatch = working.match(/\b((?:wechat|zalo|whatsapp|viber|skype)\b.*)$/i);
    if (trailMatch) {
        notes.push(trailMatch[1].trim());
        working = working.slice(0, trailMatch.index);
    }

    const cleanedPhone = working.replace(/\s+/g, " ").replace(/^[,;:\s/-]+|[,;:\s/-]+$/g, "").trim();
    const digitCount = (cleanedPhone.match(/\d/g) || []).length;

    if (digitCount < 6) {
        return raw;
    }

    if (notes.length > 0) {
        appendCustomerNote(payload, `SĐT ghi chú: ${notes.join(" ")}`);
    }
    return cleanedPhone;
};

const PARSER_CONFIGS = {
    DOI_TAC: {
        aliases: PARTNER_HEADER_ALIASES,
        requiredColumns: [
            { field: "maDoiTac", label: "Mã đối tác" },
            { field: "tenDoiTac", label: "Tên đối tác" },
        ],
    },
    KHACH_HANG: {
        aliases: CUSTOMER_HEADER_ALIASES,
        requiredColumns: [
            { field: "maKhachHang", label: "Mã khách hàng" },
            { field: "tenKhachHang", label: "Tên khách hàng" },
        ],
    },
};

const resolveSheetName = (wb, requestedSheetName) => {
    const names = Array.isArray(wb?.SheetNames) ? wb.SheetNames : [];
    if (names.length === 0) {
        throw createSystemImportError(400, "Tệp không có trang tính (sheet) nào để đọc.");
    }

    const reqClean = cleanStr(requestedSheetName);
    if (reqClean) {
        if (names.includes(reqClean)) return reqClean;
        const reqKey = normalizeLookupKey(reqClean);
        const ciMatch = names.find((n) => normalizeLookupKey(n) === reqKey);
        if (ciMatch) return ciMatch;
        throw createSystemImportError(
            400,
            `Không tìm thấy sheet "${reqClean}" trong tệp. Các sheet hiện có: ${names.join(", ")}.`
        );
    }

    if (names.length > 1) {
        const preferredKey = normalizeLookupKey(PREFERRED_SHEET_NAME);
        const preferred = names.find((n) => normalizeLookupKey(n) === preferredKey);
        if (preferred) return preferred;
    }

    return names[0];
};

const detectHeaderRow = (matrix, aliases, auxAliases = {}) => {
    const maxScan = Math.min(matrix.length, 10);
    let bestRowIdx = 0;
    let bestScore = -1;

    for (let r = 0; r < maxScan; r++) {
        const row = Array.isArray(matrix[r]) ? matrix[r] : [];
        const matchedFields = new Set();
        for (const cell of row) {
            const norm = normalizeHeaderKey(cell);
            if (!norm) continue;
            if (aliases[norm]) matchedFields.add(aliases[norm]);
            else if (auxAliases[norm]) matchedFields.add(`aux:${auxAliases[norm]}`);
        }
        if (matchedFields.size > bestScore) {
            bestScore = matchedFields.size;
            bestRowIdx = r;
        }
    }

    return bestRowIdx;
};

/**
 * Đọc file .xlsx / .xls / .csv thành danh sách dòng chuẩn hóa cho module Import Hệ thống.
 */
export const parseSystemImportBuffer = (
    buffer,
    { loaiDoiTuong, originalName = "", sheetName = null } = {}
) => {
    const typeKey = String(loaiDoiTuong || "").trim().toUpperCase();
    const config = PARSER_CONFIGS[typeKey];
    if (!config) {
        throw createSystemImportError(400, `Loại đối tượng import "${loaiDoiTuong}" không được hỗ trợ.`);
    }

    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
        throw createSystemImportError(400, "Tệp tải lên rỗng hoặc không hợp lệ.");
    }
    if (buffer.length > MAX_SYSTEM_IMPORT_FILE_BYTES) {
        throw createSystemImportError(413, "Tệp tải lên vượt quá dung lượng cho phép (tối đa 20 MB).");
    }

    const checksumSha256 = crypto.createHash("sha256").update(buffer).digest("hex");
    const ext = path.extname(String(originalName || "")).toLowerCase().replace(/^\./, "");

    let wb;
    try {
        if (ext === "csv") {
            const csvText = buffer.toString("utf8").replace(/^\uFEFF/, "");
            wb = xlsx.read(csvText, { type: "string", raw: false });
        } else {
            wb = xlsx.read(buffer, { type: "buffer", raw: false });
        }
    } catch {
        throw createSystemImportError(400, "Không thể đọc nội dung tệp. Vui lòng kiểm tra định dạng .xlsx, .xls hoặc .csv.");
    }

    const availableSheets = wb.SheetNames || [];
    const selectedSheetName = resolveSheetName(wb, sheetName);
    const ws = wb.Sheets[selectedSheetName];
    const matrix = xlsx.utils.sheet_to_json(ws, { header: 1, defval: "", raw: false });

    if (!Array.isArray(matrix) || matrix.length === 0) {
        throw createSystemImportError(400, `Sheet "${selectedSheetName}" không có dữ liệu.`);
    }

    const isCustomer = typeKey === "KHACH_HANG";
    const auxAliases = isCustomer ? CUSTOMER_AUX_HEADER_ALIASES : {};
    const headerRowIdx = detectHeaderRow(matrix, config.aliases, auxAliases);
    const headerRow = Array.isArray(matrix[headerRowIdx]) ? matrix[headerRowIdx] : [];

    // Ưu tiên cột không phải "title" nếu cả "moTa" và "title" đều xuất hiện
    const columnBindings = [];
    const mappedFieldSet = new Set();
    const recognizedHeaders = [];
    const unrecognizedHeaders = [];

    for (let c = 0; c < headerRow.length; c++) {
        const rawHeader = cleanStr(headerRow[c]);
        if (!rawHeader) continue;
        const normKey = normalizeHeaderKey(rawHeader);
        const mappedField = config.aliases[normKey] || null;
        const auxField = !mappedField && auxAliases[normKey] ? auxAliases[normKey] : null;
        if (mappedField) {
            mappedFieldSet.add(mappedField);
            recognizedHeaders.push({ colIndex: c, rawHeader, field: mappedField });
            columnBindings.push({
                colIndex: c,
                rawHeader,
                field: mappedField,
                auxField: null,
                isSecondaryAlias: normKey === "title" || normKey === "chuc_danh",
            });
        } else if (auxField) {
            recognizedHeaders.push({ colIndex: c, rawHeader, field: `aux:${auxField}` });
            columnBindings.push({
                colIndex: c,
                rawHeader,
                field: null,
                auxField,
                isSecondaryAlias: false,
            });
        } else {
            unrecognizedHeaders.push(rawHeader);
            columnBindings.push({ colIndex: c, rawHeader, field: null, auxField: null, isSecondaryAlias: false });
        }
    }

    const missingRequiredColumns = config.requiredColumns.filter((r) => !mappedFieldSet.has(r.field));
    const headerValidationJson = {
        valid: missingRequiredColumns.length === 0,
        sheetName: selectedSheetName,
        availableSheets,
        headerRowNumber: headerRowIdx + 1,
        recognizedColumns: recognizedHeaders.map((h) => ({ header: h.rawHeader, field: h.field })),
        unrecognizedColumns: unrecognizedHeaders,
        missingRequiredColumns: missingRequiredColumns.map((m) => m.label),
        missingRequiredFields: missingRequiredColumns.map((m) => m.field),
    };

    if (!headerValidationJson.valid) {
        return {
            checksumSha256,
            sheetName: selectedSheetName,
            availableSheets,
            headerRowNumber: headerRowIdx + 1,
            headerValidationJson,
            rows: [],
        };
    }

    const rows = [];
    let skippedInvalidRows = 0;
    for (let r = headerRowIdx + 1; r < matrix.length; r++) {
        const cells = Array.isArray(matrix[r]) ? matrix[r] : [];
        const rawExtractedJson = {};
        const normalizedPayloadJson = {};
        const auxValues = {};
        const primarySetFields = new Set();
        let hasAnyValue = false;

        for (const binding of columnBindings) {
            const val = cleanStr(cells[binding.colIndex]);
            if (val !== null) {
                hasAnyValue = true;
                rawExtractedJson[binding.rawHeader] = val;
            }
            if (val === null) continue;

            if (binding.auxField) {
                if (!auxValues[binding.auxField]) auxValues[binding.auxField] = val;
                continue;
            }
            if (!binding.field) continue;

            if (binding.isSecondaryAlias) {
                if (!primarySetFields.has(binding.field) && !normalizedPayloadJson[binding.field]) {
                    normalizedPayloadJson[binding.field] = val;
                }
            } else {
                if (!primarySetFields.has(binding.field)) {
                    normalizedPayloadJson[binding.field] = val;
                    primarySetFields.add(binding.field);
                }
            }
        }

        if (!hasAnyValue) continue;

        if (isCustomer) {
            // Bỏ qua dòng rác thiếu cả maKhachHang lẫn tenKhachHang
            if (!cleanStr(normalizedPayloadJson.maKhachHang) && !cleanStr(normalizedPayloadJson.tenKhachHang)) {
                skippedInvalidRows += 1;
                continue;
            }

            // Cắt hậu tố "(bỏ)" ở maKhachHang
            if (normalizedPayloadJson.maKhachHang) {
                const cleanedCode = normalizedPayloadJson.maKhachHang.replace(/\s*\(\s*b[ỏo]\s*\)\s*$/i, "").trim();
                normalizedPayloadJson.maKhachHang = cleanedCode || normalizedPayloadJson.maKhachHang;
            }

            // Bỏ giá trị rác của maDoiTac
            if (normalizedPayloadJson.maDoiTac) {
                const dtLow = normalizedPayloadJson.maDoiTac.trim().toLowerCase();
                if (DIRTY_PARTNER_VALUES.has(dtLow)) {
                    delete normalizedPayloadJson.maDoiTac;
                }
            }

            // Gộp Title vào nguoiLienHe (tránh lặp cả 2 chiều)
            if (auxValues.title) {
                const curContact = cleanStr(normalizedPayloadJson.nguoiLienHe);
                if (!curContact) {
                    normalizedPayloadJson.nguoiLienHe = auxValues.title;
                } else if (auxValues.title.toLowerCase().includes(curContact.toLowerCase())) {
                    normalizedPayloadJson.nguoiLienHe = auxValues.title;
                } else if (!curContact.toLowerCase().includes(auxValues.title.toLowerCase())) {
                    normalizedPayloadJson.nguoiLienHe = `${curContact} (${auxValues.title})`;
                }
            }

            // Xử lý First instruction: ngày -> moTa, text ghi chú -> ghiChu
            let firstInstructionDate = null;
            if (auxValues.firstInstruction) {
                if (isDateLikeValue(auxValues.firstInstruction)) {
                    firstInstructionDate = auxValues.firstInstruction;
                } else {
                    appendCustomerNote(normalizedPayloadJson, auxValues.firstInstruction);
                }
            }

            // Tự ghép moTa khi trống
            if (!cleanStr(normalizedPayloadJson.moTa)) {
                const descParts = [];
                if (normalizedPayloadJson.maNhanSu) {
                    descParts.push(`PIC: ${normalizedPayloadJson.maNhanSu}`);
                }
                if (auxValues.typeOfIp) {
                    descParts.push(`Loại IP: ${auxValues.typeOfIp}`);
                }
                if (auxValues.year) {
                    descParts.push(`Năm: ${auxValues.year}`);
                }
                if (firstInstructionDate) {
                    descParts.push(`First instruction: ${firstInstructionDate}`);
                }
                if (descParts.length > 0) {
                    normalizedPayloadJson.moTa = descParts.join(" | ");
                }
            }

            // Làm sạch email
            if (normalizedPayloadJson.email) {
                normalizedPayloadJson.email = sanitizeCustomerEmail(
                    normalizedPayloadJson.email,
                    normalizedPayloadJson
                );
            }

            // Làm sạch SĐT kèm ghi chú (WeChat...)
            if (normalizedPayloadJson.sdt) {
                normalizedPayloadJson.sdt = sanitizeCustomerPhone(
                    normalizedPayloadJson.sdt,
                    normalizedPayloadJson
                );
            }
        }

        rows.push({
            dongSo: r + 1,
            rawExtractedJson,
            normalizedPayloadJson,
        });

        if (rows.length > MAX_SYSTEM_IMPORT_ROWS) {
            throw createSystemImportError(
                400,
                `Tệp vượt quá giới hạn tối đa ${MAX_SYSTEM_IMPORT_ROWS.toLocaleString("vi-VN")} dòng dữ liệu/lô. Vui lòng tách nhỏ tệp để nhập.`
            );
        }
    }

    if (isCustomer) {
        headerValidationJson.skippedInvalidRows = skippedInvalidRows;
    }

    return {
        checksumSha256,
        sheetName: selectedSheetName,
        availableSheets,
        headerRowNumber: headerRowIdx + 1,
        headerValidationJson,
        rows,
    };
};
