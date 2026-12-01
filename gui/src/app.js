/* ===== PROLEAD GUI ===== */
function txt(svg,x,y,s,o={}){return S("text",{x,y,class:"svgtext","font-size":o.size||13,"text-anchor":o.anchor||"start",style:`fill:var(${o.c||"--ink"})`+(o.w?";font-weight:"+o.w:"")},svg,s)}
const st={targets:[],sel:store.get('sel')||null,tab:store.get('tab')||'run',runner:{current:null,phase:null,queue:[]},
  machine:{},schema:null,cfg:null,cfgOrig:null,cfgFor:null,ports:null,portsFor:null,cfgMode:'basic',
  live:{},result:null,resultFor:null,trace:null,pending:null};
const api=async(path,body)=>{const r=await fetch(path,body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const j=await r.json();if(!r.ok)throw new Error(j.error||r.statusText);return j;};
const T=()=>st.targets.find(t=>t.name===st.sel);
const fmtN=n=>n==null?'–':Number(n).toLocaleString('en-US');
const fmtS=s=>s==null?'–':s==='inf'?'inf':Number(s).toFixed(2);
const fmtT=s=>s==null?'–':s<60?s+' s':s<3600?Math.floor(s/60)+' min '+(s%60)+' s':Math.floor(s/3600)+' h '+Math.floor(s%3600/60)+' min';
const fmtM=mb=>mb==null?'–':mb<1024?mb+' MB':(mb/1024).toFixed(1)+' GB';
const dirty=()=>st.cfg&&JSON.stringify(st.cfg)!==JSON.stringify(st.cfgOrig);
const live=t=>st.live[t]||(st.live[t]={prog:[],size:null,log:[]});

/* ----- boot ----- */
async function refresh(){const s=await api('/api/state');st.targets=s.targets;st.runner=s.runner;st.machine=s.machine;
  if(!st.sel||!T())st.sel=st.targets[0]&&st.targets[0].name;drawSide();drawMach();}
async function boot(){await refresh();try{st.schema=await api('/api/schema')}catch(e){st.schema=null}
  drawTabs();await show();
  const es=new EventSource('/api/events');
  es.addEventListener('state',e=>{st.runner=JSON.parse(e.data);drawSide();if(st.tab==='run'||st.tab==='signoff')drawView();else if(st.tab==='waves'&&$('#wvStat'))drawWavesStatus();});
  es.addEventListener('waves',async e=>{const d=JSON.parse(e.data);toast(`${d.t}: ${d.files} waveform files recorded`);if(st.tab==='waves'&&d.t===st.sel){st.wv.vcd={};st.wv.idx=0;await openWaves();}});
  es.addEventListener('progress',e=>{const d=JSON.parse(e.data);live(d.t).prog.push(d);if(d.t===st.sel&&st.tab==='run')drawRunLive();});
  es.addEventListener('size',e=>{const d=JSON.parse(e.data);live(d.t).size=d;if(d.t===st.sel&&st.tab==='run')drawRunLive();});
  es.addEventListener('log',e=>{const d=JSON.parse(e.data);const L=live(d.t).log;L.push(d.line);if(L.length>400)L.splice(0,L.length-400);if(d.t===st.sel&&st.tab==='run')drawLog();});
  es.addEventListener('done',async e=>{const d=JSON.parse(e.data);const s=d.summary;
    toast(`${d.t}: ${s?s.verdict:'no result'}${s&&s.expect?(s.match?' (as expected)':' (expected '+s.expect+')'):''}`);
    await refresh();if(d.t===st.sel){st.resultFor=null;st.graphFor=null;}if(st.tab==='schem'&&d.t===st.sel)await openSchem();else if(st.tab==='compare')await openCompare();else if(st.tab!=='waves')drawView();});
  es.onerror=()=>{if(st.quit){es.close();return;}$('#mach').textContent='Lost connection to the server. Is it still running? Start it with prolead-gui.';};}

function drawMach(){const m=st.machine;$('#mach').innerHTML=`${esc(m.cpu||'')} · ${m.cores} threads · ${m.ram_gb} GB RAM<br>${esc(m.prolead||'')} · <span class="mono">${esc(m.lab||'')}</span>`;}

/* ----- sidebar ----- */
function status(t){if(st.runner.current===t.name)return'd-run';if(!t.last)return'';return t.last.match?'d-ok':'d-bad';}
function drawSide(){const L=$('#tlist');L.innerHTML='';
  st.targets.forEach(t=>{const b=H('button',{class:'titem'+(t.name===st.sel?' sel':''),type:'button',role:'listitem'},L);
    const s=status(t),q=st.runner.queue.includes(t.name);
    b.innerHTML=`<span class="dot ${s}"></span><span class="nm">${esc(t.name)}</span><span>${t.last?`<span class="chip ${t.last.match?'c-ok':'c-bad'}">${esc(t.last.verdict)}</span>`:q?'<span class="chip">queued</span>':''}</span><span class="sub">${esc(t.note||t.top)}</span>`;
    b.title=`${t.name}: expected ${t.expect}`;b.onclick=()=>select(t.name);});
  const tops=[...new Set(st.targets.map(t=>t.top))];$('#topList').innerHTML=tops.map(x=>`<option value="${esc(x)}">`).join('');
  $('#ntCopy').innerHTML='<option value="">(new empty config)</option>'+st.targets.map(t=>`<option>${esc(t.name)}</option>`).join('');
  $('#stopBtn').disabled=!st.runner.current&&!st.runner.queue.length;}
async function select(n){if(n===st.sel)return;if(dirty()){st.pending=n;st.tab='config';drawTabs();drawView();return;}
  st.sel=n;store.set('sel',n);st.trace=null;st.schem.net='';st.schem.probe=null;st.schem.ext=[];st.schem.expand=new Set();st.schem.sel=null;drawSide();await show();}

/* ----- tabs ----- */
const TABS=[['run','Run'],['config','Config'],['results','Results'],['compare','Compare'],['schem','Schematic'],['waves','Waveforms'],['signoff','Sign-off']];
function drawTabs(){const el=$('#tabs');el.innerHTML='';TABS.forEach(([id,l])=>{const b=H('button',{type:'button',role:'tab','aria-selected':String(st.tab===id),class:st.tab===id?'on':''},el,l);
  b.onclick=async()=>{st.tab=id;store.set('tab',id);drawTabs();await show();};});}
async function show(){const t=T();if(!t){$('#view').innerHTML='<p class="empty">No targets in targets.json.</p>';return;}
  if(st.tab==='schem'){await openSchem();return;}
  if(st.tab==='compare'){await openCompare();return;}
  if(st.tab==='waves'){await openWaves();return;}
  try{
    if(st.tab==='config'&&st.cfgFor!==st.sel){const c=await api('/api/config?t='+st.sel);st.cfg=c;st.cfgOrig=JSON.parse(JSON.stringify(c));st.cfgFor=st.sel;}
    if((st.tab==='config')&&st.portsFor!==t.top){st.ports=null;try{st.ports=await api('/api/ports?t='+st.sel);}catch(e){st.ports=[];toast('Ports: '+e.message)}st.portsFor=t.top;}
    if((st.tab==='results'||st.tab==='run')&&st.resultFor!==st.sel){st.result=await api('/api/result?t='+st.sel);st.resultFor=st.sel;}
  }catch(e){toast(e.message)}
  drawView();}
function drawView(){({run:drawRun,config:drawConfig,results:drawResults,compare:drawCompare,schem:drawSchem,waves:drawWaves,signoff:drawSignoff})[st.tab]();}
function head(t,extra=''){const s=t.last;return`<div class="thead"><h2 class="mono">${esc(t.name)}</h2><span class="top">top: ${esc(t.top)}</span>
  <span class="chip">expected ${esc(t.expect)}</span>${s?`<span class="chip ${s.match?'c-ok':'c-bad'}">last: ${esc(s.verdict)}${s.match?' ✓':' ✗'}</span>`:'<span class="chip">not run</span>'}${extra}</div>
  <p class="note-line">${esc(t.note||'')}</p>`;}

/* ----- chart: -log10(p) against simulations ----- */
function chart(el,prog,total){const W=640,Hh=250,L=52,R=16,Tp=18,B=40;el.innerHTML='';
  if(!prog.length){el.innerHTML='<p class="empty">No progress yet. The score appears after the first step of simulations.</p>';return;}
  const svg=S('svg',{viewBox:`0 0 ${W} ${Hh}`,role:'img','aria-label':'Highest −log10(p) per step'},el);
  const xmax=Math.max(total||0,...prog.map(p=>p.sims)),fin=prog.filter(p=>!p.inf).map(p=>p.score),hasInf=prog.some(p=>p.inf);
  const ytop=Math.max(8,...fin.map(v=>v*1.15)),ymax=hasInf?ytop*1.12:ytop;
  const X=v=>L+(W-L-R)*v/xmax,Y=v=>Hh-B-(Hh-B-Tp)*Math.min(v,ymax)/ymax;
  const step=ytop>40?20:ytop>16?5:ytop>8?2:1;
  for(let v=0;v<=ytop;v+=step){S('line',{x1:L,x2:W-R,y1:Y(v),y2:Y(v),style:'stroke:var(--line);stroke-width:1'},svg);txt(svg,L-8,Y(v)+4,v,{anchor:'end',size:12,c:'--muted'});}
  if(hasInf){S('line',{x1:L,x2:W-R,y1:Y(ymax),y2:Y(ymax),style:'stroke:var(--line);stroke-dasharray:2 3'},svg);txt(svg,L-8,Y(ymax)+4,'inf',{anchor:'end',size:12,c:'--muted'});}
  S('line',{x1:L,x2:W-R,y1:Y(5),y2:Y(5),style:'stroke:var(--red);stroke-width:1.5;stroke-dasharray:6 4'},svg);
  txt(svg,W-R-4,Y(5)-6,'threshold 5',{anchor:'end',size:12,c:'--red',w:600});
  const mag=10**Math.floor(Math.log10(xmax/5)),xs=[1,2,2.5,5,10].map(f=>f*mag).find(s=>xmax/s<=6);for(let v=0;v<=xmax+1e-9;v+=xs){txt(svg,X(v),Hh-B+18,v>=1e6?+(v/1e6).toFixed(2)+' M':v>=1e3?+(v/1e3).toFixed(1)+' k':v,{anchor:'middle',size:12,c:'--muted'});}
  txt(svg,(L+W-R)/2,Hh-6,'simulations',{anchor:'middle',size:12,c:'--muted'});
  S('line',{x1:L,x2:W-R,y1:Hh-B,y2:Hh-B,style:'stroke:var(--ink2)'},svg);
  const pts=prog.map(p=>[X(p.sims),Y(p.inf?ymax:p.score)]);
  S('polyline',{points:pts.map(p=>p.join(',')).join(' '),style:'fill:none;stroke:var(--s1);stroke-width:2'},svg);
  prog.forEach((p,i)=>S('circle',{cx:pts[i][0],cy:pts[i][1],r:4.5,style:`fill:var(${p.status==='LEAKAGE'?'--red':'--green'});stroke:var(--surface);stroke-width:1.5`,
    'data-tip':`${fmtN(p.sims)} sims · −log10(p) ${p.inf?'inf':p.score.toFixed(3)} · ${p.status} · top probe ${p.probe} · ${fmtM(p.mem_mb)}`},svg));}

/* ----- Run tab ----- */
function drawRun(){const t=T();const running=st.runner.current===t.name&&st.runner.kind==='run',queued=st.runner.queue.includes(t.name);
  $('#view').innerHTML=head(t)+`<div class="row"><button class="btn primary" id="runOne" type="button">Run ${esc(t.name)}</button>
    <span id="phaseBox"></span></div>${dirty()&&st.cfgFor===t.name?'<div class="banner">The config has unsaved changes. Save it on the Config tab before running.</div>':''}
    <div id="liveCards"></div><div class="chartbox"><div id="liveChart"></div><div class="cap" id="chartCap"></div></div>
    <details id="logBox"${running?' open':''}><summary>Console log</summary><pre class="log" id="logPre"></pre></details>`;
  const rb=$('#runOne');rb.disabled=running||queued||(dirty()&&st.cfgFor===t.name);
  rb.onclick=async()=>{st.live[t.name]={prog:[],size:null,log:[]};await api('/api/run',{targets:[t.name]});};
  drawRunLive();drawLog();}
function drawRunLive(){const t=T();if(!t||!$('#liveChart'))return;const running=st.runner.current===t.name&&st.runner.kind==='run',lv=live(t.name);
  const useLive=running||lv.prog.length,prog=useLive?lv.prog:((st.result&&st.result.summary&&st.result.summary.progress)||[]);
  const size=useLive?lv.size:(st.result&&st.result.summary&&st.result.summary.size);const last=prog[prog.length-1];
  const total=st.cfgFor===t.name&&st.cfg?((st.cfg.simulation||{}).number_of_simulations):null;
  const ph=$('#phaseBox');
  if(running){const pct=last&&total?Math.min(100,100*last.sims/total):0;ph.innerHTML=`<span class="phase">${st.runner.phase==='synthesis'?'Synthesizing with Yosys…':'PROLEAD running…'}</span>${total?`<span class="pbar" style="display:inline-block;width:220px;vertical-align:middle;margin-inline-start:10px"><b style="width:${pct}%"></b></span>`:''}`;}
  else if(st.runner.queue.includes(t.name))ph.innerHTML='<span class="phase">Queued</span>';else ph.innerHTML='';
  const cards=[];
  if(last){cards.push(['−log10(p), highest',fmtS(last.inf?'inf':last.score)],['Status',last.status],['Simulations',fmtN(last.sims)],['PROLEAD minimum',fmtN(last.required)],['Elapsed',fmtT(last.elapsed)],['Memory',fmtM(Math.max(...prog.map(p=>p.mem_mb)))],['Top probe',last.probe]);}
  if(size)cards.push(['Probing sets',fmtN(size.sets)],['Probes per set',`${size.min} to ${size.max}`]);
  $('#liveCards').innerHTML=cards.length?`<div class="cards">${cards.map(([k,v])=>`<div class="stat"${k==='Status'?` style="border-inline-start-color:var(${v==='LEAKAGE'?'--red':'--green'})"`:''}><b class="${k==='Top probe'?'mono':''}">${esc(v)}</b><span>${k}</span></div>`).join('')}</div>`:'';
  chart($('#liveChart'),prog,total);
  $('#chartCap').textContent=prog.length?`${useLive?(running?'Live run':'This session\'s run'):'Last saved run'}: highest −log10(p) over all probing sets after each step. Red dots are LEAKAGE (5 or more). A real leak climbs as simulations add up; noise wanders between about 1 and 3.`:'';}
function drawLog(){const p=$('#logPre');if(!p)return;const L=live(st.sel).log;p.textContent=L.length?L.join('\n'):'(no log in this session; the last full log is results/'+st.sel+'/report.txt)';p.scrollTop=p.scrollHeight;}

/* ----- markdown for schema help ----- */
function md(s){if(!s)return'';const e=esc(s).replace(/\*\*(.+?)\*\*/g,'<b>$1</b>').replace(/`([^`]+)`/g,'<code>$1</code>').replace(/(https?:\/\/[^\s)<]+[^\s).,<])/g,'<a href="$1" target="_blank" rel="noopener">$1</a>');
  return e.split(/\n\n+/).map(b=>{const ls=b.split('\n');if(ls.every(l=>/^\s*-\s/.test(l)||!l.trim()))return'<ul>'+ls.filter(l=>l.trim()).map(l=>'<li>'+l.replace(/^\s*-\s/,'')+'</li>').join('')+'</ul>';
    if(ls.some(l=>/^\s*-\s/.test(l))){const head=ls.filter(l=>!/^\s*-\s/.test(l)).join(' '),it=ls.filter(l=>/^\s*-\s/.test(l));return`<p>${head}</p><ul>${it.map(l=>'<li>'+l.replace(/^\s*-\s/,'')+'</li>').join('')}</ul>`;}
    return'<p>'+ls.join(' ')+'</p>';}).join('');}
const sch=path=>{let s=st.schema;for(const k of path){if(!s||!s.properties)return null;s=s.properties[k];}return s;};
const getP=(o,path)=>path.reduce((a,k)=>a==null?undefined:a[k],o);
function setP(o,path,v){let a=o;for(let i=0;i<path.length-1;i++){if(a[path[i]]==null||typeof a[path[i]]!=='object')a[path[i]]={};a=a[path[i]];}
  if(v===undefined||v===''||(Array.isArray(v)&&!v.length&&!['groups','output_shares','always_random_inputs','expected_output'].includes(path[path.length-1])))delete a[path[path.length-1]];else a[path[path.length-1]]=v;
  for(let i=path.length-2;i>=0;i--){const p=path.slice(0,i+1),obj=getP(o,p);if(obj&&typeof obj==='object'&&!Array.isArray(obj)&&!Object.keys(obj).length)delete getP(o,path.slice(0,i))[path[i]];else break;}}
function changed(){$('#saveBtn')&&($('#saveBtn').disabled=!dirty());$('#dirtyMark')&&($('#dirtyMark').textContent=dirty()?'unsaved changes':'saved',$('#dirtyMark').style.color=dirty()?'':'var(--muted)');drawValidation();}

/* ----- validation: PROLEAD's schema plus rules PROLEAD enforces at run time ----- */
function validate(cfg){const out=[];const E=m=>out.push(['e',m]),W=m=>out.push(['w',m]);
  function walk(v,s,path){if(!s)return;const p=path.join('.')||'(root)';
    if(s.oneOf){if(!s.oneOf.some(o=>typeOk(v,o)))E(`${p}: value ${JSON.stringify(v)} is not allowed`);return;}
    if(!typeOk(v,s)){E(`${p}: expected ${s.type}, got ${Array.isArray(v)?'array':typeof v}`);return;}
    if(s.enum&&!s.enum.includes(v))E(`${p}: "${v}" is not one of ${s.enum.join(', ')}`);
    if(s.minimum!=null&&typeof v==='number'&&v<s.minimum)E(`${p}: must be at least ${s.minimum}`);
    if(s.type==='object'){(s.required||[]).forEach(k=>{if(!(k in v))E(`${p}: missing required "${k}"`)});
      for(const k in v){if(s.properties&&s.properties[k])walk(v[k],s.properties[k],[...path,k]);else if(s.additionalProperties===false&&k!=='$schema')W(`${p}.${k}: not in PROLEAD's schema (PROLEAD may still accept it)`);}}
    if(s.type==='array'&&Array.isArray(v)){if(s.minItems&&v.length<s.minItems)E(`${p}: needs at least ${s.minItems} entries`);if(s.items)v.forEach((x,i)=>walk(x,s.items,[...path,i]));}}
  function typeOk(v,s){const t=s.type;if(!t)return true;if(t==='integer')return Number.isInteger(v);if(t==='number')return typeof v==='number';if(t==='array')return Array.isArray(v);if(t==='object')return v&&typeof v==='object'&&!Array.isArray(v);return typeof v===t;}
  if(st.schema)walk(cfg,st.schema,[]);
  const sim=cfg.simulation||{},sca=cfg.side_channel_analysis||{},notion=sca.notion||'ps';
  if(notion!=='ps'){if(sim.groups)E('notion "'+notion+'": remove groups. PROLEAD stops with "Specifying the groups is only valid for analyzing probing security!"');if(sim.expected_output)W('notion "'+notion+'": expected_output is not used with this notion; remove it');}
  else{if(!sim.groups||sim.groups.length<2)E('probing security needs at least two groups (for example a fixed and a random one)');
    if(sim.expected_output&&sim.groups&&sim.expected_output.length!==sim.groups.length)E(`expected_output has ${sim.expected_output.length} entries but there are ${sim.groups.length} groups; give one per group`);
    if(!sim.output_shares)W('no output_shares: PROLEAD cannot check that the circuit computes the right answer');}
  if(st.ports&&st.ports.length){const ins=st.ports.filter(p=>p.dir==='input').map(p=>p.name),outs=st.ports.filter(p=>p.dir==='output').map(p=>p.name);
    const base=n=>String(n).replace(/\[.*\]$/,'');const clk=(cfg.hardware||{}).clock_signal_name;
    if(clk&&!ins.includes(clk))E(`clock "${clk}" is not an input port of the netlist`);
    (sim.always_random_inputs||[]).forEach(n=>{if(!ins.includes(base(n)))E(`random input "${n}" is not an input port`)});
    (sim.output_shares||[]).forEach(n=>{if(!outs.includes(base(n)))E(`output share "${n}" is not an output port`)});
    const set=new Set();(sim.input_sequence||[]).forEach((s,i)=>(s.signals||[]).forEach(g=>{if(!ins.includes(base(g.name)))E(`input_sequence step ${i+1}: "${g.name}" is not an input port`);set.add(base(g.name))}));
    const rnd=new Set((sim.always_random_inputs||[]).map(base));
    const miss=ins.filter(n=>n!==clk&&!rnd.has(n)&&!set.has(n));if(miss.length)E(`inputs never set: ${miss.join(', ')}. Every input except the clock and the random inputs must be set in input_sequence`);}
  if(!sim.number_of_clock_cycles)W('number_of_clock_cycles is not set');
  if(sim.number_of_simulations&&sim.number_of_simulations_per_step&&sim.number_of_simulations%sim.number_of_simulations_per_step)W('number_of_simulations is not a multiple of number_of_simulations_per_step');
  if(sca.extension_routes)W('extension_routes is set: glitch extension is limited, so this is not a full robust-probing check');
  if(sca.transitional_leakage===false)W('transitional_leakage is off: register transitions are not checked');
  return out;}
