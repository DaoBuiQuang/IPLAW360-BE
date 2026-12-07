import { DataTypes } from "sequelize";
import { sequelize } from "../../config/db.js";
// import { sequelize } from "../config/db.js";

import { addAuditHooks } from "../addAuditHooks.js";
import { DonDangKyNhanHieu_KH } from "./donDangKyNhanHieu_KHModel.js";

export const TaiLieu_KH = sequelize.define("TaiLieu_KH", {
    maTaiLieu: {  
        type: DataTypes.INTEGER,
        autoIncrement: true,
        primaryKey: true,
    },
    maDonDangKy: {  
        type: DataTypes.STRING,
        allowNull: false,
        references: {
            model: DonDangKyNhanHieu_KH,
            key: "maDonDangKy",
        },
    },
    tenTaiLieu: { 
        type: DataTypes.STRING,
        allowNull: true,
    },
    linkTaiLieu: {  
        type: DataTypes.TEXT('long'),
        allowNull: true,
    },
    trangThai: {  
        type: DataTypes.STRING,
        allowNull: true,
    },
    loaiBanNop: {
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
    daCongChung: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
    },
    
}, {
    timestamps: true,
    tableName: "TaiLieu_KH",
});

addAuditHooks(TaiLieu_KH);