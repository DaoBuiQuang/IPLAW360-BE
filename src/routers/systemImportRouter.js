import express from "express";
import multer from "multer";
import { authenticateUser, authorizeRoles } from "../middleware/authMiddleware.js";
import { uploadAutoFillSingle } from "../middleware/upload.js";
import { authorizeApplyRoles } from "./autoFillRouter.js";
import {
    applySystemImportBatch,
    bulkReviewSystemImportItems,
    createSystemImportBatch,
    deleteSystemImportBatch,
    getSystemImportBatchAuditLogs,
    getSystemImportBatchDetail,
    getSystemImportBatches,
    rejectSystemImportBatch,
    resolveSystemImportRef,
    reviewSystemImportItem,
    reviseSystemImportBatch,
    submitSystemImportBatch,
} from "../controllers/systemImportController.js";

const router = express.Router();

const MULTER_ERROR_RESPONSES = {
    LIMIT_FILE_SIZE: [413, "Tệp tải lên vượt quá dung lượng cho phép (tối đa 20 MB)."],
    LIMIT_FIELD_VALUE: [413, "Dữ liệu gửi lên vượt quá giới hạn cho phép."],
    LIMIT_UNEXPECTED_FILE: [400, 'Trường tệp tải lên không hợp lệ. Vui lòng gửi tệp trong trường "file".'],
    LIMIT_FILE_COUNT: [400, "Chỉ được tải lên một tệp mỗi lần."],
};

const handleSpreadsheetUpload = (req, res, next) =>
    uploadAutoFillSingle.single("file")(req, res, (err) => {
        if (!err) return next();
        if (err instanceof multer.MulterError) {
            const [status, message] = MULTER_ERROR_RESPONSES[err.code] || [
                400,
                "Dữ liệu tải lên không hợp lệ. Vui lòng kiểm tra lại tệp.",
            ];
            return res.status(status).json({ message });
        }
        return res.status(400).json({ message: "Không thể đọc dữ liệu tải lên. Vui lòng thử lại." });
    });

/**
 * @swagger
 * /system-import/batches:
 *   post:
 *     summary: Upload file Excel/CSV để tạo lô staging Import Đối tác / Khách hàng
 *     tags: [SystemImport]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             required: [file, loaiDoiTuong]
 *             properties:
 *               file:
 *                 type: string
 *                 format: binary
 *               loaiDoiTuong:
 *                 type: string
 *                 enum: [DOI_TAC, KHACH_HANG]
 *               sheetName:
 *                 type: string
 *               ghiChu:
 *                 type: string
 *               forceReimport:
 *                 type: boolean
 *     responses:
 *       201:
 *         description: Tạo lô staging thành công
 *       400:
 *         description: Thiếu cột bắt buộc hoặc tệp không hợp lệ
 *       409:
 *         description: Trùng checksum file theo loaiDoiTuong
 */
router.post(
    "/system-import/batches",
    authenticateUser,
    authorizeRoles("admin", "ceo", "manager", "staff"),
    handleSpreadsheetUpload,
    createSystemImportBatch
);

/**
 * @swagger
 * /system-import/batches:
 *   get:
 *     summary: Danh sách lô Import Đối tác / Khách hàng
 *     tags: [SystemImport]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: loaiDoiTuong
 *         schema:
 *           type: string
 *           enum: [DOI_TAC, KHACH_HANG]
 *       - in: query
 *         name: trangThaiBatch
 *         schema:
 *           type: string
 *       - in: query
 *         name: searchText
 *         schema:
 *           type: string
 *       - in: query
 *         name: pageIndex
 *         schema:
 *           type: integer
 *           default: 1
 *       - in: query
 *         name: pageSize
 *         schema:
 *           type: integer
 *           default: 20
 *           maximum: 100
 *     responses:
 *       200:
 *         description: Danh sách lô
 */
router.get(
    "/system-import/batches",
    authenticateUser,
    authorizeRoles("admin", "ceo", "manager", "staff"),
    getSystemImportBatches
);

/**
 * @swagger
 * /system-import/batches/{id}:
 *   get:
 *     summary: Chi tiết lô Import Hệ thống kèm danh sách items phân trang và summary
 *     tags: [SystemImport]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *       - in: query
 *         name: trangThaiDoiSoat
 *         schema:
 *           type: string
 *       - in: query
 *         name: matchStatus
 *         schema:
 *           type: string
 *       - in: query
 *         name: searchText
 *         schema:
 *           type: string
 *       - in: query
 *         name: pageIndex
 *         schema:
 *           type: integer
 *           default: 1
 *       - in: query
 *         name: pageSize
 *         schema:
 *           type: integer
 *           default: 50
 *           maximum: 500
 *     responses:
 *       200:
 *         description: Chi tiết lô và danh sách items
 *       400:
 *         description: Lô không thuộc module Import Hệ thống
 *       404:
 *         description: Không tìm thấy lô
 */
router.get(
    "/system-import/batches/:id",
    authenticateUser,
    authorizeRoles("admin", "ceo", "manager", "staff"),
    getSystemImportBatchDetail
);

/**
 * @swagger
 * /system-import/items/{id}/review:
 *   put:
 *     summary: Hiệu chỉnh và đối chiếu lại 1 item trong lô Import Hệ thống
 *     tags: [SystemImport]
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
 *         description: Đã lưu hiệu chỉnh
 *       400:
 *         description: Dữ liệu không hợp lệ hoặc thiếu selectedOverwriteFields
 *       409:
 *         description: Lô đang bị khóa snapshot
 */
router.put(
    "/system-import/items/:id/review",
    authenticateUser,
    authorizeRoles("admin", "ceo", "manager", "staff"),
    reviewSystemImportItem
);

