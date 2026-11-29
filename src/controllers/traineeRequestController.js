import { Op, fn, col, where as seqWhere } from "sequelize";
import { sequelize } from "../config/db.js";
import { TraineeApprovalRequest } from "../models/traineeApprovalRequestModel.js";
import { NhanSu } from "../models/nhanSuModel.js";
import { Auth } from "../models/authModel.js";
import { Notification } from "../models/notificationModel.js";

// Controllers cho whitelist thực thi xóa an toàn khi Admin approve với executeNow = true
import { deleteApplication } from "./donDangKyController.js";
import { deleteApplication_KH } from "./KH/donDangKyNhanHieu_KHController.js";
import { deleteApplicationSD_VN } from "./NH_VN_SD/donSuaDoi_NH_VNController.js";
import { deleteApplicationSD_KH } from "./KH/donSuaDoi_NH_KHController.js";
import { deleteApplication_SD_GCN_VN } from "./NH_VN_SD/donSuaDoiGCN_NH_VNController.js";
import { deleteApplicationCQ_VN, deleteGCN_CQ_VN } from "./NH_CQSH/donCQSH_NHController.js";
import { deleteApplicationCQ_KH } from "./KH/donCQSH_NH_KHController.js";
import { deleteApplication_GH_VN } from "./NH_VN_GH/giaHanNhanHieu_VNController.js";
import { deleteApplication_CL_GCN_VN } from "./NH_VN_CL/donCapLaiGCN_NH_VNController.js";
import { deleteGCN_NH_VN, deleteGCN_NH_CAM } from "./gcn_nhController.js";
import { deleteCustomer } from "./khachHangCuoiController.js";
import { deletePartner } from "./doiTacController.js";
import { deleteContact } from "./nguoiLienHeController.js";
import { deleteNhanHieu } from "./nhanHieuController.js";
import { deleteGiayUyQuyen } from "./giayUyQuyenController.js";
import { deleteCase } from "./hoSoVuViecController.js";
import { deleteLoaiDon } from "./loaiDonController.js";
import { deleteCaseType, deleteIndustry } from "./loaiVuViecController.js";
import { deleteGroup } from "./nhomKhachHangController.js";
import { deleteCountry } from "./quocgiaController.js";
import { deleteSanPhamDichVu } from "./sanPham_DichVuController.js";

const VALID_ACTION_TYPES = new Set(["DELETE", "EXPORT"]);
const VALID_STATUSES = new Set(["PENDING", "APPROVED", "REJECTED", "EXECUTED", "EXPIRED"]);
const EXPORT_TTL_MS = 24 * 60 * 60 * 1000; // 24 giờ

