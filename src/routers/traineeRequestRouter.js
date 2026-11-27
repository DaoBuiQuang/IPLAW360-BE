import express from "express";
import { authenticateUser, authorizeRoles } from "../middleware/authMiddleware.js";
import {
    createTraineeRequest,
    getMyTraineeRequests,
    listTraineeRequests,
    getPendingTraineeRequestCount,
    approveTraineeRequest,
    rejectTraineeRequest,
    consumeTraineeExport,
} from "../controllers/traineeRequestController.js";

const router = express.Router();

/**
 * @swagger
 * /trainee-requests/create:
 *   post:
 *     summary: Thực tập sinh gửi yêu cầu phê duyệt Xóa / Xuất file lên Admin
 *     tags: [Trainee Approval Requests]
 *     security:
 *       - bearerAuth: []
 */
router.post(
    "/trainee-requests/create",
    authenticateUser,
    authorizeRoles("trainee"),
    createTraineeRequest
);

/**
 * @swagger
 * /trainee-requests/my-list:
 *   post:
 *     summary: Thực tập sinh xem danh sách yêu cầu phê duyệt của bản thân
 *     tags: [Trainee Approval Requests]
 *     security:
 *       - bearerAuth: []
 */
router.post(
    "/trainee-requests/my-list",
    authenticateUser,
    authorizeRoles("trainee"),
    getMyTraineeRequests
);

/**
 * @swagger
 * /trainee-requests/list:
 *   post:
 *     summary: Admin xem danh sách toàn bộ yêu cầu phê duyệt của Thực tập sinh
 *     tags: [Trainee Approval Requests]
 *     security:
 *       - bearerAuth: []
 */
router.post(
    "/trainee-requests/list",
    authenticateUser,
    authorizeRoles("admin"),
    listTraineeRequests
);

/**
 * @swagger
 * /trainee-requests/pending-count:
 *   get:
 *     summary: Admin lấy nhanh số lượng yêu cầu đang chờ duyệt
 *     tags: [Trainee Approval Requests]
 *     security:
 *       - bearerAuth: []
 */
router.get(
    "/trainee-requests/pending-count",
    authenticateUser,
    authorizeRoles("admin"),
    getPendingTraineeRequestCount
);

/**
 * @swagger
 * /trainee-requests/approve:
 *   post:
 *     summary: Admin duyệt yêu cầu Xóa / Xuất file của Thực tập sinh
 *     tags: [Trainee Approval Requests]
 *     security:
 *       - bearerAuth: []
 */
router.post(
    "/trainee-requests/approve",
    authenticateUser,
    authorizeRoles("admin"),
    approveTraineeRequest
);

/**
 * @swagger
 * /trainee-requests/reject:
 *   post:
 *     summary: Admin từ chối yêu cầu của Thực tập sinh (bắt buộc nhập lý do)
 *     tags: [Trainee Approval Requests]
 *     security:
 *       - bearerAuth: []
 */
router.post(
    "/trainee-requests/reject",
    authenticateUser,
    authorizeRoles("admin"),
    rejectTraineeRequest
);

/**
 * @swagger
 * /trainee-requests/consume-export:
 *   post:
 *     summary: Thực tập sinh xác thực và tiêu thụ 1 lượt quyền xuất file phía FE
 *     tags: [Trainee Approval Requests]
 *     security:
 *       - bearerAuth: []
 */
router.post(
    "/trainee-requests/consume-export",
    authenticateUser,
    authorizeRoles("trainee"),
    consumeTraineeExport
);

export default router;
