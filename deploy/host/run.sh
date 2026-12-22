#!/bin/sh
# Runs a game that has a server of its own, from the files fetch.mjs keeps, and follows the game when it publishes.
#
#   sh run.sh <name>
#
# The game's published branch holds server/serve.mjs. This starts it with Node from the release in use, the folder
# $GAMES_LIVE/current/<name> leads to, and looks every two seconds whether that link has moved. When it has, the
# server is asked to stop and the new release is started in its place, in the same container: nothing outside has to
# restart anything.
#
# A release that will not stay up for half a minute does not take the game down: the release before it is started
# again, and kept until the game publishes anew. ($GAMES_SETTLE says how many seconds "stays up" is, 30 if unset.)
#
# Stops when asked to (SIGTERM), after asking the server to. Written for a plain sh: the one in the Node image is
# busybox's.

name="${1:?say which game: sh run.sh <name>}"
live="${GAMES_LIVE:-/live}"
settle="${GAMES_SETTLE:-30}"
start="server/serve.mjs"
current="$live/current/$name"
previous="$live/previous/$name"
child=""
watch=""

say() { echo "run: $*"; }
# The folder a link leads to, or nothing.
release() { readlink -f "$1" 2> /dev/null; }
short() { basename "$1" | cut -c1-7; }

quit() {
  [ -n "$watch" ] && kill "$watch" 2> /dev/null
  if [ -n "$child" ]; then
    kill -TERM "$child" 2> /dev/null
    wait "$child" 2> /dev/null
  fi
  exit 0
}
trap quit TERM INT

bad=""     # a release that would not stay up
waiting="" # said once, not every two seconds
while :; do
  want="$(release "$current")"
  if [ -z "$want" ] || [ ! -f "$want/$start" ]; then
    [ -z "$waiting" ] && say "waiting for the files of $name" && waiting=1
    sleep 2 &
    wait $!
    continue
  fi
  waiting=""

  use="$want"
  if [ "$want" = "$bad" ]; then
    before="$(release "$previous")"
    if [ -n "$before" ] && [ "$before" != "$want" ] && [ -f "$before/$start" ]; then use="$before"; fi
  fi

  say "starting $name at $(short "$use")"
  began="$(date +%s)"
  (cd "$use" && exec node "$start") &
  child=$!
  # Watches the link, and asks the server to stop when it leads somewhere else.
  (
    while [ "$(release "$current")" = "$want" ]; do sleep 2; done
    kill -TERM "$child" 2> /dev/null
  ) &
  watch=$!
  wait "$child"
  code=$?
  child=""
  kill "$watch" 2> /dev/null
  wait "$watch" 2> /dev/null
  watch=""

  if [ "$(release "$current")" != "$want" ]; then
    say "$name has published; changing over"
    bad=""
    continue
  fi
  lasted=$(($(date +%s) - began))
  if [ "$use" = "$want" ] && [ "$want" != "$bad" ] && [ "$lasted" -lt "$settle" ]; then
    bad="$want"
    say "$(short "$want") stopped after ${lasted}s (code $code); going back to the release before it"
  else
    say "$name stopped (code $code); starting it again"
    sleep 3 &
    wait $!
  fi
done
