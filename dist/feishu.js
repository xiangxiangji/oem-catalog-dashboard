import {configure,names,clean,aggregate,ids,cloudHistory} from './progress.js';
let src,view,settings;
let api;
const logName='OEM填报记录', formulaName='OEM填报快照';
class DisplayError extends Error {}
const message=(err,fallback)=>err instanceof DisplayError?err.message:fallback;
const unique=(list,name)=>{const match=list.filter(m=>clean(m.name)===name);return match.length===1?match[0]:null};
function flatText(cell){
 if(Array.isArray(cell))return cell.map(flatText).join('');
 if(cell==null)return '';
 if(typeof cell!=='object')return String(cell);
 return typeof cell.text==='string'?cell.text:cell.value!=null?flatText(cell.value):'�';
}
function createdTime(cell){
 if(Array.isArray(cell))return cell.length===1?createdTime(cell[0]):NaN;
 if(cell && typeof cell==='object')return createdTime(cell.value??cell.timestamp??cell.timeStamp);
 return typeof cell==='number'||typeof cell==='string'?Number(cell):NaN;
}
async function timed(promise,ms,label){
 let timer;
 try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new DisplayError(label)),ms)})])}
 finally{clearTimeout(timer)}
}
export async function connect(reload){
 if(window.self===window.top)throw Error('请在飞书仪表盘中打开，请从表格内的仪表盘添加此插件。');
 const {bitable}=await import('./sdk/index.js');
 api=bitable;
 const d=api.dashboard;
 const use=profile=>{settings=configure(profile);src=settings.table;view=settings.view};
 const cfg=d.state==='Create'?null:await d.getConfig();
 if(cfg?.customConfig?.profile)use(cfg.customConfig.profile);
 else if(['Config','Create'].includes(d.state)){
   const box=document.getElementById('setup');
   box.hidden=false;document.getElementById('notice').hidden=true;
   document.getElementById('state').textContent='首次连接';
   rendered();
   await new Promise(resolve=>{
     box.onsubmit=e=>{
       e.preventDefault();
       try{use(JSON.parse(document.getElementById('profile').value.trim()));box.hidden=true;document.getElementById('profile').value='';document.getElementById('state').textContent='读取中';resolve()}
       catch{document.getElementById('checkProfile').textContent='请复制完整的配置文本，包含开头和结尾的大括号。'}
     };
   });
 }else throw Error('还没有保存配置，请让看板管理员在组件编辑页完成首次连接。');
 
 if(api.dashboard?.onDataChange)api.dashboard.onDataChange(reload);
 return api.dashboard?.state;
}
async function source(){
 let stage='连接 OEM 表';
 try{
 const table=await api.base.getTableById(src);
 stage='读取字段';
 const meta=await table.getFieldMetaList();
 const requested=[settings.model,...names];
 const wanted=requested.map(n=>meta.find(m=>clean(m.name)===clean(n)));
 if(wanted.some(m=>m?.type===403))throw new DisplayError('你没有全部 13 项的读取权限，无法计算整体完成率');
 if(!wanted.every(Boolean))throw new DisplayError('缺少 '+requested.filter((n,i)=>!wanted[i]).join('、'));
 const formula=unique(meta,formulaName);
 let mismatch=0;
 const rows=[];
 let pageToken;
 for(let i=0;i<20&&rows.length<482;i++){
  stage='第 '+(i+1)+' 批';
  const page=await table.getRecordsByPage({viewId:view,pageSize:Math.min(100,482-rows.length),pageToken,stringValue:true});
  for(const r of page.records){
    const get=i=>clean(r.fields[wanted[i].id]);
    const model=String(r.fields[wanted[0].id]??'').trim();
    let bits=0;
    for(let j=1;j<wanted.length;j++)if(get(j))bits|=1<<(j-1);
    if(formula && clean(model)){
     const expected=r.recordId+'|'+ids.map(i=>(bits>>i)&1).join('');
     if(flatText(r.fields[formula.id]).trim()!==expected)mismatch++;
    }
    rows.push({model,id:r.recordId,bits});
  }
  if(!page.hasMore||rows.length>=482)break;
  if(page.pageToken==null||page.pageToken===pageToken)throw new DisplayError('分页不完整');
  pageToken=page.pageToken;
 }
 stage='核对范围';
 if(rows.length<482||clean(rows[481].model)!==settings.last)throw new DisplayError('未能核对第 482 行。请检查可见范围与原表排序。');
 if(rows.some(r=>!r.id)||new Set(rows.map(r=>r.id)).size!==rows.length)throw new DisplayError('存在重复或不可见记录');
 const issue=formula?.type!==20?'请在 OEM 原表添加「OEM填报快照」公式字段':mismatch?mismatch+' 款的快照和原表不匹配，请核对公式顺序':'';
 return {rows,issue,summary:{...aggregate(rows),kind:'source'}};
 }catch(e){throw new DisplayError(stage+' · '+message(e,'请检查 OEM 视图与读取权限'))}
}
async function logSchema(){
 const tables=await api.base.getTableMetaList();
 const meta=unique(tables,logName);
 if(!meta)return null;
 if(!meta.id||meta.id===src||meta.isSync)throw new DisplayError('请使用当前多维表格内独立的「OEM填报记录」数据表');
 const table=await api.base.getTableById(meta.id);
 const fields=await table.getFieldMetaList();
 const value=unique(fields,'填报快照'),time=unique(fields,'记录时间');
 if(!value?.id||!time?.id||value.type!==1||time.type!==1001||value.id===time.id){
   throw new DisplayError('记录表需要「填报快照」文本列和「记录时间」创建时间列');
 }
 return {table,tableId:meta.id,valueId:value.id,timeId:time.id};
}
async function readLog(){
 const schema=await logSchema();
 if(!schema)return null;
 const {table,valueId,timeId}=schema;
 const entries=[],seen=new Set(),tokens=new Set();
 let pageToken;
 for(;;){
  const page=await table.getRecordsByPage({pageSize:100,pageToken,stringValue:false});
  for(const r of page.records){
    if(!r.recordId||seen.has(r.recordId))throw new DisplayError('日志内有重复或不可见记录，请刷新');
    seen.add(r.recordId);
    const value=flatText(r.fields[valueId]).trim();
    if(value)entries.push({value,time:createdTime(r.fields[timeId])});
  }
  if(!page.hasMore){
    if(Number.isInteger(page.total)&&page.total!==seen.size)throw new DisplayError('记录数量有变化，请刷新');
    return {schema,entries};
  }
  if(page.pageToken==null||tokens.has(page.pageToken)||!page.records.length)throw new DisplayError('记录表分页不完整');
  pageToken=page.pageToken;
  tokens.add(pageToken);
 }
}
function evaluate(sourceData,log){
 if(!log)return {cloud:{status:'missing',message:'未找到或无权查看「OEM填报记录」表',canSeed:false}};
 const {rows,issue}=sourceData;
 const {missingRows,...cloud}=cloudHistory(rows,log.entries);
 cloud.canSeed=!issue&&!cloud.invalid&&missingRows.length>0;
 if(issue){
   if(!cloud.history)cloud.status='setup';
   cloud.message=issue;
 }else if(cloud.invalid){
   cloud.message=cloud.invalid+' 条日志无法解析，请核对快照和创建时间';
 }else if(cloud.status==='ready'){
   cloud.message=cloud.outOfSync?cloud.outOfSync+' 款与最后一次记录不同，请检查自动化':
     cloud.events?'已读取 '+cloud.events+' 条云端记录':'已保存起始数据，尚未收到自动化记录';
 }else{
   cloud.message=cloud.status==='partial'?'还有 '+missingRows.length+' 款未保存起始数据':'请保存当前填报情况作为起始数据';
 }
 return {cloud,missingRows};
}
export async function read(){
 const data=await timed(source(),16000,'读取 OEM 原表超时');
 try{
   const log=await timed(readLog(),10000,'读取云端记录超时');
   return {...data.summary,cloud:evaluate(data,log).cloud};
 }catch(err){
   return {...data.summary,cloud:{status:'unavailable',message:message(err,'无法读取云端记录，请检查权限'),canSeed:false}};
 }
}
export async function save(){
 const c={tableId:src,dataRange:{type:'VIEW',viewId:view,viewName:'OEM总-表格'},series:'COUNTA'};
 return await api.dashboard.saveConfig({dataConditions:[c],customConfig:{version:3,profile:settings}});
}
export function rendered(){try{api?.dashboard?.setRendered().catch(()=>{})}catch{}}
