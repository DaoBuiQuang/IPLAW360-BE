/**
 * Database migration runner dùng chung cho cả CLI (`scripts/migrate.js`)
 * lẫn lúc khởi động server (`server.js` / `dist/server.js` CJS bundle).
 *
 * Quy ước bắt buộc cho các migration tương lai:
 * 1. Các file migration tạo trong cùng ngày phải đánh số thứ tự tăng dần:
 *    `YYYYMMDD_01_ten_mo_ta.sql`, `YYYYMMDD_02_...sql`.
 * 2. Mọi lệnh `INSERT INTO` vào bảng có cột `createdAt`, `updatedAt` (không có default DB)
 *    bắt buộc truyền tường minh `NOW(), NOW()`.
 */
import fs from "fs";
import path from "path";
import crypto from "crypto";
import mysql from "mysql2/promise";
import { sequelize } from "../config/db.js";

const IGNORABLE = new Set([1050, 1060, 1061, 1826, 1022, 1091]); // table/col/key/fk exists, drop-missing
const MIGRATION_LOCK_NAME = "iplaw360_schema_migrate";
const MIGRATION_LOCK_TIMEOUT_SEC = 60;

const isDirectory = (dirPath) => {
    try {
        return Boolean(dirPath) && fs.existsSync(dirPath) && fs.statSync(dirPath).isDirectory();
    } catch {
        return false;
    }
};

/**
 * Dò thư mục `migrations/` an toàn cho cả ESM (`src/utils/migrationRunner.js`)
 * và CommonJS bundle (`dist/server.js`) mà không phụ thuộc URL module ESM.
 */
export function resolveMigrationsDir(customDir) {
    const candidates = [];
    const addCandidate = (p) => {
        if (!p) return;
        const resolved = path.resolve(p);
        if (!candidates.includes(resolved)) candidates.push(resolved);
    };

    if (customDir) addCandidate(customDir);
    if (process.env.MIGRATIONS_DIR) addCandidate(process.env.MIGRATIONS_DIR);
    addCandidate(path.resolve(process.cwd(), "migrations"));

    if (typeof __dirname === "string" && __dirname.length > 0) {
        addCandidate(path.resolve(__dirname, "..", "migrations"));
        addCandidate(path.resolve(__dirname, "migrations"));
        addCandidate(path.resolve(__dirname, "..", "..", "migrations"));
    }

    if (process.argv[1]) {
        const entryDir = path.dirname(path.resolve(process.argv[1]));
        addCandidate(path.resolve(entryDir, "migrations"));
        addCandidate(path.resolve(entryDir, "..", "migrations"));
    }

    for (const dirPath of candidates) {
        if (isDirectory(dirPath)) {
            return dirPath;
        }
    }

    throw new Error(
        `Không tìm thấy thư mục migrations/. Các đường dẫn đã kiểm tra: ${candidates.join(", ")}`
    );
}

const splitSql = (sql) =>
    sql
        .split(/\r?\n/)
        .filter((l) => !l.trim().startsWith("--"))
        .join("\n")
        .split(/;\s*(?:\n|$)/)
        .map((s) => s.trim())
        .filter(Boolean);

// Map tên bảng thực tế trong DB (case-insensitive) để file .sql chạy an toàn cả Windows & Linux MySQL
const loadTableNameMap = async () => {
    const [rows] = await sequelize.query(
        "SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE()"
    );
    return new Map(rows.map((r) => [String(r.TABLE_NAME).toLowerCase(), String(r.TABLE_NAME)]));
};

const resolveTableNamesInSql = (sql, tableMap) =>
    sql.replace(
        /\b(TABLE(?:\s+IF\s+(?:NOT\s+)?EXISTS)?|FROM|JOIN|UPDATE|ON|INTO|REFERENCES)\s+`([^`]+)`/gi,
        (match, kw, name) => {
            const actual = tableMap.get(name.toLowerCase());
            return actual ? `${kw} \`${actual}\`` : match;
        }
    );

/**
 * Mở 1 kết nối mysql2/promise riêng để giữ MySQL GET_LOCK / RELEASE_LOCK trên đúng 1 session.
 */
