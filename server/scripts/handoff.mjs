/**
 * Шаг запуска на хостинге: принять работу у ещё работающего старого экземпляра без потери данных
 * (зачем — см. src/handoff.ts). Обычный холодный старт (старого экземпляра нет) — ничего не делает.
 *
 *   node scripts/handoff.mjs /data/app.db
 * Код 0 — можно стартовать: база восстановлена и совпадает с базой старого экземпляра, либо старого нет.
 * Код 1 — база из копии так и не совпала: стартовать нельзя, старый экземпляр продолжит работу.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { dbDigest } from "./db-digest.mjs";

const dbFile = process.argv[2];
const url = process.env.RENDER_EXTERNAL_URL?.replace(/\/$/, "");
const me = process.env.RENDER_INSTANCE_ID || os.hostname();
const key = createHash("sha256").update(`${process.env.JWT_SECRET}:handoff`).digest("hex");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (s) => console.log(`Передача работы: ${s}`);

/** Заморозить старый экземпляр (или продлить заморозку); ответ — его id и отпечаток базы. */
async function freeze(timeout) {
  try {
    const r = await fetch(`${url}/internal/handoff`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-handoff-key": key },
      body: JSON.stringify({ from: me }),
      signal: AbortSignal.timeout(timeout),
    });
    return r.ok ? await r.json() : { status: r.status };
  } catch {
    return null; // нет ответа — при холодном старте отвечать некому
  }
}

// Без process.exit(): резкий выход при открытых соединениях fetch роняет Node на Windows.
process.exitCode = await (async () => {
  if (!dbFile || !url || !process.env.JWT_SECRET || fs.existsSync(dbFile)) return 0;

  // Старый экземпляр может быть занят изменениями (409), прокси хостинга — дать сбой (5xx): повторить.
  let first = await freeze(6000);
  for (let i = 0; (first?.status === 409 && i < 10) || (first?.status >= 500 && i < 2); i++) {
    await sleep(3000);
    first = await freeze(10000);
  }
  if (!first || first.self || first.id === me) {
    log("старого экземпляра нет");
    return 0;
  }
  if (!first.digest) {
    // Старый без этой защиты (404), с другим JWT_SECRET (403) или хостинг ещё будит сервис (5xx): заморозить нельзя.
    log(`старый экземпляр не принял передачу (код ${first.status}) — стартуем без неё`);
    return 0;
  }

  log(`экземпляр ${first.id} больше не принимает изменения, берём его базу из копии`);
  let want = first.digest;
  for (let i = 1; i <= 24; i++) {
    await sleep(i === 1 ? 3000 : 5000); // последние изменения старого успевают уйти в копию
    for (const f of [dbFile, `${dbFile}-wal`, `${dbFile}-shm`]) fs.rmSync(f, { force: true });
    try {
      execFileSync("litestream", ["restore", "-config", "/etc/litestream.yml", "-if-replica-exists", dbFile], { stdio: "inherit" });
    } catch {
      try {
        execFileSync("node", [path.join(import.meta.dirname, "heal-replica.mjs")], { stdio: "inherit" });
      } catch {
        // проверим на следующем круге
      }
    }
    if (fs.existsSync(dbFile)) {
      const d = new DatabaseSync(dbFile, { readOnly: true });
      const got = dbDigest(d);
      d.close();
      if (got === want) {
        fs.writeFileSync(path.join(path.dirname(dbFile), ".handoff"), String(first.id));
        log("база совпадает с работающей — стартуем");
        return 0;
      }
    }
    const r = await freeze(10000); // продлить заморозку старого
    if (r?.digest) want = r.digest;
  }
  for (const f of [dbFile, `${dbFile}-wal`, `${dbFile}-shm`]) fs.rmSync(f, { force: true });
  console.error("Передача работы: база из копии не совпала с работающей — новый экземпляр не стартует, старый продолжит работу");
  return 1;
})();
