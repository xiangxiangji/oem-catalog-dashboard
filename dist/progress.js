export const names=Array.from({length:13},(_,i)=>'资料'+(i+1));
export const people=[['',0,[0,1,2]],['',0,[3]],['',0,[4]],['',1,[5,6,7,8,9]],['',2,[10,11,12]]];
export const teams=['','',''];
export let boundary='';
export function configure(p){
 const valid=v=>typeof v==='string'&&v.trim().length>0&&v.length<=100&&!/[<>&"\x00-\x1f]/.test(v);
 const list=(items,n)=>Array.isArray(items)&&items.length===n&&items.every(valid)&&new Set(items).size===n;
 if(!p||!/^tbl[a-zA-Z0-9]+$/.test(p.table)||!/^vew[a-zA-Z0-9]+$/.test(p.view)||
    !valid(p.model)||!valid(p.last)||!list(p.fields,13)||!list(p.teams,3)||!list(p.people,5))throw Error('配置不完整，请复制完整的一行内容');
 names.splice(0,13,...p.fields);teams.splice(0,3,...p.teams);people.forEach((r,i)=>r[0]=p.people[i]);boundary=p.last;
 return {table:p.table,view:p.view,model:p.model,last:p.last,fields:[...names],teams:[...teams],people:[...p.people]};
}

export const ids=names.map((_,i)=>i),byTeam=teams.map((_,t)=>people.filter(p=>p[1]===t).flatMap(p=>p[2]));
export const sum=list=>list.reduce((a,b)=>a+b,0);
export const clean=s=>String(s??'').replace(/[\s\u200b-\u200f\ufeff]/g,'');
export const day=86400000;
export function monday(time){
 const d=new Date(time+8*3600000);
 return Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate()-(d.getUTCDay()+6)%7);
}
export function dayText(x){return new Date(x).toISOString().slice(5,10).replace('-','/')}
export function aggregate(rows){
 if(rows.length<482)throw Error('可见范围不足 482 行，请检查 OEM 总表视图和读取权限。');
 const part=rows.slice(0,482);
 if(clean(part.at(-1).model)!==boundary)throw Error('第 482 行的型号已变化，请核对 OEM 总表的排序或筛选。');
 const valid=part.filter(r=>clean(r.model));
 const done=ids.map(()=>0),one=ids.map(()=>[]),missing=ids.map(()=>[]),keys=[];
 let full=0;
 for(const r of valid){
   const empty=[];
   for(const f of ids){
     if(r.bits&(1<<f)){done[f]++;keys.push(r.id+'#'+f)}
     else{empty.push(f);missing[f].push(r.model)}
   }
   if(!empty.length)full++;
   if(empty.length===1)one[empty[0]].push(r.model);
 }
 return {n:valid.length,done,full,one,missing,keys};
}
export function record(obs,s,time){
 const w=monday(time),wk=String(w);
 if(!obs||obs.kind!==s.kind||!obs.weeks)obs={kind:s.kind,weeks:{},first:time};
 const isRaw=Array.isArray(s.keys);
 const current=obs.weeks[wk]??={start:time,base:s.done.slice(),add:ids.map(()=>0)};
 if(isRaw){
   const seen=new Set(obs.seen||[]);
   for(const key of s.keys)if(!seen.has(key)){
     if(obs.seen)current.add[Number(key.split('#').at(-1))]++;
     seen.add(key);
   }
   obs.seen=Array.from(seen);
 }else current.add=s.done.map((v,i)=>v-current.base[i]);
 current.done=s.done.slice();current.full=s.full;current.n=s.n;current.last=time;
 current.near=s.one?.map(v=>v.length)??null;
 for(const k of Object.keys(obs.weeks))if(+k<w-day*7*12)delete obs.weeks[k];
 return obs;
}

const prefix = 'OEM1|';
const weekLength = 7 * day;
const zone = 8 * 3600000;
const maxBits = (1 << ids.length) - 1;
const validId = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,96}$/.test(id);
const validState = s => typeof s === 'string' && /^[01]{13}$/.test(s);
const toMask = s => ids.reduce((mask,i) => mask | (Number(s[i]) << i), 0);
const toString = mask => ids.map(i => (mask >> i) & 1).join('');
const zeros = () => ids.map(() => 0);

function eligible(rows) {
  const valid = rows.slice(0,482).filter(row => clean(row.model));
  const seen = new Set();
  for (const {id,bits} of valid) {
    if (!validId(id) || seen.has(id)) throw Error('OEM 产品记录 ID 无效或重复');
    if (!Number.isInteger(bits) || bits < 0 || bits > maxBits) throw Error('OEM 填报状态无效');
    seen.add(id);
  }
  return valid;
}

