import { DataTypes } from "sequelize";
import { sequelize } from "../../config/db.js";
import { GCN_NH } from "../GCN_NHModel.js";
import { KhachHangCuoi } from "../khanhHangCuoiModel.js";
import { GiayUyQuyen } from "../GiayUyQuyenModel.js";

export const DonCQSH_GCN_VN = sequelize.define("DonCQSH_GCN_VN", {
    id: {
        type: DataTypes.INTEGER,
        autoIncrement: true,
        primaryKey: true,
    },
    idGCN_NH: {
        type: DataTypes.INTEGER,
        allowNull: true,
        references: {
            model: GCN_NH,
            key: "id",
        },
        comment: "ID Giấy chứng nhận mới sau khi chuyển quyền",
    },
    idGCN_NH_Goc: {
        type: DataTypes.INTEGER,
        allowNull: false,
        references: {
            model: GCN_NH,
            key: "id",
        },
        comment: "ID Giấy chứng nhận gốc ban đầu",
    },
    idKhachHang: {
        type: DataTypes.INTEGER,
        allowNull: true,
        references: {
            model: KhachHangCuoi,
            key: "id",
        },
        comment: "Khách hàng nhận chuyển quyền",
    },
    soDon: {
        type: DataTypes.STRING,
        allowNull: true,
        comment: "Số đơn / hồ sơ yêu cầu chuyển quyền",
    },
    noiDung: {
        type: DataTypes.TEXT,
        allowNull: true,
    },
    moTa: {
        type: DataTypes.TEXT,
        allowNull: true,
    },
    ngayYeuCau: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    ngayGhiNhanCQ: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    lanChuyenQuyen: {
        type: DataTypes.INTEGER,
        allowNull: true,
        defaultValue: 0,
        comment: "Lần chuyển quyền, mặc định 0, lần đầu là 1,...",
    },
    maNhanSuCapNhap: {
        type: DataTypes.STRING,
        allowNull: true,
    },
    isAutoImport: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
        comment: "Phân biệt dữ liệu nhập tay hoặc nhập tự động",
    },
    trangThaiDuyet: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 0,
        comment: "0: Chưa chấp thuận, 1: Được chấp thuận, 2: Từ chối",
    },
    ngayChapThuan: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    ngayTuChoi: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    lyDoTuChoi: {
        type: DataTypes.TEXT,
        allowNull: true,
    },
    duLieuThayDoi: {
        type: DataTypes.JSON,
        allowNull: true,
    },
    maHoSoTTHC: {
        type: DataTypes.STRING(100),
        allowNull: true,
    },
    maHoSo: {
        type: DataTypes.STRING,
        allowNull: true,
    },
    loaiThayDoi: {
        type: DataTypes.STRING(50),
        allowNull: false,
        defaultValue: "CHUYEN_NHUONG",
    },
    phamViChuyenNhuong: {
        type: DataTypes.STRING(30),
        allowNull: false,
        defaultValue: "TOAN_BO",
    },
    noiDungChuyenNhuongMotPhan: {
        type: DataTypes.TEXT,
        allowNull: true,
    },
    giayUyQuyenGoc: {
        type: DataTypes.BOOLEAN,
        allowNull: true,
    },
    maUyQuyen: {
        type: DataTypes.STRING,
        allowNull: true,
    },
    idGUQ: {
        type: DataTypes.INTEGER,
        allowNull: true,
        references: {
            model: GiayUyQuyen,
            key: "id",
        },
    },
    hanTraLoi: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    tuDongTuChoi: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
    },
    soQuyetDinh: {
        type: DataTypes.STRING(100),
        allowNull: true,
    },
    ngayQuyetDinh: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
}, {
    timestamps: true,
    tableName: "DonCQSH_GCN_VN",
});
