// 웹 데모 서버를 Node가 바로 돌리는 파일 하나로 묶는다 (의존성까지 넣어 이미지에 node_modules 가 필요 없다).
// 만들기: npm run demo:server (만들고 바로 띄운다)
import { defineConfig } from 'vite'

export default defineConfig({
  root: import.meta.dirname,
  build: {
    ssr: 'main.ts',
    outDir: 'dist',
    emptyOutDir: true,
    target: 'node20',
    rolldownOptions: { output: { entryFileNames: 'main.mjs' } },
  },
  ssr: { noExternal: true, target: 'node' },
})
