import { SystemSetting } from "../models/systemSettingModel.js";
import { AuditLog } from "../models/auditLogModel.js";

export const AUTOFILL_REQUIRE_APPROVAL_KEY = "AUTOFILL_REQUIRE_APPROVAL";
const DEFAULT_DESCRIPTION = "Bật/tắt bước phê duyệt trước khi nhập liệu AutoFill";
const CACHE_TTL_MS = 30 * 1000;

let approvalSettingCache = null;

export const invalidateAutoFillApprovalSettingCache = () => {
    approvalSettingCache = null;
};

export const parseApprovalSettingValue = (rawValue) => {
    let parsed = rawValue;
    if (typeof parsed === "string") {
        try {
            parsed = JSON.parse(parsed);
        } catch {
            console.warn(
                `[AutoFillSettings] Không thể parse JSON cho ${AUTOFILL_REQUIRE_APPROVAL_KEY}, áp dụng fail-closed (requireApproval=true).`
            );
            return true;
        }
    }

    if (typeof parsed === "boolean") {
        return parsed;
    }
    if (parsed && typeof parsed === "object" && typeof parsed.enabled === "boolean") {
        return parsed.enabled;
    }

    console.warn(
        `[AutoFillSettings] Giá trị ${AUTOFILL_REQUIRE_APPROVAL_KEY} không hợp lệ, áp dụng fail-closed (requireApproval=true).`
    );
    return true;
};

export const getAutoFillApprovalSetting = async ({ bypassCache = false } = {}) => {
    if (!bypassCache && approvalSettingCache && approvalSettingCache.expiresAt > Date.now()) {
        return { ...approvalSettingCache.value };
    }

    try {
        const row = await SystemSetting.findByPk(AUTOFILL_REQUIRE_APPROVAL_KEY);
        if (!row) {
            console.warn(
                `[AutoFillSettings] Không tìm thấy cấu hình ${AUTOFILL_REQUIRE_APPROVAL_KEY}, áp dụng fail-closed (requireApproval=true).`
            );
            return { requireApproval: true, updatedAt: null, updatedBy: null };
        }

        const value = {
            requireApproval: parseApprovalSettingValue(row.settingValue),
            updatedAt: row.updatedAt || null,
            updatedBy: row.updatedBy || null,
        };
        approvalSettingCache = {
            value,
            expiresAt: Date.now() + CACHE_TTL_MS,
        };
        return { ...value };
    } catch (error) {
        console.warn(
            `[AutoFillSettings] Lỗi đọc cấu hình ${AUTOFILL_REQUIRE_APPROVAL_KEY}, áp dụng fail-closed (requireApproval=true):`,
            error?.message || error
        );
        return { requireApproval: true, updatedAt: null, updatedBy: null };
    }
};

export const updateAutoFillApprovalSetting = async ({
    requireApproval,
    actorMaNhanSu = null,
    transaction = null,
} = {}) => {
    const nextEnabled = Boolean(requireApproval);
    const ownTx = !transaction ? await SystemSetting.sequelize.transaction() : null;
    const tx = transaction || ownTx;

    try {
        const existing = await SystemSetting.findByPk(AUTOFILL_REQUIRE_APPROVAL_KEY, {
            transaction: tx,
            lock: tx.LOCK.UPDATE,
        });
        const oldData = existing ? existing.toJSON() : null;

        let record;
        if (existing) {
            record = await existing.update(
                {
                    settingValue: { enabled: nextEnabled },
                    updatedBy: actorMaNhanSu || null,
                },
                { transaction: tx }
            );
        } else {
            record = await SystemSetting.create(
                {
                    settingKey: AUTOFILL_REQUIRE_APPROVAL_KEY,
                    settingValue: { enabled: nextEnabled },
                    description: DEFAULT_DESCRIPTION,
                    updatedBy: actorMaNhanSu || null,
                },
                { transaction: tx }
            );
        }

        await AuditLog.create(
            {
                tableName: "SystemSettings",
                recordId: AUTOFILL_REQUIRE_APPROVAL_KEY,
                action: "UPDATE",
                oldData,
                newData: record.toJSON(),
                changedBy: actorMaNhanSu || null,
            },
            { transaction: tx }
        );

        if (ownTx) {
            await ownTx.commit();
            invalidateAutoFillApprovalSettingCache();
        } else if (typeof transaction.afterCommit === "function") {
            transaction.afterCommit(() => {
                invalidateAutoFillApprovalSettingCache();
            });
        } else {
            invalidateAutoFillApprovalSettingCache();
        }

        return {
            requireApproval: nextEnabled,
            updatedAt: record.updatedAt || new Date(),
            updatedBy: record.updatedBy || null,
        };
    } catch (error) {
        if (ownTx && !ownTx.finished) {
            await ownTx.rollback();
        }
        throw error;
    }
};
