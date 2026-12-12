// 웹 데모의 시작점. 화면은 앱과 같은 코드(src/renderer)이고, 브리지만 브라우저용(demo/bridge.ts)이다.
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from '../src/renderer/App'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
