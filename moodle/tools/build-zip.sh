#!/usr/bin/env bash
# Сборка установочного ZIP-архива плагина mod_cosmolab для Moodle.
# Корень архива — каталог cosmolab/ (имя компонента без префикса mod_).
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC="$DIR/mod/cosmolab"
OUT="$DIR"
NAME="mod_cosmolab.zip"

if [[ ! -d "$SRC" ]]; then
  echo "Не найден каталог плагина: $SRC" >&2
  exit 1
fi

mkdir -p "$OUT"
rm -f "$OUT/$NAME"

STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT

mkdir -p "$STAGE/cosmolab"
# Копируем только то, что должно попасть на сервер Moodle (без тестов и документации).
cp -r "$SRC/." "$STAGE/cosmolab/"
rm -rf "$STAGE/cosmolab/tests" "$STAGE/cosmolab/README.md" "$STAGE/cosmolab/node_modules"

# Детерминированная сборка: фиксируем время файлов и порядок записей,
# чтобы одинаковые исходники давали побайтово одинаковый архив.
find "$STAGE/cosmolab" -exec touch -t 202601010000.00 {} +
( cd "$STAGE" && find cosmolab | LC_ALL=C sort | zip -qX "$OUT/$NAME" -@ )

# Проверяем архив так же, как его проверяет Moodle при установке.
if command -v php >/dev/null 2>&1; then
  if ! php "$DIR/tools/check-zip.php" "$OUT/$NAME"; then
    echo "ОШИБКА: Moodle не сможет определить тип плагина в этом архиве." >&2
    exit 1
  fi
fi

echo "Готово: $OUT/$NAME ($(du -h "$OUT/$NAME" | cut -f1))"
echo "Установка: Администрирование сайта → Плагины → Установка плагинов → $NAME"
