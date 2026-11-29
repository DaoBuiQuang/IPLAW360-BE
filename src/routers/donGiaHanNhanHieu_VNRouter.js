import express from "express";
import { authenticateUser, authorizeRoles } from "../middleware/authMiddleware.js";
import {
    createApplication_GH_VN,
    deleteApplication_GH_VN,
    deletePhanHoiGiaHan_VN,
    getAllApplication_GH_VN,
    getApplicationById_GH_VN,
    getFullApplicationDetail_GH_VN,
    savePhanHoiGiaHan_VN,
    updateApplication_GH_VN,
} from "../controllers/NH_VN_GH/giaHanNhanHieu_VNController.js";

const router = express.Router();

/**
 * @swagger
 * /application_gh_nh_vn/list:
 *   post:
 *     summary: Lấy danh sách đơn gia hạn GCN nhãn hiệu Việt Nam (Mẫu số 01)
 *     tags: [Application GH VN]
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
 *               phamViGiaHan:
 *                 type: string
 *                 enum: [TOAN_BO, MOT_PHAN]
 *               hanTraLoiFilter:
 *                 type: string
 *                 enum: ['<3', '<7', '<15', '<30', 'overdue']
 *               sortByHanTraLoi:
 *                 type: string
 *                 enum: [asc, desc]
 *               selectedField:
 *                 type: string
 *                 enum: [ngayNopYCGiaHan, ngayChapThuan, ngayDangBa, hanTraLoi]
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
router.post("/application_gh_nh_vn/list", authenticateUser, authorizeRoles("admin", "staff", "trainee"), getAllApplication_GH_VN);

/**
 * @swagger
 * /application_gh_nh_vn/add:
 *   post:
 *     summary: Tạo đơn gia hạn GCN nhãn hiệu Việt Nam mới (Mẫu số 01)
 *     tags: [Application GH VN]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - idGCN_NH
 *             properties:
 *               idGCN_NH:
 *                 type: integer
 *               soDon:
 *                 type: string
 *               maHoSoTTHC:
 *                 type: string
 *               phamViGiaHan:
 *                 type: string
 *                 enum: [TOAN_BO, MOT_PHAN]
 *               noiDungGiaHanMotPhan:
 *                 type: string
 *               trangThaiDuyet:
 *                 type: integer
 *                 enum: [0, 1, 2]
 *               duLieuToKhai:
 *                 type: object
 *     responses:
 *       201:
 *         description: Tạo đơn gia hạn thành công
 */
router.post("/application_gh_nh_vn/add", authenticateUser, authorizeRoles("admin", "staff"), createApplication_GH_VN);

/**
 * @swagger
 * /application_gh_nh_vn/detail:
 *   post:
 *     summary: Lấy chi tiết đơn gia hạn GCN nhãn hiệu Việt Nam
 *     tags: [Application GH VN]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               id:
 *                 type: integer
 *     responses:
 *       200:
 *         description: Lấy chi tiết thành công
 */
router.post("/application_gh_nh_vn/detail", authenticateUser, authorizeRoles("admin", "staff", "trainee"), getApplicationById_GH_VN);

/**
 * @swagger
 * /application_gh_nh_vn/detail/{id}:
 *   get:
 *     summary: Lấy chi tiết đơn gia hạn GCN nhãn hiệu Việt Nam theo path param id
 *     tags: [Application GH VN]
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
router.get("/application_gh_nh_vn/detail/:id", authenticateUser, authorizeRoles("admin", "staff", "trainee"), getApplicationById_GH_VN);

/**
 * @swagger
 * /application_gh_nh_vn/fulldetail:
 *   post:
 *     summary: Lấy chi tiết đầy đủ đơn gia hạn GCN nhãn hiệu Việt Nam
 *     tags: [Application GH VN]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Lấy chi tiết đầy đủ thành công
 */
router.post("/application_gh_nh_vn/fulldetail", authenticateUser, authorizeRoles("admin", "staff", "trainee"), getFullApplicationDetail_GH_VN);

/**
 * @swagger
 * /application_gh_nh_vn/update:
 *   put:
 *     summary: Cập nhật / Duyệt (0/1/2) đơn gia hạn GCN nhãn hiệu Việt Nam
 *     tags: [Application GH VN]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Cập nhật thành công
 */
router.put("/application_gh_nh_vn/update", authenticateUser, authorizeRoles("admin", "staff"), updateApplication_GH_VN);
router.post("/application_gh_nh_vn/update", authenticateUser, authorizeRoles("admin", "staff"), updateApplication_GH_VN);
router.put("/application_gh_nh_vn/edit", authenticateUser, authorizeRoles("admin", "staff"), updateApplication_GH_VN);
router.post("/application_gh_nh_vn/edit", authenticateUser, authorizeRoles("admin", "staff"), updateApplication_GH_VN);

/**
 * @swagger
 * /application_gh_nh_vn/approve:
 *   post:
 *     summary: Duyệt / Từ chối / Hoàn tác đơn gia hạn GCN nhãn hiệu Việt Nam
 *     tags: [Application GH VN]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Cập nhật trạng thái duyệt thành công
 */
router.post("/application_gh_nh_vn/approve", authenticateUser, authorizeRoles("admin", "staff"), updateApplication_GH_VN);
router.put("/application_gh_nh_vn/approve", authenticateUser, authorizeRoles("admin", "staff"), updateApplication_GH_VN);

/**
 * @swagger
 * /application_gh_nh_vn/delete:
 *   post:
 *     summary: Xóa đơn gia hạn GCN nhãn hiệu Việt Nam (hoàn nguyên hạn GCN nếu đang duyệt)
 *     tags: [Application GH VN]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Xóa thành công
 */
router.post("/application_gh_nh_vn/delete", authenticateUser, authorizeRoles("admin", "staff"), deleteApplication_GH_VN);

/**
 * @swagger
 * /application_gh_nh_vn/delete/{id}:
 *   delete:
 *     summary: Xóa đơn gia hạn GCN nhãn hiệu Việt Nam theo path param id
 *     tags: [Application GH VN]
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
router.delete("/application_gh_nh_vn/delete/:id", authenticateUser, authorizeRoles("admin", "staff"), deleteApplication_GH_VN);

/**
 * @swagger
 * /application_gh_nh_vn/phan-hoi/save:
 *   post:
 *     summary: Thêm / cập nhật vòng phản hồi với Cục SHTT cho Đơn gia hạn GCN VN
 *     tags: [Application GH VN]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Lưu vòng phản hồi thành công
 */
router.post("/application_gh_nh_vn/phan-hoi/save", authenticateUser, authorizeRoles("admin", "staff"), savePhanHoiGiaHan_VN);

/**
 * @swagger
 * /application_gh_nh_vn/phan-hoi/delete:
 *   post:
 *     summary: Xóa vòng phản hồi với Cục SHTT của Đơn gia hạn GCN VN
 *     tags: [Application GH VN]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Xóa vòng phản hồi thành công
 */
router.post("/application_gh_nh_vn/phan-hoi/delete", authenticateUser, authorizeRoles("admin", "staff"), deletePhanHoiGiaHan_VN);
router.delete("/application_gh_nh_vn/phan-hoi/:phanHoiId", authenticateUser, authorizeRoles("admin", "staff"), deletePhanHoiGiaHan_VN);

export default router;