function drawValidation(){const el=$('#vlist');if(!el)return;const v=validate(st.cfg);
  el.innerHTML=v.length?v.map(([k,m])=>`<li class="${k}">${k==='e'?'Error':'Warning'}: ${esc(m)}</li>`).join(''):'<li class="g">No problems found by the schema and the built-in checks.</li>';
  const nE=v.filter(x=>x[0]==='e').length;$('#vsum')&&($('#vsum').innerHTML=nE?`<span class="chip c-bad">${nE} error${nE>1?'s':''}</span>`:'<span class="chip c-ok">valid</span>');}

/* ----- Config tab ----- */
function drawConfig(){const t=T();if(!st.cfg){$('#view').innerHTML='<p class="empty">Loading…</p>';return;}
  $('#view').innerHTML=head(t)+(st.pending?`<div class="banner">You picked <code>${esc(st.pending)}</code>, but this config has unsaved changes. <button class="btn primary" id="pSave" type="button">Save and switch</button><button class="btn" id="pDrop" type="button">Discard and switch</button><button class="btn" id="pStay" type="button">Stay here</button></div>`:'')+
  `<div class="savebar row"><span id="cfgSeg"></span><button class="btn primary" id="saveBtn" type="button">Save config</button><button class="btn" id="revBtn" type="button">Revert</button><span class="dirty" id="dirtyMark"></span><span id="vsum"></span></div>
  <ul class="vlist" id="vlist"></ul><div id="cfgBody"></div>`;
  seg($('#cfgSeg'),['Basic','All settings','JSON'],i=>{st.cfgMode=['basic','all','json'][i];drawCfgBody();},['basic','all','json'].indexOf(st.cfgMode));
  $('#saveBtn').onclick=saveCfg;$('#revBtn').onclick=()=>{st.cfg=JSON.parse(JSON.stringify(st.cfgOrig));drawCfgBody();changed();};
  if(st.pending){$('#pSave').onclick=async()=>{if(await saveCfg()){const n=st.pending;st.pending=null;await select(n);}};
    $('#pDrop').onclick=async()=>{st.cfg=JSON.parse(JSON.stringify(st.cfgOrig));const n=st.pending;st.pending=null;await select(n);};
    $('#pStay').onclick=()=>{st.pending=null;drawConfig();};}
  drawCfgBody();changed();}
