import express from "express";
import { authenticateUser, authorizeRoles } from "../middleware/authMiddleware.js";
import {
    addHopDongLiXang_GCN_KH,
    getHopDongLiXang_GCN_KHDetail,
    getHopDongLiXang_GCN_KHList,
    updateHopDongLiXang_GCN_KH,
} from "../controllers/KH/hopDongLiXang_GCN_KHController.js";

const router = express.Router();

router.post("/kh/gcn-lixang/list", authenticateUser, authorizeRoles("admin", "staff", "trainee"), getHopDongLiXang_GCN_KHList);
router.post("/kh/gcn-lixang/detail", authenticateUser, authorizeRoles("admin", "staff", "trainee"), getHopDongLiXang_GCN_KHDetail);
router.get("/kh/gcn-lixang/detail/:id", authenticateUser, authorizeRoles("admin", "staff", "trainee"), getHopDongLiXang_GCN_KHDetail);
router.post("/kh/gcn-lixang/add", authenticateUser, authorizeRoles("admin", "staff"), addHopDongLiXang_GCN_KH);
router.put("/kh/gcn-lixang/update", authenticateUser, authorizeRoles("admin", "staff"), updateHopDongLiXang_GCN_KH);

export default router;
