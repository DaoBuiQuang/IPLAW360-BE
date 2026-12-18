import { DataTypes } from "sequelize";
import { sequelize } from "../config/db.js";
import { DeNghiThanhToan } from "./DeNghiThanhToanModel.js";
import { VuViec } from "./vuViecModel.js";

export const DeNghiThanhToan_VuViec = sequelize.define("DeNghiThanhToan_VuViec", {
    id: {
        type: DataTypes.INTEGER,
        primaryKey: true,
        autoIncrement: true,
    },
    idDeNghiThanhToan: {
        type: DataTypes.INTEGER,
        allowNull: false,
        references: {
            model: DeNghiThanhToan,
            key: "id",
        },
    },
    idVuViec: {
        type: DataTypes.INTEGER,
        allowNull: false,
        references: {
            model: VuViec,
            key: "id",
        },
    },
    soLuong: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 1,
        validate: {
            min: 1,
        },
        comment: 'Số lượng item',
    },
    clientsRef: {
        type: DataTypes.STRING,
        allowNull: true,
        comment: 'Your Ref riêng cho từng vụ việc',
    },
    isAutoImport: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
        comment: 'Phân biệt dữ liệu nhập tay hoặc nhập tự động'
    }
}, {
    timestamps: true,
    tableName: "DeNghiThanhToan_VuViec",
    // Nghiệp vụ thực tế có thể thu 1 VuViec thành nhiều đợt (nhiều Debit Note khác nhau),
    // nên chỉ khóa duy nhất theo cặp (idDeNghiThanhToan, idVuViec) thay vì khóa cứng idVuViec.
    indexes: [
        {
            unique: true,
            fields: ["idDeNghiThanhToan", "idVuViec"],
            name: "uq_dntt_vuviec_dn_vv",
        },
    ],
});