async function saveCfg(){const errs=validate(st.cfg).filter(x=>x[0]==='e');
  try{const r=await api('/api/config?t='+st.sel,st.cfg);st.cfgOrig=JSON.parse(JSON.stringify(st.cfg));changed();toast(`Saved ${r.saved}${errs.length?` (${errs.length} error${errs.length>1?'s':''} left)`:''}`);return true;}
  catch(e){toast('Save failed: '+e.message);return false;}}
function drawCfgBody(){const b=$('#cfgBody');b.innerHTML='';({basic:basicForm,all:allForm,json:jsonForm})[st.cfgMode](b);}

/* field helpers */
function field(parent,label,sub,path,helpPath){const f=H('div',{class:'f'},parent);const l=H('label',{},f);l.innerHTML=esc(label)+(sub?`<small>${sub}</small>`:'');
  const c=H('div',{class:'ctl'},f);const s=sch(helpPath||path||[]);
  if(s&&s.markdownDescription){const hb=H('button',{class:'hbtn',type:'button','aria-label':'help for '+label,title:'What is this?'},c,'?');let h=null;
    hb.onclick=()=>{if(h){h.remove();h=null;}else{h=H('div',{class:'help'},f);h.innerHTML=md(s.markdownDescription);}};
    c.prepend(hb);}
  return c;}
