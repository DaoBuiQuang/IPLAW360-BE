import { Op } from "sequelize";
import { sequelize } from "../config/db.js";
import { DeNghiThanhToan_VuViec } from "../models/DeNghiThanhToan_VuViecModel.js";
import { DeNghiThanhToan } from "../models/DeNghiThanhToanModel.js";
import { VuViec } from "../models/vuViecModel.js";

const SUPPORTED_CURRENCIES = new Set(["VND", "USD", "EUR"]);

const formatLocalDateYmd = (date = new Date()) => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
};

const parseOptionalDate = (val) => {
  if (val === undefined) return { provided: false, value: undefined };
  if (val === null || String(val).trim() === "") return { provided: true, value: null };
  const str = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
    return { provided: true, value: str.slice(0, 10) };
  }
  const parsed = new Date(str);
  if (Number.isNaN(parsed.getTime())) {
    return { error: `Ngày không hợp lệ: ${str}` };
  }
  return { provided: true, value: formatLocalDateYmd(parsed) };
};

const normalizeCurrency = (raw, fallback = "VND") => {
  if (raw === undefined || raw === null || String(raw).trim() === "") {
    return { value: fallback };
  }
  const clean = String(raw).trim().toUpperCase();
  if (!SUPPORTED_CURRENCIES.has(clean)) {
    return { error: `Loại tiền tệ không được hỗ trợ: ${clean}. Chỉ hỗ trợ VND, USD, EUR.` };
  }
  return { value: clean };
};

const parseVatRate = (raw, fallback = 5) => {
  if (raw === undefined || raw === null || String(raw).trim() === "") {
    return { provided: false, value: fallback };
  }
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0 || num > 100) {
    return { error: "Thuế suất VAT (vatRate) phải là số từ 0 đến 100" };
  }
  return { provided: true, value: Number(num.toFixed(2)) };
};

const normalizeCasesInput = (cases) => {
  if (!Array.isArray(cases) || cases.length === 0) {
    return { error: "Danh sách vụ việc (cases) phải là mảng có ít nhất 1 phần tử" };
  }

  const normalized = [];
  const seenIds = new Set();

  for (const item of cases) {
    const idVuViec = Number(item?.id ?? item?.idVuViec);
    if (!Number.isInteger(idVuViec) || idVuViec <= 0) {
      return { error: "Mỗi vụ việc trong cases phải có id hợp lệ" };
    }
    if (seenIds.has(idVuViec)) {
      return { error: `Vụ việc ID ${idVuViec} bị trùng lặp trong danh sách gửi lên` };
    }
    seenIds.add(idVuViec);

    const rawQty = item?.soLuong ?? item?.qty ?? 1;
    const soLuong = Number(rawQty);
    if (!Number.isInteger(soLuong) || soLuong < 1) {
      return { error: `Số lượng (soLuong) của vụ việc ID ${idVuViec} phải là số nguyên >= 1` };
    }

    const clientsRef = item?.clientsRef !== undefined && item?.clientsRef !== null
      ? String(item.clientsRef).trim() || null
      : null;

    normalized.push({
      idVuViec,
      soLuong,
      clientsRef,
    });
  }

  return { value: normalized };
};

const roundByCurrency = (amount, currency) => {
  const num = Number(amount || 0);
  if (!Number.isFinite(num)) return 0;
  return currency === "VND" ? Math.round(num) : Number(num.toFixed(2));
};

const computeServerTotals = (caseEntries, vuViecMap, vatRate, currency) => {
  let rawSubtotal = 0;
  for (const entry of caseEntries) {
    const vv = vuViecMap.get(entry.idVuViec);
    const unitPrice = Number(vv?.soTien || 0);
    rawSubtotal += unitPrice * entry.soLuong;
  }
  const tongTien = roundByCurrency(rawSubtotal, currency);
  const thue = roundByCurrency((tongTien * Number(vatRate || 0)) / 100, currency);
  const tongTienSauThue = roundByCurrency(tongTien + thue, currency);
  return { tongTien, thue, tongTienSauThue };
};

const formatVuViecConflictList = (vuViecs) =>
  vuViecs.map((vv) => ({
    id: vv.id,
    maHoSo: vv.maHoSo,
    tenVuViec: vv.tenVuViec,
  }));

