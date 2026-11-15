/// <reference types="vitest/config" />
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

// En Docker: NEZZEN_BACKEND_URL=http://backend:8765 (red interna de Compose).
const backend = process.env.NEZZEN_BACKEND_URL ?? 'http://127.0.0.1:8765'
const polling = process.env.NEZZEN_VITE_POLLING === 'true'

const frontendPort = Number(process.env.NEZZEN_FRONTEND_PORT ?? 5173)

// Atajo local http://nezzenmusic (puerto 80 + entrada en hosts de Windows): redirige al
// origen canónico 127.0.0.1 para no romper las cookies ni la redirección OAuth.
const nezzenAlias = (): Plugin => ({
  name: 'nezzen-alias',
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      if (!/^nezzenmusic(:\d+)?$/i.test(req.headers.host ?? '')) return next()
      res.statusCode = 302
      res.setHeader('Location', `http://127.0.0.1:${frontendPort}${req.url ?? '/'}`)
      res.end()
    })
  },
})

export default defineConfig({
  plugins: [nezzenAlias(), react(), tailwindcss()],
  server: {
    // El host lo fija la línea de comandos (0.0.0.0 en Docker); la exposición se limita
    // a 127.0.0.1 al publicar el puerto en compose.yaml.
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    allowedHosts: ['nezzenmusic'],
    // El navegador de Windows se conecta a 127.0.0.1:5173, publicado por Docker.
    hmr: { clientPort: frontendPort },
    watch: polling ? { usePolling: true, interval: 300 } : undefined,
    // changeOrigin: false conserva Host=127.0.0.1:5173 (permitido por TrustedHost) y
    // mantiene las cookies del flujo OAuth en el mismo origen.
    proxy: { '/api': { target: backend, changeOrigin: false } },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    globals: true,
    testTimeout: 15000,
  },
})
