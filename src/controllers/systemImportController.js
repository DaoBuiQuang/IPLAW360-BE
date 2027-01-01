import crypto from "crypto";
import fs from "fs";
import path from "path";
import dayjs from "dayjs";
import { Op, Sequelize } from "sequelize";
import { AutoFillImportBatch } from "../models/autoFillImportBatchModel.js";
import { AutoFillImportItem } from "../models/autoFillImportItemModel.js";
import { AutoFillAuditLog } from "../models/autoFillAuditLogModel.js";
import { AuditLog } from "../models/auditLogModel.js";
import { DoiTac } from "../models/doiTacModel.js";
import { NhanSu } from "../models/nhanSuModel.js";
import { NganhNghe } from "../models/nganhNgheModel.js";
import { QuocGia } from "../models/quocGiaModel.js";
import { UPLOAD_ROOT_DIR, saveBufferToCategory } from "../utils/fileStorageHelper.js";
import { getAutoFillApprovalSetting } from "../utils/autoFillSettingsHelper.js";
import {
    SYSTEM_IMPORT_OBJECT_TYPES,
    resolveSafeErrorResponse,
} from "./autoFillController.js";
import { parseSystemImportBuffer } from "../services/systemImport/systemImportFileParser.js";
import { partnerImportAdapter } from "../services/systemImport/partnerImportAdapter.js";
import { customerImportAdapter } from "../services/systemImport/customerImportAdapter.js";
import {
    ACTIVE_DUPLICATE_CHECKSUM_STATUSES,
    APPLIED_BATCH_STATUSES_BLOCK_DELETE,
    FINALIZED_BATCH_STATUSES,
    LOCKED_BATCH_STATUSES,
    VALID_HANH_DONG,
    VALID_ITEM_STATUS,
    buildQuocGiaLookup,
    chunkList,
    cleanInt,
    cleanStr,
    createSystemImportError,
    formatBatchStatusVi,
    parseBool,
    parseJsonSafe,
    resolveQuocGiaCode,
    sanitizeSelectedOverwriteFields,
    validateEmailList,
} from "../services/systemImport/systemImportShared.js";

/**
 * Registry mở rộng theo khối tháo-lắp:
 * Muốn thêm danh mục mới (NGANH_NGHE / QUOC_GIA / NHAN_SU...) chỉ cần đăng ký 1 adapter tại đây.
 */
export const SYSTEM_IMPORT_ADAPTERS = {
    DOI_TAC: partnerImportAdapter,
    KHACH_HANG: customerImportAdapter,
};

const SYSTEM_SPREADSHEET_EXTS = new Set(["xlsx", "xls", "csv"]);
const MAX_BULK_REVIEW_IDS = 1000;
const AUTOFILL_REDIRECT_MESSAGE =
    "Lô dữ liệu này thuộc module Import Nhãn hiệu. Vui lòng thao tác qua /api/autofill/*.";

const getAdapterForType = (loaiDoiTuong) => {
    const key = cleanStr(loaiDoiTuong)?.toUpperCase() || "";
    return SYSTEM_IMPORT_ADAPTERS[key] || null;
};

const isSystemImportBatch = (batch) =>
    SYSTEM_IMPORT_OBJECT_TYPES.includes(String(batch?.loaiDoiTuong || "").trim().toUpperCase());

const generateMaBatch = (adapter) =>
    `${adapter.loaiImportCode.replace("-", "")}_${dayjs().format("YYYYMMDD_HHmmss")}_${crypto
        .randomBytes(3)
        .toString("hex")
        .toUpperCase()}`;

const generateCommitCode = (batchId, adapter) =>
    `${adapter.loaiImportCode}-${dayjs().format("YYYYMMDD")}-${String(batchId).padStart(4, "0")}-${crypto
        .randomBytes(2)
        .toString("hex")
        .toUpperCase()}`;

const writeSystemAuditLog = async ({
    batchId,
    revision = 1,
    action,
    req,
    detailJson = null,
    transaction = null,
}) =>
    AutoFillAuditLog.create(
        {
            batchId,
            revision: revision || 1,
            action,
            actorMaNhanSu: req?.user?.maNhanSu || "SYSTEM",
            actorRole: req?.user?.role || null,
            detailJson,
        },
        { transaction }
    );

const cleanupSourceFileSafely = (duongDanFileNguon) => {
    const rel = cleanStr(duongDanFileNguon);
    if (!rel || /[\x00-\x1f\x7f]/.test(rel) || path.isAbsolute(rel)) return;
    const rootDir = path.resolve(UPLOAD_ROOT_DIR);
    const resolvedTarget = path.resolve(rootDir, rel);
    if (!resolvedTarget.startsWith(rootDir + path.sep)) return;
    try {
        if (fs.existsSync(resolvedTarget) && fs.statSync(resolvedTarget).isFile()) {
            fs.unlinkSync(resolvedTarget);
        }
    } catch (err) {
        console.warn("[SystemImport] Không thể xóa file nguồn:", err?.message || err);
    }
};

const formatBatchResponse = (batchInstance) => {
    const plain = typeof batchInstance?.toJSON === "function" ? batchInstance.toJSON() : { ...batchInstance };
    plain.ngayApDung = plain.appliedAt || null;
    return plain;
};

const recomputeBatchStats = async (batchId, { transaction = null } = {}) => {
    const batch = await AutoFillImportBatch.findByPk(batchId, { transaction });
    if (!batch) return null;

    const items = await AutoFillImportItem.findAll({
        where: { idBatch: batchId },
        attributes: ["trangThaiDoiSoat", "matchStatus"],
        raw: true,
        transaction,
    });

    const tongSoBanGhi = items.length;
    const soBanGhiCanTraSoat = items.filter(
        (i) => i.trangThaiDoiSoat === "CAN_TRA_SOAT" || i.matchStatus === "MATCH_CONFLICT"
    ).length;
    const soBanGhiDaApDung = items.filter((i) => i.trangThaiDoiSoat === "DA_AP_DUNG").length;
    const soBanGhiLoi = items.filter(
        (i) => i.trangThaiDoiSoat === "LOI" || i.matchStatus === "ROW_ERROR"
    ).length;
    const soBanGhiHopLe = items.filter(
        (i) => i.matchStatus !== "ROW_ERROR" && i.trangThaiDoiSoat !== "LOI"
    ).length;

    await batch.update(
        {
            tongSoBanGhi,
            soBanGhiHopLe,
            soBanGhiCanTraSoat,
            soBanGhiDaApDung,
            soBanGhiLoi,
        },
        { transaction }
    );

    return { tongSoBanGhi, soBanGhiHopLe, soBanGhiCanTraSoat, soBanGhiDaApDung, soBanGhiLoi };
};

const UNRESOLVED_REF_FIELDS = ["maDoiTac", "maNhanSu", "maNganhNghe", "maQuocGia"];
const RESOLVE_REF_MODES = new Set(["MAP_EXISTING", "CREATE_PARTNER", "CLEAR_FIELD"]);

const buildUnresolvedRefsSummary = (rows = []) => {
    const groupsByField = {
        maDoiTac: new Map(),
        maNhanSu: new Map(),
        maNganhNghe: new Map(),
        maQuocGia: new Map(),
    };

    for (const r of rows) {
        if (r.trangThaiDoiSoat === "DA_AP_DUNG" || r.trangThaiDoiSoat === "TU_CHOI") continue;
        const diff = parseJsonSafe(r.diffJson);
        const refs = diff?.unresolvedRefs;
        if (!refs || typeof refs !== "object") continue;

        const sampleCode = cleanStr(r.targetEntityCode);

        for (const field of UNRESOLVED_REF_FIELDS) {
            const entry = refs[field];
            const rawValue = cleanStr(entry?.raw);
            if (!rawValue) continue;
            const key = rawValue.toLowerCase();
            const fieldMap = groupsByField[field];
            if (!fieldMap.has(key)) {
                fieldMap.set(key, {
                    rawValue,
                    itemCount: 0,
                    sampleCodes: [],
                    candidates: Array.isArray(entry.candidates) ? entry.candidates : [],
                    blocking: Boolean(entry.blocking ?? field === "maDoiTac"),
                });
            }
            const group = fieldMap.get(key);
            group.itemCount += 1;
            if (sampleCode && group.sampleCodes.length < 5 && !group.sampleCodes.includes(sampleCode)) {
                group.sampleCodes.push(sampleCode);
            }
            if (group.candidates.length === 0 && Array.isArray(entry.candidates) && entry.candidates.length > 0) {
                group.candidates = entry.candidates;
            }
        }
    }

    const out = {};
    for (const field of UNRESOLVED_REF_FIELDS) {
        out[field] = [...groupsByField[field].values()].sort((a, b) => b.itemCount - a.itemCount);
    }
    return out;
};

