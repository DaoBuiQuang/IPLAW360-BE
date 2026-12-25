import path from "path";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import xlsx from "xlsx";
import { IMAGE_EXTENSIONS, detectFileTypeByMagicBytes } from "./fileStorageHelper.js";

export const MAX_EMBEDDED_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_EMBEDDED_IMAGES_PER_FILE = 1000;

const normalizeTextKey = (raw) =>
    String(raw || "")
        .replace(/^\uFEFF/, "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/đ/g, "d")
        .replace(/Đ/g, "D")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "");

const normalizeSoDonKey = (raw) => {
    const s = String(raw ?? "").trim();
    if (!s) return null;
    const compact = s.replace(/[\s-]+/g, "").toUpperCase();
    return compact || null;
};

const stripBom = (str) => String(str || "").replace(/^\uFEFF/, "");

const decodeXmlEntities = (str) =>
    String(str || "")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
        .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number.parseInt(dec, 10)));

const isZipBuffer = (buffer) =>
    Buffer.isBuffer(buffer) &&
    buffer.length >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    buffer[2] === 0x03 &&
    buffer[3] === 0x04;

const isAuxiliaryImageSheet = (sheetName, primarySheetName) => {
    if (!sheetName) return false;
    if (primarySheetName && String(sheetName).trim().toLowerCase() === String(primarySheetName).trim().toLowerCase()) {
        return false;
    }
    const norm = normalizeTextKey(sheetName);
    return (
        norm.includes("mau_nhan") ||
        norm.includes("nhan_hieu") ||
        norm.includes("logo") ||
        norm.includes("brand_image") ||
        norm.includes("hinh_nhan")
    );
};

const isSoDonHeader = (raw) => {
    const norm = normalizeTextKey(raw);
    return ["so_don", "sodon", "application_no", "so_don_dk"].includes(norm);
};

const looksLikeSoDonValue = (raw) => {
    const s = String(raw ?? "").trim();
    if (!s) return false;
    return /^\d-\d{4}-\d{3,6}$/.test(s) || /^\d{6,8}$/.test(s);
};

const validateEmbeddedImageBuffer = (rawBuffer) => {
    if (!rawBuffer) return null;
    const buf = Buffer.isBuffer(rawBuffer) ? rawBuffer : Buffer.from(rawBuffer);
    if (buf.length < 4 || buf.length > MAX_EMBEDDED_IMAGE_BYTES) return null;

    const detected = detectFileTypeByMagicBytes(buf);
    if (!detected || !IMAGE_EXTENSIONS.has(detected.ext)) {
        return null;
    }
    return {
        buffer: buf,
        ext: detected.ext,
        mime: detected.mime,
    };
};

const extractAttr = (attrStr, attrName) => {
    const escaped = attrName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`(?:^|\\s)${escaped}\\s*=\\s*"([^"]*)"`);
    const m = String(attrStr || "").match(re);
    return m ? decodeXmlEntities(m[1]) : null;
};

const resolveZipTargetPath = (baseFilePath, target) => {
    const cleanTarget = String(target || "").trim();
    if (!cleanTarget) return null;
    if (cleanTarget.startsWith("/")) {
        return path.posix.normalize(cleanTarget.slice(1));
    }
    const baseDir = path.posix.dirname(baseFilePath);
    return path.posix.normalize(path.posix.join(baseDir, cleanTarget));
};

const parseRelsXml = (xmlStr) => {
    const rels = new Map();
    const cleaned = stripBom(xmlStr);
    const re = /<(?:\w+:)?Relationship\b([^>]*?)\/?>/gi;
    let m;
    while ((m = re.exec(cleaned)) !== null) {
        const attrs = m[1];
        const id = extractAttr(attrs, "Id");
        const target = extractAttr(attrs, "Target");
        const type = extractAttr(attrs, "Type") || "";
        const targetMode = extractAttr(attrs, "TargetMode") || "";
        if (!id || !target) continue;
        if (targetMode.toLowerCase() === "external") continue;
        rels.set(id, { id, target, type });
    }
    return rels;
};

/**
 * Engine 1: Đọc ảnh nhúng bằng ExcelJS.
 */
