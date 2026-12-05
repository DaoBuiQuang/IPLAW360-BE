import { DataTypes } from "sequelize";
import { sequelize } from "../../config/db.js";
import { GCN_NH_KH } from "../GCN_NH_KHModel.js";
import { addAuditHooks } from "../addAuditHooks.js";

export const HopDongLiXang_GCN_KH = sequelize.define(
    "HopDongLiXang_GCN_KH",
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
        soDon: {
            type: DataTypes.STRING(100),
            allowNull: true,
        },
        benNhanLiXang: {
            type: DataTypes.STRING(255),
            allowNull: false,
        },
        diaChiBenNhanLiXang: {
            type: DataTypes.TEXT,
            allowNull: true,
        },
        phamViLiXang: {
            type: DataTypes.STRING(30),
            allowNull: false,
            defaultValue: "KHONG_DOC_QUYEN",
        },
        tuNgay: {
            type: DataTypes.DATEONLY,
            allowNull: true,
        },
        denNgay: {
            type: DataTypes.DATEONLY,
            allowNull: true,
        },
        ngayNopDangKy: {
            type: DataTypes.DATEONLY,
            allowNull: true,
        },
        daCongChungHopDong: {
            type: DataTypes.BOOLEAN,
            allowNull: false,
            defaultValue: false,
        },
        trangThaiBanGocHopDong: {
            type: DataTypes.STRING(30),
            allowNull: false,
            defaultValue: "CHUA_NOP",
        },
        trangThaiBanGocGUQ: {
            type: DataTypes.STRING(30),
            allowNull: false,
            defaultValue: "CHUA_NOP",
        },
        hanNopBanGoc: {
            type: DataTypes.DATEONLY,
            allowNull: true,
        },
        ngayNopBanGoc: {
            type: DataTypes.DATEONLY,
            allowNull: true,
        },
        trangThaiDuyet: {
            type: DataTypes.INTEGER,
            allowNull: false,
            defaultValue: 0,
        },
        soQuyetDinhGhiNhan: {
            type: DataTypes.STRING(100),
            allowNull: true,
        },
        ngayGhiNhan: {
            type: DataTypes.DATEONLY,
            allowNull: true,
        },
        fileHopDong: {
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
        tableName: "HopDongLiXang_GCN_KH",
    }
);

addAuditHooks(HopDongLiXang_GCN_KH);
