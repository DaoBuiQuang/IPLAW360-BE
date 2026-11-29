import { DataTypes } from "sequelize";
import { sequelize } from "../../config/db.js";

export const DonCapLaiGCN_NH_VN = sequelize.define(
    "DonCapLaiGCN_NH_VN",
    {
        id: {
            type: DataTypes.INTEGER,
            autoIncrement: true,
            primaryKey: true,
        },
        idGCN_NH: {
            type: DataTypes.INTEGER,
            allowNull: false,
            references: {
                model: "gcn_nh",
                key: "id",
            },
        },
        soDon: {
            type: DataTypes.STRING(100),
            allowNull: true,
        },
        maHoSoTTHC: {
            type: DataTypes.STRING(100),
            allowNull: true,
        },
        lanCapLai: {
            type: DataTypes.INTEGER,
            allowNull: false,
            defaultValue: 1,
        },
        loaiCapLai: {
            type: DataTypes.STRING(30),
            allowNull: false,
            defaultValue: "CAP_LAI",
        },
        lyDoCapLai: {
            type: DataTypes.STRING(50),
            allowNull: true,
        },
        chiTietLyDo: {
            type: DataTypes.TEXT,
            allowNull: true,
        },
        ngayNopYeuCau: {
            type: DataTypes.DATEONLY,
            allowNull: true,
        },
        trangThaiDuyet: {
            type: DataTypes.TINYINT,
            allowNull: false,
            defaultValue: 0, // 0: Chưa chấp thuận, 1: Được chấp thuận, 2: Từ chối cuối cùng
        },
        ngayChapThuan: {
            type: DataTypes.DATEONLY,
            allowNull: true,
        },
        ngayCapLai: {
            type: DataTypes.DATEONLY,
            allowNull: true,
        },
        soQuyetDinh: {
            type: DataTypes.STRING(100),
            allowNull: true,
        },
        ngayQuyetDinh: {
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
        hanTraLoi: {
            type: DataTypes.DATEONLY,
            allowNull: true,
        },
        tuDongTuChoi: {
            type: DataTypes.BOOLEAN,
            allowNull: false,
            defaultValue: false,
        },
        giayUyQuyenGoc: {
            type: DataTypes.BOOLEAN,
            allowNull: true,
            defaultValue: false,
        },
        maUyQuyen: {
            type: DataTypes.STRING(255),
            allowNull: true,
        },
        idGUQ: {
            type: DataTypes.INTEGER,
            allowNull: true,
            references: {
                model: "GiayUyQuyen",
                key: "id",
            },
        },
        anhBangCapLai: {
            type: DataTypes.TEXT,
            allowNull: true,
        },
        duLieuToKhai: {
            type: DataTypes.JSON,
            allowNull: true,
        },
        ghiChu: {
            type: DataTypes.TEXT,
            allowNull: true,
        },
        maNhanSuCapNhap: {
            type: DataTypes.STRING(100),
            allowNull: true,
        },
    },
    {
        timestamps: true,
        tableName: "DonCapLaiGCN_NH_VN",
    }
);