const extractSheetImagesViaExcelJS = async (buffer) => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer);

    const bySheet = new Map();
    let totalExtracted = 0;
    let skippedInvalid = 0;

    for (const ws of wb.worksheets) {
        if (totalExtracted >= MAX_EMBEDDED_IMAGES_PER_FILE) break;
        const images = typeof ws.getImages === "function" ? ws.getImages() : [];
        if (!images || images.length === 0) continue;

        const sheetItems = [];
        for (const img of images) {
            if (totalExtracted >= MAX_EMBEDDED_IMAGES_PER_FILE) break;
            const media = wb.getImage(img.imageId);
            if (!media?.buffer) {
                skippedInvalid += 1;
                continue;
            }
            const validated = validateEmbeddedImageBuffer(media.buffer);
            if (!validated) {
                skippedInvalid += 1;
                continue;
            }
            const tl = img.range?.tl || {};
            const br = img.range?.br || null;
            const rawTlRow = tl.nativeRow ?? tl.row ?? 0;
            const tlRow = Number.isFinite(Number(rawTlRow)) ? Number(rawTlRow) + 1 : 1;
            const rawBrRow = br ? (br.nativeRow ?? br.row ?? rawTlRow) : rawTlRow;
            const brRow = Number.isFinite(Number(rawBrRow)) ? Number(rawBrRow) + 1 : tlRow;

            sheetItems.push({
                tlRow,
                brRow,
                ...validated,
            });
            totalExtracted += 1;
        }

        if (sheetItems.length > 0) {
            bySheet.set(ws.name, sheetItems);
        }
    }

    return { bySheet, totalExtracted, skippedInvalid, engine: "exceljs" };
};

/**
 * Engine 2 (Fallback): Đọc trực tiếp OOXML ZIP (`jszip`) cho các file có namespace `<x:workbook>`
 * hoặc target tuyệt đối `/xl/...` mà ExcelJS 4.4.0 không parse được.
 */
const extractSheetImagesViaOoxmlZip = async (buffer) => {
    const zip = await JSZip.loadAsync(buffer);
    const workbookXmlFile = zip.file("xl/workbook.xml");
    const workbookRelsFile = zip.file("xl/_rels/workbook.xml.rels");
    if (!workbookXmlFile || !workbookRelsFile) {
        return { bySheet: new Map(), totalExtracted: 0, skippedInvalid: 0, engine: "ooxml-zip" };
    }

    const workbookXml = stripBom(await workbookXmlFile.async("string"));
    const workbookRels = parseRelsXml(await workbookRelsFile.async("string"));

    const sheets = [];
    const sheetTagRe = /<(?:\w+:)?sheet\b([^>]*?)\/?>/gi;
    let sm;
    while ((sm = sheetTagRe.exec(workbookXml)) !== null) {
        const attrs = sm[1];
        const name = extractAttr(attrs, "name");
        const rId = extractAttr(attrs, "r:id");
        if (!name || !rId) continue;
        const rel = workbookRels.get(rId);
        if (!rel) continue;
        const sheetPath = resolveZipTargetPath("xl/workbook.xml", rel.target);
        if (sheetPath) sheets.push({ name, sheetPath });
    }

    const bySheet = new Map();
    let totalExtracted = 0;
    let skippedInvalid = 0;

    for (const sheet of sheets) {
        if (totalExtracted >= MAX_EMBEDDED_IMAGES_PER_FILE) break;
        const sheetDir = path.posix.dirname(sheet.sheetPath);
        const sheetBase = path.posix.basename(sheet.sheetPath);
        const sheetRelsPath = path.posix.join(sheetDir, "_rels", `${sheetBase}.rels`);
        const sheetRelsFile = zip.file(sheetRelsPath);
        if (!sheetRelsFile) continue;

        const sheetRels = parseRelsXml(await sheetRelsFile.async("string"));
        const sheetItems = [];

        for (const rel of sheetRels.values()) {
            if (!rel.type.toLowerCase().includes("/drawing")) continue;
            const drawingPath = resolveZipTargetPath(sheet.sheetPath, rel.target);
            if (!drawingPath) continue;
            const drawingFile = zip.file(drawingPath);
            if (!drawingFile) continue;

            const drawingDir = path.posix.dirname(drawingPath);
            const drawingBase = path.posix.basename(drawingPath);
            const drawingRelsFile = zip.file(path.posix.join(drawingDir, "_rels", `${drawingBase}.rels`));
            if (!drawingRelsFile) continue;

            const drawingRels = parseRelsXml(await drawingRelsFile.async("string"));
            const drawingXml = stripBom(await drawingFile.async("string"));

            const anchorRe = /<(?:\w+:)?(oneCellAnchor|twoCellAnchor)\b[\s\S]*?<\/(?:\w+:)?\1>/gi;
            let am;
            while ((am = anchorRe.exec(drawingXml)) !== null) {
                if (totalExtracted >= MAX_EMBEDDED_IMAGES_PER_FILE) break;
                const block = am[0];

                const blipMatch = block.match(/<(?:\w+:)?blip\b([^>]*?)\/?>/i);
                const embedId = blipMatch ? extractAttr(blipMatch[1], "r:embed") : null;
                if (!embedId) continue;

                const imgRel = drawingRels.get(embedId);
                if (!imgRel || !imgRel.type.toLowerCase().includes("/image")) continue;

                const mediaPath = resolveZipTargetPath(drawingPath, imgRel.target);
                if (!mediaPath || mediaPath.includes("..")) continue;
                const mediaFile = zip.file(mediaPath);
                if (!mediaFile) {
                    skippedInvalid += 1;
                    continue;
                }

                // Phòng chống zip bomb trước khi giải nén vào RAM
                const uncompressedSize = Number(mediaFile._data?.uncompressedSize ?? 0);
                if (Number.isFinite(uncompressedSize) && uncompressedSize > MAX_EMBEDDED_IMAGE_BYTES) {
                    skippedInvalid += 1;
                    continue;
                }

                const mediaBuffer = await mediaFile.async("nodebuffer");
                const validated = validateEmbeddedImageBuffer(mediaBuffer);
                if (!validated) {
                    skippedInvalid += 1;
                    continue;
                }

                const fromMatch = block.match(/<(?:\w+:)?from\b[\s\S]*?<(?:\w+:)?row\b[^>]*>\s*(\d+)\s*<\/(?:\w+:)?row>/i);
                const toMatch = block.match(/<(?:\w+:)?to\b[\s\S]*?<(?:\w+:)?row\b[^>]*>\s*(\d+)\s*<\/(?:\w+:)?row>/i);
                const tlRow = fromMatch ? Number.parseInt(fromMatch[1], 10) + 1 : 1;
                const brRow = toMatch ? Number.parseInt(toMatch[1], 10) + 1 : tlRow;

                sheetItems.push({
                    tlRow,
                    brRow,
                    ...validated,
                });
                totalExtracted += 1;
            }
        }

        if (sheetItems.length > 0) {
            bySheet.set(sheet.name, sheetItems);
        }
    }

    return { bySheet, totalExtracted, skippedInvalid, engine: "ooxml-zip" };
};

