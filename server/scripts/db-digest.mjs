/**
 * Отпечаток содержимого базы: одинаковые данные — одинаковый отпечаток.
 * Служебные таблицы SQLite и Litestream не учитываются (Litestream пишет в свои сам).
 */
import { createHash } from "node:crypto";

const cell = (_k, v) => (typeof v === "bigint" ? `${v}n` : v instanceof Uint8Array ? Buffer.from(v).toString("base64") : v);

export function dbDigest(db) {
  const h = createHash("sha256");
  h.update(`v${db.prepare("PRAGMA user_version").get().user_version}\n`);
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' AND name NOT LIKE '\\_litestream\\_%' ESCAPE '\\' ORDER BY name")
    .all();
  for (const { name } of tables) {
    const t = `"${String(name).replaceAll('"', '""')}"`;
    let rows;
    try {
      rows = db.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all();
    } catch {
      rows = db.prepare(`SELECT * FROM ${t} ORDER BY 1`).all(); // таблица WITHOUT ROWID
    }
    h.update(`#${name} ${rows.length}\n`);
    for (const r of rows) h.update(`${JSON.stringify(Object.values(r), cell)}\n`);
  }
  return h.digest("hex");
}
