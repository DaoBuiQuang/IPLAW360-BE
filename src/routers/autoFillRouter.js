import express from "express";
import { authenticateUser, authorizeRoles } from "../middleware/authMiddleware.js";
import { uploadMemorySingle } from "../middleware/upload.js";
import {
    applyAutoFillBatch,
    bulkReviewAutoFillItems,
    createAutoFillBatch,
    getAutoFillBatchAuditLogs,
    getAutoFillBatchDetail,
    getAutoFillBatches,
    rejectAutoFillBatch,
    reviewAutoFillItem,
    reviseAutoFillBatch,
    submitAutoFillBatch,
} from "../controllers/autoFillController.js";

const router = express.Router();

const authorizeApplyRoles = (req, res, next) => {
    const allowed = ["admin", "manager", "ceo"];
    if (process.env.AUTOFILL_ALLOW_STAFF_SELF_APPROVE === "true") {
        allowed.push("staff");
    }
    return authorizeRoles(...allowed)(req, res, next);
};

// Hỗ trợ cả JSON lẫn multipart/form-data (file Excel/CSV/PDF)
const optionalMultipartFile = (req, res, next) => {
    const contentType = req.headers["content-type"] || "";
    if (contentType.includes("multipart/form-data")) {
        return uploadMemorySingle.single("file")(req, res, next);
    }
    return next();
};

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
