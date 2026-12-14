import { DataTypes } from "sequelize";
import { sequelize } from "../config/db.js";
import { DonDangKy } from "./donDangKyModel.js";

export const DonDangKy_ChiTietPhi = sequelize.define("DonDangKy_ChiTietPhi", {
    id: {
        type: DataTypes.INTEGER,
        autoIncrement: true,
        primaryKey: true,
    },
    maDonDangKy: {
        type: DataTypes.STRING(255),
        allowNull: false,
        references: {
            model: DonDangKy,
            key: "maDonDangKy",
        },
    },
    giaiDoanPhi: {
        type: DataTypes.STRING(40),
        allowNull: false,
        defaultValue: "NOP_DON",
        comment: "NOP_DON | CAP_BANG | SUA_DOI | GIA_HAN | KHAC",
    },
    loaiPhi: {
        type: DataTypes.STRING(80),
        allowNull: true,
    },
    tenKhoanPhi: {
        type: DataTypes.STRING(255),
        allowNull: false,
    },
    donViTinh: {
        type: DataTypes.STRING(50),
        allowNull: true,
    },
    soLuong: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 1,
    },
    mucThu: {
        type: DataTypes.DECIMAL(15, 2),
        allowNull: true,
    },
    soTien: {
        type: DataTypes.DECIMAL(15, 2),
        allowNull: false,
        defaultValue: 0,
    },
    loaiTienTe: {
        type: DataTypes.STRING(10),
        allowNull: false,
        defaultValue: "VND",
    },
    nguonDuLieu: {
        type: DataTypes.STRING(40),
        allowNull: true,
        comment: "TO_KHAI | BIEN_LAI | NHAP_TAY",
    },
}, {
    timestamps: true,
    tableName: "DonDangKy_ChiTietPhi",
});
