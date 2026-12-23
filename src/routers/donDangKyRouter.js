import express from "express";
import { createApplication, batchCloneApplications, deleteApplication, getAllApplication, getApplicationById, getApplicationsByGUQ, getApplicationsByMaKhachHang, getFullApplicationDetail, getMaKhachHangByMaHoSoVuViec, exportApplicationsToExcel, updateApplication, getApplicationOptions } from "../controllers/donDangKyController.js";
import { authenticateUser, authorizeRoles } from "../middleware/authMiddleware.js";
import { authorizeExportOrTraineeRequest } from "../controllers/traineeRequestController.js";
const router = express.Router();

/**
 * @swagger
 * /application/options:
 *   post:
 *     summary: Gợi ý tìm kiếm nhanh đơn đăng ký (Số đơn / Mã hồ sơ / Nhãn hiệu)
 *     tags: [Application]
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
router.post("/application/options", authenticateUser, getApplicationOptions);

/**
 * @swagger
 * /application/list:
 *   post:
 *     summary: Lấy danh sách đơn đăng ký
 *     tags: [Application]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/ApplicationListRequest'
 *     responses:
 *       200:
 *         description: Lấy danh sách thành công
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 data:
 *                   type: array
 *                   items:
 *                     $ref: '#/components/schemas/Application'
 *                 pagination:
 *                   type: object
 *                   properties:
 *                     totalItems:
 *                       type: integer
 *                     totalPages:
 *                       type: integer
 *                     pageIndex:
 *                       type: integer
 *                     pageSize:
 *                       type: integer
 *       401:
 *         description: Không có quyền truy cập
 *       404:
 *         description: Không có đơn đăng ký nào
 */
router.post("/application/list",authenticateUser, getAllApplication);

/**
 * @swagger
 * /application/add:
 *   post:
 *     summary: Tạo đơn đăng ký mới (kiểm tra GUQ, tự động chặn ngayCongBoDonDuKien khi chưa đủ điều kiện)
 *     tags: [Application]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - maHoSo
 *             properties:
 *               maHoSo:
 *                 type: string
 *                 example: "HSVV001"
 *               soDon:
 *                 type: string
 *                 example: "4-2024-123456"
 *               maNhanHieu:
 *                 type: integer
 *               nhanHieu:
 *                 type: object
 *                 properties:
 *                   tenNhanHieu:
 *                     type: string
 *                   linkAnh:
 *                     type: string
 *               giayUyQuyenGoc:
 *                 type: boolean
 *               maUyQuyen:
 *                 type: string
 *               maSPDVList:
 *                 type: array
 *                 items:
 *                   type: string
 *               taiLieus:
 *                 type: array
 *                 items:
 *                   type: object
 *               vuViecs:
 *                 type: array
 *                 items:
 *                   type: object
 *     responses:
 *       201:
 *         description: Tạo đơn thành công
 *       400:
 *         description: Dữ liệu không hợp lệ (bao gồm thiếu maUyQuyen khi giayUyQuyenGoc = false)
 *       401:
 *         description: Không có quyền truy cập
 *       409:
 *         description: Trùng số đơn đang hoạt động, mã hồ sơ vụ việc hoặc giá trị duy nhất
 */
router.post("/application/add",authenticateUser, authorizeRoles("admin", "staff"), createApplication);

