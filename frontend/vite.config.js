import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import basicSsl from '@vitejs/plugin-basic-ssl'

// Nota: este archivo corre en Node (no en el navegador), así que
// process.env está disponible directamente aquí.
const backendTarget = process.env.VITE_BACKEND_URL || 'http://127.0.0.1:3001'

// HTTPS opcional del servidor de desarrollo (specs/17-escaner-con-camara.md,
// requisito 19): el navegador solo da la cámara en HTTPS o en localhost, así
// que para probar el escáner desde un celular por la IP de la PC hace falta.
// Usa un certificado propio: el celular avisa una vez que no es de confianza.
// No afecta el build ni los tests.
const devHttps = process.env.VITE_DEV_HTTPS === 'true'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), ...(devHttps ? [basicSsl()] : [])],
  server : {
    port : 5371,
    https: devHttps,
    // host:true → escucha en 0.0.0.0, necesario para que alguien en tu
    // misma red LAN pueda entrar por tu IP (192.168.x.x). No estorba para
    // el escenario de túnel (Cloudflare/ngrok corre en tu misma máquina
    // y conecta por localhost de todas formas).
    host : true,
    // Vite valida el header Host de cada petición por seguridad. Sin esto,
    // acceder desde un túnel (https://algo.trycloudflare.com) da el error
    // "Blocked request. This host is not allowed". Agrega aquí el dominio
    // exacto que te dé Cloudflare/ngrok cada vez que levantes el túnel,
    // o usa `true` para permitir cualquiera (solo mientras haces pruebas,
    // nunca lo dejes así en un entorno expuesto de forma permanente).
    allowedHosts: [
      '.trycloudflare.com', // permite cualquier subdominio *.trycloudflare.com
      // 'tu-dominio-ngrok.ngrok-free.app', // agrega el tuyo si usas ngrok
    ],
    proxy : {
      // 1. Detecta cualquier petición que empiece con /api
      '/api': {
        // 2. La redirige transparentemente a tu API local
        target: backendTarget, 
        changeOrigin: true,
        secure: false,
      }
      // Nota: las imágenes se sirven bajo /api/product/images y /api/receipt/images
      // (ver express.static en index.js), así que ya quedan cubiertas por este
      // mismo proxy de /api — no hace falta una regla aparte para /images.
    }
  },
  // Vitest (npm test) usa esta misma config, así que los tests resuelven
  // JSX e imports con el mismo plugin de React que la app. Ver docs/tests.md.
  test: {
    environment: 'jsdom',
    setupFiles:  './vitest.setup.js',
    // Fija la zona horaria de la app para que los tests no dependan de .env.
    env: { VITE_TIMEZONE: 'America/Mexico_City' },
  },
})