import express from "express";

import { authenticateUser, authorizeRoles } from "../middleware/authMiddleware.js";
import {
    addGCN_NH_VN,
    createGCNFromApplication_VN,
    deleteGCN_NH_VN,
    editGCN_NH_VN,
    getGCN_NHDetail,
    getGCN_NHs,
    getGCN_NHs_SD,
    getGCNOptions,
} from "../controllers/gcn_nhController.js";
import {
    addGCN_NH_Cam,
    createGCNFromApplication_CAM,
    deleteGCN_NH_CAM,
    editGCN_NH_CAM,
    getGCN_NH_CAMDetail,
    getGCN_NHsCAM,
    getGCN_NHsCAM_SD,
} from "../controllers/KH/gcn_nh_KHController.js";
const router = express.Router();

/**
 * @swagger
 * /gcn_nh/options:
 *   post:
 *     summary: Gợi ý tìm kiếm nhanh Giấy chứng nhận (Số bằng / Mã hồ sơ / Nhãn hiệu)
 *     tags: [GCN Nhãn hiệu]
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
 *               limit:
 *                 type: integer
 *                 default: 20
 *     responses:
 *       200:
 *         description: Gợi ý thành công
 */
router.post("/gcn_nh/options", authenticateUser, getGCNOptions);

/**
 * @swagger
 * /gcn_nh/list:
 *   post:
 *     summary: Lấy danh sách giấy chứng nhận nhãn hiệu Việt Nam
 *     tags: [GCN Nhãn hiệu]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               soBang:
 *                 type: string
 *               customerName:
 *                 type: string
 *               partnerName:
 *                 type: string
 *               brandName:
 *                 type: string
 *               maNguoiTiepNhan:
 *                 type: string
 *               tinhTrangPhapLy:
 *                 type: string
 *                 enum: [CON_HIEU_LUC, SAP_DEN_HAN_GIA_HAN, DA_HET_HAN, DA_CHAM_DUT, DA_BI_HUY_BO, KHAC]
 *               laBangChiDinhNghiepVu:
 *                 type: boolean
 *               deadlineFilter:
 *                 type: string
 *                 enum: [SAP_HET_HAN_GIA_HAN, DA_HET_HAN]
 *               selectedDateField:
 *                 type: string
 *                 enum: [ngayCapBang, ngayHetHanBang, hanGiaHan, ngayNopDon]
 *               fromDate:
 *                 type: string
 *                 format: date
 *               toDate:
 *                 type: string
 *                 format: date
 *               exportAll:
 *                 type: boolean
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
router.post("/gcn_nh/list", authenticateUser, getGCN_NHs);

/**
 * @swagger
 * /gcn_nh_sd/list:
 *   post:
 *     summary: Lấy danh sách GCN nhãn hiệu sửa đổi Việt Nam
 *     tags: [GCN Nhãn hiệu]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               soBang:
 *                 type: string
 *               maNguoiTiepNhan:
 *                 type: string
 *               tinhTrangPhapLy:
 *                 type: string
 *               tinhTrangAffidavit:
 *                 type: string
 *               deadlineFilter:
 *                 type: string
 *                 enum: [SAP_HET_HAN_GIA_HAN, DA_HET_HAN, SAP_DEN_HAN_AFFIDAVIT, QUA_HAN_AFFIDAVIT]
 *               selectedDateField:
 *                 type: string
 *                 enum: [ngayCapBang, ngayHetHanBang, hanGiaHan, ngayNopDon, hanNopTuyenThe]
 *               fromDate:
 *                 type: string
 *                 format: date
 *               toDate:
 *                 type: string
 *                 format: date
 *               exportAll:
 *                 type: boolean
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
router.post("/gcn_nh_sd/list", authenticateUser, getGCN_NHs_SD);

/**
 * @swagger
 * /gcn_nh/detail:
 *   post:
 *     summary: Lấy chi tiết giấy chứng nhận nhãn hiệu Việt Nam
 *     tags: [GCN Nhãn hiệu]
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
 *                 example: 1
 *     responses:
 *       200:
 *         description: Lấy chi tiết thành công
 *       404:
 *         description: Không tìm thấy GCN
 */
router.post("/gcn_nh/detail", authenticateUser, getGCN_NHDetail);
router.get("/gcn_nh/detail/:id", authenticateUser, getGCN_NHDetail);

