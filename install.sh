#!/bin/sh
# Installs Agent map into Mako, with its helper. Mako has to be open.
# You allow what it asks for in Mako itself: this never does that for you.
set -e
install() { # whole before it starts, for those who pipe it into sh
registry=https://github.com/charoiteset/mako-plugin-agent-map
set -- agent-map
[ "$(uname)" = Darwin ] || { echo "This plugin is for the Mac."; exit 1; }
app=/Applications/mako.app
[ -d "$app" ] || app="$HOME/Applications/mako.app"
version=$(defaults read "$app/Contents/Info" CFBundleShortVersionString 2>/dev/null) || { echo "Mako isn't in your Applications folder. Get it from https://github.com/ironpark/mako"; exit 1; }
arch=arm64; [ "$(uname -m)" = arm64 ] || arch=amd64
name="mako-cli-$version-darwin-$arch"
from="https://github.com/ironpark/mako/releases/download/v$version/$name.tar.gz"
temp=$(mktemp -d)
trap 'rm -rf "$temp"' EXIT
curl -fsSL "$from" -o "$temp/$name.tar.gz"
curl -fsSL "$from.sha256" -o "$temp/sum"
(cd "$temp" && shasum -a 256 -c sum >/dev/null) || { echo "The download of Mako's command is damaged. Try again."; exit 1; }
tar xzf "$temp/$name.tar.gz" -C "$temp"
mako="$temp/$name/mako"
"$mako" plugins registries | grep -q "^$registry " || "$mako" plugins registries add "$registry" >/dev/null
"$mako" plugins registries refresh >/dev/null
for id in "$@"; do
  folder="$HOME/Library/Application Support/mako/plugins/$id"
  if [ -d "$folder" ]; then
    grep -q '^publisher = "charoiteset"' "$folder/plugin.toml" || { echo "You already have another plugin called $id. Remove it in Mako first."; exit 1; }
    "$mako" plugins update "$id" --registry "$registry" || true # says when it's the newest already
  else
    "$mako" plugins install "$id" --registry "$registry"
  fi
  sh "$folder/helper/install.sh"
done
echo "Last step: allow what it asks for in Mako, under Settings, Plugins."
}
install "$@"
