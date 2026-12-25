import dns from "dns";
import fs from "fs";
import net from "net";
import { IMAGE_EXTENSIONS, saveBufferToCategory } from "./fileStorageHelper.js";

const DEFAULT_ALLOWED_IMAGE_DOMAINS = ["vietnamtrademark.net"];
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export const getAllowedImageDomains = () => {
    const domains = new Set(DEFAULT_ALLOWED_IMAGE_DOMAINS);
    const rawEnv = process.env.ALLOWED_IMAGE_IMPORT_DOMAINS;
    if (rawEnv && typeof rawEnv === "string") {
        for (const entry of rawEnv.split(",")) {
            const cleaned = entry
                .trim()
                .toLowerCase()
                .replace(/^\*\./, "")
                .replace(/^\.+/, "")
                .replace(/\.+$/, "");
            if (cleaned) domains.add(cleaned);
        }
    }
    return [...domains];
};

export const isHostnameAllowed = (hostname, allowedDomains = getAllowedImageDomains()) => {
    const h = String(hostname || "")
        .trim()
        .toLowerCase()
        .replace(/\.+$/, "");
    if (!h) return false;
    if (h === "localhost" || h.endsWith(".localhost")) return false;
    if (net.isIP(h) !== 0) return false;

    return allowedDomains.some((domain) => {
        const d = String(domain || "")
            .trim()
            .toLowerCase()
            .replace(/^\*\./, "")
            .replace(/^\.+/, "")
            .replace(/\.+$/, "");
        if (!d) return false;
        return h === d || h.endsWith(`.${d}`);
    });
};

const isBlockedIpv4 = (ipv4) => {
    const parts = ipv4.split(".").map((p) => Number.parseInt(p, 10));
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
        return true;
    }
    const [a, b, c] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10
    if (a === 127) return true; // 127.0.0.0/8
    if (a === 169 && b === 254) return true; // 169.254.0.0/16
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
    if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15
    if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved
    return false;
};