function numIn(c,path,ph){const i=H('input',{type:'number',min:0,placeholder:ph||'default'},c);const v=getP(st.cfg,path);if(v!=null)i.value=v;
  i.oninput=()=>{setP(st.cfg,path,i.value===''?undefined:Number(i.value));changed();};return i;}
function selIn(c,path,opts,defLabel){const s=H('select',{},c);s.innerHTML=`<option value="">${esc(defLabel||'(default)')}</option>`+opts.map(o=>`<option>${esc(o)}</option>`).join('');
  const v=getP(st.cfg,path);s.value=v==null?'':String(v);s.onchange=()=>{setP(st.cfg,path,s.value||undefined);changed();};return s;}
function chkIn(c,path,label){const l=H('label',{class:'checks'},c);const i=H('input',{type:'checkbox'},l);H('span',{},l,label);i.checked=!!getP(st.cfg,path);
  i.onchange=()=>{setP(st.cfg,path,i.checked);changed();};return i;}
function listIn(c,path,ph,dl){const box=H('div',{class:'lst'},c);
  function draw(){box.innerHTML='';const arr=getP(st.cfg,path)||[];
    arr.forEach((v,k)=>{const li=H('div',{class:'li'},box);const i=H('input',{type:'text',value:v,spellcheck:'false',...(dl?{list:dl}:{})},li);
      i.oninput=()=>{const a=[...(getP(st.cfg,path)||[])];a[k]=i.value;setP(st.cfg,path,a);changed();};
      const x=H('button',{class:'x',type:'button','aria-label':'remove'},li,'×');x.onclick=()=>{const a=[...(getP(st.cfg,path)||[])];a.splice(k,1);setP(st.cfg,path,a);draw();changed();};});
    const add=H('button',{class:'btn',type:'button'},box,'+ add');add.style.alignSelf='flex-start';add.onclick=()=>{setP(st.cfg,path,[...(getP(st.cfg,path)||[]),ph||'']);draw();changed();};}
  draw();return box;}

