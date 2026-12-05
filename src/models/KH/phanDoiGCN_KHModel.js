import { DataTypes } from "sequelize";
import { sequelize } from "../../config/db.js";
import { GCN_NH_KH } from "../GCN_NH_KHModel.js";
import { addAuditHooks } from "../addAuditHooks.js";

export const PhanDoiGCN_NH_KH = sequelize.define(
    "PhanDoiGCN_NH_KH",
    {
        id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
        },
        idGCN_NH: {
            type: DataTypes.INTEGER,
            allowNull: false,
            references: {
                model: GCN_NH_KH,
                key: "id",
            },
        },
        soVuViecPhanDoi: {
            type: DataTypes.STRING(100),
            allowNull: true,
        },
        benPhanDoi: {
            type: DataTypes.STRING(255),
            allowNull: false,
        },
        diaChiBenPhanDoi: {
            type: DataTypes.TEXT,
            allowNull: true,
        },
        ngayNopPhanDoi: {
            type: DataTypes.DATEONLY,
            allowNull: true,
        },
        ngayNhanThongBaoPhanDoi: {
            type: DataTypes.DATEONLY,
            allowNull: false,
        },
        hanNopPhanBien: {
            type: DataTypes.DATEONLY,
            allowNull: false,
        },
        ngayNopPhanBien: {
            type: DataTypes.DATEONLY,
            allowNull: true,
        },
        tomTatLyDoPhanDoi: {
            type: DataTypes.TEXT,
            allowNull: true,
        },
        tomTatPhanBien: {
            type: DataTypes.TEXT,
            allowNull: true,
        },
        ketQuaPhanDoi: {
            type: DataTypes.STRING(40),
            allowNull: false,
            defaultValue: "DANG_GIAI_QUYET",
        },
        ngayQuyetDinh: {
            type: DataTypes.DATEONLY,
            allowNull: true,
        },
        soQuyetDinh: {
            type: DataTypes.STRING(100),
            allowNull: true,
        },
        fileTaiLieu: {
            type: DataTypes.STRING(500),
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
        tableName: "PhanDoiGCN_NH_KH",
    }
);

addAuditHooks(PhanDoiGCN_NH_KH);
