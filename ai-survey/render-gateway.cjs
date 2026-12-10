const http = require('node:http');
const upstream = 'https://cultural-geography-ai-survey.chirpyflair.chatgpt.site';
const routes = new Map([
  ['/', 'GET'], ['/teacher', 'GET'], ['/app.js', 'GET'], ['/style.css', 'GET'],
  ['/api/form', 'GET'], ['/api/submit', 'POST'], ['/api/teacher/data', 'GET'],
  ['/api/teacher/export', 'GET'], ['/api/teacher/import', 'POST'],
]);
function reply(res, status, error) {
  res.writeHead(status, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
  res.end(JSON.stringify({error}));
}
http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (routes.get(url.pathname) !== req.method) return reply(res,404,'页面不存在');
    const headers = {};
    if (url.pathname.startsWith('/api/teacher/') && req.headers.authorization) {
      headers.authorization = req.headers.authorization;
    }
    const chunks = [];
    let length = 0;
    if (req.method === 'POST') {
      headers['content-type'] = 'application/json';
      for await (const chunk of req) {
        length += chunk.length;
        if (length > 128000) return reply(res,413,'提交内容过长');
        chunks.push(chunk);
      }
    }
    const target = new URL(upstream);
    target.pathname = url.pathname;
    target.search = url.search;
    const answer = await fetch(target, {
      method:req.method, headers, body:req.method === 'POST' ? Buffer.concat(chunks) : undefined,
      redirect:'error', signal:AbortSignal.timeout(20000),
    });
    const output = {};
    for (const key of ['content-type','content-disposition','content-security-policy','x-content-type-options','referrer-policy']) {
      if (answer.headers.has(key)) output[key] = answer.headers.get(key);
    }
    const data = Buffer.from(await answer.arrayBuffer());
    res.writeHead(answer.status,{...output,'Cache-Control':'no-store'});
    res.end(data);
  } catch {
    reply(res,502,'问卷服务暂时无法连接，请稍后重试');
  }
}).listen(Number(process.env.PORT || 3011),'0.0.0.0');
