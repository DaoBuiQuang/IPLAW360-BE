import { sequelize } from "../config/db.js";
import { saveBase64ToCategory } from "../utils/fileStorageHelper.js";

const BATCH_SIZE = 50;

async function migrateOnce() {
    const [rows] = await sequelize.query(
        `
        SELECT maNhanHieu, linkAnh
        FROM NhanHieu
        WHERE linkAnh LIKE 'data:%'
        LIMIT ?
        `,
        { replacements: [BATCH_SIZE] }
    );

    if (!rows.length) {
        console.log("🎉 Không còn bản ghi NhanHieu.linkAnh base64 nào");
        return false;
    }

    for (const row of rows) {
        try {
            const relativePath = saveBase64ToCategory(row.linkAnh, {
                category: "brands",
                imagesOnly: true,
            });
            await sequelize.query(
                "UPDATE NhanHieu SET linkAnh = ? WHERE maNhanHieu = ?",
                { replacements: [relativePath, row.maNhanHieu] }
            );
            console.log(`✔ migrated maNhanHieu = ${row.maNhanHieu} -> ${relativePath}`);
        } catch (err) {
            console.error(`❌ failed maNhanHieu = ${row.maNhanHieu}:`, err.message);
        }
    }

    return true;
}

async function run() {
    console.log("🚀 Start migrate NhanHieu.linkAnh (base64 → uploads/brands/)");
    await sequelize.authenticate();
    while (await migrateOnce()) {
        // tiếp tục theo batch cho đến hết
    }
    console.log("✅ Brand image migration done");
    process.exit(0);
}

run().catch((err) => {
    console.error("Migration failed:", err);
    process.exit(1);
});
