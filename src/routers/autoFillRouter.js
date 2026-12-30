import express from "express";
import { authenticateUser, authorizeRoles } from "../middleware/authMiddleware.js";
import multer from "multer";
import { uploadAutoFillSingle } from "../middleware/upload.js";
import {
    applyAutoFillBatch,
    bulkReviewAutoFillItems,
    createAutoFillBatch,
    deleteAutoFillBatch,
    getAutoFillBatchAuditLogs,
    getAutoFillBatchDetail,
    getAutoFillBatches,
    getAutoFillSettings,
    rejectAutoFillBatch,
    reviewAutoFillItem,
    reviseAutoFillBatch,
    submitAutoFillBatch,
    updateAutoFillSettings,
} from "../controllers/autoFillController.js";
import { getAutoFillApprovalSetting } from "../utils/autoFillSettingsHelper.js";

const router = express.Router();

export const authorizeApplyRoles = async (req, res, next) => {
    try {
        const { requireApproval } = await getAutoFillApprovalSetting({ bypassCache: true });
        if (!requireApproval) {
            return authorizeRoles("admin", "manager", "ceo", "staff")(req, res, next);
        }

        const userRole = req.user?.role?.toString().toLowerCase().trim();
        const allowStaffSelfApprove = process.env.AUTOFILL_ALLOW_STAFF_SELF_APPROVE === "true";
        if (userRole === "staff" && !allowStaffSelfApprove) {
            return res.status(403).json({
                message: "Hệ thống đang bật chế độ phê duyệt. Vui lòng trình phê duyệt để Quản lý duyệt.",
                code: "APPROVAL_REQUIRED_CHANGED",
            });
        }

        const allowed = ["admin", "manager", "ceo"];
        if (allowStaffSelfApprove) {
            allowed.push("staff");
        }
        return authorizeRoles(...allowed)(req, res, next);
    } catch (error) {
        console.error("[AutoFill] authorizeApplyRoles error:", error?.message || error);
        return res.status(500).json({ message: "Không thể kiểm tra cấu hình phê duyệt AutoFill." });
    }
};

// Hỗ trợ cả JSON lẫn multipart/form-data (file Excel/CSV/PDF)
const MULTER_ERROR_RESPONSES = {
    LIMIT_FILE_SIZE: [413, "Tệp tải lên vượt quá dung lượng cho phép (tối đa 20 MB)."],
    LIMIT_FIELD_VALUE: [413, "Dữ liệu gửi lên vượt quá giới hạn cho phép. Vui lòng tải trực tiếp tệp Excel/CSV."],
    LIMIT_UNEXPECTED_FILE: [400, "Trường tệp tải lên không hợp lệ. Vui lòng gửi tệp trong trường \"file\"."],
    LIMIT_FILE_COUNT: [400, "Chỉ được tải lên một tệp mỗi lần."],
};

const optionalMultipartFile = (req, res, next) => {
    const contentType = req.headers["content-type"] || "";
    if (!contentType.includes("multipart/form-data")) {
        return next();
    }
    return uploadAutoFillSingle.single("file")(req, res, (err) => {
        if (!err) return next();
        console.error("[AutoFill] Upload error:", err?.code || err?.name, err?.message);
        if (err instanceof multer.MulterError) {
            const [status, message] = MULTER_ERROR_RESPONSES[err.code] || [
                400,
                "Dữ liệu tải lên không hợp lệ. Vui lòng kiểm tra lại tệp và thử lại.",
            ];
            return res.status(status).json({ message });
        }
        return res.status(400).json({ message: "Không thể đọc dữ liệu tải lên. Vui lòng thử lại." });
    });
};

/**
 * @swagger
 * /autofill/settings:
 *   get:
 *     summary: Lấy cấu hình bật/tắt phê duyệt của module AutoFill
 *     tags: [AutoFill]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Cấu hình hiện tại của AutoFill
 */
router.get(
    "/autofill/settings",
    authenticateUser,
    authorizeRoles("admin", "staff", "manager", "ceo"),
    getAutoFillSettings
);

/**
 * @swagger
 * /autofill/settings:
 *   put:
 *     summary: Cập nhật cấu hình bật/tắt phê duyệt của module AutoFill (chỉ Admin/CEO)
 *     tags: [AutoFill]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Cập nhật cấu hình thành công
 *       400:
 *         description: Giá trị requireApproval không hợp lệ
 *       403:
 *         description: Không có quyền thay đổi cấu hình
 */
router.put(
    "/autofill/settings",
    authenticateUser,
    authorizeRoles("admin", "ceo"),
    updateAutoFillSettings
);

/**
 * @swagger
 * /autofill/batches:
 *   post:
 *     summary: Tạo batch staging AutoFill từ file Excel/CSV/PDF (server-side parse) hoặc JSON items
 *     tags: [AutoFill]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       201:
 *         description: Tạo batch thành công
 *       400:
 *         description: Cấu trúc cột hoặc dữ liệu đầu vào không hợp lệ
 *       409:
 *         description: Trùng checksum file đã import
 */
router.post(
    "/autofill/batches",
    authenticateUser,
    authorizeRoles("admin", "staff", "manager", "ceo"),
    optionalMultipartFile,
    createAutoFillBatch
);

