import fs from "fs";
import path from "path";
import crypto from "crypto";

export const UPLOAD_ROOT_DIR = path.resolve(process.env.UPLOAD_DIR || "uploads");

export const ALLOWED_CATEGORIES = new Set(["brands", "congvan", "autofill", "autofill_images", "tailieu", "uyquyen"]);
export const PRIVATE_CATEGORIES = new Set(["congvan", "autofill", "tailieu"]);
export const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp", "gif"]);
export const ALLOWED_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp", "gif", "pdf", "docx", "xlsx"]);
export const AUTOFILL_EXTENSIONS = new Set(["xlsx", "xls", "csv", "pdf", "docx"]);

const MIME_TO_EXT = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/jpg": "jpg",
    "image/webp": "webp",
    "image/gif": "gif",
    "application/pdf": "pdf",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
    "application/vnd.ms-excel": "xls",
    "text/csv": "csv",
    "application/csv": "csv",
};

const EXT_TO_MIME = {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    webp: "image/webp",
    gif: "image/gif",
    pdf: "application/pdf",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    xls: "application/vnd.ms-excel",
    csv: "text/csv; charset=utf-8",
};

/**
 * Kiểm tra magic bytes thực tế của buffer để chống giả mạo MIME / extension.
 */
export const detectFileTypeByMagicBytes = (buffer, originalMime = "", originalExt = "") => {
    if (!Buffer.isBuffer(buffer) || buffer.length < 4) return null;

    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (
        buffer.length >= 8 &&
        buffer[0] === 0x89 &&
        buffer[1] === 0x50 &&
        buffer[2] === 0x4e &&
        buffer[3] === 0x47 &&
        buffer[4] === 0x0d &&
        buffer[5] === 0x0a &&
        buffer[6] === 0x1a &&
        buffer[7] === 0x0a
    ) {
        return { ext: "png", mime: "image/png" };
    }

    // JPEG: FF D8 FF
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
        return { ext: "jpg", mime: "image/jpeg" };
    }

    // WEBP: RIFF....WEBP
    if (
        buffer.length >= 12 &&
        buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
        buffer.subarray(8, 12).toString("ascii") === "WEBP"
    ) {
        return { ext: "webp", mime: "image/webp" };
    }

    // GIF: GIF87a / GIF89a
    if (buffer.length >= 6) {
        const gifSig = buffer.subarray(0, 6).toString("ascii");
        if (gifSig === "GIF87a" || gifSig === "GIF89a") {
            return { ext: "gif", mime: "image/gif" };
        }
    }

    // PDF: %PDF
    if (buffer.subarray(0, 4).toString("ascii") === "%PDF") {
        return { ext: "pdf", mime: "application/pdf" };
    }

    // ZIP container (DOCX / XLSX): 50 4B 03 04
    if (buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04) {
        const cleanMime = String(originalMime || "").toLowerCase().split(";")[0].trim();
        const cleanExt = String(originalExt || "").toLowerCase().replace(/^\./, "");
        if (cleanExt === "xlsx" || cleanMime.includes("spreadsheetml") || cleanMime.includes("excel")) {
            return { ext: "xlsx", mime: EXT_TO_MIME.xlsx };
        }
        if (cleanExt === "docx" || cleanMime.includes("wordprocessingml") || cleanMime.includes("word")) {
            return { ext: "docx", mime: EXT_TO_MIME.docx };
        }
        // Chỉ cho phép DOCX/XLSX nếu text bên trong ZIP chứa marker chuẩn OOXML
        const sample = buffer.subarray(0, Math.min(buffer.length, 4096)).toString("latin1");
        if (sample.includes("word/")) return { ext: "docx", mime: EXT_TO_MIME.docx };
        if (sample.includes("xl/")) return { ext: "xlsx", mime: EXT_TO_MIME.xlsx };
        return null;
    }

    // OLE2 Compound Document (.xls): D0 CF 11 E0 A1 B1 1A E1
    if (
        buffer.length >= 8 &&
        buffer[0] === 0xd0 &&
        buffer[1] === 0xcf &&
        buffer[2] === 0x11 &&
        buffer[3] === 0xe0 &&
        buffer[4] === 0xa1 &&
        buffer[5] === 0xb1 &&
        buffer[6] === 0x1a &&
        buffer[7] === 0xe1
    ) {
        return { ext: "xls", mime: EXT_TO_MIME.xls };
    }

    // CSV plain text (chỉ chấp nhận khi extension là csv hoặc MIME csv và không chứa byte NUL)
    const cleanMime = String(originalMime || "").toLowerCase().split(";")[0].trim();
    const cleanExt = String(originalExt || "").toLowerCase().replace(/^\./, "");
    if (cleanExt === "csv" || cleanMime === "text/csv" || cleanMime === "application/csv") {
        const hasNullByte = buffer.subarray(0, Math.min(buffer.length, 8192)).includes(0x00);
        if (!hasNullByte) {
            return { ext: "csv", mime: "text/csv" };
        }
    }

    return null;
};

export const isValidCategory = (category) => {
    const clean = String(category || "").trim();
    return ALLOWED_CATEGORIES.has(clean);
};

