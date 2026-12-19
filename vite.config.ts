import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Content-Security-Policy applied to the built app.
 *
 * `vercel.json` sends this as an HTTP header (which also enforces
 * `frame-ancestors`); injecting it into the built HTML additionally protects
 * `vite preview` and any host that does not set headers. It is deliberately NOT
 * injected during `vite dev`, where HMR needs inline scripts and a websocket.
 *
 * `frame-ancestors` is intentionally absent from the meta-delivered policy:
 * browsers ignore that directive in <meta> elements (it only works as a
 * header), and including it just produces a console warning.
 */
// Supabase origin allowed in connect-src when configured (build-time env).
const fileEnv = loadEnv('production', process.cwd(), '');
const supabaseUrl = process.env.VITE_SUPABASE_URL || fileEnv.VITE_SUPABASE_URL;
let supabaseOrigin = '';
try {
  if (supabaseUrl) supabaseOrigin = ` ${new URL(supabaseUrl).origin}`;
} catch {
  supabaseOrigin = '';
}

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  `connect-src 'self' blob: data:${supabaseOrigin}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

function injectCsp(): Plugin {
  return {
    name: 'exam-cell:inject-csp',
    apply: 'build',
    transformIndexHtml(html) {
      return html.replace(
        '</head>',
        `    <meta http-equiv="Content-Security-Policy" content="${CSP}" />\n  </head>`
      );
    },
  };
}

/**
 * Web build → `dist-web`, served from a static host (Vercel).
 *
 * Heavy vendor libraries (exceljs, xlsx, docxtemplater, pdf-lib, jspdf) are split
 * into separate chunks and are only needed on the import/generation screens, so
 * they must not delay first paint. Pages are code-split via `React.lazy`.
 */
export default defineConfig({
  // '/' for root deployments (Vercel, custom domain). The GitHub Pages
  // workflow sets VITE_BASE=/ECF_Exam-Cell-Flow/ because project sites are
  // served from a repository sub-path.
  base: process.env.VITE_BASE ?? '/',
  plugins: [react(), injectCsp()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      '@components': path.resolve(__dirname, './src/components'),
      '@hooks': path.resolve(__dirname, './src/hooks'),
      '@services': path.resolve(__dirname, './src/services'),
      '@stores': path.resolve(__dirname, './src/stores'),
      '@types': path.resolve(__dirname, './src/types'),
      '@utils': path.resolve(__dirname, './src/utils'),
      '@pages': path.resolve(__dirname, './src/pages'),
    },
  },
  build: {
    outDir: 'dist-web',
    emptyOutDir: true,
    // The spreadsheet/PDF/Word vendor chunks are large but are loaded on demand
    // (code-split route chunks import them), never at startup, so the default
    // 500 kB warning is not a useful signal here.
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      input: { main: path.resolve(__dirname, 'index.html') },
      output: {
        manualChunks(id: string) {
          // Vite's own runtime helpers must not decide which heavy chunk ends up
          // in the initial preload graph.
          if (id.includes('vite/preload-helper') || id.includes('vite/modulepreload-polyfill')) {
            return 'vendor';
          }
          if (!id.includes('node_modules')) return undefined;
          // Spreadsheet engines (import/export + Excel templates).
          if (id.includes('exceljs') || id.includes('/xlsx/')) return 'vendor-spreadsheet';
          // Word template engines.
          if (id.includes('docx') || id.includes('pizzip') || id.includes('jszip')) {
            return 'vendor-docx';
          }
          // PDF engines and their optional renderer dependencies.
          if (
            id.includes('pdf-lib') ||
            id.includes('jspdf') ||
            id.includes('dompurify') ||
            id.includes('html2canvas')
          ) {
            return 'vendor-pdf';
          }
          if (id.includes('qrcode')) return 'vendor-qrcode';
          if (id.includes('lucide-react')) return 'vendor-icons';
          // React and everything React Router pulls in must share a chunk,
          // otherwise `vendor -> vendor-react -> vendor` forms a cycle.
          if (
            id.includes('/react/') ||
            id.includes('react-dom') ||
            id.includes('react-router') ||
            id.includes('scheduler') ||
            id.includes('@remix-run') ||
            id.includes('use-sync-external-store')
          ) {
            return 'vendor-react';
          }
          return 'vendor';
        },
      },
    },
  },
  server: {
    port: 5173,
    strictPort: true,
  },
});
