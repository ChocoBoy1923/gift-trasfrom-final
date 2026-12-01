import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { viteSingleFile } from 'vite-plugin-singlefile'

function copyStandaloneHtml(): Plugin {
  return {
    name: 'copy-standalone-html',
    apply: 'build',
    closeBundle() {
      copyFileSync(
        resolve(import.meta.dirname, 'dist/app.html'),
        resolve(import.meta.dirname, 'dist/index.html'),
      )
      copyFileSync(resolve(import.meta.dirname, 'dist/app.html'), resolve(import.meta.dirname, 'index.html'))
      copyFileSync(
        resolve(import.meta.dirname, 'dist/app.html'),
        resolve(import.meta.dirname, 'GIF생성기.html'),
      )
    },
  }
}

/** Development-only regression report sink; never included in the published static app. */
function auditReporter(): Plugin {
  return {
    name: 'audit-reporter',
    configureServer(server) {
      server.middlewares.use('/__audit-report', (req, res, next) => {
        if (req.method !== 'POST') { next(); return }
        let body = ''
        req.on('data', chunk => { body += chunk; if (body.length > 1000000) req.destroy() })
        req.on('end', () => {
          try {
            const report = JSON.parse(body)
            if (!Array.isArray(report.cases) || report.cases.length !== report.total) throw new Error('Invalid report')
            const directory = resolve(import.meta.dirname, 'test-results')
            mkdirSync(directory, { recursive: true })
            writeFileSync(resolve(directory, report.entry === 'index.html' ? 'audit-production.json' : 'audit.json'), JSON.stringify(report, null, 2))
            res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"saved":true}')
          } catch { res.writeHead(400); res.end('Invalid audit report') }
        })
      })
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  base: './',
  build: { rollupOptions: { input: resolve(import.meta.dirname, 'app.html') } },
  plugins: [react(), viteSingleFile(), copyStandaloneHtml(), auditReporter()],
})
