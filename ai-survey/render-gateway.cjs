const http = require('node:http');
const fs = require('node:fs');
const {enrich,exportCsv} = require('./scoring.cjs');
const app = fs.readFileSync(require('node:path').join(__dirname,'app.js'));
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
    if(url.pathname==='/app.js'){
      res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8','Cache-Control':'no-store'});
      return res.end(app);
    }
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
    if (url.pathname === '/api/submit' && url.searchParams.get('phase') === 'post') {
      let payload;
      try {
        payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        return reply(res,400,'提交格式无效');
      }
      const helpful = payload?.answers?.feedback_helpful;
      const priorities = payload?.answers?.feedback_priorities;
      const exclusive = ['我未实际使用 AI 智能体', '我使用过，但暂未感到有帮助'];
      if ((Array.isArray(helpful) && (helpful.length > 2 ||
          (helpful.length > 1 && helpful.some(value => exclusive.includes(value))))) ||
          (Array.isArray(priorities) && priorities.length > 2)) {
        return reply(res,400,'第 18 题和第 20 题最多选两项，第 18 题最后两项需单独选择。');
      }
    }
    const target = new URL(upstream);
    target.pathname = url.pathname==='/api/teacher/export' ? '/api/teacher/data' : url.pathname;
    target.search = url.search;
    const answer = await fetch(target, {
      method:req.method, headers, body:req.method === 'POST' ? Buffer.concat(chunks) : undefined,
      redirect:'error', signal:AbortSignal.timeout(20000),
    });
    if(answer.ok && ['/api/teacher/data','/api/teacher/export'].includes(url.pathname)){
      const data=enrich(await answer.json());
      const csv=url.pathname.endsWith('/export');
      const output=csv?exportCsv(data,url.searchParams.get('view')||'all',url.searchParams.get('version')||'all'):JSON.stringify(data);
      res.writeHead(200,{'Cache-Control':'no-store','Content-Type':csv?'text/csv; charset=utf-8':'application/json; charset=utf-8',...(csv?{'Content-Disposition':'attachment; filename="ai-survey-scored.csv"'}:{})});
      return res.end(output);
    }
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
