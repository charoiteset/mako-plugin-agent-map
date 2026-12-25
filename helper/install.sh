#!/bin/sh
# Sets up the helper of Agent map, which does what a Mako plugin can't. Safe to run again. It needs no password and changes nothing outside your home folder.
# An update from Mako needs no new run, and the helper goes away by itself when you remove the plugin. To remove only the helper: sh install.sh remove
set -e
id=agent-map
here=$(cd "$(dirname "$0")" && pwd)
label=local.mako.$id
data="$HOME/Library/Application Support/mako/plugin-data/$id"
agent="$HOME/Library/LaunchAgents/$label.plist"
domain="gui/$(id -u)"
log="$HOME/Library/Logs/mako-$id.log"
if [ "$1" = remove ]; then
  launchctl bootout "$domain/$label" 2>/dev/null || true
  rm -f "$agent" "$log" "$data/files/global/ready.json" "$data/files/global/view.json"
  echo "The helper is gone. Remove the plugin itself in Mako, under Settings, Plugins."
  exit
fi
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
missing=""
for program in node claude; do command -v "$program" >/dev/null || missing="$missing $program"; done
case "$missing" in *node*) echo "Node is missing. Get it from https://nodejs.org, then run this again."; exit 1;; esac
mkdir -p "$data/files/global/in" "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"

# macOS starts this. It cleans up after itself once the plugin is gone from Mako.
start='if [ ! -f "$1" ]; then
  sleep 5 # an update may be putting it back
  [ -f "$1" ] && exit 0
  rm -f "$HOME/Library/LaunchAgents/$2.plist" "$3"
  exec launchctl bootout "gui/$(id -u)/$2"
fi
builder="${1%/*}/listener/build.sh"
[ ! -f "$builder" ] || sh "$builder"
exec node "$1"'
launchctl bootout "$domain/$label" 2>/dev/null && sleep 1 || true
rm -f "$agent"
plutil -create xml1 "$agent"
plutil -insert Label -string "$label" "$agent"
plutil -insert ProgramArguments -json '["/bin/sh", "-c"]' "$agent"
for word in "$start" mako "$here/server.mjs" "$label" "$log"; do plutil -insert ProgramArguments -string "$word" -append "$agent"; done
places=""
for program in node claude; do found=$(command -v "$program") && places="$places$(dirname "$found"):"; done
plutil -insert EnvironmentVariables -dictionary "$agent"
plutil -insert EnvironmentVariables.PATH -string "$places$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin" "$agent"
plutil -insert StandardOutPath -string "$log" "$agent"
plutil -insert StandardErrorPath -string "$log" "$agent"
plutil -insert RunAtLoad -bool true "$agent"
plutil -insert KeepAlive -bool true "$agent"
plutil -insert ProcessType -string Interactive "$agent" # or macOS slows it down when the Mac is busy
launchctl bootstrap "$domain" "$agent"
date '+{"at":"%s"}' > "$data/files/global/ready.json"
for program in $missing; do echo "Still missing: $program. Agent map needs it, signed in."; done
echo "Agent map is set up. Open it in Mako."
