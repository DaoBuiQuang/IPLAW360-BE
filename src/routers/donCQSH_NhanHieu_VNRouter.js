import express from "express";
import {
    addApplicationCQNHVN,
    getAllApplicationCQ_VN,
    getApplicationCQ_VNDetail,
    updateApplicationCQ_VN,
    deleteApplicationCQ_VN,
    savePhanHoiCQSH_VN,
    deletePhanHoiCQSH_VN,
    addGCN_CQ_NHVN,
    getAllGCN_CQ_VN,
    getGCN_CQ_VNDetail,
    updateGCN_CQ_VN,
    deleteGCN_CQ_VN,
    savePhanHoiCQSH_GCN_VN,
    deletePhanHoiCQSH_GCN_VN,
} from "../controllers/NH_CQSH/donCQSH_NHController.js";
import { authenticateUser, authorizeRoles } from "../middleware/authMiddleware.js";

const router = express.Router();

// =========================================================
// ĐƠN ĐĂNG KÝ CHUYỂN QUYỀN SỞ HỮU (VN)
// =========================================================
router.post(
    "/application_cq_nh_vn/add",
    authenticateUser,
    authorizeRoles("admin", "staff"),
    addApplicationCQNHVN
);

router.post(
    "/application_cq_nh_vn/list",
    authenticateUser,
    authorizeRoles("admin", "staff", "trainee"),
    getAllApplicationCQ_VN
);

router.post(
    "/application_cq_nh_vn/detail",
    authenticateUser,
    authorizeRoles("admin", "staff", "trainee"),
    getApplicationCQ_VNDetail
);
router.get(
    "/application_cq_nh_vn/detail/:id",
    authenticateUser,
    authorizeRoles("admin", "staff", "trainee"),
    getApplicationCQ_VNDetail
);

router.put(
    "/application_cq_nh_vn/update",
    authenticateUser,
    authorizeRoles("admin", "staff"),
    updateApplicationCQ_VN
);

router.post(
    "/application_cq_nh_vn/update",
    authenticateUser,
    authorizeRoles("admin", "staff"),
    updateApplicationCQ_VN
);

router.put(
    "/application_cq_nh_vn/edit",
    authenticateUser,
    authorizeRoles("admin", "staff"),
    updateApplicationCQ_VN
);

router.post(
    "/application_cq_nh_vn/approve",
    authenticateUser,
    authorizeRoles("admin", "staff"),
    updateApplicationCQ_VN
);

router.post(
    "/application_cq_nh_vn/delete",
    authenticateUser,
    authorizeRoles("admin", "staff"),
    deleteApplicationCQ_VN
);
router.delete(
    "/application_cq_nh_vn/delete/:id",
    authenticateUser,
    authorizeRoles("admin", "staff"),
    deleteApplicationCQ_VN
);

router.post(
    "/application_cq_nh_vn/phan-hoi/save",
    authenticateUser,
    authorizeRoles("admin", "staff"),
    savePhanHoiCQSH_VN
);

router.post(
    "/application_cq_nh_vn/phan-hoi/delete",
    authenticateUser,
    authorizeRoles("admin", "staff"),
    deletePhanHoiCQSH_VN
);
router.delete(
    "/application_cq_nh_vn/phan-hoi/:phanHoiId",
    authenticateUser,
    authorizeRoles("admin", "staff"),
    deletePhanHoiCQSH_VN
);

// =========================================================
// GIẤY CHỨNG NHẬN CHUYỂN QUYỀN SỞ HỮU (GCN_CQ_NH_VN)
// =========================================================

/**
 * @swagger
 * /gcn_cq_nh_vn/add:
 *   post:
 *     summary: Tạo tờ khai chuyển quyền sở hữu GCN nhãn hiệu Việt Nam (Mẫu số 02 - phần Chuyển nhượng)
 *     tags: [Application CQSH VN]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       201:
 *         description: Tạo tờ khai thành công
 */
router.post(
    "/gcn_cq_nh_vn/add",
    authenticateUser,
    authorizeRoles("admin", "staff"),
    addGCN_CQ_NHVN
);

/**
 * @swagger
 * /gcn_cq_nh_vn/list:
 *   post:
 *     summary: Lấy danh sách hồ sơ chuyển quyền sở hữu GCN nhãn hiệu Việt Nam
 *     tags: [Application CQSH VN]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               searchText:
 *                 type: string
 *               soBang:
 *                 type: string
 *               customerName:
 *                 type: string
 *               partnerName:
 *                 type: string
 *               brandName:
 *                 type: string
 *               loaiThayDoi:
 *                 type: string
 *                 enum: [CHUYEN_NHUONG, THUA_KE_KE_THUA]
 *               phamViChuyenNhuong:
 *                 type: string
 *                 enum: [TOAN_BO, MOT_PHAN]
 *               trangThaiDuyet:
 *                 type: integer
 *                 enum: [0, 1, 2]
 *               hanTraLoiFilter:
 *                 type: string
 *                 enum: ['<3', '<7', '<15', '<30', 'overdue']
 *               sortByHanTraLoi:
 *                 type: string
 *                 enum: [asc, desc]
 *               selectedField:
 *                 type: string
 *                 enum: [ngayYeuCau, ngayGhiNhanCQ, hanTraLoi]
 *               fromDate:
 *                 type: string
 *                 format: date
 *               toDate:
 *                 type: string
 *                 format: date
 *               pageIndex:
 *                 type: integer
 *                 default: 1
 *               pageSize:
 *                 type: integer
 *                 default: 20
 *     responses:
 *       200:
 *         description: Lấy danh sách thành công
 */
