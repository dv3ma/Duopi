#!/bin/bash
# Сборка duopi.ipa — выполняется на Mac с установленным Xcode.
#
# Использование:
#   ./scripts/build-ipa.sh              # без подписи (переподписать при установке:
#                                       #   AltStore/Sideloadly сами подставят ваш Apple ID)
#   ./scripts/build-ipa.sh XXXXXXXXXX   # с вашим Development Team ID из developer.apple.com
#                                       #   (тогда IPA можно ставить сразу через Xcode)
set -euo pipefail
cd "$(dirname "$0")/.."

echo "→ свежий веб-интерфейс"
node scripts/build-www.mjs
npx cap sync ios

cd ios/App
TEAM="${1:-}"

if [ -n "$TEAM" ]; then
  SIGN_ARGS=(CODE_SIGN_STYLE=Automatic "DEVELOPMENT_TEAM=$TEAM")
else
  SIGN_ARGS=(CODE_SIGNING_ALLOWED=NO)
fi

echo "→ xcodebuild archive"
rm -rf build
xcodebuild -project App.xcodeproj -scheme App -configuration Release \
  -destination 'generic/platform=iOS' \
  -archivePath build/App.xcarchive \
  "${SIGN_ARGS[@]}" archive

echo "→ упаковка Payload"
mkdir -p build/Payload
cp -R build/App.xcarchive/Products/Applications/*.app build/Payload/
cd build
rm -f duopi.ipa
zip -qry duopi.ipa Payload

echo ""
echo "Готово: $(cd .. && pwd)/duopi.ipa"
echo "Установка: см. INSTALL-IPA.md"
