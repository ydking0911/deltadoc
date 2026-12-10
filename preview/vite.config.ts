// 카드 그래프 미리보기. Electron 틀이 생기기 전 화면 부품을 확인하는 용도.
// data/.preview/cards.json(실제 공시로 만든 것, 커밋 안 함)을 /cards.json 으로 내준다.
import react from '@vitejs/plugin-react'
import path from 'node:path'
import { defineConfig } from 'vite'

export default defineConfig({
  root: import.meta.dirname,
  publicDir: path.resolve(import.meta.dirname, '../data/.preview'),
  plugins: [react()],
  server: { port: 5199 },
})
