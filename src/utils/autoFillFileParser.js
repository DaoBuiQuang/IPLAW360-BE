import xlsx from "xlsx";
import dayjs from "dayjs";
import customParseFormat from "dayjs/plugin/customParseFormat.js";
import { normalizeNiceClassCode, parseNiceClassInput } from "./vnTrademarkHelper.js";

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

export const FIELD_LABELS_VI = {
    soDon: "Số đơn",
    soBang: "Số văn bằng",
    soCongVan: "Số công văn",
    maHoSoTTHC: "Mã hồ sơ TTHC",
    maHoSoVuViec: "Mã hồ sơ",
    maHoSo: "Mã hồ sơ",
    ngayNopDon: "Ngày nộp đơn",
    ngayCongBoDon: "Ngày công bố đơn",
    ngayCapBang: "Ngày cấp bằng",
    ngayCongBo: "Ngày công bố văn bằng",
    ngayCongVan: "Ngày công văn",
    hanTraLoi: "Hạn trả lời",
    tongLePhiToKhai: "Tổng phí / lệ phí",
    soLuongSPDV: "Số hàng hóa / dịch vụ",
    ngayHetHanBang: "Ngày hết hạn văn bằng",
    trangThaiNguon: "Trạng thái nguồn",
    linkAnhUrl: "URL mẫu nhãn",
    linkWebNguon: "Link web nguồn",
    nhomSPDV: "Nhóm SP/DV",
    danhMucChiTietSPDV: "Chi tiết nhóm SP/DV",
};

export const formatFieldLabelVi = (key) => FIELD_LABELS_VI[key] || key;

export const formatMissingColumnGroupVi = (groupStr) => {
    const str = String(groupStr || "").trim();
    if (!str) return str;
    const labels = [...new Set(str.split(/\s*\/\s*/).map((part) => formatFieldLabelVi(part.trim())).filter(Boolean))];
    return labels.join(" / ");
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
    ma_tham_chieu_tren_to_khai: "maThamChieuToKhai",
    ma_tham_chieu: "maThamChieuToKhai",
    mahosovuviec: "maHoSoVuViec",
    ma_ho_so_vu_viec: "maHoSoVuViec",
    matter_no_iplaw360: "maHoSoVuViec",
    ma_ho_so: "maHoSo",
    mahoso: "maHoSo",
    matter_no: "maHoSoVuViec",
    loaidoituong: "loaiDoiTuong",
    loai_doi_tuong: "loaiDoiTuong",
    loaihoso: "loaiHoSo",
    loai_ho_so: "loaiHoSo",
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
    ngay_ghi_o_phan_cam_ket: "ngayKyToKhai",
    ngaycongbodon: "ngayCongBoDon",
    ngay_cong_bo_don: "ngayCongBoDon",
    ngaycongbo: "ngayCongBo",
    ngay_cong_bo: "ngayCongBo",
    ngaycapbang: "ngayCapBang",
    ngay_cap_bang: "ngayCapBang",
    reg_date: "ngayCapBang",
    ngayhethanbang: "ngayHetHanBang",
    ngay_het_han_bang: "ngayHetHanBang",
    ngay_het_han: "ngayHetHanBang",
    ngayhethan: "ngayHetHanBang",
    hangiahan: "hanGiaHan",
    han_gia_han: "hanGiaHan",
    ngayquyetdinhcapbang: "ngayQuyetDinhCapBang",
    ngay_quyet_dinh_cap_bang: "ngayQuyetDinhCapBang",
    ngaycongvan: "ngayCongVan",
    ngay_cong_van: "ngayCongVan",
    ngaynhanthongbaotuchoitd: "ngayNhanThongBaoTuChoiTD",
    ngay_nhan_thong_bao_tu_choi: "ngayNhanThongBaoTuChoiTD",
    ngay_thong_bao: "ngayNhanThongBaoTuChoiTD",
    nhan_ngay: "ngayNhanThongBaoTuChoiTD",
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
    nhan_hieu_kd_sc: "tenNhanHieu",
    trademark: "tenNhanHieu",
    phanchunhanhieu: "phanChuNhanHieu",
    phan_chu_nhan_hieu: "phanChuNhanHieu",
    maunhanhieunote: "mauNhanHieuNote",
    mau_nhan_hieu: "mauNhanHieuNote",
    mau_nhan: "linkAnhUrl",
    maunhan: "linkAnhUrl",
    link_anh: "linkAnhUrl",
    linkanh: "linkAnhUrl",
    link_anh_url: "linkAnhUrl",
    linkanhurl: "linkAnhUrl",
    link_web: "linkWebNguon",
    linkweb: "linkWebNguon",
    link_web_nguon: "linkWebNguon",
    linkwebnguon: "linkWebNguon",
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
    trang_thai: "trangThaiNguon",
    trangthai: "trangThaiNguon",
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
    ten_nguoi_nop_don: "tenChuDonTrenDon",
    chu_don: "tenChuDonTrenDon",
    diachitrendon: "diaChiTrenDon",
    dia_chi_chu_don: "diaChiTrenDon",
    dia_chi_nguoi_nop_don: "diaChiTrenDon",
    dia_chi: "diaChi",
    diachi: "diaChi",
    maquocgia: "maQuocGia",
    ma_quoc_gia: "maQuocGia",
    ma_quoc_gia_dia_chi: "maQuocGia",
    maquoctich: "maQuocTich",
    ma_quoc_tich: "maQuocTich",
    loaichudon: "loaiChuDon",
    loai_chu_don: "loaiChuDon",
    loai_nguoi_nop_don: "loaiChuDon",
    masothue: "maSoThue",
    ma_so_thue: "maSoThue",
    ma_so_thue_nguoi_nop_don: "maSoThue",
    email: "email",
    email_nguoi_nop_don: "email",
    sdt: "sdt",
    dien_thoai_nguoi_nop_don: "sdt",
    iddaidienshtt: "idDaiDienSHTT",
    id_dai_dien_shtt: "idDaiDienSHTT",
    daidienshtt: "daiDienSHTT",
    dai_dien_shtt: "daiDienSHTT",
    dai_dien_shcn: "daiDienSHTT",
    dai_dien: "daiDienSHTT",
    daidien: "daiDienSHTT",
    ten_dai_dien: "daiDienSHTT",
    ma_so_dai_dien: "maSoDaiDien",
    dia_chi_dai_dien: "diaChiDaiDien",
    dien_thoai_dai_dien: "dienThoaiDaiDien",
    email_dai_dien: "emailDaiDien",

    // SPDV, GUQ, Phí, Ưu tiên, Tài liệu
    nhom: "nhomSPDV",
    nhomspdv: "nhomSPDV",
    nhom_spdv: "nhomSPDV",
    dsnhomspdv: "nhomSPDV",
    ds_nhom_spdv: "nhomSPDV",
    nhom_hang_hoa_dich_vu: "nhomSPDV",
    maspdvlist: "nhomSPDV",
    chi_tiet_nhom: "danhMucChiTietSPDV",
    chitietnhom: "danhMucChiTietSPDV",
    danhmucchitietspdv: "danhMucChiTietSPDV",
    danh_muc_chi_tiet_spdv: "danhMucChiTietSPDV",
    danh_muc_hang_hoa_dich_vu: "danhMucChiTietSPDV",
    chitietspdv: "danhMucChiTietSPDV",
    soluongspdv: "soLuongSPDV",
    so_hang_hoa_dich_vu_theo_pdf: "soLuongSPDV",
    giayuyquyengoc: "giayUyQuyenGoc",
    giay_uy_quyen_goc: "giayUyQuyenGoc",
    mauyquyen: "maUyQuyen",
    ma_uy_quyen: "maUyQuyen",
    trangthaibangocguq: "trangThaiBanGocGUQ",
    trang_thai_ban_goc_guq: "trangThaiBanGocGUQ",
    giay_uy_quyen: "trangThaiBanGocGUQ",
    tailieuduocdanhdau: "taiLieuDuocDanhDau",
    tai_lieu_duoc_danh_dau: "taiLieuDuocDanhDau",
    teppdfnguon: "tepPdfNguon",
    tep_pdf_nguon: "tepPdfNguon",
    luuytrasoat: "luuYTraSoat",
    luu_y_truoc_import: "luuYTraSoat",
    tonglephitokhai: "tongLePhiToKhai",
    tong_le_phi_to_khai: "tongLePhiToKhai",
    tong_phi_le_phi_khai_tren_don_vnd: "tongLePhiToKhai",
    yeucauuutien: "yeuCauUuTien",
    yeu_cau_uu_tien: "yeuCauUuTien",
    sodonuutien: "soDonUuTien",
    so_don_uu_tien: "soDonUuTien",
    ngayuutien: "ngayUuTien",
    ngay_uu_tien: "ngayUuTien",
    ngay_nop_don_uu_tien: "ngayUuTien",
    maquocgiauutien: "maQuocGiaUuTien",
    ma_quoc_gia_uu_tien: "maQuocGiaUuTien",
    nuoc_nop_don_uu_tien: "maQuocGiaUuTien",
    cosouutien: "coSoUuTien",
    co_so_uu_tien: "coSoUuTien",

    // Công văn Cục SHTT
    tencv: "tenCV",
    ten_cv: "tenCV",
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
    noi_dung: "noiDungTomTat",
    noidungdeadline: "noiDungDeadline",
    luu_y_deadline: "noiDungDeadline",
    ghichuthem: "ghiChuThem",
    ghi_chu_them: "ghiChuThem",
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
    khoan_phi_le_phi: "tenKhoanPhi",
    donvitinh: "donViTinh",
    don_vi_tinh: "donViTinh",
    don_vi: "donViTinh",
    soluong: "soLuong",
    so_luong: "soLuong",
    mucthu: "mucThu",
    muc_thu: "mucThu",
    muc_thu_vnd: "mucThu",
    sotien: "soTien",
    so_tien: "soTien",
    so_tien_vnd: "soTien",
    loaitiente: "loaiTienTe",
    loai_tien_te: "loaiTienTe",
    nguondulieu: "nguonDuLieu",
    nguon_du_lieu: "nguonDuLieu",
};

