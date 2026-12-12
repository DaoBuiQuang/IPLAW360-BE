import { DataTypes } from "sequelize";
import { sequelize } from "../config/db.js";
import { DonDangKy } from "./donDangKyModel.js";

export const DonDangKy_QuyenUuTien = sequelize.define("DonDangKy_QuyenUuTien", {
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
    thuTu: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 1,
    },
    soDonUuTien: {
        type: DataTypes.STRING(100),
        allowNull: false,
    },
    ngayUuTien: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    maQuocGiaUuTien: {
        type: DataTypes.STRING(20),
        allowNull: true,
    },
    coSoUuTien: {
        type: DataTypes.STRING(50),
        allowNull: true,
        comment: "CONG_UOC_PARIS | THOA_THUAN_KHAC | TRIEN_LAM",
    },
    hanNopTaiLieuUuTien: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    daNopTaiLieuUuTien: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
    },
    ngayNopTaiLieuUuTien: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    ghiChu: {
        type: DataTypes.TEXT,
        allowNull: true,
    },
}, {
    timestamps: true,
    tableName: "DonDangKy_QuyenUuTien",
});
