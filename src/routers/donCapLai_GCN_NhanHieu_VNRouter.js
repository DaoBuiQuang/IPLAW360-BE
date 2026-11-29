import express from "express";
import { authenticateUser, authorizeRoles } from "../middleware/authMiddleware.js";
import {
    addApplicationCL_GCN_NHVN,
    addFeedbackCapLaiGCN_VN,
    deleteApplication_CL_GCN_VN,
    deleteFeedbackCapLaiGCN_VN,
    getAllApplication_CL_GCN_VN,
    getApplication_CL_GCN_VNDetail,
    saveFeedbackCapLaiGCN_VN,
    updateApplication_CL_GCN_VN,
    updateFeedbackCapLaiGCN_VN,
} from "../controllers/NH_VN_CL/donCapLaiGCN_NH_VNController.js";

const router = express.Router();

/**
 * @swagger
 * /application_cl_gcn_nh_vn/add:
 *   post:
 *     summary: Tạo Đơn cấp lại Giấy chứng nhận (Văn bằng) Việt Nam mới
 *     tags: [Application CL GCN VN]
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
 *               lanCapLai:
 *                 type: integer
 *               loaiCapLai:
 *                 type: string
 *                 enum: [CAP_LAI, CAP_PHO_BAN]
 *               lyDoCapLai:
 *                 type: string
 *                 enum: [MAT, HONG, THAO_ROI, PHO_BAN, KHAC]
 *               chiTietLyDo:
 *                 type: string
 *               ngayNopYeuCau:
 *                 type: string
 *                 format: date
 *               trangThaiDuyet:
 *                 type: integer
 *                 enum: [0, 1, 2]
 *               ngayChapThuan:
 *                 type: string
 *                 format: date
 *               ngayCapLai:
 *                 type: string
 *                 format: date
 *               soQuyetDinh:
 *                 type: string
 *               ngayQuyetDinh:
 *                 type: string
 *                 format: date
 *               giayUyQuyenGoc:
 *                 type: boolean
 *               maUyQuyen:
 *                 type: string
 *               idGUQ:
 *                 type: integer
 *               anhBangCapLai:
 *                 type: string
 *               capNhatAnhBangGoc:
 *                 type: boolean
 *               taiLieus:
 *                 type: array
 *                 items:
 *                   type: object
 *               ghiChu:
 *                 type: string
 *     responses:
 *       201:
 *         description: Tạo Đơn cấp lại GCN thành công
 */
router.post("/application_cl_gcn_nh_vn/add", authenticateUser, authorizeRoles("admin", "staff"), addApplicationCL_GCN_NHVN);

/**
 * @swagger
 * /application_cl_gcn_nh_vn/list:
 *   post:
 *     summary: Lấy danh sách Đơn cấp lại Giấy chứng nhận Việt Nam
 *     tags: [Application CL GCN VN]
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
 *               soDon:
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
 *               loaiCapLai:
 *                 type: string
 *                 enum: [CAP_LAI, CAP_PHO_BAN]
 *               lyDoCapLai:
 *                 type: string
 *                 enum: [MAT, HONG, THAO_ROI, PHO_BAN, KHAC]
 *               hanTraLoiFilter:
 *                 type: string
 *                 enum: [pending, overdue, upcoming, '<3', '<7', '<15', '<30']
 *               sortByHanTraLoi:
 *                 type: string
 *                 enum: [asc, desc]
 *               selectedField:
 *                 type: string
 *                 enum: [ngayNopYeuCau, ngayChapThuan, ngayCapLai, hanTraLoi]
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
router.post("/application_cl_gcn_nh_vn/list", authenticateUser, authorizeRoles("admin", "staff", "trainee"), getAllApplication_CL_GCN_VN);

/**
 * @swagger
 * /application_cl_gcn_nh_vn/detail:
 *   post:
 *     summary: Lấy chi tiết Đơn cấp lại GCN nhãn hiệu Việt Nam
 *     tags: [Application CL GCN VN]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - id
 *             properties:
 *               id:
 *                 type: integer
 *     responses:
 *       200:
 *         description: Lấy chi tiết thành công
 */
router.post("/application_cl_gcn_nh_vn/detail", authenticateUser, authorizeRoles("admin", "staff", "trainee"), getApplication_CL_GCN_VNDetail);

