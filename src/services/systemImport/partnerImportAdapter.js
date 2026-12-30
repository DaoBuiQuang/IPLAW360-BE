import { Sequelize } from "sequelize";
import { DoiTac } from "../../models/doiTacModel.js";
import { QuocGia } from "../../models/quocGiaModel.js";
import { AuditLog } from "../../models/auditLogModel.js";
import { fixMojibake } from "../../utils/fixEncoding.js";
import {
    computeCompanyNameSimilarity,
    normalizeCompanyName,
} from "../../utils/autoFillResolutionHelper.js";
import {
    buildQuocGiaLookup,
    cleanInt,
    cleanStr,
    computeEntityFieldDiffs,
    createSystemImportError,
    normalizeCodeKey,
    resolveQuocGiaCode,
    sanitizeSelectedOverwriteFields,
    toEpochSeconds,
    validateEmailList,
} from "./systemImportShared.js";

const PARTNER_FIELD_DEFS = [
    { key: "tenDoiTac", label: "Tên đối tác" },
    { key: "maQuocGia", label: "Quốc gia" },
    { key: "nguoiLienHe", label: "Người liên hệ" },
    { key: "diaChi", label: "Địa chỉ" },
    { key: "sdt", label: "Số điện thoại" },
    { key: "email", label: "Email" },
    { key: "moTa", label: "Mô tả" },
    { key: "ghiChu", label: "Ghi chú" },
];

const OVERWRITABLE_FIELDS = new Set(PARTNER_FIELD_DEFS.map((f) => f.key));
const REQUIRED_NON_NULL_FIELDS = new Set(["tenDoiTac", "maQuocGia"]);
const ALL_PAYLOAD_FIELDS = new Set(["maDoiTac", ...OVERWRITABLE_FIELDS]);

const formatPartnerCandidate = (row, score = null) => ({
    id: row.id,
    maDoiTac: row.maDoiTac,
    tenDoiTac: row.tenDoiTac,
    maQuocGia: row.maQuocGia,
    diaChi: row.diaChi || null,
    email: row.email || null,
    ...(score !== null ? { score } : {}),
});

const buildPartnerSnapshot = (row, extras = {}) => {
    if (!row) return Object.keys(extras).length > 0 ? { ...extras } : null;
    return {
        id: row.id,
        maDoiTac: row.maDoiTac,
        tenDoiTac: row.tenDoiTac,
        maQuocGia: row.maQuocGia,
        nguoiLienHe: row.nguoiLienHe || null,
        diaChi: row.diaChi || null,
        sdt: row.sdt || null,
        email: row.email || null,
        moTa: row.moTa || null,
        ghiChu: row.ghiChu || null,
        updatedAt: row.updatedAt || null,
        ...extras,
    };
};

const pickAllowedPayload = (rawPayload = {}) => {
    const out = {};
    for (const key of ALL_PAYLOAD_FIELDS) {
        if (Object.prototype.hasOwnProperty.call(rawPayload, key)) {
            out[key] = cleanStr(rawPayload[key]);
        }
    }
    return out;
};

