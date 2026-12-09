/** @type {import('next').NextConfig} */
import { readFileSync, existsSync } from 'node:fs';
const basePath = process.env.NEXT_PUBLIC_BASE_PATH || '';
const buildId = existsSync('.env.build.local') ? readFileSync('.env.build.local', 'utf8').split('=')[1].trim() : String(Date.now());
export default {
  output: 'export',
  basePath,
  trailingSlash: true,
  images: { unoptimized: true },
  env: { NEXT_PUBLIC_BUILD_ID: buildId },
};
