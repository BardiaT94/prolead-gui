/* ===== Schematic view: layered layout of the gate netlist, drawn in SVG ===== */
st.schem={mode:'cone',net:'',probe:null,ext:[],expand:new Set(),color:'domain',sel:null};
st.graph=null;st.graphFor=null;

/* ----- graph model ----- */
const SC={cell:{w:46,h:36},dff:{w:54,h:58},gap:96,vgap:26,port:{h:26}};
const isNum=n=>/^_\d+_$/.test(n);
const isConst=n=>/^\d+'[bhd][0-9a-fA-FxXzZ]+$/.test(n);
const baseOf=n=>String(n).replace(/\[.*\]$/,'');
const stripProbe=n=>String(n).replace(/^\\/,'').replace(/\(\d+\)$/,'').trim();
function gIndex(g){if(g._ix)return g._ix;const drv={},loads={};
  g.cells.forEach((c,i)=>{c.id='c'+i;c.outs.forEach(([p,n])=>drv[n]=c);c.ins.forEach(([p,n])=>(loads[n]=loads[n]||[]).push(c));});
  const ins=new Set(g.ports.filter(p=>p.dir==='input').map(p=>p.name)),outs=new Set(g.ports.filter(p=>p.dir==='output').map(p=>p.name));
  return g._ix={drv,loads,ins,outs};}
/* which input shares a net depends on, through registers too */
function inputClass(g,n){const b=baseOf(n);if(b===g.clock)return'clk';const m=b.match(/_sh(\d+)$/);if(m)return's'+m[1];if(g.random.includes(b))return'r';return'p';}
function support(g,net,memo=g._sup||(g._sup={}),stack=new Set()){if(memo[net])return memo[net];const ix=gIndex(g);const s=new Set();
  if(stack.has(net))return s;stack.add(net);const c=ix.drv[net];
  if(!c){if(!isConst(net))s.add(net);}else c.ins.forEach(([p,n])=>support(g,n,memo,stack).forEach(x=>s.add(x)));
  stack.delete(net);return memo[net]=s;}
function domainOf(g,net){const cls=new Set([...support(g,net)].map(n=>inputClass(g,n)));const sh=[...cls].filter(c=>/^s\d/.test(c));
  if(sh.length>1)return'both';if(sh[0]==='s0')return's0';if(sh[0]==='s1')return's1';if(sh.length)return'both';return cls.has('r')?'r':'p';}
const DOM={s0:['--blue','share 0 only'],s1:['--mauve','share 1 only'],both:['--red','share 0 and share 1 (needs a fresh random bit in between)'],r:['--green','random bits only'],p:['--muted','public or constant']};

/* pick the cells to draw */
function viewCells(g){const ix=gIndex(g),S=st.schem;
  if(S.mode==='all')return{cells:g.cells.slice(),sinks:[...ix.outs]};
  const keep=new Set(),todo=[S.net],seen=new Set();
  while(todo.length){const n=todo.pop();if(seen.has(n))continue;seen.add(n);const c=ix.drv[n];if(!c)continue;keep.add(c);
    if(c.reg&&!S.expand.has(c.inst))continue;
    c.ins.forEach(([p,m])=>{if(!isConst(m))todo.push(m)});}
  return{cells:[...keep],sinks:[S.net]};}

