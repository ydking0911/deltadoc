// 웹 데모. 실행: npm run demo → http://localhost:5200
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  root: import.meta.dirname,
  plugins: [react()],
  server: { port: 5200 },
})
