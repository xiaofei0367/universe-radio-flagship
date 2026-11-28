import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startRadioServer } from './server/app.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isProd = process.env.NODE_ENV === 'production';
const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || '0.0.0.0';

startRadioServer({
  port,
  host,
  isProd,
  distDir: path.join(__dirname, 'dist'),
}).then(({ url }) => {
  console.log(`Winamp Global Radio listening on ${url} (port ${port})`);
});