/* ----- layout: layers by longest path, barycentre ordering, dummy nodes for long edges ----- */
function layout(g){const ix=gIndex(g),{cells,sinks}=viewCells(g),S=st.schem;
  const nodes=[],byId={},drvNode={};
  const add=n=>{nodes.push(n);byId[n.id]=n;return n;};
  cells.forEach(c=>{const reg=c.reg,k=c.kind.replace(/\d+$/,''),nin=c.ins.length;
    const w=reg?SC.dff.w:(k==='not'||k==='buf')?34:SC.cell.w,h=reg?SC.dff.h:Math.max(SC.cell.h,nin*16+6);
    const shown=reg&&S.mode==='cone'&&!S.expand.has(c.inst)?[]:c.ins;
    const n=add({id:c.id,cell:c,kind:reg?'dff':k,w,h,pt:reg?18:4,pb:reg?20:4,ins:shown.map(([p,m])=>({pin:p,net:m})),outs:c.outs.map(([p,m])=>({pin:p,net:m}))});
    c.outs.forEach(([p,m])=>drvNode[m]=n);});
  /* sources that are not cells: inputs and constants */
  nodes.slice().forEach(n=>n.ins.forEach(i=>{if(drvNode[i.net])return;const id=(isConst(i.net)?'k:':'in:')+i.net+(isConst(i.net)?':'+n.id+i.pin:'');
    if(!byId[id]){const lbl=isConst(i.net)?i.net.replace(/^1'[bh]/,''):i.net;const src=add({id,kind:isConst(i.net)?'const':'in',label:lbl,w:isConst(i.net)?22:Math.max(52,lbl.length*8+26),h:SC.port.h,ins:[],outs:[{pin:'',net:i.net}]});drvNode[i.net]=src;}
    else drvNode[i.net]=drvNode[i.net]||byId[id];}));
  /* sinks: output ports, or the probe */
  sinks.forEach(s=>{const lbl=S.mode==='cone'?(S.probe||s):s;add({id:'out:'+s,kind:S.mode==='cone'?'probe':'out',label:lbl,w:Math.max(52,lbl.length*8+30),h:SC.port.h,ins:[{pin:'',net:s}],outs:[]});
    if(!drvNode[s]){const src=add({id:'in:'+s,kind:'in',label:s,w:Math.max(52,s.length*8+26),h:SC.port.h,ins:[],outs:[{pin:'',net:s}]});drvNode[s]=src;}});
  /* edges */
  const edges=[];nodes.forEach(n=>n.ins.forEach((i,k)=>{const s=drvNode[i.net];if(s)edges.push({s,t:n,net:i.net,k});}));
  /* break cycles (feedback through registers) with a DFS */
  const out={};edges.forEach(e=>(out[e.s.id]=out[e.s.id]||[]).push(e));
  const state={},back=new Set();const dfs=n=>{state[n.id]=1;(out[n.id]||[]).forEach(e=>{if(state[e.t.id]===1)back.add(e);else if(!state[e.t.id])dfs(e.t);});state[n.id]=2;};
  nodes.filter(n=>!n.ins.length).forEach(dfs);nodes.forEach(n=>{if(!state[n.id])dfs(n);});
  const fw=edges.filter(e=>!back.has(e));
  /* longest-path layers */
  const L={};const inE={};fw.forEach(e=>(inE[e.t.id]=inE[e.t.id]||[]).push(e));
  const lay=n=>{if(L[n.id]!=null)return L[n.id];L[n.id]=0;let v=0;(inE[n.id]||[]).forEach(e=>v=Math.max(v,lay(e.s)+1));return L[n.id]=v;};
  nodes.forEach(lay);
  const maxL=Math.max(0,...Object.values(L));nodes.forEach(n=>{if(n.kind==='out'||n.kind==='probe')L[n.id]=maxL;});
  /* pull sources right next to their first load */
  nodes.filter(n=>(n.kind==='in'||n.kind==='const')).forEach(n=>{const ts=(out[n.id]||[]).filter(e=>!back.has(e)).map(e=>L[e.t.id]);if(ts.length)L[n.id]=Math.max(0,Math.min(...ts)-1);});
  /* dummy chains per net and layer */
  const hops=[];const dummies={};
  fw.forEach(e=>{let a=L[e.s.id],b=L[e.t.id];let prev=e.s;
    for(let l=a+1;l<b;l++){const key=e.net+'@'+l+'@'+e.s.id;let d=dummies[key];if(!d){d=dummies[key]=add({id:'d:'+key,kind:'dummy',w:0,h:2,ins:[],outs:[],net:e.net});L[d.id]=l;}
      hops.push({s:prev,t:d,net:e.net,k:0,dum:true});prev=d;}
    hops.push({s:prev,t:e.t,net:e.net,k:e.k});});
  const uniq={};const H_=hops.filter(h=>{const key=h.s.id+'>'+h.t.id+'>'+h.k+'>'+h.net;if(uniq[key])return false;return uniq[key]=1;});
  /* layer lists and ordering */
  const layers=[];nodes.forEach(n=>(layers[L[n.id]]=layers[L[n.id]]||[]).push(n));for(let i=0;i<layers.length;i++)layers[i]=layers[i]||[];
  layers.forEach(ls=>ls.forEach((n,i)=>n.o=i));
  const pre={},suc={};H_.forEach(h=>{(pre[h.t.id]=pre[h.t.id]||[]).push(h.s);(suc[h.s.id]=suc[h.s.id]||[]).push(h.t);});
  const bary=(n,nb)=>{const a=nb[n.id];return a&&a.length?a.reduce((x,m)=>x+m.o,0)/a.length:n.o;};
  for(let it=0;it<8;it++){const down=it%2===0;const order=down?layers.map((_,i)=>i):layers.map((_,i)=>layers.length-1-i);
    order.forEach(i=>{const ls=layers[i];ls.forEach(n=>n.b=bary(n,down?pre:suc));ls.sort((x,y)=>x.b-y.b);ls.forEach((n,k)=>n.o=k);});}
  /* x by layer, y by priority placement */
  let x=20;const lx=[],lw=[];layers.forEach((ls,i)=>{const w=Math.max(0,...ls.map(n=>n.w));lx[i]=x;lw[i]=w;x+=w+SC.gap;});
  nodes.forEach(n=>{const l=L[n.id];n.x=lx[l]+(lw[l]-n.w)/(n.kind==='in'||n.kind==='const'?1:2);});
  const pt=n=>n.pt||0,pb=n=>n.pb||0;
  layers.forEach(ls=>{let y=20;ls.forEach(n=>{n.y=y+pt(n);y=n.y+n.h+pb(n)+SC.vgap;});});
  const pinY=(n,net,side)=>{if(side==='out')return n.y+n.h/2;const k=n.ins.findIndex(i=>i.net===net);return pinIn(n,k);};
  for(let it=0;it<6;it++){layers.forEach((ls,li)=>{const want=ls.map(n=>{const ps=(pre[n.id]||[]).map(p=>p.y+p.h/2),ss=(suc[n.id]||[]).map(s=>s.y+s.h/2);const a=it%2?ss:ps;const all=a.length?a:ps.concat(ss);return all.length?all.reduce((u,v)=>u+v,0)/all.length-n.h/2:n.y;});
      ls.forEach((n,k)=>n.y=want[k]);for(let k=1;k<ls.length;k++){const m=ls[k-1].y+ls[k-1].h+pb(ls[k-1])+SC.vgap+pt(ls[k]);if(ls[k].y<m)ls[k].y=m;}
      for(let k=ls.length-2;k>=0;k--){const m=ls[k+1].y-pt(ls[k+1])-SC.vgap-pb(ls[k])-ls[k].h;if(ls[k].y>m)ls[k].y=m;}});}
  const minY=Math.min(...nodes.map(n=>n.y-(n.pt||0)));nodes.forEach(n=>n.y+=30-minY);
  void pinY;
  return{nodes,hops:H_,layers,lx,lw,L,W:x,H:Math.max(...nodes.map(n=>n.y+n.h))+40};}
function pinIn(n,k){const c=n.ins.length;if(n.kind==='dff')return n.y+18;if(c<=1)return n.y+n.h/2;return n.y+6+(n.h-12)*(k+.5)/c;}
function pinOut(n){if(n.kind==='dff')return{x:n.x+n.w,y:n.y+18};const bub=/^(nand|nor|xnor|not)$/.test(n.kind)?8:0;return{x:n.x+n.w+bub,y:n.y+n.h/2};}

/* ----- drawing ----- */
function shape(gr,n,cls){const w=n.w,h=n.h,x=n.x,y=n.y,k=n.kind,st_=`fill:var(--surface);stroke:var(${cls||'--ink'});stroke-width:1.6`;
  const P=d=>S('path',{d,transform:`translate(${x},${y})`,style:st_},gr);
  if(k==='and'||k==='nand')P(`M0 0 H${w-h/2} A${h/2} ${h/2} 0 0 1 ${w-h/2} ${h} H0 Z`);
  else if(k==='or'||k==='nor'||k==='xor'||k==='xnor'){const o=k.startsWith('x')?7:0;P(`M${o} 0 Q${w*0.32+o} ${h/2} ${o} ${h} Q${w*0.62} ${h} ${w} ${h/2} Q${w*0.62} 0 ${o} 0 Z`);
    if(o)S('path',{d:`M0 0 Q${w*0.32} ${h/2} 0 ${h}`,transform:`translate(${x},${y})`,style:`fill:none;stroke:var(${cls||'--ink'});stroke-width:1.6`},gr);}
  else if(k==='not'||k==='buf')P(`M0 0 L${w} ${h/2} L0 ${h} Z`);
  else if(k==='mux')P(`M0 0 L${w} ${h*0.22} L${w} ${h*0.78} L0 ${h} Z`);
  else if(k==='dff'){P(`M0 0 H${w} V${h} H0 Z`);S('path',{d:`M0 ${h-17} L9 ${h-11} L0 ${h-5}`,transform:`translate(${x},${y})`,style:`fill:none;stroke:var(${cls||'--ink'});stroke-width:1.4`},gr);
    txt(gr,x+5,y+22,'D',{size:12,c:'--muted'});txt(gr,x+w-5,y+22,'Q',{size:12,c:'--muted',anchor:'end'});}
  else{P(`M0 0 H${w} V${h} H0 Z`);txt(gr,x+w/2,y+h/2+4,n.cell?n.cell.type:k,{size:12,anchor:'middle',c:'--ink2'});}
  if(/^(nand|nor|xnor|not)$/.test(k))S('circle',{cx:x+w+4,cy:y+h/2,r:4,style:st_},gr);}
function netColor(g,net){if(st.schem.color!=='domain')return'--ink2';return DOM[domainOf(g,net)][0];}
function drawSchem(){const t=T();const S_=st.schem,g=st.graph;
  $('#view').innerHTML=head(t)+`<div class="row" id="scTools"></div><div class="row" id="scNet"></div>
    <div id="scNote"></div><div class="schem-wrap"><div class="schem" id="schem" tabindex="0" aria-label="Schematic. Drag to pan, wheel to zoom."></div><aside class="schem-side" id="scSide" aria-live="polite"></aside></div><div id="scLegend" class="legend"></div>`;
  if(!g){$('#schem').innerHTML='<p class="empty">Loading the netlist…</p>';return;}
  const tl=$('#scTools');H('label',{},tl,'View:');seg(tl,['Cone of a wire','Whole netlist'],i=>{S_.mode=i?'all':'cone';S_.sel=null;drawSchem();},S_.mode==='all'?1:0);
  H('label',{},tl,'Colour:');seg(tl,['Share domain','Plain'],i=>{S_.color=i?'plain':'domain';drawSchem();},S_.color==='domain'?0:1);
  const fit=H('button',{class:'btn',type:'button'},tl,'Fit');const zi=H('button',{class:'btn',type:'button','aria-label':'zoom in'},tl,'+');const zo=H('button',{class:'btn',type:'button','aria-label':'zoom out'},tl,'−');
  const dl=H('button',{class:'btn',type:'button'},tl,'Download SVG');
  if(S_.mode==='cone'){const nr=$('#scNet');H('label',{},nr,'Wire:');const ix=gIndex(g);const nets=[...new Set([...Object.keys(ix.drv),...ix.ins])].sort();
    const inp=H('input',{type:'text',list:'scNets',value:S_.net,spellcheck:'false',style:'width:240px;font-family:var(--f-mono)','aria-label':'wire name'},nr);H('datalist',{id:'scNets'},nr).innerHTML=nets.map(n=>`<option value="${esc(n)}">`).join('');
    const go=H('button',{class:'btn primary',type:'button'},nr,'Show cone');go.onclick=()=>{S_.net=stripProbe(inp.value);S_.probe=null;S_.ext=[];S_.expand=new Set();S_.sel=null;drawSchem();};
    inp.onkeydown=e=>{if(e.key==='Enter')go.click();};
    if(S_.expand.size){const cl=H('button',{class:'btn',type:'button'},nr,'Collapse registers');cl.onclick=()=>{S_.expand=new Set();drawSchem();};}
    if(!S_.net||(!ix.drv[S_.net]&&!ix.ins.has(S_.net))){$('#schem').innerHTML=`<p class="empty">${S_.net?`No wire called <code>${esc(S_.net)}</code> in this netlist.`:'Pick a wire, or press Trace on a probe in Results.'}</p>`;drawLegend();return;}}
  if(S_.probe)$('#scNote').innerHTML=`<div class="note">Probe <code>${esc(S_.probe)}</code> from the last run. Highlighted in peach: what PROLEAD says this probe sees (${S_.ext.map(e=>`<code>${esc(e)}</code>`).join(' ')}). Click a register's <b>expand</b> to see what drives it.</div>`;
  const lay=layout(g);const box=$('#schem');
  const svg=S('svg',{class:'schsvg',role:'img','aria-label':'gate-level schematic'},box);const root=S('g',{},svg);
  const extNets=new Set(S_.ext.map(stripProbe));
  /* wires: orthogonal, channel per net inside each gap */
  const wires=S('g',{},root),hl=S('g',{},root);root.insertBefore(hl,wires);
  const chan={};lay.hops.forEach(h=>{const l=lay.L[h.s.id];const key=l+'|'+h.net+'|'+h.s.id;if(chan[key]==null){const used=Object.keys(chan).filter(k=>k.startsWith(l+'|')).length;chan[key]=used;}});
  const groups={};lay.hops.forEach(h=>{const key=h.s.id+'|'+h.net;(groups[key]=groups[key]||[]).push(h);});
  Object.values(groups).forEach(hs=>{const s=hs[0].s,net=hs[0].net,l=lay.L[s.id];const p0=s.kind==='dummy'?{x:s.x,y:s.y}:s.kind==='in'||s.kind==='const'?{x:s.x+s.w,y:s.y+s.h/2}:pinOut(s);
    const cx=Math.min(lay.lx[l]+lay.lw[l]+14+(chan[l+'|'+net+'|'+s.id]%9)*8,lay.lx[l]+lay.lw[l]+SC.gap-12);
    const col=netColor(g,net),on=extNets.has(net)||net===S_.net,sel=S_.sel&&S_.sel.net===net;
    let d='';hs.forEach(h=>{const t=h.t;const y1=t.kind==='dummy'?t.y:t.kind==='out'||t.kind==='probe'?t.y+t.h/2:pinIn(t,h.k);const x1=t.kind==='dummy'?t.x:t.x;
      d+=`M${p0.x} ${p0.y} H${cx} V${y1} H${x1} `;});
    if(on)S('path',{d,style:'fill:none;stroke:var(--peach);stroke-width:9;stroke-opacity:.45;stroke-linejoin:round'},hl);
    const pth=S('path',{d,class:'wire','data-net':net,style:`fill:none;stroke:var(${sel?'--ink':col});stroke-width:${sel?3:on?2.4:1.6}`},wires);
    pth.setAttribute('data-tip',`${net} · ${domLabel(g,net)}`);
    if(hs.length>1)S('circle',{cx,cy:p0.y,r:3,style:`fill:var(${col})`},wires);
    if(!isNum(net)&&s.kind!=='in'&&s.kind!=='dummy'&&s.kind!=='dff')txt(wires,p0.x+4,p0.y-5,net,{size:12,c:'--ink2'});});
  /* nodes */
  const ng=S('g',{},root);
  lay.nodes.forEach(n=>{if(n.kind==='dummy')return;const gr=S('g',{class:'node','data-id':n.id},ng);
    if(n.kind==='in'||n.kind==='const'){const col=n.kind==='in'?netColor(g,n.outs[0].net):'--muted',on=extNets.has(n.outs[0].net);
      S('path',{d:`M${n.x} ${n.y} H${n.x+n.w-10} L${n.x+n.w} ${n.y+n.h/2} L${n.x+n.w-10} ${n.y+n.h} H${n.x} Z`,style:`fill:var(${on?'--t-peach':'--surface2'});stroke:var(${on?'--peach':col});stroke-width:${on?2.4:1.4}`},gr);
      txt(gr,n.x+8,n.y+n.h/2+4,n.label,{size:12.5,w:600,c:'--ink'});gr.setAttribute('data-tip',`input ${n.label} · ${n.kind==='in'?inputLabel(g,n.label):'constant'}`);}
    else if(n.kind==='out'||n.kind==='probe'){const pr=n.kind==='probe';
      S('path',{d:`M${n.x+10} ${n.y} H${n.x+n.w} V${n.y+n.h} H${n.x+10} L${n.x} ${n.y+n.h/2} Z`,style:`fill:var(${pr?'--t-red':'--surface2'});stroke:var(${pr?'--red':'--ink2'});stroke-width:${pr?2:1.4}`},gr);
      txt(gr,n.x+16,n.y+n.h/2+4,n.label,{size:12.5,w:700,c:pr?'--red':'--ink'});}
    else{const c=n.cell,on=c.outs.some(([p,m])=>extNets.has(m)),sel=S_.sel&&S_.sel.cell===c;
      if(on)S('rect',{x:n.x-5,y:n.y-5,width:n.w+10+(n.kind==='dff'?0:8),height:n.h+10,rx:8,style:'fill:var(--t-peach);stroke:var(--peach);stroke-width:1.5'},gr);
      shape(gr,n,sel?'--teal':null);gr.setAttribute('data-tip',`${c.type} ${c.inst}${c.reg?' · register':''} → ${c.outs.map(o=>o[1]).join(', ')}`);
      if(c.reg){txt(gr,n.x+n.w/2,n.y+n.h+15,c.outs[0][1],{size:12,anchor:'middle',w:600,c:'--ink'});
        if(S_.mode==='cone'&&c.ins.length){const ex=S_.expand.has(c.inst);const bt=txt(gr,n.x+n.w/2,n.y-6,ex?'collapse':'expand ◂',{size:12,anchor:'middle',c:'--blue',w:600});bt.classList.add('lnk');
          bt.addEventListener('click',e=>{e.stopPropagation();ex?S_.expand.delete(c.inst):S_.expand.add(c.inst);drawSchem();});}}}
    gr.addEventListener('click',()=>{S_.sel=n.cell?{cell:n.cell}:{net:(n.outs[0]||n.ins[0]).net};drawSchem();});});
  wires.addEventListener('click',e=>{const p=e.target.closest('[data-net]');if(p){S_.sel={net:p.getAttribute('data-net')};drawSchem();}});
  /* pan and zoom */
  const vw=()=>box.clientWidth||900,vh=()=>box.clientHeight||520;
  const z=st.schemZoom&&st.schemZoom.key===viewKey()?st.schemZoom:{key:viewKey(),s:1,tx:0,ty:0,fitted:false};st.schemZoom=z;
  const apply=()=>root.setAttribute('transform',`translate(${z.tx},${z.ty}) scale(${z.s})`);
  const doFit=(minS)=>{z.s=Math.max(minS,Math.min(1.3,vw()/lay.W,vh()/lay.H));const ww=lay.W*z.s,hh=lay.H*z.s;
    z.tx=ww<=vw()?(vw()-ww)/2:(S_.mode==='cone'?vw()-ww:0);z.ty=hh<=vh()?(vh()-hh)/2:0;apply();};
  svg.setAttribute('width','100%');svg.setAttribute('height','100%');
  if(!z.fitted){doFit(S_.mode==='cone'?0.7:0.85);z.fitted=true;}else apply();
  fit.onclick=()=>doFit(0.1);zi.onclick=()=>zoomAt(1.25,vw()/2,vh()/2);zo.onclick=()=>zoomAt(0.8,vw()/2,vh()/2);
  function zoomAt(f,cx,cy){const s2=Math.max(0.1,Math.min(4,z.s*f));z.tx=cx-(cx-z.tx)*s2/z.s;z.ty=cy-(cy-z.ty)*s2/z.s;z.s=s2;apply();}
  box.addEventListener('wheel',e=>{e.preventDefault();const r=box.getBoundingClientRect();zoomAt(e.deltaY<0?1.12:0.89,e.clientX-r.left,e.clientY-r.top);},{passive:false});
  let drag=null;box.addEventListener('pointerdown',e=>{if(e.target.closest('.node,.wire'))return;drag={x:e.clientX,y:e.clientY,tx:z.tx,ty:z.ty};box.setPointerCapture(e.pointerId);box.classList.add('grab');});
  box.addEventListener('pointermove',e=>{if(!drag)return;z.tx=drag.tx+e.clientX-drag.x;z.ty=drag.ty+e.clientY-drag.y;apply();});
  box.addEventListener('pointerup',()=>{drag=null;box.classList.remove('grab');});
  box.addEventListener('keydown',e=>{const m={ArrowLeft:[40,0],ArrowRight:[-40,0],ArrowUp:[0,40],ArrowDown:[0,-40]}[e.key];if(m){z.tx+=m[0];z.ty+=m[1];apply();e.preventDefault();}else if(e.key==='+'||e.key==='=')zi.click();else if(e.key==='-')zo.click();});
  dl.onclick=()=>downloadSvg(svg,lay);
  drawScSide(g);drawLegend();}
const viewKey=()=>st.sel+'|'+st.schem.mode+'|'+st.schem.net+'|'+[...st.schem.expand].join(',');
function inputLabel(g,n){const c=inputClass(g,n);return c==='clk'?'clock':c==='r'?'fresh random bit (always_random_inputs)':c==='p'?'public input':'share '+c.slice(1);}
function domLabel(g,net){return DOM[domainOf(g,net)][1];}
function drawLegend(){const el=$('#scLegend');if(!el)return;
  el.innerHTML=st.schem.color==='domain'?`<b>Wire colour</b> = which input shares the wire depends on (structurally, through registers): `+Object.entries(DOM).map(([k,[c,l]])=>`<span><i style="background:var(${c})"></i>${esc(l)}</span>`).join('')+`<span><i style="background:var(--peach);opacity:.5;height:8px"></i>what the probe sees</span>`:
    'Drag to pan, wheel or + / − to zoom, click a gate or wire for details. Peach: what the probe sees.';}
function drawScSide(g){const el=$('#scSide');if(!el)return;const s=st.schem.sel,ix=gIndex(g);
  if(!s){el.innerHTML=`<h4>Details</h4><p class="meta">Click a gate, register or wire.</p><p class="meta">${g.cells.length} cells in <code>${esc(g.top)}</code>, ${g.cells.filter(c=>c.reg).length} of them registers.</p>`;return;}
  const supTxt=net=>{const sp=[...support(g,net)].sort();return sp.length?sp.map(n=>`<code>${esc(n)}</code>`).join(' '):'none (constant)';};
  if(s.cell){const c=s.cell;el.innerHTML=`<h4>${esc(c.type)} <span class="meta">${esc(c.inst)}</span></h4>${c.reg?'<p class="meta">Register: glitch extension stops here; a probe on its output sees two consecutive values.</p>':''}
    <div class="lbl">Inputs</div><ul>${c.ins.map(([p,n])=>`<li><code>${esc(p)}</code> ← <a href="#" data-net="${esc(n)}">${esc(n)}</a></li>`).join('')}${c.clk?`<li><code>clock</code> ← ${esc(c.clk)}</li>`:''}</ul>
    <div class="lbl">Output</div><ul>${c.outs.map(([p,n])=>`<li><code>${esc(p)}</code> → <a href="#" data-net="${esc(n)}">${esc(n)}</a><div class="meta">${esc(domLabel(g,n))}</div></li>`).join('')}</ul>
    <div class="lbl">Depends on inputs</div><p>${supTxt(c.outs[0][1])}</p>`;}
  else{const n=s.net,d=ix.drv[n],ld=ix.loads[n]||[];el.innerHTML=`<h4 class="mono">${esc(n)}</h4><p class="meta">${esc(domLabel(g,n))}</p>
    <div class="lbl">Driven by</div><p>${d?`${esc(d.type)} <code>${esc(d.inst)}</code>`:ix.ins.has(n)?'input port ('+esc(inputLabel(g,n))+')':'–'}</p>
    <div class="lbl">Feeds</div><ul>${ld.map(c=>`<li>${esc(c.type)} <code>${esc(c.inst)}</code></li>`).join('')||'<li>nothing (output or unused)</li>'}</ul>
    <div class="lbl">Depends on inputs</div><p>${supTxt(n)}</p>`;}
  const wb=H('button',{class:'btn',type:'button',style:'margin-inline-end:6px'},el,'Show in waveforms');wb.onclick=()=>{const net=s.cell?s.cell.outs[0][1]:s.net;if(st.wv.t===st.sel&&st.wv.sel)st.wv.sel.add(net);else{st.wv.t=null;st.wv.pending=net;}st.tab='waves';store.set('tab','waves');drawTabs();openWaves();};
  const b=H('button',{class:'btn',type:'button'},el,'Show the cone of this');b.onclick=()=>{st.schem.mode='cone';st.schem.net=s.cell?s.cell.outs[0][1]:s.net;st.schem.probe=null;st.schem.ext=[];st.schem.expand=new Set();st.schem.sel=null;drawSchem();};
  $$('a[data-net]',el).forEach(a=>a.onclick=e=>{e.preventDefault();st.schem.sel={net:a.dataset.net};drawSchem();});}
function downloadSvg(svg,lay){const c=svg.cloneNode(true);c.setAttribute('xmlns','http://www.w3.org/2000/svg');c.setAttribute('viewBox',`0 0 ${lay.W} ${lay.H}`);c.setAttribute('width',lay.W);c.setAttribute('height',lay.H);
  c.firstChild.removeAttribute('transform');
  c.querySelectorAll('[style]').forEach(e=>e.setAttribute('style',e.getAttribute('style').replace(/var\((--[\w-]+)\)/g,(m,v)=>css(v))));
  c.querySelectorAll('text').forEach(e=>e.setAttribute('font-family','Exo 2, Segoe UI, sans-serif'));
  c.insertBefore(Object.assign(document.createElementNS(NS,'rect'),{}),c.firstChild).setAttribute('style',`fill:${css('--bg')}`);c.firstChild.setAttribute('width',lay.W);c.firstChild.setAttribute('height',lay.H);
  const blob=new Blob([new XMLSerializer().serializeToString(c)],{type:'image/svg+xml'});const a=H('a',{href:URL.createObjectURL(blob),download:`${st.sel}_${st.schem.mode==='all'?'netlist':st.schem.net.replace(/\W/g,'_')}.svg`},document.body);a.click();a.remove();toast('SVG downloaded');}
async function openSchem(){const t=T();if(st.graphFor!==t.name){st.graph=null;drawSchem();try{st.graph=await api('/api/graph?t='+encodeURIComponent(t.name));st.graphFor=t.name;}catch(e){toast('Netlist: '+e.message);}}
  if(!st.schem.net&&st.graph){const o=st.graph.output_shares[0]||(st.graph.ports.find(p=>p.dir==='output')||{}).name;st.schem.net=o||'';}
  drawSchem();}