/**
 * @swagger
 * /application/batch-clone:
 *   post:
 *     summary: Nhân bản hàng loạt đơn đăng ký nhãn hiệu Việt Nam trong 1 transaction nguyên tử
 *     tags: [Application]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - items
 *             properties:
 *               sourceMaDonDangKy:
 *                 type: string
 *                 description: Mã đơn đăng ký nguồn (tùy chọn)
 *               sharedData:
 *                 type: object
 *                 properties:
 *                   idKhachHang:
 *                     type: integer
 *                   idDoiTac:
 *                     type: integer
 *                   loaiDon:
 *                     type: integer
 *                     default: 1
 *                   daiDienSHTT:
 *                     type: string
 *                   ngayTiepNhan:
 *                     type: string
 *                     format: date
 *                   ngayXuLy:
 *                     type: string
 *                     format: date
 *                   ngayNopDon:
 *                     type: string
 *                     format: date
 *                   trangThaiVuViec:
 *                     type: string
 *                   maNguoiXuLy1:
 *                     type: string
 *                   maNguoiXuLy2:
 *                     type: string
 *                   maNhanHieu:
 *                     type: integer
 *                   clearBrandImage:
 *                     type: boolean
 *                     description: Xóa mẫu ảnh nhãn hiệu dùng chung của đơn nguồn cho toàn bộ lô (tạo duy nhất 1 bản ghi NhanHieu không ảnh dùng chung, không ghi đè đơn nguồn)
 *                   nhanHieu:
 *                     type: object
 *                     properties:
 *                       tenNhanHieu:
 *                         type: string
 *                       linkAnh:
 *                         type: string
 *                   giayUyQuyenGoc:
 *                     type: boolean
 *                   maUyQuyen:
 *                     type: string
 *                   idGUQ:
 *                     type: integer
 *                   ghiChu:
 *                     type: string
 *                   taiLieus:
 *                     type: array
 *                     items:
 *                       type: object
 *                       properties:
 *                         tenTaiLieu:
 *                           type: string
 *                         trangThai:
 *                           type: string
 *                         linkTaiLieu:
 *                           type: string
 *               items:
 *                 type: array
 *                 minItems: 1
 *                 maxItems: 100
 *                 items:
 *                   type: object
 *                   required:
 *                     - maHoSoVuViec
 *                     - maSPDVList
 *                   properties:
 *                     maHoSoVuViec:
 *                       type: string
 *                       example: "KH001-00010"
 *                     soDon:
 *                       type: string
 *                       example: "4-2026-12346"
 *                     maSPDVList:
 *                       type: array
 *                       items:
 *                         type: string
 *                     clientsRef:
 *                       type: string
 *                     ghiChu:
 *                       type: string
 *                     tenNhanHieu:
 *                       type: string
 *                     linkAnh:
 *                       type: string
 *                     giayUyQuyenGoc:
 *                       type: boolean
 *                     maUyQuyen:
 *                       type: string
 *     responses:
 *       201:
 *         description: Nhân bản hàng loạt thành công
 *       400:
 *         description: Dữ liệu không hợp lệ hoặc trùng mã (đã rollback toàn bộ)
 *       401:
 *         description: Không có quyền truy cập
 *       403:
 *         description: Không đủ quyền
 *       404:
 *         description: Không tìm thấy đơn nguồn
 */
router.post("/application/batch-clone", authenticateUser, authorizeRoles("admin", "staff"), batchCloneApplications);

/**
 * @swagger
 * /application/detail:
 *   post:
 *     summary: Lấy thông tin chi tiết đơn đăng ký
 *     tags: [Application]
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
 *             properties:
 *               maDonDangKy:
 *                 type: string
 *                 example: "HSVV001_abc123"
 *     responses:
 *       200:
 *         description: Lấy thông tin thành công
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Application'
 *       400:
 *         description: Thiếu mã đơn đăng ký
 *       404:
 *         description: Không tìm thấy đơn đăng ký
 */
router.post("/application/detail",authenticateUser, getApplicationById);

/**
 * @swagger
 * /application/fulldetail:
 *   post:
 *     summary: Lấy thông tin đầy đủ đơn đăng ký (bao gồm vụ việc, lịch sử thẩm định)
 *     tags: [Application]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               maDonDangKy:
 *                 type: string
 *                 example: "HSVV001_abc123"
 *               soDon:
 *                 type: string
 *                 example: "4-2024-123456"
 *     responses:
 *       200:
 *         description: Lấy thông tin thành công
 *       400:
 *         description: Thiếu mã đơn hoặc số đơn
 *       404:
 *         description: Không tìm thấy đơn đăng ký
 */
router.post("/application/fulldetail",authenticateUser, getFullApplicationDetail);

