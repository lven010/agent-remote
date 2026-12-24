#!/usr/bin/env bash
# 构建 AgentRemote 的 WebView 壳 APK。
# 依赖：JDK 17+、Android SDK（platforms;android-35、build-tools;35.0.0）。
# 用法：ANDROID_SDK=/path/to/android-sdk ./scripts/build-apk.sh
# 签名口令：优先读 AGENT_REMOTE_KS_PASS；首次生成密钥库时随机生成并存到
# android-app/keystore/agent-remote.pass（该目录已被 .gitignore 忽略，不要提交）。
set -euo pipefail

SDK="${ANDROID_SDK:-$HOME/Android/Sdk}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP="$ROOT/android-app"
BT="$SDK/build-tools/35.0.0"
PLATFORM="$SDK/platforms/android-35/android.jar"
BUILD="$APP/build"

if [ ! -f "$PLATFORM" ]; then
  echo "找不到 $PLATFORM，请先安装 Android SDK platform 35" >&2
  exit 1
fi

rm -rf "$BUILD"
mkdir -p "$BUILD/gen" "$BUILD/classes" "$BUILD/dex" "$APP/dist" "$APP/keystore"

"$BT/aapt2.exe" compile --dir "$APP/res" -o "$BUILD/res.zip"
"$BT/aapt2.exe" link -o "$BUILD/base.apk" \
  -I "$PLATFORM" \
  --manifest "$APP/AndroidManifest.xml" \
  --java "$BUILD/gen" \
  --min-sdk-version 24 --target-sdk-version 35 \
  "$BUILD/res.zip"

javac -encoding UTF-8 -source 8 -target 8 -nowarn -classpath "$PLATFORM" \
  -d "$BUILD/classes" \
  "$BUILD/gen/com/agentremote/app/R.java" \
  "$APP/src/com/agentremote/app/MainActivity.java"

java -cp "$BT/lib/d8.jar" com.android.tools.r8.D8 \
  --lib "$PLATFORM" --min-api 24 --output "$BUILD/dex" \
  "$BUILD"/classes/com/agentremote/app/*.class

(cd "$BUILD/dex" && jar uf ../base.apk classes.dex)

"$BT/zipalign.exe" -f 4 "$BUILD/base.apk" "$BUILD/aligned.apk"

KEYSTORE="$APP/keystore/agent-remote.jks"
PASS_FILE="$APP/keystore/agent-remote.pass"
ALIAS="agentremote"
KS_PASS="${AGENT_REMOTE_KS_PASS:-}"

if [ -z "$KS_PASS" ] && [ -f "$PASS_FILE" ]; then
  KS_PASS="$(cat "$PASS_FILE")"
fi

if [ ! -f "$KEYSTORE" ]; then
  if [ -z "$KS_PASS" ]; then
    KS_PASS="$(LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom | head -c 24)"
    printf '%s\n' "$KS_PASS" > "$PASS_FILE"
    chmod 600 "$PASS_FILE"
    echo "已生成新签名口令并写入 $PASS_FILE（请自行保管，不要提交）"
  fi
  keytool -genkeypair -keystore "$KEYSTORE" -alias "$ALIAS" \
    -keyalg RSA -keysize 2048 -validity 10000 \
    -storepass "$KS_PASS" -keypass "$KS_PASS" \
    -dname "CN=AgentRemote,O=AgentRemote,C=CN"
fi

if [ -z "$KS_PASS" ]; then
  echo "缺少签名口令：设置 AGENT_REMOTE_KS_PASS，或保留 $PASS_FILE" >&2
  exit 1
fi

"$BT/apksigner.bat" sign \
  --ks "$KEYSTORE" \
  --ks-pass "pass:$KS_PASS" --key-pass "pass:$KS_PASS" \
  --out "$APP/dist/agent-remote.apk" "$BUILD/aligned.apk"

# 同时放到网页目录，手机可直接下载安装
cp "$APP/dist/agent-remote.apk" "$ROOT/web/agent-remote.apk"

echo "APK 已生成：$APP/dist/agent-remote.apk"