const zipHasMediaEntries = async (buffer) => {
    try {
        const zip = await JSZip.loadAsync(buffer);
        return Object.keys(zip.files).some((name) => /^xl\/media\//i.test(name) && !zip.files[name].dir);
    } catch {
        return false;
    }
};

const readSoDonRowsFromSheet = (sheet) => {
    const matrix = xlsx.utils.sheet_to_json(sheet, { header: 1, defval: "", range: 0 });
    let headerRowIdx = -1;
    let soDonColIdx = -1;

    for (let r = 0; r < Math.min(20, matrix.length); r++) {
        const row = matrix[r];
        if (!Array.isArray(row)) continue;
        for (let c = 0; c < row.length; c++) {
            if (isSoDonHeader(row[c])) {
                headerRowIdx = r;
                soDonColIdx = c;
                break;
            }
        }
        if (soDonColIdx >= 0) break;
    }

    const found = [];
    if (soDonColIdx >= 0) {
        for (let r = headerRowIdx + 1; r < matrix.length; r++) {
            const rawVal = String(matrix[r]?.[soDonColIdx] ?? "").trim();
            const normSoDon = normalizeSoDonKey(rawVal);
            if (!normSoDon) continue;
            found.push({
                excelRowNumber: r + 1,
                soDon: rawVal,
                normSoDon,
            });
        }
        return found;
    }

    // Fallback: quét các cột đầu tìm mẫu số đơn
    for (let r = 0; r < matrix.length; r++) {
        const row = matrix[r];
        if (!Array.isArray(row)) continue;
        for (let c = 0; c < Math.min(4, row.length); c++) {
            const rawVal = String(row[c] ?? "").trim();
            if (looksLikeSoDonValue(rawVal)) {
                const normSoDon = normalizeSoDonKey(rawVal);
                if (normSoDon) {
                    found.push({ excelRowNumber: r + 1, soDon: rawVal, normSoDon });
                    break;
                }
            }
        }
    }
    return found;
};

/**
 * Trích xuất ảnh mẫu nhãn nhúng trực tiếp trong file `.xlsx`:
 * - Kiểu 1: Sheet phụ `"Mẫu nhãn"` (map theo `normalizeSoDon(soDon)` -> `{ buffer, ext, mime }`).
 * - Kiểu 2: Ảnh nhúng trực tiếp trên dòng dữ liệu của sheet chính (map theo `excelRowNumber` 1-based).
 *
 * Bảo mật: kiểm tra magic bytes (PNG/JPEG/WEBP/GIF), giới hạn 5 MB/ảnh & tối đa 1.000 ảnh/file.
 * Lỗi đọc ảnh không bao giờ làm sập luồng parse dữ liệu văn bản.
 */
export const extractEmbeddedImagesFromXlsxBuffer = async (
    buffer,
    { primarySheetName = null, headerRowNumber = 1, dataRowNumbers = [] } = {}
) => {
    const bySoDon = new Map();
    const byRowNumber = new Map();

    if (!isZipBuffer(buffer)) {
        return {
            bySoDon,
            byRowNumber,
            stats: { totalExtracted: 0, skippedInvalid: 0, engine: "none" },
        };
    }

    try {
        let extraction = null;
        try {
            extraction = await extractSheetImagesViaExcelJS(buffer);
        } catch (excelJsErr) {
            console.warn(
                "[AutoFill] ExcelJS không đọc được cấu trúc ảnh nhúng, chuyển sang fallback OOXML ZIP:",
                excelJsErr?.message || excelJsErr
            );
        }

        if (!extraction || (extraction.totalExtracted === 0 && (await zipHasMediaEntries(buffer)))) {
            extraction = await extractSheetImagesViaOoxmlZip(buffer);
        }

        if (!extraction || extraction.bySheet.size === 0) {
            return {
                bySoDon,
                byRowNumber,
                stats: {
                    totalExtracted: extraction?.totalExtracted || 0,
                    skippedInvalid: extraction?.skippedInvalid || 0,
                    engine: extraction?.engine || "none",
                },
            };
        }

        const sheetWb = xlsx.read(buffer, { type: "buffer", raw: true });
        const validDataRows = (Array.isArray(dataRowNumbers) ? dataRowNumbers : [])
            .map((n) => Number(n))
            .filter((n) => Number.isInteger(n) && n > headerRowNumber)
            .sort((a, b) => a - b);
        const validDataRowSet = new Set(validDataRows);

        for (const [sheetName, images] of extraction.bySheet.entries()) {
            const sortedImages = [...images].sort((a, b) => a.tlRow - b.tlRow);

            // Kiểu 1: Sheet phụ "Mẫu nhãn"
            if (isAuxiliaryImageSheet(sheetName, primarySheetName)) {
                const ws = sheetWb.Sheets[sheetName];
                if (!ws) continue;
                const soDonRows = readSoDonRowsFromSheet(ws);
                if (soDonRows.length === 0) continue;

                for (const img of sortedImages) {
                    const anchorRow = Math.floor(img.tlRow);
                    let target = soDonRows.find((r) => r.excelRowNumber === anchorRow) || null;
                    if (!target) {
                        for (let i = soDonRows.length - 1; i >= 0; i--) {
                            if (soDonRows[i].excelRowNumber <= anchorRow) {
                                target = soDonRows[i];
                                break;
                            }
                        }
                    }
                    if (!target && soDonRows.length === 1) {
                        target = soDonRows[0];
                    }
                    if (target && !bySoDon.has(target.normSoDon)) {
                        bySoDon.set(target.normSoDon, {
                            buffer: img.buffer,
                            ext: img.ext,
                            mime: img.mime,
                        });
                    }
                }
                continue;
            }

            // Kiểu 2: Ảnh nhúng trực tiếp trên sheet dữ liệu chính
            const isPrimary =
                primarySheetName &&
                String(sheetName).trim().toLowerCase() === String(primarySheetName).trim().toLowerCase();
            if (!isPrimary) continue;

            for (const img of sortedImages) {
                const tlInt = Math.floor(img.tlRow);
                const brInt = Math.ceil(img.brRow ?? img.tlRow);
                if (tlInt <= headerRowNumber && !validDataRowSet.has(tlInt)) {
                    continue;
                }

                let matchedRow = null;
                if (validDataRowSet.size > 0) {
                    if (validDataRowSet.has(tlInt)) {
                        matchedRow = tlInt;
                    } else {
                        matchedRow = validDataRows.find((r) => r >= tlInt && r <= brInt) ?? null;
                    }
                } else if (tlInt > headerRowNumber) {
                    matchedRow = tlInt;
                }

                if (matchedRow !== null && !byRowNumber.has(matchedRow)) {
                    byRowNumber.set(matchedRow, {
                        buffer: img.buffer,
                        ext: img.ext,
                        mime: img.mime,
                    });
                }
            }
        }

        return {
            bySoDon,
            byRowNumber,
            stats: {
                totalExtracted: extraction.totalExtracted,
                skippedInvalid: extraction.skippedInvalid,
                matchedBySoDon: bySoDon.size,
                matchedByRowNumber: byRowNumber.size,
                engine: extraction.engine,
            },
        };
    } catch (err) {
        console.warn("[AutoFill] Lỗi trích xuất ảnh nhúng từ file .xlsx:", err?.message || err);
        return {
            bySoDon,
            byRowNumber,
            stats: { totalExtracted: 0, skippedInvalid: 0, engine: "error" },
        };
    }
};