/**
 * @swagger
 * /system-import/batches/{id}/items/bulk-review:
 *   put:
 *     summary: Cập nhật hàng loạt items trong 1 transaction (tối đa 1.000 itemIds/lần)
 *     tags: [SystemImport]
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
 *         description: Đã cập nhật hàng loạt
 *       409:
 *         description: Lô đang bị khóa snapshot
 */
router.put(
    "/system-import/batches/:id/items/bulk-review",
    authenticateUser,
    authorizeRoles("admin", "ceo", "manager", "staff"),
    bulkReviewSystemImportItems
);

/**
 * @swagger
 * /system-import/batches/{id}/submit:
 *   post:
 *     summary: Trình duyệt lô Import Hệ thống và khóa snapshot
 *     tags: [SystemImport]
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
 *         description: Đã trình phê duyệt
 *       400:
 *         description: Còn dòng lỗi hoặc xung đột chưa xử lý
 */
router.post(
    "/system-import/batches/:id/submit",
    authenticateUser,
    authorizeRoles("admin", "ceo", "manager", "staff"),
    submitSystemImportBatch
);

/**
 * @swagger
 * /system-import/batches/{id}/apply:
 *   post:
 *     summary: Áp dụng lô Import Hệ thống vào DoiTac / KhachHangCuoi (row lock + optimistic lock)
 *     tags: [SystemImport]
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
 *         description: Áp dụng thành công
 *       403:
 *         description: Không đủ quyền khi chế độ phê duyệt đang bật
 *       409:
 *         description: Xung đột dữ liệu (APPLY_CONFLICT) hoặc đã áp dụng
 */
router.post(
    "/system-import/batches/:id/apply",
    authenticateUser,
    authorizeApplyRoles,
    applySystemImportBatch
);

/**
 * @swagger
 * /system-import/batches/{id}/reject:
 *   post:
 *     summary: Từ chối lô đang chờ phê duyệt và mở khóa snapshot
 *     tags: [SystemImport]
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
 *         description: Đã từ chối lô
 *       400:
 *         description: Thiếu lý do từ chối
 *       409:
 *         description: Lô không ở trạng thái CHO_PHE_DUYET
 */
router.post(
    "/system-import/batches/:id/reject",
    authenticateUser,
    authorizeRoles("admin", "ceo", "manager"),
    rejectSystemImportBatch
);

/**
 * @swagger
 * /system-import/batches/{id}/revise:
 *   post:
 *     summary: Mở lại hiệu chỉnh lô từ BI_TU_CHOI (hoặc CHO_PHE_DUYET bởi admin/ceo/manager)
 *     tags: [SystemImport]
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
 *         description: Đã mở lại hiệu chỉnh
 *       403:
 *         description: Không có quyền mở lại lô đang chờ duyệt
 */
router.post(
    "/system-import/batches/:id/revise",
    authenticateUser,
    authorizeRoles("admin", "ceo", "manager", "staff"),
    reviseSystemImportBatch
);

/**
 * @swagger
 * /system-import/batches/{id}:
 *   delete:
 *     summary: Xóa lô Import Hệ thống chưa áp dụng kèm dọn file nguồn
 *     tags: [SystemImport]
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
 *       409:
 *         description: Không thể xóa lô đã áp dụng vào hệ thống
 */
router.delete(
    "/system-import/batches/:id",
    authenticateUser,
    authorizeRoles("admin", "ceo"),
    deleteSystemImportBatch
);

/**
 * @swagger
 * /system-import/batches/{id}/resolve-ref:
 *   post:
 *     summary: Xử lý hàng loạt một danh mục chưa khớp (maDoiTac, maNhanSu, maNganhNghe, maQuocGia) cho lô KHACH_HANG
 *     tags: [SystemImport]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [field, rawValue, mode]
 *             properties:
 *               field:
 *                 type: string
 *                 enum: [maDoiTac, maNhanSu, maNganhNghe, maQuocGia]
 *               rawValue:
 *                 type: string
 *               mode:
 *                 type: string
 *                 enum: [MAP_EXISTING, CREATE_PARTNER, CLEAR_FIELD]
 *               targetCode:
 *                 type: string
 *               partnerData:
 *                 type: object
 *                 properties:
 *                   maDoiTac:
 *                     type: string
 *                   tenDoiTac:
 *                     type: string
 *                   maQuocGia:
 *                     type: string
 *                   nguoiLienHe:
 *                     type: string
 *                   diaChi:
 *                     type: string
 *                   sdt:
 *                     type: string
 *                   email:
 *                     type: string
 *                   moTa:
 *                     type: string
 *                   ghiChu:
 *                     type: string
 *     responses:
 *       200:
 *         description: Đã xử lý nhóm danh mục chưa khớp thành công
 *       400:
 *         description: Tham số hoặc dữ liệu tạo đối tác không hợp lệ
 *       404:
 *         description: Không tìm thấy lô hoặc dòng cần xử lý
 *       409:
 *         description: Lô đang khóa snapshot hoặc mã đối tác đã tồn tại
 */
router.post(
    "/system-import/batches/:id/resolve-ref",
    authenticateUser,
    authorizeRoles("admin", "ceo", "manager", "staff"),
    resolveSystemImportRef
);

/**
 * @swagger
 * /system-import/batches/{id}/audit-logs:
 *   get:
 *     summary: Lấy nhật ký thao tác AutoFillAuditLog của lô Import Hệ thống
 *     tags: [SystemImport]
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
    "/system-import/batches/:id/audit-logs",
    authenticateUser,
    authorizeRoles("admin", "ceo", "manager", "staff"),
    getSystemImportBatchAuditLogs
);

export default router;
