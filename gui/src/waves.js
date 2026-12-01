/* ===== Waveforms: PROLEAD's VCD files, one value per clock cycle ===== */
st.wv={t:null,info:null,idx:0,vcd:{},sel:null,filter:'',hl:null,n:64,cyc:null};

/* VCD parser. Values are sampled at each rising clock edge: the k-th edge is PROLEAD's cycle k. */
function parseVCD(text,clock){const tok=text.split(/\s+/);const vars={},ids=[];const scope=[];let i=0;
  while(i<tok.length&&tok[i]!=='$enddefinitions'){const w=tok[i];
    if(w==='$scope'){scope.push(tok[i+2]);i+=4;continue;}
    if(w==='$upscope'){scope.pop();i+=2;continue;}
    if(w==='$var'){let j=i+1;const v=[];while(j<tok.length&&tok[j]!=='$end')v.push(tok[j++]);
      const [type,size,id,...rest]=v;let name=rest.filter(x=>!/^\[\d+(:\d+)?\]$/.test(x)).join(' ').replace(/^\\/,'');const rng=rest.find(x=>/^\[\d+(:\d+)?\]$/.test(x));
      if(rng&&+size===1)name+=rng;const inner=scope.slice(1).join('.');const full=inner?inner+'.'+name:name;
      if(!vars[id]){vars[id]={id,name:full,width:+size,type};ids.push(id);}i=j+1;continue;}
    i++;}
  i+=2;const cur={};ids.forEach(d=>cur[d]=vars[d].width>1?'x'.repeat(vars[d].width):'x');
  const clkId=ids.find(d=>vars[d].name===clock);let prevClk='x';const snaps=[];
  const flush=()=>{if(!clkId)return;const c=cur[clkId];if(c==='1'&&prevClk!=='1')snaps.push({...cur});prevClk=c;};
  let started=false;
  for(;i<tok.length;i++){const w=tok[i];if(!w)continue;
    if(w[0]==='#'){if(started)flush();started=true;continue;}
    if(w[0]==='$')continue;
    if(w[0]==='b'||w[0]==='B'){const id=tok[++i];if(id in cur){const v=w.slice(1),wd=vars[id].width;cur[id]=v.length<wd?v.padStart(wd,v[0]==='1'?'0':v[0]):v;}continue;}
    if(w[0]==='r'||w[0]==='R'){i++;continue;}
    const id=w.slice(1);if(id in cur)cur[id]=w[0];}
  if(started)flush();
  const sig=ids.map(d=>({name:vars[d].name,width:vars[d].width,vals:snaps.map(s=>s[d])}));
  return{signals:sig,cycles:snaps.length,byName:Object.fromEntries(sig.map(s=>[s.name,s]))};}

/* the secret this simulation used, rebuilt from the shares the config maps to the ports */
function secretOf(w,cfg){try{const sim=cfg.simulation||{};const seq=sim.input_sequence||[];const bits={};let cyc=1,found=false;
    const bitOf=(port,j)=>{const m=port.match(/^(.*?)(\[(\d+)(?::(\d+))?\])?$/);const base=m[1];const lo=m[4]!=null?+m[4]:m[3]!=null?+m[3]:0;const k=lo+j;
      const v=w.byName[`${base}[${k}]`];if(v)return v.vals[cyc-1];const s=w.byName[base];if(!s)return null;const str=s.vals[cyc-1];return s.width>1?str[str.length-1-k]:str;};
    seq.forEach(step=>{(step.signals||[]).forEach(g=>{const m=String(g.value).match(/^group_in(\d+)\[(\d+)(?::(\d+))?\]$/);if(!m)return;found=true;
        const hi=+m[2],lo=m[3]!=null?+m[3]:hi;for(let b=lo;b<=hi;b++){const v=bitOf(g.name,b-lo);if(v==null||!/[01]/.test(v))throw 0;bits[b]=(bits[b]||0)^+v;}});
      cyc+=step.hold_for_cycles||1;});
    if(!found)return null;const n=Math.max(...Object.keys(bits).map(Number))+1;let s='';for(let b=n-1;b>=0;b--)s+=bits[b]??'?';
    const fixed=(sim.groups||[]).find(gr=>!gr.includes('$')&&gr.replace(/^\d+'b/,'')===s);
    const fixedH=(sim.groups||[]).find(gr=>!gr.includes('$')&&/^\d+'h/.test(gr)&&parseInt(gr.replace(/^\d+'h/,''),16)===parseInt(s,2));
    return{bin:`${n}'b${s}`,fixed:fixed||fixedH||null};}catch(e){return null;}}

