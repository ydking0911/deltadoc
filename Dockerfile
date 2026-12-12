# 웹 데모 이미지. 정적 파일(demo/dist)과 LLM 네 곳을 부르는 데모 서버(server/)를 Node 하나로 낸다.
# 빌드는 빌드하는 기계에서 한 번 하고(amd64·arm64 공통), 서버는 의존성까지 묶은 파일 하나라 node_modules 가 필요 없다.
# 만들기: docker build -t deltadoc-demo .   띄우기: docker run --rm -p 8080:8080 --env-file .env.local deltadoc-demo
FROM --platform=$BUILDPLATFORM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
# Electron 바이너리와 kordoc의 OCR·PDF용 선택 의존성은 웹 데모에 필요 없어 설치 스크립트를 돌리지 않는다
RUN npm ci --ignore-scripts
COPY . .
RUN npm run demo:build && npm run demo:server:build

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=8080 DEMO_PUBLIC_DIR=public
COPY --from=build /app/demo/dist ./public
COPY --from=build /app/server/dist ./
USER node
EXPOSE 8080
HEALTHCHECK --interval=5s --timeout=3s --retries=3 CMD wget -q -O /dev/null http://127.0.0.1:8080/api/health || exit 1
CMD ["node", "main.mjs"]