/**
 * @swagger
 * /gcn_nh_kh/list:
 *   post:
 *     summary: Lấy danh sách giấy chứng nhận nhãn hiệu Campuchia
 *     tags: [GCN Nhãn hiệu]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               soBang:
 *                 type: string
 *               maNguoiTiepNhan:
 *                 type: string
 *               tinhTrangPhapLy:
 *                 type: string
 *               tinhTrangAffidavit:
 *                 type: string
 *               deadlineFilter:
 *                 type: string
 *                 enum: [SAP_HET_HAN_GIA_HAN, DA_HET_HAN, SAP_DEN_HAN_AFFIDAVIT, QUA_HAN_AFFIDAVIT]
 *               selectedDateField:
 *                 type: string
 *                 enum: [ngayCapBang, ngayHetHanBang, hanGiaHan, ngayNopDon, hanNopTuyenThe]
 *               fromDate:
 *                 type: string
 *                 format: date
 *               toDate:
 *                 type: string
 *                 format: date
 *               exportAll:
 *                 type: boolean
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
router.post("/gcn_nh_kh/list", authenticateUser, getGCN_NHsCAM);

/**
 * @swagger
 * /gcn_nh_sd_kh/list:
 *   post:
 *     summary: Lấy danh sách GCN nhãn hiệu sửa đổi Campuchia
 *     tags: [GCN Nhãn hiệu]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               soBang:
 *                 type: string
 *               maNguoiTiepNhan:
 *                 type: string
 *               tinhTrangPhapLy:
 *                 type: string
 *               tinhTrangAffidavit:
 *                 type: string
 *               deadlineFilter:
 *                 type: string
 *                 enum: [SAP_HET_HAN_GIA_HAN, DA_HET_HAN, SAP_DEN_HAN_AFFIDAVIT, QUA_HAN_AFFIDAVIT]
 *               selectedDateField:
 *                 type: string
 *                 enum: [ngayCapBang, ngayHetHanBang, hanGiaHan, ngayNopDon, hanNopTuyenThe]
 *               fromDate:
 *                 type: string
 *                 format: date
 *               toDate:
 *                 type: string
 *                 format: date
 *               exportAll:
 *                 type: boolean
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
router.post("/gcn_nh_sd_kh/list", authenticateUser, getGCN_NHsCAM_SD);

/**
 * @swagger
 * /gcn_nh_kh/detail:
 *   post:
 *     summary: Lấy chi tiết giấy chứng nhận nhãn hiệu Campuchia
 *     tags: [GCN Nhãn hiệu]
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
 *                 example: 1
 *     responses:
 *       200:
 *         description: Lấy chi tiết thành công
 *       404:
 *         description: Không tìm thấy GCN
 */
router.post("/gcn_nh_kh/detail", authenticateUser, getGCN_NH_CAMDetail);
router.get("/gcn_nh_kh/detail/:id", authenticateUser, getGCN_NH_CAMDetail);

/**
 * @swagger
 * /gcn_nh_vn/add:
 *   post:
 *     summary: Thêm mới giấy chứng nhận nhãn hiệu Việt Nam
 *     tags: [GCN Nhãn hiệu]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - soBang
 *               - soDon
 *             properties:
 *               soBang:
 *                 type: string
 *                 example: "123456"
 *               soDon:
 *                 type: string
 *                 example: "4-2024-123456"
 *               ngayCapBang:
 *                 type: string
 *                 format: date
 *                 example: "2024-06-01"
 *     responses:
 *       201:
 *         description: Thêm GCN thành công
 *       400:
 *         description: Dữ liệu không hợp lệ
 */
router.post("/gcn_nh_vn/add", authenticateUser, addGCN_NH_VN);

/**
 * @swagger
 * /gcn_nh_cam/add:
 *   post:
 *     summary: Thêm mới giấy chứng nhận nhãn hiệu Campuchia
 *     tags: [GCN Nhãn hiệu]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - soBang
 *               - soDon
 *             properties:
 *               soBang:
 *                 type: string
 *                 example: "KH-123456"
 *               soDon:
 *                 type: string
 *                 example: "KH-2024-123456"
 *               ngayCapBang:
 *                 type: string
 *                 format: date
 *                 example: "2024-06-01"
 *     responses:
 *       201:
 *         description: Thêm GCN thành công
 *       400:
 *         description: Dữ liệu không hợp lệ
 */
router.post("/gcn_nh_cam/add", authenticateUser, addGCN_NH_Cam);

/**
 * @swagger
 * /gcn_nh_vn/edit:
 *   put:
 *     summary: Cập nhật giấy chứng nhận nhãn hiệu Việt Nam
 *     tags: [GCN Nhãn hiệu]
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
 *                 example: 1
 *               soBang:
 *                 type: string
 *                 example: "123456"
 *     responses:
 *       200:
 *         description: Cập nhật thành công
 *       404:
 *         description: Không tìm thấy GCN
 */
router.put("/gcn_nh_vn/edit", authenticateUser, editGCN_NH_VN);

