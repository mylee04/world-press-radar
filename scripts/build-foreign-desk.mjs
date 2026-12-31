// Run with Bun from the application root. No account or API connection is needed for the local viewer.
import { build } from 'bun';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

const output = resolve(process.argv[2] || 'exports/foreign-desk.html');
if (!output.endsWith('.html')) throw new Error('Expected an HTML output path');
const result = await build({
  entrypoints: ['./components/foreign-offline.tsx'],
  minify: true,
  target: 'browser',
  format: 'iife',
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
});
const entry = result.outputs.find(asset => asset.kind === 'entry-point' && asset.path.endsWith('.js'));
const styles = result.outputs.filter(asset => asset.path.endsWith('.css'));
if (!result.success || !entry || result.outputs.length !== styles.length + 1) {
  throw new Error(result.logs.join('\n') || 'Unexpected offline viewer assets');
}
const code = await entry.text();
const css = (await Promise.all([
  readFile('app/monitor/monitor.css', 'utf8'),
  ...styles.map(asset => asset.text()),
])).join('\n');
const licenses = await Promise.all(['react','react-dom','scheduler'].map(
  name => readFile('node_modules/' + name + '/LICENSE', 'utf8')
));
const html = `<!doctype html><html lang="ko"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>외신 검수실 | World Press Radar</title>
<style>:root{--ink:#192b46;--accent:#1555b5;--accent-dark:#0b3e90;--muted:#54627a;--line:#d6deea;--shade:#f4f7fb}
body{margin:0 auto;width:min(1180px,calc(100% - 28px));font:16px/1.6 system-ui,sans-serif;background:white}button,input,select,textarea{font:inherit}
${css}</style></head>
<body><main id="desk"></main><script>${code.replace(/<\/script/gi,'<\\/script')}</script>
<!-- ${[...new Set(licenses)].join('\n').replaceAll('--','- -')} --></body></html>`;
await mkdir(dirname(output), {recursive:true});
await writeFile(output, html);
console.log(output);