const buildSummaryFromItems = (rows = []) => {
    const byMatchStatus = {};
    const byTrangThaiDoiSoat = {};
    let selectedForApplyCount = 0;

    for (const r of rows) {
        const ms = r.matchStatus || "CHUA_DOI_CHIEU";
        const ts = r.trangThaiDoiSoat || "CHO_DUYET";
        byMatchStatus[ms] = (byMatchStatus[ms] || 0) + 1;
        byTrangThaiDoiSoat[ts] = (byTrangThaiDoiSoat[ts] || 0) + 1;
        if (r.selectedForApply) selectedForApplyCount += 1;
    }

    return {
        total: rows.length,
        selectedForApplyCount,
        byMatchStatus,
        byTrangThaiDoiSoat,
        unresolvedRefsSummary: buildUnresolvedRefsSummary(rows),
    };
};

const buildFileCodeCounts = (payloadList = [], adapter) => {
    const counts = new Map();
    for (const payload of payloadList) {
        const codeKey = adapter.extractCodeKey(payload);
        if (!codeKey) continue;
        counts.set(codeKey, (counts.get(codeKey) || 0) + 1);
    }
    return counts;
};

const buildSiblingFileCodeCounts = async ({ batchId, adapter, currentItemId = null, currentPayload = null, transaction = null }) => {
    const where = { idBatch: batchId };
    if (currentItemId) where.id = { [Op.ne]: currentItemId };
    const siblings = await AutoFillImportItem.findAll({
        where,
        attributes: ["id", "normalizedPayloadJson"],
        raw: true,
        transaction,
    });
    const payloads = siblings.map((s) => parseJsonSafe(s.normalizedPayloadJson) || {});
    if (currentPayload) payloads.push(currentPayload);
    return buildFileCodeCounts(payloads, adapter);
};

const lockEditableSystemBatch = async (batchId, transaction) => {
    const batch = await AutoFillImportBatch.findByPk(batchId, {
        transaction,
        lock: transaction.LOCK.UPDATE,
    });
    if (!batch) {
        return { error: { status: 404, message: "Không tìm thấy lô nhập liệu này." } };
    }
    if (!isSystemImportBatch(batch)) {
        return { error: { status: 400, message: AUTOFILL_REDIRECT_MESSAGE } };
    }
    if (batch.snapshotLockedAt || LOCKED_BATCH_STATUSES.has(batch.trangThaiBatch)) {
        return {
            error: {
                status: 409,
                message: `Lô đang bị khóa (${formatBatchStatusVi(batch.trangThaiBatch)}), cần mở hiệu chỉnh lại trước khi sửa dữ liệu.`,
            },
        };
    }
    return { batch, adapter: getAdapterForType(batch.loaiDoiTuong) };
};

const parseValidBatchId = (rawParam) => {
    const rawId = String(rawParam ?? "").trim();
    const id = /^\d+$/.test(rawId) ? Number.parseInt(rawId, 10) : NaN;
    return Number.isSafeInteger(id) && id > 0 ? id : null;
};

const handleSafeError = (res, error, context) => {
    const safeErr = resolveSafeErrorResponse(error, `SystemImport:${context}`);
    const body = { message: safeErr.message };
    if (error?.code) body.code = error.code;
    return res.status(safeErr.status).json(body);
};

/**
 * POST /api/system-import/batches
 */
export const createSystemImportBatch = async (req, res) => {
    const t = await AutoFillImportBatch.sequelize.transaction();
    let savedFileFullPath = null;
    const cleanupUploaded = () => {
        if (savedFileFullPath && fs.existsSync(savedFileFullPath)) {
            try {
                fs.unlinkSync(savedFileFullPath);
            } catch {}
            savedFileFullPath = null;
        }
        if (req.file?.path && fs.existsSync(req.file.path)) {
            try {
                fs.unlinkSync(req.file.path);
            } catch {}
        }
    };

    try {
        const body = req.body || {};
        const loaiDoiTuong = cleanStr(body.loaiDoiTuong)?.toUpperCase() || "";
        const adapter = getAdapterForType(loaiDoiTuong);
        if (!adapter) {
            cleanupUploaded();
            await t.rollback();
            return res.status(400).json({
                message: `Loại đối tượng "${loaiDoiTuong || "(trống)"}" không hợp lệ. Chỉ chấp nhận: ${SYSTEM_IMPORT_OBJECT_TYPES.join(", ")}.`,
            });
        }

        if (!req.file) {
            await t.rollback();
            return res.status(400).json({ message: "Vui lòng đính kèm tệp Excel (.xlsx, .xls) hoặc CSV (.csv)." });
        }

        const buffer = req.file.buffer || fs.readFileSync(req.file.path);
        const origName = req.file.originalname || `import_${loaiDoiTuong}.xlsx`;
        const fileExt = path.extname(origName).toLowerCase().replace(/^\./, "");

        let saved;
        try {
            saved = saveBufferToCategory(buffer, {
                category: "autofill",
                mimeType: req.file.mimetype,
                originalName: origName,
                allowedExts: SYSTEM_SPREADSHEET_EXTS,
            });
            savedFileFullPath = saved.fullPath;
        } catch (err) {
            cleanupUploaded();
            await t.rollback();
            return res.status(400).json({ message: err.message });
        }

        const parsed = parseSystemImportBuffer(buffer, {
            loaiDoiTuong,
            originalName: origName,
            sheetName: body.sheetName || null,
        });

        if (!parsed.headerValidationJson.valid) {
            cleanupUploaded();
            await t.rollback();
            return res.status(400).json({
                message: `Tệp thiếu cột bắt buộc: ${parsed.headerValidationJson.missingRequiredColumns.join(", ")}.`,
                headerValidationJson: parsed.headerValidationJson,
            });
        }

        if (parsed.rows.length === 0) {
            cleanupUploaded();
            await t.rollback();
            return res.status(400).json({ message: "Tệp không có dòng dữ liệu nào để nhập." });
        }

        const checksumSha256 = parsed.checksumSha256;
        const forceReimport = parseBool(body.forceReimport, false);

        if (!forceReimport) {
            const existingBatch = await AutoFillImportBatch.findOne({
                where: {
                    loaiDoiTuong,
                    checksumSha256,
                    trangThaiBatch: { [Op.in]: ACTIVE_DUPLICATE_CHECKSUM_STATUSES },
                },
                transaction: t,
            });
            if (existingBatch) {
                cleanupUploaded();
                await t.rollback();
                return res.status(409).json({
                    message: `Tệp dữ liệu này đã được nhập trước đó ở lô "${existingBatch.maBatch}" (trạng thái: ${formatBatchStatusVi(existingBatch.trangThaiBatch)}).`,
                    existingBatch: {
                        id: existingBatch.id,
                        maBatch: existingBatch.maBatch,
                        loaiDoiTuong: existingBatch.loaiDoiTuong,
                        trangThaiBatch: existingBatch.trangThaiBatch,
                        commitCode: existingBatch.commitCode || null,
                    },
                });
            }
        }

        const batch = await AutoFillImportBatch.create(
            {
                maBatch: generateMaBatch(adapter),
                loaiImportCode: adapter.loaiImportCode,
                revision: 1,
                maQuocGia: "VN",
                loaiDoiTuong,
                nguonDuLieu: adapter.nguonDuLieu,
                tenFileNguon: origName,
                duongDanFileNguon: saved.relativePath,
                checksumSha256,
                trangThaiBatch: "CHO_DOI_SOAT",
                maNhanSuTao: req.user?.maNhanSu || null,
                ghiChu: cleanStr(body.ghiChu),
                headerValidationJson: parsed.headerValidationJson,
            },
            { transaction: t }
        );

        const context = await adapter.buildContext({ transaction: t });
        const fileCodeCounts = buildFileCodeCounts(
            parsed.rows.map((r) => r.normalizedPayloadJson),
            adapter
        );

        const itemsToCreate = [];
        for (const row of parsed.rows) {
            const evalRes = await adapter.evaluateItem({
                rawPayload: row.normalizedPayloadJson,
                context,
                fileCodeCounts,
                transaction: t,
            });

            itemsToCreate.push({
                idBatch: batch.id,
                dongSo: row.dongSo,
                targetEntityId: evalRes.targetEntityId,
                targetEntityCode: evalRes.targetEntityCode,
                hanhDongDuKien: evalRes.hanhDongDuKien,
                trangThaiDoiSoat: evalRes.trangThaiDoiSoat,
                matchStatus: evalRes.matchStatus,
                selectedForApply: evalRes.selectedForApply,
                expectedUpdatedAt: evalRes.expectedUpdatedAt,
                currentDbSnapshotJson: evalRes.currentDbSnapshotJson,
                rawExtractedJson: row.rawExtractedJson,
                normalizedPayloadJson: evalRes.normalizedPayloadJson,
                diffJson: evalRes.diffJson,
                loiChiTiet: evalRes.loiChiTiet,
                luuYTraSoat: evalRes.luuYTraSoat,
            });
        }

        for (const chunk of chunkList(itemsToCreate, 200)) {
            await AutoFillImportItem.bulkCreate(chunk, { transaction: t });
        }

        const stats = await recomputeBatchStats(batch.id, { transaction: t });
        await writeSystemAuditLog({
            batchId: batch.id,
            revision: 1,
            action: "UPLOAD_PARSED",
            req,
            detailJson: {
                loaiDoiTuong,
                loaiImportCode: adapter.loaiImportCode,
                tenFileNguon: origName,
                sheetName: parsed.sheetName,
                checksumSha256,
                stats,
                headerValidationJson: parsed.headerValidationJson,
            },
            transaction: t,
        });

        await t.commit();
        if (req.file?.path && fs.existsSync(req.file.path)) {
            try {
                fs.unlinkSync(req.file.path);
            } catch {}
        }

        const refreshed = await AutoFillImportBatch.findByPk(batch.id);
        return res.status(201).json({
            message: "Đã tiếp nhận và đối chiếu lô dữ liệu thành công.",
            data: {
                ...formatBatchResponse(refreshed),
                stats,
            },
        });
    } catch (error) {
        cleanupUploaded();
        if (t && !t.finished) await t.rollback();
        return handleSafeError(res, error, "createSystemImportBatch");
    }
};

