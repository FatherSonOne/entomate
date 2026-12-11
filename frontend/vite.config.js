import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { deploymentAssets } from './scripts/vite-deployment-assets.mjs'

// Build version for the new-version toast (services/versionCheck.ts): the
// commit Vercel is building. Empty locally, which keeps the check off.
const appVersion = process.env.VERCEL_GIT_COMMIT_SHA || ''

/** Writes dist/version.json so open tabs can see that a newer build is live. */
function versionFile(version) {
  return {
    name: 'entomate-version-file',
    apply: 'build',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ version }) })
    },
  }
}

const deploymentId = process.env.VERCEL_SKEW_PROTECTION_ENABLED === '1'
  ? process.env.VERCEL_DEPLOYMENT_ID
  : undefined

export default defineConfig({
  plugins: [react(), deploymentId && deploymentAssets(deploymentId), appVersion && versionFile(appVersion)],
  define: {
    // Sentry release: the commit Vercel is building (empty locally)
    __APP_RELEASE__: JSON.stringify(process.env.VERCEL_GIT_COMMIT_SHA || ''),
    // Sentry environment; empty locally, which keeps Sentry off
    __APP_ENV__: JSON.stringify(process.env.VERCEL_ENV || ''),
    // Build version compared against /version.json (empty locally)
    __APP_VERSION__: JSON.stringify(appVersion),
  },
  server: {
    port: 5175,
    strictPort: true,
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
        secure: false
      },
      '/hooks': {
        target: 'http://localhost:3000',
        changeOrigin: true,
        secure: false
      },
      '/logos': {
        target: 'http://localhost:3000',
        changeOrigin: true,
        secure: false
      }
    }
  }
})
