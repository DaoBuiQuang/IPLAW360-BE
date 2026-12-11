import { DataTypes } from "sequelize";
import { sequelize } from "../config/db.js";

export const AutoFillImportBatch = sequelize.define("AutoFillImportBatch", {
    id: {
        type: DataTypes.INTEGER,
        autoIncrement: true,
        primaryKey: true,
    },
    maBatch: {
        type: DataTypes.STRING(64),
        allowNull: false,
        unique: true,
    },
    loaiImportCode: {
        type: DataTypes.STRING(20),
        allowNull: true,
        comment: "IMP-01 | IMP-02 | IMP-03 | IMP-04",
    },
    revision: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 1,
    },
    maQuocGia: {
        type: DataTypes.STRING(20),
        allowNull: false,
        defaultValue: "VN",
    },
    loaiDoiTuong: {
        type: DataTypes.STRING(40),
        allowNull: false,
        defaultValue: "NHAN_HIEU",
    },
    nguonDuLieu: {
        type: DataTypes.STRING(40),
        allowNull: false,
        comment: "TO_KHAI_EFILING | TO_KHAI_CU | CONG_BAO_A | CONG_BAO_B | CONG_VAN | EXCEL",
    },
    tenFileNguon: {
        type: DataTypes.STRING(500),
        allowNull: false,
    },
    duongDanFileNguon: {
        type: DataTypes.STRING(500),
        allowNull: true,
    },
    checksumSha256: {
        type: DataTypes.CHAR(64),
        allowNull: false,
    },
    soCongBao: {
        type: DataTypes.STRING(50),
        allowNull: true,
    },
    ngayCongBao: {
        type: DataTypes.DATEONLY,
        allowNull: true,
    },
    tongSoBanGhi: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 0,
    },
    soBanGhiHopLe: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 0,
    },
    soBanGhiCanTraSoat: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 0,
    },
    soBanGhiDaApDung: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 0,
    },
    soBanGhiLoi: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 0,
    },
    trangThaiBatch: {
        type: DataTypes.STRING(30),
        allowNull: false,
        defaultValue: "CHO_DOI_SOAT",
        comment: "MOI_TAO | CHO_DOI_SOAT | CHO_PHE_DUYET | BI_TU_CHOI | DA_AP_DUNG | AP_DUNG_MOT_PHAN | LOI | NHAP | CHO_DUYET | DA_AP_DUNG_MOT_PHAN | HOAN_TAT | HUY",
    },
    maNhanSuTao: {
        type: DataTypes.STRING(100),
        allowNull: true,
    },
    maNhanSuTrinh: {
        type: DataTypes.STRING(50),
        allowNull: true,
    },
    submittedAt: {
        type: DataTypes.DATE,
        allowNull: true,
    },
    snapshotLockedAt: {
        type: DataTypes.DATE,
        allowNull: true,
    },
    maNhanSuDuyet: {
        type: DataTypes.STRING(100),
        allowNull: true,
    },
    lyDoTuChoi: {
        type: DataTypes.TEXT,
        allowNull: true,
    },
    commitCode: {
        type: DataTypes.STRING(60),
        allowNull: true,
        unique: true,
    },
    headerValidationJson: {
        type: DataTypes.JSON,
        allowNull: true,
    },
    appliedAt: {
        type: DataTypes.DATE,
        allowNull: true,
    },
    ghiChu: {
        type: DataTypes.TEXT,
        allowNull: true,
    },
}, {
    timestamps: true,
    tableName: "AutoFillImportBatch",
});
