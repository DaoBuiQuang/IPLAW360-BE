import { DataTypes } from "sequelize";
import { sequelize } from "../config/db.js";
import { AutoFillImportBatch } from "./autoFillImportBatchModel.js";

export const AutoFillImportItem = sequelize.define("AutoFillImportItem", {
    id: {
        type: DataTypes.INTEGER,
        autoIncrement: true,
        primaryKey: true,
    },
    idBatch: {
        type: DataTypes.INTEGER,
        allowNull: false,
        references: {
            model: AutoFillImportBatch,
            key: "id",
        },
    },
    dongSo: {
        type: DataTypes.INTEGER,
        allowNull: true,
    },
    soDon: {
        type: DataTypes.STRING(100),
        allowNull: true,
    },
    soBang: {
        type: DataTypes.STRING(100),
        allowNull: true,
    },
    soCongVan: {
        type: DataTypes.STRING(100),
        allowNull: true,
    },
    maHoSoTTHC: {
        type: DataTypes.STRING(100),
        allowNull: true,
    },
    maThamChieuToKhai: {
        type: DataTypes.STRING(150),
        allowNull: true,
    },
    maDonDangKyMatched: {
        type: DataTypes.STRING(255),
        allowNull: true,
    },
    idGCNMatched: {
        type: DataTypes.INTEGER,
        allowNull: true,
    },
    targetEntityId: {
        type: DataTypes.INTEGER,
        allowNull: true,
    },
    targetEntityCode: {
        type: DataTypes.STRING(100),
        allowNull: true,
    },
    hanhDongDuKien: {
        type: DataTypes.STRING(30),
        allowNull: false,
        defaultValue: "CHUA_XAC_DINH",
        comment: "TAO_MOI | CAP_NHAT_BO_SUNG | GHI_DE_CO_CHON_LOC | BO_QUA",
    },
    trangThaiDoiSoat: {
        type: DataTypes.STRING(30),
        allowNull: false,
        defaultValue: "CHO_DUYET",
        comment: "CHO_DUYET | CAN_TRA_SOAT | DA_DUYET | DA_AP_DUNG | TU_CHOI | LOI",
    },
    matchStatus: {
        type: DataTypes.STRING(30),
        allowNull: true,
        defaultValue: "CHUA_DOI_CHIEU",
        comment: "MATCH_EXACT | MATCH_NEW | MATCH_CONFLICT | ROW_ERROR | CHUA_DOI_CHIEU",
    },
    selectedForApply: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: true,
    },
    lyDoHieuChinh: {
        type: DataTypes.TEXT,
        allowNull: true,
    },
    expectedUpdatedAt: {
        type: DataTypes.DATE,
        allowNull: true,
    },
    currentDbSnapshotJson: {
        type: DataTypes.JSON,
        allowNull: true,
    },
    luuYTraSoat: {
        type: DataTypes.TEXT,
        allowNull: true,
    },
    rawExtractedJson: {
        type: DataTypes.JSON,
        allowNull: true,
    },
    normalizedPayloadJson: {
        type: DataTypes.JSON,
        allowNull: true,
    },
    diffJson: {
        type: DataTypes.JSON,
        allowNull: true,
    },
    loiChiTiet: {
        type: DataTypes.TEXT,
        allowNull: true,
    },
    appliedAt: {
        type: DataTypes.DATE,
        allowNull: true,
    },
    appliedBy: {
        type: DataTypes.STRING(100),
        allowNull: true,
    },
}, {
    timestamps: true,
    tableName: "AutoFillImportItem",
});