/**
 * GET /api/system-import/batches
 */
export const getSystemImportBatches = async (req, res) => {
    try {
        const { loaiDoiTuong, trangThaiBatch, searchText, pageIndex = 1, pageSize = 20 } = req.query || {};
        const page = Math.max(1, parseInt(pageIndex, 10) || 1);
        const size = Math.min(Math.max(1, parseInt(pageSize, 10) || 20), 100);
        const offset = (page - 1) * size;

        const where = {};
        if (cleanStr(loaiDoiTuong)) {
            const requestedType = cleanStr(loaiDoiTuong).toUpperCase();
            if (!SYSTEM_IMPORT_OBJECT_TYPES.includes(requestedType)) {
                return res.status(400).json({
                    message: `Loại đối tượng "${requestedType}" không thuộc module Import Hệ thống. Chỉ chấp nhận: ${SYSTEM_IMPORT_OBJECT_TYPES.join(", ")}.`,
                });
            }
            where.loaiDoiTuong = requestedType;
        } else {
            where.loaiDoiTuong = { [Op.in]: SYSTEM_IMPORT_OBJECT_TYPES };
        }

        if (cleanStr(trangThaiBatch)) where.trangThaiBatch = cleanStr(trangThaiBatch).toUpperCase();
        if (cleanStr(searchText)) {
            const q = cleanStr(searchText);
            where[Op.or] = [
                { maBatch: { [Op.like]: `%${q}%` } },
                { tenFileNguon: { [Op.like]: `%${q}%` } },
                { commitCode: { [Op.like]: `%${q}%` } },
            ];
        }

        const { count: totalItems, rows } = await AutoFillImportBatch.findAndCountAll({
            where,
            order: [["createdAt", "DESC"], ["id", "DESC"]],
            limit: size,
            offset,
        });

        return res.status(200).json({
            data: rows.map(formatBatchResponse),
            pagination: {
                totalItems,
                totalPages: Math.ceil(totalItems / size),
                pageIndex: page,
                pageSize: size,
            },
        });
    } catch (error) {
        return handleSafeError(res, error, "getSystemImportBatches");
    }
};

/**
 * GET /api/system-import/batches/:id
 */
export const getSystemImportBatchDetail = async (req, res) => {
    try {
        const batchId = parseValidBatchId(req.params?.id);
        if (!batchId) {
            return res.status(400).json({ message: "Mã lô nhập liệu không hợp lệ." });
        }

        const batch = await AutoFillImportBatch.findByPk(batchId);
        if (!batch) {
            return res.status(404).json({ message: "Không tìm thấy lô nhập liệu này." });
        }
        if (!isSystemImportBatch(batch)) {
            return res.status(400).json({ message: AUTOFILL_REDIRECT_MESSAGE });
        }

        const {
            trangThaiDoiSoat,
            matchStatus,
            searchText,
            pageIndex = 1,
            pageSize = 50,
        } = req.query || {};
        const page = Math.max(1, parseInt(pageIndex, 10) || 1);
        const size = Math.min(Math.max(1, parseInt(pageSize, 10) || 50), 500);
        const offset = (page - 1) * size;

        const itemWhere = { idBatch: batch.id };
        if (cleanStr(trangThaiDoiSoat)) {
            itemWhere.trangThaiDoiSoat = cleanStr(trangThaiDoiSoat).toUpperCase();
        }
        if (cleanStr(matchStatus)) {
            itemWhere.matchStatus = cleanStr(matchStatus).toUpperCase();
        }
        if (cleanStr(searchText)) {
            const q = cleanStr(searchText);
            itemWhere[Op.or] = [
                { targetEntityCode: { [Op.like]: `%${q}%` } },
                { luuYTraSoat: { [Op.like]: `%${q}%` } },
                { loiChiTiet: { [Op.like]: `%${q}%` } },
            ];
        }

        const [{ count: totalItems, rows: items }, allForSummary] = await Promise.all([
            AutoFillImportItem.findAndCountAll({
                where: itemWhere,
                order: [["dongSo", "ASC"], ["id", "ASC"]],
                limit: size,
                offset,
            }),
            AutoFillImportItem.findAll({
                where: { idBatch: batch.id },
                attributes: ["matchStatus", "trangThaiDoiSoat", "selectedForApply", "targetEntityCode", "diffJson"],
                raw: true,
            }),
        ]);

        return res.status(200).json({
            ...formatBatchResponse(batch),
            summary: buildSummaryFromItems(allForSummary),
            items,
            pagination: {
                totalItems,
                totalPages: Math.ceil(totalItems / size),
                pageIndex: page,
                pageSize: size,
            },
        });
    } catch (error) {
        return handleSafeError(res, error, "getSystemImportBatchDetail");
    }
};

/**
 * PUT /api/system-import/items/:id/review
 */
