/**
 * Починка копии базы в B2 перед восстановлением (вызывается из docker-entrypoint.sh).
 *
 * В Litestream 0.3.13 есть гонка: когда новый файл WAL ещё пуст, он отправляет в хранилище кусок
 * в 0 байт под тем же именем, что и следующий настоящий кусок. Если пустой дошёл позже — он
 * перекрывает настоящий, и восстановление падает: «cannot download wal …: EOF».
 * B2 хранит прошлые версии файлов, поэтому:
 *  - под пустым куском есть непустая версия — копируем её наверх (ничего не удаляя);
 *  - пустой кусок последний в своём поколении и других версий нет — данных в нём не было, убираем;
 *  - иначе ничего не трогаем и выходим с кодом 2: часть данных потеряна, решать человеку.
 * Чиним только поколение, которое будет восстановлено (самое свежее): Litestream выбирает поколение
 * по времени последнего файла, и починка старого сделала бы его «свежим» — восстановилась бы старая база.
 *
 *   node scripts/heal-replica.mjs                  — починить
 *   node scripts/heal-replica.mjs --check          — только показать, ничего не меняя
 *   node scripts/heal-replica.mjs --require-empty  — код 3, если в B2 уже есть копии (нельзя стартовать с пустой базой)
 */
import { authorize, call, env } from "./b2.mjs";

const ROOT = "jetcargo/app.db/generations/";
const check = process.argv.includes("--check");

const auth = await authorize();
const bucketName = env("B2_BUCKET");
const { buckets } = await call(auth, "b2_list_buckets", { accountId: auth.accountId, bucketName });
if (!buckets?.length) throw new Error(`B2: бакет ${bucketName} не найден`);
const { bucketId } = buckets[0];

// Только текущие версии: удалённые и перекрытые копятся месяцами, а каждый запрос списка идёт в дневной лимит.
const files = [];
let startFileName;
do {
  const r = await call(auth, "b2_list_file_names", { bucketId, prefix: ROOT, maxFileCount: 1000, startFileName });
  for (const f of r.files) {
    const m = f.fileName.slice(ROOT.length).match(/^([0-9a-f]{16})\/(?:snapshots\/[0-9a-f]{8}\.snapshot|wal\/([0-9a-f]{8}_[0-9a-f]{8})\.wal)\.lz4$/);
    if (m) files.push({ gen: m[1], pos: m[2], name: f.fileName, size: f.contentLength, at: f.uploadTimestamp });
  }
  startFileName = r.nextFileName ?? undefined;
} while (startFileName);

if (process.argv.includes("--require-empty")) {
  if (files.length) console.error(`Копия базы: в B2 есть ${files.length} файлов копий, а восстановить базу не удалось — с пустой базой не стартуем`);
  process.exit(files.length ? 3 : 0);
}

// Поколение, которое восстановит Litestream: с самым поздним файлом.
const updated = new Map();
for (const f of files) updated.set(f.gen, Math.max(updated.get(f.gen) ?? 0, f.at));
const target = [...updated].sort((a, b) => b[1] - a[1])[0]?.[0];

const wal = files.filter((f) => f.gen === target && f.pos);
const lastPos = wal.filter((f) => f.size > 0).reduce((m, f) => (f.pos > m ? f.pos : m), "");
const other = files.filter((f) => f.gen !== target && f.pos && f.size === 0).length;

let lost = 0;
const empty = wal.filter((w) => w.size === 0);
for (const w of empty) {
  const { files: versions } = await call(auth, "b2_list_file_versions", { bucketId, prefix: w.name, maxFileCount: 100 });
  const uploads = versions.filter((f) => f.fileName === w.name && f.action === "upload").sort((a, b) => b.uploadTimestamp - a.uploadTimestamp);
  const good = uploads.find((f) => f.contentLength > 0);
  const at = `${w.gen}/${w.pos}`;
  if (good) {
    if (!check) await call(auth, "b2_copy_file", { sourceFileId: good.fileId, fileName: w.name });
    console.log(`Копия базы: ${at} пуст, ${check ? "есть" : "возвращена"} прошлая версия (${good.contentLength} байт)`);
  } else if (w.pos > lastPos) {
    // Все пустые версии: иначе из-под удалённой всплывёт следующая такая же.
    if (!check) for (const f of uploads) await call(auth, "b2_delete_file_version", { fileId: f.fileId, fileName: w.name });
    console.log(`Копия базы: ${at} — пустой последний кусок, данных в нём не было${check ? "" : ", убран"}`);
  } else {
    lost++;
    console.error(`Копия базы: ${at} пуст, целой версии нет — нужна ручная проверка`);
  }
}
console.log(
  `Копия базы проверена: поколение ${target ?? "—"}, файлов WAL ${wal.length}, пустых ${empty.length}` +
    (lost ? `, без целой версии ${lost}` : "") +
    (other ? ` (в старых поколениях пустых ${other} — не трогаем)` : "")
);
if (lost) process.exitCode = 2;
