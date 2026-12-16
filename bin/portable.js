// Generate a double-clickable HTML edition from the same source as the local web app.
import { build } from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = new URL('../',import.meta.url);
const read = file => readFile(new URL(file,root),'utf8');
let page = await read('index.html');
for (const css of ['ui/style.css','ui/editor.css']) {
  const style = await read(css);
  page = page.replace('<link rel="stylesheet" href="./'+css+'">', () => '<style>'+style+'</style>');
}
const bundle = await build({absWorkingDir:fileURLToPath(root),entryPoints:['ui/app.js'],bundle:true,format:'iife',target:'es2022',minify:true,write:false});
const examples = Object.fromEntries(await Promise.all(['cantilever','cooling-water','support-movement','lox-feed','flex-intake','dry-fit-up'].map(async name =>
  [name, JSON.parse(await read('examples/'+name+'.json'))])));
function embedJson(id, value) {
  return '<script type="application/json" id="'+id+'">'+JSON.stringify(value).replaceAll('<','\\u003c')+'</script>\n';
}
const bench = JSON.parse(await read('examples/flex-intake-bench.json'));
const script = embedJson('bundled-examples',examples)+embedJson('bundled-bench',bench)+'<script>'+
  bundle.outputFiles[0].text.replace(/<\/script/gi,'<\\/script')+'</script>';
page = page.replace('<script type="module" src="./ui/app.js"></script>',()=>script)
  .replace('class="brand" href="./"','class="brand" href="#model-name"');
const target = new URL('../pipework.html',import.meta.url);
if (process.argv.includes('--check')) {
  if (await readFile(target,'utf8') !== page) throw new Error('Rebuild the offline edition with npm run portable.');
} else {
  await writeFile(target,page);
}
