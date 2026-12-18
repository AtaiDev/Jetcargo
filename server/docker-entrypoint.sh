#!/bin/sh
# Старт backend в облаке. Главное — не потерять данные:
#  1. починить копию Litestream в B2, если в ней есть пустые куски (scripts/heal-replica.mjs);
#  2. если это обновление и старый экземпляр ещё работает — заморозить его и взять базу,
#     только когда она совпадёт с его базой (scripts/handoff.mjs, src/handoff.ts);
#  3. иначе восстановить базу из копии;
#  4. копии нет вовсе (самый первый запуск) — взять первоначальную базу (scripts/seed-b2.mjs);
#  5. запустить сервер под Litestream — каждое изменение базы уходит в B2.
# Любой сбой — не стартуем: пустая или неполная база ушла бы в копию вместо рабочей.
set -e
mkdir -p /data

# Регион B2 из адреса: https://s3.us-east-005.backblazeb2.com → us-east-005
export B2_REGION="${B2_REGION:-$(echo "$B2_ENDPOINT" | sed -E 's#^https?://s3\.([^.]+)\..*#\1#')}"

# Перед выходом ждём: хостинг перезапускает сразу, каждая попытка скачивает всю копию
# и за минуты съедает дневной лимит B2.
fail() {
  echo "$1. Сервер не запущен, следующая попытка через ${RESTORE_RETRY_SEC:-600} с"
  sleep "${RESTORE_RETRY_SEC:-600}"
  exit 1
}

if [ ! -f /data/app.db ]; then
  node /app/scripts/heal-replica.mjs || echo "Копию базы проверить не удалось — пробуем восстановить как есть"
  node --disable-warning=ExperimentalWarning /app/scripts/handoff.mjs /data/app.db || fail "База не совпала с работающим экземпляром"
fi

litestream restore -config /etc/litestream.yml -if-db-not-exists -if-replica-exists /data/app.db || fail "База не восстановлена"

if [ ! -f /data/app.db ]; then
  node /app/scripts/heal-replica.mjs --require-empty || fail "Копия в B2 есть, но не восстановилась"
  node /app/scripts/restore-seed.mjs /data/app.db || echo "Первичной базы нет — стартуем с пустой"
fi

# node напрямую (без npx): сигнал остановки доходит до сервера, и Litestream досылает копию до выхода.
exec litestream replicate -config /etc/litestream.yml -exec "node --disable-warning=ExperimentalWarning --import tsx src/index.ts"