export const isBlockedIpAddress = (ip) => {
    const trimmed = String(ip || "").trim().toLowerCase();
    const version = net.isIP(trimmed);
    if (version === 0) return true;
    if (version === 4) return isBlockedIpv4(trimmed);

    // IPv6 dotted IPv4-mapped form: ::ffff:127.0.0.1
    const dottedMapped = trimmed.match(/^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/i);
    if (dottedMapped) {
        return isBlockedIpv4(dottedMapped[1]);
    }

    // IPv6 hex IPv4-mapped form: ::ffff:7f00:1 or 0:0:0:0:0:ffff:7f00:0001
    const hexMapped = trimmed.match(/^(?:::|(?:0+:){1,5}:?)ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
    if (hexMapped) {
        const hi = Number.parseInt(hexMapped[1], 16);
        const lo = Number.parseInt(hexMapped[2], 16);
        const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
        return isBlockedIpv4(ipv4);
    }

    if (trimmed === "::" || trimmed === "::1" || /^0+:0+:0+:0+:0+:0+:0+:0*1?$/.test(trimmed)) {
        return true;
    }
    if (/^f[cd]/i.test(trimmed)) return true; // fc00::/7 (unique local)
    if (/^fe[89ab]/i.test(trimmed)) return true; // fe80::/10 (link-local)
    if (/^ff/i.test(trimmed)) return true; // ff00::/8 (multicast)

    return false;
};

export const isPlaceholderBrandImageUrl = (rawUrl) => {
    if (typeof rawUrl !== "string") return false;
    return /no_logo\./i.test(rawUrl);
};

export const isInternalBrandImagePath = (value) => {
    if (typeof value !== "string") return false;
    return /^(?:\/api\/files\/view\/)?brands\//i.test(value.trim());
};

const makeValidationError = (message) => {
    const err = new Error(message);
    err.isValidationError = true;
    err.retryable = false;
    return err;
};

export const validateRemoteImageUrl = (rawUrl, { allowedDomains = getAllowedImageDomains() } = {}) => {
    const str = String(rawUrl || "").trim();
    if (!str) return { ok: false, reason: "URL ảnh rỗng" };
    if (isPlaceholderBrandImageUrl(str)) {
        return { ok: false, reason: "Ảnh placeholder (no_logo) bị bỏ qua" };
    }

    let parsed;
    try {
        parsed = new URL(str);
    } catch {
        return { ok: false, reason: "URL ảnh không hợp lệ" };
    }

    if (parsed.protocol !== "https:") {
        return { ok: false, reason: "Chỉ chấp nhận URL giao thức https://" };
    }
    if (parsed.username || parsed.password) {
        return { ok: false, reason: "URL ảnh không được chứa thông tin xác thực" };
    }
    if (parsed.port && parsed.port !== "443") {
        return { ok: false, reason: "Cổng URL ảnh không được phép" };
    }
    if (!isHostnameAllowed(parsed.hostname, allowedDomains)) {
        return { ok: false, reason: `Tên miền "${parsed.hostname}" không nằm trong danh sách cho phép` };
    }

    return {
        ok: true,
        url: parsed.toString(),
        hostname: parsed.hostname.toLowerCase(),
    };
};

export const resolveAndVerifyPublicAddress = async (hostname, { lookupFn = dns.promises.lookup } = {}) => {
    let addresses;
    try {
        addresses = await lookupFn(hostname, { all: true, verbatim: true });
    } catch (err) {
        throw makeValidationError(`Không thể phân giải DNS cho "${hostname}": ${err?.message || "lỗi DNS"}`);
    }

    const list = Array.isArray(addresses) ? addresses : addresses ? [addresses] : [];
    if (list.length === 0) {
        throw makeValidationError(`Không tìm thấy địa chỉ IP cho "${hostname}"`);
    }

    for (const entry of list) {
        const ip = typeof entry === "string" ? entry : entry?.address;
        if (!ip || isBlockedIpAddress(ip)) {
            throw makeValidationError(`Địa chỉ IP đích của "${hostname}" bị chặn do chính sách an toàn mạng`);
        }
    }

    return list;
};

const readResponseBufferWithLimit = async (res, maxBytes, controller) => {
    const contentLengthHeader = res.headers?.get?.("content-length");
    if (contentLengthHeader) {
        const cl = Number(contentLengthHeader);
        if (Number.isFinite(cl) && cl > maxBytes) {
            try {
                controller.abort();
            } catch {}
            throw makeValidationError("Kích thước ảnh vượt quá giới hạn 5MB");
        }
    }

    if (res.body && typeof res.body.getReader === "function") {
        const reader = res.body.getReader();
        const chunks = [];
        let totalBytes = 0;

        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!value) continue;
            const chunk = Buffer.isBuffer(value) ? value : Buffer.from(value);
            totalBytes += chunk.length;
            if (totalBytes > maxBytes) {
                try {
                    await reader.cancel();
                } catch {}
                try {
                    controller.abort();
                } catch {}
                throw makeValidationError("Kích thước ảnh vượt quá giới hạn 5MB");
            }
            chunks.push(chunk);
        }
        return Buffer.concat(chunks, totalBytes);
    }

    const arrBuf = await res.arrayBuffer();
    const buffer = Buffer.from(arrBuf);
    if (buffer.length > maxBytes) {
        throw makeValidationError("Kích thước ảnh vượt quá giới hạn 5MB");
    }
    return buffer;
};

export const downloadRemoteBrandImage = async (
    rawUrl,
    {
        maxBytes = 5 * 1024 * 1024,
        timeoutMs = 8000,
        maxRedirects = 2,
        allowedDomains = getAllowedImageDomains(),
        lookupFn = dns.promises.lookup,
        fetchFn = globalThis.fetch,
    } = {}
) => {
    let currentUrl = String(rawUrl || "").trim();

    for (let hop = 0; hop <= maxRedirects; hop++) {
        const check = validateRemoteImageUrl(currentUrl, { allowedDomains });
        if (!check.ok) {
            throw makeValidationError(check.reason);
        }

        await resolveAndVerifyPublicAddress(check.hostname, { lookupFn });

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        let res;
        try {
            res = await fetchFn(check.url, {
                method: "GET",
                redirect: "manual",
                signal: controller.signal,
                headers: {
                    "User-Agent": "IPLAW360-AutoFill/1.0",
                },
            });

            if (REDIRECT_STATUSES.has(res.status)) {
                try {
                    await res.body?.cancel?.();
                } catch {}
                if (hop >= maxRedirects) {
                    throw makeValidationError("Vượt quá số lần chuyển hướng tối đa");
                }
                const location = res.headers?.get?.("location");
                if (!location) {
                    throw makeValidationError("Phản hồi chuyển hướng thiếu tiêu đề Location");
                }
                try {
                    currentUrl = new URL(location, check.url).toString();
                } catch {
                    throw makeValidationError("URL chuyển hướng không hợp lệ");
                }
                continue;
            }

            if (!res.ok) {
                const httpErr = new Error(`HTTP ${res.status}`);
                httpErr.statusCode = res.status;
                httpErr.retryable = res.status >= 500 || res.status === 429;
                throw httpErr;
            }

            const buffer = await readResponseBufferWithLimit(res, maxBytes, controller);
            let saved;
            try {
                saved = saveBufferToCategory(buffer, {
                    category: "brands",
                    allowedExts: IMAGE_EXTENSIONS,
                });
            } catch (saveErr) {
                throw makeValidationError(saveErr?.message || "Tệp tải về không phải định dạng ảnh hợp lệ");
            }

            return {
                relativePath: saved.relativePath,
                fullPath: saved.fullPath,
                fileName: saved.fileName,
                ext: saved.ext,
                size: saved.size,
            };
        } finally {
            clearTimeout(timer);
        }
    }

    throw makeValidationError("Vượt quá số lần chuyển hướng tối đa");
};