export const reviewSystemImportItem = async (req, res) => {
    const t = await AutoFillImportItem.sequelize.transaction();
    try {
        const itemId = parseValidBatchId(req.params?.id);
        if (!itemId) {
            await t.rollback();
            return res.status(400).json({ message: "Mã dòng dữ liệu không hợp lệ." });
        }

        const item = await AutoFillImportItem.findByPk(itemId, { transaction: t });
        if (!item) {
            await t.rollback();
            return res.status(404).json({ message: "Không tìm thấy dòng dữ liệu này." });
        }

        const lockRes = await lockEditableSystemBatch(item.idBatch, t);
        if (lockRes.error) {
            await t.rollback();
            return res.status(lockRes.error.status).json({ message: lockRes.error.message });
        }
        const { batch, adapter } = lockRes;

        if (item.trangThaiDoiSoat === "DA_AP_DUNG") {
            await t.rollback();
            return res.status(400).json({ message: "Dòng dữ liệu này đã được áp dụng, không thể chỉnh sửa." });
        }

        const body = req.body || {};
        const {
            normalizedPayloadJson,
            hanhDongDuKien,
            trangThaiDoiSoat,
            selectedForApply,
            selectedOverwriteFields,
            lyDoHieuChinh,
            luuYTraSoat,
            targetEntityId,
        } = body;

        if (hanhDongDuKien !== undefined && !VALID_HANH_DONG.has(hanhDongDuKien)) {
            await t.rollback();
            return res.status(400).json({ message: "Hướng xử lý được chọn không hợp lệ." });
        }
        if (
            trangThaiDoiSoat !== undefined &&
            (!VALID_ITEM_STATUS.has(trangThaiDoiSoat) || trangThaiDoiSoat === "DA_AP_DUNG")
        ) {
            await t.rollback();
            return res.status(400).json({ message: "Trạng thái rà soát được chọn không hợp lệ." });
        }

        const currentPayload = parseJsonSafe(item.normalizedPayloadJson) || {};
        let nextPayload = { ...currentPayload };
        if (normalizedPayloadJson !== undefined) {
            if (
                !normalizedPayloadJson ||
                typeof normalizedPayloadJson !== "object" ||
                Array.isArray(normalizedPayloadJson)
            ) {
                await t.rollback();
                return res.status(400).json({ message: "normalizedPayloadJson không hợp lệ." });
            }
            for (const key of adapter.allowedPayloadFields) {
                if (Object.prototype.hasOwnProperty.call(normalizedPayloadJson, key)) {
                    nextPayload[key] = normalizedPayloadJson[key];
                }
            }
        }

        const currentDiff = parseJsonSafe(item.diffJson) || {};
        const prevUnresolved =
            currentDiff.unresolvedRefs && typeof currentDiff.unresolvedRefs === "object"
                ? { ...currentDiff.unresolvedRefs }
                : {};
        if (normalizedPayloadJson && typeof normalizedPayloadJson === "object") {
            for (const key of Object.keys(normalizedPayloadJson)) {
                delete prevUnresolved[key];
            }
        }
        const nextOverwrite =
            selectedOverwriteFields !== undefined
                ? sanitizeSelectedOverwriteFields(selectedOverwriteFields, adapter.overwritableFields)
                : sanitizeSelectedOverwriteFields(currentDiff.selectedOverwriteFields, adapter.overwritableFields);

        const nextAction = hanhDongDuKien !== undefined ? hanhDongDuKien : item.hanhDongDuKien;
        if (nextAction === "GHI_DE_CO_CHON_LOC" && nextOverwrite.length === 0) {
            await t.rollback();
            return res.status(400).json({
                message: "Chế độ Ghi đè có chọn lọc yêu cầu chọn ít nhất 1 trường trong selectedOverwriteFields.",
            });
        }

        const forcedTargetId =
            targetEntityId !== undefined ? cleanInt(targetEntityId) : null;
        const shouldReeval =
            normalizedPayloadJson !== undefined ||
            targetEntityId !== undefined ||
            selectedOverwriteFields !== undefined;

        if (shouldReeval) {
            const context = await adapter.buildContext({ transaction: t });
            const fileCodeCounts = await buildSiblingFileCodeCounts({
                batchId: batch.id,
                adapter,
                currentItemId: item.id,
                currentPayload: nextPayload,
                transaction: t,
            });
            const evalRes = await adapter.evaluateItem({
                rawPayload: nextPayload,
                context,
                fileCodeCounts,
                forcedTargetEntityId: forcedTargetId ?? (targetEntityId === undefined ? item.targetEntityId : null),
                selectedOverwriteFields: nextOverwrite,
                requestedAction: hanhDongDuKien,
                existingUnresolvedRefs: prevUnresolved,
                transaction: t,
            });

            item.targetEntityId = evalRes.targetEntityId;
            item.targetEntityCode = evalRes.targetEntityCode;
            item.matchStatus = evalRes.matchStatus;
            item.expectedUpdatedAt = evalRes.expectedUpdatedAt;
            item.currentDbSnapshotJson = evalRes.currentDbSnapshotJson;
            item.normalizedPayloadJson = evalRes.normalizedPayloadJson;
            item.diffJson = { ...evalRes.diffJson, selectedOverwriteFields: nextOverwrite };
            item.loiChiTiet = evalRes.loiChiTiet;
            item.luuYTraSoat = luuYTraSoat !== undefined ? cleanStr(luuYTraSoat) : evalRes.luuYTraSoat;

            if (hanhDongDuKien !== undefined) {
                item.hanhDongDuKien = hanhDongDuKien;
            } else {
                item.hanhDongDuKien = evalRes.hanhDongDuKien;
            }
            if (selectedForApply !== undefined) {
                item.selectedForApply = evalRes.matchStatus === "ROW_ERROR" ? false : parseBool(selectedForApply, true);
            } else {
                item.selectedForApply = evalRes.selectedForApply;
            }
            if (trangThaiDoiSoat !== undefined) {
                item.trangThaiDoiSoat = trangThaiDoiSoat;
            } else {
                item.trangThaiDoiSoat = evalRes.trangThaiDoiSoat;
            }
            if (evalRes.matchStatus === "ROW_ERROR") {
                item.selectedForApply = false;
                if (trangThaiDoiSoat !== "TU_CHOI") item.trangThaiDoiSoat = "LOI";
            }
        } else {
            if (hanhDongDuKien !== undefined) item.hanhDongDuKien = hanhDongDuKien;
            if (selectedForApply !== undefined) {
                item.selectedForApply = item.matchStatus === "ROW_ERROR" ? false : parseBool(selectedForApply, true);
            }
            if (trangThaiDoiSoat !== undefined) item.trangThaiDoiSoat = trangThaiDoiSoat;
            if (luuYTraSoat !== undefined) item.luuYTraSoat = cleanStr(luuYTraSoat);
        }

        if (lyDoHieuChinh !== undefined) {
            item.lyDoHieuChinh = cleanStr(lyDoHieuChinh);
        }

        await item.save({ transaction: t });
        await recomputeBatchStats(batch.id, { transaction: t });

        await writeSystemAuditLog({
            batchId: batch.id,
            revision: batch.revision || 1,
            action: "ITEM_REVIEWED",
            req,
            detailJson: {
                itemId: item.id,
                dongSo: item.dongSo,
                targetEntityCode: item.targetEntityCode,
                hanhDongDuKien: item.hanhDongDuKien,
                selectedForApply: item.selectedForApply,
                matchStatus: item.matchStatus,
                lyDoHieuChinh: item.lyDoHieuChinh,
            },
            transaction: t,
        });

        await t.commit();
        return res.status(200).json({ message: "Đã lưu thông tin hiệu chỉnh.", data: item });
    } catch (error) {
        if (t && !t.finished) await t.rollback();
        return handleSafeError(res, error, "reviewSystemImportItem");
    }
};

/**
 * PUT /api/system-import/batches/:id/items/bulk-review
 */
export const bulkReviewSystemImportItems = async (req, res) => {
    const t = await AutoFillImportBatch.sequelize.transaction();
    try {
        const batchId = parseValidBatchId(req.params?.id);
        if (!batchId) {
            await t.rollback();
            return res.status(400).json({ message: "Mã lô nhập liệu không hợp lệ." });
        }

        const lockRes = await lockEditableSystemBatch(batchId, t);
        if (lockRes.error) {
            await t.rollback();
            return res.status(lockRes.error.status).json({ message: lockRes.error.message });
        }
        const { batch, adapter } = lockRes;

        const {
            itemIds,
            hanhDongDuKien,
            trangThaiDoiSoat,
            selectedForApply,
            selectedOverwriteFields,
            lyDoHieuChinh,
        } = req.body || {};

        if (!Array.isArray(itemIds) || itemIds.length === 0) {
            await t.rollback();
            return res.status(400).json({ message: "Vui lòng truyền danh sách itemIds cần cập nhật." });
        }

        const cleanIds = [...new Set(itemIds.map(cleanInt).filter(Boolean))];
        if (cleanIds.length === 0) {
            await t.rollback();
            return res.status(400).json({ message: "Danh sách itemIds không hợp lệ." });
        }
        if (cleanIds.length > MAX_BULK_REVIEW_IDS) {
            await t.rollback();
            return res.status(400).json({
                message: `Chỉ được cập nhật tối đa ${MAX_BULK_REVIEW_IDS.toLocaleString("vi-VN")} dòng mỗi lần.`,
            });
        }

        if (hanhDongDuKien !== undefined && !VALID_HANH_DONG.has(hanhDongDuKien)) {
            await t.rollback();
            return res.status(400).json({ message: "Hướng xử lý được chọn không hợp lệ." });
        }
        if (
            trangThaiDoiSoat !== undefined &&
            (!VALID_ITEM_STATUS.has(trangThaiDoiSoat) || trangThaiDoiSoat === "DA_AP_DUNG")
        ) {
            await t.rollback();
            return res.status(400).json({ message: "Trạng thái rà soát được chọn không hợp lệ." });
        }

        const sanitizedOverwrite =
            selectedOverwriteFields !== undefined
                ? sanitizeSelectedOverwriteFields(selectedOverwriteFields, adapter.overwritableFields)
                : undefined;

        if (hanhDongDuKien === "GHI_DE_CO_CHON_LOC" && (!sanitizedOverwrite || sanitizedOverwrite.length === 0)) {
            await t.rollback();
            return res.status(400).json({
                message: "Chế độ Ghi đè có chọn lọc yêu cầu chọn ít nhất 1 trường trong selectedOverwriteFields.",
            });
        }

        const rows = await AutoFillImportItem.findAll({
            where: {
                idBatch: batch.id,
                id: { [Op.in]: cleanIds },
                trangThaiDoiSoat: { [Op.ne]: "DA_AP_DUNG" },
            },
            transaction: t,
        });

        let updatedCount = 0;
        for (const row of rows) {
            if (hanhDongDuKien !== undefined) row.hanhDongDuKien = hanhDongDuKien;
            if (trangThaiDoiSoat !== undefined) row.trangThaiDoiSoat = trangThaiDoiSoat;
            if (selectedForApply !== undefined) {
                row.selectedForApply = row.matchStatus === "ROW_ERROR" ? false : parseBool(selectedForApply, true);
            }
            if (lyDoHieuChinh !== undefined) row.lyDoHieuChinh = cleanStr(lyDoHieuChinh);
            if (sanitizedOverwrite !== undefined) {
                const diff = parseJsonSafe(row.diffJson) || {};
                row.diffJson = { ...diff, selectedOverwriteFields: sanitizedOverwrite };
            }
            await row.save({ transaction: t });
            updatedCount += 1;
        }

        const stats = await recomputeBatchStats(batch.id, { transaction: t });
        await writeSystemAuditLog({
            batchId: batch.id,
            revision: batch.revision || 1,
            action: "BULK_ITEM_REVIEWED",
            req,
            detailJson: {
                requestedCount: cleanIds.length,
                updatedCount,
                hanhDongDuKien,
                trangThaiDoiSoat,
                selectedForApply,
                selectedOverwriteFields: sanitizedOverwrite,
            },
            transaction: t,
        });

        await t.commit();
        const refreshed = await AutoFillImportBatch.findByPk(batch.id);
        return res.status(200).json({
            message: `Đã cập nhật hàng loạt ${updatedCount} dòng dữ liệu.`,
            updatedCount,
            stats,
            batch: formatBatchResponse(refreshed),
        });
    } catch (error) {
        if (t && !t.finished) await t.rollback();
        return handleSafeError(res, error, "bulkReviewSystemImportItems");
    }
};

