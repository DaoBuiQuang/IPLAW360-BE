import { DataTypes } from "sequelize";
import { sequelize } from "../config/db.js";
import { NhanHieu } from "./nhanHieuModel.js";
import { KhachHangCuoi } from "./khanhHangCuoiModel.js";
import { DoiTac } from "./doiTacModel.js";
import { NhanSu } from "./nhanSuModel.js";
import { GiayUyQuyen } from "./GiayUyQuyenModel.js";
import { DaiDienSHTT } from "./daiDienSHTTModel.js";

export const GCN_NH = sequelize.define("GCN_NH", {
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
    idDaiDienSHTT: {
        type: DataTypes.INTEGER,
        allowNull: true,
        references: {
            model: DaiDienSHTT,
            key: "id",
        },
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
    daXoa: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
    },
    loaiBang: {
        type: DataTypes.INTEGER,
        allowNull: true,
        defaultValue: 1,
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
        type: DataTypes.BOOLEAN,
        allowNull: true,
        defaultValue: 0,
    },
    idGCN_NH_Goc: {
        type: DataTypes.INTEGER,
        allowNull: true,
        references: {
            model: "gcn_nh",
            key: "id",
        },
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
    soCongBao: {
        type: DataTypes.STRING(50),
        allowNull: true,
        comment: "Số tập Công báo B (Công bố văn bằng)",
    },
    ngayCongBo: {
        type: DataTypes.DATEONLY,
        allowNull: true,
        comment: "Ngày Công báo B",
    },
    ngayQuyetDinhCapBang: {
        type: DataTypes.DATEONLY,
        allowNull: true,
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
    loaiNhanHieu: {
        type: DataTypes.STRING(40),
        allowNull: true,
    },
    moTaNhanHieu: {
        type: DataTypes.TEXT,
        allowNull: true,
    },
    tuyenBoLoaiTruBaoHo: {
        type: DataTypes.TEXT,
        allowNull: true,
    },
    maPhanLoaiVienna: {
        type: DataTypes.STRING(255),
        allowNull: true,
    },
    thongTinQuyenUuTien: {
        type: DataTypes.JSON,
        allowNull: true,
    },
}, {
    timestamps: true,
    tableName: "gcn_nh",
});