/**
 * @swagger
 * /application_cl_gcn_nh_vn/detail/{id}:
 *   get:
 *     summary: Lấy chi tiết Đơn cấp lại GCN theo path param id
 *     tags: [Application CL GCN VN]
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
router.get("/application_cl_gcn_nh_vn/detail/:id", authenticateUser, authorizeRoles("admin", "staff", "trainee"), getApplication_CL_GCN_VNDetail);

/**
 * @swagger
 * /application_cl_gcn_nh_vn/update:
 *   put:
 *     summary: Cập nhật / Xét duyệt (0/1/2) Đơn cấp lại GCN nhãn hiệu Việt Nam
 *     tags: [Application CL GCN VN]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Cập nhật thành công
 */
router.put("/application_cl_gcn_nh_vn/update", authenticateUser, authorizeRoles("admin", "staff"), updateApplication_CL_GCN_VN);
router.post("/application_cl_gcn_nh_vn/update", authenticateUser, authorizeRoles("admin", "staff"), updateApplication_CL_GCN_VN);
router.put("/application_cl_gcn_nh_vn/edit", authenticateUser, authorizeRoles("admin", "staff"), updateApplication_CL_GCN_VN);
router.post("/application_cl_gcn_nh_vn/edit", authenticateUser, authorizeRoles("admin", "staff"), updateApplication_CL_GCN_VN);
router.post("/application_cl_gcn_nh_vn/approve", authenticateUser, authorizeRoles("admin", "staff"), updateApplication_CL_GCN_VN);
router.put("/application_cl_gcn_nh_vn/approve", authenticateUser, authorizeRoles("admin", "staff"), updateApplication_CL_GCN_VN);

/**
 * @swagger
 * /application_cl_gcn_nh_vn/delete:
 *   post:
 *     summary: Xóa Đơn cấp lại GCN nhãn hiệu Việt Nam
 *     tags: [Application CL GCN VN]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Xóa thành công
 */
router.post("/application_cl_gcn_nh_vn/delete", authenticateUser, authorizeRoles("admin", "staff"), deleteApplication_CL_GCN_VN);
router.delete("/application_cl_gcn_nh_vn/delete/:id", authenticateUser, authorizeRoles("admin", "staff"), deleteApplication_CL_GCN_VN);

/**
 * @swagger
 * /application_cl_gcn_nh_vn/feedback/add:
 *   post:
 *     summary: Thêm vòng phản hồi thông báo của Cục SHTT cho Đơn cấp lại GCN VN
 *     tags: [Application CL GCN VN]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Thêm vòng phản hồi thành công
 */
router.post("/application_cl_gcn_nh_vn/feedback/add", authenticateUser, authorizeRoles("admin", "staff"), addFeedbackCapLaiGCN_VN);

/**
 * @swagger
 * /application_cl_gcn_nh_vn/feedback/update:
 *   put:
 *     summary: Cập nhật vòng phản hồi thông báo của Cục SHTT cho Đơn cấp lại GCN VN
 *     tags: [Application CL GCN VN]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Cập nhật vòng phản hồi thành công
 */
router.put("/application_cl_gcn_nh_vn/feedback/update", authenticateUser, authorizeRoles("admin", "staff"), updateFeedbackCapLaiGCN_VN);
router.post("/application_cl_gcn_nh_vn/feedback/update", authenticateUser, authorizeRoles("admin", "staff"), updateFeedbackCapLaiGCN_VN);

/**
 * @swagger
 * /application_cl_gcn_nh_vn/feedback/delete:
 *   post:
 *     summary: Xóa vòng phản hồi thông báo của Cục SHTT cho Đơn cấp lại GCN VN
 *     tags: [Application CL GCN VN]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Xóa vòng phản hồi thành công
 */
router.post("/application_cl_gcn_nh_vn/feedback/delete", authenticateUser, authorizeRoles("admin", "staff"), deleteFeedbackCapLaiGCN_VN);
router.delete("/application_cl_gcn_nh_vn/feedback/:phanHoiId", authenticateUser, authorizeRoles("admin", "staff"), deleteFeedbackCapLaiGCN_VN);

// Alias tương thích chuẩn phan-hoi/save & phan-hoi/delete
router.post("/application_cl_gcn_nh_vn/phan-hoi/save", authenticateUser, authorizeRoles("admin", "staff"), saveFeedbackCapLaiGCN_VN);
router.post("/application_cl_gcn_nh_vn/phan-hoi/delete", authenticateUser, authorizeRoles("admin", "staff"), deleteFeedbackCapLaiGCN_VN);
router.delete("/application_cl_gcn_nh_vn/phan-hoi/:phanHoiId", authenticateUser, authorizeRoles("admin", "staff"), deleteFeedbackCapLaiGCN_VN);

export default router;