const IDENTIFIER_CANONICAL_FIELDS = new Set([
    "soDon",
    "soBang",
    "maHoSoTTHC",
    "maHoSoVuViec",
    "maHoSo",
    "soCongVan",
    "tenKhoanPhi",
]);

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
    CONG_VAN: [["soDon"]],
    EXCEL: [["soDon", "maHoSoTTHC", "maHoSoVuViec", "maHoSo"]],
    TO_KHAI_EFILING: [["soDon", "maHoSoTTHC", "maHoSoVuViec", "maHoSo"]],
    TO_KHAI_CU: [["soDon", "maHoSoTTHC", "maHoSoVuViec", "maHoSo"]],
};

const pad2 = (n) => String(n).padStart(2, "0");

/**
 * Parse giá trị ngày linh hoạt (YYYY-MM-DD, DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY, Excel serial).
 * Trả về { value: 'YYYY-MM-DD' | null, error: string | null }
 */
export const parseFlexibleDateValue = (raw, fieldName = "date") => {
    if (raw === undefined || raw === null || String(raw).trim() === "") {
        return { value: null, error: null };
    }

    if (raw instanceof Date && !isNaN(raw.getTime())) {
        // Bù 60 giây để tránh lỗi làm tròn 23:59:30 của SheetJS với một số múi giờ
        const snapped = new Date(raw.getTime() + 60 * 1000);
        return { value: dayjs(snapped).format("YYYY-MM-DD"), error: null };
    }

    if (typeof raw === "number" && Number.isFinite(raw) && raw > 1000 && raw < 100000) {
        const dc = xlsx.SSF?.parse_date_code ? xlsx.SSF.parse_date_code(raw) : null;
        if (dc && dc.y && dc.m && dc.d) {
            return { value: `${dc.y}-${pad2(dc.m)}-${pad2(dc.d)}`, error: null };
        }
        const utcDays = Math.floor(raw - 25569);
        const d = new Date(utcDays * 86400 * 1000);
        if (!isNaN(d.getTime())) {
            return { value: d.toISOString().slice(0, 10), error: null };
        }
    }

    const str = String(raw).trim();
    const formats = [
        "YYYY-MM-DD",
        "YYYY.MM.DD",
        "YYYY.M.D",
        "DD/MM/YYYY",
        "D/M/YYYY",
        "DD-MM-YYYY",
        "D-M-YYYY",
        "DD.MM.YYYY",
        "D.M.YYYY",
        "YYYY/MM/DD",
    ];
    for (const fmt of formats) {
        const parsed = dayjs(str, fmt, true);
        if (parsed.isValid()) {
            return { value: parsed.format("YYYY-MM-DD"), error: null };
        }
    }

    return {
        value: null,
        error: `Sai định dạng ngày ở cột "${formatFieldLabelVi(fieldName)}": "${str}" (hỗ trợ dạng DD/MM/YYYY, YYYY.MM.DD hoặc YYYY-MM-DD)`,
    };
};