// Whitelist các API xóa hợp lệ có thể thực thi khi Admin duyệt DELETE với executeNow = true
const DELETE_WHITELIST = [
    { method: "POST", pattern: /^\/application\/delete$/, handler: deleteApplication },
    { method: "POST", pattern: /^\/application_kh\/delete$/, handler: deleteApplication_KH },
    { method: "POST", pattern: /^\/application_sd_nh_vn\/delete$/, handler: deleteApplicationSD_VN },
    { method: "DELETE", pattern: /^\/application_sd_nh_vn\/delete\/([^/]+)$/, paramNames: ["id"], handler: deleteApplicationSD_VN },
    { method: "POST", pattern: /^\/application_sd_nh_kh\/delete$/, handler: deleteApplicationSD_KH },
    { method: "DELETE", pattern: /^\/application_sd_nh_kh\/delete\/([^/]+)$/, paramNames: ["id"], handler: deleteApplicationSD_KH },
    { method: "POST", pattern: /^\/gcn_nh_sd_vn\/delete$/, handler: deleteApplication_SD_GCN_VN },
    { method: "DELETE", pattern: /^\/gcn_nh_sd_vn\/delete\/([^/]+)$/, paramNames: ["id"], handler: deleteApplication_SD_GCN_VN },
    { method: "POST", pattern: /^\/application_sd_gcn_nh_vn\/delete$/, handler: deleteApplication_SD_GCN_VN },
    { method: "DELETE", pattern: /^\/application_sd_gcn_nh_vn\/delete\/([^/]+)$/, paramNames: ["id"], handler: deleteApplication_SD_GCN_VN },
    { method: "POST", pattern: /^\/application_cq_nh_vn\/delete$/, handler: deleteApplicationCQ_VN },
    { method: "DELETE", pattern: /^\/application_cq_nh_vn\/delete\/([^/]+)$/, paramNames: ["id"], handler: deleteApplicationCQ_VN },
    { method: "POST", pattern: /^\/gcn_cq_nh_vn\/delete$/, handler: deleteGCN_CQ_VN },
    { method: "DELETE", pattern: /^\/gcn_cq_nh_vn\/delete\/([^/]+)$/, paramNames: ["id"], handler: deleteGCN_CQ_VN },
    { method: "POST", pattern: /^\/application_cq_nh_kh\/delete$/, handler: deleteApplicationCQ_KH },
    { method: "DELETE", pattern: /^\/application_cq_nh_kh\/delete\/([^/]+)$/, paramNames: ["id"], handler: deleteApplicationCQ_KH },
    { method: "POST", pattern: /^\/application_gh_nh_vn\/delete$/, handler: deleteApplication_GH_VN },
    { method: "POST", pattern: /^\/application_cl_gcn_nh_vn\/delete$/, handler: deleteApplication_CL_GCN_VN },
    { method: "DELETE", pattern: /^\/application_cl_gcn_nh_vn\/delete\/([^/]+)$/, paramNames: ["id"], handler: deleteApplication_CL_GCN_VN },
    { method: "POST", pattern: /^\/gcn_nh_vn\/delete$/, handler: deleteGCN_NH_VN },
    { method: "DELETE", pattern: /^\/gcn_nh_vn\/delete\/([^/]+)$/, paramNames: ["id"], handler: deleteGCN_NH_VN },
    { method: "POST", pattern: /^\/gcn_nh_cam\/delete$/, handler: deleteGCN_NH_CAM },
    { method: "DELETE", pattern: /^\/gcn_nh_cam\/delete\/([^/]+)$/, paramNames: ["id"], handler: deleteGCN_NH_CAM },
    { method: "POST", pattern: /^\/customer\/delete$/, handler: deleteCustomer },
    { method: "POST", pattern: /^\/partner\/delete$/, handler: deletePartner },
    { method: "POST", pattern: /^\/contacts\/delete$/, handler: deleteContact },
    { method: "POST", pattern: /^\/brand\/delete$/, handler: deleteNhanHieu },
    { method: "POST", pattern: /^\/power-of-attorney\/delete$/, handler: deleteGiayUyQuyen },
    { method: "POST", pattern: /^\/case\/delete$/, handler: deleteCase },
    { method: "POST", pattern: /^\/applicationtype\/delete$/, handler: deleteLoaiDon },
    { method: "POST", pattern: /^\/casetype\/delete$/, handler: deleteCaseType },
    { method: "POST", pattern: /^\/industry\/delete$/, handler: deleteIndustry },
    { method: "POST", pattern: /^\/group\/delete$/, handler: deleteGroup },
    { method: "POST", pattern: /^\/country\/delete$/, handler: deleteCountry },
    { method: "POST", pattern: /^\/productsandservices\/delete$/, handler: deleteSanPhamDichVu },
];

const normalizeEndpoint = (rawEndpoint) => {
    if (!rawEndpoint) return "";
    let p = String(rawEndpoint).trim().split("?")[0];
    if (!p.startsWith("/")) p = `/${p}`;
    p = p.replace(/^\/api(?=\/|$)/i, "");
    p = p.replace(/\/+$/, "");
    return p;
};

const matchWhitelistedDelete = (requestPayload) => {
    if (!requestPayload || typeof requestPayload !== "object") return null;
    const method = String(requestPayload.method || "POST").trim().toUpperCase();
    const endpoint = normalizeEndpoint(requestPayload.endpoint);
    if (!endpoint) return null;

    for (const entry of DELETE_WHITELIST) {
        if (entry.method !== method) continue;
        const m = endpoint.match(entry.pattern);
        if (m) {
            const params = {};
            if (Array.isArray(entry.paramNames)) {
                entry.paramNames.forEach((name, idx) => {
                    params[name] = decodeURIComponent(m[idx + 1]);
                });
            }
            return {
                handler: entry.handler,
                params,
                method,
                endpoint,
                body: requestPayload.body && typeof requestPayload.body === "object" ? { ...requestPayload.body } : {},
            };
        }
    }
    return null;
};

