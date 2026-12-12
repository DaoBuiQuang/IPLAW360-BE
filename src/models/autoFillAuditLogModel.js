import { DataTypes } from "sequelize";
import { sequelize } from "../config/db.js";
import { AutoFillImportBatch } from "./autoFillImportBatchModel.js";

export const AutoFillAuditLog = sequelize.define("AutoFillAuditLog", {
    id: {
        type: DataTypes.INTEGER,
        autoIncrement: true,
        primaryKey: true,
    },
    batchId: {
        type: DataTypes.INTEGER,
        allowNull: false,
        references: {
            model: AutoFillImportBatch,
            key: "id",
        },
    },
    revision: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 1,
    },
    action: {
        type: DataTypes.STRING(50),
        allowNull: false,
        comment: "UPLOAD_PARSED | ITEM_REVIEWED | SUBMITTED | REJECTED | REVISED | APPROVED_AND_APPLIED | APPLY_CONFLICT | APPLY_FAILED",
    },
    actorMaNhanSu: {
        type: DataTypes.STRING(50),
        allowNull: true,
    },
    actorRole: {
        type: DataTypes.STRING(30),
        allowNull: true,
    },
    detailJson: {
        type: DataTypes.JSON,
        allowNull: true,
    },
    createdAt: {
        type: DataTypes.DATE,
        allowNull: false,
        defaultValue: DataTypes.NOW,
    },
}, {
    timestamps: false,
    tableName: "AutoFillAuditLog",
});