/**
 * @swagger
 * /autofill/batches:
 *   get:
 *     summary: Danh sách các batch staging AutoFill
 *     tags: [AutoFill]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Danh sách batch
 */
router.get(
    "/autofill/batches",
    authenticateUser,
    authorizeRoles("admin", "staff", "manager", "ceo"),
    getAutoFillBatches
);

/**
 * @swagger
 * /autofill/batches/{id}:
 *   get:
 *     summary: Chi tiết batch staging AutoFill kèm danh sách items đối soát
 *     tags: [AutoFill]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: Chi tiết batch
 */
router.get(
    "/autofill/batches/:id",
    authenticateUser,
    authorizeRoles("admin", "staff", "manager", "ceo"),
    getAutoFillBatchDetail
);

/**
 * @swagger
 * /autofill/batches/{id}:
 *   delete:
 *     summary: Admin/CEO xóa lô staging AutoFill chưa áp dụng vào hệ thống kèm dọn file nguồn
 *     tags: [AutoFill]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: Xóa lô thành công
 *       400:
 *         description: Mã lô không hợp lệ
 *       403:
 *         description: Không có quyền xóa lô
 *       404:
 *         description: Không tìm thấy lô
 *       409:
 *         description: Không thể xóa lô đã cập nhật dữ liệu vào hệ thống
 */
router.delete(
    "/autofill/batches/:id",
    authenticateUser,
    authorizeRoles("admin", "ceo"),
    deleteAutoFillBatch
);

/**
 * @swagger
 * /autofill/items/{id}/review:
 *   put:
 *     summary: Review / chỉnh sửa / chọn áp dụng một item trong batch AutoFill (chặn nếu snapshot đã khóa)
 *     tags: [AutoFill]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: Cập nhật review thành công
 *       409:
 *         description: Batch đã khóa snapshot (CHO_PHE_DUYET / DA_AP_DUNG)
 */
router.put(
    "/autofill/items/:id/review",
    authenticateUser,
    authorizeRoles("admin", "staff", "manager", "ceo"),
    reviewAutoFillItem
);

/**
 * @swagger
 * /autofill/batches/{id}/items/bulk-review:
 *   put:
 *     summary: Review hàng loạt các items trong batch AutoFill trong 1 transaction (chặn nếu snapshot đã khóa)
 *     tags: [AutoFill]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: Cập nhật hàng loạt thành công
 *       409:
 *         description: Batch đã khóa snapshot (CHO_PHE_DUYET / DA_AP_DUNG)
 */
router.put(
    "/autofill/batches/:id/items/bulk-review",
    authenticateUser,
    authorizeRoles("admin", "staff", "manager", "ceo"),
    bulkReviewAutoFillItems
);

/**
 * @swagger
 * /autofill/batches/{id}/submit:
 *   post:
 *     summary: Maker trình duyệt và khóa snapshot batch AutoFill (chuyển sang CHO_PHE_DUYET)
 *     tags: [AutoFill]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: Trình duyệt thành công
 */
router.post(
    "/autofill/batches/:id/submit",
    authenticateUser,
    authorizeRoles("admin", "staff", "manager", "ceo"),
    submitAutoFillBatch
);

/**
 * @swagger
 * /autofill/batches/{id}/reject:
 *   post:
 *     summary: Checker từ chối batch AutoFill kèm lý do (chuyển sang BI_TU_CHOI)
 *     tags: [AutoFill]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: Từ chối batch thành công
 */
router.post(
    "/autofill/batches/:id/reject",
    authenticateUser,
    authorizeRoles("admin", "manager", "ceo"),
    rejectAutoFillBatch
);

/**
 * @swagger
 * /autofill/batches/{id}/revise:
 *   post:
 *     summary: Mở khóa batch để hiệu chỉnh lại (tăng revision, chuyển về CHO_DOI_SOAT)
 *     tags: [AutoFill]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: Mở khóa hiệu chỉnh thành công
 */
router.post(
    "/autofill/batches/:id/revise",
    authenticateUser,
    authorizeRoles("admin", "staff", "manager", "ceo"),
    reviseAutoFillBatch
);

/**
 * @swagger
 * /autofill/batches/{id}/audit-logs:
 *   get:
 *     summary: Lấy lịch sử audit log bất biến của batch AutoFill
 *     tags: [AutoFill]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: Danh sách audit logs
 */
router.get(
    "/autofill/batches/:id/audit-logs",
    authenticateUser,
    authorizeRoles("admin", "staff", "manager", "ceo"),
    getAutoFillBatchAuditLogs
);

/**
 * @swagger
 * /autofill/batches/{id}/apply:
 *   post:
 *     summary: Checker phê duyệt và áp dụng All-or-Nothing vào DB chính (4 mắt + FOR UPDATE + Optimistic Locking)
 *     tags: [AutoFill]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: Áp dụng thành công, trả về commitCode
 *       403:
 *         description: Vi phạm nguyên tắc 4 mắt (người trình tự duyệt)
 *       409:
 *         description: Lô đã áp dụng hoặc xung đột Optimistic Locking
 */
router.post(
    "/autofill/batches/:id/apply",
    authenticateUser,
    authorizeApplyRoles,
    applyAutoFillBatch
);

export default router;