const invokeDeleteHandler = async (matched, adminUser) => {
    return new Promise((resolve, reject) => {
        let settled = false;
        let statusCode = 200;

        const finish = (code, payload) => {
            if (settled) return;
            settled = true;
            resolve({ statusCode: code, payload });
        };

        const mockReq = {
            method: matched.method,
            path: matched.endpoint,
            params: matched.params,
            query: {},
            body: {
                ...matched.body,
                maNhanSuCapNhap: matched.body?.maNhanSuCapNhap || adminUser?.maNhanSu || null,
            },
            user: adminUser,
            header: () => undefined,
        };

        const mockRes = {
            status(code) {
                statusCode = code;
                return this;
            },
            json(payload) {
                finish(statusCode, payload);
                return this;
            },
            send(payload) {
                finish(statusCode, payload);
                return this;
            },
            end(payload) {
                finish(statusCode, payload);
                return this;
            },
        };

        Promise.resolve(matched.handler(mockReq, mockRes)).catch((err) => {
            if (!settled) {
                settled = true;
                reject(err);
            }
        });
    });
};

const parseRequestPayload = (raw) => {
    if (!raw) return null;
    if (typeof raw === "object") return raw;
    try {
        return JSON.parse(raw);
    } catch {
        return null;
    }
};

const notifyAdminsNewRequest = async ({ request, requesterName, transaction }) => {
    const adminAuths = await Auth.findAll({
        where: seqWhere(fn("LOWER", col("Role")), "admin"),
        attributes: ["maNhanSu"],
        raw: true,
        transaction,
    });
    const adminCodes = [...new Set(adminAuths.map((a) => a.maNhanSu).filter(Boolean))];
    if (!adminCodes.length) return 0;

    const actionText = request.actionType === "DELETE" ? "Xóa dữ liệu" : "Xuất / Tải file";
    const title = `Yêu cầu phê duyệt (${actionText}) từ Thực tập sinh`;
    const body = `${requesterName || request.maNhanSu} yêu cầu ${actionText.toLowerCase()} tại mục ${request.moduleName}: "${request.targetLabel}". Lý do: ${request.reason}`;
    const data = {
        type: "TRAINEE_REQUEST",
        requestId: request.id,
        actionType: request.actionType,
        moduleName: request.moduleName,
        targetId: request.targetId || null,
        targetLabel: request.targetLabel,
    };

    await Notification.bulkCreate(
        adminCodes.map((maNhanSu) => ({
            maNhanSu,
            title,
            body,
            data,
            isRead: false,
            sentAt: new Date(),
        })),
        { transaction }
    );
    return adminCodes.length;
};

const notifyTraineeDecision = async ({ request, approved, executed = false, reviewNote = null, transaction }) => {
    const actionText = request.actionType === "DELETE" ? "Xóa dữ liệu" : "Xuất / Tải file";
    let title;
    let body;
    let type;

    if (approved) {
        type = "TRAINEE_REQUEST_APPROVED";
        if (request.actionType === "EXPORT") {
            title = `Đã duyệt yêu cầu ${actionText}`;
            body = `Admin đã phê duyệt yêu cầu xuất file tại ${request.moduleName} ("${request.targetLabel}"). Quyền xuất có hiệu lực trong 24 giờ.${reviewNote ? ` Ghi chú: ${reviewNote}` : ""}`;
        } else if (executed) {
            title = `Đã duyệt và thực thi yêu cầu ${actionText}`;
            body = `Admin đã phê duyệt và thực thi xóa "${request.targetLabel}" tại ${request.moduleName}.${reviewNote ? ` Ghi chú: ${reviewNote}` : ""}`;
        } else {
            title = `Đã duyệt yêu cầu ${actionText}`;
            body = `Admin đã phê duyệt yêu cầu xóa "${request.targetLabel}" tại ${request.moduleName}.${reviewNote ? ` Ghi chú: ${reviewNote}` : ""}`;
        }
    } else {
        type = "TRAINEE_REQUEST_REJECTED";
        title = `Từ chối yêu cầu ${actionText}`;
        body = `Admin đã từ chối yêu cầu ${actionText.toLowerCase()} "${request.targetLabel}" tại ${request.moduleName}. Lý do: ${reviewNote || "Không có"}`;
    }

    await Notification.create(
        {
            maNhanSu: request.maNhanSu,
            title,
            body,
            data: {
                type,
                requestId: request.id,
                actionType: request.actionType,
                moduleName: request.moduleName,
                status: request.status,
                expiresAt: request.expiresAt || null,
            },
            isRead: false,
            sentAt: new Date(),
        },
        { transaction }
    );
};