export const addDeNghiThanhToan = async (req, res) => {
  try {
    const {
      idDoiTac,
      idKhachHang,
      maHoSo,
      matterName,
      yourRef,
      contactInfo,
      maQuocGia,
      cases,
      loaiTienTe,
      vatRate,
      maNhanSuCapNhap,
      deBitNoteNo,
      ngayGui,
      ngayThanhToan,
      ngayGuiHoaDon,
      ngayXuat,
      ghiChu,
      nguoiNhan,
      tenKhachHang,
    } = req.body || {};

    const cleanDeBitNoteNo = String(deBitNoteNo || "").trim();
    if (!cleanDeBitNoteNo) {
      return res.status(400).json({ message: "Thiếu DeBit Note No" });
    }

    const cleanNguoiNhan = String(nguoiNhan || "").trim();
    if (!cleanNguoiNhan) {
      return res.status(400).json({ message: "Thiếu người nhận (To)" });
    }

    const resolvedIdDoiTac = idDoiTac ? Number(idDoiTac) : null;
    const resolvedIdKhachHang = idKhachHang ? Number(idKhachHang) : null;
    if (!resolvedIdDoiTac && !resolvedIdKhachHang) {
      return res.status(400).json({ message: "Phải cung cấp thông tin khách hàng hoặc đối tác" });
    }
    if (resolvedIdDoiTac !== null && (!Number.isInteger(resolvedIdDoiTac) || resolvedIdDoiTac <= 0)) {
      return res.status(400).json({ message: "idDoiTac không hợp lệ" });
    }
    if (resolvedIdKhachHang !== null && (!Number.isInteger(resolvedIdKhachHang) || resolvedIdKhachHang <= 0)) {
      return res.status(400).json({ message: "idKhachHang không hợp lệ" });
    }

    const cleanMaHoSo = String(maHoSo || "").trim();
    if (!cleanMaHoSo) {
      return res.status(400).json({ message: "Thiếu mã hồ sơ (maHoSo)" });
    }

    const resolvedMaQuocGia = String(maQuocGia || contactInfo?.maQuocGia || "").trim();
    if (!resolvedMaQuocGia) {
      return res.status(400).json({ message: "Thiếu mã quốc gia (maQuocGia)" });
    }

    const casesResult = normalizeCasesInput(cases);
    if (casesResult.error) {
      return res.status(400).json({ message: casesResult.error });
    }
    const normalizedCases = casesResult.value;

    const currencyResult = normalizeCurrency(loaiTienTe, "VND");
    if (currencyResult.error) {
      return res.status(400).json({ message: currencyResult.error });
    }
    const finalCurrency = currencyResult.value;

    const vatResult = parseVatRate(vatRate, 5);
    if (vatResult.error) {
      return res.status(400).json({ message: vatResult.error });
    }
    const finalVatRate = vatResult.value;

    const parsedNgayGui = parseOptionalDate(ngayGui);
    const parsedNgayThanhToan = parseOptionalDate(ngayThanhToan);
    const parsedNgayGuiHoaDon = parseOptionalDate(ngayGuiHoaDon);
    const parsedNgayXuat = parseOptionalDate(ngayXuat);
    for (const d of [parsedNgayGui, parsedNgayThanhToan, parsedNgayGuiHoaDon, parsedNgayXuat]) {
      if (d.error) return res.status(400).json({ message: d.error });
    }

    const caseIds = normalizedCases.map((c) => c.idVuViec);
    const resolvedTenKhachHang = String(contactInfo?.ten || tenKhachHang || "").trim();

    const t = await sequelize.transaction();
    let committed = false;
    try {
      const existingByNo = await DeNghiThanhToan.findOne({
        where: { deBitNoteNo: cleanDeBitNoteNo },
        attributes: ["id"],
        transaction: t,
        lock: t.LOCK.UPDATE,
      });
      if (existingByNo) {
        await t.rollback();
        return res.status(409).json({
          message: `Số Debit Note "${cleanDeBitNoteNo}" đã tồn tại`,
        });
      }

      const lockedVuViecs = await VuViec.findAll({
        where: { id: { [Op.in]: caseIds } },
        transaction: t,
        lock: t.LOCK.UPDATE,
      });
      const vuViecMap = new Map(lockedVuViecs.map((vv) => [vv.id, vv]));

      const missingIds = caseIds.filter((cid) => !vuViecMap.has(cid));
      if (missingIds.length > 0) {
        await t.rollback();
        return res.status(400).json({
          message: `Không tìm thấy vụ việc ID: ${missingIds.join(", ")}`,
        });
      }

      const unapprovedCases = lockedVuViecs.filter(
        (vv) => Boolean(vv.xuatBill) !== true || Number(vv.trangThaiYCTT) !== 3
      );
      if (unapprovedCases.length > 0) {
        await t.rollback();
        return res.status(400).json({
          message: "Chỉ các vụ việc đã xuất bill và được duyệt (trangThaiYCTT = 3) mới được tạo Debit Note",
          invalidCases: formatVuViecConflictList(unapprovedCases),
        });
      }

      const existingLinks = await DeNghiThanhToan_VuViec.findAll({
        where: { idVuViec: { [Op.in]: caseIds } },
        attributes: ["idVuViec", "idDeNghiThanhToan"],
        transaction: t,
        lock: t.LOCK.UPDATE,
      });
      const linkedSet = new Set(existingLinks.map((l) => l.idVuViec));
      const duplicateCases = lockedVuViecs.filter(
        (vv) => Boolean(vv.trangThaiDebitNote) === true || linkedSet.has(vv.id)
      );
      if (duplicateCases.length > 0) {
        await t.rollback();
        return res.status(409).json({
          message: `Vụ việc đã thuộc một Debit Note khác: ${duplicateCases.map((c) => c.tenVuViec || c.id).join(", ")}`,
          duplicateCases: formatVuViecConflictList(duplicateCases),
        });
      }

      const { tongTien, thue, tongTienSauThue } = computeServerTotals(
        normalizedCases,
        vuViecMap,
        finalVatRate,
        finalCurrency
      );

      const finalYourRef = yourRef !== undefined && yourRef !== null && String(yourRef).trim() !== ""
        ? String(yourRef).trim()
        : normalizedCases[0]?.clientsRef || null;

      const newRecord = await DeNghiThanhToan.create(
        {
          deBitNoteNo: cleanDeBitNoteNo,
          maQuocGia: resolvedMaQuocGia,
          idDoiTac: resolvedIdDoiTac,
          idKhachHang: resolvedIdKhachHang,
          maHoSo: cleanMaHoSo,
          matterName: matterName !== undefined && matterName !== null ? String(matterName).trim() || null : null,
          yourRef: finalYourRef,
          nguoiNhan: cleanNguoiNhan,
          tenKhachHang: resolvedTenKhachHang,
          diaChiNguoiNhan: contactInfo?.diaChi || null,
          email: contactInfo?.email || null,
          thue,
          vatRate: finalVatRate,
          tongTien,
          tongTienSauThue,
          loaiTienTe: finalCurrency,
          isAutoImport: false,
          maNhanSuCapNhap: maNhanSuCapNhap || req.user?.maNhanSu || null,
          ngayGui: parsedNgayGui.provided ? parsedNgayGui.value : undefined,
          ngayThanhToan: parsedNgayThanhToan.provided ? parsedNgayThanhToan.value : null,
          ngayGuiHoaDon: parsedNgayGuiHoaDon.provided ? parsedNgayGuiHoaDon.value : null,
          ngayXuat: parsedNgayXuat.provided ? parsedNgayXuat.value : null,
          ghiChu: ghiChu ?? null,
        },
        { transaction: t }
      );

      const caseLinks = normalizedCases.map((c) => ({
        idDeNghiThanhToan: newRecord.id,
        idVuViec: c.idVuViec,
        soLuong: c.soLuong,
        clientsRef: c.clientsRef,
        isAutoImport: false,
      }));
      await DeNghiThanhToan_VuViec.bulkCreate(caseLinks, { transaction: t });

      await VuViec.update(
        {
          trangThaiDebitNote: true,
          ngayDebitNote: (parsedNgayXuat.provided && parsedNgayXuat.value) || formatLocalDateYmd(),
        },
        {
          where: { id: { [Op.in]: caseIds } },
          transaction: t,
        }
      );

      await t.commit();
      committed = true;

      return res.status(201).json({
        message: "Tạo đề nghị thanh toán thành công",
        data: newRecord,
      });
    } catch (error) {
      if (!committed) await t.rollback().catch(() => {});
      if (error?.name === "SequelizeUniqueConstraintError") {
        return res.status(409).json({
          message: "Dữ liệu bị trùng (số Debit Note hoặc vụ việc đã tồn tại trong một Debit Note khác)",
          error: error.message,
        });
      }
      throw error;
    }
  } catch (error) {
    console.error("❌ Lỗi khi tạo đề nghị thanh toán:", error);
    return res.status(500).json({ message: "Lỗi server", error: error.message });
  }
};

