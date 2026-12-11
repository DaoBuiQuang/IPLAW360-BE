import { DataTypes } from "sequelize";
import { sequelize } from "../config/db.js";
import { addAuditHooks } from "./addAuditHooks.js";

export const DaiDienSHTT = sequelize.define("DaiDienSHTT", {
    id: {
        type: DataTypes.INTEGER,
        autoIncrement: true,
        primaryKey: true,
    },
    maSoDaiDien: {
        type: DataTypes.STRING(50),
        allowNull: true,
        comment: "Mã số đại diện Cục cấp (VD: 261)",
    },
    tenDaiDien: {
        type: DataTypes.STRING(500),
        allowNull: false,
    },
    diaChi: {
        type: DataTypes.TEXT,
        allowNull: true,
    },
    sdt: {
        type: DataTypes.STRING(100),
        allowNull: true,
    },
    email: {
        type: DataTypes.STRING(255),
        allowNull: true,
    },
    maQuocGia: {
        type: DataTypes.STRING(20),
        allowNull: false,
        defaultValue: "VN",
    },
    laMacDinh: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
    },
    ghiChu: {
        type: DataTypes.TEXT,
        allowNull: true,
    },
    daXoa: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
    },
}, {
    timestamps: true,
    tableName: "DaiDienSHTT",
});

addAuditHooks(DaiDienSHTT);
