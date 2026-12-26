import multer from "multer";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import { UPLOAD_ROOT_DIR } from "../utils/fileStorageHelper.js";

if (!fs.existsSync(UPLOAD_ROOT_DIR)) {
    fs.mkdirSync(UPLOAD_ROOT_DIR, { recursive: true });
}

const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        cb(null, UPLOAD_ROOT_DIR);
    },

    filename: (req, file, cb) => {
        try {
            const ext = path.extname(file.originalname);
            const baseName = path.basename(file.originalname, ext);

            // Làm sạch tên file (bỏ dấu + ký tự lạ)
            const safeBaseName =
                baseName
                    .normalize("NFKD")
                    .replace(/[\u0300-\u036f]/g, "")
                    .replace(/[^a-zA-Z0-9-_]/g, "-")
                    .replace(/-+/g, "-")
                    .replace(/^-|-$/g, "") || "file";

            let finalName = `${safeBaseName}${ext}`;
            let filePath = path.join(UPLOAD_ROOT_DIR, finalName);

            while (fs.existsSync(filePath)) {
                const randomCode = crypto.randomBytes(4).toString("hex");
                finalName = `${safeBaseName}-${randomCode}${ext}`;
                filePath = path.join(UPLOAD_ROOT_DIR, finalName);
            }

            cb(null, finalName);
        } catch (err) {
            cb(err);
        }
    },
});

export const uploadSingle = multer({
    storage,
    limits: {
        fileSize: Number(process.env.UPLOAD_MAX_SIZE) || 10 * 1024 * 1024,
    },
});

// Riêng cho AutoFill: nới fieldSize (mặc định Busboy chỉ 1 MB/text field) và giới hạn 1 file
export const uploadAutoFillSingle = multer({
    storage: multer.memoryStorage(),
    limits: {
        fileSize: Number(process.env.UPLOAD_MAX_SIZE) || 20 * 1024 * 1024,
        fieldSize: Number(process.env.AUTOFILL_MAX_FIELD_SIZE) || 25 * 1024 * 1024,
        files: 1,
    },
});

export const uploadMemorySingle = multer({
    storage: multer.memoryStorage(),
    limits: {
        fileSize: Number(process.env.UPLOAD_MAX_SIZE) || 20 * 1024 * 1024,
    },
});