/**
 * POST /api/system-import/batches/:id/submit
 */
export const submitSystemImportBatch = async (req, res) => {
    try {
        const { requireApproval } = await getAutoFillApprovalSetting({ bypassCache: true });
        if (!requireApproval) {
            return res.status(409).json({
                message: "Chế độ phê duyệt đang tạm tắt. Vui lòng thực hiện nhập liệu trực tiếp.",
                code: "APPROVAL_DISABLED",
            });
        }
    } catch (error) {
        return handleSafeError(res, error, "submitSystemImportBatch:settings");
    }

    const t = await AutoFillImportBatch.sequelize.transaction();
    try {
        const batchId = parseValidBatchId(req.params?.id);
        if (!batchId) {
            await t.rollback();
            return res.status(400).json({ message: "Mã lô nhập liệu không hợp lệ." });
        }

        const batch = await AutoFillImportBatch.findByPk(batchId, {
            transaction: t,
            lock: t.LOCK.UPDATE,
        });
        if (!batch) {
            await t.rollback();
            return res.status(404).json({ message: "Không tìm thấy lô nhập liệu này." });
        }
        if (!isSystemImportBatch(batch)) {
            await t.rollback();
            return res.status(400).json({ message: AUTOFILL_REDIRECT_MESSAGE });
        }
        if (FINALIZED_BATCH_STATUSES.has(batch.trangThaiBatch)) {
            await t.rollback();
            return res.status(409).json({ message: "Lô này đã cập nhật hoàn tất vào hệ thống, không thể trình duyệt lại." });
        }
        if (batch.trangThaiBatch === "CHO_PHE_DUYET") {
            await t.rollback();
            return res.status(409).json({ message: "Lô này đang chờ Quản lý phê duyệt." });
        }

        const adapter = getAdapterForType(batch.loaiDoiTuong);
        const items = await AutoFillImportItem.findAll({
            where: { idBatch: batch.id },
            order: [["dongSo", "ASC"], ["id", "ASC"]],
            transaction: t,
        });

        const selectedItems = items.filter(
            (i) => i.selectedForApply && i.hanhDongDuKien !== "BO_QUA" && i.trangThaiDoiSoat !== "TU_CHOI"
        );
        if (selectedItems.length === 0) {
            await t.rollback();
            return res.status(400).json({ message: "Chưa có dòng hợp lệ nào được chọn để trình phê duyệt." });
        }

        const blockingItems = selectedItems.filter(
            (i) =>
                i.matchStatus === "ROW_ERROR" ||
                i.matchStatus === "MATCH_CONFLICT" ||
                i.trangThaiDoiSoat === "LOI" ||
                i.trangThaiDoiSoat === "CAN_TRA_SOAT" ||
                i.hanhDongDuKien === "CHUA_XAC_DINH"
        );
        if (blockingItems.length > 0) {
            await t.rollback();
            return res.status(400).json({
                message: `Vẫn còn ${blockingItems.length} dòng đang chọn bị lỗi dữ liệu hoặc xung đột chưa xử lý.`,
                blockingItems: blockingItems.slice(0, 20).map((i) => ({
                    id: i.id,
                    dongSo: i.dongSo,
                    targetEntityCode: i.targetEntityCode,
                    matchStatus: i.matchStatus,
                    trangThaiDoiSoat: i.trangThaiDoiSoat,
                    luuYTraSoat: i.luuYTraSoat,
                    loiChiTiet: i.loiChiTiet,
                })),
            });
        }

        const missingOverwrite = selectedItems.filter((i) => {
            if (i.hanhDongDuKien !== "GHI_DE_CO_CHON_LOC") return false;
            const diff = parseJsonSafe(i.diffJson) || {};
            return sanitizeSelectedOverwriteFields(diff.selectedOverwriteFields, adapter.overwritableFields).length === 0;
        });
        if (missingOverwrite.length > 0) {
            await t.rollback();
            return res.status(400).json({
                message: `Có ${missingOverwrite.length} dòng chọn "Ghi đè có chọn lọc" nhưng chưa chọn trường dữ liệu nào.`,
            });
        }

        // Refresh snapshot & expectedUpdatedAt tại thời điểm khóa snapshot
        const context = await adapter.buildContext({ transaction: t });
        const fileCodeCounts = buildFileCodeCounts(
            items.map((i) => parseJsonSafe(i.normalizedPayloadJson) || {}),
            adapter
        );
        for (const item of selectedItems) {
            const payload = parseJsonSafe(item.normalizedPayloadJson) || {};
            const diff = parseJsonSafe(item.diffJson) || {};
            const evalRes = await adapter.evaluateItem({
                rawPayload: payload,
                context,
                fileCodeCounts,
                forcedTargetEntityId: item.targetEntityId,
                selectedOverwriteFields: diff.selectedOverwriteFields || [],
                requestedAction: item.hanhDongDuKien,
                existingUnresolvedRefs: diff.unresolvedRefs || {},
                transaction: t,
            });
            await item.update(
                {
                    targetEntityId: evalRes.targetEntityId,
                    targetEntityCode: evalRes.targetEntityCode,
                    expectedUpdatedAt: evalRes.expectedUpdatedAt,
                    currentDbSnapshotJson: evalRes.currentDbSnapshotJson,
                },
                { transaction: t }
            );
        }

        const now = new Date();
        await batch.update(
            {
                trangThaiBatch: "CHO_PHE_DUYET",
                maNhanSuTrinh: req.user?.maNhanSu || null,
                submittedAt: now,
                snapshotLockedAt: now,
                lyDoTuChoi: null,
            },
            { transaction: t }
        );

        await writeSystemAuditLog({
            batchId: batch.id,
            revision: batch.revision || 1,
            action: "SUBMITTED",
            req,
            detailJson: {
                selectedCount: selectedItems.length,
                snapshotLockedAt: now.toISOString(),
            },
            transaction: t,
        });

        await t.commit();
        const refreshed = await AutoFillImportBatch.findByPk(batch.id);
        return res.status(200).json({
            message: "Đã gửi lô dữ liệu chờ Quản lý phê duyệt.",
            data: formatBatchResponse(refreshed),
        });
    } catch (error) {
        if (t && !t.finished) await t.rollback();
        return handleSafeError(res, error, "submitSystemImportBatch");
    }
};

/**
 * POST /api/system-import/batches/:id/apply
 */