export const isSafeFileName = (filename) => {
    if (typeof filename !== "string" || !filename) return false;
    if (filename.length > 255) return false;
    if (/[\x00-\x1f\x7f]/.test(filename)) return false;
    if (filename.includes("/") || filename.includes("\\") || filename.includes("..")) return false;
    return path.basename(filename) === filename && filename !== "." && filename !== "..";
};

/**
 * Resolve đường dẫn file an toàn trong `uploads/` hoặc `uploads/<category>/`, chống Path Traversal.
 */
export const resolveSafeUploadPath = ({ category = null, filename }) => {
    if (!isSafeFileName(filename)) {
        return { ok: false, status: 400, message: "Tên file không hợp lệ" };
    }

    let baseDir = UPLOAD_ROOT_DIR;
    if (category !== null && category !== undefined && String(category).trim() !== "") {
        const cleanCategory = String(category).trim();
        if (!ALLOWED_CATEGORIES.has(cleanCategory)) {
            return { ok: false, status: 400, message: "Danh mục lưu trữ không hợp lệ" };
        }
        baseDir = path.resolve(UPLOAD_ROOT_DIR, cleanCategory);
    }

    const resolvedBase = path.resolve(baseDir);
    const resolvedTarget = path.resolve(resolvedBase, filename);
    if (!resolvedTarget.startsWith(resolvedBase + path.sep)) {
        return { ok: false, status: 403, message: "Truy cập đường dẫn bị từ chối" };
    }

    return { ok: true, filePath: resolvedTarget, baseDir: resolvedBase };
};

export const getMimeTypeForFilename = (filename) => {
    const ext = path.extname(String(filename || "")).toLowerCase().replace(/^\./, "");
    return EXT_TO_MIME[ext] || "application/octet-stream";
};

export const parseBase64DataUrl = (dataUrl) => {
    if (typeof dataUrl !== "string" || !dataUrl.startsWith("data:")) return null;
    const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/s);
    if (!match) return null;
    const mime = String(match[1] || "").trim().toLowerCase();
    const base64Body = String(match[2] || "").replace(/\s+/g, "");
    if (!base64Body) return null;
    return {
        mime,
        buffer: Buffer.from(base64Body, "base64"),
    };
};

/**
 * Lưu buffer vào `uploads/<category>/<uuid>.<ext>` sau khi kiểm tra MIME + magic bytes.
 * Trả về relative path dạng `<category>/<uuid>.<ext>`.
 */
export const saveBufferToCategory = (buffer, { category, mimeType = "", originalName = "", allowedExts = ALLOWED_EXTENSIONS } = {}) => {
    if (!isValidCategory(category)) {
        throw new Error(`Category không hợp lệ: ${category}`);
    }
    const cleanCategory = String(category).trim();
    const originalExt = path.extname(String(originalName || "")).toLowerCase().replace(/^\./, "");
    const detected = detectFileTypeByMagicBytes(buffer, mimeType, originalExt);

    if (!detected || !allowedExts.has(detected.ext)) {
        throw new Error("Định dạng file không được phép hoặc nội dung file không khớp MIME");
    }

    // Nếu client gửi MIME cụ thể, đảm bảo MIME khớp loại phát hiện
    if (mimeType) {
        const cleanMime = String(mimeType).toLowerCase().split(";")[0].trim();
        const mappedExt = MIME_TO_EXT[cleanMime];
        if (mappedExt && mappedExt !== detected.ext && !(mappedExt === "jpg" && detected.ext === "jpg")) {
            throw new Error("MIME type không khớp chữ ký nhị phân thực tế của file");
        }
    }

    const fileName = `${crypto.randomUUID()}.${detected.ext}`;
    const targetDir = path.resolve(UPLOAD_ROOT_DIR, cleanCategory);
    fs.mkdirSync(targetDir, { recursive: true });
    const fullPath = path.resolve(targetDir, fileName);

    fs.writeFileSync(fullPath, buffer);

    return {
        relativePath: `${cleanCategory}/${fileName}`,
        fileName,
        ext: detected.ext,
        mimeType: detected.mime,
        size: buffer.length,
        fullPath,
    };
};

/**
 * Nếu input là chuỗi `data:...;base64,...`, lưu xuống `uploads/<category>/` và trả về relative path `<category>/<uuid>.<ext>`.
 * Nếu input đã là path hoặc URL thông thường thì giữ nguyên để tương thích ngược.
 */
export const saveBase64ToCategory = (value, { category = "brands", imagesOnly = false } = {}) => {
    if (typeof value !== "string") return value ?? null;
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (!trimmed.startsWith("data:")) {
        return trimmed;
    }

    const parsed = parseBase64DataUrl(trimmed);
    if (!parsed) {
        throw new Error("Dữ liệu Base64 không hợp lệ");
    }

    const saved = saveBufferToCategory(parsed.buffer, {
        category,
        mimeType: parsed.mime,
        allowedExts: imagesOnly ? IMAGE_EXTENSIONS : ALLOWED_EXTENSIONS,
    });
    return saved.relativePath;
};

export const isBrandImageRefPresent = (value) => {
    if (typeof value !== "string") return false;
    const trimmed = value.trim();
    if (!trimmed) return false;
    return (
        trimmed.startsWith("data:image/") ||
        /^(brands\/|autofill_images\/|autofill\/|\/api\/files\/view\/|https?:\/\/)/i.test(trimmed) ||
        /\.(png|jpe?g|webp|gif)$/i.test(trimmed)
    );
};