/**
 * 1. POST /api/trainee-requests/create
 * Thực tập sinh gửi yêu cầu phê duyệt Xóa / Xuất file
 */
export const createTraineeRequest = async (req, res) => {
    const transaction = await sequelize.transaction();
    try {
        const maNhanSu = req.user?.maNhanSu;
        if (!maNhanSu) {
            await transaction.rollback();
            return res.status(401).json({ message: "Không xác định được nhân sự đăng nhập." });
        }

        const {
            actionType: rawActionType,
            moduleName: rawModuleName,
            targetId: rawTargetId,
            targetLabel: rawTargetLabel,
            requestPayload = null,
            reason: rawReason,
        } = req.body || {};

        const actionType = String(rawActionType || "").trim().toUpperCase();
        const moduleName = String(rawModuleName || "").trim();
        const targetLabel = String(rawTargetLabel || "").trim();
        const reason = String(rawReason || "").trim();
        const targetId =
            rawTargetId !== undefined && rawTargetId !== null && String(rawTargetId).trim() !== ""
                ? String(rawTargetId).trim()
                : null;

        if (!VALID_ACTION_TYPES.has(actionType)) {
            await transaction.rollback();
            return res.status(400).json({ message: "actionType không hợp lệ. Chỉ chấp nhận DELETE hoặc EXPORT." });
        }
        if (!moduleName) {
            await transaction.rollback();
            return res.status(400).json({ message: "Vui lòng cung cấp tên phân hệ (moduleName)." });
        }
        if (!targetLabel) {
            await transaction.rollback();
            return res.status(400).json({ message: "Vui lòng cung cấp đối tượng yêu cầu (targetLabel)." });
        }
        if (!reason) {
            await transaction.rollback();
            return res.status(400).json({ message: "Vui lòng nhập lý do gửi yêu cầu phê duyệt (reason)." });
        }

        // Chống spam trùng lặp: kiểm tra đã có request PENDING cùng (maNhanSu, actionType, moduleName, targetId)
        const existingPending = await TraineeApprovalRequest.findOne({
            where: {
                maNhanSu,
                actionType,
                moduleName,
                targetId: targetId === null ? { [Op.is]: null } : targetId,
                status: "PENDING",
            },
            transaction,
        });

        if (existingPending) {
            await transaction.rollback();
            return res.status(409).json({
                message: "Bạn đã có một yêu cầu tương tự đang chờ Admin phê duyệt. Vui lòng chờ kết quả trước khi gửi lại.",
                existingRequestId: existingPending.id,
            });
        }

        const created = await TraineeApprovalRequest.create(
            {
                maNhanSu,
                actionType,
                moduleName,
                targetId,
                targetLabel,
                requestPayload,
                reason,
                status: "PENDING",
            },
            { transaction }
        );

        const requester = await NhanSu.findOne({
            where: { maNhanSu },
            attributes: ["maNhanSu", "hoTen"],
            raw: true,
            transaction,
        });

        const notifiedAdmins = await notifyAdminsNewRequest({
            request: created,
            requesterName: requester?.hoTen || maNhanSu,
            transaction,
        });

        await transaction.commit();

        return res.status(201).json({
            message: "Đã gửi yêu cầu phê duyệt tới Admin thành công.",
            data: created,
            notifiedAdmins,
        });
    } catch (error) {
        if (transaction && !transaction.finished) await transaction.rollback();
        console.error("❌ Lỗi createTraineeRequest:", error);
        return res.status(500).json({ message: error.message });
    }
};

