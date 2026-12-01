/* ===== Compare: two archived runs side by side ===== */
st.cmp={a:null,b:null,da:null,db:null,runs:null};
const runKey=r=>r?r.t+'/'+r.id:'';
async function openCompare(){try{st.cmp.runs=await api('/api/runs');}catch(e){toast(e.message);st.cmp.runs={};}
  const mine=(st.cmp.runs[st.sel]||[]).slice().reverse();
  const keep=r=>r&&(st.cmp.runs[r.t]||[]).some(x=>x.id===r.id);
  if(st.cmp.forT!==st.sel||!keep(st.cmp.a)||!keep(st.cmp.b)){st.cmp.b=mine[0]?{t:st.sel,id:mine[0].id}:null;st.cmp.a=mine[1]?{t:st.sel,id:mine[1].id}:st.cmp.b;st.cmp.forT=st.sel;}
  await loadCmp();drawCompare();}
async function loadCmp(){const C=st.cmp;const get=async r=>r?api(`/api/run_detail?t=${encodeURIComponent(r.t)}&id=${encodeURIComponent(r.id)}`):null;
  try{[C.da,C.db]=await Promise.all([get(C.a),get(C.b)]);}catch(e){toast('Run: '+e.message);}}
function runLabel(r){return`${r.date} · ${r.verdict}${r.match===false?' ✗':''} · ${r.max_score==null?'–':fmtS(r.max_score)} · ${fmtN(r.sims)} sims · ${r.source}`;}
function flat(o,p='',out={}){if(o&&typeof o==='object'&&!Array.isArray(o)){for(const k in o)flat(o[k],p?p+'.'+k:k,out);}else out[p]=JSON.stringify(o);return out;}
function chartMulti(el,series){const W=640,Hh=250,L=52,R=16,Tp=18,B=40;el.innerHTML='';const all=series.flatMap(s=>s.prog);
  if(!all.length){el.innerHTML='<p class="empty">No progress lines in these runs.</p>';return;}
  const svg=S('svg',{viewBox:`0 0 ${W} ${Hh}`,role:'img','aria-label':'Highest −log10(p) of both runs'},el);
  const xmax=Math.max(...all.map(p=>p.sims)),fin=all.filter(p=>!p.inf&&p.score!=null).map(p=>p.score),hasInf=all.some(p=>p.inf);
  const ytop=Math.max(8,...fin.map(v=>v*1.15)),ymax=hasInf?ytop*1.12:ytop;
  const X=v=>L+(W-L-R)*v/xmax,Y=v=>Hh-B-(Hh-B-Tp)*Math.min(v,ymax)/ymax,step=ytop>40?20:ytop>16?5:ytop>8?2:1;
  for(let v=0;v<=ytop;v+=step){S('line',{x1:L,x2:W-R,y1:Y(v),y2:Y(v),style:'stroke:var(--line)'},svg);txt(svg,L-8,Y(v)+4,v,{anchor:'end',size:12,c:'--muted'});}
  if(hasInf)txt(svg,L-8,Y(ymax)+4,'inf',{anchor:'end',size:12,c:'--muted'});
  S('line',{x1:L,x2:W-R,y1:Y(5),y2:Y(5),style:'stroke:var(--red);stroke-width:1.5;stroke-dasharray:6 4'},svg);txt(svg,W-R-4,Y(5)-6,'threshold 5',{anchor:'end',size:12,c:'--red',w:600});
  const mag=10**Math.floor(Math.log10(xmax/5)),xs=[1,2,2.5,5,10].map(f=>f*mag).find(s=>xmax/s<=6);
  for(let v=0;v<=xmax+1e-9;v+=xs)txt(svg,X(v),Hh-B+18,v>=1e6?+(v/1e6).toFixed(2)+' M':v>=1e3?+(v/1e3).toFixed(1)+' k':v,{anchor:'middle',size:12,c:'--muted'});
  txt(svg,(L+W-R)/2,Hh-6,'simulations',{anchor:'middle',size:12,c:'--muted'});S('line',{x1:L,x2:W-R,y1:Hh-B,y2:Hh-B,style:'stroke:var(--ink2)'},svg);
  series.forEach((s,k)=>{const pr=s.prog.filter(p=>p.score!=null||p.inf);const pts=pr.map(p=>[X(p.sims),Y(p.inf?ymax:p.score)]);
    S('polyline',{points:pts.map(p=>p.join(',')).join(' '),style:`fill:none;stroke:var(${s.c});stroke-width:2.2${k?';stroke-dasharray:7 4':''}`},svg);
    pr.forEach((p,i)=>S(k?'rect':'circle',k?{x:pts[i][0]-4,y:pts[i][1]-4,width:8,height:8,style:`fill:var(${s.c})`,'data-tip':`${s.name}: ${fmtN(p.sims)} sims · ${p.inf?'inf':p.score.toFixed(3)} · ${p.probe}`}:{cx:pts[i][0],cy:pts[i][1],r:4.5,style:`fill:var(${s.c})`,'data-tip':`${s.name}: ${fmtN(p.sims)} sims · ${p.inf?'inf':p.score.toFixed(3)} · ${p.probe}`},svg));});}
