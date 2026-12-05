import { DataTypes } from "sequelize";
import { sequelize } from "../../config/db.js";
import { GCN_NH_KH } from "../GCN_NH_KHModel.js";
import { KhachHangCuoi } from "../khanhHangCuoiModel.js";
import { addAuditHooks } from "../addAuditHooks.js";

export const DonCQSH_GCN_KH = sequelize.define(
    "DonCQSH_GCN_KH",
    {
        id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
        },
        maHoSo: {
            type: DataTypes.STRING(255),
            allowNull: true,
        },
        idGCN_NH_Goc: {
            type: DataTypes.INTEGER,
            allowNull: false,
            references: {
                model: GCN_NH_KH,
                key: "id",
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
        soDon: {
            type: DataTypes.STRING(100),
            allowNull: true,
        },
        idKhachHangMoi: {
            type: DataTypes.INTEGER,
            allowNull: true,
            references: {
                model: KhachHangCuoi,
                key: "id",
            },
        },
        tenBenNhanChuyenNhuong: {
            type: DataTypes.STRING(255),
            allowNull: true,
        },
        diaChiBenNhan: {
            type: DataTypes.TEXT,
            allowNull: true,
        },
        ngayYeuCau: {
            type: DataTypes.DATEONLY,
            allowNull: true,
        },
        soHopDong: {
            type: DataTypes.STRING(100),
            allowNull: true,
        },
        ngayKyHopDong: {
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
        lanChuyenQuyen: {
            type: DataTypes.INTEGER,
            allowNull: false,
            defaultValue: 1,
        },
        trangThaiDuyet: {
            type: DataTypes.INTEGER,
            allowNull: false,
            defaultValue: 0,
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
        soQuyetDinh: {
            type: DataTypes.STRING(100),
            allowNull: true,
        },
        ngayQuyetDinh: {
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
        tableName: "DonCQSH_GCN_KH",
    }
);

addAuditHooks(DonCQSH_GCN_KH);