/**
 * 2. POST /api/trainee-requests/my-list
 * Thực tập sinh xem danh sách yêu cầu của chính mình
 */
export const getMyTraineeRequests = async (req, res) => {
    try {
        const maNhanSu = req.user?.maNhanSu;
        const {
            status,
            actionType,
            moduleName,
            keyword,
            pageIndex = 1,
            pageSize = 20,
        } = req.body || {};

        const page = Math.max(Number(pageIndex) || 1, 1);
        const size = Math.min(Math.max(Number(pageSize) || 20, 1), 100);
        const offset = (page - 1) * size;

        const where = { maNhanSu };
        if (status && VALID_STATUSES.has(String(status).trim().toUpperCase())) {
            where.status = String(status).trim().toUpperCase();
        }
        if (actionType && VALID_ACTION_TYPES.has(String(actionType).trim().toUpperCase())) {
            where.actionType = String(actionType).trim().toUpperCase();
        }
        if (moduleName && String(moduleName).trim()) {
            where.moduleName = { [Op.like]: `%${String(moduleName).trim()}%` };
        }
        if (keyword && String(keyword).trim()) {
            const kw = `%${String(keyword).trim()}%`;
            where[Op.or] = [
                { targetLabel: { [Op.like]: kw } },
                { targetId: { [Op.like]: kw } },
                { moduleName: { [Op.like]: kw } },
                { reason: { [Op.like]: kw } },
                { reviewNote: { [Op.like]: kw } },
            ];
        }

        const { count, rows } = await TraineeApprovalRequest.findAndCountAll({
            where,
            include: [
                {
                    model: NhanSu,
                    as: "reviewer",
                    attributes: ["maNhanSu", "hoTen", "chucVu"],
                    required: false,
                },
            ],
            order: [["createdAt", "DESC"], ["id", "DESC"]],
            limit: size,
            offset,
        });

        return res.status(200).json({
            data: rows,
            pagination: {
                totalItems: count,
                totalPages: Math.ceil(count / size),
                pageIndex: page,
                pageSize: size,
            },
        });
    } catch (error) {
        console.error("❌ Lỗi getMyTraineeRequests:", error);
        return res.status(500).json({ message: error.message });
    }
};

/**
 * 3. POST /api/trainee-requests/list
 * Admin xem danh sách toàn bộ yêu cầu của TTS (không N+1 query) + pendingCount
 */
export const listTraineeRequests = async (req, res) => {
    try {
        const {
            status,
            actionType,
            maNhanSu,
            moduleName,
            keyword,
            pageIndex = 1,
            pageSize = 20,
        } = req.body || {};

        const page = Math.max(Number(pageIndex) || 1, 1);
        const size = Math.min(Math.max(Number(pageSize) || 20, 1), 100);
        const offset = (page - 1) * size;

        const where = {};
        if (status && VALID_STATUSES.has(String(status).trim().toUpperCase())) {
            where.status = String(status).trim().toUpperCase();
        }
        if (actionType && VALID_ACTION_TYPES.has(String(actionType).trim().toUpperCase())) {
            where.actionType = String(actionType).trim().toUpperCase();
        }
        if (maNhanSu && String(maNhanSu).trim()) {
            where.maNhanSu = String(maNhanSu).trim();
        }
        if (moduleName && String(moduleName).trim()) {
            where.moduleName = { [Op.like]: `%${String(moduleName).trim()}%` };
        }
        if (keyword && String(keyword).trim()) {
            const kw = `%${String(keyword).trim()}%`;
            where[Op.or] = [
                { targetLabel: { [Op.like]: kw } },
                { targetId: { [Op.like]: kw } },
                { moduleName: { [Op.like]: kw } },
                { reason: { [Op.like]: kw } },
                { maNhanSu: { [Op.like]: kw } },
                { "$requester.hoTen$": { [Op.like]: kw } },
            ];
        }

        const [{ count, rows }, pendingCount] = await Promise.all([
            TraineeApprovalRequest.findAndCountAll({
                where,
                include: [
                    {
                        model: NhanSu,
                        as: "requester",
                        attributes: ["maNhanSu", "hoTen", "chucVu"],
                        required: false,
                    },
                    {
                        model: NhanSu,
                        as: "reviewer",
                        attributes: ["maNhanSu", "hoTen"],
                        required: false,
                    },
                ],
                order: [
                    [sequelize.literal("CASE WHEN `TraineeApprovalRequest`.`status` = 'PENDING' THEN 0 ELSE 1 END"), "ASC"],
                    ["createdAt", "DESC"],
                    ["id", "DESC"],
                ],
                limit: size,
                offset,
                subQuery: false,
            }),
            TraineeApprovalRequest.count({
                where: { status: "PENDING" },
            }),
        ]);

        return res.status(200).json({
            data: rows,
            pendingCount,
            pagination: {
                totalItems: count,
                totalPages: Math.ceil(count / size),
                pageIndex: page,
                pageSize: size,
            },
        });
    } catch (error) {
        console.error("❌ Lỗi listTraineeRequests:", error);
        return res.status(500).json({ message: error.message });
    }
};