export const applySystemImportBatchWithDeps = async (req, res, deps = {}) => {
    const batchId = parseValidBatchId(req.params?.id);
    if (!batchId) {
        return res.status(400).json({ message: "Mã lô nhập liệu không hợp lệ." });
    }

    const requireApproval =
        typeof deps.requireApproval === "boolean"
            ? deps.requireApproval
            : (await getAutoFillApprovalSetting({ bypassCache: true })).requireApproval;

    const actor = req.user?.maNhanSu || "SYSTEM";
    const actorRole = String(req.user?.role || "").trim().toLowerCase();
    let batchSnapshotForLog = { id: batchId, revision: 1 };
    let currentItemContext = null;

    const t = await AutoFillImportBatch.sequelize.transaction();
    try {
        const batch = await AutoFillImportBatch.findByPk(batchId, {
            transaction: t,
            lock: t.LOCK.UPDATE,
        });
        if (!batch) {
            await t.rollback();
            return res.status(404).json({ message: "Không tìm thấy lô nhập liệu này." });
        }
        if (!isSystemImportBatch(batch)) {
            await t.rollback();
            return res.status(400).json({ message: AUTOFILL_REDIRECT_MESSAGE });
        }
        batchSnapshotForLog = { id: batch.id, revision: batch.revision || 1 };

        if (FINALIZED_BATCH_STATUSES.has(batch.trangThaiBatch)) {
            await t.rollback();
            return res.status(409).json({
                message: "Lô này đã được cập nhật vào hệ thống trước đó.",
                commitCode: batch.commitCode || null,
            });
        }
        if (batch.trangThaiBatch === "BI_TU_CHOI") {
            await t.rollback();
            return res.status(409).json({
                message: "Lô đang bị từ chối, vui lòng mở hiệu chỉnh lại trước khi áp dụng.",
            });
        }

        const allowStaffSelfApprove = process.env.AUTOFILL_ALLOW_STAFF_SELF_APPROVE === "true";
        if (requireApproval && actorRole === "staff" && !allowStaffSelfApprove) {
            await t.rollback();
            return res.status(403).json({
                message: "Hệ thống đang bật chế độ phê duyệt. Vui lòng trình phê duyệt để Quản lý duyệt.",
                code: "APPROVAL_REQUIRED_CHANGED",
            });
        }
        if (requireApproval && batch.trangThaiBatch !== "CHO_PHE_DUYET") {
            await t.rollback();
            return res.status(409).json({
                message: "Lô chưa ở trạng thái chờ phê duyệt. Vui lòng trình phê duyệt trước khi áp dụng.",
            });
        }

        const adapter = getAdapterForType(batch.loaiDoiTuong);
        const items = await AutoFillImportItem.findAll({
            where: { idBatch: batch.id },
            order: [["dongSo", "ASC"], ["id", "ASC"]],
            transaction: t,
        });

        const selectedItems = items.filter(
            (i) => i.selectedForApply && i.hanhDongDuKien !== "BO_QUA" && i.trangThaiDoiSoat !== "TU_CHOI" && i.trangThaiDoiSoat !== "DA_AP_DUNG"
        );
        if (selectedItems.length === 0) {
            await t.rollback();
            return res.status(400).json({ message: "Không có dòng hợp lệ nào được chọn để áp dụng." });
        }

        const blockingItems = selectedItems.filter(
            (i) =>
                i.matchStatus === "ROW_ERROR" ||
                i.matchStatus === "MATCH_CONFLICT" ||
                i.trangThaiDoiSoat === "LOI" ||
                i.trangThaiDoiSoat === "CAN_TRA_SOAT" ||
                i.hanhDongDuKien === "CHUA_XAC_DINH"
        );
        if (blockingItems.length > 0) {
            await t.rollback();
            return res.status(400).json({
                message: `Vẫn còn ${blockingItems.length} dòng đang chọn bị lỗi hoặc xung đột chưa xử lý.`,
            });
        }

        const txState = { createdCodes: new Set() };
        const appliedResults = [];
        const now = new Date();

        for (const item of selectedItems) {
            const payload = parseJsonSafe(item.normalizedPayloadJson) || {};
            const diffJson = parseJsonSafe(item.diffJson) || {};
            currentItemContext = {
                itemId: item.id,
                dongSo: item.dongSo,
                targetEntityCode: item.targetEntityCode,
            };

            const resApply = await adapter.applyItem({
                item,
                payload,
                diffJson,
                actor,
                txState,
                transaction: t,
            });

            await item.update(
                {
                    targetEntityId: resApply.targetEntityId ?? item.targetEntityId,
                    targetEntityCode: resApply.targetEntityCode ?? item.targetEntityCode,
                    trangThaiDoiSoat: "DA_AP_DUNG",
                    appliedAt: now,
                    appliedBy: actor,
                },
                { transaction: t }
            );

            appliedResults.push({
                itemId: item.id,
                dongSo: item.dongSo,
                action: resApply.action,
                targetEntityId: resApply.targetEntityId,
                targetEntityCode: resApply.targetEntityCode,
                updatedFields: resApply.updatedFields,
            });
        }
        currentItemContext = null;

        const commitCode = generateCommitCode(batch.id, adapter);
        const previousStatus = batch.trangThaiBatch;
        const isDirectApply = !requireApproval && previousStatus !== "CHO_PHE_DUYET";

        await recomputeBatchStats(batch.id, { transaction: t });
        await batch.update(
            {
                trangThaiBatch: "DA_AP_DUNG",
                maNhanSuTrinh: batch.maNhanSuTrinh || actor,
                maNhanSuDuyet: requireApproval ? actor : null,
                snapshotLockedAt: batch.snapshotLockedAt || now,
                appliedAt: now,
                commitCode,
            },
            { transaction: t }
        );

        await writeSystemAuditLog({
            batchId: batch.id,
            revision: batch.revision || 1,
            action: isDirectApply ? "DIRECT_APPLIED" : "APPROVED_AND_APPLIED",
            req,
            detailJson: {
                commitCode,
                loaiDoiTuong: batch.loaiDoiTuong,
                appliedCount: appliedResults.length,
                requireApproval,
                directApply: isDirectApply,
                appliedResults,
            },
            transaction: t,
        });

        await t.commit();
        const refreshed = await AutoFillImportBatch.findByPk(batch.id);
        return res.status(200).json({
            message: `Đã cập nhật thành công ${appliedResults.length} bản ghi vào hệ thống.`,
            commitCode,
            appliedAt: now,
            appliedResults,
            batch: formatBatchResponse(refreshed),
        });
    } catch (error) {
        if (t && !t.finished) await t.rollback();
        const isConflict = error?.code === "APPLY_CONFLICT";
        const safeErr = resolveSafeErrorResponse(error, "applySystemImportBatch");
        const finalMessage =
            currentItemContext && !/^Dòng\s+/i.test(safeErr.message || "")
                ? `Dòng ${currentItemContext.dongSo ?? currentItemContext.itemId} (${currentItemContext.targetEntityCode || "N/A"}): ${safeErr.message}`
                : safeErr.message;

        await writeSystemAuditLog({
            batchId: batchSnapshotForLog.id,
            revision: batchSnapshotForLog.revision,
            action: isConflict ? "APPLY_CONFLICT" : "APPLY_FAILED",
            req,
            detailJson: {
                statusCode: safeErr.status,
                code: error?.code || null,
                error: finalMessage,
                failedItem: currentItemContext,
            },
        }).catch(() => {});

        return res.status(safeErr.status).json({
            message: finalMessage,
            ...(error?.code ? { code: error.code } : {}),
        });
    }
};

export const applySystemImportBatch = (req, res) => applySystemImportBatchWithDeps(req, res);

/**
 * POST /api/system-import/batches/:id/reject
 */
export const rejectSystemImportBatch = async (req, res) => {
    const t = await AutoFillImportBatch.sequelize.transaction();
    try {
        const batchId = parseValidBatchId(req.params?.id);
        if (!batchId) {
            await t.rollback();
            return res.status(400).json({ message: "Mã lô nhập liệu không hợp lệ." });
        }

        const cleanReason = cleanStr(req.body?.lyDoTuChoi);
        if (!cleanReason) {
            await t.rollback();
            return res.status(400).json({ message: "Vui lòng nhập lý do từ chối." });
        }

        const batch = await AutoFillImportBatch.findByPk(batchId, {
            transaction: t,
            lock: t.LOCK.UPDATE,
        });
        if (!batch) {
            await t.rollback();
            return res.status(404).json({ message: "Không tìm thấy lô nhập liệu này." });
        }
        if (!isSystemImportBatch(batch)) {
            await t.rollback();
            return res.status(400).json({ message: AUTOFILL_REDIRECT_MESSAGE });
        }
        if (batch.trangThaiBatch !== "CHO_PHE_DUYET") {
            await t.rollback();
            return res.status(409).json({
                message: `Chỉ có thể từ chối lô đang chờ phê duyệt (trạng thái hiện tại: ${formatBatchStatusVi(batch.trangThaiBatch)}).`,
            });
        }

        await batch.update(
            {
                trangThaiBatch: "BI_TU_CHOI",
                lyDoTuChoi: cleanReason,
                maNhanSuDuyet: req.user?.maNhanSu || null,
                snapshotLockedAt: null,
            },
            { transaction: t }
        );

        await writeSystemAuditLog({
            batchId: batch.id,
            revision: batch.revision || 1,
            action: "REJECTED",
            req,
            detailJson: { lyDoTuChoi: cleanReason },
            transaction: t,
        });

        await t.commit();
        return res.status(200).json({
            message: "Đã từ chối lô nhập liệu và mở khóa hiệu chỉnh.",
            data: formatBatchResponse(batch),
        });
    } catch (error) {
        if (t && !t.finished) await t.rollback();
        return handleSafeError(res, error, "rejectSystemImportBatch");
    }
};

/**
 * POST /api/system-import/batches/:id/revise
 */
