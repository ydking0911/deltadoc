#!/usr/bin/env bash
# 서버에서 웹 데모 컨테이너를 새 이미지로 바꾼다. 배포 워크플로(.github/workflows/deploy-demo.yml)가 SSH로 넘겨 실행한다.
# 손으로 돌릴 때: bash deploy/demo-up.sh ghcr.io/ydking0911/deltadoc-demo:latest 8080 127.0.0.1
# 세 번째 인자는 컨테이너를 열 주소. Cloudflare Tunnel을 쓰면 127.0.0.1 (서버 안에서만 열리고 바깥은 터널로만 들어온다)
# LLM 키: 서버의 ~/deltadoc-demo.env 에 OPENAI_API_KEY=... (chmod 600). 한도는 DEMO_AI_RUNS_PER_HOUR, DEMO_AI_RUNS_PER_DAY
set -euo pipefail

image=$1
port=${2:-8080}
bind=${3:-0.0.0.0}
name=deltadoc-demo

# 워크플로가 잠깐 넣어 둔 GHCR 로그인은 끝나면 지운다
trap 'docker logout ghcr.io >/dev/null 2>&1 || true' EXIT

docker pull "$image"
docker rm -f "$name" >/dev/null 2>&1 || true
# LLM 키는 서버의 이 파일에만 둔다 (GitHub을 거치지 않는다). 없으면 AI 없이 코드 후보만으로 돈다
env_file="$HOME/deltadoc-demo.env"
env_args=()
if [ -f "$env_file" ]; then
  env_args=(--env-file "$env_file")
else
  echo "$env_file 이 없어 AI 후보 없이 띄웁니다" >&2
fi
# 하루 AI 사용액(/data/ai-budget.json)은 이름 붙은 볼륨에 둬서 배포해도 그날 쓴 돈을 잊지 않는다
docker run -d --name "$name" --restart unless-stopped --read-only --tmpfs /tmp -v deltadoc-demo-data:/data \
  ${env_args[@]+"${env_args[@]}"} -p "$bind:$port:8080" "$image" >/dev/null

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
echo "웹 데모가 $bind:$port 에서 돕니다 ($image)"

# 지금 쓰는 것 말고 이전 데모 이미지는 지운다
current=$(docker inspect -f '{{.Image}}' "$name")
docker images --no-trunc -q "${image%:*}" | sort -u | grep -v "$current" | xargs -r docker rmi -f >/dev/null || true
