// 앱(Electron) 빌드 설정. 메인·preload·화면을 한 번에 묶는다. 실행: npm run dev
import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'
import path from 'node:path'

const root = import.meta.dirname

export default defineConfig({
  main: {},
  preload: {
    // 샌드박스 안의 preload는 CommonJS 한 파일이어야 한다
    build: {
      rollupOptions: {
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    plugins: [react()],
    resolve: {
      // 화면은 '@bridge' 만 본다. 앱에서는 IPC 구현으로 잇는다 (웹 데모는 demo/vite.config.ts 에서 demo/bridge.ts 로)
      alias: { '@bridge': path.join(root, 'src/renderer/bridge/ipc.ts') },
    },
  },
})
