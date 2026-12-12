# 웹 데모 이미지. 빌드는 Node가 빌드하는 기계에서 한 번 하고, 내주는 것은 nginx가 한다 (amd64·arm64)
# 만들기: docker build -t deltadoc-demo .   띄우기: docker run --rm -p 8080:80 deltadoc-demo
FROM --platform=$BUILDPLATFORM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
# Electron 바이너리와 kordoc의 OCR·PDF용 선택 의존성은 웹 데모에 필요 없어 설치 스크립트를 돌리지 않는다
RUN npm ci --ignore-scripts
COPY . .
RUN npm run demo:build

FROM nginx:1.29-alpine
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/demo/dist /usr/share/nginx/html
HEALTHCHECK --interval=5s --timeout=3s --retries=3 CMD wget -q -O /dev/null http://127.0.0.1/ || exit 1
