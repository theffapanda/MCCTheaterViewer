// Interactive Stats workspace. All values come from recorded replay evidence.
(function(root,factory){
  const data=typeof module==='object'&&module.exports?require('./match-analysis-data.js'):root.HaloMatchAnalysisData;
  const api=factory(data);
  if(typeof module==='object'&&module.exports)module.exports=api;else root.HaloMatchAnalysis=api;
})(globalThis,function(Data){
  'use strict';
  const el=(tag,cls,text)=>{const node=document.createElement(tag);if(cls)node.className=cls;if(text!==undefined)node.textContent=text;return node;};
  const button=(text,cls,fn)=>{const node=el('button',cls,text);node.type='button';if(fn)node.onclick=fn;return node;};
  const put=(node,text)=>{if(node.textContent!==text)node.textContent=text;};
  const finite=Number.isFinite;
  const num=value=>finite(value)?Math.round(value).toLocaleString():'—';
  const approx=value=>finite(value)?'≈ '+num(value):'—';
  const kd=row=>row&&finite(row.kills)&&finite(row.deaths)?`${num(row.kills)} / ${num(row.deaths)}`:'—';
  const svgNode=(name,attrs={},text)=>{const node=document.createElementNS('http://www.w3.org/2000/svg',name);for(const [key,value] of Object.entries(attrs))node.setAttribute(key,value);if(text!==undefined)node.textContent=text;return node;};

  function attach(host,replay,{deaths=[],medals=[],color,teamName,mapName,onSeek,onSelect}={}){
    const analysis=Data.compile(replay,{deaths,medals}),{first,last}=analysis,rate=analysis.rate||60;
    const players=analysis.players,byId=new Map(players.map(p=>[p.id,p])),span=last-first;
    const clamp=value=>Math.max(first,Math.min(last,value));
    const time=ticks=>{const seconds=Math.max(0,Math.floor(ticks/rate));return Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');};
    const at=clock=>time(clock-first);
    const teamLabel=team=>team==null?'No stable team':teamName?.(team)||`Team ${team}`;
    const paint=(player,alpha=1)=>{const values=color?.(player?.team??null,player?.slot??null)||[112,181,255];return `rgba(${values.join(',')},${alpha})`;};
    const seriesColor=series=>paint(byId.get(series.id)||{team:series.team,slot:null});
    const seriesName=series=>series.label||teamLabel(series.team);
    let visible=false,destroyed=false,view='overview',range='all',clock=first,order=Infinity;
    let selected=players[0]?.id,comparison=players[1]?.id??selected,pair=[selected,comparison];
    let customStart=first,customEnd=last,damageMetric='damageDone',windowState,windowKey='',contentKey='',chartMap=null,resizeFrame=0;
    const moments=Data.reviewMoments(analysis);

    // Static markup only; film names and player data are always inserted as text.
    host.innerHTML=`
      <header class="ma-head"><div class="ma-title"><p class="ma-subtitle" data-ma="subtitle"></p></div><div class="ma-spacer"></div><div class="ma-final-scores" data-ma="final"></div><button type="button" class="ma-close" aria-label="Back to replay" title="Back to replay (Escape)">×</button></header>
      <div class="ma-controls"><div class="ma-tabs" role="tablist" aria-label="Analysis views"><button type="button" class="ma-tab" role="tab" id="ma-tab-overview" aria-controls="ma-view-overview" data-view="overview">Match overview</button><button type="button" class="ma-tab" role="tab" id="ma-tab-compare" aria-controls="ma-view-compare" data-view="compare">Player comparison</button><button type="button" class="ma-tab" role="tab" id="ma-tab-encounters" aria-controls="ma-view-encounters" data-view="encounters">Encounter explorer</button></div><label>Scope <select data-ma="range" data-ma-range aria-label="Statistics range"><option value="all">Entire film</option><option value="cursor">Up to replay cursor</option><option value="closing">Closing 3 minutes</option><option value="custom">Custom interval</option></select></label></div>
      <div class="ma-range-editor" data-ma="editor" hidden><label>From <input type="range" data-ma="from" aria-label="Analysis interval start"><output data-ma="from-time"></output></label><label>To <input type="range" data-ma="to" aria-label="Analysis interval end"><output data-ma="to-time"></output></label><button type="button" data-ma="reset">Reset interval</button></div>
      <details class="ma-warning" data-ma="warnings" hidden><summary data-ma="warning-title"></summary><div data-ma="warning-body"></div></details>
      <div class="ma-kpis" data-ma="kpis"></div>
      <div class="ma-layout"><div class="ma-main"><section class="ma-view" data-ma="overview" id="ma-view-overview" role="tabpanel" aria-labelledby="ma-tab-overview"></section><section class="ma-view" data-ma="compare" id="ma-view-compare" role="tabpanel" aria-labelledby="ma-tab-compare" hidden></section><section class="ma-view" data-ma="encounters" id="ma-view-encounters" role="tabpanel" aria-labelledby="ma-tab-encounters" hidden></section></div><aside class="ma-rail" data-ma="rail" aria-label="Review tools"></aside></div>`;
    const q=name=>host.querySelector(`[data-ma="${name}"]`),close=host.querySelector('.ma-close');
    host.tabIndex=-1;
    for(const name of ['from','to']){Object.assign(q(name),{min:first,max:last,step:1});q(name).disabled=span<=0;}
    q('from').value=first;q('to').value=last;
    put(q('subtitle'),[mapName||replay.map?.name,analysis.modeName,`${players.length} players`,time(span)].filter(Boolean).join(' / '));

    function panel(parent,title,subtitle){
      const node=el('section','ma-panel'),head=el('div','ma-panel-head'),text=el('div');text.append(el('h2','',title));
      if(subtitle)text.append(el('small','',subtitle));head.append(text);node.append(head);parent.append(node);return {node,head,text};
    }
    const scorePanel=panel(q('overview'),'Score progression',''),scoreLegend=el('div','ma-legend');scorePanel.head.append(scoreLegend);
    const chart=svgNode('svg',{class:'ma-chart',role:'img','aria-label':'Recorded score progression. Select a point to seek.'});scorePanel.node.append(chart);
    const chartNote=el('div','ma-chart-note');chartNote.append(el('span','','Select a point to inspect the replay.'),button('Use custom interval','',()=>{range='custom';q('range').value=range;invalidate();draw();}));scorePanel.node.append(chartNote);
    const damagePanel=panel(q('overview'),'Damage leaderboard','Every player, ranked on recorded damage.'),damageSwitch=el('div','ma-damage-switch');
    for(const [field,label] of [['damageDone','Dealt'],['damageTaken','Taken']]){const b=button(label,'',()=>{damageMetric=field;invalidate();draw();});b.dataset.damageMetric=field;damageSwitch.append(b);}damagePanel.head.append(damageSwitch);
    const damageLabels=el('div','ma-damage-labels');for(const label of ['#','Player','Relative damage','Total','/ min'])damageLabels.append(el('span','',label));damagePanel.node.append(damageLabels);
    const damageList=el('ol','ma-damage-list'),damageNote=el('p','ma-note');damagePanel.node.append(damageList,damageNote);
    const playerPanel=panel(q('overview'),'Player performance',''),playerWrap=el('div','ma-table-wrap');playerPanel.node.append(playerWrap);
    playerPanel.node.append(el('p','ma-note','Life bars show recorded control segments. ▲ kill-counter increase · × death · ◆ native medal. Average life includes completed lives ending in the interval.'));
    const comparePanel=panel(q('compare'),'Head to head','Compare recorded output over the same interval.'),compareBody=el('div');comparePanel.node.append(compareBody);
    const matrixPanel=panel(q('encounters'),'Who eliminated whom','Rows are killers. Columns are victims. Select a cell to inspect the pair.'),matrixWrap=el('div','ma-table-wrap'),matrixNote=el('p','ma-note');matrixPanel.node.append(matrixWrap,matrixNote);
    const pairPanel=panel(q('encounters'),'Encounter detail','Recorded death events; select an event to seek to its exact film position.'),pairBody=el('div');pairPanel.node.append(pairBody);
    const momentsBody=el('section','ma-panel');momentsBody.setAttribute('aria-label','Review moments');q('rail').append(momentsBody);
    const focusBox=el('section','ma-panel ma-focus');q('rail').append(focusBox);
    const evidence=el('details','ma-note');evidence.append(el('summary','','About these numbers'));
    for(const text of ['Damage comes from recorded scoreboard counters, including nonlethal damage. Values are approximate pool percentages: 100 represents one full health or shield pool; overkill may be included.','Interval counters use the value at the start as a baseline, then include changes after the start through the end. Missing baselines and resets stay unavailable.','Shots are a lower bound of owned recorded firing events. Medals include supported native medal events only. Encounter attribution can be incomplete and need not equal scoreboard kills.'])evidence.append(el('p','',text));q('rail').append(evidence);

    function bounds(){
      if(range==='cursor')return {start:first,end:clamp(clock),order,whole:true};
      if(range==='closing')return {start:Math.max(first,last-180*rate),end:last,order:Infinity,whole:span<=180*rate};
      if(range==='custom')return {start:customStart,end:customEnd,order:Infinity,whole:false};
      return {start:first,end:last,order:Infinity,whole:true};
    }
    const invalidate=()=>{contentKey='';};
    function choosePlayer(id){if(!byId.has(id))return;selected=id;if(comparison===selected)comparison=players.find(p=>p.id!==selected)?.id??selected;onSelect?.(id);invalidate();draw();}
    function seekTo(value,eventOrder=Infinity){if(!finite(value))return;clock=clamp(value);order=eventOrder;onSeek?.(clock,order);draw();}
    function switchView(next){view=next;invalidate();draw();}
    function sum(field){return windowState.rows.length&&windowState.rows.every(row=>finite(row[field]))?windowState.rows.reduce((total,row)=>total+row[field],0):null;}
    function renderKpis(){
      const focus=windowState.rows.find(row=>row.id===selected),items=[['Recorded kills',num(sum('kills')),'All players in this scope'],['Damage dealt',approx(sum('damageDone')),'Combined recorded damage'],['Focus player K / D',kd(focus),focus?.name||'No player selected'],['Native medals',num(sum('medals')),'Supported recorded awards']];
      q('kpis').replaceChildren(...items.map(([label,value,note])=>{const node=el('div','ma-kpi');node.append(el('span','',label),el('strong','',value),el('small','',note));return node;}));
    }
    function renderFinal(){
      const shown=analysis.teamPlay?analysis.series:analysis.series.filter(series=>series.id===selected);
      const values=shown.map(series=>`${seriesName(series)} ${num(Data.latest(series.rows,last,Infinity)?.[2])}`);
      q('final').replaceChildren(el('strong','ma-mono',values.join(' · ')||'—'));
    }
    function scoreData(){
      const b=bounds();return analysis.series.map(series=>{
        const base=b.whole?0:Data.latest(series.rows,b.start,Infinity)?.[2],end=Data.latest(series.rows,b.end,b.order)?.[2];
        const initial=Data.latest(series.rows,b.start,b.end===b.start?b.order:Infinity);
        const points=[];if(finite(base)&&initial)points.push([b.start,initial[2]-base]);
        if(finite(base))for(const row of series.rows)if(row[0]>b.start&&(row[0]<b.end||row[0]===b.end&&row[1]<=b.order))points.push([row[0],row[2]-base]);
        return {series,points,value:finite(base)&&finite(end)?end-base:null};
      });
    }
    function renderChart(){
      const b=bounds(),data=scoreData(),width=Math.max(300,chart.clientWidth||600),height=chart.clientHeight||240,left=42,right=20,top=17,bottom=34,plotW=width-left-right,plotH=height-top-bottom;
      const values=data.flatMap(item=>item.points.map(point=>point[1])),min=Math.min(0,...values),max=Math.max(1,...values),duration=Math.max(1,b.end-b.start);
      const x=c=>left+(c-b.start)/duration*plotW,y=value=>top+(max-value)/(max-min)*plotH;
      chart.setAttribute('viewBox',`0 0 ${width} ${height}`);chart.replaceChildren();chartMap={b,left,plotW,width,x};
      for(let i=0;i<4;i++){const value=min+(max-min)*i/3,yy=y(value);chart.append(svgNode('line',{x1:left,x2:width-right,y1:yy,y2:yy,stroke:'#26313c','stroke-dasharray':'3 5'}),svgNode('text',{x:left-9,y:yy+4,'text-anchor':'end',fill:'#93a3b3','font-size':10},num(value)));}
      const tickCount=width<450?3:6;for(let i=0;i<tickCount;i++){const c=b.start+(b.end-b.start)*i/(tickCount-1);chart.append(svgNode('text',{x:x(c),y:height-10,'text-anchor':'middle',fill:'#93a3b3','font-size':10},at(c)));}
      for(const item of data){if(!item.points.length)continue;let path=`M ${x(item.points[0][0])} ${y(item.points[0][1])}`;for(const point of item.points.slice(1))path+=` H ${x(point[0])} V ${y(point[1])}`;path+=` H ${x(b.end)}`;chart.append(svgNode('path',{d:path,fill:'none',stroke:seriesColor(item.series),'stroke-width':analysis.teamPlay||item.series.id===selected?2.5:1.4,opacity:analysis.teamPlay||item.series.id===selected?1:.3}));}
      if(!values.length)chart.append(svgNode('text',{x:width/2,y:height/2,'text-anchor':'middle',fill:'#93a3b3','font-size':12},'No recorded score baseline for this scope.'));
      chart.append(svgNode('line',{'data-cursor-line':'',x1:x(clock),x2:x(clock),y1:top,y2:height-bottom,stroke:'#c4e36f','stroke-dasharray':'4 4'}));
      scoreLegend.replaceChildren(...data.map(({series,value})=>{const node=el('span'),dot=el('i');dot.style.background=seriesColor(series);node.append(dot,document.createTextNode(`${seriesName(series)} ${num(value)}`));return node;}));
      let subtitle=scorePanel.text.querySelector('small');if(!subtitle){subtitle=el('small');scorePanel.text.append(subtitle);}put(subtitle,b.whole?'Recorded cumulative score.':'Net score change from the recorded interval baseline.');
      paintCursor();
    }
    function renderDamage(){
      for(const b of damageSwitch.children)b.setAttribute('aria-pressed',String(b.dataset.damageMetric===damageMetric));
      const rows=windowState.rows.slice().sort((a,b)=>{const av=a[damageMetric],bv=b[damageMetric];return finite(av)&&finite(bv)?bv-av:finite(av)?-1:finite(bv)?1:0;}),max=Math.max(0,...rows.map(row=>finite(row[damageMetric])?row[damageMetric]:0)),minutes=(bounds().end-bounds().start)/rate/60;
      let rank=0,previous;damageList.replaceChildren(...rows.map((row,index)=>{
        const value=row[damageMetric];if(value!==previous){rank=index+1;previous=value;}
        const li=el('li'),b=button('','ma-damage-row',()=>{choosePlayer(row.id);Array.from(damageList.querySelectorAll('button')).find(node=>node.dataset.playerId===String(row.id))?.focus();});b.dataset.playerId=row.id;b.dataset.value=finite(value)?String(value):'';b.setAttribute('aria-pressed',String(row.id===selected));b.setAttribute('aria-label',`${row.name}, damage ${damageMetric==='damageDone'?'dealt':'taken'} ${approx(value)}, select player`);
        const name=el('span','ma-player-label');name.append(el('span','',row.name),el('small','',teamLabel(row.team)));
        const track=el('span','ma-damage-track'),fill=el('i','ma-damage-fill');fill.style.width=(finite(value)&&max?Math.max(0,value)/max*100:0)+'%';fill.style.background=paint(row);track.append(fill);
        b.append(el('span','ma-rank',finite(value)&&value>0?String(rank).padStart(2,'0'):'—'),name,track,el('span','ma-damage-total',approx(value)),el('span','ma-damage-rate',finite(value)&&minutes>0?num(value/minutes):'—'));li.append(b);return li;
      }));
      put(damageNote,'Approximate pool % · 100 = one full health or shield pool; may include overkill. Rates use the selected interval duration.'+(rows.some(row=>!finite(row[damageMetric]))?' Unavailable counters are shown as —.':''));
      if(!rows.length)damageList.append(el('li','ma-empty','No recorded players.'));
    }
    function renderPlayers(){
      const b=bounds(),duration=Math.max(1,b.end-b.start),pos=value=>(value-b.start)/duration*100;
      const table=el('table','ma-players'),head=el('thead'),hr=el('tr');for(const text of ['Player','Score','K / D','Net','Avg life','Recorded lives']){const th=el('th','',text);th.scope='col';hr.append(th);}head.append(hr);table.append(head);const body=el('tbody');
      for(const row of windowState.rows){const player=byId.get(row.id),tr=el('tr',row.id===selected?'selected':'');const name=el('td'),pick=button('','ma-player-button',()=>choosePlayer(row.id)),avatar=el('span','ma-avatar',String(row.slot+1).padStart(2,'0'));avatar.style.setProperty('--ma-color',paint(row));pick.append(avatar,el('span','',row.name));name.append(pick);tr.append(name,el('td','',num(row.score)),el('td','',kd(row)));
        const net=finite(row.kills)&&finite(row.deaths)?row.kills-row.deaths:null;tr.append(el('td',net>0?'ma-positive':net<0?'ma-negative':'',finite(net)?(net>0?'+':'')+num(net):'—'),el('td','',finite(row.averageLifeTicks)?time(row.averageLifeTicks):'—'));
        const cell=el('td'),line=el('div','ma-life-line');line.setAttribute('aria-label',`${row.name}: ${row.completedLives} completed recorded lives in scope`);
        for(const life of player.lives){const start=Math.max(b.start,life.start[0]),end=Math.min(b.end,life.death?.start[0]??life.end[0]);if(end<start||life.start[0]>b.end||life.end[0]<b.start)continue;const segment=el('span','ma-life-segment');segment.style.left=pos(start)+'%';segment.style.width=Math.max(0,pos(end)-pos(start))+'%';segment.style.background=paint(row);segment.title=`Recorded life ${at(life.start[0])}–${at(life.death?.start[0]??life.end[0])}`;line.append(segment);}
        const events=[...player.kills.map(e=>({key:e.key,cls:'kill',text:'▲',label:`${e.count} recorded kill-counter increase`})),...player.deaths.map(e=>({key:e.start,cls:'death',text:'×',label:'Recorded death'})),...player.medals.map(e=>({key:e.key,cls:'medal',text:'◆',label:e.text||e.definition?.name||'Native medal'}))];
        for(const e of events)if((b.whole?e.key[0]>=b.start:e.key[0]>b.start)&&(e.key[0]<b.end||e.key[0]===b.end&&e.key[1]<=b.order)){const marker=el('span','ma-life-'+e.cls,e.text);marker.style.left=pos(e.key[0])+'%';marker.title=at(e.key[0])+' · '+e.label;line.append(marker);}line.append(el('i','ma-life-cursor'));cell.append(line);tr.append(cell);body.append(tr);
      }table.append(body);playerWrap.replaceChildren(table);
    }
    function selectPlayers(label,value,change){const wrapper=el('label','',label),select=el('select');select.setAttribute('aria-label',label);for(const p of players){const option=el('option','',p.name);option.value=p.id;if(label==='Compare with'&&p.id===selected)option.disabled=true;select.append(option);}select.value=value??'';select.onchange=()=>change(byId.has(select.value)?select.value:players.find(p=>String(p.id)===select.value)?.id);wrapper.append(select);return wrapper;}
    function renderCompare(){
      compareBody.replaceChildren();const selectors=el('div','ma-compare-selects');selectors.append(selectPlayers('Focus player',selected,choosePlayer),selectPlayers('Compare with',comparison,id=>{comparison=id;invalidate();draw();}));compareBody.append(selectors);
      const a=windowState.rows.find(row=>row.id===selected),b=windowState.rows.find(row=>row.id===comparison);if(!a||!b||a.id===b.id){compareBody.append(el('p','ma-empty','Two recorded players are needed for comparison.'));return;}
      for(const [field,label,format] of [['kills','Recorded kills',num],['deaths','Recorded deaths',num],['damageDone','Damage dealt',approx],['damageTaken','Damage taken',approx],['shotsFired','Recorded shots · lower bound',num],['medals','Native medals',num],['averageLifeTicks','Average completed life',value=>finite(value)?time(value):'—']]){
        const row=el('div','ma-compare-row'),labels=el('div','ma-compare-label'),av=el('strong','',format(a[field])),bv=el('strong','',format(b[field]));av.style.setProperty('--ma-color',paint(a));bv.style.setProperty('--ma-color',paint(b));labels.append(av,el('span','',label),bv);const tracks=el('div','ma-compare-tracks'),max=Math.max(1,a[field]||0,b[field]||0);for(const p of [a,b]){const track=el('div'),fill=el('i');fill.style.width=(finite(p[field])?Math.max(0,p[field])/max*100:0)+'%';fill.style.setProperty('--ma-color',paint(p));track.append(fill);tracks.append(track);}row.append(labels,tracks);compareBody.append(row);
      }
      const related=el('div','ma-pair-summary'),encounters=windowState.encounters.filter(e=>e.killerId===a.id&&e.victimId===b.id||e.killerId===b.id&&e.victimId===a.id);related.append(el('p','',`${encounters.length} attributed death events between this pair.`),button('Explore this matchup →','',()=>{pair=[a.id,b.id];switchView('encounters');}));compareBody.append(related);
    }
    function renderMatrix(){
      const {ids,cells,unattributed}=windowState.matrix,table=el('table','ma-matrix'),thead=el('thead'),head=el('tr');head.append(el('th','','Killer ↓ / Victim →'));
      for(const id of ids){const th=el('th','',byId.get(id)?.name||String(id));th.scope='col';th.title=th.textContent;th.style.setProperty('--ma-color',paint(byId.get(id)));head.append(th);}thead.append(head);table.append(thead);const tbody=el('tbody'),max=Math.max(1,...cells.flat());
      const addRow=(killer,values)=>{const tr=el('tr'),th=el('th','',killer==null?'Unattributed':byId.get(killer)?.name||String(killer));th.scope='row';th.title=th.textContent;tr.append(th);for(let j=0;j<ids.length;j++){const victim=ids[j],value=values[j],td=el('td',killer===victim?'self':''),b=button(num(value),'',()=>{pair=[killer,victim];invalidate();draw();});b.dataset.killerId=killer??'';b.dataset.victimId=victim;b.setAttribute('aria-pressed',String(pair[0]===killer&&pair[1]===victim));b.setAttribute('aria-label',`${killer==null?'Unattributed':byId.get(killer)?.name} to ${byId.get(victim)?.name}: ${value} deaths`);b.style.setProperty('--ma-cell',paint(byId.get(killer),value ? .12+.36*value/max : .025));td.append(b);tr.append(td);}tbody.append(tr);};
      ids.forEach((id,i)=>addRow(id,cells[i]));if(unattributed.some(Boolean))addRow(null,unattributed);table.append(tbody);matrixWrap.replaceChildren(table);put(matrixNote,`${unattributed.reduce((a,b)=>a+b,0)} unattributed deaths in scope. Self cells include recorded suicides. This matrix uses death attribution and may differ from scoreboard kill totals.`);renderPair();
    }
    function renderPair(){
      pairBody.replaceChildren();const [a,b]=pair,events=windowState.encounters.filter(e=>a==null?e.killerId==null&&e.victimId===b:e.killerId===a&&e.victimId===b||e.killerId===b&&e.victimId===a),summary=el('div','ma-pair-summary');summary.append(el('strong','',String(events.length)),el('p','',`${a==null?'Unattributed':byId.get(a)?.name||'Player'} ↔ ${byId.get(b)?.name||'Player'}`));if(a!=null&&a!==b&&byId.has(a)&&byId.has(b))summary.append(button('Compare players','',()=>{choosePlayer(a);comparison=b;switchView('compare');}));pairBody.append(summary);
      const list=el('ol','ma-encounter');for(const event of events){const li=el('li'),pick=button('','',()=>{choosePlayer(event.killerId??event.victimId);seekTo(event.clock,event.key[1]);});pick.dataset.clock=event.clock;pick.dataset.order=event.key[1];pick.title=event.evidence;pick.append(el('small','',at(event.clock)),el('span','',`${byId.get(event.killerId)?.name||'Unattributed'} → ${byId.get(event.victimId)?.name||'Unknown player'}`));li.append(pick);list.append(li);}if(!events.length)list.append(el('li','ma-empty','No attributed encounters for this pair in the selected scope. Select another matrix cell.'));pairBody.append(list);
    }
    function renderMoments(){
      momentsBody.replaceChildren(...moments.map(moment=>{const b=button('','ma-moment',()=>{range='custom';customStart=clamp(moment.start);customEnd=clamp(moment.end);q('range').value=range;if(moment.playerId!=null)choosePlayer(moment.playerId);seekTo(moment.clock);invalidate();draw();});b.setAttribute('aria-pressed',String(range==='custom'&&customStart===moment.start&&customEnd===moment.end));b.append(el('small','',at(moment.clock)),el('span','','Review interval'),el('strong','',moment.label),el('p','',moment.description));return b;}));if(!moments.length)momentsBody.append(el('p','ma-empty','No supported review moments found in the recorded evidence. Explore the timeline.'));
    }
    function renderFocus(){
      const row=windowState.rows.find(p=>p.id===selected);focusBox.replaceChildren(el('span','ma-eyebrow','Player in focus'));if(!row){focusBox.append(el('p','ma-empty','No recorded player selected.'));return;}focusBox.style.setProperty('--ma-color',paint(row));focusBox.append(el('strong','',row.name),el('small','',teamLabel(row.team)));const metrics=el('div','ma-focus-metrics');for(const [value,label] of [[kd(row),'K / D'],[finite(row.averageLifeTicks)?time(row.averageLifeTicks):'—','Avg life'],[num(row.medals),'Native medals']]){const node=el('div');node.append(el('strong','',value),el('span','',label));metrics.append(node);}focusBox.append(metrics,el('small','',`${num(row.shotsFired)} recorded shots · lower bound`),button('Compare player →','',()=>switchView('compare')));
    }
    function paintCursor(){
      if(chartMap){const line=chart.querySelector('[data-cursor-line]');if(line){const x=chartMap.x(clock);line.setAttribute('x1',x);line.setAttribute('x2',x);line.style.display=clock<chartMap.b.start||clock>chartMap.b.end?'none':'';}}
      const b=bounds(),percent=(clock-b.start)/Math.max(1,b.end-b.start)*100;for(const line of playerWrap.querySelectorAll('.ma-life-cursor')){line.style.left=percent+'%';line.hidden=percent<0||percent>100;}
      for(const node of pairBody.querySelectorAll('[data-clock]'))node.setAttribute('aria-pressed',String(Number(node.dataset.clock)===clock&&Number(node.dataset.order)===order));
    }
    function draw(){
      if(!visible||destroyed)return;const b=bounds(),key=[b.start,b.end,b.order,b.whole].join('|');if(key!==windowKey){windowKey=key;windowState=Data.sampleWindow(analysis,b);}
      const colors=players.map(p=>paint(p)).join('|'),nextKey=[key,range,view,selected,comparison,damageMetric,pair[0],pair[1],colors].join('|');
      if(nextKey!==contentKey){contentKey=nextKey;
        for(const tab of host.querySelectorAll('[data-view]')){const active=tab.dataset.view===view;tab.setAttribute('aria-selected',String(active));tab.tabIndex=active?0:-1;}for(const name of ['overview','compare','encounters'])q(name).hidden=name!==view;
        q('editor').hidden=range!=='custom';q('from').value=customStart;q('to').value=customEnd;put(q('from-time'),at(customStart));put(q('to-time'),at(customEnd));
        q('warnings').hidden=!windowState.warnings.length;put(q('warning-title'),`${windowState.warnings.length} data limitation${windowState.warnings.length===1?'':'s'} in this scope`);q('warning-body').replaceChildren(...windowState.warnings.map(text=>el('p','',text)));
        renderFinal();renderKpis();renderFocus();renderMoments();if(view==='overview'){renderDamage();renderPlayers();renderChart();}else if(view==='compare')renderCompare();else renderMatrix();
      }paintCursor();
    }
    for(const tab of host.querySelectorAll('[data-view]'))tab.onclick=()=>switchView(tab.dataset.view);
    q('range').onchange=()=>{range=q('range').value;invalidate();draw();};
    q('from').oninput=()=>{customStart=clamp(Number(q('from').value));customEnd=Math.max(customStart,customEnd);invalidate();draw();};
    q('to').oninput=()=>{customEnd=clamp(Number(q('to').value));customStart=Math.min(customStart,customEnd);invalidate();draw();};
    q('reset').onclick=()=>{customStart=first;customEnd=last;invalidate();draw();};
    chart.onclick=event=>{if(!chartMap)return;const box=chart.getBoundingClientRect(),x=(event.clientX-box.left)/box.width*chartMap.width;seekTo(chartMap.b.start+Math.max(0,Math.min(1,(x-chartMap.left)/chartMap.plotW))*(chartMap.b.end-chartMap.b.start));};
    function keyboard(event){if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close.click();return;}if(!event.target.matches('[data-view]')||event.altKey||event.ctrlKey||event.metaKey)return;const tabs=Array.from(host.querySelectorAll('[data-view]')),index=tabs.indexOf(event.target);let next;if(event.key==='ArrowRight')next=(index+1)%tabs.length;else if(event.key==='ArrowLeft')next=(index+tabs.length-1)%tabs.length;else if(event.key==='Home')next=0;else if(event.key==='End')next=tabs.length-1;else return;event.preventDefault();event.stopPropagation();switchView(tabs[next].dataset.view);tabs[next].focus();}
    host.addEventListener('keydown',keyboard);
    const observer=typeof ResizeObserver==='function'?new ResizeObserver(()=>{if(!visible||view!=='overview')return;cancelAnimationFrame(resizeFrame);resizeFrame=requestAnimationFrame(()=>{if(visible&&view==='overview')renderChart();});}):null;observer?.observe(host);
    const api={analysis,close,setVisible(value){visible=!!value;host.hidden=!visible;document.body.classList.toggle('ma-workspace-open',visible);if(visible){invalidate();draw();}},get visible(){return visible;},update(next={}){if(finite(next.clock))clock=clamp(next.clock);order=next.order??Infinity;if(byId.has(next.selected)&&next.selected!==selected){selected=next.selected;if(comparison===selected)comparison=players.find(p=>p.id!==selected)?.id??selected;}draw();},destroy(){destroyed=true;observer?.disconnect();cancelAnimationFrame(resizeFrame);host.removeEventListener('keydown',keyboard);document.body.classList.remove('ma-workspace-open');}};
    close.onclick=()=>api.setVisible(false);return api;
  }
  return {...Data,attach};
});
