import { sentryVitePlugin } from '@sentry/vite-plugin';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Vercel sets VERCEL_* during its builds, and the desktop workflow sets ORION_*. Source maps are only generated when
// the Sentry upload credentials are present, and are deleted from dist after
// the upload so they are never served.
const env = process.env;
const release = env.VERCEL_GIT_COMMIT_SHA ?? env.ORION_RELEASE;
const upload = env.SENTRY_AUTH_TOKEN && env.SENTRY_ORG && env.SENTRY_PROJECT;

export default defineConfig({
  base: './',
  define: {
    __RELEASE__: JSON.stringify(release ?? ''),
    __DEPLOY_ENV__: JSON.stringify(env.VERCEL_ENV ?? env.ORION_ENV ?? 'local'),
  },
  worker: { format: 'es' },
  build: {
    target: 'es2023',
    sourcemap: upload ? 'hidden' : false,
    chunkSizeWarningLimit: 1500,
  },
  plugins: [
    react(),
    upload
      ? sentryVitePlugin({
          org: env.SENTRY_ORG,
          project: env.SENTRY_PROJECT,
          authToken: env.SENTRY_AUTH_TOKEN,
          release: { name: release },
          sourcemaps: { filesToDeleteAfterUpload: ['dist/**/*.map'] },
          telemetry: false,
        })
      : null,
  ],
});