const isTransientDownloadError = (err) => {
    if (!err || err.isValidationError) return false;
    if (err.retryable === true) return true;
    if (err.name === "AbortError") return true;
    if (!err.statusCode) return true;
    return false;
};

export const downloadBatchBrandImages = async (
    tasks = [],
    {
        concurrency = 6,
        maxRetries = 1,
        skippedExisting = 0,
        downloadFn = downloadRemoteBrandImage,
        ...downloadOpts
    } = {}
) => {
    const downloadedImageMap = new Map();
    const savedFilePaths = new Set();
    const failedImageList = [];

    const urlGroups = new Map();
    for (const task of tasks || []) {
        const url = String(task?.url || "").trim();
        if (!url) continue;
        if (!urlGroups.has(url)) urlGroups.set(url, []);
        urlGroups.get(url).push(task);
    }

    const entries = [...urlGroups.entries()];
    if (entries.length === 0) {
        return {
            downloadedImageMap,
            savedFilePaths,
            failedImageList,
            summary: {
                totalRequested: (tasks || []).length,
                downloaded: 0,
                skippedExisting,
                failed: 0,
                failedItems: [],
            },
        };
    }

    let cursor = 0;
    const workerCount = Math.min(Math.max(1, concurrency), entries.length);

    const runWorker = async () => {
        while (true) {
            const idx = cursor;
            cursor += 1;
            if (idx >= entries.length) break;

            const [url, groupTasks] = entries[idx];
            let lastErr = null;
            let saved = null;

            for (let attempt = 0; attempt <= maxRetries; attempt++) {
                try {
                    saved = await downloadFn(url, downloadOpts);
                    lastErr = null;
                    break;
                } catch (err) {
                    lastErr = err;
                    if (attempt >= maxRetries || !isTransientDownloadError(err)) {
                        break;
                    }
                }
            }

            if (saved && saved.relativePath) {
                if (saved.fullPath) savedFilePaths.add(saved.fullPath);
                for (const t of groupTasks) {
                    downloadedImageMap.set(t.itemId, saved.relativePath);
                }
            } else {
                const reason = lastErr?.name === "AbortError"
                    ? "Hết thời gian chờ tải ảnh (8 giây)"
                    : (lastErr?.message || "Lỗi tải ảnh không xác định");
                for (const t of groupTasks) {
                    failedImageList.push({
                        itemId: t.itemId,
                        soDon: t.soDon || null,
                        url,
                        reason,
                    });
                }
            }
        }
    };

    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

    return {
        downloadedImageMap,
        savedFilePaths,
        failedImageList,
        summary: {
            totalRequested: (tasks || []).length,
            downloaded: downloadedImageMap.size,
            skippedExisting,
            failed: failedImageList.length,
            failedItems: failedImageList,
        },
    };
};

export const cleanupSavedBrandImageFiles = (filePaths) => {
    if (!filePaths) return;
    for (const filePath of filePaths) {
        if (!filePath) continue;
        try {
            if (fs.existsSync(filePath)) {
                fs.unlinkSync(filePath);
            }
        } catch {}
    }
};