/**
 * Tách chuỗi mô tả chi tiết theo từng nhóm Nice dạng `[35: Quảng cáo...], [41: Dịch vụ [về nghệ thuật]...]`.
 * Bảo toàn ngoặc vuông lồng bên trong nội dung và chịu được chuỗi cắt cụt thiếu dấu `]` ở cuối.
 * Trả về null nếu không phát hiện cấu trúc `[N: ...]`.
 */
export const parseGroupedClassDescriptions = (rawText, maSPDVList = []) => {
    if (!rawText || typeof rawText !== "string") return null;
    const text = rawText.trim();
    if (!text) return null;

    const markerRegex = /\[\s*(\d{1,2})\s*:/g;
    const markers = [];
    let m;
    while ((m = markerRegex.exec(text)) !== null) {
        const num = Number.parseInt(m[1], 10);
        if (Number.isInteger(num) && num >= 1 && num <= 45) {
            markers.push({
                rawCode: m[1],
                start: m.index,
                contentStart: m.index + m[0].length,
            });
        }
    }

    if (markers.length === 0) return null;

    const descMap = new Map();
    for (let i = 0; i < markers.length; i++) {
        const current = markers[i];
        const nextStart = i + 1 < markers.length ? markers[i + 1].start : text.length;
        let segment = text.slice(current.contentStart, nextStart).trim();

        // Bỏ dấu phẩy/chấm phẩy phân cách cuối đoạn (nếu có trước marker kế tiếp)
        segment = segment.replace(/[,;\s]+$/, "").trim();

        // Nếu có dấu ']' dư thừa đóng cho marker mở '[N:' bên ngoài thì bỏ đúng 1 dấu ']' cuối cùng
        if (segment.endsWith("]")) {
            let openCount = 0;
            let closeCount = 0;
            for (const ch of segment) {
                if (ch === "[") openCount += 1;
                else if (ch === "]") closeCount += 1;
            }
            if (closeCount > openCount) {
                segment = segment.slice(0, -1).trim();
            }
        }

        const maSPDV = normalizeNiceClassCode(current.rawCode);
        if (!maSPDV || !segment) continue;
        if (descMap.has(maSPDV)) {
            descMap.set(maSPDV, `${descMap.get(maSPDV)}; ${segment}`);
        } else {
            descMap.set(maSPDV, segment);
        }
    }

    const orderedCodes = [];
    const seen = new Set();
    for (const rawCode of Array.isArray(maSPDVList) ? maSPDVList : []) {
        const norm = normalizeNiceClassCode(rawCode);
        if (norm && !seen.has(norm)) {
            seen.add(norm);
            orderedCodes.push(norm);
        }
    }
    for (const code of descMap.keys()) {
        if (!seen.has(code)) {
            seen.add(code);
            orderedCodes.push(code);
        }
    }

    const spdvDetails = orderedCodes.map((maSPDV) => ({
        maSPDV,
        danhMucChiTietSPDV: descMap.get(maSPDV) || null,
        soLuongSPDV: null,
    }));

    return {
        matched: true,
        maSPDVList: orderedCodes,
        spdvDetails,
    };
};

/**
 * Chuẩn hóa URL ảnh từ Excel nguồn: lọc URL không hợp lệ và ảnh placeholder `no_logo.*`.
 */
export const normalizeIncomingImageUrl = (raw) => {
    if (raw === undefined || raw === null) return null;
    const str = String(raw).trim();
    if (!str) return null;
    if (/no_logo\./i.test(str)) return null;

    let parsed;
    try {
        parsed = new URL(str);
    } catch {
        return null;
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return str;
};

/**
 * Ánh xạ trạng thái nguồn (vietnamtrademark.net / Cục SHTT) sang quy ước hệ thống.
 */
export const mapSourceStatusToTrademarkFields = (trangThaiNguon) => {
    const raw = String(trangThaiNguon || "").trim();
    if (!raw) return null;
    const norm = normalizeHeaderKey(raw);

    if (norm === "dang_giai_quyet") {
        return { trangThaiVuViec: "1" };
    }
    if (norm === "cap_bang") {
        return { trangThaiVuViec: "2", trangThaiDon: "Hoàn tất nhận bằng" };
    }
    if (norm === "tu_choi") {
        return { trangThaiVuViec: "3" };
    }
    if (norm === "rut_don") {
        return { trangThaiVuViec: "4" };
    }
    if (norm === "het_han") {
        return { trangThaiVuViec: "5", tinhTrangPhapLy: "HET_HIEU_LUC" };
    }
    if (raw === "1879") {
        return {
            trangThaiVuViec: "1",
            trangThaiDon: "Thẩm định nội dung",
            warning:
                "Mã trạng thái nguồn 1879 (thông báo từ chối tạm thời / đang thẩm định nội dung) — cần kiểm tra lại công văn thực tế",
            needsReview: true,
        };
    }
    if (/^\d+$/.test(raw)) {
        return {
            trangThaiVuViec: "1",
            trangThaiDon: "Thẩm định nội dung",
            warning: `Mã trạng thái nguồn ${raw} (mã trạng thái lạ từ nguồn dữ liệu) — cần kiểm tra lại công văn thực tế`,
            needsReview: true,
        };
    }
    return null;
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
        return Number.isFinite(raw)
            ? { value: raw, error: null }
            : { value: null, error: `Số không hợp lệ ở cột "${formatFieldLabelVi(fieldName)}"` };
    }
    const cleaned = String(raw).trim().replace(/[,\s]/g, "");
    const n = Number(cleaned);
    if (!Number.isFinite(n)) {
        return { value: null, error: `Giá trị số không hợp lệ ở cột "${formatFieldLabelVi(fieldName)}": "${raw}"` };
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
 * Tự động dò chỉ số dòng tiêu đề thật trong tối đa maxScanRows dòng đầu không rỗng.
 * Hỗ trợ cả mảng 2 chiều lẫn mảng { excelRowNumber, cells }.
 */
export const detectHeaderRowIndex = (nonEmptyRows, aliasMap = HEADER_ALIAS_MAP, maxScanRows = 15) => {
    if (!Array.isArray(nonEmptyRows) || nonEmptyRows.length === 0) return 0;

    const scanLimit = Math.min(maxScanRows, nonEmptyRows.length);
    let bestIdx = 0;
    let bestMatched = -1;
    let bestIdentifiers = -1;
    let bestTextCells = -1;

    for (let i = 0; i < scanLimit; i++) {
        const entry = nonEmptyRows[i];
        const cells = Array.isArray(entry) ? entry : entry?.cells;
        if (!Array.isArray(cells)) continue;

        let matchedCount = 0;
        let identifierMatches = 0;
        let nonEmptyCount = 0;

        for (const cell of cells) {
            const raw = String(cell ?? "").trim();
            if (!raw) continue;
            nonEmptyCount++;

            const norm = normalizeHeaderKey(raw);
            if (!norm) continue;
            const compact = norm.replace(/_/g, "");
            const canonical = aliasMap[norm] || aliasMap[compact] || null;
            if (canonical) {
                matchedCount++;
                if (IDENTIFIER_CANONICAL_FIELDS.has(canonical)) {
                    identifierMatches++;
                }
            }
        }

        const isCandidateValid =
            matchedCount >= 2 || (matchedCount >= 1 && identifierMatches >= 1 && nonEmptyCount <= 4);
        if (!isCandidateValid) continue;

        const isBetter =
            matchedCount > bestMatched ||
            (matchedCount === bestMatched && identifierMatches > bestIdentifiers) ||
            (matchedCount === bestMatched && identifierMatches === bestIdentifiers && nonEmptyCount > bestTextCells);

        if (isBetter) {
            bestIdx = i;
            bestMatched = matchedCount;
            bestIdentifiers = identifierMatches;
            bestTextCells = nonEmptyCount;
        }
    }

    return bestIdx;
};

const normalizeLoaiChuDon = (raw) => {
    const str = String(raw || "").trim();
    if (!str) return null;
    const norm = normalizeHeaderKey(str);
    if (norm.includes("to_chuc") || norm === "tochuc" || norm.includes("organization") || norm.includes("company")) {
        return "TO_CHUC";
    }
    if (norm.includes("ca_nhan") || norm === "canhan" || norm.includes("individual") || norm.includes("person")) {
        return "CA_NHAN";
    }
    if (str.toUpperCase() === "TO_CHUC" || str.toUpperCase() === "CA_NHAN") {
        return str.toUpperCase();
    }
    return str;
};

const normalizeTrangThaiBanGocGUQ = (raw) => {
    const str = String(raw || "").trim();
    if (!str) return null;
    const upper = str.toUpperCase();
    if (
        ["BAN_GOC_KEM_THEO", "BAN_SAO_NOP_GOC_SAU", "BAN_GOC_THEO_DON_KHAC", "DA_NOP_BO_SUNG_GOC", "KHONG_CO"].includes(
            upper
        )
    ) {
        return upper;
    }

    const norm = normalizeHeaderKey(str);
    if (norm.includes("nop_sau") || norm.includes("ban_sao")) return "BAN_SAO_NOP_GOC_SAU";
    if (norm.includes("don_khac")) return "BAN_GOC_THEO_DON_KHAC";
    if (norm.includes("ban_goc")) return "BAN_GOC_KEM_THEO";
    if (norm.includes("khong")) return "KHONG_CO";
    return str;
};

const classifyTenCV = (tenCV) => {
    const str = String(tenCV || "").trim();
    if (!str) return null;
    const upper = str.toUpperCase();

    if (upper === "CD" || upper.startsWith("CD ") || upper.startsWith("CD(")) {
        return {
            loaiThamDinh: "NoiDung",
            loaiThongBao: "QUYET_DINH_CHAM_DUT",
            warning: 'Công văn Quyết định chấm dứt hiệu lực ("CD") — cần rà soát thủ công trước khi áp dụng.',
        };
    }
    if (upper === "TC" || upper.startsWith("TC ") || upper.startsWith("TC(")) {
        return {
            loaiThamDinh: "NoiDung",
            loaiThongBao: "QUYET_DINH_TU_CHOI",
        };
    }
    if (upper === "SA" || upper.startsWith("SA ") || upper.startsWith("SA(")) {
        return {
            loaiThamDinh: "NoiDung",
            loaiThongBao: "THONG_BAO_CAP_BANG",
            ketQuaThamDinh: "Dat",
        };
    }
    if (upper.includes("FORMALITY")) {
        return {
            loaiThamDinh: "HinhThuc",
            loaiThongBao: "THONG_BAO_HINH_THUC",
        };
    }
    if (upper.startsWith("OA")) {
        return {
            loaiThamDinh: "NoiDung",
            loaiThongBao: "THONG_BAO_NOI_DUNG",
        };
    }
    return null;
};

const parseGhiChuThemCongVan = (rawGhiChuThem) => {
    const str = String(rawGhiChuThem || "").trim();
    if (!str) return { soCongVan: null, ngayCongVan: null };

    const parts = str.split("|").map((p) => p.trim()).filter(Boolean);
    const soCongVan = parts[0] || null;
    let ngayCongVan = null;
    if (parts[1]) {
        const parsedDate = parseFlexibleDateValue(parts[1], "ngayCongVan");
        if (!parsedDate.error && parsedDate.value) {
            ngayCongVan = parsedDate.value;
        }
    }
    return { soCongVan, ngayCongVan };
};

const extractDeadlineFromText = (rawText) => {
    const str = String(rawText || "").trim();
    if (!str) return null;
    const match = str.match(/(?:Deadline\s*dự\s*kiến|Ngày\s*dự\s*kiến)\s*:\s*(\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{4})/i);
    if (!match) return null;
    const parsed = parseFlexibleDateValue(match[1], "hanTraLoi");
    return !parsed.error && parsed.value ? parsed.value : null;
};

const isFeeSummaryRow = (tenKhoanPhi) => {
    const norm = normalizeHeaderKey(tenKhoanPhi);
    return norm.startsWith("tong") || norm.startsWith("total");
};

const pickPrimarySheetName = (sheetNames, resolvedNguon) => {
    if (resolvedNguon === "CONG_VAN") {
        return (
            sheetNames.find((name) => {
                const norm = normalizeHeaderKey(name);
                return norm === "cv" || norm.startsWith("cv_") || norm.includes("cong_van");
            }) ||
            sheetNames.find((name) => normalizeHeaderKey(name).includes("don")) ||
            sheetNames[0]
        );
    }

    if (["CONG_BAO_A", "CONG_BAO_B"].includes(resolvedNguon)) {
        return (
            sheetNames.find((name) => {
                const norm = normalizeHeaderKey(name);
                return norm.includes("cong_bao") || norm.includes("don");
            }) || sheetNames[0]
        );
    }

    return (
        sheetNames.find((name) => {
            const norm = normalizeHeaderKey(name);
            return (
                (norm.includes("don") || norm.includes("to_khai")) &&
                !norm.includes("danh_muc") &&
                !norm.includes("phi") &&
                !norm.includes("mau_nhan")
            );
        }) || sheetNames[0]
    );
};

/**
 * Parse file Excel/CSV buffer thành headerValidationJson + parsedItems chuẩn hóa.
 */
export const parseAutoFillSpreadsheetBuffer = (buffer, { originalName = "", nguonDuLieu = "EXCEL", loaiImportCode = null } = {}) => {
    const resolvedNguon = IMPORT_CODE_TO_NGUON[loaiImportCode] || nguonDuLieu || "EXCEL";
    const workbook = xlsx.read(buffer, {
        type: "buffer",
        codepage: 65001,
        cellDates: false,
        raw: true,
    });

    if (!workbook.SheetNames || workbook.SheetNames.length === 0) {
        return {
            headerValidationJson: {
                valid: false,
                sheetName: null,
                headerRowNumber: null,
                feeSheetName: null,
                feeHeaderRowNumber: null,
                missingRequiredColumns: ["Tệp không có trang tính dữ liệu"],
                unknownColumns: [],
                mappedColumns: {},
            },
            parsedItems: [],
        };
    }

    const primarySheetName = pickPrimarySheetName(workbook.SheetNames, resolvedNguon);
    const sheet = workbook.Sheets[primarySheetName];
    const matrix = xlsx.utils.sheet_to_json(sheet, { header: 1, defval: "", range: 0 });
    const indexedNonEmptyRows = [];
    matrix.forEach((r, idx) => {
        if (Array.isArray(r) && r.some((cell) => String(cell ?? "").trim() !== "")) {
            indexedNonEmptyRows.push({ excelRowNumber: idx + 1, cells: r });
        }
    });

    if (indexedNonEmptyRows.length === 0) {
        return {
            headerValidationJson: {
                valid: false,
                sheetName: primarySheetName,
                headerRowNumber: null,
                feeSheetName: null,
                feeHeaderRowNumber: null,
                missingRequiredColumns: ["Tệp không có dòng tiêu đề hoặc dữ liệu"],
                unknownColumns: [],
                mappedColumns: {},
            },
            parsedItems: [],
        };
    }

    const headerRowIdx = detectHeaderRowIndex(indexedNonEmptyRows, HEADER_ALIAS_MAP, 15);
    const headerEntry = indexedNonEmptyRows[headerRowIdx];
    const rawHeaders = headerEntry.cells.map((h) => String(h ?? "").trim());
    const mappedColumns = {};
    const headerCanonicalAtCol = new Array(rawHeaders.length).fill(null);
    const unknownColumns = [];
    const presentCanonicalFields = new Set();

    rawHeaders.forEach((rawHeader, colIdx) => {
        if (!rawHeader) return;
        const norm = normalizeHeaderKey(rawHeader);
        const compact = norm.replace(/_/g, "");
        const canonical = HEADER_ALIAS_MAP[norm] || HEADER_ALIAS_MAP[compact] || null;
        if (canonical) {
            mappedColumns[rawHeader] = canonical;
            headerCanonicalAtCol[colIdx] = canonical;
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
    const feeSheetName =
        workbook.SheetNames.find((name) => {
            if (name === primarySheetName) return false;
            const norm = normalizeHeaderKey(name);
            return norm.includes("phi") || norm.includes("fee");
        }) || null;

    let feeHeaderRowNumber = null;
    const feeRowsByKey = new Map();
    const allParsedFees = [];

    if (feeSheetName) {
        const feeMatrix = xlsx.utils.sheet_to_json(workbook.Sheets[feeSheetName], { header: 1, defval: "", range: 0 });
        const feeNonEmpty = [];
        feeMatrix.forEach((r, idx) => {
            if (Array.isArray(r) && r.some((cell) => String(cell ?? "").trim() !== "")) {
                feeNonEmpty.push({ excelRowNumber: idx + 1, cells: r });
            }
        });

        if (feeNonEmpty.length > 1) {
            const feeHeaderIdx = detectHeaderRowIndex(feeNonEmpty, FEE_HEADER_ALIAS_MAP, 15);
            feeHeaderRowNumber = feeNonEmpty[feeHeaderIdx].excelRowNumber;
            const feeHeaders = feeNonEmpty[feeHeaderIdx].cells.map((h) => String(h ?? "").trim());
            const feeColMap = feeHeaders.map((h) => {
                if (!h) return null;
                const norm = normalizeHeaderKey(h);
                return FEE_HEADER_ALIAS_MAP[norm] || FEE_HEADER_ALIAS_MAP[norm.replace(/_/g, "")] || null;
            });

            for (let rIdx = feeHeaderIdx + 1; rIdx < feeNonEmpty.length; rIdx++) {
                const rowCells = feeNonEmpty[rIdx].cells;
                const feeObj = {};
                feeColMap.forEach((field, cIdx) => {
                    if (field && rowCells[cIdx] !== undefined && String(rowCells[cIdx]).trim() !== "") {
                        feeObj[field] = rowCells[cIdx];
                    }
                });
                if (!feeObj.tenKhoanPhi) continue;
                const tenKhoanPhiStr = String(feeObj.tenKhoanPhi).trim();
                if (isFeeSummaryRow(tenKhoanPhiStr)) continue;

                const keys = buildRowIdentityKeys(feeObj);
                const mucThuParsed = parseFlexibleNumber(feeObj.mucThu, "mucThu");
                const soTienParsed = parseFlexibleNumber(feeObj.soTien, "soTien");
                const feeItem = {
                    giaiDoanPhi: feeObj.giaiDoanPhi ? String(feeObj.giaiDoanPhi).trim() : "NOP_DON",
                    loaiPhi: feeObj.loaiPhi ? String(feeObj.loaiPhi).trim() : null,
                    tenKhoanPhi: tenKhoanPhiStr,
                    donViTinh: feeObj.donViTinh ? String(feeObj.donViTinh).trim() : null,
                    soLuong: Number(feeObj.soLuong) || 1,
                    mucThu: mucThuParsed.value,
                    soTien: soTienParsed.value ?? 0,
                    loaiTienTe: feeObj.loaiTienTe ? String(feeObj.loaiTienTe).trim() : "VND",
                    nguonDuLieu: feeObj.nguonDuLieu ? String(feeObj.nguonDuLieu).trim() : "TO_KHAI",
                };
                allParsedFees.push(feeItem);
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
        headerRowNumber: headerEntry.excelRowNumber,
        feeSheetName,
        feeHeaderRowNumber,
        missingRequiredColumns,
        unknownColumns,
        mappedColumns,
    };

    if (!headerValidationJson.valid) {
        return { headerValidationJson, parsedItems: [] };
    }

    const dataRows = indexedNonEmptyRows.slice(headerRowIdx + 1);
    const parsedItems = [];
    const hasAnyGuqColumn =
        presentCanonicalFields.has("trangThaiBanGocGUQ") ||
        presentCanonicalFields.has("giayUyQuyenGoc") ||
        presentCanonicalFields.has("maUyQuyen");
    const isImp04Parsing = ["EXCEL", "TO_KHAI_EFILING", "TO_KHAI_CU"].includes(resolvedNguon);
    const seenSoDonRows = new Map();

    for (let rIdx = 0; rIdx < dataRows.length; rIdx++) {
        const { excelRowNumber, cells } = dataRows[rIdx];
        const rawExtracted = {};
        const normalized = {};
        const rowErrors = [];
        const itemWarnings = [];

        rawHeaders.forEach((rawHeader, colIdx) => {
            if (!rawHeader) return;
            const cellVal = cells[colIdx];
            if (cellVal !== undefined && cellVal !== null && String(cellVal).trim() !== "") {
                rawExtracted[rawHeader] = cellVal;
            }
            const canonical = headerCanonicalAtCol[colIdx];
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

            if (canonical === "tongLePhiToKhai" || canonical === "loaiDon" || canonical === "soLuongSPDV") {
                const numRes = parseFlexibleNumber(cellVal, rawHeader);
                if (numRes.error) {
                    rowErrors.push(numRes.error);
                } else if (numRes.value !== null) {
                    normalized[canonical] = canonical === "soLuongSPDV" ? Math.trunc(numRes.value) : numRes.value;
                }
                return;
            }

            if (canonical === "nhomSPDV") {
                if (cellVal !== undefined && cellVal !== null && String(cellVal).trim() !== "") {
                    const parsed = parseNiceClassInput(cellVal);
                    if (parsed.validCodes.length > 0 || parsed.invalidTokens.length > 0) {
                        normalized.maSPDVList = parsed.validCodes;
                        normalized.dsNhomSPDV = parsed.validCodes.join(", ");
                    }
                    if (parsed.invalidTokens.length > 0) {
                        normalized.invalidSPDVTokens = parsed.invalidTokens;
                        rowErrors.push(
                            `Mã nhóm hàng hóa/dịch vụ không hợp lệ: ${parsed.invalidTokens.join(", ")} (vui lòng kiểm tra lại, chỉ nhập các mã nhóm 1–45 phân tách bằng dấu phẩy).`
                        );
                    } else if (parsed.wasAutoCleaned && parsed.validCodes.length > 0) {
                        itemWarnings.push(
                            `Đã tự chuẩn hóa nhóm SP/DV thành: ${parsed.validCodes.join(", ")} (đã tách khoảng trắng/xuống dòng hoặc bỏ trùng).`
                        );
                    }
                }
                return;
            }

            if (canonical === "loaiChuDon") {
                const normLoai = normalizeLoaiChuDon(cellVal);
                if (normLoai) normalized.loaiChuDon = normLoai;
                return;
            }

            if (canonical === "trangThaiBanGocGUQ") {
                const normGuq = normalizeTrangThaiBanGocGUQ(cellVal);
                if (normGuq) normalized.trangThaiBanGocGUQ = normGuq;
                return;
            }

            const strVal = cellVal !== undefined && cellVal !== null ? String(cellVal).trim() : "";
            if (strVal !== "") {
                normalized[canonical] = strVal;
            }
        });

        // Chuẩn hóa địa chỉ chủ đơn từ cột chung `Địa chỉ`
        if (!normalized.diaChiTrenDon && normalized.diaChi) {
            normalized.diaChiTrenDon = normalized.diaChi;
        }

        // Trích URL ảnh từ cột `mau_nhan_hieu` nếu chứa http(s)://
        if (
            !normalized.linkAnhUrl &&
            typeof normalized.mauNhanHieuNote === "string" &&
            /^https?:\/\//i.test(normalized.mauNhanHieuNote.trim())
        ) {
            normalized.linkAnhUrl = normalized.mauNhanHieuNote.trim();
        }

        // Lọc ảnh placeholder `no_logo.*` và URL không hợp lệ
        if (normalized.linkAnhUrl !== undefined) {
            normalized.linkAnhUrl = normalizeIncomingImageUrl(normalized.linkAnhUrl);
        }

        // Bổ sung tenNhanHieu từ phanChuNhanHieu nếu thiếu
        if (!normalized.tenNhanHieu && normalized.phanChuNhanHieu) {
            normalized.tenNhanHieu = normalized.phanChuNhanHieu;
        }

        // Nhãn thuần hình: không có tên nhưng có URL ảnh thật
        if (!normalized.tenNhanHieu && normalized.linkAnhUrl && normalized.laNhanHinhThuanTuy === undefined) {
            normalized.laNhanHinhThuanTuy = true;
        }

        // Nhận diện đơn Madrid quốc tế (số đơn 6-8 chữ số hoặc URL ảnh chứa /madrid/)
        const rawSoDonStr = normalized.soDon ? String(normalized.soDon).trim() : "";
        const isMadridSoDon = rawSoDonStr !== "" && /^\d{6,8}$/.test(rawSoDonStr);
        const isMadridImgUrl = Boolean(normalized.linkAnhUrl && /\/madrid\//i.test(normalized.linkAnhUrl));
        if (isMadridSoDon || isMadridImgUrl) {
            if (!normalized.kenhNopDon) {
                normalized.kenhNopDon = "MADRID";
            }
            if (!normalized.soDangKyQuocTe && rawSoDonStr) {
                normalized.soDangKyQuocTe = rawSoDonStr;
            }
        }

        // Ánh xạ cột Trạng thái nguồn sang trạng thái vụ việc / đơn / văn bằng
        if (normalized.trangThaiNguon) {
            const mappedStatus = mapSourceStatusToTrademarkFields(normalized.trangThaiNguon);
            if (mappedStatus) {
                if (!normalized.trangThaiVuViec && mappedStatus.trangThaiVuViec) {
                    normalized.trangThaiVuViec = mappedStatus.trangThaiVuViec;
                }
                if (!normalized.trangThaiDon && mappedStatus.trangThaiDon) {
                    normalized.trangThaiDon = mappedStatus.trangThaiDon;
                }
                if (!normalized.tinhTrangPhapLy && mappedStatus.tinhTrangPhapLy) {
                    normalized.tinhTrangPhapLy = mappedStatus.tinhTrangPhapLy;
                }
                if (mappedStatus.warning) {
                    itemWarnings.push(mappedStatus.warning);
                }
                if (mappedStatus.needsReview) {
                    normalized.canTraSoatTrangThai = true;
                }
            }
        }

        // Không tự tạo GUQ rỗng nếu file không chứa cột GUQ nào
        if (!hasAnyGuqColumn && normalized.autoCreateGUQIfMissing === undefined) {
            normalized.autoCreateGUQIfMissing = false;
        }

        // Tự suy ra giayUyQuyenGoc từ trangThaiBanGocGUQ nếu chưa truyền tường minh
        if (normalized.giayUyQuyenGoc === undefined && normalized.trangThaiBanGocGUQ) {
            normalized.giayUyQuyenGoc = normalized.trangThaiBanGocGUQ === "BAN_GOC_KEM_THEO";
        }

        // Gom metadata đại diện SHTT nếu có trong file eFiling
        if (normalized.maSoDaiDien || normalized.diaChiDaiDien || normalized.dienThoaiDaiDien || normalized.emailDaiDien) {
            normalized.daiDienSHTTMetadata = {
                tenDaiDien: normalized.daiDienSHTT || null,
                maSoDaiDien: normalized.maSoDaiDien || null,
                diaChi: normalized.diaChiDaiDien || null,
                sdt: normalized.dienThoaiDaiDien || null,
                email: normalized.emailDaiDien || null,
            };
        }

        // Chuẩn hóa cảnh báo lưu ý tra soát từ cột Lưu ý trước import
        if (normalized.luuYTraSoat) {
            itemWarnings.push(normalized.luuYTraSoat);
        }

        // Rút trích thông minh cho mẫu Công văn Cục SHTT (CONG_VAN / IMP-03)
        if (resolvedNguon === "CONG_VAN") {
            const cvType = classifyTenCV(normalized.tenCV);
            if (cvType) {
                if (!normalized.loaiThamDinh) normalized.loaiThamDinh = cvType.loaiThamDinh;
                if (!normalized.loaiThongBao) normalized.loaiThongBao = cvType.loaiThongBao;
                if (cvType.ketQuaThamDinh && !normalized.ketQuaThamDinh) {
                    normalized.ketQuaThamDinh = cvType.ketQuaThamDinh;
                }
                if (cvType.warning) {
                    itemWarnings.push(cvType.warning);
                }
            }

            if (normalized.ghiChuThem) {
                const parsedNote = parseGhiChuThemCongVan(normalized.ghiChuThem);
                if (!normalized.soCongVan && parsedNote.soCongVan) {
                    normalized.soCongVan = parsedNote.soCongVan;
                }
                if (!normalized.ngayCongVan && parsedNote.ngayCongVan) {
                    normalized.ngayCongVan = parsedNote.ngayCongVan;
                }
            }

            if (!normalized.ngayCongVan && normalized.ngayNhanThongBaoTuChoiTD) {
                normalized.ngayCongVan = normalized.ngayNhanThongBaoTuChoiTD;
            }

            if (normalized.noiDungDeadline && !normalized.hanTraLoi) {
                const extractedDeadline = extractDeadlineFromText(normalized.noiDungDeadline);
                if (extractedDeadline) {
                    normalized.hanTraLoi = extractedDeadline;
                }
            }

            if (normalized.loaiThongBao === "THONG_BAO_CAP_BANG") {
                if (!normalized.soThongBaoCapBang && normalized.soCongVan) {
                    normalized.soThongBaoCapBang = normalized.soCongVan;
                }
                if (!normalized.ngayThongBaoCapBang && normalized.ngayCongVan) {
                    normalized.ngayThongBaoCapBang = normalized.ngayCongVan;
                }
                if (!normalized.hanNopPhiCapBang && normalized.hanTraLoi) {
                    normalized.hanNopPhiCapBang = normalized.hanTraLoi;
                }
            } else if (normalized.loaiThongBao === "QUYET_DINH_TU_CHOI") {
                if (!normalized.soQuyetDinhTuChoi && normalized.soCongVan) {
                    normalized.soQuyetDinhTuChoi = normalized.soCongVan;
                }
                if (!normalized.ngayQuyetDinhTuChoi && normalized.ngayCongVan) {
                    normalized.ngayQuyetDinhTuChoi = normalized.ngayCongVan;
                }
            }
        }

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

        // Gắn spdvDetails: ưu tiên tách theo ranh giới `[N: ...]`, fallback cũ nếu không có cấu trúc này
        // Không làm mất invalidSPDVTokens / rowErrors khi nhomSPDV có lỗi
        const groupedSpdv = normalized.danhMucChiTietSPDV
            ? parseGroupedClassDescriptions(normalized.danhMucChiTietSPDV, normalized.maSPDVList || [])
            : null;
        if (groupedSpdv && groupedSpdv.matched) {
            normalized.maSPDVList = groupedSpdv.maSPDVList;
            normalized.dsNhomSPDV = groupedSpdv.maSPDVList.join(", ");
            normalized.spdvDetails = groupedSpdv.spdvDetails.map((detail, i) => ({
                ...detail,
                soLuongSPDV: i === 0 && normalized.soLuongSPDV !== undefined ? normalized.soLuongSPDV : null,
            }));
        } else if (
            Array.isArray(normalized.maSPDVList) &&
            normalized.maSPDVList.length > 0 &&
            (normalized.danhMucChiTietSPDV || normalized.soLuongSPDV !== undefined)
        ) {
            normalized.spdvDetails = normalized.maSPDVList.map((maSPDV, i) => ({
                maSPDV,
                danhMucChiTietSPDV: i === 0 ? normalized.danhMucChiTietSPDV || null : null,
                soLuongSPDV: i === 0 && normalized.soLuongSPDV !== undefined ? normalized.soLuongSPDV : null,
            }));
        }

        // Gắn chi tiết phí từ sheet phụ nếu khớp định danh (hoặc fallback khi sheet chính chỉ có 1 đơn)
        const idKeys = buildRowIdentityKeys(normalized);
        for (const k of idKeys) {
            if (feeRowsByKey.has(k)) {
                normalized.chiTietPhis = feeRowsByKey.get(k);
                break;
            }
        }
        if (!normalized.chiTietPhis && dataRows.length === 1 && allParsedFees.length > 0 && feeRowsByKey.size === 0) {
            normalized.chiTietPhis = allParsedFees;
        }

        if (itemWarnings.length > 0) {
            normalized.luuYTraSoat = [...new Set(itemWarnings)].join(" | ");
        }

        // Validate tối thiểu theo loại import
        if (resolvedNguon === "CONG_BAO_A" && !normalized.soDon) {
            rowErrors.push("Thiếu số đơn");
        } else if (resolvedNguon === "CONG_BAO_B" && !normalized.soBang) {
            rowErrors.push("Thiếu số văn bằng");
        } else if (resolvedNguon === "CONG_VAN") {
            if (!normalized.soDon) rowErrors.push("Thiếu số đơn");
            if (!normalized.soCongVan) rowErrors.push("Thiếu số công văn");
        } else if (isImp04Parsing) {
            if (!normalized.soDon && !normalized.maHoSoTTHC && !normalized.maHoSoVuViec && !normalized.maHoSo) {
                rowErrors.push("Thiếu số đơn / mã TTHC / mã hồ sơ");
            }
            if (normalized.soDon) {
                const normSoDonKey = String(normalized.soDon).trim().replace(/[\s-]+/g, "").toUpperCase();
                if (normSoDonKey) {
                    if (seenSoDonRows.has(normSoDonKey)) {
                        rowErrors.push(`Trùng số đơn trong cùng tệp (đã xuất hiện ở dòng ${seenSoDonRows.get(normSoDonKey)})`);
                    } else {
                        seenSoDonRows.set(normSoDonKey, excelRowNumber);
                    }
                }
            }
        }

        parsedItems.push({
            dongSo: excelRowNumber,
            luuYTraSoat: normalized.luuYTraSoat || null,
            rawExtractedJson: rawExtracted,
            normalizedPayloadJson: normalized,
            rowErrors,
        });
    }

    return { headerValidationJson, parsedItems };
};
