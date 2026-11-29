import { DataTypes } from "sequelize";
import { sequelize } from "../../config/db.js";

export const LichSuPhanHoiCapLaiGCN_NH_VN = sequelize.define(
    "LichSuPhanHoiCapLaiGCN_NH_VN",
    {
        id: {
            type: DataTypes.INTEGER,
            autoIncrement: true,
            primaryKey: true,
        },
        idDonCapLaiGCN: {
            type: DataTypes.INTEGER,
            allowNull: false,
            references: {
                model: "DonCapLaiGCN_NH_VN",
                key: "id",
            },
        },
        lanThongBao: {
            type: DataTypes.INTEGER,
            allowNull: false,
            defaultValue: 1,
        },
        soThongBao: {
            type: DataTypes.STRING(100),
            allowNull: true,
        },
        ngayThongBao: {
            type: DataTypes.DATEONLY,
            allowNull: true,
        },
        soThangGiaHan: {
            type: DataTypes.INTEGER,
            allowNull: false,
            defaultValue: 2,
        },
        hanTraLoi: {
            type: DataTypes.DATEONLY,
            allowNull: true,
        },
        ngayTraLoi: {
            type: DataTypes.DATEONLY,
            allowNull: true,
        },
        noiDungThongBao: {
            type: DataTypes.TEXT,
            allowNull: true,
        },
        noiDungTraLoi: {
            type: DataTypes.TEXT,
            allowNull: true,
        },
        ketQua: {
            type: DataTypes.STRING(100),
            allowNull: true,
        },
        ghiChu: {
            type: DataTypes.TEXT,
            allowNull: true,
        },
        tenFileThongBao: {
            type: DataTypes.STRING(255),
            allowNull: true,
        },
        linkFileThongBao: {
            type: DataTypes.TEXT("long"),
            allowNull: true,
        },
        tenFileTraLoi: {
            type: DataTypes.STRING(255),
            allowNull: true,
        },
        linkFileTraLoi: {
            type: DataTypes.TEXT("long"),
            allowNull: true,
        },
        maNhanSuCapNhap: {
            type: DataTypes.STRING(100),
            allowNull: true,
        },
    },
    {
        timestamps: true,
        tableName: "LichSuPhanHoiCapLaiGCN_NH_VN",
    }
);
