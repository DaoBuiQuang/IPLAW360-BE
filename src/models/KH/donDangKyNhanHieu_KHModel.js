import { DataTypes } from "sequelize";
// import { sequelize } from "../../../config/db.js";
import { sequelize } from "../../config/db.js";
import { HoSo_VuViec } from "../hoSoVuViecModel.js";
import { NhanHieu } from "../nhanHieuModel.js";
import { KhachHangCuoi } from "../khanhHangCuoiModel.js";
import { DoiTac } from "../doiTacModel.js";
import { NhanSu } from "../nhanSuModel.js";
import { GCN_NH_KH } from "../GCN_NH_KHModel.js";
import { GiayUyQuyen } from "../GiayUyQuyenModel.js";

export const DonDangKyNhanHieu_KH = sequelize.define("DonDangKyNhanHieu_KH", {
    // id: {
    //     type: DataTypes.INTEGER,
    //     autoIncrement: true,
    //     primaryKey: true,
    // },
    maDonDangKy: {
        type: DataTypes.STRING,
        allowNull: false,
        primaryKey: true,
        unique: true,
    },
    loaiDon: {
        type: DataTypes.INTEGER,
        allowNull: true,
        defaultValue: 1,
        comment: '1: Đăng ký mới, 2: Đơn sửa đổi, 3: Đơn tách',
    },
    idKhachHang: {
        type: DataTypes.INTEGER,
        allowNull: true,
        references: {
            model: KhachHangCuoi,
            key: "id",
        },
    },
    idDoiTac: {
        type: DataTypes.INTEGER,
        allowNull: true,
        references: {
            model: DoiTac,
            key: "id",
        },
    },
    idGUQ: {
        type: DataTypes.INTEGER,
        allowNull: true,
        references: {
            model: GiayUyQuyen,
            key: "id",
        },
    },
    daiDienSHTT: {
        type: DataTypes.STRING,
        allowNull: true,
    },
    maHoSo: {
        type: DataTypes.TEXT,
        allowNull: true,
    },
    donGoc: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 0
    },
    clientsRef: {
        type: DataTypes.TEXT,
        allowNull: true,
    },
    ngayTiepNhan: {
        type: DataTypes.DATEONLY,
        allowNull: true,
        defaultValue: DataTypes.NOW,
    },
    ngayXuLy: {
        type: DataTypes.DATEONLY,
        allowNull: true,
        defaultValue: DataTypes.NOW,
    },
    trangThaiVuViec: {
        type: DataTypes.STRING,
        allowNull: true,
    },
    ngayDongHS: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    ngayRutHS: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },

    soDon: {
        type: DataTypes.STRING,
        allowNull: true,
    },
    maHoSoVuViec: {
        type: DataTypes.STRING,
        allowNull: true,
        unique: true,
        references: {
            model: HoSo_VuViec,
            key: "maHoSoVuViec",
        },
        onUpdate: "CASCADE",
        onDelete: "RESTRICT",
    },
    maNhanHieu: {
        type: DataTypes.INTEGER,
        allowNull: true,
        references: {
            model: NhanHieu,
            key: "maNhanHieu",
        },
    },
    idGCN_NH: {
        type: DataTypes.INTEGER,
        allowNull: true,
        references: {
            model: GCN_NH_KH,
            key: "id",
        },
    },
    trangThaiDon: {
        type: DataTypes.STRING,
        allowNull: true,
    },
    hanTraLoi: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    hanXuLy: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    buocXuLy: {
        type: DataTypes.STRING,
        allowNull: true,
    },
    ghiChu: {
        type: DataTypes.TEXT,
        allowNull: true,
    },
    ngayNopDon: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    ngayHoanThanhHoSoTaiLieu_DuKien: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    ngayHoanThanhHoSoTaiLieu: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    ngayKQThamDinh_DuKien: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    ngayKQThamDinh_DK_SauKN: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    ngayKQThamDinh: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    ///
    ngayNhanBang: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    ngayGuiBangChoKhachHang: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    soBang: {
        type: DataTypes.STRING,
        allowNull: true,
    },
    quyetDinhSo: {
        type: DataTypes.STRING,
        allowNull: true,
    },
    ngayCapBang: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    ngayHetHanBang: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    maNhanSuCapNhap: {
        type: DataTypes.STRING,
        allowNull: true,
    },
    maUyQuyen: {
        type: DataTypes.STRING,
        allowNull: true,

    },
    maNguoiXuLy1: {
        type: DataTypes.STRING,
        allowNull: true,
        references: {
            model: NhanSu,
            key: "maNhanSu",
        },
    },
    maNguoiXuLy2: {
        type: DataTypes.STRING,
        allowNull: true,
        references: {
            model: NhanSu,
            key: "maNhanSu",
        },
    },
    isAutoImport: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false, // false = nhập tay, true = nhập máy
        comment: 'Phân biệt dữ liệu nhập tay hoặc nhập tự động'
    },
    laDonTiepNhan: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
        comment: '1: Đơn chuyển đại diện cho IPAC'
    },
    laDonChiDinhNghiepVu: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
        comment: '1: Đơn được chỉ định nghiệp vụ cho IPAC (không theo đuổi)'
    },
    kenhNopDon: {
        type: DataTypes.STRING(30),
        allowNull: false,
        defaultValue: "QUOC_GIA",
    },
    soDangKyQuocTe: {
        type: DataTypes.STRING(100),
        allowNull: true,
    },
    diaChiGiaoDichDaiDienKH: {
        type: DataTypes.TEXT,
        allowNull: true,
    },
    loaiDauHieu: {
        type: DataTypes.STRING(50),
        allowNull: true,
    },
    mauSacYeuCauBaoHo: {
        type: DataTypes.STRING(255),
        allowNull: true,
    },
    phienAm: {
        type: DataTypes.TEXT,
        allowNull: true,
    },
    dichNghia: {
        type: DataTypes.TEXT,
        allowNull: true,
    },
    maPhanLoaiVienna: {
        type: DataTypes.STRING(255),
        allowNull: true,
    },
    tuyenBoLoaiTruBaoHo: {
        type: DataTypes.TEXT,
        allowNull: true,
    },
    coQuyenUuTien: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
    },
    soDonUuTien: {
        type: DataTypes.STRING(100),
        allowNull: true,
    },
    ngayUuTien: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    maQuocGiaUuTien: {
        type: DataTypes.STRING(20),
        allowNull: true,
    },
    hanNopBanGocUuTien: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    daNopBanGocUuTien: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
    },
    giayUyQuyenGoc: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: true,
    },
    trangThaiBanGocGUQ: {
        type: DataTypes.STRING(30),
        allowNull: false,
        defaultValue: "CHUA_NOP",
    },
    hanNopBanGocGUQ: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    ngayNopBanGocGUQ: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    yeuCauThamDinhNhanh: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
    },
    lyDoThamDinhNhanh: {
        type: DataTypes.TEXT,
        allowNull: true,
    },
    soLuongNhomNice: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 0,
    },
    lePhiTronGoi: {
        type: DataTypes.DECIMAL(15, 2),
        allowNull: true,
    },
    trangThaiHoSoKH: {
        type: DataTypes.STRING(50),
        allowNull: false,
        defaultValue: "KHOI_TAO_TRA_CUU",
    },
}, {
    timestamps: true,
    tableName: "DonDangKyNhanHieu_KH",
});
