import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [react(), VitePWA({
    registerType: 'autoUpdate',
    includeAssets: ['pwa.svg'],
    manifest: {
      name: 'CampusOS Learning Workspace', short_name: 'CampusOS', description: 'Offline-first learning workflow demo',
      theme_color: '#111318', background_color: '#111318', display: 'standalone', start_url: '/', scope: '/',
      icons: [{ src: '/pwa.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' }]
    },
    workbox: { navigateFallback: '/index.html', globPatterns: ['**/*.{js,css,html,svg,ico,png}'], cleanupOutdatedCaches: true }
  })],
  server: { port: 5173, strictPort: true }
});
