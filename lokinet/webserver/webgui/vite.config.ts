import { defineConfig } from 'vite';

const proxyAuthorization = process.env.LOKINET_WEBSERVER_AUTH;

export default defineConfig({
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:18080',
        changeOrigin: true,
        ...(proxyAuthorization ? { headers: { Authorization: proxyAuthorization } } : {}),
      },
    },
  },
});