async function openWaves(){const t=T();if(st.wv.t!==t.name){st.wv={...st.wv,t:t.name,info:null,idx:0,vcd:{},sel:null,cyc:null,filter:''};}
  try{st.wv.info=await api('/api/waves?t='+encodeURIComponent(t.name));}catch(e){toast(e.message);}
  if(st.graphFor!==t.name){try{st.graph=await api('/api/graph?t='+encodeURIComponent(t.name));st.graphFor=t.name;}catch(e){st.graph=null;}}
  await loadVcd();drawWaves();}
async function loadVcd(){const W=st.wv,f=W.info&&W.info.files[W.idx];if(!f||W.vcd[f])return;
  try{const r=await fetch(`/api/vcd?t=${encodeURIComponent(W.t)}&f=${encodeURIComponent(f)}`);const txt_=await r.text();
    W.vcd[f]=parseVCD(txt_,(W.info.config&&W.info.config.hardware||{}).clock_signal_name||'clk');}catch(e){toast('VCD: '+e.message);}}
function sigClass(name){const g=st.graph;if(!g)return'wire';const ix=gIndex(g);if(ix.ins.has(name))return'in';if(ix.outs.has(name))return'out';const d=ix.drv[name];if(d&&d.reg)return'reg';return'wire';}
function defaultSel(w){const cls=w.signals.map(s=>[s.name,sigClass(s.name)]);const clk=((st.wv.info||{}).config||{}).hardware?.clock_signal_name;const pick=cls.filter(([n,c])=>c!=='wire'&&n!==clk).map(([n])=>n);return new Set(pick.length?pick:w.signals.slice(0,24).map(s=>s.name));}
function drawWaves(){const t=T(),W=st.wv,info=W.info||{files:[]},running=st.runner.current===t.name;
  const files=info.files||[];const f=files[W.idx];const w=f&&W.vcd[f];
  $('#view').innerHTML=head(t)+`<div class="row"><label>Simulations to record<select id="wvN">${[64,128,256,512].map(n=>`<option${n===W.n?' selected':''}>${n}</option>`).join('')}</select></label>
      <button class="btn primary" id="wvRec" type="button">${files.length?'Record again':'Record waveforms'}</button><span class="meta" id="wvStat"></span></div>
    <p class="meta">A short PROLEAD run with <code>waveform_simulation</code> on: one VCD file per simulation in <code>${esc(info.dir||'results/'+t.name+'/waves')}</code>. Use it to check that the shares, random bits and control signals arrive in the cycles you expect. Values are shown once per clock cycle; cycle k is what PROLEAD writes as <code>wire(k)</code>.</p>
    ${info.error?`<div class="warn">PROLEAD stopped with an error: ${esc(info.error)}</div>`:''}
    <div id="wvBody"></div>`;
  const st_=$('#wvStat');st_.textContent=running&&st.runner.kind==='waves'?'Recording…':running?'A run of this target is in progress.':info.meta?`${files.length} files recorded ${info.meta.date}`:'Nothing recorded yet.';
  $('#wvRec').disabled=running||st.runner.waves_queue.includes(t.name);
  $('#wvN').onchange=e=>W.n=+e.target.value;
  $('#wvRec').onclick=async()=>{try{await api(`/api/waves?t=${encodeURIComponent(t.name)}&n=${W.n}`,{});W.vcd={};W.idx=0;}catch(e){toast(e.message);}};
  if(!files.length){$('#wvBody').innerHTML='<p class="empty">Record waveforms to see them here.</p>';return;}
  if(!w){$('#wvBody').innerHTML='<p class="empty">Loading…</p>';loadVcd().then(drawWaves);return;}
  if(!W.sel){W.sel=defaultSel(w);if(W.pending){W.sel.add(W.pending);W.pending=null;}}
  const sec=secretOf(w,info.config||{});
  const body=$('#wvBody');body.innerHTML=`<div class="row"><button class="btn" id="wvPrev" type="button" aria-label="previous simulation">◀</button>
      <select id="wvFile" aria-label="simulation">${files.map((x,i)=>`<option value="${i}"${i===W.idx?' selected':''}>${esc(x)}</option>`).join('')}</select>
      <button class="btn" id="wvNext" type="button" aria-label="next simulation">▶</button>
      <span>${sec?`secret from the shares: <code>${esc(sec.bin)}</code> ${sec.fixed?`<span class="chip c-ok" data-tip="A random-group run can draw the same value, so this is not proof of the group.">matches fixed group ${esc(sec.fixed)}</span>`:'<span class="chip">random group</span>'}`:''}</span>
      <a class="btn" href="/api/vcd?t=${encodeURIComponent(t.name)}&f=${encodeURIComponent(f)}" download="${esc(t.name+'_'+f)}">Download VCD</a></div>
    <div class="wv-wrap"><aside class="wv-side"><input type="search" id="wvFilt" placeholder="Filter signals" value="${esc(W.filter)}" aria-label="filter signals">
      <div class="row" style="margin:6px 0"><button class="btn" type="button" data-p="def">Ports + registers</button><button class="btn" type="button" data-p="all">All</button><button class="btn" type="button" data-p="none">None</button></div>
      <div id="wvList" class="wv-list"></div></aside><div class="wv-main"><div class="wv-canvas" id="wvCanvas"></div><div class="wv-pnl" id="wvPnl" aria-live="polite"></div></div></div>`;
  $('#wvPrev').onclick=async()=>{W.idx=(W.idx-1+files.length)%files.length;await loadVcd();drawWaves();};
  $('#wvNext').onclick=async()=>{W.idx=(W.idx+1)%files.length;await loadVcd();drawWaves();};
  $('#wvFile').onchange=async e=>{W.idx=+e.target.value;await loadVcd();drawWaves();};
  $('#wvFilt').oninput=e=>{W.filter=e.target.value;drawList(w);};
  $$('[data-p]',body).forEach(b=>b.onclick=()=>{const p=b.dataset.p;W.sel=p==='all'?new Set(w.signals.map(s=>s.name)):p==='none'?new Set():defaultSel(w);drawList(w);drawWave(w);});
  drawList(w);drawWave(w);}
