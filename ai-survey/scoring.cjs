const dimensions = {knowledge:'知识',ability:'能力',web_ability:'网页 AI 能力',agent_ability:'AI Agent 能力',literacy:'素养',transfer:'迁移挑战'};
function score(form, answers) {
  const scale = form?.scoring;
  if (!scale || scale.method !== 'dimension-percent-v1') return null;
  const totals = {};
  const items = {};
  for (const [dimension, rules] of Object.entries(scale.dimensions)) {
    if (!Object.hasOwn(dimensions,dimension) || !Array.isArray(rules) || !rules.length) continue;
    let sum=0, max=0, valid=true;
    for (const rule of rules) {
      const q = form.items.find(q=>q.id===rule.id);
      if (!q || !Array.isArray(q.options) || !Array.isArray(rule.points) || q.options.length!==rule.points.length || rule.points.some(p=>!Number.isFinite(p)||p<0)) {valid=false;break;}
      const p=rule.points[q.options.indexOf(answers[rule.id])];
      if (!Number.isFinite(p)) {valid=false;break;}
      items[rule.id]=p;
      sum+=p;
      max+=Math.max(...rule.points);
    }
    if(valid&&max) totals[dimension]=Math.round(1000*sum/max)/10;
  }
  return {totals,items};
}
function enrich(data) {
  const forms=new Map(data.forms.map(f=>[f.id,f.form]));
  return {...data,rows:data.rows.map(row=>({...row,score:score(forms.get(row.version),JSON.parse(row.answers))}))};
}
function cell(v) {
  const s=String(v??'');
  return '"'+(/^[\s]*[=+@-]|^[\t\r\n]/.test(s)?"'"+s:s).replaceAll('"','""')+'"';
}
function exportCsv(data, view, version) {
  const forms=data.forms.filter(f=>(view==='all'||view===f.phase)&&(version==='all'||version===String(f.id)));
  const keys=[...new Set(forms.flatMap(f=>f.form.items.map(q=>q.id)))].filter(k=>k!=='code');
  const metrics=[...new Set(forms.flatMap(f=>Object.values(f.form.scoring?.dimensions??{}).flatMap(r=>Array.isArray(r)?r.map(x=>x.id):[])))];
  const rows=[['阶段','学习编号','问卷版本','提交时间（UTC）',...keys,...metrics.map(k=>k+'_分'),...Object.values(dimensions).map(n=>n+'_百分分')]];
  for(const row of data.rows){
    const a=JSON.parse(row.answers);
    rows.push([row.phase,row.code,row.version,row.created,...keys.map(k=>Array.isArray(a[k])?a[k].join(' / '):a[k]),...metrics.map(k=>row.score?.items[k]),...Object.keys(dimensions).map(k=>row.score?.totals[k])]);
  }
  return '\ufeff'+rows.map(row=>row.map(cell).join(',')).join('\r\n');
}
module.exports={enrich,exportCsv};
