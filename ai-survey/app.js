const app = document.querySelector('#app');
const phase = new URLSearchParams(location.search).get('phase') || 'pre';
let password = '';
let forms = [];
const phases = { pre: '前测', post: '后测' };

function el(tag, text, props = {}) {
  const node = Object.assign(document.createElement(tag), props);
  if (text) node.textContent = text;
  return node;
}

async function request(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { ...(password ? { Authorization: 'Bearer ' + password } : {}),
      ...(options.body ? { 'Content-Type': 'application/json' } : {}) },
  });
  if (!response.ok) {
    const data = await response.json();
    throw new Error(data.error);
  }
  return response;
}

function status() {
  const node = el('p');
  node.setAttribute('role', 'status');
  return node;
}

function header(title, intro) {
  const node = el('header');
  node.append(el('h1', title), el('p', intro, { className: 'muted' }));
  return node;
}

function drawPracticeMatrix(items) {
  const block = el('fieldset');
  block.append(el('legend', '17．在本轮三周的集中实践中，以下三项任务你亲手做到了哪一步？'));
  for (const q of items.filter(item => item.id.startsWith('practice_'))) {
    const [label, control] = select(q.label, [['', '请选择'], ...q.options.map(option => [option, option])]);
    control.name = q.id;
    control.required = true;
    const row = el('p');
    row.append(label);
    block.append(row);
  }
  return block;
}

function drawQuestion(q) {
  const field = el('fieldset');
  if (q.type === 'code' || q.type === 'text') {
    field.append(el('legend', q.label));
    const input = q.type === 'code' ? el('input', '', { type: 'text', maxLength: 40, autocomplete: 'off' })
      : el('textarea', '', { maxLength: 1800 });
    input.name = q.id;
    input.required = q.id !== 'recent';
    input.setAttribute('aria-label', q.label);
    field.append(input);
  } else {
    field.append(el('legend', q.label));
    for (const option of q.options) {
      const label = el('label', '', { className: 'choice' });
      const type = q.type === 'single' ? 'radio' : 'checkbox';
      label.append(el('input', '', { type, name: q.id, value: option, required: q.type === 'single' }), option);
      field.append(label);
    }
    if (q.type === 'multi') {
      field.addEventListener('change', event => {
        if (!event.target.checked) return;
        const excluded = q.exclusiveOptions || ['未使用', '没用过'];
        for (const input of field.querySelectorAll('input')) {
          if (input !== event.target && (excluded.includes(input.value) || excluded.includes(event.target.value))) input.checked = false;
        }
        if (q.maxSelections && field.querySelectorAll('input:checked').length > q.maxSelections) {
          event.target.checked = false;
          field.querySelector('output').textContent = '此题最多选 ' + q.maxSelections + ' 项。';
        } else if (q.maxSelections) {
          field.querySelector('output').textContent = '';
        }
      });
      if (q.maxSelections) {
        const message = el('output');
        message.setAttribute('aria-live', 'polite');
        field.append(message);
      }
    }
  }
  return field;
}

