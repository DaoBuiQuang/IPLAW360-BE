import express from "express";
import { authenticateUser, authorizeRoles } from "../middleware/authMiddleware.js";
import {
    addApplicationSD_GCN_NHVN,
    deleteApplication_SD_GCN_VN,
    deletePhanHoiSuaDoiGCN_VN,
    getAllApplication_SD_GCN_VN,
    getApplication_SD_GCN_VNDetail,
    savePhanHoiSuaDoiGCN_VN,
    updateApplication_SD_GCN_VN,
} from "../controllers/NH_VN_SD/donSuaDoiGCN_NH_VNController.js";

const router = express.Router();

// =========================================================================
// 1. Prefix chuẩn mới: /gcn_nh_sd_vn/...
// =========================================================================

/**
 * @swagger
 * /gcn_nh_sd_vn/add:
 *   post:
 *     summary: Tạo tờ khai sửa đổi GCN nhãn hiệu Việt Nam mới (Mẫu số 02 - phần Sửa đổi)
 *     tags: [Application SD GCN VN]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       201:
 *         description: Tạo đơn thành công
 */
router.post("/gcn_nh_sd_vn/add", authenticateUser, authorizeRoles("admin", "staff"), addApplicationSD_GCN_NHVN);

/**
 * @swagger
 * /gcn_nh_sd_vn/list:
 *   post:
 *     summary: Lấy danh sách tờ khai sửa đổi GCN nhãn hiệu Việt Nam
 *     tags: [Application SD GCN VN]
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
 *                 enum: [ngayYeuCau, ngayGhiNhanSuaDoi, hanTraLoi]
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
router.post("/gcn_nh_sd_vn/list", authenticateUser, authorizeRoles("admin", "staff", "trainee"), getAllApplication_SD_GCN_VN);

/**
 * @swagger
 * /gcn_nh_sd_vn/detail:
 *   post:
 *     summary: Lấy chi tiết tờ khai sửa đổi GCN nhãn hiệu Việt Nam
 *     tags: [Application SD GCN VN]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Lấy chi tiết thành công
 */
router.post("/gcn_nh_sd_vn/detail", authenticateUser, authorizeRoles("admin", "staff", "trainee"), getApplication_SD_GCN_VNDetail);

/**
 * @swagger
 * /gcn_nh_sd_vn/detail/{id}:
 *   get:
 *     summary: Lấy chi tiết tờ khai sửa đổi GCN nhãn hiệu Việt Nam theo path param id
 *     tags: [Application SD GCN VN]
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
router.get("/gcn_nh_sd_vn/detail/:id", authenticateUser, authorizeRoles("admin", "staff", "trainee"), getApplication_SD_GCN_VNDetail);

/**
 * @swagger
 * /gcn_nh_sd_vn/update:
 *   put:
 *     summary: Cập nhật / Duyệt (0/1/2) tờ khai sửa đổi GCN nhãn hiệu Việt Nam
 *     tags: [Application SD GCN VN]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Cập nhật thành công
 */
router.put("/gcn_nh_sd_vn/update", authenticateUser, authorizeRoles("admin", "staff"), updateApplication_SD_GCN_VN);
router.post("/gcn_nh_sd_vn/update", authenticateUser, authorizeRoles("admin", "staff"), updateApplication_SD_GCN_VN);
router.put("/gcn_nh_sd_vn/edit", authenticateUser, authorizeRoles("admin", "staff"), updateApplication_SD_GCN_VN);
router.post("/gcn_nh_sd_vn/edit", authenticateUser, authorizeRoles("admin", "staff"), updateApplication_SD_GCN_VN);
router.post("/gcn_nh_sd_vn/approve", authenticateUser, authorizeRoles("admin", "staff"), updateApplication_SD_GCN_VN);
router.put("/gcn_nh_sd_vn/approve", authenticateUser, authorizeRoles("admin", "staff"), updateApplication_SD_GCN_VN);