/**
 * 4. GET /api/trainee-requests/pending-count
 * Đếm nhanh số lượng yêu cầu đang chờ duyệt (sử dụng index status)
 */
export const getPendingTraineeRequestCount = async (req, res) => {
    try {
        const pendingCount = await TraineeApprovalRequest.count({
            where: { status: "PENDING" },
        });
        return res.status(200).json({ pendingCount });
    } catch (error) {
        console.error("❌ Lỗi getPendingTraineeRequestCount:", error);
        return res.status(500).json({ message: error.message });
    }
};

/**
 * 5. POST /api/trainee-requests/approve
 * Admin phê duyệt yêu cầu (idempotent với row lock)
 */
export const approveTraineeRequest = async (req, res) => {
    const transaction = await sequelize.transaction();
    try {
        const { id, reviewNote = null, executeNow = false } = req.body || {};
        if (!id) {
            await transaction.rollback();
            return res.status(400).json({ message: "Thiếu mã yêu cầu (id)." });
        }

        const record = await TraineeApprovalRequest.findByPk(id, {
            transaction,
            lock: transaction.LOCK.UPDATE,
        });

        if (!record) {
            await transaction.rollback();
            return res.status(404).json({ message: "Không tìm thấy yêu cầu phê duyệt." });
        }

        if (record.status !== "PENDING") {
            await transaction.rollback();
            return res.status(409).json({
                message: `Yêu cầu này đã được xử lý trước đó (trạng thái hiện tại: ${record.status}).`,
                status: record.status,
            });
        }

        const now = new Date();
        const cleanNote = reviewNote && String(reviewNote).trim() !== "" ? String(reviewNote).trim() : null;
        let executionResult = null;

        if (record.actionType === "EXPORT") {
            const expiresAt = new Date(now.getTime() + EXPORT_TTL_MS);
            await record.update(
                {
                    status: "APPROVED",
                    reviewedBy: req.user?.maNhanSu || null,
                    reviewedAt: now,
                    reviewNote: cleanNote,
                    expiresAt,
                },
                { transaction }
            );

            await notifyTraineeDecision({
                request: record,
                approved: true,
                reviewNote: cleanNote,
                transaction,
            });
        } else if (record.actionType === "DELETE") {
            const payload = parseRequestPayload(record.requestPayload);
            let executed = false;

            if (executeNow === true) {
                const matched = matchWhitelistedDelete(payload);
                if (!matched) {
                    await transaction.rollback();
                    return res.status(400).json({
                        message: "Không thể thực thi tự động: requestPayload không chứa endpoint xóa hợp lệ trong danh sách cho phép.",
                    });
                }

                const execRes = await invokeDeleteHandler(matched, req.user);
                executionResult = execRes;

                if (execRes.statusCode >= 400) {
                    await transaction.rollback();
                    return res.status(execRes.statusCode).json({
                        message: execRes.payload?.message || "Thực thi xóa dữ liệu thất bại.",
                        executionResult: execRes.payload,
                    });
                }
                executed = true;
            }

            await record.update(
                {
                    status: executed ? "EXECUTED" : "APPROVED",
                    reviewedBy: req.user?.maNhanSu || null,
                    reviewedAt: now,
                    reviewNote: cleanNote,
                    executedAt: executed ? now : null,
                },
                { transaction }
            );

            await notifyTraineeDecision({
                request: record,
                approved: true,
                executed,
                reviewNote: cleanNote,
                transaction,
            });
        }

        await transaction.commit();

        return res.status(200).json({
            message:
                record.status === "EXECUTED"
                    ? "Đã phê duyệt và thực thi yêu cầu xóa thành công."
                    : "Đã phê duyệt yêu cầu thành công.",
            data: record,
            ...(executionResult ? { executionResult: executionResult.payload } : {}),
        });
    } catch (error) {
        if (transaction && !transaction.finished) await transaction.rollback();
        console.error("❌ Lỗi approveTraineeRequest:", error);
        return res.status(500).json({ message: error.message });
    }
};

