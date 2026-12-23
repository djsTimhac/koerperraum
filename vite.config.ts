import { defineConfig } from 'vite';

// Erlaubte Hostnamen kommen aus der Umgebung, damit die Vorschau funktioniert,
// ohne fremde Hosts fest in die Konfiguration zu schreiben.
const allowedHosts = (process.env.__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS ?? '')
  .split(',')
  .map((host) => host.trim())
  .filter(Boolean);

export default defineConfig({
  server: { allowedHosts },
  preview: { allowedHosts },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 900,
  },
});
