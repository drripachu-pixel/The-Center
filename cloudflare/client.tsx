import {useEffect,useState} from 'react';
let socket:WebSocket|null=null, seq=0, unlocked=false;
const events=new EventTarget();
let usedSeconds:number|null=null;
function refreshUsage(){
  if(!unlocked)return;
  void call('stats').then(result=>{
    const usage=result as {usedSeconds:number|null};
    usedSeconds=usage.usedSeconds;
    events.dispatchEvent(new Event('change'));
  }).catch(()=>{}); // Reporting must not prevent browser use.
}
const pending=new Map<number,{resolve:(result:unknown)=>void,reject:(error:Error)=>void}>();
function update(ok:boolean){
  unlocked=ok;events.dispatchEvent(new Event('change'));
}
function auth(key:string){
  if(socket?.readyState!==1)throw Error('Cloud server is reconnecting.');
  socket.send(JSON.stringify({type:'auth',key:key.trim()}));
}
export function link(ws:WebSocket){
  socket=ws;
  const active=new Set<string>();
  const heartbeat=()=>{
    if(socket===ws && unlocked && active.size && !document.hidden && ws.readyState===WebSocket.OPEN){
      ws.send(JSON.stringify({type:'command',op:'heartbeat'}));
    }
  };
  const timer=window.setInterval(heartbeat,25_000);
  document.addEventListener('visibilitychange',heartbeat);
  ws.addEventListener('open',()=>{
    events.dispatchEvent(new Event('change'));
    const key=sessionStorage.getItem('center.unlock');
    if(key)auth(key);
  });
  ws.addEventListener('message',e=>{
    if(typeof e.data!=='string')return;
    const msg=JSON.parse(e.data);
    if(msg.type==='auth'){
      update(msg.ok);
      if(msg.ok)refreshUsage();
      if(!msg.ok){sessionStorage.removeItem('center.unlock');events.dispatchEvent(new Event('denied'))}
    }
    if(msg.type==='browser:state'){
      const {accountId,status}=msg.payload;
      if(status==='running')active.add(accountId);
      else if(active.delete(accountId) && !active.size)refreshUsage();
    }
    if(msg.type==='response'){
      const call=pending.get(msg.seq);
      if(!call)return;
      pending.delete(msg.seq);
      if(msg.error)call.reject(Error(msg.error));else call.resolve(msg.result);
    }
  });
  ws.addEventListener('close',()=>{
    window.clearInterval(timer);
    document.removeEventListener('visibilitychange',heartbeat);
    if(socket!==ws)return;
    socket=null;update(false);
    for(const call of pending.values())call.reject(Error('Cloud browser connection lost. Launch again after reconnecting.'));
    pending.clear();
  });
}
export function CloudAccess(){
  const [,render]=useState(0),[warning,warn]=useState('');
  useEffect(()=>{
    const refresh=()=>render(n=>n+1);
    const denied=()=>warn('Invalid key. Check your private access file.');
    events.addEventListener('change',refresh);events.addEventListener('denied',denied);refresh();
    return ()=>{events.removeEventListener('change',refresh);events.removeEventListener('denied',denied)};
  },[]);
  return <section className="mb-4 rounded-xl border border-blue-400/25 bg-blue-500/10 px-4 py-3 text-xs text-slate-300">
    <div className="flex gap-3 flex-wrap items-center justify-between">
      <strong className="text-sm text-slate-100">{unlocked?'Cloud browsers connected':socket?.readyState===1?'Unlock cloud browsers':'Connecting to Cloudflare…'}</strong>
      {unlocked?<button onClick={()=>{sessionStorage.removeItem('center.unlock');socket?.close();update(false)}}>Stop and lock</button>:
        <form className="flex flex-wrap gap-2" onSubmit={e=>{e.preventDefault();const key=String(new FormData(e.currentTarget).get('key')).trim();warn('');sessionStorage.setItem('center.unlock',key);try{auth(key)}catch{warn('Waiting for server…')}}}>
          <input className="rounded-md bg-slate-950 px-3 py-2" name="key" type="password" placeholder="Private browser key" aria-label="Private browser key" autoComplete="off" required/>
          <button className="rounded-md bg-blue-600 text-white font-semibold px-4 py-2" type="submit">Unlock</button>
        </form>}
    </div>
    {!unlocked&&warning&&<div role="alert" className="text-amber-300">{warning}</div>}
    <p className="mt-2">Free plan · 10 browser minutes per day across all slots. {unlocked && usedSeconds!==null && <strong>Cloudflare last reported {Math.max(0,600-usedSeconds)} seconds left. </strong>}Visible sessions stay active and use time. Stop when done. Hidden sessions can close after 2 idle minutes. Dashboard records stay in this browser.</p>
  </section>
}
function call(op:string,accountId?:string,body?:any){
  if(!unlocked||socket?.readyState!==1)throw Error('Unlock cloud browsers at the top of the dashboard first.');
  const id=++seq;
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{pending.delete(id);reject(Error('Cloud browser timed out. Check your connection.'))},45000);
    pending.set(id,{resolve:r=>{clearTimeout(timer);resolve(r)},reject:e=>{clearTimeout(timer);reject(e)}});
    socket!.send(JSON.stringify({type:'command',op,accountId,body,seq:id}));
  });
}
export function input(event:any){
  if(unlocked&&event.type==='input')socket?.send(JSON.stringify({type:'command',accountId:event.accountId,op:'input',body:event.action}));
}
export async function cloud(path:string,options:RequestInit){
  const body=JSON.parse(String(options.body||'{}'));
  if(path==='/api/browsers/viewport')return unlocked?call('resizeAll',undefined,body):{browsers:[]};
  if(path==='/api/browsers/bulk'){
    if(body.action==='stop_all')return call('stopAll');
    const data=JSON.parse(localStorage.getItem('center.web.v1')||'{}');
    const browsers=[];
    for(const a of data.accounts.slice(0,3))browsers.push(await call('start',a.id,{...body,url:a.profileUrl||undefined}));
    return {browsers};
  }
  const [,,,id,,op]=path.split('/');
  if(!unlocked&&op==='viewport')return {accountId:id,status:'stopped',aspectRatio:body.aspectRatio};
  return call(op,id,body);
}