/**
 * 6. POST /api/trainee-requests/reject
 * Admin từ chối yêu cầu (bắt buộc nhập reviewNote)
 */
export const rejectTraineeRequest = async (req, res) => {
    const transaction = await sequelize.transaction();
    try {
        const { id, reviewNote } = req.body || {};
        if (!id) {
            await transaction.rollback();
            return res.status(400).json({ message: "Thiếu mã yêu cầu (id)." });
        }

        const cleanNote = reviewNote ? String(reviewNote).trim() : "";
        if (!cleanNote) {
            await transaction.rollback();
            return res.status(400).json({ message: "Vui lòng nhập lý do từ chối (reviewNote)." });
        }

        const record = await TraineeApprovalRequest.findByPk(id, {
            transaction,
            lock: transaction.LOCK.UPDATE,
        });

        if (!record) {
            await transaction.rollback();
            return res.status(404).json({ message: "Không tìm thấy yêu cầu phê duyệt." });
        }

        if (record.status !== "PENDING") {
            await transaction.rollback();
            return res.status(409).json({
                message: `Yêu cầu này đã được xử lý trước đó (trạng thái hiện tại: ${record.status}).`,
                status: record.status,
            });
        }

        const now = new Date();
        await record.update(
            {
                status: "REJECTED",
                reviewedBy: req.user?.maNhanSu || null,
                reviewedAt: now,
                reviewNote: cleanNote,
            },
            { transaction }
        );

        await notifyTraineeDecision({
            request: record,
            approved: false,
            reviewNote: cleanNote,
            transaction,
        });

        await transaction.commit();

        return res.status(200).json({
            message: "Đã từ chối yêu cầu thành công.",
            data: record,
        });
    } catch (error) {
        if (transaction && !transaction.finished) await transaction.rollback();
        console.error("❌ Lỗi rejectTraineeRequest:", error);
        return res.status(500).json({ message: error.message });
    }
};

/**
 * Helper dùng chung: xác thực và tiêu thụ 1 lượt quyền EXPORT của trainee trong transaction + row lock
 */
