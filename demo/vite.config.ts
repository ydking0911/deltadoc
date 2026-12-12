// 웹 데모. 실행: npm run demo → http://localhost:5200
import react from '@vitejs/plugin-react'
import path from 'node:path'
import { defineConfig } from 'vite'

export default defineConfig({
  root: import.meta.dirname,
  plugins: [react()],
  // 화면(src/renderer)은 '@bridge' 만 본다. 웹 데모에서는 브라우저 구현으로 잇는다
  resolve: { alias: { '@bridge': path.join(import.meta.dirname, 'bridge.ts') } },
  // AI 후보는 데모 서버(npm run demo:server, 8787)가 낸다. 서버를 안 띄우면 코드 후보만 나온다
  server: { port: 5200, proxy: { '/api': 'http://localhost:8787' } },
})
