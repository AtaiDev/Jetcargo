#!/usr/bin/env bash
# Сборка APK без Gradle — только Android SDK (build-tools, platforms) и JDK 17+.
# Запуск: bash android/build.sh  →  android/build/jetcargo.apk
set -euo pipefail

cd "$(dirname "$0")"
SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$LOCALAPPDATA/Android/Sdk}}"
BT="$SDK/build-tools/$(ls "$SDK/build-tools" | sort -V | tail -1)"
PLATFORM="$SDK/platforms/$(ls "$SDK/platforms" | sort -V | tail -1)/android.jar"
OUT=build
KEY="$HOME/.android/jetcargo-debug.keystore"

rm -rf "$OUT" && mkdir -p "$OUT/res" "$OUT/gen" "$OUT/classes" "$OUT/dex"

echo "→ ресурсы"
"$BT/aapt2" compile --dir res -o "$OUT/res/compiled.zip"
"$BT/aapt2" link -o "$OUT/base.apk" -I "$PLATFORM" --manifest AndroidManifest.xml \
  --java "$OUT/gen" --min-sdk-version 26 --target-sdk-version 34 "$OUT/res/compiled.zip"

echo "→ java"
javac --release 11 -nowarn -encoding UTF-8 -classpath "$PLATFORM" -d "$OUT/classes" \
  $(find src "$OUT/gen" -name '*.java')

echo "→ dex"
"$BT/d8.bat" --release --min-api 26 --lib "$PLATFORM" --output "$OUT/dex" $(find "$OUT/classes" -name '*.class')
cp "$OUT/dex/classes.dex" "$OUT/classes.dex"
(cd "$OUT" && "$BT/aapt" add base.apk classes.dex >/dev/null)

echo "→ подпись"
if [ ! -f "$KEY" ]; then
  mkdir -p "$(dirname "$KEY")"
  keytool -genkeypair -keystore "$KEY" -storepass jetcargo -keypass jetcargo -alias jetcargo \
    -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Jetcargo" >/dev/null 2>&1
fi
"$BT/zipalign" -f -p 4 "$OUT/base.apk" "$OUT/aligned.apk"
"$BT/apksigner.bat" sign --ks "$KEY" --ks-pass pass:jetcargo --key-pass pass:jetcargo \
  --out "$OUT/jetcargo.apk" "$OUT/aligned.apk"
"$BT/apksigner.bat" verify "$OUT/jetcargo.apk"

echo "Готово: android/$OUT/jetcargo.apk"
