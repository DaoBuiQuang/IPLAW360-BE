import { DataTypes } from "sequelize";
// import { sequelize } from "../../../config/db.js";
import { sequelize } from "../../config/db.js";

import { DonDangKy } from "../donDangKyModel.js";
import { GCN_NH } from "../GCN_NHModel.js";
import { GiayUyQuyen } from "../GiayUyQuyenModel.js";

export const DonSuaDoiGCN_NH_VN = sequelize.define("DonSuaDoiGCN_NH_VN", {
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
    },
    idGCN_NH_Goc: {
        type: DataTypes.INTEGER,
        allowNull: false,
        references: {
            model: GCN_NH,
            key: "id",
        },
    },
    soDon: {
        type: DataTypes.STRING,
        allowNull: true,
    },
    ngayYeuCau: {
        type: DataTypes.DATEONLY,
        allowNull: true,
        defaultValue: DataTypes.NOW,
    },
    suaDoiDaiDien: {
        type: DataTypes.BOOLEAN,
        allowNull: true,
    },
    ndSuaDoiDaiDien: {
        type: DataTypes.TEXT,
        allowNull: true,
    },
    suaDoiTenChuBang: {
        type: DataTypes.BOOLEAN,
        allowNull: true,
    },
    ndSuaDoiTenChuBang: {
        type: DataTypes.TEXT,
        allowNull: true,
    },
    suaDoiDiaChi: {
        type: DataTypes.BOOLEAN,
        allowNull: true,
    },
    ndSuaDoiDiaChi: {
        type: DataTypes.TEXT,
        allowNull: true,
    },
    suaNhan: {
        type: DataTypes.BOOLEAN,
        allowNull: true,

    },
    ndSuaNhan: {
        type: DataTypes.TEXT,
        allowNull: true,
    },
    suaDoiNoiDungKhac: {
        type: DataTypes.BOOLEAN,
        allowNull: true,
    },
    suaNhomSPDV: {
        type: DataTypes.BOOLEAN,
        allowNull: true,
    },
    ndSuaNhomSPDV: {
        type: DataTypes.TEXT,
        allowNull: true,
    },
    moTa: {
        type: DataTypes.TEXT,
        allowNull: true,
    },
    ngayGhiNhanSuaDoi: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    duocGhiNhanSuaDoi: {
        type: DataTypes.BOOLEAN,
        allowNull: true,
        defaultValue: false,
    },
    lanSuaDoi: {
        type: DataTypes.INTEGER,
        allowNull: true,
        defaultValue: 0,
        comment: 'Lần sửa đổi, mặc định lần đầu là 0, lần sửa đổi đầu tiên là 1, lần sửa đổi thứ hai là 2,...'
    },
    maNhanSuCapNhap: {
        type: DataTypes.STRING,
        allowNull: true,
    },
    isAutoImport: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false, // false = nhập tay, true = nhập máy
        comment: 'Phân biệt dữ liệu nhập tay hoặc nhập tự động'
    },
    trangThaiDuyet: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 0,
        comment: '0: Chưa chấp thuận, 1: Được chấp thuận, 2: Từ chối'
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
    suaQuyCheNhanHieu: {
        type: DataTypes.BOOLEAN,
        allowNull: true,
        defaultValue: false,
    },
    ndSuaQuyCheNhanHieu: {
        type: DataTypes.TEXT,
        allowNull: true,
    },
    ndSuaDoiNoiDungKhac: {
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
    tableName: "DonSuaDoiGCN_NH_VN",
});
