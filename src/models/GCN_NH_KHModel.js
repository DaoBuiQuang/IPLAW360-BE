import { DataTypes } from "sequelize";
import { sequelize } from "../config/db.js";
import { NhanHieu } from "./nhanHieuModel.js";
import { KhachHangCuoi } from "./khanhHangCuoiModel.js";
import { DoiTac } from "./doiTacModel.js";
import { NhanSu } from "./nhanSuModel.js";
import { GiayUyQuyen } from "./GiayUyQuyenModel.js";

export const GCN_NH_KH = sequelize.define("GCN_NH_KH", {
    id: {
        type: DataTypes.INTEGER,
        primaryKey: true,
        autoIncrement: true,
    },
    soBang: {
        type: DataTypes.STRING,
        allowNull: false,
    },
    maDonDangKy: {
        type: DataTypes.STRING,
        allowNull: true,
    },
    soDon: {
        type: DataTypes.STRING,
        allowNull: true,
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
    trangThaiBang: {
        type: DataTypes.STRING,
        allowNull: true,
    },
    maHoSo: {
        type: DataTypes.STRING,
        allowNull: true,
    },

    clientsRef: {
        type: DataTypes.TEXT,
        allowNull: true,
    },
    maNhanHieu: {
        type: DataTypes.INTEGER,
        allowNull: true,
        references: {
            model: NhanHieu,
            key: "maNhanHieu",
        },
    },
    maQuocGia: {
        type: DataTypes.STRING,
        allowNull: true,
    },
    trangThaiDon: {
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

    ngayCapBang: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    ngayHetHanBang: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    quyetDinhSo: {
        type: DataTypes.STRING,
        allowNull: true,
    },

    dsNhomSPDV: {
        type: DataTypes.STRING,
        allowNull: true,
    },
    performedBy: {
        type: DataTypes.INTEGER,
        allowNull: true
    },
    daXoa: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
    },
    loaiBang: {
        type: DataTypes.INTEGER,
        allowNull: true,
    },
    mauSacNH: {
        type: DataTypes.STRING,
        allowNull: true,
    },
    chiTietNhomSPDV: {
        type: DataTypes.TEXT,
        allowNull: true,
    },
    anhBang: {
        type: DataTypes.TEXT,
        allowNull: true,
    },
    bangGoc: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 0
    },
    hanNopTuyenThe: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    ngayNopYCTuyenThe: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    loaiTuyenThe: {
        type: DataTypes.STRING,
        allowNull: true,
    },
    ngayGhiNhanTuyenThe: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    hanGiaHan: {
        type: DataTypes.DATEONLY,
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
        defaultValue: false,
        comment: 'Phân biệt dữ liệu nhập tay hoặc nhập tự động'
    },
    maNhanSuCapNhap: {
        type: DataTypes.STRING,
        allowNull: true,
    },
    maNguoiTiepNhan: {
        type: DataTypes.STRING(100),
        allowNull: true,
        references: {
            model: NhanSu,
            key: "maNhanSu",
        },
    },
    tinhTrangPhapLy: {
        type: DataTypes.STRING(50),
        allowNull: true,
        defaultValue: "CON_HIEU_LUC",
    },
    laBangChiDinhNghiepVu: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
    },
    tinhTrangAffidavit: {
        type: DataTypes.STRING(50),
        allowNull: true,
    },
    ngayCongBo: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    soCongBao: {
        type: DataTypes.STRING(100),
        allowNull: true,
    },
    hanPhanDoi: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    laVanBangDienTu: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: true,
    },
    fileVanBangDienTu: {
        type: DataTypes.STRING(500),
        allowNull: true,
    },
    maXacThucDienTu: {
        type: DataTypes.STRING(255),
        allowNull: true,
    },
    thongTinChuKySo: {
        type: DataTypes.TEXT,
        allowNull: true,
    },
    diaChiGiaoDichDaiDienKH: {
        type: DataTypes.TEXT,
        allowNull: true,
    },
    tuyenBoLoaiTruBaoHo: {
        type: DataTypes.TEXT,
        allowNull: true,
    },
    thongTinQuyenUuTien: {
        type: DataTypes.JSON,
        allowNull: true,
    },
    lyDoChamDutHuyBo: {
        type: DataTypes.STRING(100),
        allowNull: true,
    },
    ngayChamDutHuyBo: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    ngayMoNopTuyenThe: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    hanChotNopTuyenThe: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    ngayMoGiaHan: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    hanAnHanGiaHan: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    chuKyHienTai: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 0,
    },
    ngayGiaHanGanNhat: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    trangThaiHieuLucKH: {
        type: DataTypes.STRING(50),
        allowNull: false,
        defaultValue: "DA_CAP_CHO_CONG_BO",
    },
}, {
    timestamps: true,
    tableName: "GCN_NH_KH",
});
