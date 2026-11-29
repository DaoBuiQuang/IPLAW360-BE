import { DataTypes } from "sequelize";
// import { sequelize } from "../../../config/db.js";
import { sequelize } from "../../config/db.js";
import { GCN_NH } from "../GCN_NHModel.js";
import { GiayUyQuyen } from "../GiayUyQuyenModel.js";

export const DonGiaHan_NH_VN = sequelize.define("DonGiaHan_NH_VN", {
    id: {
        type: DataTypes.INTEGER,
        autoIncrement: true,
        primaryKey: true,
    },
    idGCN_NH: {
        type: DataTypes.INTEGER,
        allowNull: false,
        references: {
            model: "gcn_nh",
            key: "id",
        },
    },
    soDon: {
        type: DataTypes.STRING,
        allowNull: true,
    },
    hanTraLoi: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    hanXuLy: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    ngayNopYCGiaHan: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    donGoc: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: true,
    },
    ngayKQThamDinh_DuKien: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    trangThaiThamDinh: {
        type: DataTypes.BOOLEAN,
        allowNull: true,
    },
    ngayKQThamDinh: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    ngayThongBaoTuChoiGiaHan: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    hanTraLoiTuChoiGiaHan: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    ngayTraLoiThongBaoTuChoiGiaHan: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    trangThaiTuChoiGiaHan: {
        type: DataTypes.BOOLEAN,
        allowNull: true,
        defaultValue: false,
    },
    ngayQuyetDinhTuChoiGiaHan: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    ngayQuyetDinhGiaHan_DuKien: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    ngayQuyetDinhGiaHan: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    ngayDangBa: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    isAutoImport: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false, // false = nhập tay, true = nhập máy
        comment: 'Phân biệt dữ liệu nhập tay hoặc nhập tự động'
    },
    maHoSoTTHC: {
        type: DataTypes.STRING(100),
        allowNull: true,
    },
    lanGiaHan: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 1,
    },
    phamViGiaHan: {
        type: DataTypes.STRING(30),
        allowNull: false,
        defaultValue: "TOAN_BO",
    },
    noiDungGiaHanMotPhan: {
        type: DataTypes.TEXT,
        allowNull: true,
    },
    trangThaiDuyet: {
        type: DataTypes.TINYINT,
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
    ngayHetHanCu: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    ngayHetHanMoi: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    hanGiaHanCu: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    hanGiaHanMoi: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    giayUyQuyenGoc: {
        type: DataTypes.BOOLEAN,
        allowNull: true,
    },
    maUyQuyen: {
        type: DataTypes.STRING,
        allowNull: true,
    },
    idGUQ: {
        type: DataTypes.INTEGER,
        allowNull: true,
        references: {
            model: GiayUyQuyen,
            key: "id",
        },
    },
    tuDongTuChoi: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
    },
    ghiChu: {
        type: DataTypes.TEXT,
        allowNull: true,
    },
    maNhanSuCapNhap: {
        type: DataTypes.STRING(100),
        allowNull: true,
    },
    duLieuToKhai: {
        type: DataTypes.JSON,
        allowNull: true,
    },
}, {
    timestamps: true,
    tableName: "DonGiaHan_NH_VN",
});
