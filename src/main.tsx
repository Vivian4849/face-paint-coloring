import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { loadConfig } from './config'

// 脚本一执行就先把 config.json 催起来，与 React 初始化并行，少等一次往返
void loadConfig().catch(() => {
  // 失败留给 App 统一提示，这里只是提前发起请求
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