// Only opaque row IDs and 13 presence flags are saved. No product names or cell contents.
export function packBaseline(rows) {
  const parts = [];
  let chunk = [];
  for (const {id,bits} of eligible(rows)) {
    const pair = [id,toString(bits)];
    if (prefix.length + JSON.stringify([...chunk,pair]).length >= 2400) {
      parts.push(prefix + JSON.stringify(chunk));
      chunk = [];
    }
    chunk.push(pair);
  }
  if (chunk.length) parts.push(prefix + JSON.stringify(chunk));
  return parts;
}

function decodeBaseline(line) {
  const pairs = JSON.parse(line.slice(prefix.length));
  if (!Array.isArray(pairs) || !pairs.length || pairs.length > 482) throw Error();
  const seen = new Set();
  for (const pair of pairs) {
    if (!Array.isArray(pair) || pair.length !== 2 || !validId(pair[0]) ||
        !validState(pair[1]) || seen.has(pair[0])) throw Error();
    seen.add(pair[0]);
  }
  return pairs;
}

function snapshot(state) {
  const done = zeros(), near = zeros();
  let full = 0;
  for (const bits of state.values()) {
    for (const i of ids) if (bits & (1 << i)) done[i]++;
    const gap = maxBits ^ bits;
    if (!gap) full++;
    else if (!(gap & (gap - 1))) near[Math.log2(gap)]++;
  }
  return {done, near, full, n:state.size};
}

export function cloudHistory(rows, entries, now = Date.now()) {
  const valid = eligible(rows);
  const scope = new Set(valid.map(r => r.id));
  const baseline = new Map(), events = [];
  let invalid = 0;
  for (const entry of entries) {
    const value = String(entry?.value ?? '').trim();
    if (!value) continue;
    const time = Number(entry.time);
    if (!Number.isSafeInteger(time) || time < Date.UTC(2010,0,1) || time > now) {
      invalid++;
      continue;
    }
    if (value.startsWith(prefix)) {
      let pairs;
      try { pairs = decodeBaseline(value); } catch { invalid++; continue; }
      for (const [id,s] of pairs) {
        if (scope.has(id) && (!baseline.has(id) || baseline.get(id).time > time)) {
          baseline.set(id, {id,time,bits:toMask(s),base:true});
        }
      }
    } else {
      const fields = value.split('|');
      if (fields.length !== 2 || !validId(fields[0]) || !validState(fields[1])) {
        invalid++;
        continue;
      }
      if (scope.has(fields[0])) events.push({id:fields[0],bits:toMask(fields[1]),time});
    }
  }
  const missingRows = valid.filter(row => !baseline.has(row.id));
  const status = !baseline.size ? 'empty' : missingRows.length ? 'partial' : 'ready';
  const baselineTime = baseline.size ? Math.min(...Array.from(baseline.values(), b => b.time)) : null;
  const result = {status, history:null, events:events.length, baselineTime, missingRows, invalid};
  if (status !== 'ready') return result;

  // Each product starts at its earliest valid baseline, including after a partial retry.
  const timeline = [...baseline.values(), ...events.filter(e => e.time >= baseline.get(e.id).time)];
  timeline.sort((a,b) => a.time - b.time || Number(!!b.base) - Number(!!a.base));
  const state = new Map(), seen = new Map(), weeks = {};
  const current = monday(now);
  const counts = zeros();
  let cursor = 0;
  for (let key = monday(baselineTime); key <= current; key += weekLength) {
    const start = Math.max(baselineTime, key - zone);
    const last = Math.min(now, key + weekLength - zone - 1);
    const add = zeros();
    const opening = counts.slice();
    while (cursor < timeline.length && timeline[cursor].time <= last) {
      const {id,bits,base} = timeline[cursor++];
      const prior = seen.get(id) ?? 0;
      const previous = state.get(id) ?? 0;
      for (const i of ids) {
        counts[i] += ((bits >> i) & 1) - ((previous >> i) & 1);
        if (base) opening[i] += (bits >> i) & 1;
        else if ((bits & ~prior) & (1 << i)) add[i]++;
      }
      seen.set(id,prior | bits);
      state.set(id,bits);
    }
    const week = {start,last,add,base:opening,snapshot:key !== current};
    if (week.snapshot) Object.assign(week,snapshot(state));
    else {
      const {done,one,full,n} = aggregate(rows);
      Object.assign(week,{done,near:one.map(items => items.length),full,n});
    }
    weeks[key] = week;
  }
  result.outOfSync = valid.filter(row => state.get(row.id) !== row.bits).length;
  result.history = {kind:'cloud',weeks,first:baselineTime};
  return result;
}