export const reviseSystemImportBatch = async (req, res) => {
    const t = await AutoFillImportBatch.sequelize.transaction();
    try {
        const batchId = parseValidBatchId(req.params?.id);
        if (!batchId) {
            await t.rollback();
            return res.status(400).json({ message: "Mã lô nhập liệu không hợp lệ." });
        }

        const batch = await AutoFillImportBatch.findByPk(batchId, {
            transaction: t,
            lock: t.LOCK.UPDATE,
        });
        if (!batch) {
            await t.rollback();
            return res.status(404).json({ message: "Không tìm thấy lô nhập liệu này." });
        }
        if (!isSystemImportBatch(batch)) {
            await t.rollback();
            return res.status(400).json({ message: AUTOFILL_REDIRECT_MESSAGE });
        }
        if (FINALIZED_BATCH_STATUSES.has(batch.trangThaiBatch)) {
            await t.rollback();
            return res.status(409).json({ message: "Lô này đã áp dụng hoàn tất, không thể mở hiệu chỉnh lại." });
        }

        const previousStatus = batch.trangThaiBatch;
        if (previousStatus === "CHO_PHE_DUYET") {
            const role = String(req.user?.role || "").toLowerCase().trim();
            if (!["admin", "ceo", "manager"].includes(role)) {
                await t.rollback();
                return res.status(403).json({
                    message: "Chỉ Quản lý / Ban giám đốc / Admin mới có quyền mở lại lô đang chờ phê duyệt.",
                });
            }
        } else if (previousStatus !== "BI_TU_CHOI" && previousStatus !== "CHO_DOI_SOAT") {
            await t.rollback();
            return res.status(409).json({
                message: `Không thể mở hiệu chỉnh từ trạng thái "${formatBatchStatusVi(previousStatus)}".`,
            });
        }

        const nextRevision = (Number(batch.revision) || 1) + 1;
        await batch.update(
            {
                revision: nextRevision,
                trangThaiBatch: "CHO_DOI_SOAT",
                snapshotLockedAt: null,
            },
            { transaction: t }
        );

        await writeSystemAuditLog({
            batchId: batch.id,
            revision: nextRevision,
            action: "REVISED",
            req,
            detailJson: {
                previousStatus,
                newRevision: nextRevision,
                ghiChu: cleanStr(req.body?.ghiChu),
            },
            transaction: t,
        });

        await t.commit();
        return res.status(200).json({
            message: "Đã mở lại lô để tiếp tục hiệu chỉnh.",
            data: formatBatchResponse(batch),
        });
    } catch (error) {
        if (t && !t.finished) await t.rollback();
        return handleSafeError(res, error, "reviseSystemImportBatch");
    }
};

/**
 * DELETE /api/system-import/batches/:id
 */
export const deleteSystemImportBatch = async (req, res) => {
    const batchId = parseValidBatchId(req.params?.id);
    if (!batchId) {
        return res.status(400).json({ message: "Mã lô nhập liệu không hợp lệ." });
    }

    const t = await AutoFillImportBatch.sequelize.transaction();
    try {
        const batch = await AutoFillImportBatch.findByPk(batchId, {
            transaction: t,
            lock: t.LOCK.UPDATE,
        });
        if (!batch) {
            await t.rollback();
            return res.status(404).json({ message: "Không tìm thấy lô nhập liệu này." });
        }
        if (!isSystemImportBatch(batch)) {
            await t.rollback();
            return res.status(400).json({ message: AUTOFILL_REDIRECT_MESSAGE });
        }

        const statusUpper = String(batch.trangThaiBatch || "").toUpperCase();
        const isApplied =
            APPLIED_BATCH_STATUSES_BLOCK_DELETE.has(statusUpper) ||
            Number(batch.soBanGhiDaApDung || 0) > 0 ||
            batch.appliedAt != null ||
            batch.commitCode != null;

        if (isApplied) {
            await t.rollback();
            return res.status(409).json({ message: "Không thể xóa lô đã cập nhật dữ liệu vào hệ thống." });
        }

        const appliedItemCount = await AutoFillImportItem.count({
            where: {
                idBatch: batch.id,
                [Op.or]: [{ trangThaiDoiSoat: "DA_AP_DUNG" }, { appliedAt: { [Op.ne]: null } }],
            },
            transaction: t,
        });
        if (appliedItemCount > 0) {
            await t.rollback();
            return res.status(409).json({ message: "Không thể xóa lô đã cập nhật dữ liệu vào hệ thống." });
        }

        const duongDanFileNguon = batch.duongDanFileNguon;
        const maBatch = batch.maBatch;

        await AutoFillImportItem.destroy({ where: { idBatch: batch.id }, transaction: t });
        await AutoFillAuditLog.destroy({ where: { batchId: batch.id }, transaction: t });
        await batch.destroy({ transaction: t });

        await t.commit();
        if (duongDanFileNguon) {
            cleanupSourceFileSafely(duongDanFileNguon);
        }

        return res.status(200).json({
            message: "Đã xóa lô nhập liệu thành công.",
            maBatch,
        });
    } catch (error) {
        if (t && !t.finished) await t.rollback();
        return handleSafeError(res, error, "deleteSystemImportBatch");
    }
};

/**
 * POST /api/system-import/batches/:id/resolve-ref
 * Xử lý hàng loạt một giá trị danh mục chưa khớp (maDoiTac, maNhanSu, maNganhNghe, maQuocGia)
 * cho toàn bộ item trong lô KHACH_HANG trong 1 transaction.
 */