export const verifyAndConsumeTraineeExport = async ({ requestId, maNhanSu }) => {
    const transaction = await sequelize.transaction();
    try {
        if (!requestId) {
            await transaction.rollback();
            return {
                ok: false,
                status: 403,
                message: "Thực tập sinh không được tự ý xuất file. Vui lòng gửi yêu cầu phê duyệt tới Admin.",
            };
        }

        const record = await TraineeApprovalRequest.findByPk(requestId, {
            transaction,
            lock: transaction.LOCK.UPDATE,
        });

        if (!record) {
            await transaction.rollback();
            return { ok: false, status: 404, message: "Không tìm thấy yêu cầu xuất file." };
        }

        if (record.maNhanSu !== maNhanSu) {
            await transaction.rollback();
            return { ok: false, status: 403, message: "Yêu cầu xuất file này không thuộc về tài khoản của bạn." };
        }

        if (record.actionType !== "EXPORT") {
            await transaction.rollback();
            return { ok: false, status: 400, message: "Yêu cầu này không phải yêu cầu xuất file (EXPORT)." };
        }

        if (record.status === "EXECUTED") {
            await transaction.rollback();
            return { ok: false, status: 403, message: "Yêu cầu xuất file này đã được sử dụng trước đó." };
        }

        if (record.status === "EXPIRED") {
            await transaction.rollback();
            return { ok: false, status: 403, message: "Yêu cầu xuất file này đã hết hạn." };
        }

        if (record.status !== "APPROVED") {
            await transaction.rollback();
            return {
                ok: false,
                status: 403,
                message: `Yêu cầu xuất file chưa được Admin phê duyệt (trạng thái: ${record.status}).`,
            };
        }

        const now = new Date();
        if (record.expiresAt && new Date(record.expiresAt) < now) {
            await record.update({ status: "EXPIRED" }, { transaction });
            await transaction.commit();
            return { ok: false, status: 403, message: "Yêu cầu xuất file đã hết hạn hiệu lực." };
        }

        await record.update(
            {
                status: "EXECUTED",
                executedAt: now,
            },
            { transaction }
        );

        await transaction.commit();
        return { ok: true, request: record };
    } catch (error) {
        if (transaction && !transaction.finished) await transaction.rollback();
        throw error;
    }
};

/**
 * 7. POST /api/trainee-requests/consume-export
 * Thực tập sinh tiêu thụ 1 lượt xuất file (cho các nút xuất Excel/Word phía FE)
 */
export const consumeTraineeExport = async (req, res) => {
    try {
        const requestId = req.body?.id || req.body?.traineeRequestId;
        if (!requestId) {
            return res.status(400).json({ message: "Thiếu mã yêu cầu xuất file (id)." });
        }

        const result = await verifyAndConsumeTraineeExport({
            requestId,
            maNhanSu: req.user?.maNhanSu,
        });

        if (!result.ok) {
            return res.status(result.status).json({
                allowed: false,
                message: result.message,
            });
        }

        return res.status(200).json({
            allowed: true,
            message: "Xác thực quyền xuất file thành công.",
            request: result.request,
        });
    } catch (error) {
        console.error("❌ Lỗi consumeTraineeExport:", error);
        return res.status(500).json({ message: error.message });
    }
};

/**
 * Middleware cho các API xuất Excel phía BE:
 * - Cho phép trực tiếp các role trong directRoles (mặc định: admin, staff, manager)
 * - Nếu là trainee: bắt buộc kèm traineeRequestId hợp lệ đã APPROVED & chưa hết hạn (tự động tiêu thụ 1 lần)
 */
export const authorizeExportOrTraineeRequest = (...directRoles) => {
    const normalizedAllowed = (directRoles.length ? directRoles : ["admin", "staff", "manager"]).map((r) =>
        String(r).toLowerCase().trim()
    );

    return async (req, res, next) => {
        try {
            const userRole = String(req.user?.role || "").toLowerCase().trim();
            if (!userRole) {
                return res.status(403).json({ message: "Bạn không có quyền truy cập" });
            }

            if (normalizedAllowed.includes(userRole)) {
                return next();
            }

            if (userRole === "trainee") {
                const traineeRequestId =
                    req.body?.traineeRequestId ||
                    req.query?.traineeRequestId ||
                    req.header("X-Trainee-Request-Id");

                if (!traineeRequestId) {
                    return res.status(403).json({
                        message: "Thực tập sinh không được tự ý xuất file. Vui lòng gửi yêu cầu phê duyệt tới Admin.",
                        requireApproval: true,
                    });
                }

                const result = await verifyAndConsumeTraineeExport({
                    requestId: traineeRequestId,
                    maNhanSu: req.user?.maNhanSu,
                });

                if (!result.ok) {
                    return res.status(result.status).json({
                        message: result.message,
                        requireApproval: true,
                    });
                }

                req.traineeRequest = result.request;
                return next();
            }

            return res.status(403).json({ message: "Bạn không có quyền xuất file." });
        } catch (error) {
            console.error("❌ Lỗi authorizeExportOrTraineeRequest:", error);
            return res.status(500).json({ message: error.message });
        }
    };
};
