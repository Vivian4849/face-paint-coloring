import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// 使用相对 base，保证部署在 GitHub Pages 子路径（/仓库名/）下资源可访问
export default defineConfig({
  base: './',
  plugins: [react()],
})