function drawCompare(){const t=T(),C=st.cmp,R=C.runs||{};
  const opts=sel=>Object.entries(R).filter(([k,v])=>v.length).map(([k,v])=>`<optgroup label="${esc(k)}">${v.slice().reverse().map(r=>`<option value="${esc(k+'/'+r.id)}"${runKey(sel)===k+'/'+r.id?' selected':''}>${esc(runLabel(r))}</option>`).join('')}</optgroup>`).join('');
  const n=(R[t.name]||[]).length;
  $('#view').innerHTML=`<div class="thead"><h2>Compare runs</h2></div><p class="note-line">Every run is archived in <code>results/&lt;target&gt;/runs/</code> with its config and netlist. Pick any two, from the same target (before and after a change) or from two targets (a check and its negative control).</p>
    <div class="cmp-pick"><label><span><span class="sw a"></span>Run A</span><select id="cmpA">${opts(C.a)}</select></label><button class="btn" id="cmpSwap" type="button" aria-label="swap A and B">⇄</button><label><span><span class="sw b"></span>Run B</span><select id="cmpB">${opts(C.b)}</select></label></div>
    ${n<2?`<div class="note">${esc(t.name)} has ${n} archived run${n===1?'':'s'}. Run it again after a change to compare before and after, or pick a run of another target.</div>`:''}
    <div id="cmpBody"></div>`;
  const pick=async(which,v)=>{const [tt,id]=v.split('/');C[which]={t:tt,id};await loadCmp();drawCompare();};
  $('#cmpA').onchange=e=>pick('a',e.target.value);$('#cmpB').onchange=e=>pick('b',e.target.value);
  $('#cmpSwap').onclick=async()=>{[C.a,C.b]=[C.b,C.a];[C.da,C.db]=[C.db,C.da];drawCompare();};
  const A=C.da,B=C.db,body=$('#cmpBody');if(!A||!B){body.innerHTML='<p class="empty">No archived runs yet. Run a target first.</p>';return;}
  const sa=A.summary,sb=B.summary,ia=A.info,ib=B.info;
  const num=(x,y,fmt,better)=>{const d=(typeof x==='number'&&typeof y==='number')?y-x:null;return[fmt(x),fmt(y),d==null||d===0?'':`<span class="delta ${better&&((better>0)===(d>0))?'up':'dn'}">${d>0?'+':'−'}${fmt(Math.abs(d))}</span>`];};
  const rows=[['Target',ia.target,ib.target,''],['Date',ia.date,ib.date,''],['Started from',ia.source,ib.source,''],
    ['Verdict',`${sa.verdict} (expected ${sa.expect})`,`${sb.verdict} (expected ${sb.expect})`,sa.verdict===sb.verdict?'same':'<b>changed</b>'],
    ['Highest −log10(p)',...num(sa.max_score==='inf'?Infinity:sa.max_score,sb.max_score==='inf'?Infinity:sb.max_score,v=>v===Infinity?'inf':fmtS(v))],
    ['Leaking probing sets',...num(sa.leaking_sets,sb.leaking_sets,v=>fmtN(v))],['Probing sets',...num(sa.total_sets,sb.total_sets,v=>fmtN(v))],
    ['Probes per set',sa.size?`${sa.size.min} to ${sa.size.max} (avg ${sa.size.avg.toFixed(1)})`:'–',sb.size?`${sb.size.min} to ${sb.size.max} (avg ${sb.size.avg.toFixed(1)})`:'–',''],
    ['Simulations',...num(sa.sims,sb.sims,v=>fmtN(v))],['PROLEAD minimum',...num(sa.required,sb.required,v=>fmtN(v))],
    ['Elapsed',...num(sa.elapsed,sb.elapsed,v=>fmtT(v))],['Peak memory',...num(sa.mem_mb,sb.mem_mb,v=>fmtM(v))],['Notion',sa.notion||'–',sb.notion||'–',''],
    ['Netlist',`<code>${esc(ia.netlist_sha||'–')}</code>`,`<code>${esc(ib.netlist_sha||'–')}</code>`,ia.netlist_sha===ib.netlist_sha?'same':'<b>different</b>'],
    ['Config',`<code>${esc(ia.config_sha||'–')}</code>`,`<code>${esc(ib.config_sha||'–')}</code>`,ia.config_sha===ib.config_sha?'same':'<b>different</b>']];
  let h=`<div class="tablewrap"><table class="cmp"><tr><th></th><th><span class="sw a"></span>A</th><th><span class="sw b"></span>B</th><th>Change</th></tr>${rows.map(r=>`<tr><th>${r[0]}</th><td>${r[1]}</td><td>${r[2]}</td><td>${r[3]}</td></tr>`).join('')}</table></div>
    <div class="chartbox"><div id="cmpChart"></div><div class="cap"><span class="sw a"></span>A solid, <span class="sw b"></span>B dashed: highest −log10(p) after each step.</div></div>`;
  /* config diff */
  const fa=flat(A.config||{}),fb=flat(B.config||{});const keys=[...new Set([...Object.keys(fa),...Object.keys(fb)])].sort().filter(k=>fa[k]!==fb[k]);
  h+=`<h3>Config differences</h3>`+(keys.length?`<div class="tablewrap"><table><tr><th>Setting</th><th>A</th><th>B</th></tr>${keys.map(k=>`<tr><td class="mono">${esc(k)}</td><td class="mono">${esc(fa[k]??'(not set)')}</td><td class="mono">${esc(fb[k]??'(not set)')}</td></tr>`).join('')}</table></div>`:'<p class="meta">Same config.</p>');
  /* netlist cells */
  const ty=[...new Set([...Object.keys(A.cells),...Object.keys(B.cells)])].sort();const tot=c=>Object.values(c).reduce((x,y)=>x+y,0);
  h+=`<h3>Netlist cells</h3>${ia.netlist_sha===ib.netlist_sha?'<p class="meta">Same netlist.</p>':''}<div class="tablewrap"><table><tr><th>Cell</th><th class="n">A</th><th class="n">B</th><th class="n">Change</th></tr>${ty.map(k=>{const a=A.cells[k]||0,b=B.cells[k]||0;return`<tr><td class="mono">${esc(k)}</td><td class="n">${a}</td><td class="n">${b}</td><td class="n">${b-a?(b>a?'+':'−')+Math.abs(b-a):''}</td></tr>`}).join('')}<tr><th>Total</th><td class="n">${tot(A.cells)}</td><td class="n">${tot(B.cells)}</td><td class="n">${tot(B.cells)-tot(A.cells)||''}</td></tr></table></div>`;
  /* probing sets */
  const key=p=>(p.probes||[]).join(', '),sc=p=>p['-log10(p)']==='inf'?Infinity:+p['-log10(p)'];const m={};
  (sa.top_sets||[]).forEach(p=>{(m[key(p)]=m[key(p)]||{}).a=sc(p);});(sb.top_sets||[]).forEach(p=>{(m[key(p)]=m[key(p)]||{}).b=sc(p);});
  const ent=Object.entries(m).sort((x,y)=>Math.max(y[1].a??-1,y[1].b??-1)-Math.max(x[1].a??-1,x[1].b??-1));
  const cell=v=>v==null?'<span class="unset">not listed</span>':`<span class="${v>=5?'badc':''}">${v===Infinity?'inf':v.toFixed(2)}</span>`;
  h+=`<h3>Highest-scoring probing sets</h3><p class="meta">PROLEAD lists only its top entries per run (<code>number_of_entries_in_report</code>), so "not listed" means below that list, not zero.</p>
    <div class="tablewrap"><table><tr><th>Probe</th><th class="n">A</th><th class="n">B</th></tr>${ent.map(([k,v])=>`<tr><td class="mono">${esc(k)}</td><td class="n">${cell(v.a)}</td><td class="n">${cell(v.b)}</td></tr>`).join('')}</table></div>`;
  body.innerHTML=h;
  chartMulti($('#cmpChart'),[{name:'A',prog:sa.progress||[],c:'--s1'},{name:'B',prog:sb.progress||[],c:'--s2'}]);}
