/**
 * Migration CLI cho thư mục /migrations (*.sql, chạy theo thứ tự tên file).
 * Dùng:  npm run migrate            (áp dụng các file chưa chạy)
 *        npm run migrate -- --status (xem trạng thái)
 */
import { sequelize } from "../src/config/db.js";
import { runPendingMigrations } from "../src/utils/migrationRunner.js";

const statusOnly = process.argv.includes("--status");

async function main() {
    await sequelize.authenticate();
    await runPendingMigrations({ statusOnly });
}

main()
    .then(async () => {
        await sequelize.close().catch(() => {});
        process.exit(0);
    })
    .catch(async (e) => {
        console.error("Migration thất bại:", e.message);
        await sequelize.close().catch(() => {});
        process.exit(1);
    });
