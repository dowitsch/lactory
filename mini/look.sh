#!/usr/bin/env bash
# What are the two builders doing? mini/look.sh <port> [T-1 T-2 …]
curl -s -m 5 "http://127.0.0.1:$1/api/state" | jq -r --arg ids "${*:2}" '
  . as $s | (["A", .runner], ["B", .laneB] | "\(.[0]) \(.[1].status) \(.[1].model // "-") ctx=\((.[1].ctx // 0) / 1000 | floor)k agents=\([.[1].background[]?.who] | join(","))\n" + ([.[1].steps[-4:][]? | "   \(.state) \(.who) \(.label | sub("^cd [^;]*; *"; "") | gsub("\n"; " ") | .[:130])"] | join("\n"))),
  "ship \($s.shipping.now // "-") queue \($s.shipping.queue | join(","))",
  ([$s.board.tasks[] | select((.id | IN($ids | split(" ")[])) or (.status | IN("building", "review", "changes", "waiting", "approved"))) | "\(.id) \(.status) \(.lane // "-") \(.title[:60])"] | join("\n"))'
