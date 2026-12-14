import { DataTypes } from "sequelize";
import { sequelize } from "../config/db.js";
import { DonDangKy } from "./donDangKyModel.js";
import { SanPham_DichVu } from "./sanPham_DichVuModel.js";

export const DonDK_SPDV = sequelize.define("DonDK_SPDV", {
    maDonDangKy: {
        type: DataTypes.STRING,
        allowNull: false,
        references: {
            model: DonDangKy,
            key: "maDonDangKy",
        },
    },
    maSPDV: {
        type: DataTypes.STRING,
        allowNull: false,
        references: {
            model: SanPham_DichVu,
            key: "maSPDV",
        },
    },
    danhMucChiTietSPDV: {
        type: DataTypes.TEXT,
        allowNull: true,
    },
    danhMucSPDV_EN: {
        type: DataTypes.TEXT,
        allowNull: true,
    },
    soLuongSPDV: {
        type: DataTypes.INTEGER,
        allowNull: true,
        comment: "Số mặt hàng/dịch vụ khai theo nhóm (phục vụ đối soát phụ phí từ item thứ 7)",
    },
    isAutoImport: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false, // false = nhập tay, true = nhập máy
        comment: 'Phân biệt dữ liệu nhập tay hoặc nhập tự động'
    }
}, {
    timestamps: true,
    tableName: "DonDK_SPDV",
});
