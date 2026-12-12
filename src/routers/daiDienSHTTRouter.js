import express from "express";
import { authenticateUser, authorizeRoles } from "../middleware/authMiddleware.js";
import {
    addDaiDienSHTT,
    deleteDaiDienSHTT,
    getDaiDienSHTTDetail,
    getDaiDienSHTTList,
    getDaiDienSHTTShortlist,
    getIncompleteDaiDienSHTTSummary,
    updateDaiDienSHTT,
} from "../controllers/daiDienSHTTController.js";

const router = express.Router();

/**
 * @swagger
 * /dai-dien-shtt/list:
 *   post:
 *     summary: Lấy danh sách tổ chức đại diện SHCN
 *     tags: [Đại diện SHTT]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Danh sách đại diện SHTT
 */
router.post("/dai-dien-shtt/list", authenticateUser, getDaiDienSHTTList);

/**
 * @swagger
 * /dai-dien-shtt/shortlist:
 *   post:
 *     summary: Lấy danh sách rút gọn tổ chức đại diện SHCN cho dropdown
 *     tags: [Đại diện SHTT]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Shortlist đại diện SHTT
 */
router.post("/dai-dien-shtt/shortlist", authenticateUser, getDaiDienSHTTShortlist);

/**
 * @swagger
 * /dai-dien-shtt/detail:
 *   post:
 *     summary: Chi tiết tổ chức đại diện SHCN
 *     tags: [Đại diện SHTT]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Chi tiết đại diện SHTT
 */
router.post("/dai-dien-shtt/detail", authenticateUser, getDaiDienSHTTDetail);
router.get("/dai-dien-shtt/detail/:id", authenticateUser, getDaiDienSHTTDetail);

/**
 * @swagger
 * /dai-dien-shtt/add:
 *   post:
 *     summary: Thêm tổ chức đại diện SHCN
 *     tags: [Đại diện SHTT]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       201:
 *         description: Thêm thành công
 */
router.post("/dai-dien-shtt/add", authenticateUser, authorizeRoles("admin", "staff"), addDaiDienSHTT);

/**
 * @swagger
 * /dai-dien-shtt/update:
 *   put:
 *     summary: Cập nhật tổ chức đại diện SHCN
 *     tags: [Đại diện SHTT]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Cập nhật thành công
 */
router.put("/dai-dien-shtt/update", authenticateUser, authorizeRoles("admin", "staff"), updateDaiDienSHTT);

/**
 * @swagger
 * /dai-dien-shtt/delete:
 *   post:
 *     summary: Xóa mềm tổ chức đại diện SHCN
 *     tags: [Đại diện SHTT]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Xóa thành công
 */
router.post("/dai-dien-shtt/delete", authenticateUser, authorizeRoles("admin", "staff"), deleteDaiDienSHTT);
router.delete("/dai-dien-shtt/delete/:id", authenticateUser, authorizeRoles("admin", "staff"), deleteDaiDienSHTT);

/**
 * @swagger
 * /dai-dien-shtt/incomplete-summary:
 *   get:
 *     summary: Thống kê đại diện SHTT chưa đủ mã số hoặc địa chỉ (chỉ Admin)
 *     tags: [Đại diện SHTT]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Thống kê đại diện còn thiếu thông tin
 */
router.get("/dai-dien-shtt/incomplete-summary", authenticateUser, authorizeRoles("admin"), getIncompleteDaiDienSHTTSummary);

export default router;
