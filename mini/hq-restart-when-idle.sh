#!/bin/sh
# Restart the HQ once the Chief has no run and no queued message (a restart drops both). Run it outside the HQ container:
#   docker exec -d af-<factory> sh <this file>
n=0
while [ $n -lt 3 ]; do
  curl -s -m 5 http://127.0.0.1:4300/api/chief | grep -q '"working":false,"queued":0' && n=$((n + 1)) || n=0
  sleep 20
done
docker restart af-hq
