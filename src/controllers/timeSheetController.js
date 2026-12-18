import { Op, QueryTypes } from "sequelize";
import { sequelize } from "../config/db.js";
import { TimeSheet } from "../models/timeSheetModel.js";
import { NhanSu } from "../models/nhanSuModel.js";
import { NhomNhanSu } from "../models/nhomNhanSuModel.js";
import { Auth } from "../models/authModel.js";
import { DonDangKy } from "../models/donDangKyModel.js";
import { DonDangKyNhanHieu_KH } from "../models/KH/donDangKyNhanHieu_KHModel.js";
import { GCN_NH } from "../models/GCN_NHModel.js";
import { GCN_NH_KH } from "../models/GCN_NH_KHModel.js";
import { TuVanChung_VN } from "../models/tuVanChung_VNModel.js";
import { TuVanChung_KH } from "../models/tuVanChung_KHModel.js";
import { DonDKBanQuyenTG_VH } from "../models/DonDKBanQuyenTG_VH.js";
import { VuViec } from "../models/vuViecModel.js";
import { HoSo_VuViec } from "../models/hoSoVuViecModel.js";
import { QuocGia } from "../models/quocGiaModel.js";
import { DoiTac } from "../models/doiTacModel.js";
import { KhachHangCuoi } from "../models/khanhHangCuoiModel.js";
import { isPersonalTimesheetRole, isTimesheetOnlyRole } from "../utils/accountRoles.js";
import {
    BILLING_STATUS,
    BILLING_STATUS_PRIORITY,
    normalizeCaseCode,
    formatDateYmd,
    isAccountingDepartment,
    isAccountingRoleOrDepartment,
    fetchBillingDataByCaseCodes,
    classifyMatterBilling,
} from "../utils/timesheetBillingHelper.js";
import {
    buildTimeSheetReportWorkbook,
    buildBillingAuditWorkbook,
    formatTimestampForFilename,
    formatDateTimeDisplay,
} from "../utils/timesheetExcelHelper.js";

export const roundDecimal = (num, decimals = 2) => {
    if (num === null || num === undefined || isNaN(Number(num))) return 0;
    return Number(Math.round(Number(num) + "e" + decimals) + "e-" + decimals);
};

const getEmployee = async (employeeCode) => {
    if (!employeeCode) return null;
    return NhanSu.findByPk(employeeCode);
};

const parseWorkData = (body, employee) => {
    const hours = Number(body.hours);
    const hourlyRate = Number(employee.hourlyRate || 0);

    if (!Number.isFinite(hours) || hours <= 0 || hours > 24) {
        return { error: "Số giờ làm việc phải lớn hơn 0 và không vượt quá 24 giờ" };
    }

    const safeHours = roundDecimal(hours, 2);
    const safeHourlyRate = roundDecimal(hourlyRate, 2);

    return {
        hours: safeHours,
        hourlyRate: safeHourlyRate,
        totalAmount: roundDecimal(safeHours * safeHourlyRate, 2),
    };
};

const parseOptionalBoolean = (value) => {
    if (value === undefined || value === null || value === "") {
        return { provided: false };
    }
    if (typeof value === "boolean") {
        return { provided: true, value };
    }
    if (typeof value === "number") {
        if (value === 1) return { provided: true, value: true };
        if (value === 0) return { provided: true, value: false };
        return { error: "Giá trị isBillable không hợp lệ" };
    }
    const clean = String(value).trim().toLowerCase();
    if (clean === "true" || clean === "1") return { provided: true, value: true };
    if (clean === "false" || clean === "0") return { provided: true, value: false };
    return { error: "Giá trị isBillable không hợp lệ" };
};

const enrichTimeSheets = async (timeSheets) => {
    if (!timeSheets || timeSheets.length === 0) return [];
    const employeeCodes = [...new Set(timeSheets.map(item => item.employeeCode))];
    const countryCodes = [...new Set(timeSheets.map(item => item.countryCode).filter(Boolean))];
    const partnerCodes = [...new Set(timeSheets.map(item => item.partnerCode).filter(Boolean))];
    const customerCodes = [...new Set(timeSheets.map(item => item.customerCode).filter(Boolean))];
    const [employees, countries, partners, customers] = await Promise.all([
        employeeCodes.length ? NhanSu.findAll({ where: { maNhanSu: { [Op.in]: employeeCodes } }, attributes: ["maNhanSu", "hoTen", "phongBan"] }) : [],
        countryCodes.length ? QuocGia.findAll({ where: { maQuocGia: { [Op.in]: countryCodes } }, attributes: ["maQuocGia", "tenQuocGia"] }) : [],
        partnerCodes.length ? DoiTac.findAll({ where: { maDoiTac: { [Op.in]: partnerCodes } }, attributes: ["maDoiTac", "tenDoiTac"] }) : [],
        customerCodes.length ? KhachHangCuoi.findAll({ where: { maKhachHang: { [Op.in]: customerCodes } }, attributes: ["maKhachHang", "tenKhachHang"] }) : [],
    ]);
    const employeeMap = new Map(employees.map(employee => [employee.maNhanSu, employee.toJSON()]));
    const countryMap = new Map(countries.map(item => [item.maQuocGia, item.tenQuocGia]));
    const partnerMap = new Map(partners.map(item => [item.maDoiTac, item.tenDoiTac]));
    const customerMap = new Map(customers.map(item => [item.maKhachHang, item.tenKhachHang]));

    return timeSheets.map(item => {
        const json = item.toJSON();
        const contributionPercentage = json.contributionPercentage !== undefined && json.contributionPercentage !== null ? Number(json.contributionPercentage) : 0;
        return {
            ...json,
            workDate: formatDateYmd(json.workDate) || json.workDate,
            isBillable: json.isBillable !== undefined && json.isBillable !== null ? Boolean(json.isBillable) : true,
            contributionPercentage,
            contributionRate: contributionPercentage,
            employee: employeeMap.get(item.employeeCode) || null,
            countryName: countryMap.get(item.countryCode) || null,
            partnerName: partnerMap.get(item.partnerCode) || null,
            customerName: customerMap.get(item.customerCode) || null,
        };
    });
};

