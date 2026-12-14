import { DataTypes } from "sequelize";
import { sequelize } from "../config/db.js";
import { DonDangKy } from "./donDangKyModel.js";
import { KhachHangCuoi } from "./khanhHangCuoiModel.js";

export const DonDangKy_ChuDon = sequelize.define("DonDangKy_ChuDon", {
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
    idKhachHang: {
        type: DataTypes.INTEGER,
        allowNull: true,
        references: {
            model: KhachHangCuoi,
            key: "id",
        },
    },
    thuTu: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 1,
        comment: "1 = Chủ đơn chính, >=2 = Đồng chủ đơn",
    },
    laChuDonChinh: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
    },
    tenChuDonTrenDon: {
        type: DataTypes.STRING(500),
        allowNull: true,
    },
    diaChiTrenDon: {
        type: DataTypes.TEXT,
        allowNull: true,
    },
    maQuocGiaTrenDon: {
        type: DataTypes.STRING(20),
        allowNull: true,
    },
    maQuocTichTrenDon: {
        type: DataTypes.STRING(20),
        allowNull: true,
    },
    loaiChuDon: {
        type: DataTypes.STRING(30),
        allowNull: true,
        comment: "TO_CHUC | CA_NHAN",
    },
    maSoThueTrenDon: {
        type: DataTypes.STRING(50),
        allowNull: true,
    },
}, {
    timestamps: true,
    tableName: "DonDangKy_ChuDon",
});
