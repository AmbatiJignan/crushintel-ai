import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '');
  return {
    base: env.VITE_BASE_PATH || '/',
    plugins: [react()],
  server: {
    port: 5174,
    strictPort: false,
    watch: {
      // public/ is served statically by Vite and never needs HMR watching;
      // _archive/ holds the original uncompressed model sources (hundreds of MB).
      ignored: [
        '**/*.zip',
        '**/dist/**',
        '**/*.blend',
        '**/_archive/**',
        '**/public/**',
      ],
    },
  },
  preview: {
    port: 5174,
    strictPort: false,
  },
  build: {
    chunkSizeWarningLimit: 900,
    reportCompressedSize: false,
    rollupOptions: {
      output: {
        manualChunks: {
          'three-core': ['three'],
          'r3f-ecosystem': ['@react-three/fiber', '@react-three/drei'],
        },
      },
    },
  },
  };
});