export const getCaseCodeOptions = async (req, res) => {
    try {
        const {
            searchText = "",
            pageIndex = 1,
            pageSize = 20,
        } = req.body;
        const page = Math.max(Number(pageIndex), 1);
        const size = Math.min(Math.max(Number(pageSize), 1), 100);
        const search = String(searchText).trim();
        const searchTokens = search ? search.split(/\s+/).filter(Boolean) : [];

        const queryConfigs = [
            { model: DonDangKy, field: "maHoSo" },
            { model: DonDangKyNhanHieu_KH, field: "maHoSo" },
            { model: GCN_NH, field: "maHoSo" },
            { model: GCN_NH_KH, field: "maHoSo" },
            { model: TuVanChung_VN, field: "maHoSo" },
            { model: TuVanChung_KH, field: "maHoSo" },
            { model: DonDKBanQuyenTG_VH, field: "maHoSo" },
            { model: VuViec, field: "maHoSo" },
            { model: HoSo_VuViec, field: "maHoSoVuViec" },
            { model: TimeSheet, field: "caseCode" },
        ];

        const caseRows = await Promise.all(
            queryConfigs.map(({ model, field }) => {
                const where = {
                    [field]: {
                        [Op.and]: [
                            { [Op.ne]: null },
                            { [Op.ne]: "" },
                        ]
                    }
                };
                if (model === TimeSheet && isTimesheetOnlyRole(req.user?.role)) {
                    where.employeeCode = req.user.maNhanSu;
                }
                if (searchTokens.length > 0) {
                    searchTokens.forEach(tok => {
                        where[field][Op.and].push({ [Op.like]: `%${tok}%` });
                    });
                }
                return model.findAll({
                    attributes: [[field, "caseCode"]],
                    where,
                    raw: true,
                }).catch(err => {
                    console.error(`Lỗi khi lấy caseCode từ ${model?.name || field}:`, err?.message);
                    return [];
                });
            })
        );

        let caseCodes = [...new Set(
            caseRows
                .flat()
                .map(item => (typeof item?.caseCode === "string" ? item.caseCode.trim() : ""))
                .filter(Boolean)
        )];

        if (searchTokens.length > 0) {
            caseCodes = caseCodes.filter(code => {
                const lower = code.toLowerCase();
                return searchTokens.every(tok => lower.includes(tok.toLowerCase()));
            });
        }

        caseCodes.sort((first, second) => first.localeCompare(second));

        const offset = (page - 1) * size;
        return res.status(200).json({
            data: caseCodes.slice(offset, offset + size).map(caseCode => ({ caseCode })),
            pagination: {
                totalItems: caseCodes.length,
                totalPages: Math.ceil(caseCodes.length / size),
                pageIndex: page,
                pageSize: size,
            },
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

export const getCaseInfo = async (req, res) => {
    try {
        const { caseCode } = req.body || {};
        if (!caseCode || typeof caseCode !== "string" || !caseCode.trim()) {
            return res.status(200).json({
                caseCode: caseCode || null,
                customerCode: null,
                partnerCode: null,
                countryCode: null,
            });
        }

        const code = caseCode.trim();

        // 1. HoSo_VuViec: maHoSoVuViec = caseCode -> Lấy maKhachHang, maDoiTac, maQuocGiaVuViec
        try {
            const hsvv = await HoSo_VuViec.findOne({
                where: { maHoSoVuViec: code },
                attributes: ["maKhachHang", "maDoiTac", "maQuocGiaVuViec"],
                raw: true,
            });
            if (hsvv) {
                return res.status(200).json({
                    caseCode: code,
                    customerCode: hsvv.maKhachHang || null,
                    partnerCode: hsvv.maDoiTac || null,
                    countryCode: hsvv.maQuocGiaVuViec || null,
                });
            }
        } catch (err) {
            console.error("Lỗi tra cứu HoSo_VuViec:", err?.message);
        }

        // 2. DonDangKy: maHoSo = caseCode -> Join KhachHangCuoi lấy maKhachHang, Join DoiTac lấy maDoiTac
        try {
            const don = await DonDangKy.findOne({
                where: { maHoSo: code },
                include: [
                    {
                        model: KhachHangCuoi,
                        as: "khachHang",
                        attributes: ["maKhachHang", "maQuocGia"],
                        required: false,
                    },
                    {
                        model: DoiTac,
                        as: "doitac",
                        attributes: ["maDoiTac", "maQuocGia"],
                        required: false,
                    },
                ],
                order: [["createdAt", "DESC"]],
            });
            if (don) {
                let customerCode = don.khachHang?.maKhachHang || null;
                let partnerCode = don.doitac?.maDoiTac || null;
                let countryCode = don.khachHang?.maQuocGia || don.doitac?.maQuocGia || "VN";

                if (!customerCode && don.idKhachHang) {
                    const kh = await KhachHangCuoi.findByPk(don.idKhachHang, { attributes: ["maKhachHang", "maQuocGia"], raw: true }).catch(() => null);
                    if (kh?.maKhachHang) {
                        customerCode = kh.maKhachHang;
                        if (!countryCode && kh.maQuocGia) countryCode = kh.maQuocGia;
                    }
                }
                if (!partnerCode && don.idDoiTac) {
                    const dt = await DoiTac.findByPk(don.idDoiTac, { attributes: ["maDoiTac", "maQuocGia"], raw: true }).catch(() => null);
                    if (dt?.maDoiTac) partnerCode = dt.maDoiTac;
                }

                return res.status(200).json({
                    caseCode: code,
                    customerCode: customerCode || null,
                    partnerCode: partnerCode || null,
                    countryCode: countryCode || null,
                });
            }
        } catch (err) {
            console.error("Lỗi tra cứu DonDangKy:", err?.message);
        }

        // 3. VuViec: maHoSo = caseCode -> Lấy idKhachHang -> maKhachHang, idDoiTac -> maDoiTac, maQuocGiaVuViec
        try {
            const vuViec = await VuViec.findOne({
                where: { maHoSo: code },
                include: [
                    {
                        model: KhachHangCuoi,
                        as: "KhachHangCuoi",
                        attributes: ["maKhachHang", "maQuocGia"],
                        required: false,
                    },
                    {
                        model: DoiTac,
                        as: "DoiTac",
                        attributes: ["maDoiTac", "maQuocGia"],
                        required: false,
                    },
                ],
                order: [["createdAt", "DESC"]],
            });
            if (vuViec) {
                let customerCode = vuViec.KhachHangCuoi?.maKhachHang || null;
                let partnerCode = vuViec.DoiTac?.maDoiTac || null;
                let countryCode = vuViec.maQuocGiaVuViec || vuViec.KhachHangCuoi?.maQuocGia || null;

                if (!customerCode && vuViec.idKhachHang) {
                    const kh = await KhachHangCuoi.findByPk(vuViec.idKhachHang, { attributes: ["maKhachHang", "maQuocGia"], raw: true }).catch(() => null);
                    if (kh?.maKhachHang) {
                        customerCode = kh.maKhachHang;
                        if (!countryCode && kh.maQuocGia) countryCode = kh.maQuocGia;
                    }
                }
                if (!partnerCode && vuViec.idDoiTac) {
                    const dt = await DoiTac.findByPk(vuViec.idDoiTac, { attributes: ["maDoiTac", "maQuocGia"], raw: true }).catch(() => null);
                    if (dt?.maDoiTac) partnerCode = dt.maDoiTac;
                }

                return res.status(200).json({
                    caseCode: code,
                    customerCode: customerCode || null,
                    partnerCode: partnerCode || null,
                    countryCode: countryCode || null,
                });
            }
        } catch (err) {
            console.error("Lỗi tra cứu VuViec:", err?.message);
        }

        // 4. GCN_NH: maHoSo = caseCode -> Lấy tương tự
        try {
            const gcn = await GCN_NH.findOne({
                where: { maHoSo: code },
                include: [
                    {
                        model: KhachHangCuoi,
                        as: "KhachHangCuoi",
                        attributes: ["maKhachHang", "maQuocGia"],
                        required: false,
                    },
                    {
                        model: DoiTac,
                        as: "DoiTac",
                        attributes: ["maDoiTac"],
                        required: false,
                    },
                ],
                order: [["createdAt", "DESC"]],
            });
            if (gcn) {
                let customerCode = gcn.KhachHangCuoi?.maKhachHang || null;
                let partnerCode = gcn.DoiTac?.maDoiTac || null;
                let countryCode = gcn.maQuocGia || gcn.KhachHangCuoi?.maQuocGia || "VN";

                if (!customerCode && gcn.idKhachHang) {
                    const kh = await KhachHangCuoi.findByPk(gcn.idKhachHang, { attributes: ["maKhachHang", "maQuocGia"], raw: true }).catch(() => null);
                    if (kh?.maKhachHang) {
                        customerCode = kh.maKhachHang;
                        if (!countryCode && kh.maQuocGia) countryCode = kh.maQuocGia;
                    }
                }
                if (!partnerCode && gcn.idDoiTac) {
                    const dt = await DoiTac.findByPk(gcn.idDoiTac, { attributes: ["maDoiTac"], raw: true }).catch(() => null);
                    if (dt?.maDoiTac) partnerCode = dt.maDoiTac;
                }

                return res.status(200).json({
                    caseCode: code,
                    customerCode: customerCode || null,
                    partnerCode: partnerCode || null,
                    countryCode: countryCode || null,
                });
            }
        } catch (err) {
            console.error("Lỗi tra cứu GCN_NH:", err?.message);
        }

        // Bổ sung: Tra cứu thêm các bảng đơn khác (DonDangKyNhanHieu_KH, TuVanChung_VN, GCN_NH_KH, TuVanChung_KH)
        try {
            const donKH = await DonDangKyNhanHieu_KH.findOne({
                where: { maHoSo: code },
                include: [
                    { model: KhachHangCuoi, as: "khachHang", attributes: ["maKhachHang", "maQuocGia"], required: false },
                    { model: DoiTac, as: "doitac", attributes: ["maDoiTac", "maQuocGia"], required: false },
                ],
                order: [["createdAt", "DESC"]],
            });
            if (donKH) {
                return res.status(200).json({
                    caseCode: code,
                    customerCode: donKH.khachHang?.maKhachHang || null,
                    partnerCode: donKH.doitac?.maDoiTac || null,
                    countryCode: donKH.khachHang?.maQuocGia || donKH.doitac?.maQuocGia || null,
                });
            }

            const tvcVn = await TuVanChung_VN.findOne({
                where: { maHoSo: code },
                include: [
                    { model: KhachHangCuoi, as: "KhachHangCuoi", attributes: ["maKhachHang", "maQuocGia"], required: false },
                    { model: DoiTac, as: "DoiTac", attributes: ["maDoiTac"], required: false },
                ],
                order: [["createdAt", "DESC"]],
            });
            if (tvcVn) {
                return res.status(200).json({
                    caseCode: code,
                    customerCode: tvcVn.KhachHangCuoi?.maKhachHang || null,
                    partnerCode: tvcVn.DoiTac?.maDoiTac || null,
                    countryCode: tvcVn.KhachHangCuoi?.maQuocGia || "VN",
                });
            }

            const gcnKh = await GCN_NH_KH.findOne({
                where: { maHoSo: code },
                include: [
                    { model: KhachHangCuoi, as: "KhachHangCuoi", attributes: ["maKhachHang", "maQuocGia"], required: false },
                    { model: DoiTac, as: "DoiTac", attributes: ["maDoiTac"], required: false },
                ],
                order: [["createdAt", "DESC"]],
            });
            if (gcnKh) {
                return res.status(200).json({
                    caseCode: code,
                    customerCode: gcnKh.KhachHangCuoi?.maKhachHang || null,
                    partnerCode: gcnKh.DoiTac?.maDoiTac || null,
                    countryCode: gcnKh.KhachHangCuoi?.maQuocGia || null,
                });
            }

            const tvcKh = await TuVanChung_KH.findOne({
                where: { maHoSo: code },
                include: [
                    { model: KhachHangCuoi, as: "KhachHangCuoi", attributes: ["maKhachHang", "maQuocGia"], required: false },
                    { model: DoiTac, as: "DoiTac", attributes: ["maDoiTac"], required: false },
                ],
                order: [["createdAt", "DESC"]],
            });
            if (tvcKh) {
                return res.status(200).json({
                    caseCode: code,
                    customerCode: tvcKh.KhachHangCuoi?.maKhachHang || null,
                    partnerCode: tvcKh.DoiTac?.maDoiTac || null,
                    countryCode: tvcKh.KhachHangCuoi?.maQuocGia || null,
                });
            }
        } catch (err) {
            console.error("Lỗi tra cứu bổ sung bảng đơn:", err?.message);
        }

        // 5. TimeSheet: caseCode = caseCode (lấy bản ghi gần nhất có đầy đủ customerCode, partnerCode nếu hồ sơ này từng được log time trước đó)
        try {
            const timesheetScope = isTimesheetOnlyRole(req.user?.role)
                ? { employeeCode: req.user.maNhanSu }
                : {};
            let tsRecord = await TimeSheet.findOne({
                where: {
                    ...timesheetScope,
                    caseCode: code,
                    customerCode: { [Op.and]: [{ [Op.ne]: null }, { [Op.ne]: "" }] },
                    partnerCode: { [Op.and]: [{ [Op.ne]: null }, { [Op.ne]: "" }] },
                },
                order: [["createdAt", "DESC"]],
                raw: true,
            });

            if (!tsRecord) {
                tsRecord = await TimeSheet.findOne({
                    where: {
                        ...timesheetScope,
                        caseCode: code,
                        [Op.or]: [
                            { customerCode: { [Op.and]: [{ [Op.ne]: null }, { [Op.ne]: "" }] } },
                            { partnerCode: { [Op.and]: [{ [Op.ne]: null }, { [Op.ne]: "" }] } },
                        ],
                    },
                    order: [["createdAt", "DESC"]],
                    raw: true,
                });
            }

            if (tsRecord) {
                return res.status(200).json({
                    caseCode: code,
                    customerCode: tsRecord.customerCode || null,
                    partnerCode: tsRecord.partnerCode || null,
                    countryCode: tsRecord.countryCode || null,
                });
            }
        } catch (err) {
            console.error("Lỗi tra cứu TimeSheet:", err?.message);
        }

        // Không tìm thấy trong bất kỳ nguồn nào
        return res.status(200).json({
            caseCode: code,
            customerCode: null,
            partnerCode: null,
            countryCode: null,
        });
    } catch (error) {
        console.error("Lỗi tổng quát getCaseInfo:", error?.message);
        return res.status(200).json({
            caseCode: req.body?.caseCode || null,
            customerCode: null,
            partnerCode: null,
            countryCode: null,
        });
    }
};

export const createTimeSheet = async (req, res) => {
    try {
        const {
            employeeCode: requestedEmployeeCode,
            caseCode,
            countryCode,
            partnerCode,
            customerCode,
            workDate,
            hours,
            activity,
            description,
            notes,
        } = req.body;
        const employeeCode = req.user?.maNhanSu || req.user?.employeeCode;

        if (!employeeCode) {
            return res.status(401).json({
                message: "Không xác định được nhân sự từ tài khoản đăng nhập",
            });
        }

        if (requestedEmployeeCode && requestedEmployeeCode !== employeeCode) {
            return res.status(403).json({
                message: "Bạn chỉ được tạo logtime cho tài khoản của mình",
            });
        }

        const finalEmployeeCode = employeeCode;

        if (req.body.description && req.body.description.length > 10000) {
            return res.status(400).json({ message: "Nội dung công việc không được vượt quá 10.000 ký tự" });
        }

        if (!workDate || !activity) {
            return res.status(400).json({
                message: "Ngày làm việc và hoạt động là bắt buộc",
            });
        }

        const employee = await getEmployee(finalEmployeeCode);
        if (!employee) return res.status(404).json({ message: "Nhân sự không tồn tại" });

        const workData = parseWorkData(req.body, employee);
        if (workData.error) return res.status(400).json({ message: workData.error });

        const rawContribution = req.body.contributionPercentage ?? req.body.contributionRate;
        let contributionPercentage = 0;
        if (rawContribution !== undefined && rawContribution !== null && rawContribution !== "") {
            const parsed = Number(rawContribution);
            if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
                return res.status(400).json({
                    message: "Tỉ lệ đóng góp (contributionPercentage) phải là số từ 0 đến 100",
                });
            }
            contributionPercentage = Math.round(parsed * 100) / 100;
        }

        const parsedIsBillable = parseOptionalBoolean(req.body.isBillable);
        if (parsedIsBillable.error) {
            return res.status(400).json({ message: parsedIsBillable.error });
        }

        const timeSheet = await TimeSheet.create({
            employeeCode: finalEmployeeCode,
            caseCode: caseCode || null,
            countryCode: countryCode || null,
            partnerCode: partnerCode || null,
            customerCode: customerCode || null,
            workDate,
            activity,
            description,
            contributionPercentage,
            isBillable: parsedIsBillable.provided ? parsedIsBillable.value : true,
            status: "APPROVED",
            approvedBy: req.user?.maNhanSu || null,
            approvedAt: new Date(),
            notes,
            ...workData,
        });

        return res.status(201).json({
            message: "Thêm timesheet thành công",
            timeSheet,
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

export const updateTimeSheet = async (req, res) => {
    try {
        const id = req.body?.id || req.query?.id;
        const timeSheet = await TimeSheet.findByPk(id);
        if (!timeSheet) return res.status(404).json({ message: "Timesheet không tồn tại" });

        const currentUserId = req.user?.maNhanSu || req.user?.employeeCode;
        if (!currentUserId || timeSheet.employeeCode !== currentUserId) {
            return res.status(403).json({ message: "Bạn chỉ có quyền chỉnh sửa Time Record của chính mình." });
        }

        if (req.body.description && req.body.description.length > 10000) {
            return res.status(400).json({ message: "Nội dung công việc không được vượt quá 10.000 ký tự" });
        }

        const employeeCode = currentUserId;
        const caseCode = req.body.caseCode ?? timeSheet.caseCode;
        const employee = await getEmployee(employeeCode);
        if (!employee) return res.status(404).json({ message: "Nhân sự không tồn tại" });

        const workData = parseWorkData({
            hours: req.body.hours ?? timeSheet.hours,
        }, employee);
        if (workData.error) return res.status(400).json({ message: workData.error });

        const rawContribution = req.body.contributionPercentage ?? req.body.contributionRate;
        if (rawContribution !== undefined) {
            if (rawContribution === null || rawContribution === "") {
                timeSheet.contributionPercentage = 0;
            } else {
                const parsed = Number(rawContribution);
                if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
                    return res.status(400).json({
                        message: "Tỉ lệ đóng góp (contributionPercentage) phải là số từ 0 đến 100",
                    });
                }
                timeSheet.contributionPercentage = Math.round(parsed * 100) / 100;
            }
        }

        const parsedIsBillable = parseOptionalBoolean(req.body.isBillable);
        if (parsedIsBillable.error) {
            return res.status(400).json({ message: parsedIsBillable.error });
        }

        const fields = ["employeeCode", "caseCode", "countryCode", "partnerCode", "customerCode", "workDate", "activity", "description", "notes"];
        for (const field of fields) {
            if (field === "employeeCode" && isTimesheetOnlyRole(req.user?.role)) continue;
            if (req.body[field] !== undefined) timeSheet[field] = req.body[field];
        }
        if (parsedIsBillable.provided) {
            timeSheet.isBillable = parsedIsBillable.value;
        }
        Object.assign(timeSheet, workData);
        timeSheet.status = "APPROVED";
        timeSheet.approvedBy = req.user?.maNhanSu || timeSheet.approvedBy;
        timeSheet.approvedAt = timeSheet.approvedAt || new Date();
        await timeSheet.save();

        return res.status(200).json({
            message: "Cập nhật timesheet thành công",
            timeSheet,
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

export const getTimeSheetById = async (req, res) => {
    try {
        const { id } = req.body;
        const timeSheet = await TimeSheet.findByPk(id);
        if (!timeSheet) return res.status(404).json({ message: "Timesheet không tồn tại" });
        if (isTimesheetOnlyRole(req.user?.role) && timeSheet.employeeCode !== req.user.maNhanSu) {
            return res.status(403).json({ message: "Bạn chỉ được xem Time Record của chính mình" });
        }

        const [result] = await enrichTimeSheets([timeSheet]);
        return res.status(200).json(result);
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

/**
 * Helper: Kiểm tra một phòng ban có phải là CNTT không
 */
const isCNTTDepartment = (phongBan) => {
    if (!phongBan) return false;
    const clean = String(phongBan).trim().toUpperCase();
    return clean === "CNTT" || clean.includes("CNTT");
};

/**
 * Helper: Lấy danh sách mã nhân sự thuộc phòng ban CNTT
 */
const getCnttEmployeeCodes = async () => {
    try {
        const cnttEmployees = await NhanSu.findAll({
            where: {
                [Op.or]: [
                    { phongBan: "CNTT" },
                    { phongBan: { [Op.like]: "%CNTT%" } },
                ],
            },
            attributes: ["maNhanSu"],
            raw: true,
        });
        return cnttEmployees.map((e) => e.maNhanSu).filter(Boolean);
    } catch (err) {
        console.error("Lỗi getCnttEmployeeCodes:", err);
        return [];
    }
};

/**
 * Helper: Xác định điều kiện lọc employeeCode dựa trên vai trò của người dùng và các tham số lọc
 */
const resolveEmployeeCodeCondition = async (reqUser, targetEmployee, teamManagerCode) => {
    const userRole = String(reqUser?.role || "").toLowerCase();
    const userCode = reqUser?.maNhanSu || reqUser?.employeeCode;

    // Nhân viên / Thực tập sinh chỉ xem data của chính mình
    if (isPersonalTimesheetRole(userRole)) {
        return userCode;
    }

    // Trưởng nhóm (Manager): chỉ xem data của team mình quản lý
    if (userRole === "manager") {
        if (targetEmployee) {
            if (targetEmployee === userCode) return userCode;
            const isInTeam = await NhomNhanSu.findOne({
                where: { managerCode: userCode, maNhanSu: targetEmployee },
            });
            // Nếu thuộc team thì cho xem, nếu không thuộc team thì chỉ xem bản thân
            return isInTeam ? targetEmployee : userCode;
        }

        // Nếu không truyền employeeCode cụ thể -> lấy toàn bộ team của Manager
        const teamMembers = await NhomNhanSu.findAll({
            where: { managerCode: userCode },
            attributes: ["maNhanSu"],
            raw: true,
        });
        const teamCodes = [...new Set([userCode, ...teamMembers.map((m) => m.maNhanSu)])];
        return { [Op.in]: teamCodes };
    }

    // Admin / CEO: có quyền xem tất cả
    if (userRole === "admin" || userRole === "ceo") {
        if (targetEmployee) {
            return targetEmployee;
        }
        if (teamManagerCode) {
            const teamMembers = await NhomNhanSu.findAll({
                where: { managerCode: teamManagerCode },
                attributes: ["maNhanSu"],
                raw: true,
            });
            const teamCodes = [...new Set([teamManagerCode, ...teamMembers.map((m) => m.maNhanSu)])];
            return { [Op.in]: teamCodes };
        }
        // Chế độ xem tổng quan / office task toàn công ty: BẮT BUỘC loại trừ các nhân sự thuộc phòng ban CNTT
        const cnttCodes = await getCnttEmployeeCodes();
        if (cnttCodes.length > 0) {
            return { [Op.notIn]: cnttCodes };
        }
        return null; // Không giới hạn nhân sự (xem toàn bộ công ty)
    }

    return userCode || null;
};

/**
 * Helper: Tra cứu điều kiện lọc customerCode và partnerCode theo cả mã hoặc tên
 */
const resolveCustomerPartnerConditions = async (customerInput, partnerInput) => {
    const conditions = {};
    if (customerInput && String(customerInput).trim()) {
        const custTrim = String(customerInput).trim();
        try {
            const matchedKh = await KhachHangCuoi.findAll({
                where: {
                    [Op.or]: [
                        { maKhachHang: { [Op.like]: "%" + custTrim + "%" } },
                        { tenKhachHang: { [Op.like]: "%" + custTrim + "%" } },
                    ],
                },
                attributes: ["maKhachHang"],
                raw: true,
            });
            const foundCodes = [...new Set(matchedKh.map(k => k.maKhachHang).filter(Boolean))];
            if (foundCodes.length > 0) {
                conditions.customerCode = {
                    [Op.or]: [
                        { [Op.in]: foundCodes },
                        { [Op.like]: "%" + custTrim + "%" },
                    ],
                };
            } else {
                conditions.customerCode = { [Op.like]: "%" + custTrim + "%" };
            }
        } catch {
            conditions.customerCode = { [Op.like]: "%" + custTrim + "%" };
        }
    }

    if (partnerInput && String(partnerInput).trim()) {
        const partTrim = String(partnerInput).trim();
        try {
            const matchedDt = await DoiTac.findAll({
                where: {
                    [Op.or]: [
                        { maDoiTac: { [Op.like]: "%" + partTrim + "%" } },
                        { tenDoiTac: { [Op.like]: "%" + partTrim + "%" } },
                    ],
                },
                attributes: ["maDoiTac"],
                raw: true,
            });
            const foundCodes = [...new Set(matchedDt.map(d => d.maDoiTac).filter(Boolean))];
            if (foundCodes.length > 0) {
                conditions.partnerCode = {
                    [Op.or]: [
                        { [Op.in]: foundCodes },
                        { [Op.like]: "%" + partTrim + "%" },
                    ],
                };
            } else {
                conditions.partnerCode = { [Op.like]: "%" + partTrim + "%" };
            }
        } catch {
            conditions.partnerCode = { [Op.like]: "%" + partTrim + "%" };
        }
    }
    return conditions;
};

const getPeriodDateRange = ({ period, year, month, week, quarter }) => {
    const now = new Date();
    const y = Number(year) || now.getFullYear();
    const mDefault = (Number(month) || (now.getMonth() + 1)) - 1;
    let fromDate, toDate, workingDays;

    if (period === "week") {
        // Tuần thứ N trong tháng (1-indexed)
        const m = mDefault;
        const w = Number(week) || 1;
        const firstDay = new Date(y, m, 1);
        const dayOfWeek = firstDay.getDay() || 7; // Mon=1
        const startOffset = (w - 1) * 7 - (dayOfWeek - 1);
        const startDate = new Date(y, m, 1 + startOffset);
        const endDate = new Date(startDate);
        endDate.setDate(endDate.getDate() + 6);
        // Clamp to month
        const monthStart = new Date(y, m, 1);
        const monthEnd = new Date(y, m + 1, 0);
        fromDate = startDate < monthStart ? monthStart : startDate;
        toDate = endDate > monthEnd ? monthEnd : endDate;

        workingDays = 0;
        const cursor = new Date(fromDate);
        while (cursor <= toDate) {
            const d = cursor.getDay();
            if (d !== 0 && d !== 6) workingDays++;
            cursor.setDate(cursor.getDate() + 1);
        }
    } else if (period === "month") {
        const m = mDefault;
        fromDate = new Date(y, m, 1);
        toDate = new Date(y, m + 1, 0);
        workingDays = 0;
        const cursor = new Date(fromDate);
        while (cursor <= toDate) {
            const d = cursor.getDay();
            if (d !== 0 && d !== 6) workingDays++;
            cursor.setDate(cursor.getDate() + 1);
        }
    } else if (period === "quarter") {
        const q = Number(quarter) || (Math.floor(now.getMonth() / 3) + 1);
        const startMonth = (q - 1) * 3;
        fromDate = new Date(y, startMonth, 1);
        toDate = new Date(y, startMonth + 3, 0);
        workingDays = 0;
        const cursor = new Date(fromDate);
        while (cursor <= toDate) {
            const d = cursor.getDay();
            if (d !== 0 && d !== 6) workingDays++;
            cursor.setDate(cursor.getDate() + 1);
        }
    } else {
        // year
        fromDate = new Date(y, 0, 1);
        toDate = new Date(y, 11, 31);
        workingDays = 0;
        const cursor = new Date(fromDate);
        while (cursor <= toDate) {
            const d = cursor.getDay();
            if (d !== 0 && d !== 6) workingDays++;
            cursor.setDate(cursor.getDate() + 1);
        }
    }

    const fmt = (d) => {
        const yr = d.getFullYear();
        const mo = String(d.getMonth() + 1).padStart(2, "0");
        const dt = String(d.getDate()).padStart(2, "0");
        return `${yr}-${mo}-${dt}`;
    };
    return { fromDate: fmt(fromDate), toDate: fmt(toDate), workingDays };
};

const VALID_PERIODS = new Set(["week", "month", "quarter", "year"]);

const buildTimeSheetFilterWhere = async (reqUser, body = {}, options = {}) => {
    const {
        employeeCode,
        maNhanSu,
        teamManagerCode,
        caseCode,
        maVuViec,
        status,
        trangThai,
        activity,
        hoatDong,
        activities,
        searchText,
        description,
        moTa,
        fromDate,
        toDate,
        period,
        year,
        month,
        week,
        quarter,
        customerCode,
        customerName,
        partnerCode,
        partnerName,
        isBillable,
    } = body || {};

    const where = {};
    const andClauses = [];

    const targetEmployee = employeeCode || maNhanSu;
    const empCondition = options.empConditionOverride !== undefined
        ? options.empConditionOverride
        : await resolveEmployeeCodeCondition(reqUser, targetEmployee, teamManagerCode);
    if (empCondition) {
        where.employeeCode = empCondition;
    }

    const targetCaseCode = caseCode || maVuViec;
    if (targetCaseCode && String(targetCaseCode).trim()) {
        const caseTokens = String(targetCaseCode).trim().split(/\s+/).filter(Boolean);
        caseTokens.forEach((tok) => {
            andClauses.push({ caseCode: { [Op.like]: `%${tok}%` } });
        });
    }

    if (options.requireCaseCode) {
        andClauses.push({
            caseCode: {
                [Op.and]: [{ [Op.ne]: null }, { [Op.ne]: "" }],
            },
        });
    }

    const targetStatus = status || trangThai;
    if (targetStatus && String(targetStatus).trim() && String(targetStatus).trim().toUpperCase() !== "ALL") {
        where.status = String(targetStatus).trim();
    }

    if (Array.isArray(activities)) {
        const cleanActivities = [...new Set(activities.map((a) => String(a || "").trim()).filter(Boolean))];
        if (cleanActivities.length > 0) {
            andClauses.push({ activity: { [Op.in]: cleanActivities } });
        }
    }

    const targetActivity = activity || hoatDong;
    if (targetActivity && String(targetActivity).trim()) {
        const actTokens = String(targetActivity).trim().split(/\s+/).filter(Boolean);
        actTokens.forEach((tok) => {
            andClauses.push({ activity: { [Op.like]: `%${tok}%` } });
        });
    }

    const targetSearch = searchText || description || moTa;
    if (targetSearch && String(targetSearch).trim()) {
        const searchTokens = String(targetSearch).trim().split(/\s+/).filter(Boolean);
        searchTokens.forEach((tok) => {
            andClauses.push({
                [Op.or]: [
                    { description: { [Op.like]: `%${tok}%` } },
                    { activity: { [Op.like]: `%${tok}%` } },
                    { caseCode: { [Op.like]: `%${tok}%` } },
                    { notes: { [Op.like]: `%${tok}%` } },
                ],
            });
        });
    }

    if (
        isBillable !== undefined &&
        isBillable !== null &&
        String(isBillable).trim() !== "" &&
        String(isBillable).trim().toUpperCase() !== "ALL"
    ) {
        const parsedBillable = parseOptionalBoolean(isBillable);
        if (parsedBillable.error) {
            return { filterError: parsedBillable.error };
        }
        if (parsedBillable.provided) {
            where.isBillable = parsedBillable.value;
        }
    }

    const cleanFrom = fromDate && String(fromDate).trim() ? (formatDateYmd(fromDate) || String(fromDate).trim()) : null;
    const cleanTo = toDate && String(toDate).trim() ? (formatDateYmd(toDate) || String(toDate).trim()) : null;
    const normalizedPeriod = period ? String(period).trim().toLowerCase() : "";

    let effectiveFromDate = cleanFrom;
    let effectiveToDate = cleanTo;
    let resolvedPeriod = VALID_PERIODS.has(normalizedPeriod) ? normalizedPeriod : null;

    if (cleanFrom || cleanTo) {
        where.workDate = {};
        if (cleanFrom) where.workDate[Op.gte] = cleanFrom;
        if (cleanTo) where.workDate[Op.lte] = cleanTo;
    } else if (resolvedPeriod) {
        const range = getPeriodDateRange({ period: resolvedPeriod, year, month, week, quarter });
        where.workDate = { [Op.between]: [range.fromDate, range.toDate] };
        effectiveFromDate = range.fromDate;
        effectiveToDate = range.toDate;
    }

    const cpConditions = await resolveCustomerPartnerConditions(
        customerCode || customerName,
        partnerCode || partnerName
    );
    if (cpConditions.customerCode) {
        andClauses.push({ customerCode: cpConditions.customerCode });
    }
    if (cpConditions.partnerCode) {
        andClauses.push({ partnerCode: cpConditions.partnerCode });
    }

    if (andClauses.length > 0) {
        where[Op.and] = andClauses;
    }

    return {
        where,
        effectiveFromDate,
        effectiveToDate,
        resolvedPeriod,
        empCondition,
    };
};

export const listTimeSheets = async (req, res) => {
    try {
        const {
            pageIndex = 1,
            pageSize = 20,
        } = req.body || {};
        const page = Math.max(Number(pageIndex) || 1, 1);
        const size = Math.min(Math.max(Number(pageSize) || 20, 1), 100);

        const { where, filterError } = await buildTimeSheetFilterWhere(req.user, req.body || {});
        if (filterError) {
            return res.status(400).json({ message: filterError });
        }

        const { count, rows } = await TimeSheet.findAndCountAll({
            where,
            limit: size,
            offset: (page - 1) * size,
            order: [["workDate", "DESC"], ["id", "DESC"]],
        });

        return res.status(200).json({
            data: await enrichTimeSheets(rows),
            pagination: {
                totalItems: count,
                totalPages: Math.ceil(count / size),
                pageIndex: page,
                pageSize: size,
            },
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

export const deleteTimeSheet = async (req, res) => {
    try {
        const id = req.body?.id || req.query?.id;
        const timeSheet = await TimeSheet.findByPk(id);
        if (!timeSheet) return res.status(404).json({ message: "Timesheet không tồn tại" });

        const currentUserId = req.user?.maNhanSu || req.user?.employeeCode;
        if (!currentUserId || timeSheet.employeeCode !== currentUserId) {
            return res.status(403).json({ message: "Bạn chỉ có quyền xóa Time Record của chính mình." });
        }

        await timeSheet.destroy();
        return res.status(200).json({ message: "Xóa timesheet thành công" });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

export const getTimeSheetsByCase = async (req, res) => {
    try {
        const { caseCode } = req.body;
        if (!caseCode) return res.status(400).json({ message: "Mã hồ sơ là bắt buộc" });

        const where = { caseCode };
        if (isTimesheetOnlyRole(req.user?.role)) where.employeeCode = req.user.maNhanSu;
        const timeSheets = await TimeSheet.findAll({
            where,
            order: [["workDate", "DESC"], ["id", "DESC"]],
        });
        const data = await enrichTimeSheets(timeSheets);
        const summary = data.reduce((result, item) => {
            result.totalHours += Number(item.hours) || 0;
            result.totalAmount += Number(item.totalAmount) || 0;
            return result;
        }, { totalHours: 0, totalAmount: 0 });

        summary.totalHours = roundDecimal(summary.totalHours, 2);
        summary.totalAmount = roundDecimal(summary.totalAmount, 2);

        return res.status(200).json({ data, summary });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

export const getTimeSheetSummary = async (req, res) => {
    try {
        const { where, filterError } = await buildTimeSheetFilterWhere(req.user, req.body || {});
        if (filterError) {
            return res.status(400).json({ message: filterError });
        }

        const rows = await TimeSheet.findAll({
            where,
            attributes: ["hours", "totalAmount", "caseCode", "contributionPercentage", "employeeCode"],
        });

        const caseContributions = {};
        const summary = rows.reduce((result, item) => {
            result.totalHours += Number(item.hours) || 0;
            result.totalAmount += Number(item.totalAmount) || 0;
            result.totalItems += 1;

            if (item.caseCode) {
                const rate = item.contributionPercentage !== undefined && item.contributionPercentage !== null ? (Number(item.contributionPercentage) || 0) : 0;
                if (!caseContributions[item.caseCode]) {
                    caseContributions[item.caseCode] = {
                        caseCode: item.caseCode,
                        totalContribution: 0,
                        recordsCount: 0,
                        employees: new Set(),
                    };
                }
                caseContributions[item.caseCode].totalContribution += rate;
                caseContributions[item.caseCode].recordsCount += 1;
                if (item.employeeCode) {
                    caseContributions[item.caseCode].employees.add(item.employeeCode);
                }
            }
            return result;
        }, { totalItems: 0, totalHours: 0, totalAmount: 0 });

        summary.totalHours = roundDecimal(summary.totalHours, 2);
        summary.totalAmount = roundDecimal(summary.totalAmount, 2);

        const overContributedCases = Object.values(caseContributions)
            .filter(item => item.totalContribution > 100)
            .map(item => ({
                caseCode: item.caseCode,
                totalContribution: roundDecimal(item.totalContribution, 2),
                recordsCount: item.recordsCount,
                employees: Array.from(item.employees),
            }))
            .sort((a, b) => b.totalContribution - a.totalContribution);

        summary.overContributedCases = overContributedCases;

        return res.status(200).json({ summary });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

export const checkCaseContributions = async (req, res) => {
    try {
        const { caseCode, fromDate, toDate } = req.body;
        const where = {
            caseCode: caseCode ? caseCode : { [Op.and]: [{ [Op.ne]: null }, { [Op.ne]: "" }] },
        };
        if (isTimesheetOnlyRole(req.user?.role)) where.employeeCode = req.user.maNhanSu;
        if (fromDate || toDate) {
            where.workDate = {};
            if (fromDate) where.workDate[Op.gte] = fromDate;
            if (toDate) where.workDate[Op.lte] = toDate;
        }

        const rows = await TimeSheet.findAll({
            where,
            attributes: ["caseCode", "employeeCode", "contributionPercentage", "workDate", "id"],
            raw: true,
        });

        const caseMap = {};
        for (const row of rows) {
            const code = row.caseCode;
            if (!caseMap[code]) {
                caseMap[code] = {
                    caseCode: code,
                    totalContribution: 0,
                    recordsCount: 0,
                    employees: new Set(),
                };
            }
            const rate = row.contributionPercentage !== undefined && row.contributionPercentage !== null ? (Number(row.contributionPercentage) || 0) : 0;
            caseMap[code].totalContribution += rate;
            caseMap[code].recordsCount += 1;
            if (row.employeeCode) caseMap[code].employees.add(row.employeeCode);
        }

        const overContributedCases = Object.values(caseMap)
            .filter(item => item.totalContribution > 100)
            .map(item => ({
                caseCode: item.caseCode,
                totalContribution: Math.round(item.totalContribution * 100) / 100,
                recordsCount: item.recordsCount,
                employees: Array.from(item.employees),
            }));

        return res.status(200).json({
            data: overContributedCases,
            totalOverContributedCases: overContributedCases.length,
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

// ============================================================
// POST /timesheet/kpi
// ============================================================
export const getTimesheetKPI = async (req, res) => {
    try {
        const {
            employeeCode: reqEmployeeCode,
            teamManagerCode,
            period = "month",
            year = new Date().getFullYear(),
            month,
            week,
            quarter,
        } = req.body;

        const userRole = req.user?.role;
        const userCode = req.user?.maNhanSu;

        // Xác định danh sách employee codes được phép xem
        let employeeCodes = [];
        let resolvedManagerCode = null;

        if (isPersonalTimesheetRole(userRole)) {
            // NV chỉ xem bản thân
            employeeCodes = [userCode];
        } else if (userRole === "manager") {
            // Manager: xem team mình
            const teamMembers = await NhomNhanSu.findAll({
                where: { managerCode: userCode },
                attributes: ["maNhanSu"],
                raw: true,
            });
            employeeCodes = [userCode, ...teamMembers.map((m) => m.maNhanSu)];
            resolvedManagerCode = userCode;

            // Nếu filter 1 NV cụ thể trong team
            if (reqEmployeeCode) {
                if (!employeeCodes.includes(reqEmployeeCode)) {
                    return res.status(403).json({ message: "Bạn không có quyền xem dữ liệu nhân viên này" });
                }
                employeeCodes = [reqEmployeeCode];
            }
        } else {
            // admin/CEO: xem tất cả
            if (reqEmployeeCode) {
                employeeCodes = [reqEmployeeCode];
            } else if (teamManagerCode) {
                const teamMembers = await NhomNhanSu.findAll({
                    where: { managerCode: teamManagerCode },
                    attributes: ["maNhanSu"],
                    raw: true,
                });
                employeeCodes = [teamManagerCode, ...teamMembers.map((m) => m.maNhanSu)];
                resolvedManagerCode = teamManagerCode;
            }
            // Nếu không filter gì → lấy tất cả (employeeCodes rỗng = no filter)
        }

        const { fromDate, toDate, workingDays } = getPeriodDateRange({ period, year, month, week, quarter });
        const targetHours = workingDays * 8;

        const where = { workDate: { [Op.between]: [fromDate, toDate] } };
        if (employeeCodes.length > 0) {
            where.employeeCode = { [Op.in]: employeeCodes };
        } else if (!reqEmployeeCode && !teamManagerCode) {
            // Xem toàn công ty: BẮT BUỘC loại trừ nhân sự CNTT khỏi KPI tổng hợp
            const cnttCodes = await getCnttEmployeeCodes();
            if (cnttCodes.length > 0) {
                where.employeeCode = { [Op.notIn]: cnttCodes };
            }
        }

        const rows = await TimeSheet.findAll({
            where,
            attributes: ["employeeCode", "hours", "totalAmount"],
            raw: true,
        });

        // Tổng hợp overall
        const totalHours = rows.reduce((s, r) => s + Number(r.hours), 0);
        const totalAmount = rows.reduce((s, r) => s + Number(r.totalAmount), 0);
        const recordCount = rows.length;

        // Tính targetHours cho từng NV (nếu có nhiều NV → nhân bộ)
        const uniqueEmployees = [...new Set(rows.map((r) => r.employeeCode))];
        const overallTargetHours = uniqueEmployees.length > 0 ? uniqueEmployees.length * targetHours : targetHours;
        const completionRate = overallTargetHours > 0
            ? Math.round((totalHours / overallTargetHours) * 10000) / 100
            : 0;

        // Breakdown theo NV
        const breakdownMap = {};
        for (const row of rows) {
            if (!breakdownMap[row.employeeCode]) {
                breakdownMap[row.employeeCode] = { totalHours: 0, totalAmount: 0 };
            }
            breakdownMap[row.employeeCode].totalHours += Number(row.hours);
            breakdownMap[row.employeeCode].totalAmount += Number(row.totalAmount);
        }

        // Lấy thông tin nhân sự
        const nhanSuList = uniqueEmployees.length > 0
            ? await NhanSu.findAll({
                where: { maNhanSu: { [Op.in]: uniqueEmployees } },
                attributes: ["maNhanSu", "hoTen"],
                raw: true,
            })
            : [];
        const nhanSuMap = new Map(nhanSuList.map((n) => [n.maNhanSu, n.hoTen]));

        const breakdown = uniqueEmployees.map((code) => {
            const data = breakdownMap[code];
            const empTarget = targetHours;
            return {
                employeeCode: code,
                hoTen: nhanSuMap.get(code) || code,
                totalHours: Math.round(data.totalHours * 100) / 100,
                completionRate: empTarget > 0
                    ? Math.round((data.totalHours / empTarget) * 10000) / 100
                    : 0,
                totalAmount: Math.round(data.totalAmount * 100) / 100,
            };
        });

        return res.status(200).json({
            success: true,
            kpi: {
                period,
                fromDate,
                toDate,
                workingDays,
                totalHours: Math.round(totalHours * 100) / 100,
                targetHours: overallTargetHours,
                completionRate,
                totalAmount: Math.round(totalAmount * 100) / 100,
                recordCount,
                breakdown,
            },
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

// ============================================================
// POST /timesheet/office-summary  (CEO only → admin)
// ============================================================
export const getOfficeSummary = async (req, res) => {
    try {
        const {
            period = "month",
            year = new Date().getFullYear(),
            month,
            week,
            quarter,
        } = req.body;

        const { fromDate, toDate, workingDays } = getPeriodDateRange({ period, year, month, week, quarter });
        const targetHoursPerPerson = workingDays * 8;

        // 1. Lấy tất cả nhân sự đang hoạt động kèm Role từ Auth
        const allEmployees = await NhanSu.findAll({
            attributes: ["maNhanSu", "hoTen", "chucVu", "phongBan"],
            include: [
                {
                    model: Auth,
                    as: "Auth",
                    attributes: ["Role"],
                    required: false,
                },
            ],
            raw: true,
            nest: true,
        });

        // Lấy danh sách nhân sự CNTT để loại trừ khỏi thống kê toàn công ty
        const cnttCodes = await getCnttEmployeeCodes();
        const cnttCodesSet = new Set(cnttCodes);

        // Danh sách nhân sự KHÔNG thuộc phòng ban CNTT
        const nonCnttEmployees = allEmployees.filter(
            (emp) => !cnttCodesSet.has(emp.maNhanSu) && !isCNTTDepartment(emp.phongBan)
        );

        // 2. Lấy tất cả nhóm manager
        const allGroups = await NhomNhanSu.findAll({
            attributes: ["id", "managerCode", "maNhanSu", "tenNhom"],
            include: [
                { model: NhanSu, as: "manager", attributes: ["maNhanSu", "hoTen"] },
                { model: NhanSu, as: "thanhVien", attributes: ["maNhanSu", "hoTen"] },
            ],
        });

        const managerCodesSet = new Set(allGroups.map((g) => g.managerCode).filter(Boolean));

        // 3. Lấy tất cả timesheet trong kỳ
        const allRows = await TimeSheet.findAll({
            where: { workDate: { [Op.between]: [fromDate, toDate] } },
            attributes: ["employeeCode", "hours", "totalAmount"],
            raw: true,
        });

        // Map timesheet theo employeeCode
        const tsMap = {};
        for (const row of allRows) {
            const code = row.employeeCode;
            if (!tsMap[code]) {
                tsMap[code] = { totalHours: 0, totalAmount: 0, recordCount: 0 };
            }
            tsMap[code].totalHours += Number(row.hours || 0);
            tsMap[code].totalAmount += Number(row.totalAmount || 0);
            tsMap[code].recordCount += 1;
        }

        // 4. TỔNG TOÀN CÔNG TY (BẮT BUỘC loại trừ các nhân sự thuộc phòng ban CNTT)
        const nonCnttRows = allRows.filter((r) => !cnttCodesSet.has(r.employeeCode));
        const companyTotalHours = nonCnttRows.reduce((s, r) => s + Number(r.hours || 0), 0);
        const companyTotalAmount = nonCnttRows.reduce((s, r) => s + Number(r.totalAmount || 0), 0);
        const companyRecordCount = nonCnttRows.length;
        const companyTargetHours = nonCnttEmployees.length * targetHoursPerPerson;
        const companyCompletionRate = companyTargetHours > 0
            ? Math.round((companyTotalHours / companyTargetHours) * 10000) / 100
            : 0;

        // 5. Build danh sách allStaff: Chỉ bao gồm các nhân sự không thuộc phòng ban CNTT
        const allStaff = nonCnttEmployees.map((emp) => {
            const data = tsMap[emp.maNhanSu] || { totalHours: 0, totalAmount: 0, recordCount: 0 };
            const authRole = emp.Auth?.Role || emp["Auth.Role"] || emp.Role || null;
            const isManager = managerCodesSet.has(emp.maNhanSu) || String(authRole || "").toLowerCase() === "manager";
            const role = authRole || (isManager ? "manager" : "staff");

            return {
                employeeCode: emp.maNhanSu,
                hoTen: emp.hoTen,
                chucVu: emp.chucVu,
                phongBan: emp.phongBan,
                Role: role,
                role: role,
                isManager,
                totalHours: Math.round(data.totalHours * 100) / 100,
                targetHours: targetHoursPerPerson,
                completionRate: targetHoursPerPerson > 0
                    ? Math.round((data.totalHours / targetHoursPerPerson) * 10000) / 100
                    : 0,
                totalAmount: Math.round(data.totalAmount * 100) / 100,
                recordCount: data.recordCount,
            };
        }).sort((a, b) => b.totalHours - a.totalHours);

        // 6. Gom nhóm theo team (nếu có)
        const teamMap = {};
        for (const rec of allGroups) {
            const mgCode = rec.managerCode;
            if (!teamMap[mgCode]) {
                teamMap[mgCode] = {
                    managerCode: mgCode,
                    managerName: rec.manager?.hoTen || mgCode,
                    tenNhom: rec.tenNhom || null,
                    members: [],
                };
            } else if (!teamMap[mgCode].tenNhom && rec.tenNhom) {
                teamMap[mgCode].tenNhom = rec.tenNhom;
            }
            if (rec.thanhVien) {
                teamMap[mgCode].members.push({
                    maNhanSu: rec.thanhVien.maNhanSu,
                    hoTen: rec.thanhVien.hoTen,
                });
            }
        }

        const teams = Object.values(teamMap).map((team) => {
            const allMemberCodes = [team.managerCode, ...team.members.map((m) => m.maNhanSu)];
            const uniqueCodes = [...new Set(allMemberCodes)];
            const memberDetails = uniqueCodes.map((code) => {
                const data = tsMap[code] || { totalHours: 0, totalAmount: 0, recordCount: 0 };
                return {
                    employeeCode: code,
                    hoTen: team.members.find((m) => m.maNhanSu === code)?.hoTen
                        || (code === team.managerCode ? team.managerName : code),
                    totalHours: Math.round(data.totalHours * 100) / 100,
                    completionRate: targetHoursPerPerson > 0
                        ? Math.round((data.totalHours / targetHoursPerPerson) * 10000) / 100
                        : 0,
                    totalAmount: Math.round(data.totalAmount * 100) / 100,
                    recordCount: data.recordCount,
                };
            });

            const teamTotalHours = memberDetails.reduce((s, m) => s + m.totalHours, 0);
            const teamTotalAmount = memberDetails.reduce((s, m) => s + m.totalAmount, 0);
            const teamTargetHours = uniqueCodes.length * targetHoursPerPerson;
            const teamCompletionRate = teamTargetHours > 0
                ? Math.round((teamTotalHours / teamTargetHours) * 10000) / 100
                : 0;

            return {
                managerCode: team.managerCode,
                managerName: team.managerName,
                tenNhom: team.tenNhom || null,
                teamTotalHours: Math.round(teamTotalHours * 100) / 100,
                teamTargetHours,
                teamCompletionRate,
                teamTotalAmount: Math.round(teamTotalAmount * 100) / 100,
                members: memberDetails,
            };
        });

        return res.status(200).json({
            success: true,
            officeSummary: {
                period,
                fromDate,
                toDate,
                workingDays,
                totalHours: Math.round(companyTotalHours * 100) / 100,
                targetHours: companyTargetHours,
                completionRate: companyCompletionRate,
                totalAmount: Math.round(companyTotalAmount * 100) / 100,
                recordCount: companyRecordCount,
                hasTeams: teams.length > 0,
                teams,
                allStaff,
            },
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

// ============================================================
// MATTER MODULE — view/aggregation over TimeSheets table only
// ============================================================

/**
 * POST /timesheet/matter/list
 */
export const getMatterList = async (req, res) => {
    try {
        const {
            caseCode,
            customerCode,
            partnerCode,
            fromDate,
            toDate,
            employeeCode: reqEmployee,
            teamManagerCode,
            pageIndex = 1,
            pageSize = 20,
        } = req.body;

        const page = Math.max(Number(pageIndex) || 1, 1);
        const size = Math.min(Math.max(Number(pageSize) || 20, 1), 100);
        const offset = (page - 1) * size;

        const empCondition = await resolveEmployeeCodeCondition(req.user, reqEmployee, teamManagerCode);

        let filterSql = "";
        const replacements = {
            limit: size,
            offset,
        };

        if (empCondition) {
            if (typeof empCondition === "string") {
                filterSql += " AND ts.employeeCode = :empCode";
                replacements.empCode = empCondition;
            } else if (typeof empCondition === "object") {
                if (Array.isArray(empCondition)) {
                    if (empCondition.length > 0) {
                        filterSql += " AND ts.employeeCode IN (:empCodes)";
                        replacements.empCodes = empCondition;
                    } else {
                        filterSql += " AND 1 = 0";
                    }
                } else if (empCondition[Op.in]) {
                    const codes = empCondition[Op.in];
                    if (codes.length > 0) {
                        filterSql += " AND ts.employeeCode IN (:empCodes)";
                        replacements.empCodes = codes;
                    } else {
                        filterSql += " AND 1 = 0";
                    }
                } else if (empCondition[Op.notIn]) {
                    const excludedCodes = empCondition[Op.notIn];
                    if (excludedCodes.length > 0) {
                        filterSql += " AND ts.employeeCode NOT IN (:excludedEmpCodes)";
                        replacements.excludedEmpCodes = excludedCodes;
                    }
                } else {
                    filterSql += " AND 1 = 0";
                }
            }
        }

        const targetCaseCode = caseCode || req.body?.maVuViec;
        if (targetCaseCode && String(targetCaseCode).trim()) {
            filterSql += " AND ts.caseCode LIKE :caseCodePattern";
            replacements.caseCodePattern = `%${String(targetCaseCode).trim()}%`;
        }

        if (customerCode && String(customerCode).trim()) {
            filterSql += " AND ts.customerCode = :customerCode";
            replacements.customerCode = String(customerCode).trim();
        }

        if (partnerCode && String(partnerCode).trim()) {
            filterSql += " AND ts.partnerCode = :partnerCode";
            replacements.partnerCode = String(partnerCode).trim();
        }

        if (fromDate && String(fromDate).trim()) {
            filterSql += " AND ts.workDate >= :fromDate";
            replacements.fromDate = String(fromDate).trim();
        }

        if (toDate && String(toDate).trim()) {
            filterSql += " AND ts.workDate <= :toDate";
            replacements.toDate = String(toDate).trim();
        }

        const countSql = `
            SELECT COUNT(DISTINCT ts.caseCode) AS totalItems
            FROM timesheets ts
            WHERE ts.caseCode IS NOT NULL AND ts.caseCode != ''
            ${filterSql}
        `;

        const dataSql = `
            SELECT 
                ts.caseCode,
                MAX(ts.customerCode) AS customerCode,
                MAX(kh.tenKhachHang) AS customerName,
                MAX(ts.partnerCode) AS partnerCode,
                MAX(dt.tenDoiTac) AS partnerName,
                MAX(ts.countryCode) AS countryCode,
                MAX(qg.tenQuocGia) AS countryName,
                ROUND(COALESCE(SUM(ts.hours), 0), 2) AS totalHours,
                ROUND(COALESCE(SUM(ts.contributionPercentage), 0), 2) AS totalContributionPercentage,
                COUNT(DISTINCT ts.activity) AS activityCount,
                COUNT(DISTINCT ts.employeeCode) AS employeeCount,
                DATE_FORMAT(MIN(ts.workDate), '%Y-%m-%d') AS earliestWorkDate,
                DATE_FORMAT(MAX(ts.workDate), '%Y-%m-%d') AS latestWorkDate
            FROM timesheets ts
            LEFT JOIN khachhangcuoi kh ON ts.customerCode = kh.maKhachHang
            LEFT JOIN doitac dt ON ts.partnerCode = dt.maDoiTac
            LEFT JOIN quocgia qg ON ts.countryCode = qg.maQuocGia
            WHERE ts.caseCode IS NOT NULL AND ts.caseCode != ''
            ${filterSql}
            GROUP BY ts.caseCode
            ORDER BY latestWorkDate DESC
            LIMIT :limit OFFSET :offset
        `;

        const [countResult, rows] = await Promise.all([
            sequelize.query(countSql, { replacements, type: QueryTypes.SELECT }),
            sequelize.query(dataSql, { replacements, type: QueryTypes.SELECT }),
        ]);

        const totalItems = Number(countResult[0]?.totalItems || 0);
        const totalPages = Math.ceil(totalItems / size);

        const data = rows.map((m) => ({
            caseCode: m.caseCode,
            customerCode: m.customerCode || null,
            customerName: m.customerName || null,
            partnerCode: m.partnerCode || null,
            partnerName: m.partnerName || null,
            countryCode: m.countryCode || null,
            countryName: m.countryName || null,
            totalHours: Number(m.totalHours) || 0,
            totalContributionPercentage: Number(m.totalContributionPercentage) || 0,
            activityCount: Number(m.activityCount) || 0,
            employeeCount: Number(m.employeeCount) || 0,
            earliestWorkDate: formatDateYmd(m.earliestWorkDate),
            latestWorkDate: formatDateYmd(m.latestWorkDate),
        }));

        return res.status(200).json({
            data,
            pagination: {
                totalItems,
                totalPages,
                pageIndex: page,
                pageSize: size,
            },
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

/**
 * POST /timesheet/matter/activities
 */
export const getMatterActivities = async (req, res) => {
    try {
        const { caseCode, fromDate, toDate } = req.body;
        if (!caseCode) return res.status(400).json({ message: "caseCode la bat buoc" });

        const empCondition = await resolveEmployeeCodeCondition(req.user, null, null);
        const where = { caseCode };
        if (empCondition) where.employeeCode = empCondition;
        if (fromDate || toDate) {
            where.workDate = {};
            if (fromDate) where.workDate[Op.gte] = fromDate;
            if (toDate) where.workDate[Op.lte] = toDate;
        }

        const rows = await TimeSheet.findAll({
            where,
            attributes: ["id", "caseCode", "activity", "employeeCode", "hours", "contributionPercentage", "description", "notes", "workDate"],
            order: [["workDate", "DESC"], ["id", "DESC"]],
            raw: true,
        });

        const allCaseRows = isTimesheetOnlyRole(req.user?.role) ? rows : await TimeSheet.findAll({
            where: { caseCode },
            attributes: ["activity", "employeeCode"],
            raw: true,
        });

        const groupMap = new Map();
        for (const row of rows) {
            const key = `${row.activity}|||${row.employeeCode}`;
            if (!groupMap.has(key)) {
                groupMap.set(key, {
                    activity: row.activity,
                    employeeCode: row.employeeCode,
                    totalHours: 0,
                    contributionPercentage: 0,
                    latestDescription: null,
                    latestNotes: null,
                    latestWorkDate: null,
                    earliestWorkDate: null,
                    recordCount: 0,
                    latestRecordId: null,
                });
            }
            const g = groupMap.get(key);
            g.totalHours = roundDecimal(g.totalHours + Number(row.hours || 0), 2);
            g.contributionPercentage = roundDecimal(g.contributionPercentage + Number(row.contributionPercentage || 0), 2);
            g.recordCount += 1;
            const wd = row.workDate ? String(row.workDate).slice(0, 10) : null;
            if (wd) {
                if (!g.latestWorkDate || wd > g.latestWorkDate) {
                    g.latestWorkDate = wd;
                    g.latestDescription = row.description || null;
                    g.latestNotes = row.notes || null;
                    g.latestRecordId = row.id;
                }
                if (!g.earliestWorkDate || wd < g.earliestWorkDate) g.earliestWorkDate = wd;
            }
        }

        const colleagueMap = new Map();
        for (const row of allCaseRows) {
            if (!row.activity || !row.employeeCode) continue;
            if (!colleagueMap.has(row.activity)) colleagueMap.set(row.activity, new Set());
            colleagueMap.get(row.activity).add(row.employeeCode);
        }

        const allEmpCodes = new Set();
        for (const g of groupMap.values()) allEmpCodes.add(g.employeeCode);
        for (const codes of colleagueMap.values()) codes.forEach(c => allEmpCodes.add(c));

        const nhanSuList = allEmpCodes.size > 0
            ? await NhanSu.findAll({ where: { maNhanSu: { [Op.in]: Array.from(allEmpCodes) } }, attributes: ["maNhanSu", "hoTen"], raw: true })
            : [];
        const nameMap = new Map(nhanSuList.map(n => [n.maNhanSu, n.hoTen]));

        const activities = Array.from(groupMap.values()).map(g => {
            const colleagueCodes = Array.from(colleagueMap.get(g.activity) || []).filter(c => c !== g.employeeCode);
            return {
                activity: g.activity,
                employeeCode: g.employeeCode,
                employeeName: nameMap.get(g.employeeCode) || null,
                totalHours: g.totalHours,
                contributionPercentage: g.contributionPercentage,
                latestDescription: g.latestDescription,
                latestNotes: g.latestNotes,
                latestWorkDate: g.latestWorkDate,
                earliestWorkDate: g.earliestWorkDate,
                recordCount: g.recordCount,
                latestRecordId: g.latestRecordId,
                colleagues: colleagueCodes.map(code => ({ employeeCode: code, employeeName: nameMap.get(code) || null })),
            };
        });

        return res.status(200).json({ caseCode, activities });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

/**
 * POST /timesheet/matter/activity-detail
 */
export const getMatterActivityDetail = async (req, res) => {
    try {
        const { id } = req.body;
        if (!id) return res.status(400).json({ message: "id la bat buoc" });

        const timeSheet = await TimeSheet.findByPk(id, { raw: true });
        if (!timeSheet) return res.status(404).json({ message: "Khong tim thay time record" });

        const userRole = String(req.user?.role || "").toLowerCase();
        const userCode = req.user?.maNhanSu || req.user?.employeeCode;

        if (isPersonalTimesheetRole(userRole)) {
            if (timeSheet.employeeCode !== userCode) {
                return res.status(403).json({ message: "Ban chi duoc xem time record cua chinh minh" });
            }
        } else if (userRole === "manager") {
            if (timeSheet.employeeCode !== userCode) {
                const inTeam = await NhomNhanSu.findOne({ where: { managerCode: userCode, maNhanSu: timeSheet.employeeCode } });
                if (!inTeam) return res.status(403).json({ message: "Ban khong co quyen xem time record nay" });
            }
        }

        const [empList, custList, partList] = await Promise.all([
            NhanSu.findAll({ where: { maNhanSu: timeSheet.employeeCode }, attributes: ["maNhanSu", "hoTen"], raw: true }),
            timeSheet.customerCode ? KhachHangCuoi.findAll({ where: { maKhachHang: timeSheet.customerCode }, attributes: ["maKhachHang", "tenKhachHang"], raw: true }) : [],
            timeSheet.partnerCode ? DoiTac.findAll({ where: { maDoiTac: timeSheet.partnerCode }, attributes: ["maDoiTac", "tenDoiTac"], raw: true }) : [],
        ]);

        return res.status(200).json({
            id: timeSheet.id,
            caseCode: timeSheet.caseCode,
            activity: timeSheet.activity,
            description: timeSheet.description,
            contributionPercentage: Number(timeSheet.contributionPercentage || 0),
            notes: timeSheet.notes,
            employeeCode: timeSheet.employeeCode,
            employeeName: empList[0]?.hoTen || null,
            workDate: timeSheet.workDate ? String(timeSheet.workDate).slice(0, 10) : null,
            hours: Number(timeSheet.hours || 0),
            customerCode: timeSheet.customerCode,
            customerName: custList[0]?.tenKhachHang || null,
            partnerCode: timeSheet.partnerCode,
            partnerName: partList[0]?.tenDoiTac || null,
            countryCode: timeSheet.countryCode,
            status: timeSheet.status,
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

/**
 * PUT /timesheet/matter/activity-edit
 * Only owner can edit; only contributionPercentage, description, notes are writable.
 */
export const updateMatterActivity = async (req, res) => {
    try {
        const { id, contributionPercentage, description, notes } = req.body;
        if (!id) return res.status(400).json({ message: "id la bat buoc" });

        const timeSheet = await TimeSheet.findByPk(id);
        if (!timeSheet) return res.status(404).json({ message: "Khong tim thay time record" });

        const userCode = req.user?.maNhanSu || req.user?.employeeCode;
        if (timeSheet.employeeCode !== userCode) {
            return res.status(403).json({ message: "Ban chi duoc chinh sua time record cua chinh minh" });
        }

        if (contributionPercentage !== undefined && contributionPercentage !== null && contributionPercentage !== "") {
            const parsed = Number(contributionPercentage);
            if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
                return res.status(400).json({ message: "contributionPercentage phai la so tu 0 den 100" });
            }
            timeSheet.contributionPercentage = roundDecimal(parsed, 2);
        }
        if (description !== undefined) timeSheet.description = description;
        if (notes !== undefined) timeSheet.notes = notes;

        await timeSheet.save();
        return res.status(200).json({ message: "Cap nhat thanh cong", timeSheet: timeSheet.toJSON() });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

/**
 * DELETE /timesheet/matter/activity-delete
 * Deletes the caller's own record by id. Other employees' records are not affected.
 */
export const deleteMatterActivity = async (req, res) => {
    try {
        const { id } = req.body;
        if (!id) return res.status(400).json({ message: "id la bat buoc" });

        const timeSheet = await TimeSheet.findByPk(id);
        if (!timeSheet) return res.status(404).json({ message: "Khong tim thay time record" });

        const userCode = req.user?.maNhanSu || req.user?.employeeCode;
        if (timeSheet.employeeCode !== userCode) {
            return res.status(403).json({ message: "Ban chi duoc xoa time record cua chinh minh" });
        }

        await timeSheet.destroy();
        return res.status(200).json({ message: "Xoa thanh cong" });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

/**
 * POST /timesheet/matter/check-can-edit-matter
 * canDeleteMatter = true when all records in this caseCode belong to the caller.
 */
export const checkMatterCanEdit = async (req, res) => {
    try {
        const { caseCode } = req.body;
        if (!caseCode) return res.status(400).json({ message: "caseCode la bat buoc" });

        const userCode = req.user?.maNhanSu || req.user?.employeeCode;

        const [totalRecords, myRecords] = await Promise.all([
            TimeSheet.count({ where: { caseCode } }),
            TimeSheet.count({ where: { caseCode, employeeCode: userCode } }),
        ]);

        return res.status(200).json({
            caseCode,
            totalRecords,
            myRecords,
            canDeleteMatter: totalRecords > 0 && totalRecords === myRecords,
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

// ============================================================
// REPORT, ACTIVITY OPTIONS & BILLING AUDIT
// ============================================================

const MAX_EXPORT_ROWS = 50000;

const fetchLookupMapsForRows = async (rows) => {
    const employeeCodes = [...new Set(rows.map((r) => r.employeeCode).filter(Boolean))];
    const countryCodes = [...new Set(rows.map((r) => r.countryCode).filter(Boolean))];
    const partnerCodes = [...new Set(rows.map((r) => r.partnerCode).filter(Boolean))];
    const customerCodes = [...new Set(rows.map((r) => r.customerCode).filter(Boolean))];

    const [employees, countries, partners, customers] = await Promise.all([
        employeeCodes.length
            ? NhanSu.findAll({ where: { maNhanSu: { [Op.in]: employeeCodes } }, attributes: ["maNhanSu", "hoTen", "phongBan"], raw: true })
            : [],
        countryCodes.length
            ? QuocGia.findAll({ where: { maQuocGia: { [Op.in]: countryCodes } }, attributes: ["maQuocGia", "tenQuocGia"], raw: true })
            : [],
        partnerCodes.length
            ? DoiTac.findAll({ where: { maDoiTac: { [Op.in]: partnerCodes } }, attributes: ["maDoiTac", "tenDoiTac"], raw: true })
            : [],
        customerCodes.length
            ? KhachHangCuoi.findAll({ where: { maKhachHang: { [Op.in]: customerCodes } }, attributes: ["maKhachHang", "tenKhachHang"], raw: true })
            : [],
    ]);

    return {
        employeeMap: new Map(employees.map((e) => [e.maNhanSu, e])),
        countryMap: new Map(countries.map((c) => [c.maQuocGia, c.tenQuocGia])),
        partnerMap: new Map(partners.map((p) => [p.maDoiTac, p.tenDoiTac])),
        customerMap: new Map(customers.map((c) => [c.maKhachHang, c.tenKhachHang])),
    };
};

const formatPeriodBannerLabel = ({ resolvedPeriod, effectiveFromDate, effectiveToDate, body }) => {
    if (effectiveFromDate || effectiveToDate) {
        const rangeStr = `${effectiveFromDate || "..."} đến ${effectiveToDate || "..."}`;
        if (resolvedPeriod) {
            return `${resolvedPeriod.toUpperCase()} (${rangeStr})`;
        }
        return rangeStr;
    }
    if (body?.period) {
        return String(body.period).toUpperCase();
    }
    return "Tất cả thời gian";
};

const formatFilterSummary = (body = {}) => {
    const parts = [];
    if (body.employeeCode || body.maNhanSu) parts.push(`Nhân sự=${body.employeeCode || body.maNhanSu}`);
    if (body.teamManagerCode) parts.push(`Team=${body.teamManagerCode}`);
    if (body.caseCode || body.maVuViec) parts.push(`Matter=${body.caseCode || body.maVuViec}`);
    if (body.activity || body.hoatDong) parts.push(`Loại việc=${body.activity || body.hoatDong}`);
    if (Array.isArray(body.activities) && body.activities.length > 0) parts.push(`Loại việc=[${body.activities.join(", ")}]`);
    if (body.customerCode || body.customerName) parts.push(`KH=${body.customerCode || body.customerName}`);
    if (body.partnerCode || body.partnerName) parts.push(`ĐT=${body.partnerCode || body.partnerName}`);
    if (body.billingStatus && String(body.billingStatus).toUpperCase() !== "ALL") parts.push(`TT Phí=${body.billingStatus}`);
    if (body.isBillable !== undefined && body.isBillable !== null && String(body.isBillable).toUpperCase() !== "ALL" && body.isBillable !== "") {
        parts.push(`Tính phí=${body.isBillable}`);
    }
    if (body.searchText) parts.push(`Từ khóa=${body.searchText}`);
    return parts.length > 0 ? parts.join("; ") : "Không có";
};

const buildMatterAndDetailBillingMap = async (rows) => {
    const uniqueCaseCodes = [...new Set(rows.map((r) => String(r.caseCode || "").trim()).filter(Boolean))];
    const billingDataMap = await fetchBillingDataByCaseCodes(uniqueCaseCodes);

    const rowsByNormCase = new Map();
    for (const row of rows) {
        const norm = normalizeCaseCode(row.caseCode);
        if (!norm) continue;
        if (!rowsByNormCase.has(norm)) rowsByNormCase.set(norm, []);
        rowsByNormCase.get(norm).push(row);
    }

    const billingInfoMap = new Map();
    for (const [normCase, caseRows] of rowsByNormCase.entries()) {
        const rawBilling = billingDataMap.get(normCase) || { debitNotes: [], vuViecs: [] };
        billingInfoMap.set(
            normCase,
            classifyMatterBilling({
                debitNotes: rawBilling.debitNotes,
                vuViecs: rawBilling.vuViecs,
                records: caseRows,
            })
        );
    }
    return billingInfoMap;
};

/**
 * POST /api/timesheet/activity-options
 */
export const getActivityOptions = async (req, res) => {
    try {
        const {
            employeeCode,
            maNhanSu,
            teamManagerCode,
            caseCode,
            maVuViec,
            searchText,
            limit = 100,
        } = req.body || {};

        const safeLimit = Math.min(Math.max(Number(limit) || 100, 1), 200);
        const empCondition = await resolveEmployeeCodeCondition(req.user, employeeCode || maNhanSu, teamManagerCode);

        const activityConditions = [
            { [Op.ne]: null },
            { [Op.ne]: "" },
        ];
        if (searchText && String(searchText).trim()) {
            const tokens = String(searchText).trim().split(/\s+/).filter(Boolean);
            tokens.forEach((tok) => {
                activityConditions.push({ [Op.like]: `%${tok}%` });
            });
        }

        const where = {
            activity: { [Op.and]: activityConditions },
        };
        if (empCondition) {
            where.employeeCode = empCondition;
        }
        const targetCaseCode = caseCode || maVuViec;
        if (targetCaseCode && String(targetCaseCode).trim()) {
            where.caseCode = { [Op.like]: `%${String(targetCaseCode).trim()}%` };
        }

        const rows = await TimeSheet.findAll({
            attributes: [[sequelize.fn("DISTINCT", sequelize.col("activity")), "activity"]],
            where,
            raw: true,
        });

        const uniqueActivities = [...new Set(
            rows
                .map((r) => (typeof r.activity === "string" ? r.activity.trim() : ""))
                .filter(Boolean)
        )]
            .sort((a, b) => a.localeCompare(b, "vi"))
            .slice(0, safeLimit);

        return res.status(200).json({
            data: uniqueActivities.map((activity) => ({ activity })),
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

/**
 * POST /api/timesheet/export-excel
 */
export const exportTimeSheetExcel = async (req, res) => {
    try {
        const body = req.body || {};
        const { where, effectiveFromDate, effectiveToDate, resolvedPeriod, filterError } =
            await buildTimeSheetFilterWhere(req.user, body);
        if (filterError) {
            return res.status(400).json({ message: filterError });
        }

        const totalCount = await TimeSheet.count({ where });
        if (totalCount === 0) {
            return res.status(404).json({ message: "Không có dữ liệu phù hợp để xuất báo cáo" });
        }
        if (totalCount > MAX_EXPORT_ROWS) {
            return res.status(400).json({
                message: "Số lượng bản ghi vượt quá 50.000 dòng. Vui lòng thu hẹp khoảng thời gian hoặc thêm bộ lọc.",
            });
        }

        const rawRows = await TimeSheet.findAll({
            where,
            attributes: [
                "id",
                "employeeCode",
                "caseCode",
                "countryCode",
                "partnerCode",
                "customerCode",
                [sequelize.fn("DATE_FORMAT", sequelize.col("workDate"), "%Y-%m-%d"), "workDate"],
                "hours",
                "activity",
                "description",
                "hourlyRate",
                "totalAmount",
                "contributionPercentage",
                "status",
                "notes",
                "isBillable",
            ],
            order: [["workDate", "DESC"], ["id", "DESC"]],
            raw: true,
        });

        const normalizedRows = rawRows.map((r) => ({
            ...r,
            workDate: formatDateYmd(r.workDate),
            isBillable: r.isBillable !== false && Number(r.isBillable ?? 1) !== 0,
        }));

        const [{ employeeMap, countryMap, partnerMap, customerMap }, billingInfoMap] = await Promise.all([
            fetchLookupMapsForRows(normalizedRows),
            buildMatterAndDetailBillingMap(normalizedRows),
        ]);

        const targetBillingStatus = body.billingStatus && String(body.billingStatus).trim().toUpperCase() !== "ALL"
            ? String(body.billingStatus).trim().toUpperCase()
            : null;

        const filteredRows = targetBillingStatus
            ? normalizedRows.filter((r) => {
                const normCase = normalizeCaseCode(r.caseCode);
                if (!normCase) return false;
                return billingInfoMap.get(normCase)?.billingStatus === targetBillingStatus;
            })
            : normalizedRows;

        if (filteredRows.length === 0) {
            return res.status(404).json({ message: "Không có dữ liệu phù hợp để xuất báo cáo" });
        }

        // Sheet 1 rows
        const sheet1Rows = filteredRows.map((row, idx) => {
            const emp = employeeMap.get(row.employeeCode);
            const normCase = normalizeCaseCode(row.caseCode);
            const billing = normCase ? billingInfoMap.get(normCase) : null;
            const debitNoteNumbers = (billing?.debitNotes || []).map((d) => d.deBitNoteNo).filter(Boolean).join(", ");

            return {
                stt: idx + 1,
                workDate: row.workDate || "",
                employeeCode: row.employeeCode || "",
                employeeName: emp?.hoTen || row.employeeCode || "",
                department: emp?.phongBan || "",
                caseCode: row.caseCode || "",
                customerName: row.customerCode ? (customerMap.get(row.customerCode) || row.customerCode) : "",
                partnerName: row.partnerCode ? (partnerMap.get(row.partnerCode) || row.partnerCode) : "",
                countryName: row.countryCode ? (countryMap.get(row.countryCode) || row.countryCode) : "",
                activity: row.activity || "",
                description: row.description || "",
                hours: roundDecimal(row.hours, 2),
                contributionPercentage: roundDecimal(row.contributionPercentage, 2),
                hourlyRate: roundDecimal(row.hourlyRate, 2),
                totalAmount: roundDecimal(row.totalAmount, 2),
                billableLabel: row.isBillable ? "Có tính phí" : "Không tính phí",
                billingStatusLabel: billing?.billingStatusLabel || "",
                debitNoteNumbers,
                latestDebitNoteDate: billing?.latestDebitNoteDate || "",
                latestInvoiceDate: billing?.latestInvoiceDate || "",
                latestPaymentDate: billing?.latestPaymentDate || "",
                notes: row.notes || "",
            };
        });

        // Sheet 2: Group by Matter
        const matterGroupMap = new Map();
        for (const row of filteredRows) {
            const normCase = normalizeCaseCode(row.caseCode);
            const key = normCase || "__NO_CASE__";
            if (!matterGroupMap.has(key)) {
                matterGroupMap.set(key, {
                    caseCode: normCase ? String(row.caseCode).trim() : "(Không gắn Matter)",
                    normCase,
                    customerCode: row.customerCode || null,
                    partnerCode: row.partnerCode || null,
                    countryCode: row.countryCode || null,
                    activities: new Set(),
                    employees: new Set(),
                    recordCount: 0,
                    totalHours: 0,
                    totalAmount: 0,
                });
            }
            const grp = matterGroupMap.get(key);
            if (!grp.customerCode && row.customerCode) grp.customerCode = row.customerCode;
            if (!grp.partnerCode && row.partnerCode) grp.partnerCode = row.partnerCode;
            if (!grp.countryCode && row.countryCode) grp.countryCode = row.countryCode;
            if (row.activity && String(row.activity).trim()) grp.activities.add(String(row.activity).trim());
            if (row.employeeCode) {
                const emp = employeeMap.get(row.employeeCode);
                grp.employees.add(emp?.hoTen ? `${emp.hoTen} (${row.employeeCode})` : row.employeeCode);
            }
            grp.recordCount += 1;
            grp.totalHours += Number(row.hours) || 0;
            grp.totalAmount += Number(row.totalAmount) || 0;
        }

        const matterRows = Array.from(matterGroupMap.values())
            .sort((a, b) => b.totalHours - a.totalHours || a.caseCode.localeCompare(b.caseCode))
            .map((grp, idx) => {
                const billing = grp.normCase ? billingInfoMap.get(grp.normCase) : null;
                const debitNoteNumbers = (billing?.debitNotes || []).map((d) => d.deBitNoteNo).filter(Boolean).join(", ");
                return {
                    stt: idx + 1,
                    caseCode: grp.caseCode,
                    customerName: grp.customerCode ? (customerMap.get(grp.customerCode) || grp.customerCode) : "",
                    partnerName: grp.partnerCode ? (partnerMap.get(grp.partnerCode) || grp.partnerCode) : "",
                    countryName: grp.countryCode ? (countryMap.get(grp.countryCode) || grp.countryCode) : "",
                    activitiesText: [...grp.activities].sort((a, b) => a.localeCompare(b, "vi")).join(", "),
                    employeesText: [...grp.employees].sort((a, b) => a.localeCompare(b, "vi")).join(", "),
                    recordCount: grp.recordCount,
                    totalHours: roundDecimal(grp.totalHours, 2),
                    unbilledHoursAfterLastDN: billing ? roundDecimal(billing.unbilledHoursAfterLastDN, 2) : 0,
                    totalAmount: roundDecimal(grp.totalAmount, 2),
                    billingStatusLabel: billing?.billingStatusLabel || "",
                    debitNoteNumbers,
                    latestDebitNoteDate: billing?.latestDebitNoteDate || "",
                    latestInvoiceDate: billing?.latestInvoiceDate || "",
                    latestPaymentDate: billing?.latestPaymentDate || "",
                };
            });

        // Sheet 3: Group by Activity
        const activityGroupMap = new Map();
        for (const row of filteredRows) {
            const act = String(row.activity || "").trim() || "(Không rõ)";
            if (!activityGroupMap.has(act)) {
                activityGroupMap.set(act, {
                    activity: act,
                    recordCount: 0,
                    matters: new Set(),
                    totalHours: 0,
                    totalAmount: 0,
                });
            }
            const grp = activityGroupMap.get(act);
            grp.recordCount += 1;
            const normCase = normalizeCaseCode(row.caseCode);
            if (normCase) grp.matters.add(normCase);
            grp.totalHours += Number(row.hours) || 0;
            grp.totalAmount += Number(row.totalAmount) || 0;
        }

        const activityRows = Array.from(activityGroupMap.values())
            .sort((a, b) => b.totalHours - a.totalHours || a.activity.localeCompare(b.activity, "vi"))
            .map((grp, idx) => ({
                stt: idx + 1,
                activity: grp.activity,
                recordCount: grp.recordCount,
                matterCount: grp.matters.size,
                totalHours: roundDecimal(grp.totalHours, 2),
                totalAmount: roundDecimal(grp.totalAmount, 2),
            }));

        const callerCode = req.user?.maNhanSu || req.user?.employeeCode || "System";
        const callerRecord = callerCode !== "System"
            ? await NhanSu.findByPk(callerCode, { attributes: ["hoTen"], raw: true })
            : null;
        const exporterLabel = callerRecord?.hoTen ? `${callerRecord.hoTen} (${callerCode})` : callerCode;

        const buffer = await buildTimeSheetReportWorkbook({
            rows: sheet1Rows,
            matterRows,
            activityRows,
            meta: {
                periodLabel: formatPeriodBannerLabel({ resolvedPeriod, effectiveFromDate, effectiveToDate, body }),
                filterSummary: formatFilterSummary(body),
                exporter: exporterLabel,
                exportedAt: formatDateTimeDisplay(),
            },
        });

        const safePeriodTag = String(resolvedPeriod || (effectiveFromDate || effectiveToDate ? "custom" : "all"))
            .replace(/[^a-z0-9_-]/gi, "_");
        const filename = `Bao_cao_Timesheet_${safePeriodTag}_${formatTimestampForFilename()}.xlsx`;

        res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
        res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
        res.setHeader("Access-Control-Expose-Headers", "Content-Disposition");
        return res.status(200).send(Buffer.from(buffer));
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

const resolveBillingAuditAccess = async (reqUser) => {
    const userRole = String(reqUser?.role || "").trim().toLowerCase();
    const userCode = reqUser?.maNhanSu || reqUser?.employeeCode || null;
    const callerNhanSu = userCode
        ? await NhanSu.findByPk(userCode, { attributes: ["maNhanSu", "hoTen", "phongBan"], raw: true })
        : null;

    if (userRole === "admin" || userRole === "ceo") {
        return { allowed: true, scope: "company", hideFinancials: false, userCode, callerNhanSu };
    }
    if (userRole === "manager") {
        return { allowed: true, scope: "team", hideFinancials: false, userCode, callerNhanSu };
    }
    if (isAccountingRoleOrDepartment(userRole, callerNhanSu?.phongBan)) {
        return { allowed: true, scope: "company", hideFinancials: true, userCode, callerNhanSu };
    }
    return { allowed: false, scope: null, hideFinancials: true, userCode, callerNhanSu };
};

const resolveBillingAuditEmpCondition = async (access, targetEmployee, teamManagerCode) => {
    if (access.scope === "team") {
        if (targetEmployee) {
            if (targetEmployee === access.userCode) return access.userCode;
            const isInTeam = await NhomNhanSu.findOne({
                where: { managerCode: access.userCode, maNhanSu: targetEmployee },
            });
            return isInTeam ? targetEmployee : access.userCode;
        }
        const teamMembers = await NhomNhanSu.findAll({
            where: { managerCode: access.userCode },
            attributes: ["maNhanSu"],
            raw: true,
        });
        const teamCodes = [...new Set([access.userCode, ...teamMembers.map((m) => m.maNhanSu)].filter(Boolean))];
        return { [Op.in]: teamCodes };
    }

    // Company scope (admin, ceo, accounting)
    if (targetEmployee) {
        return targetEmployee;
    }
    if (teamManagerCode) {
        const teamMembers = await NhomNhanSu.findAll({
            where: { managerCode: teamManagerCode },
            attributes: ["maNhanSu"],
            raw: true,
        });
        const teamCodes = [...new Set([teamManagerCode, ...teamMembers.map((m) => m.maNhanSu)].filter(Boolean))];
        return { [Op.in]: teamCodes };
    }
    const cnttCodes = await getCnttEmployeeCodes();
    if (cnttCodes.length > 0) {
        return { [Op.notIn]: cnttCodes };
    }
    return null;
};

const computeBillingAuditData = async (reqUser, body, access, { enforceExportLimit = false } = {}) => {
    const includeNonBillableParsed = parseOptionalBoolean(body.includeNonBillable);
    const includeNonBillable = includeNonBillableParsed.provided ? includeNonBillableParsed.value : false;
    const targetEmployee = body.employeeCode || body.maNhanSu;

    const empCondition = await resolveBillingAuditEmpCondition(access, targetEmployee, body.teamManagerCode);

    const filterInput = {
        ...body,
        isBillable: includeNonBillable ? "ALL" : true,
    };

    const { where, effectiveFromDate, effectiveToDate, resolvedPeriod, filterError } =
        await buildTimeSheetFilterWhere(reqUser, filterInput, {
            empConditionOverride: empCondition,
            requireCaseCode: true,
        });

    if (filterError) {
        return { errorStatus: 400, errorMessage: filterError };
    }

    if (enforceExportLimit) {
        const count = await TimeSheet.count({ where });
        if (count === 0) {
            return { errorStatus: 404, errorMessage: "Không có dữ liệu phù hợp để xuất báo cáo" };
        }
        if (count > MAX_EXPORT_ROWS) {
            return {
                errorStatus: 400,
                errorMessage: "Số lượng bản ghi vượt quá 50.000 dòng. Vui lòng thu hẹp khoảng thời gian hoặc thêm bộ lọc.",
            };
        }
    }

    const rawRows = await TimeSheet.findAll({
        where,
        attributes: [
            "id",
            "employeeCode",
            "caseCode",
            "countryCode",
            "partnerCode",
            "customerCode",
            [sequelize.fn("DATE_FORMAT", sequelize.col("workDate"), "%Y-%m-%d"), "workDate"],
            "hours",
            "activity",
            "description",
            "hourlyRate",
            "totalAmount",
            "contributionPercentage",
            "status",
            "notes",
            "isBillable",
        ],
        order: [["workDate", "DESC"], ["id", "DESC"]],
        raw: true,
    });

    const normalizedRows = rawRows.map((r) => ({
        ...r,
        workDate: formatDateYmd(r.workDate),
        isBillable: r.isBillable !== false && Number(r.isBillable ?? 1) !== 0,
    }));

    const [{ employeeMap, countryMap, partnerMap, customerMap }, billingDataMap] = await Promise.all([
        fetchLookupMapsForRows(normalizedRows),
        fetchBillingDataByCaseCodes(normalizedRows.map((r) => r.caseCode)),
    ]);

    const matterMap = new Map();
    for (const row of normalizedRows) {
        const normCase = normalizeCaseCode(row.caseCode);
        if (!normCase) continue;
        if (!matterMap.has(normCase)) {
            matterMap.set(normCase, {
                caseCode: String(row.caseCode).trim(),
                normCase,
                customerCode: row.customerCode || null,
                partnerCode: row.partnerCode || null,
                countryCode: row.countryCode || null,
                activitiesSet: new Set(),
                employeeStatsMap: new Map(),
                recordCount: 0,
                totalHours: 0,
                billableHours: 0,
                totalAmount: 0,
                earliestWorkDate: null,
                latestWorkDate: null,
                accountingRecordCount: 0,
                accountingHours: 0,
                latestAccountingDate: null,
                records: [],
            });
        }
        const m = matterMap.get(normCase);
        if (!m.customerCode && row.customerCode) m.customerCode = row.customerCode;
        if (!m.partnerCode && row.partnerCode) m.partnerCode = row.partnerCode;
        if (!m.countryCode && row.countryCode) m.countryCode = row.countryCode;

        const hrs = Number(row.hours) || 0;
        const amt = Number(row.totalAmount) || 0;
        const emp = employeeMap.get(row.employeeCode);

        m.recordCount += 1;
        m.totalHours += hrs;
        if (row.isBillable) m.billableHours += hrs;
        m.totalAmount += amt;

        if (row.activity && String(row.activity).trim()) {
            m.activitiesSet.add(String(row.activity).trim());
        }

        if (row.employeeCode) {
            if (!m.employeeStatsMap.has(row.employeeCode)) {
                m.employeeStatsMap.set(row.employeeCode, {
                    employeeCode: row.employeeCode,
                    hoTen: emp?.hoTen || row.employeeCode,
                    phongBan: emp?.phongBan || null,
                    hours: 0,
                    recordCount: 0,
                });
            }
            const empStat = m.employeeStatsMap.get(row.employeeCode);
            empStat.hours += hrs;
            empStat.recordCount += 1;
        }

        if (row.workDate) {
            if (!m.earliestWorkDate || row.workDate < m.earliestWorkDate) m.earliestWorkDate = row.workDate;
            if (!m.latestWorkDate || row.workDate > m.latestWorkDate) m.latestWorkDate = row.workDate;
        }

        if (isAccountingDepartment(emp?.phongBan)) {
            m.accountingRecordCount += 1;
            m.accountingHours += hrs;
            if (row.workDate && (!m.latestAccountingDate || row.workDate > m.latestAccountingDate)) {
                m.latestAccountingDate = row.workDate;
            }
        }

        m.records.push({
            id: row.id,
            caseCode: m.caseCode,
            workDate: row.workDate,
            employeeCode: row.employeeCode,
            employeeName: emp?.hoTen || row.employeeCode || null,
            department: emp?.phongBan || null,
            customerCode: row.customerCode || null,
            customerName: row.customerCode ? (customerMap.get(row.customerCode) || null) : null,
            partnerCode: row.partnerCode || null,
            partnerName: row.partnerCode ? (partnerMap.get(row.partnerCode) || null) : null,
            activity: row.activity,
            description: row.description || null,
            hours: roundDecimal(hrs, 2),
            contributionPercentage: roundDecimal(row.contributionPercentage, 2),
            hourlyRate: access.hideFinancials ? null : roundDecimal(row.hourlyRate, 2),
            totalAmount: access.hideFinancials ? null : roundDecimal(amt, 2),
            isBillable: row.isBillable,
            status: row.status,
            notes: row.notes || null,
        });
    }

    const allMatters = [];
    const summary = {
        totalMatters: 0,
        unbilledCount: 0,
        newWorkAfterDnCount: 0,
        dnNoInvoiceCount: 0,
        invoicedUnpaidCount: 0,
        paidCount: 0,
        totalHours: 0,
        unbilledHours: 0,
    };

    for (const m of matterMap.values()) {
        const rawBilling = billingDataMap.get(m.normCase) || { debitNotes: [], vuViecs: [] };
        const classification = classifyMatterBilling({
            debitNotes: rawBilling.debitNotes,
            vuViecs: rawBilling.vuViecs,
            records: m.records,
        });

        const totalHoursRounded = roundDecimal(m.totalHours, 2);
        const billableHoursRounded = roundDecimal(m.billableHours, 2);

        summary.totalMatters += 1;
        summary.totalHours += totalHoursRounded;
        if (classification.billingStatus === BILLING_STATUS.UNBILLED) {
            summary.unbilledCount += 1;
            summary.unbilledHours += billableHoursRounded;
        } else if (classification.billingStatus === BILLING_STATUS.NEW_WORK_AFTER_DN) {
            summary.newWorkAfterDnCount += 1;
            summary.unbilledHours += classification.unbilledHoursAfterLastDN;
        } else if (classification.billingStatus === BILLING_STATUS.DN_NO_INVOICE) {
            summary.dnNoInvoiceCount += 1;
        } else if (classification.billingStatus === BILLING_STATUS.INVOICED_UNPAID) {
            summary.invoicedUnpaidCount += 1;
        } else if (classification.billingStatus === BILLING_STATUS.PAID) {
            summary.paidCount += 1;
        }

        const employees = Array.from(m.employeeStatsMap.values())
            .map((e) => ({
                ...e,
                hours: roundDecimal(e.hours, 2),
            }))
            .sort((a, b) => b.hours - a.hours || a.employeeCode.localeCompare(b.employeeCode));

        allMatters.push({
            caseCode: m.caseCode,
            customerCode: m.customerCode,
            customerName: m.customerCode ? (customerMap.get(m.customerCode) || null) : null,
            partnerCode: m.partnerCode,
            partnerName: m.partnerCode ? (partnerMap.get(m.partnerCode) || null) : null,
            countryCode: m.countryCode,
            countryName: m.countryCode ? (countryMap.get(m.countryCode) || null) : null,
            activities: [...m.activitiesSet].sort((a, b) => a.localeCompare(b, "vi")),
            employees,
            recordCount: m.recordCount,
            totalHours: totalHoursRounded,
            billableHours: billableHoursRounded,
            totalAmount: access.hideFinancials ? null : roundDecimal(m.totalAmount, 2),
            unbilledHoursAfterLastDN: classification.unbilledHoursAfterLastDN,
            earliestWorkDate: m.earliestWorkDate,
            latestWorkDate: m.latestWorkDate,
            billingStatus: classification.billingStatus,
            billingStatusLabel: classification.billingStatusLabel,
            ycttStatus: classification.ycttStatus,
            hasVuViecBillRequest: classification.hasVuViecBillRequest,
            debitNotes: classification.debitNotes,
            latestDebitNoteDate: classification.latestDebitNoteDate,
            latestInvoiceDate: classification.latestInvoiceDate,
            latestPaymentDate: classification.latestPaymentDate,
            accountingRecordCount: m.accountingRecordCount,
            accountingHours: roundDecimal(m.accountingHours, 2),
            latestAccountingDate: m.latestAccountingDate,
            records: m.records,
        });
    }

    summary.totalHours = roundDecimal(summary.totalHours, 2);
    summary.unbilledHours = roundDecimal(summary.unbilledHours, 2);

    const targetStatus = body.billingStatus && String(body.billingStatus).trim().toUpperCase() !== "ALL"
        ? String(body.billingStatus).trim().toUpperCase()
        : null;

    const filteredMatters = (targetStatus
        ? allMatters.filter((m) => m.billingStatus === targetStatus)
        : allMatters
    ).sort((a, b) => {
        const pDiff = (BILLING_STATUS_PRIORITY[a.billingStatus] || 99) - (BILLING_STATUS_PRIORITY[b.billingStatus] || 99);
        if (pDiff !== 0) return pDiff;
        const dateDiff = String(b.latestWorkDate || "").localeCompare(String(a.latestWorkDate || ""));
        if (dateDiff !== 0) return dateDiff;
        return a.caseCode.localeCompare(b.caseCode);
    });

    return {
        summary,
        filteredMatters,
        effectiveFromDate,
        effectiveToDate,
        resolvedPeriod,
    };
};

/**
 * POST /api/timesheet/billing-audit
 */
export const getBillingAudit = async (req, res) => {
    try {
        const access = await resolveBillingAuditAccess(req.user);
        if (!access.allowed) {
            return res.status(403).json({
                message: "Bạn không có quyền truy cập chức năng tra soát tính phí",
            });
        }

        const body = req.body || {};
        const page = Math.max(Number(body.pageIndex) || 1, 1);
        const size = Math.min(Math.max(Number(body.pageSize) || 20, 1), 100);

        const result = await computeBillingAuditData(req.user, body, access, { enforceExportLimit: false });
        if (result.errorStatus) {
            return res.status(result.errorStatus).json({ message: result.errorMessage });
        }

        const totalItems = result.filteredMatters.length;
        const totalPages = Math.ceil(totalItems / size);
        const offset = (page - 1) * size;
        const paginated = result.filteredMatters.slice(offset, offset + size);

        return res.status(200).json({
            summary: result.summary,
            data: paginated,
            pagination: {
                totalItems,
                totalPages,
                pageIndex: page,
                pageSize: size,
            },
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

/**
 * POST /api/timesheet/billing-audit/export-excel
 */
export const exportBillingAuditExcel = async (req, res) => {
    try {
        const access = await resolveBillingAuditAccess(req.user);
        if (!access.allowed) {
            return res.status(403).json({
                message: "Bạn không có quyền truy cập chức năng tra soát tính phí",
            });
        }

        const body = req.body || {};
        const result = await computeBillingAuditData(req.user, body, access, { enforceExportLimit: true });
        if (result.errorStatus) {
            return res.status(result.errorStatus).json({ message: result.errorMessage });
        }

        if (result.filteredMatters.length === 0) {
            return res.status(404).json({ message: "Không có dữ liệu phù hợp để xuất báo cáo" });
        }

        const excelMatters = result.filteredMatters.map((m, idx) => ({
            stt: idx + 1,
            caseCode: m.caseCode,
            customerName: m.customerName || m.customerCode || "",
            partnerName: m.partnerName || m.partnerCode || "",
            countryName: m.countryName || m.countryCode || "",
            billingStatusLabel: m.billingStatusLabel,
            ycttStatus: m.ycttStatus || "",
            debitNoteNumbers: m.debitNotes.map((d) => d.deBitNoteNo).filter(Boolean).join(", "),
            latestDebitNoteDate: m.latestDebitNoteDate || "",
            latestInvoiceDate: m.latestInvoiceDate || "",
            latestPaymentDate: m.latestPaymentDate || "",
            totalHours: m.totalHours,
            billableHours: m.billableHours,
            unbilledHoursAfterLastDN: m.unbilledHoursAfterLastDN,
            recordCount: m.recordCount,
            earliestWorkDate: m.earliestWorkDate || "",
            latestWorkDate: m.latestWorkDate || "",
            activitiesText: m.activities.join(", "),
            employeesText: m.employees.map((e) => `${e.hoTen} (${e.employeeCode})`).join(", "),
            accountingRecordCount: m.accountingRecordCount,
            accountingHours: m.accountingHours,
            latestAccountingDate: m.latestAccountingDate || "",
            totalAmount: access.hideFinancials ? null : m.totalAmount,
        }));

        const detailRows = [];
        let detailStt = 0;
        for (const m of result.filteredMatters) {
            const dnNumbers = m.debitNotes.map((d) => d.deBitNoteNo).filter(Boolean).join(", ");
            for (const rec of m.records) {
                detailStt += 1;
                detailRows.push({
                    stt: detailStt,
                    caseCode: m.caseCode,
                    workDate: rec.workDate || "",
                    employeeCode: rec.employeeCode || "",
                    employeeName: rec.employeeName || "",
                    department: rec.department || "",
                    customerName: rec.customerName || rec.customerCode || "",
                    partnerName: rec.partnerName || rec.partnerCode || "",
                    activity: rec.activity || "",
                    description: rec.description || "",
                    hours: rec.hours,
                    hourlyRate: access.hideFinancials ? null : rec.hourlyRate,
                    totalAmount: access.hideFinancials ? null : rec.totalAmount,
                    billableLabel: rec.isBillable ? "Có tính phí" : "Không tính phí",
                    billingStatusLabel: m.billingStatusLabel,
                    debitNoteNumbers: dnNumbers,
                    notes: rec.notes || "",
                });
            }
        }

        const exporterLabel = access.callerNhanSu?.hoTen
            ? `${access.callerNhanSu.hoTen} (${access.userCode})`
            : (access.userCode || "System");

        const buffer = await buildBillingAuditWorkbook({
            matters: excelMatters,
            detailRows,
            hideFinancials: access.hideFinancials,
            meta: {
                periodLabel: formatPeriodBannerLabel({
                    resolvedPeriod: result.resolvedPeriod,
                    effectiveFromDate: result.effectiveFromDate,
                    effectiveToDate: result.effectiveToDate,
                    body,
                }),
                filterSummary: formatFilterSummary(body),
                exporter: exporterLabel,
                exportedAt: formatDateTimeDisplay(),
            },
        });

        const safePeriodTag = String(
            result.resolvedPeriod || (result.effectiveFromDate || result.effectiveToDate ? "custom" : "all")
        ).replace(/[^a-z0-9_-]/gi, "_");
        const filename = `Tra_soat_tinh_phi_${safePeriodTag}_${formatTimestampForFilename()}.xlsx`;

        res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
        res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
        res.setHeader("Access-Control-Expose-Headers", "Content-Disposition");
        return res.status(200).send(Buffer.from(buffer));
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};