/**
 * @swagger
 * /gcn_nh_cam/edit:
 *   put:
 *     summary: Cập nhật giấy chứng nhận nhãn hiệu Campuchia
 *     tags: [GCN Nhãn hiệu]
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
 *                 example: 1
 *               soBang:
 *                 type: string
 *                 example: "KH-123456"
 *     responses:
 *       200:
 *         description: Cập nhật thành công
 *       404:
 *         description: Không tìm thấy GCN
 */
router.put("/gcn_nh_cam/edit", authenticateUser, editGCN_NH_CAM);

/**
 * @swagger
 * /gcn_nh_vn/delete/{id}:
 *   delete:
 *     summary: Xóa giấy chứng nhận nhãn hiệu Việt Nam (theo path param id)
 *     tags: [GCN Nhãn hiệu]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *         description: ID của Giấy chứng nhận cần xóa
 *     responses:
 *       200:
 *         description: Xóa Giấy chứng nhận thành công
 *       400:
 *         description: Thiếu ID Giấy chứng nhận
 *       404:
 *         description: Không tìm thấy Giấy chứng nhận
 */
router.delete("/gcn_nh_vn/delete/:id", authenticateUser, authorizeRoles("admin", "staff"), deleteGCN_NH_VN);

/**
 * @swagger
 * /gcn_nh_vn/delete:
 *   post:
 *     summary: Xóa giấy chứng nhận nhãn hiệu Việt Nam (nhận body { id })
 *     tags: [GCN Nhãn hiệu]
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
 *                 example: 1
 *               maNhanSuCapNhap:
 *                 type: string
 *                 example: "NV001"
 *     responses:
 *       200:
 *         description: Xóa Giấy chứng nhận thành công
 *       400:
 *         description: Thiếu ID Giấy chứng nhận
 *       404:
 *         description: Không tìm thấy Giấy chứng nhận
 */
router.post("/gcn_nh_vn/delete", authenticateUser, authorizeRoles("admin", "staff"), deleteGCN_NH_VN);

/**
 * @swagger
 * /gcn_nh_vn/create-from-application:
 *   post:
 *     summary: Tạo mới Giấy chứng nhận nhãn hiệu VN từ Đơn đăng ký (không ghi đè dữ liệu đơn gốc)
 *     tags: [GCN Nhãn hiệu]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - maDonDangKy
 *               - soBang
 *             properties:
 *               maDonDangKy:
 *                 type: string
 *               soBang:
 *                 type: string
 *               ngayCapBang:
 *                 type: string
 *                 format: date
 *               maNguoiTiepNhan:
 *                 type: string
 *               tinhTrangPhapLy:
 *                 type: string
 *               laBangChiDinhNghiepVu:
 *                 type: boolean
 *     responses:
 *       201:
 *         description: Tạo văn bằng từ đơn đăng ký thành công
 *       400:
 *         description: Đơn đã có văn bằng hoặc trùng số bằng
 */
router.post("/gcn_nh_vn/create-from-application", authenticateUser, authorizeRoles("admin", "staff"), createGCNFromApplication_VN);

/**
 * @swagger
 * /gcn_nh_cam/create-from-application:
 *   post:
 *     summary: Tạo mới Giấy chứng nhận nhãn hiệu Campuchia từ Đơn đăng ký
 *     tags: [GCN Nhãn hiệu]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - maDonDangKy
 *               - soBang
 *             properties:
 *               maDonDangKy:
 *                 type: string
 *               soBang:
 *                 type: string
 *               ngayCapBang:
 *                 type: string
 *                 format: date
 *               maNguoiTiepNhan:
 *                 type: string
 *     responses:
 *       201:
 *         description: Tạo văn bằng Campuchia từ đơn đăng ký thành công
 */
router.post("/gcn_nh_cam/create-from-application", authenticateUser, authorizeRoles("admin", "staff"), createGCNFromApplication_CAM);

/**
 * @swagger
 * /gcn_nh_cam/delete:
 *   post:
 *     summary: Xóa mềm Giấy chứng nhận nhãn hiệu Campuchia
 *     tags: [GCN Nhãn hiệu]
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
 *         description: Xóa Giấy chứng nhận Campuchia thành công
 */
router.post("/gcn_nh_cam/delete", authenticateUser, authorizeRoles("admin", "staff"), deleteGCN_NH_CAM);

/**
 * @swagger
 * /gcn_nh_cam/delete/{id}:
 *   delete:
 *     summary: Xóa mềm Giấy chứng nhận nhãn hiệu Campuchia theo path param id
 *     tags: [GCN Nhãn hiệu]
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
 *         description: Xóa Giấy chứng nhận Campuchia thành công
 */
router.delete("/gcn_nh_cam/delete/:id", authenticateUser, authorizeRoles("admin", "staff"), deleteGCN_NH_CAM);

export default router;
