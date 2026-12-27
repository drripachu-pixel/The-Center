// Cloudflare-only build. All modifications happen in a disposable copy.
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
const dir = fs.mkdtempSync('.web-build-');
for (const f of ['src','public','index.html','vite.config.ts','tsconfig.json']) {
  if (fs.existsSync(f)) {
    fs.cpSync(f,dir+'/'+f,{recursive:true,filter:(src)=>!src.includes('assets/aistudio')});
  }
}
process.chdir(dir);
function patch(file,from,to) {
  const src=fs.readFileSync(file,'utf8');
  if(!src.includes(from)) throw Error('Review web integration in '+file);
  fs.writeFileSync(file,src.replace(from,to));
}
patch('src/App.tsx','    connect();', '    // No server events in browser storage mode.');
fs.copyFileSync('../cloudflare/client.tsx','src/lib/cloud.tsx');
patch('src/lib/cloud.tsx', '../src/lib/browsing', './browsing');
fs.copyFileSync('../cloudflare/browser.js','browser.js');
fs.copyFileSync('../cloudflare/engine.js','engine.js');
patch('src/lib/useBrowserStream.ts','ws.binaryType =', 'link(ws); ws.binaryType =');
patch('src/lib/useBrowserStream.ts','ws.send(JSON.stringify(event));','input(event);');
patch('src/lib/useBrowserStream.ts','setConnected(false);','setStates({}); setConnected(false);');
patch('src/lib/useBrowserStream.ts','import {', "import {link,input} from './cloud';\nimport {");
patch('src/App.tsx','import {', "import {CloudAccess} from './lib/cloud';\nimport {");
patch('src/App.tsx','Reconnecting...', 'Browser storage');
patch('src/App.tsx','Launch All','Launch first 3');
patch('src/App.tsx','Launching all browsers...', 'Started the first three cloud browsers.');
patch('src/App.tsx','<main className="flex-1 p-4 sm:p-6 max-w-[1600px] w-full mx-auto">', '$&<CloudAccess/>');
patch('src/lib/api.ts','let inMemoryToken', "import {cloud} from './cloud';\nlet inMemoryToken");
patch('src/lib/api.ts','  const headers = new Headers(options.headers);',`
  if(path.includes('/browser/')||path.startsWith('/api/browsers/'))return await cloud(path,options) as T;
  return localRequest(path,options) as T;
  const headers = new Headers(options.headers);`);