router.post(
    "/gcn_cq_nh_vn/list",
    authenticateUser,
    authorizeRoles("admin", "staff", "trainee"),
    getAllGCN_CQ_VN
);

/**
 * @swagger
 * /gcn_cq_nh_vn/detail:
 *   post:
 *     summary: Lấy chi tiết hồ sơ chuyển quyền sở hữu GCN nhãn hiệu Việt Nam
 *     tags: [Application CQSH VN]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Lấy chi tiết thành công
 */
router.post(
    "/gcn_cq_nh_vn/detail",
    authenticateUser,
    authorizeRoles("admin", "staff", "trainee"),
    getGCN_CQ_VNDetail
);

/**
 * @swagger
 * /gcn_cq_nh_vn/detail/{id}:
 *   get:
 *     summary: Lấy chi tiết hồ sơ chuyển quyền sở hữu GCN nhãn hiệu Việt Nam theo path param id
 *     tags: [Application CQSH VN]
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
 *         description: Lấy chi tiết thành công
 */
router.get(
    "/gcn_cq_nh_vn/detail/:id",
    authenticateUser,
    authorizeRoles("admin", "staff", "trainee"),
    getGCN_CQ_VNDetail
);

/**
 * @swagger
 * /gcn_cq_nh_vn/update:
 *   put:
 *     summary: Cập nhật / Duyệt (0/1/2) hồ sơ chuyển quyền sở hữu GCN nhãn hiệu Việt Nam
 *     tags: [Application CQSH VN]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Cập nhật thành công
 */
router.put(
    "/gcn_cq_nh_vn/update",
    authenticateUser,
    authorizeRoles("admin", "staff"),
    updateGCN_CQ_VN
);

router.post(
    "/gcn_cq_nh_vn/update",
    authenticateUser,
    authorizeRoles("admin", "staff"),
    updateGCN_CQ_VN
);

router.put(
    "/gcn_cq_nh_vn/edit",
    authenticateUser,
    authorizeRoles("admin", "staff"),
    updateGCN_CQ_VN
);

router.post(
    "/gcn_cq_nh_vn/approve",
    authenticateUser,
    authorizeRoles("admin", "staff"),
    updateGCN_CQ_VN
);

/**
 * @swagger
 * /gcn_cq_nh_vn/delete:
 *   post:
 *     summary: Xóa hồ sơ chuyển quyền sở hữu GCN nhãn hiệu Việt Nam
 *     tags: [Application CQSH VN]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Xóa thành công
 */
router.post(
    "/gcn_cq_nh_vn/delete",
    authenticateUser,
    authorizeRoles("admin", "staff"),
    deleteGCN_CQ_VN
);

/**
 * @swagger
 * /gcn_cq_nh_vn/delete/{id}:
 *   delete:
 *     summary: Xóa hồ sơ chuyển quyền sở hữu GCN nhãn hiệu Việt Nam theo path param id
 *     tags: [Application CQSH VN]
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
 *         description: Xóa thành công
 */
router.delete(
    "/gcn_cq_nh_vn/delete/:id",
    authenticateUser,
    authorizeRoles("admin", "staff"),
    deleteGCN_CQ_VN
);

/**
 * @swagger
 * /gcn_cq_nh_vn/phan-hoi/save:
 *   post:
 *     summary: Thêm / cập nhật vòng phản hồi với Cục SHTT cho Hồ sơ chuyển quyền GCN VN
 *     tags: [Application CQSH VN]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Lưu vòng phản hồi thành công
 */
router.post(
    "/gcn_cq_nh_vn/phan-hoi/save",
    authenticateUser,
    authorizeRoles("admin", "staff"),
    savePhanHoiCQSH_GCN_VN
);

/**
 * @swagger
 * /gcn_cq_nh_vn/phan-hoi/delete:
 *   post:
 *     summary: Xóa vòng phản hồi với Cục SHTT của Hồ sơ chuyển quyền GCN VN
 *     tags: [Application CQSH VN]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Xóa vòng phản hồi thành công
 */
router.post(
    "/gcn_cq_nh_vn/phan-hoi/delete",
    authenticateUser,
    authorizeRoles("admin", "staff"),
    deletePhanHoiCQSH_GCN_VN
);
router.delete(
    "/gcn_cq_nh_vn/phan-hoi/:phanHoiId",
    authenticateUser,
    authorizeRoles("admin", "staff"),
    deletePhanHoiCQSH_GCN_VN
);

export default router;
