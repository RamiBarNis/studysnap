import {build} from 'esbuild';
import {mkdir,copyFile,cp,readFile,writeFile,rm} from 'node:fs/promises';
// Publish only application assets; never personal scans, uploads, or credentials.
await rm('dist', {recursive:true,force:true});
await mkdir('dist/docs',{recursive:true});
for (const dir of ['css','js']) await cp(dir,`dist/${dir}`,{recursive:true});
await mkdir('dist/assets',{recursive:true});
for (const file of ['forest.png','wild-forest.jpg','heart.png','studybrain-glass.webp','landing-tasks.jpg','landing-focus.jpg','landing-hours.jpg','icon-180.png','icon-192.png','icon-512.png']) await copyFile(`assets/${file}`,`dist/assets/${file}`);
await copyFile('privacy.html','dist/privacy.html');
await copyFile('manifest.webmanifest','dist/manifest.webmanifest');
await copyFile('docs/google-signin.md','dist/docs/google-signin.md');
let html=await readFile('index.html','utf8');
html=html.replace('<html ', '<html data-hosting="static" ');
await build({entryPoints:['src/sync.mjs'], bundle:true, format:'esm', outfile:'dist/js/sync.js'});
await build({entryPoints:['src/pdf-scanner.mjs'], bundle:true, format:'esm', minify:true, outfile:'dist/js/pdf-scanner.js'});
await copyFile('node_modules/pdfjs-dist/build/pdf.worker.min.mjs','dist/js/pdf.worker.min.mjs');
await writeFile('dist/index.html',html);

await copyFile('dist/js/sync.js','js/sync.js');
await copyFile('dist/js/pdf-scanner.js','js/pdf-scanner.js');
await copyFile('dist/js/pdf.worker.min.mjs','js/pdf.worker.min.mjs');