export const resolveSystemImportRef = async (req, res) => {
    const t = await AutoFillImportBatch.sequelize.transaction();
    try {
        const batchId = parseValidBatchId(req.params?.id);
        if (!batchId) {
            await t.rollback();
            return res.status(400).json({ message: "Mã lô nhập liệu không hợp lệ." });
        }

        const lockRes = await lockEditableSystemBatch(batchId, t);
        if (lockRes.error) {
            await t.rollback();
            return res.status(lockRes.error.status).json({ message: lockRes.error.message });
        }
        const { batch, adapter } = lockRes;

        if (batch.loaiDoiTuong !== "KHACH_HANG") {
            await t.rollback();
            return res.status(400).json({
                message: "API resolve-ref chỉ áp dụng cho lô Import Khách hàng (KHACH_HANG).",
            });
        }

        const { field, rawValue, mode, targetCode, partnerData } = req.body || {};
        const cleanField = cleanStr(field);
        const cleanRaw = cleanStr(rawValue);
        const cleanMode = cleanStr(mode)?.toUpperCase() || "";

        if (!cleanField || !UNRESOLVED_REF_FIELDS.includes(cleanField)) {
            await t.rollback();
            return res.status(400).json({
                message: `Trường field không hợp lệ. Chỉ chấp nhận: ${UNRESOLVED_REF_FIELDS.join(", ")}.`,
            });
        }
        if (!cleanRaw) {
            await t.rollback();
            return res.status(400).json({ message: "Vui lòng truyền rawValue cần xử lý." });
        }
        if (!RESOLVE_REF_MODES.has(cleanMode)) {
            await t.rollback();
            return res.status(400).json({
                message: "Chế độ mode không hợp lệ. Chỉ chấp nhận: MAP_EXISTING, CREATE_PARTNER, CLEAR_FIELD.",
            });
        }
        if (cleanMode === "CREATE_PARTNER" && cleanField !== "maDoiTac") {
            await t.rollback();
            return res.status(400).json({
                message: 'Chế độ "CREATE_PARTNER" chỉ áp dụng cho trường "maDoiTac".',
            });
        }

        const allItems = await AutoFillImportItem.findAll({
            where: { idBatch: batch.id },
            order: [["dongSo", "ASC"], ["id", "ASC"]],
            transaction: t,
        });

        const rawKey = cleanRaw.toLowerCase();
        const matchingItems = allItems.filter((item) => {
            if (item.trangThaiDoiSoat === "DA_AP_DUNG") return false;
            const diff = parseJsonSafe(item.diffJson);
            const itemRaw = cleanStr(diff?.unresolvedRefs?.[cleanField]?.raw);
            return Boolean(itemRaw && itemRaw.toLowerCase() === rawKey);
        });

        if (matchingItems.length === 0) {
            await t.rollback();
            return res.status(404).json({
                message: `Không tìm thấy dòng nào chưa áp dụng có ${cleanField} chưa khớp "${cleanRaw}".`,
            });
        }

        let resolvedCode = null;
        let createdPartner = null;
        const actor = req.user?.maNhanSu || "SYSTEM";

        if (cleanMode === "MAP_EXISTING") {
            const cleanTarget = cleanStr(targetCode);
            if (!cleanTarget) {
                await t.rollback();
                return res.status(400).json({ message: "Vui lòng truyền targetCode khi chọn MAP_EXISTING." });
            }

            if (cleanField === "maDoiTac") {
                const found = await DoiTac.findOne({
                    where: Sequelize.where(
                        Sequelize.fn("LOWER", Sequelize.fn("TRIM", Sequelize.col("maDoiTac"))),
                        cleanTarget.toLowerCase()
                    ),
                    attributes: ["maDoiTac"],
                    raw: true,
                    transaction: t,
                });
                if (!found) {
                    await t.rollback();
                    return res.status(400).json({ message: `Đối tác "${cleanTarget}" không tồn tại trên hệ thống.` });
                }
                resolvedCode = found.maDoiTac;
            } else if (cleanField === "maNhanSu") {
                const found = await NhanSu.findOne({
                    where: Sequelize.where(
                        Sequelize.fn("LOWER", Sequelize.fn("TRIM", Sequelize.col("maNhanSu"))),
                        cleanTarget.toLowerCase()
                    ),
                    attributes: ["maNhanSu"],
                    raw: true,
                    transaction: t,
                });
                if (!found) {
                    await t.rollback();
                    return res.status(400).json({ message: `Nhân sự "${cleanTarget}" không tồn tại trên hệ thống.` });
                }
                resolvedCode = found.maNhanSu;
            } else if (cleanField === "maNganhNghe") {
                const found = await NganhNghe.findOne({
                    where: Sequelize.where(
                        Sequelize.fn("LOWER", Sequelize.fn("TRIM", Sequelize.col("maNganhNghe"))),
                        cleanTarget.toLowerCase()
                    ),
                    attributes: ["maNganhNghe"],
                    raw: true,
                    transaction: t,
                });
                if (!found) {
                    await t.rollback();
                    return res.status(400).json({ message: `Ngành nghề "${cleanTarget}" không tồn tại trên hệ thống.` });
                }
                resolvedCode = found.maNganhNghe;
            } else if (cleanField === "maQuocGia") {
                const countries = await QuocGia.findAll({
                    attributes: ["maQuocGia", "tenQuocGia"],
                    raw: true,
                    transaction: t,
                });
                const qgLookup = buildQuocGiaLookup(countries);
                const resolvedQg = resolveQuocGiaCode(cleanTarget, qgLookup);
                if (!resolvedQg) {
                    await t.rollback();
                    return res.status(400).json({ message: `Quốc gia "${cleanTarget}" không tồn tại trên hệ thống.` });
                }
                resolvedCode = resolvedQg;
            }
        } else if (cleanMode === "CREATE_PARTNER") {
            const p = partnerData && typeof partnerData === "object" ? partnerData : {};
            const maDoiTac = cleanStr(p.maDoiTac);
            const tenDoiTac = cleanStr(p.tenDoiTac);
            const rawQuocGia = cleanStr(p.maQuocGia);

            if (!maDoiTac || !tenDoiTac || !rawQuocGia) {
                await t.rollback();
                return res.status(400).json({
                    message: "Vui lòng nhập đầy đủ thông tin bắt buộc của đối tác (maDoiTac, tenDoiTac, maQuocGia).",
                });
            }

            const countries = await QuocGia.findAll({
                attributes: ["maQuocGia", "tenQuocGia"],
                raw: true,
                transaction: t,
            });
            const qgLookup = buildQuocGiaLookup(countries);
            const resolvedQg = resolveQuocGiaCode(rawQuocGia, qgLookup);
            if (!resolvedQg) {
                await t.rollback();
                return res.status(400).json({
                    message: `Quốc gia "${rawQuocGia}" không tồn tại trong danh mục QuocGia.`,
                });
            }

            let normalizedEmail = null;
            if (cleanStr(p.email)) {
                const emailCheck = validateEmailList(p.email);
                if (!emailCheck.valid) {
                    await t.rollback();
                    return res.status(400).json({
                        message: `Email đối tác không hợp lệ: ${emailCheck.invalidEmails.join(", ")}.`,
                    });
                }
                normalizedEmail = emailCheck.value;
            }

            const existingPartner = await DoiTac.findOne({
                where: Sequelize.where(
                    Sequelize.fn("LOWER", Sequelize.fn("TRIM", Sequelize.col("maDoiTac"))),
                    maDoiTac.toLowerCase()
                ),
                transaction: t,
                lock: t.LOCK.UPDATE,
            });
            if (existingPartner) {
                await t.rollback();
                return res.status(409).json({
                    message: `Mã đối tác "${maDoiTac}" đã tồn tại trên hệ thống.`,
                });
            }

            const newPartner = await DoiTac.create(
                {
                    maDoiTac,
                    tenDoiTac,
                    maQuocGia: resolvedQg,
                    nguoiLienHe: cleanStr(p.nguoiLienHe),
                    diaChi: cleanStr(p.diaChi),
                    sdt: cleanStr(p.sdt),
                    email: normalizedEmail,
                    moTa: cleanStr(p.moTa),
                    ghiChu: cleanStr(p.ghiChu),
                    maNhanSuCapNhap: actor,
                },
                { transaction: t }
            );

            await AuditLog.create(
                {
                    tableName: "DoiTac",
                    recordId: String(newPartner.id),
                    action: "CREATE",
                    oldData: null,
                    newData: newPartner.toJSON(),
                    changedBy: actor,
                },
                { transaction: t }
            );

            createdPartner = newPartner.toJSON();
            resolvedCode = newPartner.maDoiTac;
        }

        // Rebuild context 1 lần (bao gồm đối tác vừa tạo nếu CREATE_PARTNER)
        const context = await adapter.buildContext({ transaction: t });
        const fileCodeCounts = buildFileCodeCounts(
            allItems.map((i) => parseJsonSafe(i.normalizedPayloadJson) || {}),
            adapter
        );

        let updatedCount = 0;
        for (const item of matchingItems) {
            const currentPayload = parseJsonSafe(item.normalizedPayloadJson) || {};
            const currentDiff = parseJsonSafe(item.diffJson) || {};
            const nextPayload = {
                ...currentPayload,
                [cleanField]: cleanMode === "CLEAR_FIELD" ? null : resolvedCode,
            };
            const nextUnresolved =
                currentDiff.unresolvedRefs && typeof currentDiff.unresolvedRefs === "object"
                    ? { ...currentDiff.unresolvedRefs }
                    : {};
            delete nextUnresolved[cleanField];

            const evalRes = await adapter.evaluateItem({
                rawPayload: nextPayload,
                context,
                fileCodeCounts,
                forcedTargetEntityId: item.targetEntityId,
                selectedOverwriteFields: currentDiff.selectedOverwriteFields || [],
                requestedAction: item.hanhDongDuKien,
                existingUnresolvedRefs: nextUnresolved,
                transaction: t,
            });

            item.targetEntityId = evalRes.targetEntityId;
            item.targetEntityCode = evalRes.targetEntityCode;
            item.matchStatus = evalRes.matchStatus;
            item.trangThaiDoiSoat = evalRes.trangThaiDoiSoat;
            item.hanhDongDuKien = evalRes.hanhDongDuKien;
            item.selectedForApply = evalRes.selectedForApply;
            item.expectedUpdatedAt = evalRes.expectedUpdatedAt;
            item.currentDbSnapshotJson = evalRes.currentDbSnapshotJson;
            item.normalizedPayloadJson = evalRes.normalizedPayloadJson;
            item.diffJson = evalRes.diffJson;
            item.loiChiTiet = evalRes.loiChiTiet;
            item.luuYTraSoat = evalRes.luuYTraSoat;

            await item.save({ transaction: t });
            updatedCount += 1;
        }

        const stats = await recomputeBatchStats(batch.id, { transaction: t });
        await writeSystemAuditLog({
            batchId: batch.id,
            revision: batch.revision || 1,
            action: "REF_RESOLVED",
            req,
            detailJson: {
                field: cleanField,
                rawValue: cleanRaw,
                mode: cleanMode,
                resolvedCode,
                updatedCount,
                createdPartnerId: createdPartner?.id || null,
            },
            transaction: t,
        });

        await t.commit();
        const refreshed = await AutoFillImportBatch.findByPk(batch.id);
        return res.status(200).json({
            message: `Đã xử lý ${updatedCount} dòng cho ${cleanField} "${cleanRaw}".`,
            updatedCount,
            ...(createdPartner ? { createdPartner } : {}),
            stats,
            batch: formatBatchResponse(refreshed),
        });
    } catch (error) {
        if (t && !t.finished) await t.rollback();
        return handleSafeError(res, error, "resolveSystemImportRef");
    }
};

/**
 * GET /api/system-import/batches/:id/audit-logs
 */
export const getSystemImportBatchAuditLogs = async (req, res) => {
    try {
        const batchId = parseValidBatchId(req.params?.id);
        if (!batchId) {
            return res.status(400).json({ message: "Mã lô nhập liệu không hợp lệ." });
        }

        const batch = await AutoFillImportBatch.findByPk(batchId, {
            attributes: ["id", "maBatch", "loaiDoiTuong"],
        });
        if (!batch) {
            return res.status(404).json({ message: "Không tìm thấy lô nhập liệu này." });
        }
        if (!isSystemImportBatch(batch)) {
            return res.status(400).json({ message: AUTOFILL_REDIRECT_MESSAGE });
        }

        const logs = await AutoFillAuditLog.findAll({
            where: { batchId: batch.id },
            order: [["createdAt", "DESC"], ["id", "DESC"]],
        });

        return res.status(200).json({
            batchId: batch.id,
            maBatch: batch.maBatch,
            loaiDoiTuong: batch.loaiDoiTuong,
            data: logs,
        });
    } catch (error) {
        return handleSafeError(res, error, "getSystemImportBatchAuditLogs");
    }
};
