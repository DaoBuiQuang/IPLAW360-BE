import { DataTypes } from "sequelize";
import { sequelize } from "../config/db.js";
import { NhanSu } from "./nhanSuModel.js";

export const TraineeApprovalRequest = sequelize.define(
    "TraineeApprovalRequest",
    {
        id: {
            type: DataTypes.INTEGER,
            autoIncrement: true,
            primaryKey: true,
        },
        maNhanSu: {
            type: DataTypes.STRING(255),
            allowNull: false,
            references: {
                model: NhanSu,
                key: "maNhanSu",
            },
        },
        actionType: {
            type: DataTypes.ENUM("DELETE", "EXPORT"),
            allowNull: false,
        },
        moduleName: {
            type: DataTypes.STRING(100),
            allowNull: false,
        },
        targetId: {
            type: DataTypes.STRING(255),
            allowNull: true,
        },
        targetLabel: {
            type: DataTypes.STRING(500),
            allowNull: false,
        },
        requestPayload: {
            type: DataTypes.JSON,
            allowNull: true,
        },
        reason: {
            type: DataTypes.TEXT,
            allowNull: false,
        },
        status: {
            type: DataTypes.ENUM("PENDING", "APPROVED", "REJECTED", "EXECUTED", "EXPIRED"),
            allowNull: false,
            defaultValue: "PENDING",
        },
        reviewedBy: {
            type: DataTypes.STRING(255),
            allowNull: true,
            references: {
                model: NhanSu,
                key: "maNhanSu",
            },
            onDelete: "SET NULL",
        },
        reviewedAt: {
            type: DataTypes.DATE,
            allowNull: true,
        },
        reviewNote: {
            type: DataTypes.TEXT,
            allowNull: true,
        },
        expiresAt: {
            type: DataTypes.DATE,
            allowNull: true,
        },
        executedAt: {
            type: DataTypes.DATE,
            allowNull: true,
        },
    },
    {
        timestamps: true,
        tableName: "trainee_approval_requests",
    }
);