function basicForm(b){const P=st.ports||[],ins=P.filter(p=>p.dir==='input'),outs=P.filter(p=>p.dir==='output');
  const sca=['side_channel_analysis'],sim=['simulation'];
  const portName=p=>p.width>1?`${p.name}[${p.width-1}:0]`:p.name;
  /* datalists */
  const gw=Math.max(1,...((getP(st.cfg,[...sim,'groups'])||[]).map(g=>{const m=String(g).match(/^(\d+)'/);return m?+m[1]:1})));
  H('datalist',{id:'dlPorts'},b).innerHTML=ins.map(p=>`<option value="${esc(portName(p))}">`).join('');
  const vals=[];for(let s=0;s<2;s++)for(let k=0;k<gw;k++)vals.push(`group_in${s}[${k}]`);if(gw>1)for(let s=0;s<2;s++)vals.push(`group_in${s}[${gw-1}:0]`);vals.push("1'b0","1'b1","1'b$");
  H('datalist',{id:'dlVals'},b).innerHTML=vals.map(v=>`<option value="${esc(v)}">`).join('');
  /* analysis */
  let fs=H('fieldset',{},b);H('legend',{},fs,'What to check');
  let c=field(fs,'Notion','ps = probing security (fixed vs random). pini, ni, sni = composability notions; PROLEAD picks the inputs itself',[...sca,'notion']);
  const ns=selIn(c,[...sca,'notion'],((sch([...sca,'notion'])||{}).enum||['ps','ni','sni','pini']).filter(x=>x!=='ps'),'ps (default)');ns.onchange=()=>{setP(st.cfg,[...sca,'notion'],ns.value||undefined);changed();drawCfgBody();};
  c=field(fs,'Order','1 = one probe at a time',[...sca,'order']);numIn(c,[...sca,'order'],'1');
  c=field(fs,'Leakage model','Glitches are on unless extension_routes limits them',[...sca,'transitional_leakage']);chkIn(c,[...sca,'transitional_leakage'],'register transitions');
  if(getP(st.cfg,[...sca,'extension_routes']))H('span',{class:'chip c-warn'},c,'glitch extension limited (see All settings)');else H('span',{class:'chip c-ok'},c,'glitch extension on');
  /* secret */
  fs=H('fieldset',{},b);H('legend',{},fs,'The secret and the output');
  const notion=getP(st.cfg,[...sca,'notion'])||'ps';
  if(notion==='ps'){
    c=field(fs,'Groups',"One secret value per group, e.g. 2'b11 (fixed) and 2'b$$ (random: $ = new random bit each run)",[...sim,'groups']);listIn(c,[...sim,'groups'],"2'b$$");
    c=field(fs,'Expected output','One per group, in the same order; $ = any value',[...sim,'expected_output']);listIn(c,[...sim,'expected_output'],"1'b$");
  }else{c=field(fs,'Groups','');H('span',{class:'unset'},c,`Not used with notion "${notion}". `);if(getP(st.cfg,[...sim,'groups'])||getP(st.cfg,[...sim,'expected_output'])){const rb=H('button',{class:'btn',type:'button'},c,'Remove groups and expected_output');rb.onclick=()=>{setP(st.cfg,[...sim,'groups'],undefined);delete st.cfg.simulation.groups;delete st.cfg.simulation.expected_output;changed();drawCfgBody();};}}
  c=field(fs,'Output shares','Tick the output ports that carry the shares, share 0 first',[...sim,'output_shares']);
  const os=new Set(getP(st.cfg,[...sim,'output_shares'])||[]);const ck=H('div',{class:'checks'},c);
  if(!outs.length)H('span',{class:'unset'},ck,'(no ports: netlist not available)');
  outs.forEach(p=>{const n=portName(p);const l=H('label',{},ck);const i=H('input',{type:'checkbox'},l);H('span',{},l,n);i.checked=os.has(n)||os.has(p.name);
    i.onchange=()=>{let a=[...(getP(st.cfg,[...sim,'output_shares'])||[])].filter(x=>x!==n&&x!==p.name);if(i.checked)a.push(n);a.sort((x,y)=>outs.findIndex(q=>x.startsWith(q.name))-outs.findIndex(q=>y.startsWith(q.name)));setP(st.cfg,[...sim,'output_shares'],a.length?a:undefined);changed();};});
  /* inputs */
  fs=H('fieldset',{},b);H('legend',{},fs,'Inputs');
  c=field(fs,'Clock','',['hardware','clock_signal_name']);const cs=H('select',{},c);cs.innerHTML='<option value="">(choose)</option>'+ins.map(p=>`<option>${esc(p.name)}</option>`).join('');cs.value=getP(st.cfg,['hardware','clock_signal_name'])||'';
  cs.onchange=()=>{setP(st.cfg,['hardware','clock_signal_name'],cs.value||undefined);changed();};
  c=field(fs,'Fresh random inputs','Get a new random value every clock cycle',[...sim,'always_random_inputs']);
  const ri=new Set(getP(st.cfg,[...sim,'always_random_inputs'])||[]);const rk=H('div',{class:'checks'},c);
  ins.filter(p=>p.name!==cs.value).forEach(p=>{const n=portName(p);const l=H('label',{},rk);const i=H('input',{type:'checkbox'},l);H('span',{},l,n);i.checked=ri.has(n)||ri.has(p.name);
    i.onchange=()=>{let a=[...(getP(st.cfg,[...sim,'always_random_inputs'])||[])].filter(x=>x!==n&&x!==p.name);if(i.checked)a.push(n);setP(st.cfg,[...sim,'always_random_inputs'],a.length?a:undefined);changed();};});
  c=field(fs,'Input sequence','Each step sets ports for one or more cycles; ports keep their value afterwards. group_inX[Y] = share X of group bit Y',[...sim,'input_sequence']);
  const seqBox=H('div',{style:'width:100%'},c);
  function drawSeq(){seqBox.innerHTML='';const seq=getP(st.cfg,[...sim,'input_sequence'])||[];
    seq.forEach((stp,k)=>{const d=H('div',{class:'step'},seqBox);const sh=H('div',{class:'sh'},d);H('span',{},sh,`Step ${k+1}`);
      const hl=H('label',{},sh,'hold for cycles ');const hi=H('input',{type:'number',min:1,placeholder:'1',style:'width:80px'},hl);if(stp.hold_for_cycles)hi.value=stp.hold_for_cycles;
      hi.oninput=()=>{const s=getP(st.cfg,[...sim,'input_sequence']);if(hi.value)s[k].hold_for_cycles=+hi.value;else delete s[k].hold_for_cycles;changed();};
      const rm=H('button',{class:'btn danger',type:'button'},sh,'remove step');rm.onclick=()=>{const s=getP(st.cfg,[...sim,'input_sequence']);s.splice(k,1);drawSeq();changed();};
      (stp.signals||[]).forEach((g,j)=>{const r=H('div',{class:'sig'},d);const a=H('input',{type:'text',value:g.name,list:'dlPorts',spellcheck:'false','aria-label':'port'},r);H('span',{},r,'←');
        const v=H('input',{type:'text',value:g.value,list:'dlVals',spellcheck:'false','aria-label':'value'},r);const x=H('button',{class:'x',type:'button','aria-label':'remove'},r,'×');
        a.oninput=()=>{g.name=a.value;changed();};v.oninput=()=>{g.value=v.value;changed();};x.onclick=()=>{stp.signals.splice(j,1);drawSeq();changed();};});
      const ad=H('button',{class:'btn',type:'button'},d,'+ signal');ad.onclick=()=>{(stp.signals=stp.signals||[]).push({name:'',value:''});drawSeq();changed();};});
    const as=H('button',{class:'btn',type:'button'},seqBox,'+ step');as.onclick=()=>{const s=getP(st.cfg,[...sim,'input_sequence'])||[];s.push({signals:[]});setP(st.cfg,[...sim,'input_sequence'],s);drawSeq();changed();};
    if(ins.some(p=>/_sh0$/.test(p.name))){const au=H('button',{class:'btn',type:'button',title:'Map ports named x_sh0 / x_sh1 to group bits, in port order'},seqBox,'Auto-map *_sh0 / *_sh1');au.style.marginInlineStart='8px';
      au.onclick=()=>{const secrets=[];ins.forEach(p=>{const m=p.name.match(/^(.*)_sh0$/);if(m&&ins.some(q=>q.name===m[1]+'_sh1'))secrets.push(p);});
        let bit=0;const sig=[];secrets.forEach(p=>{const b0=p.name.replace(/_sh0$/,''),w=p.width;const rng=w>1?`[${bit+w-1}:${bit}]`:`[${bit}]`;
          sig.push({name:portName(p),value:`group_in0${rng}`},{name:portName({...p,name:b0+'_sh1'}),value:`group_in1${rng}`});bit+=w;});
        const s=getP(st.cfg,[...sim,'input_sequence'])||[];if(!s.length)s.push({signals:[]});const keep=s[0].signals.filter(g=>!sig.some(x=>x.name.replace(/\[.*$/,'')===g.name.replace(/\[.*$/,'')));
        s[0].signals=[...sig,...keep];setP(st.cfg,[...sim,'input_sequence'],s);drawSeq();changed();toast(`Mapped ${secrets.length} shared input${secrets.length===1?'':'s'} to ${bit} group bit${bit===1?'':'s'}`);};}}
  drawSeq();
  /* length */
  fs=H('fieldset',{},b);H('legend',{},fs,'Run length');
  c=field(fs,'Clock cycles per run','At least the latency of the circuit',[...sim,'number_of_clock_cycles']);numIn(c,[...sim,'number_of_clock_cycles']);
  c=field(fs,'Simulations','PROLEAD\'s own examples mostly use 1,536,000',[...sim,'number_of_simulations']);const sn=numIn(c,[...sim,'number_of_simulations']);
  [['1 M',1024000],['1.5 M',1536000],['10 M',10240000]].forEach(([l,v])=>{const q=H('button',{class:'btn',type:'button'},c,l);q.onclick=()=>{setP(st.cfg,[...sim,'number_of_simulations'],v);sn.value=v;if(!getP(st.cfg,[...sim,'number_of_simulations_per_step']))setP(st.cfg,[...sim,'number_of_simulations_per_step'],128000);changed();};});
  c=field(fs,'Simulations per step','One progress line per step; more uses more RAM',[...sim,'number_of_simulations_per_step']);numIn(c,[...sim,'number_of_simulations_per_step']);
  c=field(fs,'Probe only these cycles','e.g. 1-4, 6 (empty = all)',[...sca,'clock_cycles']);listIn(c,[...sca,'clock_cycles'],'1-4');
  /* performance */
  fs=H('fieldset',{},b);H('legend',{},fs,'Performance');
  c=field(fs,'Threads',`This machine: ${st.machine.cores} threads`,['performance','max_number_of_threads']);
  const th=H('input',{type:'text',list:'dlThr',placeholder:'(default)',style:'width:150px'},c);H('datalist',{id:'dlThr'},c).innerHTML=['all','half','third','quarter'].map(v=>`<option value="${v}">`).join('');
  const tv=getP(st.cfg,['performance','max_number_of_threads']);if(tv!=null)th.value=tv;th.oninput=()=>{const v=th.value.trim();setP(st.cfg,['performance','max_number_of_threads'],v===''?undefined:/^\d+$/.test(v)?+v:v);changed();};
  c=field(fs,'Minimize probing sets','',['performance','minimize_probing_sets']);selIn(c,['performance','minimize_probing_sets'],(sch(['performance','minimize_probing_sets'])||{}).enum||['no','trivial','aggressive']);
  c=field(fs,'Compact distributions','Less RAM, may miss leaks',['performance','compact_distributions']);chkIn(c,['performance','compact_distributions'],'store only the Hamming weight');}

function allForm(b){if(!st.schema){b.innerHTML='<p class="empty">PROLEAD\'s schema file was not found.</p>';return;}
  H('p',{class:'meta'},b,'Every setting in PROLEAD\'s own schema, with its help text (the ? buttons). Empty fields use PROLEAD\'s default. Software and fault-injection settings are for PROLEAD_SW and FIESTA and are folded away.');
  function obj(parent,s,path){for(const k in s.properties){const ps=s.properties[k],p=[...path,k];if(k==='$schema')continue;
      if(ps.type==='object'){const host=(path.length===0&&(k==='software'||k==='fault_injection'))?H('details',{},parent):null;
        if(host)H('summary',{},host,k+' (not used for hardware side-channel checks)');
        const fs=H('fieldset',{},host||parent);H('legend',{},fs,k);obj(fs,ps,p);continue;}
      const c=field(parent,k,'',p);leaf(c,ps,p);}}
  function leaf(c,s,p){const v=getP(st.cfg,p);
    if(s.oneOf){const i=H('input',{type:'text',placeholder:'(default)'},c);if(v!=null)i.value=v;i.oninput=()=>{const x=i.value.trim();setP(st.cfg,p,x===''?undefined:/^-?\d+$/.test(x)?+x:x);changed();};return;}
    if(s.type==='boolean'){const sl=H('select',{},c);sl.innerHTML='<option value="">(default)</option><option>true</option><option>false</option>';sl.value=v==null?'':String(v);sl.onchange=()=>{setP(st.cfg,p,sl.value===''?undefined:sl.value==='true');changed();};return;}
    if(s.enum){selIn(c,p,s.enum);return;}
    if(s.type==='integer'||s.type==='number'){const i=H('input',{type:'number',placeholder:'(default)',step:s.type==='number'?'any':'1'},c);if(v!=null)i.value=v;i.oninput=()=>{setP(st.cfg,p,i.value===''?undefined:Number(i.value));changed();};return;}
    if(s.type==='string'){const i=H('input',{type:'text',placeholder:'(default)',spellcheck:'false',style:'width:100%;font-family:var(--f-mono)'},c);if(v!=null)i.value=v;i.oninput=()=>{setP(st.cfg,p,i.value===''?undefined:i.value);changed();};return;}
    if(s.type==='array'&&s.items&&s.items.type==='string'){const ta=H('textarea',{spellcheck:'false','aria-label':p.join('.')+', one per line'},c);ta.value=(v||[]).join('\n');H('span',{class:'unset'},c,'one per line');
      ta.oninput=()=>{const a=ta.value.split('\n').map(x=>x.trim()).filter(Boolean);setP(st.cfg,p,a.length?a:undefined);changed();};return;}
    const ta=H('textarea',{spellcheck:'false','aria-label':p.join('.')+' as JSON'},c);ta.value=v==null?'':JSON.stringify(v,null,1);const msg=H('span',{class:'unset'},c,'JSON');
    ta.oninput=()=>{const x=ta.value.trim();if(!x){setP(st.cfg,p,undefined);msg.textContent='JSON';changed();return;}try{setP(st.cfg,p,JSON.parse(x));msg.textContent='JSON ok';changed();}catch(e){msg.textContent='invalid JSON: '+e.message;}};}
  obj(b,st.schema,[]);
  const extra=[];(function find(o,s,path){for(const k in o){const ps=s&&s.properties&&s.properties[k];if(!ps&&k!=='$schema')extra.push([...path,k].join('.'));else if(ps&&ps.type==='object'&&o[k]&&typeof o[k]==='object')find(o[k],ps,[...path,k]);}})(st.cfg,st.schema,[]);
  if(extra.length){const n=H('div',{class:'note'},b);n.innerHTML='Settings in this config that the schema does not list (edit them on the JSON tab): '+extra.map(e=>`<code>${esc(e)}</code>`).join(', ');}}

function jsonForm(b){const ta=H('textarea',{class:'json',spellcheck:'false','aria-label':'config JSON'},b);ta.value=JSON.stringify(st.cfg,null,2);
  const r=H('div',{class:'row'},b);const ap=H('button',{class:'btn primary',type:'button'},r,'Apply JSON');const m=H('span',{class:'unset'},r,'Apply checks the JSON and updates the forms; Save writes the file.');
  ap.onclick=()=>{try{const c=JSON.parse(ta.value);if(!c||typeof c!=='object'||Array.isArray(c))throw new Error('must be an object');st.cfg=c;changed();m.textContent='Applied.';}catch(e){m.textContent='Invalid JSON: '+e.message;}};}

/* ----- Results tab ----- */
function drawResults(){const t=T(),r=st.result||{},s=r.summary;
  if(!s){$('#view').innerHTML=head(t)+'<p class="empty">No results yet. Run the target first.</p>';return;}
  const cards=[['Verdict',s.verdict],['Expected',s.expect+(s.match?' ✓':' ✗')],['Highest −log10(p)',fmtS(s.max_score)],['Leaking probing sets',s.leaking_sets==null?'–':`${s.leaking_sets} of ${s.total_sets}`],
    ['Simulations',fmtN(s.sims)],['PROLEAD minimum',fmtN(s.required)],['Elapsed',fmtT(s.elapsed)],['Peak memory',fmtM(s.mem_mb)]];
  if(s.size)cards.push(['Probes per set',`${s.size.min} to ${s.size.max} (avg ${s.size.avg.toFixed(1)})`]);
  $('#view').innerHTML=head(t)+`<p class="meta">Run of ${esc(s.date)} · notion: ${esc(s.notion||'–')} · files in <code>results/${esc(t.name)}/</code></p>
    ${s.error?`<div class="warn"><b>PROLEAD stopped with an error:</b> ${esc(s.error)}</div>`:''}
    ${!s.match&&!s.error?`<div class="warn"><b>Unexpected verdict.</b> This target should give ${esc(s.expect)}. For a negative control, a pass means the setup cannot see the flaw; for a real check, a leak must be explained and fixed.</div>`:''}
    <div class="cards">${cards.map(([k,v])=>`<div class="stat"${k==='Verdict'?` style="border-inline-start-color:var(${v==='OKAY'?'--green':'--red'})"`:''}><b>${esc(v)}</b><span>${k}</span></div>`).join('')}</div>
    <div class="chartbox"><div id="resChart"></div><div class="cap">Highest −log10(p) after each step of this run. Hover a dot for the probe.</div></div>
    <h3>Highest-scoring probing sets</h3><p class="meta">From the leakages JSON. A probe is <code>wire(cycle)</code>; the extensions are what it sees through glitches and transitions. Trace opens the schematic of the gates behind that wire, with what the probe sees highlighted.</p>
    <div class="tablewrap"><table><tr><th>Probe</th><th>Extended to</th><th class="n">−log10(p)</th><th></th></tr>${(s.top_sets||[]).map((p,i)=>`<tr><td class="mono">${(p.probes||[]).map(esc).join(', ')}</td>
      <td><div class="ext">${(p.extensions||[]).map(x=>`<code>${esc(x.replace(/^\\/,''))}</code>`).join('')}</div></td><td class="n ${p['-log10(p)']==='inf'||+p['-log10(p)']>=5?'badc':''}">${esc(fmtS(p['-log10(p)']==='inf'?'inf':+p['-log10(p)']))}</td>
      <td><button class="btn" type="button" data-tr="${i}">Trace</button></td></tr>`).join('')||'<tr><td colspan="4" class="empty">No probing sets listed.</td></tr>'}</table></div>
    <h3>History of this target</h3><p class="meta">Every archived run (<code>results/${esc(t.name)}/runs/</code>); compare any two on the Compare tab.</p><div class="tablewrap"><table><tr><th>Date</th><th>From</th><th>Verdict</th><th class="n">Score</th><th class="n">Simulations</th><th class="n">Leaking sets</th><th class="n">Time</th><th class="n">Memory</th></tr>
    ${(r.history||[]).slice().reverse().map(h=>`<tr><td>${esc(h.date)}</td><td>${esc(h.source||'')}</td><td class="${h.match?'okc':'badc'}">${esc(h.verdict)}</td><td class="n">${fmtS(h.max_score)}</td><td class="n">${fmtN(h.sims)}</td><td class="n">${h.leaking_sets==null?'–':h.leaking_sets+' / '+h.total_sets}</td><td class="n">${fmtT(h.elapsed)}</td><td class="n">${fmtM(h.mem_mb)}</td></tr>`).join('')||'<tr><td colspan="8" class="empty">No archived runs yet.</td></tr>'}</table></div>`;
  chart($('#resChart'),s.progress||[],s.sims);
  $$('[data-tr]').forEach(b=>b.onclick=()=>trace(+b.dataset.tr));}
async function trace(i){const p=st.result.summary.top_sets[i];const probe=(p.probes||[])[0];
  Object.assign(st.schem,{mode:'cone',net:stripProbe(probe),probe,ext:(p.extensions||[]).map(x=>x.replace(/^\\/,'')),expand:new Set(),sel:null});
  st.tab='schem';store.set('tab','schem');drawTabs();await openSchem();}
/* ----- Sign-off tab ----- */
function drawSignoff(){const ts=st.targets,ran=ts.filter(t=>t.last),ok=ran.filter(t=>t.last.match).length;
  $('#view').innerHTML=`<div class="thead"><h2>Sign-off</h2></div><p class="note-line">Every target with its expected verdict. A check counts only if its negative controls report LEAKAGE.</p>
   <div class="${ok===ts.length?'ok':'warn'}">${ok} of ${ts.length} targets gave the expected verdict${ran.length<ts.length?` (${ts.length-ran.length} not run yet)`:''}.</div>
   <div class="row"><button class="btn primary" id="soRun" type="button">Run all</button><button class="btn" id="soBad" type="button">Run the ones that differ</button><button class="btn" id="soExp" type="button">Export report</button><span class="unset" id="soMsg"></span></div>
   <div class="tablewrap"><table><tr><th>Target</th><th>Expected</th><th>Result</th><th class="n">Score</th><th class="n">Simulations</th><th class="n">Leaking sets</th><th>Top probe</th><th>Date</th><th></th></tr>
   ${ts.map(t=>{const s=t.last,run=st.runner.current===t.name,q=st.runner.queue.includes(t.name);return`<tr><td><code>${esc(t.name)}</code><div class="unset">${esc(t.note||'')}</div></td><td>${esc(t.expect)}</td>
     <td class="${s?(s.match?'okc':'badc'):''}">${run?'running…':q?'queued':s?esc(s.verdict)+(s.match?' ✓':' ✗'):'–'}</td><td class="n">${s?fmtS(s.max_score):'–'}</td><td class="n">${s?fmtN(s.sims):'–'}</td>
     <td class="n">${s&&s.leaking_sets!=null?s.leaking_sets+' / '+s.total_sets:'–'}</td><td class="mono">${s?esc(s.top_probe||''):''}</td><td>${s?esc(s.date):''}</td>
     <td><button class="btn" type="button" data-run="${esc(t.name)}"${run||q?' disabled':''}>Run</button></td></tr>`}).join('')}</table></div>`;
  $('#soRun').onclick=()=>api('/api/run',{targets:ts.map(t=>t.name)});
  $('#soBad').onclick=()=>{const b=ts.filter(t=>!t.last||!t.last.match).map(t=>t.name);if(!b.length){toast('All targets match');return;}api('/api/run',{targets:b});};
  $('#soExp').onclick=async()=>{try{const r=await api('/api/export',{});$('#soMsg').innerHTML=`Saved <code>reports/${esc(r.file)}</code> · <a href="/reports/${esc(r.file)}" target="_blank" rel="noopener">open</a>`;}catch(e){toast(e.message)}};
  $$('[data-run]').forEach(b=>b.onclick=()=>api('/api/run',{targets:[b.dataset.run]}));}

/* ----- sidebar actions ----- */
$('#runAll').onclick=()=>api('/api/run',{targets:st.targets.map(t=>t.name)}).catch(e=>toast(e.message));
$('#stopBtn').onclick=()=>api('/api/stop',{}).catch(e=>toast(e.message));
$('#quitBtn').onclick=async()=>{try{await api('/api/quit',{});}catch(e){}st.quit=true;document.body.innerHTML='<main style="max-width:560px;margin:80px auto;padding:0 20px;font-family:var(--f-head)"><h1>PROLEAD GUI stopped</h1><p>You can close this tab. Start it again with <code>prolead-gui</code> or from the app menu.</p></main>';};
$('#ntCreate').onclick=async()=>{const b={name:$('#ntName').value.trim(),top:$('#ntTop').value.trim(),copy_from:$('#ntCopy').value||null,expect:$('#ntExpect').value,note:$('#ntNote').value.trim()};
  try{await api('/api/target',b);await refresh();$('#newBox').open=false;toast('Created '+b.name);await select(b.name);}catch(e){toast(e.message);}};
boot().catch(e=>{$('#view').innerHTML=`<div class="warn">Could not reach the server: ${esc(e.message)}. Start it with <code>python3 gui/server.py</code>.</div>`;});

function drawWavesStatus(){const t=T(),el=$('#wvStat'),b=$('#wvRec');if(!el)return;const running=st.runner.current===t.name;
  if(running)el.textContent=st.runner.kind==='waves'?'Recording…':'A run of this target is in progress.';if(b)b.disabled=running||st.runner.waves_queue.includes(t.name);}
