// Stamps a build id into the service worker and version.json so phones pick up new versions quickly
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const id = process.env.BUILD_ID || String(Date.now());
mkdirSync('public', { recursive: true });
writeFileSync('public/version.json', JSON.stringify({ build: id }));
const sw = readFileSync('sw.template.js', 'utf8').replace(/const VERSION = '[^']*';/, `const VERSION = '${id}';`);
writeFileSync('public/sw.js', sw);
writeFileSync('.env.build.local', `NEXT_PUBLIC_BUILD_ID=${id}\n`);
console.log('build id', id);
