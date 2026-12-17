#!/bin/sh
# Старт backend в облаке:
#  1. починить копию Litestream в B2, если в ней есть пустые куски (scripts/heal-replica.mjs);
#  2. восстановить базу из копии (если копия есть);
#  3. если копии ещё нет — взять первоначальную базу, загруженную scripts/seed-b2.mjs;
#  4. запустить сервер под Litestream — каждое изменение базы уходит в B2.
set -e
mkdir -p /data

# Регион B2 из адреса: https://s3.us-east-005.backblazeb2.com → us-east-005
export B2_REGION="${B2_REGION:-$(echo "$B2_ENDPOINT" | sed -E 's#^https?://s3\.([^.]+)\..*#\1#')}"

if [ ! -f /data/app.db ]; then
  node /app/scripts/heal-replica.mjs || echo "Копию базы проверить не удалось — пробуем восстановить как есть"
fi

# Не восстановилась — не стартуем (пустая база ушла бы в копию вместо рабочей). Перед выходом ждём:
# хостинг перезапускает сразу, каждая попытка скачивает всю копию и за минуты съедает дневной лимит B2.
if ! litestream restore -config /etc/litestream.yml -if-db-not-exists -if-replica-exists /data/app.db; then
  echo "База не восстановлена, сервер не запущен. Следующая попытка через ${RESTORE_RETRY_SEC:-600} с"
  sleep "${RESTORE_RETRY_SEC:-600}"
  exit 1
fi

if [ ! -f /data/app.db ]; then
  node /app/scripts/restore-seed.mjs /data/app.db || echo "Первичной базы нет — стартуем с пустой"
fi

exec litestream replicate -config /etc/litestream.yml -exec "npx tsx src/index.ts"