const buildGetDeNghiThanhToans = ({ fixedCountry = null } = {}) => async (req, res) => {
  try {
    const {
      fields = [],
      pageIndex = 1,
      pageSize = 20,
      idKhachHang,
      idDoiTac,
      maQuocGia,
      searchText,
    } = req.body || {};

    const page = Math.max(Number(pageIndex) || 1, 1);
    const size = Math.min(Math.max(Number(pageSize) || 20, 1), 200);
    const offset = (page - 1) * size;

    const whereCondition = {};
    if (fixedCountry) {
      whereCondition.maQuocGia = fixedCountry;
    } else if (maQuocGia && String(maQuocGia).trim()) {
      whereCondition.maQuocGia = String(maQuocGia).trim();
    }
    if (idDoiTac) whereCondition.idDoiTac = idDoiTac;
    if (idKhachHang) whereCondition.idKhachHang = idKhachHang;

    const cleanSearch = String(searchText || "").trim();
    if (cleanSearch) {
      const tokens = cleanSearch.split(/\s+/).filter(Boolean);
      whereCondition[Op.and] = tokens.map((tok) => ({
        [Op.or]: [
          { deBitNoteNo: { [Op.like]: `%${tok}%` } },
          { maHoSo: { [Op.like]: `%${tok}%` } },
          { tenKhachHang: { [Op.like]: `%${tok}%` } },
          { nguoiNhan: { [Op.like]: `%${tok}%` } },
        ],
      }));
    }

    const totalItems = await DeNghiThanhToan.count({ where: whereCondition });

    const deNghiThanhToans = await DeNghiThanhToan.findAll({
      where: whereCondition,
      limit: size,
      offset,
      order: [["updatedAt", "DESC"], ["createdAt", "DESC"]],
    });

    const fieldMap = {
      id: (dn) => dn.id,
      maHoSo: (dn) => dn.maHoSo,
      matterName: (dn) => dn.matterName,
      deBitNoteNo: (dn) => dn.deBitNoteNo,
      maQuocGia: (dn) => dn.maQuocGia,
      idKhachHang: (dn) => dn.idKhachHang,
      idDoiTac: (dn) => dn.idDoiTac,
      yourRef: (dn) => dn.yourRef,
      nguoiNhan: (dn) => dn.nguoiNhan,
      tenKhachHang: (dn) => dn.tenKhachHang,
      diaChiNguoiNhan: (dn) => dn.diaChiNguoiNhan,
      email: (dn) => dn.email,
      thue: (dn) => dn.thue,
      vatRate: (dn) => dn.vatRate,
      tongTien: (dn) => dn.tongTien,
      tongTienSauThue: (dn) => dn.tongTienSauThue,
      loaiTienTe: (dn) => dn.loaiTienTe,
      ngayGui: (dn) => dn.ngayGui,
      ngayThanhToan: (dn) => dn.ngayThanhToan,
      ngayGuiHoaDon: (dn) => dn.ngayGuiHoaDon,
      ngayXuat: (dn) => dn.ngayXuat,
      ghiChu: (dn) => dn.ghiChu,
    };

    const result = deNghiThanhToans.map((dn) => {
      const row = { id: dn.id };
      if (Array.isArray(fields)) {
        fields.forEach((f) => {
          if (fieldMap[f]) row[f] = fieldMap[f](dn);
        });
      }
      row.loaiTienTe = dn.loaiTienTe;
      row.vatRate = dn.vatRate !== null && dn.vatRate !== undefined ? Number(dn.vatRate) : 5;
      row.matterName = dn.matterName ?? null;
      return row;
    });

    return res.status(200).json({
      data: result,
      pagination: {
        totalItems,
        totalPages: Math.ceil(totalItems / size),
        pageIndex: page,
        pageSize: size,
      },
    });
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
};

export const getDeNghiThanhToansVN = buildGetDeNghiThanhToans({ fixedCountry: "VN" });

export const getDeNghiThanhToansKH = buildGetDeNghiThanhToans({ fixedCountry: "KH" });

export const getDeNghiThanhToans = buildGetDeNghiThanhToans({ fixedCountry: null });

export const getDeNghiThanhToanDetail = async (req, res) => {
  try {
    const { id } = req.body || {};

    if (!id) {
      return res.status(400).json({ message: "Thiếu id đề nghị thanh toán" });
    }

    const deNghiThanhToan = await DeNghiThanhToan.findOne({
      where: { id },
      include: [
        {
          model: DeNghiThanhToan_VuViec,
          as: "DeNghiThanhToan_VuViec",
          attributes: ["idVuViec", "isAutoImport", "soLuong", "clientsRef"],
          include: [
            {
              model: VuViec,
              as: "VuViec",
              attributes: ["id", "maHoSo", "moTa", "tenVuViec", "soTien", "loaiTienTe", "clientsRef"],
            },
          ],
        },
      ],
    });

    if (!deNghiThanhToan) {
      return res.status(404).json({ message: "Không tìm thấy đề nghị thanh toán" });
    }

    return res.status(200).json({
      data: deNghiThanhToan,
    });
  } catch (error) {
    console.error("❌ Lỗi khi lấy chi tiết đề nghị thanh toán:", error);
    return res.status(500).json({ message: "Lỗi server", error: error.message });
  }
};

export const editDeNghiThanhToan = async (req, res) => {
  try {
    const {
      id,
      idDoiTac,
      idKhachHang,
      maHoSo,
      matterName,
      yourRef,
      contactInfo,
      maQuocGia,
      cases,
      loaiTienTe,
      vatRate,
      maNhanSuCapNhap,
      deBitNoteNo,
      ngayGui,
      ngayThanhToan,
      ngayGuiHoaDon,
      ngayXuat,
      ghiChu,
      nguoiNhan,
    } = req.body || {};

    const numericId = Number(id);
    if (!Number.isInteger(numericId) || numericId <= 0) {
      return res.status(400).json({ message: "Thiếu hoặc sai id đề nghị thanh toán" });
    }

    const cleanDeBitNoteNo = String(deBitNoteNo || "").trim();
    if (!cleanDeBitNoteNo) {
      return res.status(400).json({ message: "Thiếu DeBit Note No" });
    }

    const cleanNguoiNhan = String(nguoiNhan || "").trim();
    if (!cleanNguoiNhan) {
      return res.status(400).json({ message: "Thiếu người nhận (To)" });
    }

    let normalizedCases = null;
    if (cases !== undefined) {
      const casesResult = normalizeCasesInput(cases);
      if (casesResult.error) {
        return res.status(400).json({ message: casesResult.error });
      }
      normalizedCases = casesResult.value;
    }

    const parsedNgayGui = parseOptionalDate(ngayGui);
    const parsedNgayThanhToan = parseOptionalDate(ngayThanhToan);
    const parsedNgayGuiHoaDon = parseOptionalDate(ngayGuiHoaDon);
    const parsedNgayXuat = parseOptionalDate(ngayXuat);
    for (const d of [parsedNgayGui, parsedNgayThanhToan, parsedNgayGuiHoaDon, parsedNgayXuat]) {
      if (d.error) return res.status(400).json({ message: d.error });
    }

    if (loaiTienTe !== undefined && loaiTienTe !== null && String(loaiTienTe).trim() !== "") {
      const currencyCheck = normalizeCurrency(loaiTienTe);
      if (currencyCheck.error) return res.status(400).json({ message: currencyCheck.error });
    }

    if (vatRate !== undefined && vatRate !== null && String(vatRate).trim() !== "") {
      const vatCheck = parseVatRate(vatRate);
      if (vatCheck.error) return res.status(400).json({ message: vatCheck.error });
    }

    const t = await sequelize.transaction();
    let committed = false;
    try {
      const existingRecord = await DeNghiThanhToan.findOne({
        where: { id: numericId },
        transaction: t,
        lock: t.LOCK.UPDATE,
      });
      if (!existingRecord) {
        await t.rollback();
        return res.status(404).json({ message: "Không tìm thấy đề nghị thanh toán" });
      }

      const duplicateByNo = await DeNghiThanhToan.findOne({
        where: {
          deBitNoteNo: cleanDeBitNoteNo,
          id: { [Op.ne]: numericId },
        },
        attributes: ["id"],
        transaction: t,
        lock: t.LOCK.UPDATE,
      });
      if (duplicateByNo) {
        await t.rollback();
        return res.status(409).json({
          message: `Số Debit Note "${cleanDeBitNoteNo}" đã tồn tại`,
        });
      }

      const finalIdDoiTac = idDoiTac !== undefined
        ? (idDoiTac ? Number(idDoiTac) : null)
        : existingRecord.idDoiTac;
      const finalIdKhachHang = idKhachHang !== undefined
        ? (idKhachHang ? Number(idKhachHang) : null)
        : existingRecord.idKhachHang;

      if (!finalIdDoiTac && !finalIdKhachHang) {
        await t.rollback();
        return res.status(400).json({ message: "Phải có ít nhất khách hàng hoặc đối tác" });
      }

      const finalCurrency = normalizeCurrency(loaiTienTe, existingRecord.loaiTienTe || "VND").value;
      const fallbackVatRate = existingRecord.vatRate !== null && existingRecord.vatRate !== undefined
        ? Number(existingRecord.vatRate)
        : 5;
      const finalVatRate = parseVatRate(vatRate, fallbackVatRate).value;
      const finalNgayXuat = parsedNgayXuat.provided ? parsedNgayXuat.value : existingRecord.ngayXuat;

      const existingLinks = await DeNghiThanhToan_VuViec.findAll({
        where: { idDeNghiThanhToan: numericId },
        transaction: t,
        lock: t.LOCK.UPDATE,
      });
      const oldIds = existingLinks.map((l) => l.idVuViec);
      const oldIdSet = new Set(oldIds);

      let effectiveCaseEntries = null;
      let vuViecMap = null;

      if (normalizedCases !== null) {
        const newIds = normalizedCases.map((c) => c.idVuViec);
        const newIdSet = new Set(newIds);
        const removedIds = oldIds.filter((x) => !newIdSet.has(x));
        const addedIds = newIds.filter((x) => !oldIdSet.has(x));

        const lockedNewVuViecs = await VuViec.findAll({
          where: { id: { [Op.in]: newIds } },
          transaction: t,
          lock: t.LOCK.UPDATE,
        });
        vuViecMap = new Map(lockedNewVuViecs.map((vv) => [vv.id, vv]));

        const missingIds = newIds.filter((cid) => !vuViecMap.has(cid));
        if (missingIds.length > 0) {
          await t.rollback();
          return res.status(400).json({
            message: `Không tìm thấy vụ việc ID: ${missingIds.join(", ")}`,
          });
        }

        if (addedIds.length > 0) {
          const addedVuViecs = addedIds.map((cid) => vuViecMap.get(cid));
          const unapprovedAdded = addedVuViecs.filter(
            (vv) => Boolean(vv.xuatBill) !== true || Number(vv.trangThaiYCTT) !== 3
          );
          if (unapprovedAdded.length > 0) {
            await t.rollback();
            return res.status(400).json({
              message: "Vụ việc thêm mới phải đã xuất bill và được duyệt (trangThaiYCTT = 3)",
              invalidCases: formatVuViecConflictList(unapprovedAdded),
            });
          }

          const otherLinks = await DeNghiThanhToan_VuViec.findAll({
            where: {
              idVuViec: { [Op.in]: addedIds },
              idDeNghiThanhToan: { [Op.ne]: numericId },
            },
            attributes: ["idVuViec"],
            transaction: t,
            lock: t.LOCK.UPDATE,
          });
          const otherLinkedSet = new Set(otherLinks.map((l) => l.idVuViec));
          const conflictingAdded = addedVuViecs.filter(
            (vv) => Boolean(vv.trangThaiDebitNote) === true || otherLinkedSet.has(vv.id)
          );
          if (conflictingAdded.length > 0) {
            await t.rollback();
            return res.status(409).json({
              message: `Vụ việc đã thuộc Debit Note khác: ${conflictingAdded.map((c) => c.tenVuViec || c.id).join(", ")}`,
              duplicateCases: formatVuViecConflictList(conflictingAdded),
            });
          }
        }

        await DeNghiThanhToan_VuViec.destroy({
          where: { idDeNghiThanhToan: numericId },
          transaction: t,
        });

        await DeNghiThanhToan_VuViec.bulkCreate(
          normalizedCases.map((c) => ({
            idDeNghiThanhToan: numericId,
            idVuViec: c.idVuViec,
            soLuong: c.soLuong,
            clientsRef: c.clientsRef,
            isAutoImport: false,
          })),
          { transaction: t }
        );

        if (removedIds.length > 0) {
          const remainingOtherLinks = await DeNghiThanhToan_VuViec.findAll({
            where: { idVuViec: { [Op.in]: removedIds } },
            attributes: ["idVuViec"],
            transaction: t,
          });
          const stillLinkedSet = new Set(remainingOtherLinks.map((l) => l.idVuViec));
          const resetIds = removedIds.filter((rid) => !stillLinkedSet.has(rid));
          if (resetIds.length > 0) {
            await VuViec.update(
              { trangThaiDebitNote: false, ngayDebitNote: null },
              { where: { id: { [Op.in]: resetIds } }, transaction: t }
            );
          }
        }

        if (addedIds.length > 0) {
          await VuViec.update(
            {
              trangThaiDebitNote: true,
              ngayDebitNote: finalNgayXuat || formatLocalDateYmd(),
            },
            { where: { id: { [Op.in]: addedIds } }, transaction: t }
          );
        }

        effectiveCaseEntries = normalizedCases;
      } else {
        const lockedOldVuViecs = oldIds.length > 0
          ? await VuViec.findAll({
              where: { id: { [Op.in]: oldIds } },
              transaction: t,
              lock: t.LOCK.UPDATE,
            })
          : [];
        vuViecMap = new Map(lockedOldVuViecs.map((vv) => [vv.id, vv]));
        effectiveCaseEntries = existingLinks.map((l) => ({
          idVuViec: l.idVuViec,
          soLuong: Number(l.soLuong || 1),
          clientsRef: l.clientsRef || null,
        }));
      }

      const { tongTien, thue, tongTienSauThue } = computeServerTotals(
        effectiveCaseEntries,
        vuViecMap,
        finalVatRate,
        finalCurrency
      );

      const resolvedMaQuocGia = String(
        maQuocGia || contactInfo?.maQuocGia || existingRecord.maQuocGia || ""
      ).trim();

      const resolvedMatterName = matterName !== undefined
        ? (matterName !== null && String(matterName).trim() !== "" ? String(matterName).trim() : null)
        : existingRecord.matterName;

      const resolvedYourRef = yourRef !== undefined
        ? (yourRef !== null && String(yourRef).trim() !== "" ? String(yourRef).trim() : null)
        : (effectiveCaseEntries[0]?.clientsRef ?? existingRecord.yourRef);

      await existingRecord.update(
        {
          deBitNoteNo: cleanDeBitNoteNo,
          maQuocGia: resolvedMaQuocGia || existingRecord.maQuocGia,
          idDoiTac: finalIdDoiTac,
          idKhachHang: finalIdKhachHang,
          maHoSo: maHoSo !== undefined && String(maHoSo).trim() ? String(maHoSo).trim() : existingRecord.maHoSo,
          matterName: resolvedMatterName,
          yourRef: resolvedYourRef,
          nguoiNhan: cleanNguoiNhan,
          tenKhachHang: contactInfo?.ten !== undefined ? contactInfo.ten : existingRecord.tenKhachHang,
          diaChiNguoiNhan: contactInfo?.diaChi !== undefined ? contactInfo.diaChi : existingRecord.diaChiNguoiNhan,
          email: contactInfo?.email !== undefined ? contactInfo.email : existingRecord.email,
          thue,
          vatRate: finalVatRate,
          tongTien,
          tongTienSauThue,
          loaiTienTe: finalCurrency,
          maNhanSuCapNhap: maNhanSuCapNhap || req.user?.maNhanSu || existingRecord.maNhanSuCapNhap,
          ngayGui: parsedNgayGui.provided ? parsedNgayGui.value : existingRecord.ngayGui,
          ngayThanhToan: parsedNgayThanhToan.provided ? parsedNgayThanhToan.value : existingRecord.ngayThanhToan,
          ngayGuiHoaDon: parsedNgayGuiHoaDon.provided ? parsedNgayGuiHoaDon.value : existingRecord.ngayGuiHoaDon,
          ngayXuat: finalNgayXuat,
          ghiChu: ghiChu !== undefined ? ghiChu : existingRecord.ghiChu,
        },
        { transaction: t }
      );

      await t.commit();
      committed = true;

      return res.status(200).json({
        message: "Cập nhật đề nghị thanh toán thành công",
        data: existingRecord,
      });
    } catch (error) {
      if (!committed) await t.rollback().catch(() => {});
      if (error?.name === "SequelizeUniqueConstraintError") {
        return res.status(409).json({
          message: "Dữ liệu bị trùng (số Debit Note hoặc vụ việc đã thuộc một Debit Note khác)",
          error: error.message,
        });
      }
      throw error;
    }
  } catch (error) {
    console.error("❌ Lỗi khi cập nhật đề nghị thanh toán:", error);
    return res.status(500).json({ message: "Lỗi server", error: error.message });
  }
};

export const deleteDeNghiThanhToan = async (req, res) => {
  try {
    const numericId = Number(req.body?.id);
    if (!Number.isInteger(numericId) || numericId <= 0) {
      return res.status(400).json({ message: "Thiếu hoặc sai id đề nghị thanh toán" });
    }

    const t = await sequelize.transaction();
    let committed = false;
    try {
      const record = await DeNghiThanhToan.findOne({
        where: { id: numericId },
        transaction: t,
        lock: t.LOCK.UPDATE,
      });
      if (!record) {
        await t.rollback();
        return res.status(404).json({ message: "Không tìm thấy đề nghị thanh toán" });
      }

      if (record.ngayThanhToan || record.ngayGuiHoaDon) {
        await t.rollback();
        return res.status(400).json({
          message: "Không thể xóa đề nghị thanh toán đã gửi hóa đơn hoặc đã thanh toán",
        });
      }

      const links = await DeNghiThanhToan_VuViec.findAll({
        where: { idDeNghiThanhToan: numericId },
        attributes: ["idVuViec"],
        transaction: t,
        lock: t.LOCK.UPDATE,
      });
      const linkedVuViecIds = [...new Set(links.map((l) => l.idVuViec).filter(Boolean))];

      await DeNghiThanhToan_VuViec.destroy({
        where: { idDeNghiThanhToan: numericId },
        transaction: t,
      });

      if (linkedVuViecIds.length > 0) {
        const remainingOtherLinks = await DeNghiThanhToan_VuViec.findAll({
          where: { idVuViec: { [Op.in]: linkedVuViecIds } },
          attributes: ["idVuViec"],
          transaction: t,
        });
        const stillLinkedSet = new Set(remainingOtherLinks.map((l) => l.idVuViec));
        const resetIds = linkedVuViecIds.filter((vid) => !stillLinkedSet.has(vid));
        if (resetIds.length > 0) {
          await VuViec.update(
            { trangThaiDebitNote: false, ngayDebitNote: null },
            { where: { id: { [Op.in]: resetIds } }, transaction: t }
          );
        }
      }

      await record.destroy({ transaction: t });

      await t.commit();
      committed = true;

      return res.status(200).json({
        message: "Xóa đề nghị thanh toán thành công",
      });
    } catch (error) {
      if (!committed) await t.rollback().catch(() => {});
      throw error;
    }
  } catch (error) {
    console.error("❌ Lỗi khi xóa đề nghị thanh toán:", error);
    return res.status(500).json({ message: "Lỗi server", error: error.message });
  }
};