function drawList(w){const W=st.wv,el=$('#wvList');const groups={in:'Inputs',reg:'Registers',out:'Outputs',wire:'Internal wires'};const f=W.filter.toLowerCase();
  el.innerHTML=Object.entries(groups).map(([k,l])=>{const ss=w.signals.filter(s=>sigClass(s.name)===k&&(!f||s.name.toLowerCase().includes(f)));
    const clk=((W.info||{}).config||{}).hardware?.clock_signal_name;return ss.length?`<div class="lbl">${l}</div>`+ss.map(s=>`<label><input type="checkbox" data-s="${esc(s.name)}"${W.sel.has(s.name)?' checked':''}> <span>${esc(s.name)}${s.name===clk?' <small class="meta">(clock, sampled at its own edge)</small>':''}</span></label>`).join(''):'';}).join('')||'<p class="meta">No match.</p>';
  $$('input[data-s]',el).forEach(c=>c.onchange=()=>{c.checked?W.sel.add(c.dataset.s):W.sel.delete(c.dataset.s);drawWave(w);});}
function drawWave(w){const W=st.wv,el=$('#wvCanvas');el.innerHTML='';const g=st.graph;
  const order={in:0,reg:1,wire:2,out:3};const rows=w.signals.filter(s=>W.sel.has(s.name)).sort((a,b)=>order[sigClass(a.name)]-order[sigClass(b.name)]);
  if(!rows.length){el.innerHTML='<p class="empty">Tick signals on the left.</p>';return;}
  const NW=Math.min(200,Math.max(90,...rows.map(r=>r.name.length*7.6+16))),CW=70,RH=30,TOP=30,n=w.cycles,Wd=NW+n*CW+12,Hd=TOP+rows.length*RH+8;
  const svg=S('svg',{viewBox:`0 0 ${Wd} ${Hd}`,width:Wd,height:Hd,role:'img','aria-label':'waveforms, one value per clock cycle'},el);
  for(let k=0;k<n;k++){const x=NW+k*CW;if(W.cyc===k)S('rect',{x,y:0,width:CW,height:Hd,style:'fill:var(--t-peach)'},svg);
    S('line',{x1:x,x2:x,y1:TOP-6,y2:Hd,style:'stroke:var(--line);stroke-dasharray:3 3'},svg);
    const c=txt(svg,x+CW/2,18,'cycle '+(k+1),{anchor:'middle',size:12,c:'--muted',w:600});c.style.cursor='pointer';c.addEventListener('click',()=>{W.cyc=W.cyc===k?null:k;drawWave(w);});}
  rows.forEach((s,r)=>{const y=TOP+r*RH,hi=y+7,lo=y+RH-7,col=g&&st.graphFor===W.t&&st.schem.color!=='plain'?(DOM[domainOf(g,s.name)]||['--ink2'])[0]:'--ink2';
    if(r%2)S('rect',{x:0,y,width:Wd,height:RH,style:'fill:var(--surface2);opacity:.45'},svg);
    const nm=txt(svg,6,y+RH/2+4,s.name.length>26?s.name.slice(0,25)+'…':s.name,{size:12.5,w:600,c:sigClass(s.name)==='in'||sigClass(s.name)==='out'?'--ink':'--ink2'});
    nm.setAttribute('data-tip',`${s.name} · ${{in:'input',out:'output',reg:'register output',wire:'internal wire'}[sigClass(s.name)]}${g?' · '+domLabel(g,s.name):''} · click: open its cone in the schematic`);nm.style.cursor='pointer';
    nm.addEventListener('click',()=>{Object.assign(st.schem,{mode:'cone',net:s.name,probe:null,ext:[],expand:new Set(),sel:null});st.tab='schem';store.set('tab','schem');drawTabs();openSchem();});
    if(s.width===1){let d='',prev=null;s.vals.forEach((v,k)=>{const x0=NW+k*CW,x1=x0+CW,yy=v==='1'?hi:v==='0'?lo:(hi+lo)/2;
        if(prev==null)d+=`M${x0} ${yy}`;else d+=` V${yy}`;d+=` H${x1}`;prev=yy;
        if(v==='1')S('rect',{x:x0,y:hi,width:CW,height:lo-hi,style:`fill:var(${col});opacity:.14`},svg);
        S('rect',{x:x0,y,width:CW,height:RH,style:'fill:transparent','data-tip':`${s.name} in cycle ${k+1} = ${v}`},svg);});
      S('path',{d,style:`fill:none;stroke:var(${col});stroke-width:2`},svg);}
    else s.vals.forEach((v,k)=>{const x0=NW+k*CW+2,x1=x0+CW-4,h=/^[01]+$/.test(v)?parseInt(v,2).toString(16).toUpperCase():v;
      S('path',{d:`M${x0} ${(hi+lo)/2} L${x0+5} ${hi} H${x1-5} L${x1} ${(hi+lo)/2} L${x1-5} ${lo} H${x0+5} Z`,style:`fill:var(--surface);stroke:var(${col});stroke-width:1.5`,'data-tip':`${s.name} in cycle ${k+1} = ${v} (h${h})`},svg);
      txt(svg,(x0+x1)/2,(hi+lo)/2+4,'h'+h,{anchor:'middle',size:12,c:'--ink'});});});
  S('line',{x1:NW-1,x2:NW-1,y1:0,y2:Hd,style:'stroke:var(--ink2)'},svg);
  const pnl=$('#wvPnl');if(W.cyc==null){pnl.innerHTML='<div class="meta">Click a cycle number to list every ticked signal in that cycle. Click a signal name to open its cone in the schematic.</div>';return;}
  pnl.innerHTML=`<h4>Cycle ${W.cyc+1}</h4><table class="wv-vals">${rows.map(s=>{const ch=W.cyc>0&&s.vals[W.cyc]!==s.vals[W.cyc-1];return`<tr class="${ch?'chg':''}"><td class="mono">${esc(s.name)}</td><td class="mono">${esc(s.vals[W.cyc])}</td><td class="meta">${W.cyc>0?'was '+esc(s.vals[W.cyc-1]):''}</td></tr>`}).join('')}</table>
    <p class="meta">Highlighted: changed since the cycle before. A probe on a register sees this value and the one before (transitional leakage).</p>`;}
