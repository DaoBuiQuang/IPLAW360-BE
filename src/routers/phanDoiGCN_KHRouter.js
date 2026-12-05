import express from "express";
import { authenticateUser, authorizeRoles } from "../middleware/authMiddleware.js";
import {
    addPhanDoiGCN_KH,
    getPhanDoiGCN_KHDetail,
    getPhanDoiGCN_KHList,
    updatePhanDoiGCN_KH,
} from "../controllers/KH/phanDoiGCN_KHController.js";

const router = express.Router();

router.post("/kh/phan-doi/list", authenticateUser, authorizeRoles("admin", "staff", "trainee"), getPhanDoiGCN_KHList);
router.post("/kh/phan-doi/detail", authenticateUser, authorizeRoles("admin", "staff", "trainee"), getPhanDoiGCN_KHDetail);
router.get("/kh/phan-doi/detail/:id", authenticateUser, authorizeRoles("admin", "staff", "trainee"), getPhanDoiGCN_KHDetail);
router.post("/kh/phan-doi/add", authenticateUser, authorizeRoles("admin", "staff"), addPhanDoiGCN_KH);
router.put("/kh/phan-doi/update", authenticateUser, authorizeRoles("admin", "staff"), updatePhanDoiGCN_KH);

export default router;