async function student() {
  const response = await request('/api/form?phase=' + encodeURIComponent(phase));
  const { version, form } = await response.json();
  document.title = form.title;
  const survey = el('form');
  const msg = status();
  const button = el('button', '提交问卷', { type: 'submit' });
  const sections = { code: '使用经历', k_source: '知识判断', reading: '能力自评', web_reading: '网页对话式 AI 能力', agent_reading: 'AI Agent 能力', web_frequency: '网页对话式 AI 使用经历', agent_frequency: 'AI Agent 使用经历', l_verify: '素养判断', case_lit: '开放题', transfer_challenge: '新情境判断' };
  for (const q of form.items) {
    if (q.id === 'practice_survey') survey.append(el('h2','三周集中实践与课程反馈'), drawPracticeMatrix(form.items));
    if (q.id.startsWith('practice_')) continue;
    if (sections[q.id]) survey.append(el('h2', sections[q.id]));
    survey.append(drawQuestion(q));
  }
  survey.append(button, msg);
  app.replaceChildren(header(form.title, form.intro), survey);
  survey.addEventListener('submit', async event => {
    event.preventDefault();
    const data = new FormData(survey);
    const answers = Object.fromEntries(form.items.map(q => [q.id, q.type === 'multi' ? data.getAll(q.id) : data.get(q.id)]));
    if (form.items.some(q => q.type === 'multi' && !answers[q.id].length)) {
      msg.textContent = '请完成所有多选题。';
      return;
    }
    button.disabled = true;
    msg.textContent = '';
    try {
      await request('/api/submit?phase=' + encodeURIComponent(phase), {
        method: 'POST', body: JSON.stringify({ version, answers }),
      });
      app.replaceChildren(header('问卷已提交', phase === 'post' ? '已记录你的课程后测与反馈。' : '请保留学习编号，后测使用同一个编号。'));
    } catch (error) {
      msg.textContent = error.message;
      button.disabled = false;
    }
  });
}

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  el('a', '', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

function select(label, options) {
  const wrapper = el('label', label);
  const control = el('select', '', { ariaLabel: label });
  for (const [value, name] of options) control.append(el('option', name, { value }));
  wrapper.append(control);
  return [wrapper, control];
}

async function dashboard(data) {
  forms = data.forms;
  const [filterLabel, filter] = select('阶段', [['all','全部'],['pre','前测'],['post','后测']]);
  const [versionLabel, version] = select('版本', [['all','全部'], ...forms.map(f => [f.id, phases[f.phase] + ' v' + f.id])]);
  const [importLabel, importPhase] = select('导入到', [['pre','前测'],['post','后测']]);
  const file = el('input', '', { type: 'file', accept: '.json,application/json', ariaLabel: '问卷 JSON 文件' });
  const count = el('p');
  const list = el('div');
  const msg = status();
  const query = () => '?view=' + filter.value + '&version=' + version.value;

  async function loadRows(initial) {
    const result = initial || await (await request('/api/teacher/data' + query())).json();
    count.textContent = '当前筛选共 ' + result.rows.length + ' 份答卷';
    list.replaceChildren();
    const names = {knowledge:'知识',ability:'能力',web_ability:'网页 AI 能力',agent_ability:'AI Agent 能力',literacy:'素养',transfer:'迁移挑战'};
    const summary = Object.entries(names).map(([key,name]) => {
      const values = result.rows.map(row=>row.score?.totals[key]).filter(Number.isFinite);
      return name + ' ' + (values.length ? (values.reduce((a,b)=>a+b,0)/values.length).toFixed(1)+'/100（'+values.length+'份）' : '暂无可计分答卷');
    });
    list.append(el('p',summary.join('　'),{className:'muted'}));
    for (const row of result.rows) {
      const detail = el('details');
      detail.append(el('summary', row.code + ' · ' + phases[row.phase] + ' v' + row.version + ' · ' + new Date(row.created).toLocaleString('zh-CN')));
      const dl = el('dl');
      const answers = JSON.parse(row.answers);
      for (const q of forms.find(f => f.id === row.version).form.items) {
        if (q.id === 'code') continue;
        dl.append(el('dt', q.label), el('dd', Array.isArray(answers[q.id]) ? answers[q.id].join('、') : answers[q.id] || '—'));
      }
      const totals = Object.entries(row.score?.totals || {}).map(([key,v])=>names[key]+' '+v+'/100');
      detail.append(el('p',totals.length?totals.join('　'):'该版本未配置计分'),dl);
      list.append(detail);
    }
  }

  function action(title, run) {
    const b = el('button', title, { type: 'button' });
    b.onclick = async () => {
      b.disabled = true;
      msg.textContent = '';
      try { await run(); } catch (error) { msg.textContent = error.message; }
      finally { b.disabled = false; }
    };
    return b;
  }

  const tools = el('section');
  const toolbar = el('div', '', { className: 'toolbar' });
  toolbar.append(filterLabel, versionLabel,
    action('刷新结果', () => loadRows()),
    action('导出 CSV', async () => download(await (await request('/api/teacher/export' + query())).blob(), 'ai-survey-responses.csv')));
  for (const control of [filter, version]) control.onchange = () => loadRows().catch(error => { msg.textContent = error.message; });
  tools.append(toolbar, count, list);
  const update = el('section');
  update.append(el('h2','管理问卷'), el('p','导入后立即启用新版本，历史答卷保留原题目。前后测同一题请沿用同一题目 ID。'), importLabel, file,
    action('下载问卷 JSON', () => {
      const selected = forms.find(f => f.phase === importPhase.value) || forms.find(f => f.phase === 'pre');
      download(new Blob([JSON.stringify(selected.form, null, 2)], { type: 'application/json' }), importPhase.value + '-survey.json');
    }),
    action('导入并启用', async () => {
      if (!file.files[0]) throw new Error('请先选择 JSON 文件。');
      const source = await file.files[0].text();
      if (!window.confirm('启用此版本作为' + phases[importPhase.value] + '问卷？')) return;
      await request('/api/teacher/import?phase=' + importPhase.value, { method: 'POST', body: source });
      await dashboard(await (await request('/api/teacher/data')).json());
    }));
  const links = el('p');
  links.append(el('a','前测学生入口',{href:'/'}), '　', el('a','后测学生入口',{href:'/?phase=post'}));
  app.replaceChildren(header('教师端', '按阶段和问卷版本查看学生答卷。'), links, tools, update, msg,
    action('退出教师端', () => { password = ''; teacher(); }));
  await loadRows(data);
}

function teacher() {
  const form = el('form');
  const input = el('input', '', { type: 'password', required: true, autocomplete: 'current-password' });
  const label = el('label', '教师口令');
  label.append(input);
  const msg = status();
  form.append(label, el('button', '登录', { type: 'submit' }), msg);
  app.replaceChildren(header('教师端登录', '文化地理学 · AI 学情调查'), form);
  form.onsubmit = async event => {
    event.preventDefault();
    password = input.value;
    try { await dashboard(await (await request('/api/teacher/data')).json()); }
    catch (error) { password = ''; msg.textContent = error.message; }
  };
}
if (location.pathname === '/teacher') teacher();
else student().catch(error => app.replaceChildren(header('暂时无法打开问卷', error.message)));