export const partnerImportAdapter = {
    loaiDoiTuong: "DOI_TAC",
    loaiImportCode: "IMP-DT",
    nguonDuLieu: "SYSTEM_DOI_TAC",
    entityTableName: "DoiTac",
    entityCodeField: "maDoiTac",
    entityNameField: "tenDoiTac",
    allowedPayloadFields: ALL_PAYLOAD_FIELDS,
    overwritableFields: OVERWRITABLE_FIELDS,
    fieldDefs: PARTNER_FIELD_DEFS,

    extractCodeKey(payload = {}) {
        return normalizeCodeKey(payload?.maDoiTac);
    },

    buildContext: async ({ transaction = null } = {}) => {
        const [partners, countries] = await Promise.all([
            DoiTac.findAll({
                attributes: [
                    "id",
                    "maDoiTac",
                    "tenDoiTac",
                    "maQuocGia",
                    "nguoiLienHe",
                    "diaChi",
                    "sdt",
                    "email",
                    "moTa",
                    "ghiChu",
                    "updatedAt",
                ],
                raw: true,
                transaction,
            }),
            QuocGia.findAll({
                attributes: ["maQuocGia", "tenQuocGia"],
                raw: true,
                transaction,
            }),
        ]);

        const byId = new Map();
        const byCodeUpper = new Map();
        const byNormName = new Map();

        for (const raw of partners) {
            const row = {
                ...raw,
                tenDoiTac: raw.tenDoiTac != null ? fixMojibake(raw.tenDoiTac) : raw.tenDoiTac,
            };
            byId.set(Number(row.id), row);
            const codeKey = normalizeCodeKey(row.maDoiTac);
            if (codeKey) byCodeUpper.set(codeKey, row);
            const normName = normalizeCompanyName(row.tenDoiTac);
            if (normName) {
                if (!byNormName.has(normName)) byNormName.set(normName, []);
                byNormName.get(normName).push(row);
            }
        }

        const quocGiaLookup = buildQuocGiaLookup(countries);

        return {
            byId,
            byCodeUpper,
            byNormName,
            quocGiaLookup,
        };
    },

    evaluateItem({
        rawPayload = {},
        context,
        fileCodeCounts = new Map(),
        forcedTargetEntityId = null,
        selectedOverwriteFields = [],
        requestedAction = undefined,
    }) {
        const normalized = pickAllowedPayload(rawPayload);
        const errors = [];
        const notes = [];

        const maDoiTac = cleanStr(normalized.maDoiTac);
        const tenDoiTac = cleanStr(normalized.tenDoiTac);
        const rawQuocGia = cleanStr(normalized.maQuocGia);
        const resolvedOverwrite = sanitizeSelectedOverwriteFields(selectedOverwriteFields, OVERWRITABLE_FIELDS);

        normalized.maDoiTac = maDoiTac;
        normalized.tenDoiTac = tenDoiTac;

        if (!maDoiTac) errors.push("Thiếu mã đối tác (maDoiTac).");
        if (!tenDoiTac) errors.push("Thiếu tên đối tác (tenDoiTac).");

        if (!rawQuocGia) {
            errors.push("Thiếu quốc gia (maQuocGia).");
            normalized.maQuocGia = null;
        } else {
            const resolvedQG = resolveQuocGiaCode(rawQuocGia, context.quocGiaLookup);
            if (!resolvedQG) {
                errors.push(`Quốc gia "${rawQuocGia}" không tồn tại trong danh mục QuocGia.`);
                normalized.maQuocGia = rawQuocGia;
            } else {
                normalized.maQuocGia = resolvedQG;
                if (resolvedQG.toUpperCase() !== rawQuocGia.toUpperCase()) {
                    notes.push(`Đã chuẩn hóa quốc gia "${rawQuocGia}" → "${resolvedQG}".`);
                }
            }
        }

        if (normalized.email) {
            const emailCheck = validateEmailList(normalized.email);
            if (!emailCheck.valid) {
                errors.push(`Email không hợp lệ: ${emailCheck.invalidEmails.join(", ")}.`);
            } else {
                normalized.email = emailCheck.value;
            }
        }

        const codeKey = normalizeCodeKey(maDoiTac);
        const forcedId = cleanInt(forcedTargetEntityId);
        const forcedTarget = forcedId ? context.byId.get(forcedId) || null : null;

        if (forcedId && !forcedTarget) {
            errors.push(`Đối tác đích được chọn (ID ${forcedId}) không tồn tại.`);
        }

        if (errors.length > 0) {
            return {
                targetEntityId: forcedTarget?.id || null,
                targetEntityCode: forcedTarget?.maDoiTac || maDoiTac || null,
                matchStatus: "ROW_ERROR",
                trangThaiDoiSoat: "LOI",
                hanhDongDuKien: "BO_QUA",
                selectedForApply: false,
                expectedUpdatedAt: forcedTarget?.updatedAt || null,
                currentDbSnapshotJson: buildPartnerSnapshot(forcedTarget),
                diffJson: {
                    fields: [],
                    fillEmptyFields: [],
                    valueDiffFields: [],
                    hasChanges: false,
                    selectedOverwriteFields: resolvedOverwrite,
                },
                normalizedPayloadJson: normalized,
                loiChiTiet: errors.join(" "),
                luuYTraSoat: notes.length > 0 ? notes.join(" ") : null,
            };
        }

        // 1. Trùng mã nội bộ trong file
        if (codeKey && (fileCodeCounts.get(codeKey) || 0) > 1) {
            const existingByCode = context.byCodeUpper.get(codeKey) || null;
            return {
                targetEntityId: existingByCode?.id || null,
                targetEntityCode: existingByCode?.maDoiTac || maDoiTac,
                matchStatus: "MATCH_CONFLICT",
                trangThaiDoiSoat: "CAN_TRA_SOAT",
                hanhDongDuKien: "BO_QUA",
                selectedForApply: false,
                expectedUpdatedAt: existingByCode?.updatedAt || null,
                currentDbSnapshotJson: buildPartnerSnapshot(existingByCode, {
                    conflictReason: "DUPLICATE_IN_FILE",
                    candidates: existingByCode ? [formatPartnerCandidate(existingByCode, 100)] : [],
                }),
                diffJson: {
                    fields: [],
                    fillEmptyFields: [],
                    valueDiffFields: [],
                    hasChanges: false,
                    selectedOverwriteFields: resolvedOverwrite,
                },
                normalizedPayloadJson: normalized,
                loiChiTiet: null,
                luuYTraSoat: [
                    `Mã đối tác "${maDoiTac}" bị trùng ${fileCodeCounts.get(codeKey)} lần ngay trong tệp tải lên.`,
                    ...notes,
                ].join(" "),
            };
        }

        // 2. Nếu user chọn đối tác đích rõ ràng hoặc khớp mã trong DB
        const codeMatched = context.byCodeUpper.get(codeKey) || null;
        const matchedPartner = forcedTarget || codeMatched;
        if (matchedPartner) {
            const similarity = computeCompanyNameSimilarity(tenDoiTac, matchedPartner.tenDoiTac);
            if (!forcedTarget && similarity < 60) {
                return {
                    targetEntityId: matchedPartner.id,
                    targetEntityCode: matchedPartner.maDoiTac,
                    matchStatus: "MATCH_CONFLICT",
                    trangThaiDoiSoat: "CAN_TRA_SOAT",
                    hanhDongDuKien: "BO_QUA",
                    selectedForApply: false,
                    expectedUpdatedAt: matchedPartner.updatedAt || null,
                    currentDbSnapshotJson: buildPartnerSnapshot(matchedPartner, {
                        conflictReason: "CODE_MATCH_NAME_MISMATCH",
                        nameSimilarity: similarity,
                        candidates: [formatPartnerCandidate(matchedPartner, similarity)],
                    }),
                    diffJson: computeEntityFieldDiffs({
                        dbRecord: matchedPartner,
                        incomingPayload: normalized,
                        fieldDefs: PARTNER_FIELD_DEFS,
                        selectedOverwriteFields: resolvedOverwrite,
                    }),
                    normalizedPayloadJson: normalized,
                    loiChiTiet: null,
                    luuYTraSoat: [
                        `Trùng mã đối tác "${matchedPartner.maDoiTac}" nhưng tên khác xa (độ tương đồng ${similarity}%: DB "${matchedPartner.tenDoiTac}"). Vui lòng rà soát trước khi cập nhật.`,
                        ...notes,
                    ].join(" "),
                };
            }

            const diffJson = computeEntityFieldDiffs({
                dbRecord: matchedPartner,
                incomingPayload: normalized,
                fieldDefs: PARTNER_FIELD_DEFS,
                selectedOverwriteFields: resolvedOverwrite,
            });

            if (!diffJson.hasChanges) {
                return {
                    targetEntityId: matchedPartner.id,
                    targetEntityCode: matchedPartner.maDoiTac,
                    matchStatus: "MATCH_UNCHANGED",
                    trangThaiDoiSoat: "CHO_DUYET",
                    hanhDongDuKien: "BO_QUA",
                    selectedForApply: false,
                    expectedUpdatedAt: matchedPartner.updatedAt || null,
                    currentDbSnapshotJson: buildPartnerSnapshot(matchedPartner),
                    diffJson,
                    normalizedPayloadJson: normalized,
                    loiChiTiet: null,
                    luuYTraSoat: notes.length > 0 ? notes.join(" ") : "Dữ liệu trùng khớp hoàn toàn với hệ thống.",
                };
            }

            const defaultAction =
                requestedAction && requestedAction !== "CHUA_XAC_DINH" && requestedAction !== "TAO_MOI"
                    ? requestedAction
                    : "CAP_NHAT_BO_SUNG";
            return {
                targetEntityId: matchedPartner.id,
                targetEntityCode: matchedPartner.maDoiTac,
                matchStatus: "MATCH_EXACT",
                trangThaiDoiSoat: "CHO_DUYET",
                hanhDongDuKien: defaultAction,
                selectedForApply: defaultAction !== "BO_QUA",
                expectedUpdatedAt: matchedPartner.updatedAt || null,
                currentDbSnapshotJson: buildPartnerSnapshot(matchedPartner),
                diffJson,
                normalizedPayloadJson: normalized,
                loiChiTiet: null,
                luuYTraSoat: notes.length > 0 ? notes.join(" ") : null,
            };
        }

        // 3. Không khớp mã nhưng trùng tên chuẩn hóa với DoiTac đang có
        const normName = normalizeCompanyName(tenDoiTac);
        const nameCandidates = normName ? (context.byNormName.get(normName) || []) : [];
        if (nameCandidates.length > 0) {
            const topCandidates = nameCandidates.slice(0, 3).map((c) => formatPartnerCandidate(c, 100));
            return {
                targetEntityId: topCandidates[0].id,
                targetEntityCode: topCandidates[0].maDoiTac,
                matchStatus: "MATCH_CONFLICT",
                trangThaiDoiSoat: "CAN_TRA_SOAT",
                hanhDongDuKien: "BO_QUA",
                selectedForApply: false,
                expectedUpdatedAt: nameCandidates[0].updatedAt || null,
                currentDbSnapshotJson: buildPartnerSnapshot(nameCandidates[0], {
                    conflictReason: "NAME_MATCH_DIFFERENT_CODE",
                    candidates: topCandidates,
                }),
                diffJson: {
                    fields: [],
                    fillEmptyFields: [],
                    valueDiffFields: [],
                    hasChanges: false,
                    selectedOverwriteFields: resolvedOverwrite,
                },
                normalizedPayloadJson: normalized,
                loiChiTiet: null,
                luuYTraSoat: [
                    `Không khớp mã "${maDoiTac}" nhưng trùng tên với đối tác đã có: ${topCandidates.map((c) => `${c.maDoiTac} (${c.tenDoiTac})`).join(", ")}.`,
                    ...notes,
                ].join(" "),
            };
        }

        // 4. Thêm mới
        return {
            targetEntityId: null,
            targetEntityCode: maDoiTac,
            matchStatus: "MATCH_NEW",
            trangThaiDoiSoat: "CHO_DUYET",
            hanhDongDuKien: "TAO_MOI",
            selectedForApply: true,
            expectedUpdatedAt: null,
            currentDbSnapshotJson: null,
            diffJson: {
                fields: [],
                fillEmptyFields: [],
                valueDiffFields: [],
                hasChanges: true,
                selectedOverwriteFields: resolvedOverwrite,
            },
            normalizedPayloadJson: normalized,
            loiChiTiet: null,
            luuYTraSoat: notes.length > 0 ? notes.join(" ") : null,
        };
    },

    async applyItem({ item, payload, diffJson, actor, txState, transaction }) {
        const action = item.hanhDongDuKien;
        const maDoiTac = cleanStr(payload?.maDoiTac);
        const codeKey = normalizeCodeKey(maDoiTac);

        if (action === "TAO_MOI") {
            const tenDoiTac = cleanStr(payload?.tenDoiTac);
            const maQuocGia = cleanStr(payload?.maQuocGia);
            if (!maDoiTac || !tenDoiTac || !maQuocGia) {
                throw createSystemImportError(400, "Thiếu thông tin bắt buộc khi tạo mới đối tác (maDoiTac, tenDoiTac, maQuocGia).");
            }
            if (txState.createdCodes.has(codeKey)) {
                throw createSystemImportError(409, `Mã đối tác "${maDoiTac}" bị trùng trong cùng lô khi tạo mới.`, "APPLY_CONFLICT");
            }

            const existing = await DoiTac.findOne({
                where: Sequelize.where(
                    Sequelize.fn("LOWER", Sequelize.fn("TRIM", Sequelize.col("maDoiTac"))),
                    maDoiTac.toLowerCase()
                ),
                transaction,
                lock: transaction.LOCK.UPDATE,
            });
            if (existing) {
                throw createSystemImportError(
                    409,
                    `Mã đối tác "${maDoiTac}" đã tồn tại trên hệ thống (vừa được tạo bởi thao tác khác).`,
                    "APPLY_CONFLICT"
                );
            }

            const createData = {
                maDoiTac,
                tenDoiTac,
                maQuocGia,
                nguoiLienHe: cleanStr(payload?.nguoiLienHe),
                diaChi: cleanStr(payload?.diaChi),
                sdt: cleanStr(payload?.sdt),
                email: cleanStr(payload?.email),
                moTa: cleanStr(payload?.moTa),
                ghiChu: cleanStr(payload?.ghiChu),
                maNhanSuCapNhap: actor,
            };

            const created = await DoiTac.create(createData, { transaction });
            txState.createdCodes.add(codeKey);

            await AuditLog.create(
                {
                    tableName: "DoiTac",
                    recordId: String(created.id),
                    action: "CREATE",
                    oldData: null,
                    newData: created.toJSON(),
                    changedBy: actor,
                },
                { transaction }
            );

            return {
                action: "TAO_MOI",
                targetEntityId: created.id,
                targetEntityCode: created.maDoiTac,
                updatedFields: Object.keys(createData),
            };
        }

        if (action === "CAP_NHAT_BO_SUNG" || action === "GHI_DE_CO_CHON_LOC") {
            const targetId = cleanInt(item.targetEntityId);
            if (!targetId) {
                throw createSystemImportError(400, "Không xác định được đối tác đích để cập nhật.");
            }

            const existing = await DoiTac.findByPk(targetId, {
                transaction,
                lock: transaction.LOCK.UPDATE,
            });
            if (!existing) {
                throw createSystemImportError(409, `Đối tác đích (ID ${targetId}) không còn tồn tại trên hệ thống.`, "APPLY_CONFLICT");
            }

            const expectedSec = toEpochSeconds(item.expectedUpdatedAt);
            const actualSec = toEpochSeconds(existing.updatedAt);
            if (expectedSec !== null && actualSec !== null && expectedSec !== actualSec) {
                throw createSystemImportError(
                    409,
                    `Đối tác "${existing.maDoiTac}" đã bị chỉnh sửa sau khi đối chiếu. Vui lòng rà soát lại trước khi áp dụng.`,
                    "APPLY_CONFLICT"
                );
            }

            const oldData = existing.toJSON();
            const updateData = {};

            if (action === "CAP_NHAT_BO_SUNG") {
                for (const key of OVERWRITABLE_FIELDS) {
                    const incVal = cleanStr(payload?.[key]);
                    const curVal = cleanStr(existing.getDataValue(key));
                    if (incVal !== null && curVal === null) {
                        updateData[key] = incVal;
                    }
                }
            } else {
                const selectedFields = sanitizeSelectedOverwriteFields(
                    diffJson?.selectedOverwriteFields,
                    OVERWRITABLE_FIELDS
                );
                if (selectedFields.length === 0) {
                    throw createSystemImportError(
                        400,
                        "Chế độ Ghi đè có chọn lọc yêu cầu chọn ít nhất 1 trường dữ liệu."
                    );
                }
                for (const key of selectedFields) {
                    const incVal = cleanStr(payload?.[key]);
                    if (REQUIRED_NON_NULL_FIELDS.has(key) && !incVal) {
                        throw createSystemImportError(400, `Không được ghi rỗng trường bắt buộc "${key}".`);
                    }
                    if (incVal !== null) {
                        updateData[key] = incVal;
                    }
                }
            }

            if (Object.keys(updateData).length === 0) {
                return {
                    action: "BO_QUA",
                    targetEntityId: existing.id,
                    targetEntityCode: existing.maDoiTac,
                    updatedFields: [],
                };
            }

            updateData.maNhanSuCapNhap = actor;
            await existing.update(updateData, { transaction, hooks: false });

            await AuditLog.create(
                {
                    tableName: "DoiTac",
                    recordId: String(existing.id),
                    action: "UPDATE",
                    oldData,
                    newData: existing.toJSON(),
                    changedBy: actor,
                },
                { transaction }
            );

            return {
                action,
                targetEntityId: existing.id,
                targetEntityCode: existing.maDoiTac,
                updatedFields: Object.keys(updateData),
            };
        }

        return {
            action: "BO_QUA",
            targetEntityId: cleanInt(item.targetEntityId),
            targetEntityCode: cleanStr(item.targetEntityCode),
            updatedFields: [],
        };
    },
};
