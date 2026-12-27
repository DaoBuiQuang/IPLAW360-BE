import { Sequelize } from "sequelize";
import dotenv from "dotenv";

dotenv.config(); // Load biến môi trường từ file .env

const parseClampedInt = (value, fallback, min, max) => {
  if (value === undefined || value === null || String(value).trim() === "") {
    return fallback;
  }
  const parsed = Number.parseInt(String(value).trim(), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(parsed, min), max);
};

const parsedDbPort = Number(process.env.DB_PORT);
const hasValidDbPort =
  process.env.DB_PORT !== undefined &&
  String(process.env.DB_PORT).trim() !== "" &&
  Number.isFinite(parsedDbPort) &&
  parsedDbPort > 0;

const dbPoolMax = parseClampedInt(process.env.DB_POOL_MAX, 20, 5, 100);
const dbPoolMin = Math.min(parseClampedInt(process.env.DB_POOL_MIN, 2, 0, 20), dbPoolMax);

export const sequelize = new Sequelize(
  process.env.DB_NAME,
  process.env.DB_USER,
  process.env.DB_PASSWORD,
  {
    host: process.env.DB_HOST,
    ...(hasValidDbPort ? { port: parsedDbPort } : {}),
    dialect: process.env.DB_DIALECT,
    logging: false,
    pool: {
      max: dbPoolMax,
      min: dbPoolMin,
      acquire: parseClampedInt(process.env.DB_POOL_ACQUIRE_MS, 30000, 5000, 120000),
      idle: parseClampedInt(process.env.DB_POOL_IDLE_MS, 10000, 1000, 60000),
    },
    dialectOptions: {
      charset: "utf8mb4",
    },
    define: {
      charset: "utf8mb4",
      collate: "utf8mb4_0900_ai_ci",
    },
  }
);

const NON_RETRYABLE_ERRNOS = new Set([1045, 1044, 1049]);
const NON_RETRYABLE_CODES = new Set([
  "ER_ACCESS_DENIED_ERROR",
  "ER_DBACCESS_DENIED_ERROR",
  "ER_BAD_DB_ERROR",
]);

const TRANSIENT_CODES = new Set([
  "ECONNREFUSED",
  "ETIMEDOUT",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ECONNRESET",
  "EPIPE",
  "PROTOCOL_CONNECTION_LOST",
  "ER_CON_COUNT_ERROR",
]);

const TRANSIENT_ERRNOS = new Set([2002, 2003, 2006, 2013, 1040, 1053]);

const TRANSIENT_NAMES = new Set([
  "SequelizeConnectionRefusedError",
  "SequelizeHostNotReachableError",
  "SequelizeConnectionTimedOutError",
  "SequelizeConnectionError",
]);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const collectErrorNodes = (error) => {
  const nodes = [error, error?.parent, error?.original];
  for (const base of [error, error?.parent, error?.original]) {
    if (Array.isArray(base?.errors)) {
      nodes.push(...base.errors);
    }
  }
  return nodes.filter(Boolean);
};

const isTransientDbConnectionError = (error) => {
  const nodes = collectErrorNodes(error);

  for (const n of nodes) {
    if (
      n?.name === "SequelizeAccessDeniedError" ||
      NON_RETRYABLE_ERRNOS.has(Number(n?.errno)) ||
      NON_RETRYABLE_CODES.has(String(n?.code || "").toUpperCase())
    ) {
      return false;
    }
  }

  for (const n of nodes) {
    const code = String(n?.code || "").toUpperCase();
    const errno = Number(n?.errno);
    const name = String(n?.name || "");
    if (TRANSIENT_CODES.has(code) || TRANSIENT_ERRNOS.has(errno) || TRANSIENT_NAMES.has(name)) {
      return true;
    }
  }

  return false;
};

const extractTransientReason = (error) => {
  const nodes = collectErrorNodes(error);
  for (const n of [error?.parent, error?.original, ...nodes]) {
    if (n?.code) return String(n.code);
  }
  return error?.name || "DB_CONNECTING";
};

// Kết nối cơ sở dữ liệu (chờ MySQL sẵn sàng với các lỗi kết nối tạm thời khi máy chủ vừa reboot)
export const connectDB = async ({ maxRetries, retryDelayMs } = {}) => {
  const maxAttempts = parseClampedInt(
    maxRetries ?? process.env.DB_CONNECT_MAX_RETRIES,
    15,
    1,
    60
  );
  const delayMs = parseClampedInt(
    retryDelayMs ?? process.env.DB_CONNECT_RETRY_DELAY_MS,
    3000,
    500,
    30000
  );

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      await sequelize.authenticate();
      if (attempt === 1) {
        console.log("✅ Connected to MySQL database using Sequelize");
      } else {
        console.log(`✅ Connected to MySQL database using Sequelize (sau ${attempt} lần thử)`);
      }
      return;
    } catch (error) {
      const canRetry = attempt < maxAttempts && isTransientDbConnectionError(error);
      if (canRetry) {
        const reason = extractTransientReason(error);
        const delayLabel = (delayMs / 1000).toFixed(1).replace(/\.0$/, "");
        console.warn(
          `⏳ MySQL chưa sẵn sàng (${reason}), thử lại sau ${delayLabel}s (lần ${attempt}/${maxAttempts})...`
        );
        await sleep(delayMs);
        continue;
      }

      console.error("❌ MySQL connection error:", error);
      throw error;
    }
  }
};
