#!/usr/bin/env bash
# 서버에서 웹 데모 컨테이너를 새 이미지로 바꾼다. 배포 워크플로(.github/workflows/deploy-demo.yml)가 SSH로 넘겨 실행한다.
# 손으로 돌릴 때: bash deploy/demo-up.sh ghcr.io/ydking0911/deltadoc-demo:latest 8080
set -euo pipefail

image=$1
port=${2:-8080}
name=deltadoc-demo

# 워크플로가 잠깐 넣어 둔 GHCR 로그인은 끝나면 지운다
trap 'docker logout ghcr.io >/dev/null 2>&1 || true' EXIT

docker pull "$image"
docker rm -f "$name" >/dev/null 2>&1 || true
docker run -d --name "$name" --restart unless-stopped -p "$port:80" "$image" >/dev/null

status=starting
for _ in $(seq 1 30); do
  status=$(docker inspect -f '{{.State.Health.Status}}' "$name")
  [ "$status" = healthy ] && break
  sleep 1
done
if [ "$status" != healthy ]; then
  echo "컨테이너가 healthy가 되지 않았습니다: $status" >&2
  docker logs --tail 50 "$name" >&2
  exit 1
fi
echo "웹 데모가 포트 $port 에서 돕니다 ($image)"

# 지금 쓰는 것 말고 이전 데모 이미지는 지운다
current=$(docker inspect -f '{{.Image}}' "$name")
docker images --no-trunc -q "${image%:*}" | sort -u | grep -v "$current" | xargs -r docker rmi -f >/dev/null || true