/**
 * @swagger
 * /application/edit:
 *   put:
 *     summary: Cập nhật đơn đăng ký (tự động ép ngayCongBoDonDuKien về null nếu chưa có KQ thẩm định hình thức và chưa công bố)
 *     tags: [Application]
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
 *             properties:
 *               maDonDangKy:
 *                 type: string
 *                 example: "HSVV001_abc123"
 *               soDon:
 *                 type: string
 *               trangThaiDon:
 *                 type: string
 *               trangThaiVuViec:
 *                 type: string
 *               ngayKQThamDinhHinhThuc:
 *                 type: string
 *                 format: date
 *               ngayCongBoDon:
 *                 type: string
 *                 format: date
 *               ngayCongBoDonDuKien:
 *                 type: string
 *                 format: date
 *     responses:
 *       200:
 *         description: Cập nhật thành công
 *       400:
 *         description: Dữ liệu không hợp lệ
 *       401:
 *         description: Không có quyền truy cập
 *       404:
 *         description: Không tìm thấy đơn đăng ký
 *       409:
 *         description: Trùng mã hồ sơ vụ việc hoặc giá trị duy nhất
 */
router.put("/application/edit",authenticateUser, authorizeRoles("admin", "staff"), updateApplication);

/**
 * @swagger
 * /application/delete:
 *   post:
 *     summary: Xóa đơn đăng ký
 *     tags: [Application]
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
 *             properties:
 *               maDonDangKy:
 *                 type: string
 *                 example: "HSVV001_abc123"
 *               maNhanSuCapNhap:
 *                 type: string
 *     responses:
 *       200:
 *         description: Xóa thành công
 *       400:
 *         description: Thiếu mã đơn đăng ký hoặc đơn đang được sử dụng
 *       401:
 *         description: Không có quyền truy cập
 *       404:
 *         description: Không tìm thấy đơn đăng ký
 */
router.post("/application/delete",authenticateUser, authorizeRoles("admin", "staff"), deleteApplication);

router.post("/application/getMaKhachHangByMaHoSoVuViec", getMaKhachHangByMaHoSoVuViec);
router.post("/application/getApplicationByGiayUyQuyenGoc", getApplicationsByMaKhachHang);

/**
 * @swagger
 * /application/export-excel:
 *   post:
 *     summary: Xuất danh sách đơn đăng ký ra file Excel
 *     tags: [Application]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/ExportExcelRequest'
 *     responses:
 *       200:
 *         description: Xuất Excel thành công
 *         content:
 *           application/vnd.openxmlformats-officedocument.spreadsheetml.sheet:
 *             schema:
 *               type: string
 *               format: binary
 *       401:
 *         description: Không có quyền truy cập
 *       404:
 *         description: Không có dữ liệu để xuất
 *       500:
 *         description: Lỗi server
 */
router.post("/application/export-excel", authenticateUser, authorizeExportOrTraineeRequest("admin", "staff", "manager"), exportApplicationsToExcel);

/**
 * @swagger
 * /application/guq:
 *   post:
 *     summary: Lấy danh sách đơn theo giấy ủy quyền
 *     tags: [Application]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - idGUQ
 *             properties:
 *               idGUQ:
 *                 oneOf:
 *                   - type: string
 *                   - type: array
 *                     items:
 *                       type: string
 *     responses:
 *       200:
 *         description: Lấy danh sách thành công
 *       400:
 *         description: Thiếu idGUQ
 */
router.post("/application/guq", getApplicationsByGUQ);

/**
 * @swagger
 * /application/getMaKhachHangByMaHoSoVuViec:
 *   post:
 *     summary: Lấy mã khách hàng theo mã hồ sơ vụ việc
 *     tags: [Application]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - maHoSoVuViec
 *             properties:
 *               maHoSoVuViec:
 *                 type: string
 *                 example: "HSVV001"
 *     responses:
 *       200:
 *         description: Lấy mã khách hàng thành công
 *       400:
 *         description: Thiếu mã hồ sơ vụ việc
 *       404:
 *         description: Không tìm thấy hồ sơ vụ việc
 */
router.post("/application/getMaKhachHangByMaHoSoVuViec", getMaKhachHangByMaHoSoVuViec);

/**
 * @swagger
 * /application/getApplicationByGiayUyQuyenGoc:
 *   post:
 *     summary: Lấy danh sách đơn theo giấy ủy quyền gốc của khách hàng
 *     tags: [Application]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - maKhachHang
 *             properties:
 *               maKhachHang:
 *                 type: string
 *                 example: "KH001"
 *     responses:
 *       200:
 *         description: Lấy danh sách đơn thành công
 *       400:
 *         description: Thiếu mã khách hàng
 */
router.post("/application/getApplicationByGiayUyQuyenGoc", getApplicationsByMaKhachHang);

export default router;