fs.appendFileSync('src/lib/api.ts','\n'+localRequest.toString());
function localRequest(path,options={}) {
  const key='center.web.v1', now=new Date().toISOString();
  const uuid=()=>crypto.randomUUID();
  const account=i=>({id:uuid(),slotIndex:i,displayName:'Slot '+i,handle:'',niche:'',googleEmail:'',browserProfile:'',profileUrl:'',avatarUrl:null,avatarInitials:'S'+i,avatarTone:'blue',configured:false,connectionStatus:'disconnected',sessionExpiresAt:new Date(Date.now()+86400000).toISOString(),workflowMode:'Idle',sessionState:'idle',targetDurationMinutes:60,elapsedSeconds:0,sessionStartedAt:null,lastActivityText:'Ready',lastActivityAt:now,errorMessage:null,notes:'',hasPrivateNote:false,followers:0,videoCount:0,totalLikes:0,avgEngagementRate:0,tiktokConnected:false,lastSyncedAt:null,createdAt:now,updatedAt:now});
  const raw=localStorage.getItem(key);
  const db=raw?JSON.parse(raw):{accounts:Array.from({length:8},(_,i)=>account(i+1)),comments:[],metrics:[],templates:[],schedules:[],auditLogs:[]};
  const save=()=>localStorage.setItem(key,JSON.stringify(db));
  if(!raw)save();
  const security={passcodeConfigured:false,envPasscodeActive:false,isLocked:false,authenticated:false,vaultKeySource:'ephemeral',expiringSoonCount:0,expiredCount:0};
  const system={hostname:'Browser only',platform:'Web',nodeVersion:'N/A',uptimeSeconds:Math.floor(performance.now()/1000),cpuLoad1m:0,cpuCount:0,memoryUsedBytes:0,memoryTotalBytes:0,dbSizeBytes:new Blob([raw||'']).size,wsClients:0,activeSessions:db.accounts.filter(a=>a.sessionState==='running').length,vaultKeyPersistent:false,sampledAt:now};
  if(path==='/api/bootstrap')return {...db,system,security};
  if(path==='/api/tiktok/config')return {configured:false,redirectUri:''};
  if(path==='/api/security/status')return security;
  if(path==='/api/browsers'||path==='/api/browsers/viewport')return {browsers:[]};
  const cleanPath=path.split('?')[0];
  const [,,kind,id,action]=cleanPath.split('/');
  const body=JSON.parse(options.body||'{}'), method=options.method||'GET';
  const rows=db[kind];
  const desktop=()=>{throw Error('This feature needs a separate service integration and is unavailable in this deployment.')};
  if(!['accounts','comments','metrics','templates','schedules'].includes(kind)||!Array.isArray(rows))desktop();
  let item=rows.find(r=>r.id===id);
  if(action==='videos')return {videos:[]};
  if(action==='private-note'&&method==='GET')return {note:'',encrypted:false,vaultKeySource:'ephemeral'};
  if(body.profileUrl && !/^https?:\/\//i.test(body.profileUrl))throw Error('Use an https:// profile URL.');
  if(action==='session'||id==='bulk-session'){
    const op=body.action.split('_')[0];
    for(const a of item?[item]:id==='bulk-session'?rows:[]){
      if(a.sessionStartedAt)a.elapsedSeconds+=Math.max(0,Math.floor((Date.now()-Date.parse(a.sessionStartedAt))/1000));
      if(op==='reset')a.elapsedSeconds=0;
      a.sessionStartedAt=op==='start'?now:null;
      a.sessionState=({start:'running',stop:'stopped',pause:'paused',reset:'idle'})[op];
      a.workflowMode=body.workflowMode||a.workflowMode;
      a.lastActivityAt=now;a.lastActivityText='Timer: '+op;
    }
    save();return item||rows;
  }
  if(action)desktop();
  if(method==='POST'&&!id){
    item={...(kind==='accounts'?account(Math.max(0,...rows.map(a=>a.slotIndex))+1):{}),...body,id:uuid(),createdAt:now,updatedAt:now};
    if(kind==='metrics')item.engagementRate=item.views?100*(+item.likes + +item.comments + +item.shares)/item.views:0;
    rows.push(item);
  }else if(method==='PATCH'&&item)Object.assign(item,body,{updatedAt:now});
  else if(method==='DELETE'&&item){rows.splice(rows.indexOf(item),1);save();return {deleted:true};}
  else desktop();
  if(kind==='accounts'){
    item.configured=true;item.avatarInitials=(item.displayName||item.handle||'S').slice(0,2).toUpperCase();
  }
  save();return item;
}
fs.writeFileSync('package.json',JSON.stringify({private:true,type:'module',dependencies:{
  '@cloudflare/puppeteer':'3.0.0',esbuild:'^0.28.0',react:'^19.0.0','react-dom':'^19.0.0',vite:'^6.4.0','@vitejs/plugin-react':'^4.4.0','@tailwindcss/vite':'^4.1.0',tailwindcss:'^4.1.0','lucide-react':'^0.577.0',recharts:'^3.0.0','react-is':'^19.0.0',zod:'^4.0.0','vite-plugin-pwa':'^2.0.0'
}}));
execFileSync('npm',['install','--no-audit','--no-fund'],{stdio:'inherit'});
process.env.VITE_CENTER_WEB='1';
execFileSync('node_modules/.bin/vite',['build'],{stdio:'inherit'});
fs.cpSync('dist','../web-dist',{recursive:true});

execFileSync('node_modules/.bin/esbuild',['browser.js','--bundle','--platform=neutral','--main-fields=module,main','--external:node:*','--format=esm','--minify','--outfile=../web-dist/_worker.js'],{stdio:'inherit'});
fs.writeFileSync('../web-dist/_routes.json',JSON.stringify({version:1,include:['/ws/browser','/api/cloud/status'],exclude:[]}));
