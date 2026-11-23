import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { defineConfig, type Plugin } from 'vite';

function devSwCleanupPlugin(): Plugin {
  return {
    name: 'ibra-dev-sw-cleanup',
    apply: 'serve',
    transformIndexHtml(html) {
      const cleanupScript = `<script>
(function() {
  try {
    if ('caches' in window) {
      caches.keys().then(function(keys) {
        keys.forEach(function(k) {
          if (k.indexOf('ibra-shell-') === 0) caches.delete(k);
        });
      });
    }
    if ('serviceWorker' in navigator) {
      var hadSwController = !!navigator.serviceWorker.controller;
      navigator.serviceWorker.getRegistrations().then(function(regs) {
        var unregistered = false;
        return Promise.all(regs.map(function(reg) {
          var url = (reg.active && reg.active.scriptURL) || (reg.waiting && reg.waiting.scriptURL) || (reg.installing && reg.installing.scriptURL) || '';
          if (url.indexOf('/sw.js') !== -1) {
            unregistered = true;
            return reg.unregister();
          }
          return Promise.resolve(false);
        })).then(function() {
          if ((hadSwController || unregistered) && !sessionStorage.getItem('__ibra_dev_sw_reloaded')) {
            sessionStorage.setItem('__ibra_dev_sw_reloaded', '1');
            window.location.reload();
          }
        });
      });
    }
  } catch (e) {}
})();
</script>`;
      return html.replace('<head>', '<head>\n  ' + cleanupScript);
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss(), devSwCleanupPlugin()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
      dedupe: ['react', 'react-dom'],
    },
    optimizeDeps: {
      include: [
        'react',
        'react-dom',
        'react-dom/client',
        'react/jsx-runtime',
        'react/jsx-dev-runtime',
        'lucide-react',
        'firebase/app',
        'firebase/auth',
        'firebase/firestore',
        'firebase/messaging',
        'firebase/storage',
      ],
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
    publicDir: 'public',
  };
});