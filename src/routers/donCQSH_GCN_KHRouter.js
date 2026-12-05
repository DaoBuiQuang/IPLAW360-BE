import express from "express";
import { authenticateUser, authorizeRoles } from "../middleware/authMiddleware.js";
import {
    addDonCQSH_GCN_KH,
    getDonCQSH_GCN_KHDetail,
    getDonCQSH_GCN_KHList,
    updateDonCQSH_GCN_KH,
} from "../controllers/KH/donCQSH_GCN_KHController.js";

const router = express.Router();

router.post("/kh/gcn-cqsh/list", authenticateUser, authorizeRoles("admin", "staff", "trainee"), getDonCQSH_GCN_KHList);
router.post("/kh/gcn-cqsh/detail", authenticateUser, authorizeRoles("admin", "staff", "trainee"), getDonCQSH_GCN_KHDetail);
router.get("/kh/gcn-cqsh/detail/:id", authenticateUser, authorizeRoles("admin", "staff", "trainee"), getDonCQSH_GCN_KHDetail);
router.post("/kh/gcn-cqsh/add", authenticateUser, authorizeRoles("admin", "staff"), addDonCQSH_GCN_KH);
router.put("/kh/gcn-cqsh/update", authenticateUser, authorizeRoles("admin", "staff"), updateDonCQSH_GCN_KH);

export default router;
