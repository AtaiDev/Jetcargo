/**
 * Обновление сервера без потери данных.
 *
 * При обновлении хостинг сначала запускает новый экземпляр, а старый принимает запросы, пока новый
 * не ответит на /health. Новый берёт базу из копии в B2 — всё, что старый записал бы после этого,
 * пропало бы. Поэтому новый экземпляр при запуске (scripts/handoff.mjs) замораживает старый:
 * тот перестаёт принимать изменения и отдаёт отпечаток своей базы, а новый восстанавливает базу,
 * пока отпечаток не совпадёт, и только тогда стартует. Пока новый не принял запросы, он продлевает
 * заморозку; если продления прекратились, а публичный адрес всё ещё ведёт на старый (новый так и не
 * заработал), старый снова принимает изменения.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import express, { type NextFunction, type Request, type Response } from "express";

import { dbDigest } from "../scripts/db-digest.mjs";
import { DATA_DIR, JWT_SECRET } from "./config";
import { db } from "./db";

export const INSTANCE_ID = process.env.RENDER_INSTANCE_ID || os.hostname();
const KEY = createHash("sha256").update(`${JWT_SECRET}:handoff`).digest();
const PUBLIC_URL = process.env.RENDER_EXTERNAL_URL?.replace(/\/$/, "") ?? "";
const MARK = path.join(DATA_DIR, ".handoff");
const LEASE_MS = 90_000;

/** До какого времени изменения не принимаются; Infinity — работу принял новый экземпляр. */
let frozenUntil = 0;
let inflight = 0;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function callPublic(p: string, body?: object): Promise<{ id?: string } | null> {
  try {
    const r = await fetch(PUBLIC_URL + p, {
      method: body ? "POST" : "GET",
      headers: { "content-type": "application/json", "x-handoff-key": KEY.toString("hex") },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    return r.ok ? ((await r.json()) as { id?: string }) : null;
  } catch {
    return null;
  }
}

export const handoffRouter = express.Router();

handoffRouter.get("/internal/whoami", (_req, res) => {
  res.json({ id: INSTANCE_ID });
});

handoffRouter.post("/internal/handoff", async (req, res) => {
  const got = Buffer.from(String(req.get("x-handoff-key") ?? ""), "hex");
  if (got.length !== KEY.length || !timingSafeEqual(got, KEY)) {
    res.status(403).json({ detail: "Нет доступа" });
    return;
  }
  const from = String(req.body?.from ?? "");
  if (!from || from === INSTANCE_ID) {
    res.json({ id: INSTANCE_ID, self: true });
    return;
  }
  if (frozenUntil !== Infinity) frozenUntil = Date.now() + LEASE_MS;
  for (let i = 0; inflight > 0 && i < 300; i++) await sleep(100); // дать закончиться начатым изменениям
  if (inflight > 0) {
    res.status(409).json({ detail: "Идут изменения" });
    return;
  }
  res.json({ id: INSTANCE_ID, digest: dbDigest(db) });
});

// Только чтение — пропускаем и во время заморозки (вход и обновление токена базу не меняют).
const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const READ_POSTS = new Set(["/api/v1/auth/login", "/api/v1/auth/refresh"]);

/** Во время заморозки изменения не принимаются; начатые — считаются, чтобы дождаться их конца. */
export function writeGuard(req: Request, res: Response, next: NextFunction) {
  if (READ_METHODS.has(req.method) || READ_POSTS.has(req.path)) return next();
  if (Date.now() < frozenUntil) {
    res.status(503).json({ detail: "Сервер обновляется — повторите через минуту" });
    return;
  }
  inflight++;
  res.once("close", () => inflight--);
  next();
}

/** Старый экземпляр: заморозку перестали продлевать — понять, обновились мы или нет. */
setInterval(async () => {
  if (!frozenUntil || frozenUntil === Infinity || Date.now() < frozenUntil) return;
  const r = await callPublic("/internal/whoami");
  if (r?.id === INSTANCE_ID) {
    frozenUntil = 0;
    console.log("Обновление не состоялось — снова принимаем изменения");
  } else if (r?.id) {
    frozenUntil = Infinity;
    console.log(`Работу принял экземпляр ${r.id}`);
  }
}, 15_000).unref();

/** Отметка в базе: копия этого экземпляра становится самой свежей (см. startHandoff). */
function touch() {
  db.prepare("INSERT INTO app_settings (key, value) VALUES ('handoff_at', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(
    new Date().toISOString()
  );
}

/**
 * Новый экземпляр после запуска: продлевать заморозку старого, пока публичный адрес не поведёт сюда.
 * Потом старый ещё может отправить в копию последнее (при остановке Litestream досылает всё) —
 * через несколько минут делаем отметку, чтобы при следующем старте восстанавливалась наша копия.
 */
export function startHandoff() {
  if (!PUBLIC_URL || !fs.existsSync(MARK)) return;
  const prev = fs.readFileSync(MARK, "utf8").trim();
  fs.rmSync(MARK);
  console.log(`Принимаем работу у экземпляра ${prev}`);
  const t0 = Date.now();
  const tick = async () => {
    const r = await callPublic("/internal/handoff", { from: INSTANCE_ID });
    if (r?.id === INSTANCE_ID) {
      console.log("Работа принята");
      for (const min of [3, 8]) setTimeout(touch, min * 60_000).unref();
      return;
    }
    if (Date.now() - t0 < 30 * 60_000) setTimeout(tick, 15_000).unref();
  };
  void tick();
}
