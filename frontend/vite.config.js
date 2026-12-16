import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig, loadEnv } from 'vite'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  const apiBase = env.VITE_API_BASE_URL?.trim()
  const apiOrigin = apiBase ? new URL(apiBase).origin : 'http://127.0.0.1:8000'
  if (mode === 'production' && apiBase && new URL(apiBase).protocol !== 'https:') {
    throw new Error('VITE_API_BASE_URL must use HTTPS in production builds.')
  }

  const csp = [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "form-action 'self'",
    "script-src 'self' https://accounts.google.com",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data: blob: https://server.arcgisonline.com https://tile.openstreetmap.org https://*.tile.openstreetmap.org",
    `connect-src 'self' ${apiOrigin} https://accounts.google.com https://d8j0ntlcm91z4.cloudfront.net https://nominatim.openstreetmap.org https://api.bigdatacloud.net ws://localhost:* ws://127.0.0.1:*`,
    "media-src 'self' blob: https://d8j0ntlcm91z4.cloudfront.net",
    "frame-src 'self' blob: https://www.openstreetmap.org https://accounts.google.com",
  ].join('; ')
  const cspMetaPlugin = {
    name: 'syncspace-security-meta',
    transformIndexHtml(html) {
      const meta = `<meta http-equiv="Content-Security-Policy" content="${csp}">`
      return html.replace('<!-- SECURITY_CSP -->', meta)
    },
  }

  return {
    base: env.VITE_BASE_PATH || '/',
    plugins: [react(), tailwindcss(), cspMetaPlugin],
    build: {
      chunkSizeWarningLimit: 600,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules')) {
              if (id.includes('recharts') || id.includes('d3')) {
                return 'vendor-charts';
              }
              if (id.includes('lucide-react')) {
                return 'vendor-icons';
              }
              if (id.includes('react') || id.includes('react-dom') || id.includes('scheduler')) {
                return 'vendor-react';
              }
              return 'vendor-misc';
            }
          },
        },
      },
    },
  }
})
