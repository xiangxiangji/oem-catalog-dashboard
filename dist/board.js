import {names,people,teams,byTeam,ids,day,dayText,sum,monday,record} from './progress.js';
import {connect,read,rendered,save} from './feishu.js';
const $=id=>document.getElementById(id);
const root=$('oem-brief'),main=root.querySelector('main');
let data,history,week,team=-1,open=[],all=true,busy=false,timer,mode,local=true,goals={},detail=null,storageKey;
const text=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const fmt=n=>n==null?'—':n.toLocaleString('zh-CN',{maximumFractionDigits:1});
const rate=(a,b)=>!b||a==null?'—':fmt(100*a/b)+'%';
const arrow='<svg class="chev" aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M5 3l5 5-5 5"/></svg>';
const meter=(v,t)=>'<span class="meter" aria-hidden="true"><i style="width:'+(!t||v==null?0:Math.min(100,Math.max(0,v/t*100)))+'%"></i></span>';
const num=(v,t,u)=>'<span class="numbers">'+fmt(v)+'<small> / '+fmt(t)+' '+u+'</small></span>';
const visible=()=>people.map((p,i)=>i).filter(i=>team<0||team===people[i][1]);
let localHistory;
function store(){try{localStorage.setItem(storageKey,JSON.stringify({history:localHistory,goals}))}catch{local=false}}
function metric(list){
 const w=history.weeks[week],goal=list.map(i=>goals[i]),target=goal.every(n=>n>0)?sum(goal):null;
 const done=sum(list.map(i=>w.done[i])),total=w.n*list.length,add=sum(list.map(i=>w.add[i]));
 const prior=[1,2,3,4].map(i=>history.weeks[week-i*day*7]);
 const mean=prior.every(x=>x&&x.start+8*3600000-monday(x.start)<day&&x.last+8*3600000-monday(x.start)>=6*day)?sum(prior.map(x=>sum(list.map(i=>x.add[i]))))/4:null;
 return {done,total,add,target,mean,v:all?done:add,t:all?total:target};
}
const diff=s=>all?'<span class="diff">余 '+fmt(s.total-s.done)+' 条</span>':s.target==null?'<span class="empty">目标待设</span>':s.add>=s.target?'<span class="ok">已达标</span>':'<span class="diff">差 '+fmt(s.target-s.add)+' 条</span>';
function render(){
 const w=history.weeks[week],now=week===monday(Date.now()),agg=data.kind==='summary',s=metric(ids),period=now?'本周':'当周';
 const weekText=agg?'净增':'新增';
 const partial=w.start+8*3600000-week>=day;
 const observed=history.kind==='cloud'?(partial?'起记后新增':period+weekText):'本机观察新增';
 const weeks=Object.keys(history.weeks).map(Number).sort((a,b)=>b-a);
 $('weeks').innerHTML=weeks.map(n=>'<option value="'+n+'">'+(n===monday(Date.now())?'本周　':'')+dayText(n)+' – '+dayText(n+day*6)+'</option>').join('');
 $('weeks').value=String(week);$('weeks').hidden=false;
 root.querySelector('.wrap').dataset.mode=all?'overall':'weekly';
 root.querySelectorAll('button[data-mode]').forEach(b=>{b.setAttribute('aria-pressed',(b.dataset.mode==='overall')===all);if(b.dataset.mode==='weekly')b.textContent=period+'目标'});
 const hero=(color,title,v,t,u,left,right)=>'<section class="stat '+color+'"><h3>'+title+'</h3><div class="line measure">'+num(v,t,u)+'<b class="ink">'+rate(v,t)+'</b></div>'+meter(v,t)+'<div class="line sub space"><span>'+left+'</span><span>'+right+'</span></div></section>';
 const showSum=all||!s.target;
 $('summary').innerHTML=hero('indigo',showSum?'累计已填资料':observed,showSum?s.done:s.add,showSum?s.total:s.target,'条',showSum?observed+' <b class="ink">'+fmt(s.add)+' 条</b>':'前 4 周均 '+fmt(s.mean)+' 条',showSum?'还剩 '+fmt(s.total-s.done)+' 条':diff(s))+hero('teal','13 项全部填齐的产品',w.full,w.n,'款','每款共 13 项',w.full==null?'需要逐款数据':'还剩 '+fmt(w.n-w.full)+' 款');
 const pending=w.near?sum(w.near):null;
 $('next').innerHTML='<span class="lead"><strong>'+fmt(pending)+' 款</strong> 只差最后一项</span><div class="group">'+(pending?ids.filter(i=>w.near[i]).map(i=>'<button data-near="'+i+'">'+names[i]+' <b>'+fmt(w.near[i])+' 款</b>'+arrow+'</button>').join(''):'<span class="sub">'+(pending===0?'暂时没有只差一项的产品':'需要逐款数据')+'</span>')+'</div>';
 $('teams').innerHTML=teams.map((d,i)=>{
   const a=metric(byTeam[i]);
   return '<button class="team" data-team="'+i+'" aria-pressed="'+(team===i)+'" aria-controls="rows"><span class="line"><span class="name">'+d+arrow+'</span>'+diff(a)+'</span><span class="line measure">'+num(a.v,a.t,'条')+'<b class="ink">'+rate(a.v,a.t)+'</b></span>'+meter(a.v,a.t)+'</button>';
 }).join('');
 const list=visible();
 $('name').textContent=team<0?'个人进度':teams[team]+' · 个人进度';
 $('scope').textContent=list.length+' 人 · '+(team<0?13:byTeam[team].length)+' 项';
 $('expand').textContent=list.every(i=>open.includes(i))?'收起事项':'展开全部事项';
 const last=all?observed:'前 4 周均';
 $('labels').innerHTML=['负责人 / 事项',all?'已填 / 应填（条）':observed+' / 目标（条）',all?'完成率':'达成率',all?'累计未填':'距目标',last].map(h=>'<span>'+h+'</span>').join('');
 function row(i,f){
   const leaf=f!==null,p=people[i],a=metric(leaf?[f]:p[2]),shown=open.includes(i),can=now&&data.missing;
   const start=leaf?'<button class="entry leaf" data-field="'+f+'" '+(!can?'disabled':'')+'><span class="id">'+names[f]+'</span>':'<button class="entry who" data-person="'+i+'" aria-expanded="'+shown+'" aria-controls="fields-'+i+'"><span class="id">'+arrow+p[0]+'<span class="dept">'+teams[p[1]]+'</span></span>';
   return start+'<span class="meters">'+meter(a.v,a.t)+'<span class="val"><b>'+fmt(a.v)+'</b> / '+fmt(a.t)+'</span></span><span class="rate">'+rate(a.v,a.t)+'</span><span class="delta">'+diff(a)+'</span><span class="tail"><span class="labelsm">'+last+'</span>'+fmt(all?a.add:a.mean)+(all||a.mean!=null?' 条':'')+'</span></button>';
 }
 $('rows').innerHTML=list.map(i=>row(i,null)+'<div id="fields-'+i+'"'+(open.includes(i)?'':' hidden')+'>'+people[i][2].map(f=>row(i,f)+(now&&detail===f&&data.missing?'<div class="hint">'+text(data.missing[f].join('、')||'全部已填')+'</div>':'')).join('')+'</div>').join('');
 $('basis').textContent='2026–2028 OEM · '+w.n+' 款 × 13 项'+(w.n<482?' · 空型号 '+(482-w.n)+' 款':'');
 $('note').textContent=agg?'已填按非空计算 · 周净增按观测差值计算':'每个资料格首次填入计 1 条 · 13 项齐全计 1 款';
 $('since').textContent=(local?'本机':'本次会话')+'从 '+dayText(w.start+8*3600000)+' '+new Date(w.start+8*3600000).toISOString().slice(11,16)+' 起记录 · 仅统计打开看板时观察到的新增'+(partial?'，不代表整周工作量':'');
 if(history.kind==='cloud')$('since').textContent='飞书记录 · '+dayText(w.start+8*3600000)+' 起 · '+data.cloud.message+(w.snapshot?' · 历史周末快照':'');
 $('settings').hidden=!now;
 main.hidden=false;
}
function targets(){
 const box=$('targets');box.hidden=!box.hidden;if(box.hidden)return;
 box.innerHTML='<b>每周目标 · 只保存在本机</b><div class="inputs">'+names.map((n,i)=>'<label>'+n+'<input type="number" min="1" max="482" step="1" placeholder="待设" data-goal="'+i+'" value="'+(goals[i]||'')+'"></label>').join('')+'</div><button class="apply" id="setGoals">保存目标</button>';
}
root.addEventListener('click',e=>{
 const b=e.target.closest('button');if(!b)return;
 const d=b.dataset;
 if(b.id==='refresh'){location.reload();return}
 if(b.id==='save'){b.disabled=true;save().then(ok=>{if(ok===false)throw Error('飞书没有保存配置');b.hidden=true}).catch(err=>{b.disabled=false;show(err.message)});return}
 if(!data)return;
 if(d.mode)all=d.mode==='overall';
 else if(d.team!=null){team=team===+d.team?-1:+d.team;open=team<0?[]:visible();detail=null}
 else if(d.person!=null){const i=+d.person;open=open.includes(i)?open.filter(x=>x!==i):open.concat(i);detail=null}
 else if(d.near!=null){$('models').textContent=week===monday(Date.now())?data.one[+d.near].join('、'):'历史仅保留数量';$('models').hidden=false}
 else if(d.field!=null)detail=detail===+d.field?null:+d.field;
 else if(b.id==='expand'){open=visible().every(i=>open.includes(i))?[]:visible();detail=null}
 else if(b.id==='settings'){targets();return}
 else if(b.id==='setGoals'){
  const inputs=[...root.querySelectorAll('[data-goal]')];
  if(inputs.some(x=>!x.reportValidity()))return;
  goals=Object.fromEntries(inputs.filter(x=>x.value).map(x=>[x.dataset.goal,+x.value]));store();$('targets').hidden=true;all=false;
 }else return;
 render();
});
$('weeks').onchange=e=>{week=+e.target.value;$('targets').hidden=$('models').hidden=true;detail=null;render()};
function show(msg){$('notice').hidden=false;$('notice').textContent=msg;$('state').className='tag';$('state').textContent=data?'数据待刷新':'等待连接'}
async function refresh(){
 if(busy)return;busy=true;
 try{
   const next=await read();
   if(!data||data.kind!==next.kind){
     storageKey='oem482-team-v3-'+next.kind;
     try{const cached=JSON.parse(localStorage.getItem(storageKey)||'{}');localHistory=cached.history;goals=cached.goals||{}}catch{local=false}
     week=monday(Date.now());
   }
   const at=Date.now();
   if(!history?.weeks?.[week]||week===Math.max(...Object.keys(history.weeks).map(Number)))week=monday(at);
   data=next;localHistory=record(localHistory,next,at);history=next.cloud?.history||localHistory;store();
   if(!history.weeks[week])week=monday(at);
   $('state').textContent='原表已同步 '+new Date(at+8*3600000).toISOString().slice(11,16);$('state').className='tag live';$('notice').hidden=true;
   $('state').title=next.detail||'按 OEM 总表原始顺序取第 1–482 行';
   $('save').hidden=!['Create','Config'].includes(mode);
   render();
 }catch(err){show(err.message)}finally{busy=false;rendered()}
}
async function boot(){
 try{mode=await connect(()=>{clearTimeout(timer);timer=setTimeout(refresh,600)});await refresh();
 setInterval(()=>{if(!document.hidden)refresh()},60000);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh()})}
 catch(err){show(err.message)}
}
boot();