async function acquireMigrationLock() {
    const cfg = sequelize?.config || {};
    const connConfig = {
        host: cfg.host || process.env.DB_HOST || "localhost",
        user: cfg.username || process.env.DB_USER,
        password: cfg.password ?? process.env.DB_PASSWORD,
        database: cfg.database || process.env.DB_NAME,
    };
    const port = cfg.port || process.env.DB_PORT;
    if (port) connConfig.port = Number(port);

    const lockConn = await mysql.createConnection(connConfig);
    try {
        const [rows] = await lockConn.query("SELECT GET_LOCK(?, ?) AS locked", [
            MIGRATION_LOCK_NAME,
            MIGRATION_LOCK_TIMEOUT_SEC,
        ]);
        if (Number(rows?.[0]?.locked) !== 1) {
            throw new Error(
                `Không thể lấy khóa migration (${MIGRATION_LOCK_NAME}) sau ${MIGRATION_LOCK_TIMEOUT_SEC}s — có tiến trình khác đang cập nhật DB.`
            );
        }
        return lockConn;
    } catch (err) {
        await lockConn.end().catch(() => {});
        throw err;
    }
}

async function releaseMigrationLock(lockConn) {
    if (!lockConn) return;
    try {
        await lockConn.query("SELECT RELEASE_LOCK(?)", [MIGRATION_LOCK_NAME]);
    } catch {
        // Không che khuất lỗi gốc nếu kết nối đã đóng hoặc mất
    }
    await lockConn.end().catch(() => {});
}

export async function runPendingMigrations({ statusOnly = false, migrationsDir } = {}) {
    const dir = resolveMigrationsDir(migrationsDir);
    const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();

    let lockConn = null;
    if (!statusOnly) {
        lockConn = await acquireMigrationLock();
    }

    try {
        await sequelize.query(
            "CREATE TABLE IF NOT EXISTS `SchemaMigrations` (`name` VARCHAR(255) PRIMARY KEY, `checksum` CHAR(64) NOT NULL, `appliedAt` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"
        );
        const [rows] = await sequelize.query("SELECT name, checksum FROM `SchemaMigrations`");
        const appliedMap = new Map(rows.map((r) => [r.name, r.checksum]));

        const fileEntries = files.map((file) => {
            const sql = fs.readFileSync(path.join(dir, file), "utf8");
            const checksum = crypto.createHash("sha256").update(sql).digest("hex");
            return { file, sql, checksum };
        });

        if (statusOnly) {
            let pendingCount = 0;
            for (const entry of fileEntries) {
                if (appliedMap.has(entry.file)) {
                    const same = appliedMap.get(entry.file) === entry.checksum;
                    console.log(`${same ? "✔ đã áp dụng" : "⚠ đã áp dụng (file đã bị sửa sau đó)"}: ${entry.file}`);
                } else {
                    pendingCount += 1;
                    console.log(`… chưa áp dụng: ${entry.file}`);
                }
            }
            return { total: fileEntries.length, pending: pendingCount, applied: 0 };
        }

        const pendingEntries = fileEntries.filter((e) => !appliedMap.has(e.file));
        const modifiedEntries = fileEntries.filter(
            (e) => appliedMap.has(e.file) && appliedMap.get(e.file) !== e.checksum
        );

        for (const entry of modifiedEntries) {
            console.warn(`⚠ đã áp dụng (file đã bị sửa sau đó): ${entry.file}`);
        }

        // Fast-path: bỏ qua loadTableNameMap khi DB đã đồng bộ hoàn toàn
        if (pendingEntries.length === 0) {
            console.log(`✔ Database đã đồng bộ (${fileEntries.length}/${fileEntries.length} migrations)`);
            return { total: fileEntries.length, pending: 0, applied: 0 };
        }

        const tableMap = await loadTableNameMap();
        let appliedNow = 0;

        for (const entry of pendingEntries) {
            console.log(`▶ Áp dụng: ${entry.file}`);
            for (const rawStmt of splitSql(entry.sql)) {
                const stmt = resolveTableNamesInSql(rawStmt, tableMap);
                try {
                    await sequelize.query(stmt);
                    const created = stmt.match(/^\s*CREATE\s+TABLE(?:\s+IF\s+NOT\s+EXISTS)?\s+`([^`]+)`/i);
                    if (created) tableMap.set(created[1].toLowerCase(), created[1]);
                } catch (e) {
                    const code = e?.parent?.errno;
                    if (IGNORABLE.has(code)) {
                        console.log(`   (bỏ qua ${code}: ${e.parent.sqlMessage})`);
                        continue;
                    }
                    console.error(
                        `✖ Lỗi migration [${entry.file}] (errno=${code ?? "N/A"}):\n${stmt.slice(0, 300)}\n${e.message}`
                    );
                    throw e;
                }
            }
            await sequelize.query("INSERT INTO `SchemaMigrations` (name, checksum) VALUES (:name, :checksum)", {
                replacements: { name: entry.file, checksum: entry.checksum },
            });
            appliedNow += 1;
            console.log(`✔ Xong: ${entry.file}`);
        }

        return { total: fileEntries.length, pending: pendingEntries.length, applied: appliedNow };
    } finally {
        await releaseMigrationLock(lockConn);
    }
}