router.post("/gcn_nh_sd_vn/delete", authenticateUser, authorizeRoles("admin", "staff"), deleteApplication_SD_GCN_VN);
router.delete("/gcn_nh_sd_vn/delete/:id", authenticateUser, authorizeRoles("admin", "staff"), deleteApplication_SD_GCN_VN);

/**
 * @swagger
 * /gcn_nh_sd_vn/phan-hoi/save:
 *   post:
 *     summary: Thêm / cập nhật vòng phản hồi với Cục SHTT cho Tờ khai sửa đổi GCN VN
 *     tags: [Application SD GCN VN]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Lưu vòng phản hồi thành công
 */
router.post("/gcn_nh_sd_vn/phan-hoi/save", authenticateUser, authorizeRoles("admin", "staff"), savePhanHoiSuaDoiGCN_VN);

/**
 * @swagger
 * /gcn_nh_sd_vn/phan-hoi/delete:
 *   post:
 *     summary: Xóa vòng phản hồi với Cục SHTT của Tờ khai sửa đổi GCN VN
 *     tags: [Application SD GCN VN]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Xóa vòng phản hồi thành công
 */
router.post("/gcn_nh_sd_vn/phan-hoi/delete", authenticateUser, authorizeRoles("admin", "staff"), deletePhanHoiSuaDoiGCN_VN);
router.delete("/gcn_nh_sd_vn/phan-hoi/:phanHoiId", authenticateUser, authorizeRoles("admin", "staff"), deletePhanHoiSuaDoiGCN_VN);

// =========================================================================
// 2. Prefix tương thích ngược: /application_sd_gcn_nh_vn/...
// =========================================================================
router.post("/application_sd_gcn_nh_vn/add", authenticateUser, authorizeRoles("admin", "staff"), addApplicationSD_GCN_NHVN);
router.post("/application_sd_gcn_nh_vn/list", authenticateUser, authorizeRoles("admin", "staff", "trainee"), getAllApplication_SD_GCN_VN);
router.post("/application_sd_gcn_nh_vn/detail", authenticateUser, authorizeRoles("admin", "staff", "trainee"), getApplication_SD_GCN_VNDetail);
router.get("/application_sd_gcn_nh_vn/detail/:id", authenticateUser, authorizeRoles("admin", "staff", "trainee"), getApplication_SD_GCN_VNDetail);
router.put("/application_sd_gcn_nh_vn/update", authenticateUser, authorizeRoles("admin", "staff"), updateApplication_SD_GCN_VN);
router.post("/application_sd_gcn_nh_vn/update", authenticateUser, authorizeRoles("admin", "staff"), updateApplication_SD_GCN_VN);
router.put("/application_sd_gcn_nh_vn/edit", authenticateUser, authorizeRoles("admin", "staff"), updateApplication_SD_GCN_VN);
router.post("/application_sd_gcn_nh_vn/edit", authenticateUser, authorizeRoles("admin", "staff"), updateApplication_SD_GCN_VN);
router.post("/application_sd_gcn_nh_vn/approve", authenticateUser, authorizeRoles("admin", "staff"), updateApplication_SD_GCN_VN);
router.put("/application_sd_gcn_nh_vn/approve", authenticateUser, authorizeRoles("admin", "staff"), updateApplication_SD_GCN_VN);
router.post("/application_sd_gcn_nh_vn/delete", authenticateUser, authorizeRoles("admin", "staff"), deleteApplication_SD_GCN_VN);
router.delete("/application_sd_gcn_nh_vn/delete/:id", authenticateUser, authorizeRoles("admin", "staff"), deleteApplication_SD_GCN_VN);
router.post("/application_sd_gcn_nh_vn/phan-hoi/save", authenticateUser, authorizeRoles("admin", "staff"), savePhanHoiSuaDoiGCN_VN);
router.post("/application_sd_gcn_nh_vn/phan-hoi/delete", authenticateUser, authorizeRoles("admin", "staff"), deletePhanHoiSuaDoiGCN_VN);
router.delete("/application_sd_gcn_nh_vn/phan-hoi/:phanHoiId", authenticateUser, authorizeRoles("admin", "staff"), deletePhanHoiSuaDoiGCN_VN);

export default router;
