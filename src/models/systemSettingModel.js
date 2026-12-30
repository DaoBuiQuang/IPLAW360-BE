import { DataTypes } from "sequelize";
import { sequelize } from "../config/db.js";

export const SystemSetting = sequelize.define(
    "SystemSetting",
    {
        settingKey: {
            type: DataTypes.STRING(100),
            allowNull: false,
            primaryKey: true,
        },
        settingValue: {
            type: DataTypes.JSON,
            allowNull: false,
        },
        description: {
            type: DataTypes.STRING(255),
            allowNull: true,
        },
        updatedBy: {
            type: DataTypes.STRING(100),
            allowNull: true,
        },
    },
    {
        tableName: "SystemSettings",
        timestamps: true,
    }
);
