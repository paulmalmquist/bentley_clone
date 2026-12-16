import http from 'node:http';
import { readFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const mime = { html:'text/html', js:'text/javascript', css:'text/css', json:'application/json' };
const port = Number(process.env.PORT ?? 8080);
const server = http.createServer(async (req, res) => {
  try {
    const path = new URL(req.url, 'http://localhost').pathname;
    const file = path === '/' ? 'index.html' : path.slice(1);
    if (!['GET','HEAD'].includes(req.method) || !/^(index\.html|(ui|core)\/[\w-]+\.(js|css)|examples\/[\w-]+\.json)$/.test(file)) {
      res.writeHead(404).end('Resource unavailable'); return;
    }
    const data = await readFile(new URL(file, root));
    res.writeHead(200, {'Content-Type': mime[file.split('.').pop()]+'; charset=utf-8','Cache-Control':'no-cache','X-Content-Type-Options':'nosniff'});
    res.end(req.method === 'HEAD' ? undefined : data);
  } catch { res.writeHead(404).end('Resource unavailable'); }
});
server.on('error', e => { console.error('Could not start Pipework. '+e.message); process.exitCode=1; });
server.listen(port,'127.0.0.1',()=>console.log('Pipework is running at http://127.0.0.1:'+server.address().port));
