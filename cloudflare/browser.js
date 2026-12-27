import puppeteer from '@cloudflare/puppeteer';
const digest='095787a1996b148df6daa970c33e564fe3d6c4dd012efadef8d0f25d42a71bf5';
const encoder=new TextEncoder();
async function valid(key){
  if(!/^[a-f0-9]{40}$/.test(key))return false;
  const hash=await crypto.subtle.digest('SHA-256',encoder.encode(key));
  return Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('')===digest;
}
export default {
  async fetch(req,env){
    const url=new URL(req.url);
    if(url.pathname==='/api/cloud/status')return Response.json({browser:!!env.BROWSER},{headers:{'Cache-Control':'no-store'}});
    if(url.pathname!=='/ws/browser')return env.ASSETS.fetch(req);
    if(req.headers.get('Origin')!==url.origin||req.headers.get('Upgrade')?.toLowerCase()!=='websocket')return new Response('Forbidden',{status:403});
    const [client,socket]=Object.values(new WebSocketPair());
    socket.accept();
    serve(socket,env.BROWSER);
    return new Response(null,{status:101,webSocket:client});
  }
};
function safeUrl(raw){
  let address=String(raw||'https://duckduckgo.com/').trim();
  if(!address.includes('://'))address='https://'+address;
  const url=new URL(address);
  if(!['http:','https:'].includes(url.protocol)||url.username||url.password||!url.hostname.includes('.')||/^(?:\d+\.){3}\d+$|\.(localhost|local|internal)$/i.test(url.hostname))throw Error('Enter a public website address.');
  return url.href;
}
function serve(socket,binding){
  const slots=new Map();
  let authorized=false,engine,closed=false,queue=Promise.resolve();
  const send=data=>{if(!closed)socket.send(JSON.stringify(data))};
  const publish=s=>send({type:'browser:state',payload:s.state});
  // Do not expose account-wide session IDs, debugger URLs or credentials.
  async function usage(){
    const limits=await puppeteer.limits(binding);
    const used=limits.usedBrowserTimeSeconds;
    return {usedSeconds:Number.isFinite(used)?Math.ceil(used):null,
      available:limits.allowedBrowserAcquisitions};
  }
  async function reportClosure(sessionId){
    let error='Cloud browser disconnected. Launch the slot again.';
    try{
      const session=(await puppeteer.history(binding)).find(s=>s.sessionId===sessionId);
      if(session?.closeReasonText==='BrowserIdle')error='Cloud browser stopped after inactivity. Launch the slot again.';
      if((await usage()).usedSeconds>=600)error='Daily browser minutes used. Free time resets at midnight UTC.';
    }catch{}
    send({type:'browser:error',error});
  }
  function stopped(id,ratio='16:9'){
    return {accountId:id,status:'stopped',aspectRatio:ratio,url:'',title:'',loading:false,canGoBack:false,canGoForward:false,hasSavedSession:false,popupCount:0,error:null,viewportWidth:ratio==='9:16'?540:960,viewportHeight:ratio==='9:16'?960:540,updatedAt:new Date().toISOString()};
  }
  async function shutdown(){
    const current=engine;engine=null;
    slots.clear();
    if(current)await current.close().catch(()=>{});
  }
  socket.addEventListener('close',()=>{closed=true;void shutdown()});
  socket.addEventListener('error',()=>{closed=true;void shutdown()});
  async function stop(id){
    const slot=slots.get(id);
    slots.delete(id);
    if(slot)await slot.ctx.close().catch(()=>{});
    if(!slots.size)await shutdown();
    const state=stopped(id,slot?.state.aspectRatio);
    publish({state});return state;
  }
  async function resize(slot,ratio){
    const sizes=stopped(slot.state.accountId,ratio);
    const {viewportWidth:width,viewportHeight:height}=sizes;
    await slot.page.setViewport({width,height});
    Object.assign(slot.state,{viewportWidth:width,viewportHeight:height,aspectRatio:ratio});
    publish(slot);return slot.state;
  }
  async function start(id,body){
    const url=safeUrl(body.url);
    if(slots.size>=3)throw Error('Stop a browser before launching another. Maximum 3 active slots.');
    if(!binding)throw Error('Cloudflare Browser Run is not connected.');
    if(!engine){
      const browser=await puppeteer.launch(binding,{keep_alive:120_000});
      if(closed){await browser.close();throw Error('Disconnected');}
      engine=browser;
      const sessionId=browser.sessionId();
      browser.on('disconnected',()=>{
        if(engine!==browser)return;
        engine=null;
        for(const key of slots.keys())publish({state:stopped(key)});
        slots.clear();void reportClosure(sessionId);
      });
    }
    let ctx;
    try{
      ctx=await engine.createBrowserContext();
      const page=await ctx.newPage();
      const cdp=await page.createCDPSession();
      const slot={ctx,page,cdp,state:stopped(id,body.aspectRatio)};
      slots.set(id,slot);
      slot.state.status='starting';slot.state.url=url;
      await resize(slot,slot.state.aspectRatio);
      const prefix=encoder.encode(id);
      let last=0,latest,timer;
      cdp.on('Page.screencastFrame',({sessionId,data})=>{
        void cdp.send('Page.screencastFrameAck',{sessionId}).catch(()=>{});
        latest=data;
        if(timer)return;
        // Keep the final frame even when the page stops repainting after a click.
        const delay=85-(Date.now()-last);
        if(delay>0)timer=setTimeout(render,delay);
        else render();
      });
      function render(){
        timer=undefined;
        if(closed||slots.get(id)!==slot)return;
        const data=latest;
        last=Date.now();
        const jpeg=Uint8Array.fromBase64?Uint8Array.fromBase64(data):Uint8Array.from(atob(data),c=>c.charCodeAt(0));
        const packet=new Uint8Array(1+prefix.length+jpeg.length);
        packet[0]=prefix.length;packet.set(prefix,1);packet.set(jpeg,prefix.length+1);
        socket.send(packet.buffer);
      }
      await cdp.send('Page.startScreencast',{format:'jpeg',quality:62,maxWidth:960,maxHeight:960});
      page.on('framenavigated',frame=>{
        if(frame===page.mainFrame()){slot.state.url=frame.url();publish(slot);}
      });
      page.on('load',async()=>{
        try{
          slot.state.title=await page.title();
          const hist=await cdp.send('Page.getNavigationHistory');
          slot.state.canGoBack=hist.currentIndex>0;slot.state.canGoForward=hist.currentIndex<hist.entries.length-1;
          publish(slot);
        }catch{}
      });
      // A slow website should not tear down an otherwise usable browser.
      try{await page.goto(url,{waitUntil:'domcontentloaded',timeout:20000});}
      catch(e){
        if(e.name!=='TimeoutError')throw e;
        send({type:'browser:error',error:'Page is still loading. You can continue using this browser.'});
      }
      slot.state.status='running';slot.state.url=page.url();publish(slot);return slot.state;
    }catch(e){if(ctx)await ctx.close().catch(()=>{});await stop(id);throw e;}
  }
  async function input(slot,a){
    const p=slot.page;
    if(a.kind==='type')await p.keyboard.sendCharacter(String(a.text).slice(0,8192));
    if(a.kind==='key'){
      const keys=a.key.split('+');const key=keys.pop();
      for(const mod of keys)await p.keyboard.down(mod);
      try{await p.keyboard.press(key)}finally{for(const mod of keys)await p.keyboard.up(mod)}
    }
    if(a.kind==='wheel')await p.mouse.wheel({deltaX:a.deltaX,deltaY:a.deltaY});
    if(['click','dblclick','move','down','up'].includes(a.kind)){
      const {viewportWidth:w,viewportHeight:h}=slot.state;
      const x=Math.max(0,Math.min(w-1,a.x*w)),y=Math.max(0,Math.min(h-1,a.y*h));
      if(a.kind==='down'||a.kind==='up'){
        await p.mouse.move(x,y);
        await p.mouse[a.kind]({button:a.button,clickCount:a.clickCount===2?2:1});
      }else if(a.kind==='move')await p.mouse.move(x,y);
      else await p.mouse.click(x,y,{button:a.button||'left',count:a.kind==='dblclick'?2:1});
    }
  }
  async function command({accountId:id,op,body={}}){
    if(op==='stats')return usage();
    if(op==='heartbeat'){
      // Check the live Chromium connection, not just the dashboard WebSocket.
      const slot=slots.values().next().value;
      if(engine && slot)await slot.cdp.send('Page.getLayoutMetrics');
      return;
    }
    if(op==='stopAll')return {browsers:await Promise.all([...slots.keys()].map(stop))};
    if(op==='resizeAll')return {browsers:await Promise.all([...slots.values()].map(s=>resize(s,body.aspectRatio)))};
    if(!/^[a-zA-Z0-9_-]{1,80}$/.test(id))throw Error('Invalid slot');
    const slot=slots.get(id);
    if(op==='stop'||body.action==='clear_session')return stop(id);
    if(op==='viewport')return slot?resize(slot,body.aspectRatio):stopped(id,body.aspectRatio);
    if(op==='start'&&!slot)return start(id,body);
    if(!slot)throw Error('Launch this browser first.');
    if(op==='input')await input(slot,body);
    if(op==='navigate'||op==='start')await slot.page.goto(safeUrl(body.url),{waitUntil:'domcontentloaded',timeout:20000});
    if(op==='action'){
      const method={back:'goBack',forward:'goForward',reload:'reload'}[body.action];
      if(['goBack','goForward','reload'].includes(method))await slot.page[method]({waitUntil:'domcontentloaded',timeout:15000});
    }
    return slot.state;
  }
  socket.addEventListener('message',e=>{
    if(typeof e.data!=='string'||e.data.length>32768)return;
    queue=queue.then(async()=>{
      if(closed)return;
      const msg=JSON.parse(e.data);
      if(msg.type==='auth'){
        authorized=await valid(msg.key);
        send({type:'auth',ok:authorized});return;
      }
      if(!authorized||msg.type!=='command')return;
      try{const result=await command(msg);if(msg.seq)send({type:'response',seq:msg.seq,result});}
      catch(e){
        const reason=String(e.message);
        const error=/quota|time limit/i.test(reason)?'Daily browser minutes used. Free time resets at midnight UTC.':
          /429|concurrent/i.test(reason)?'Cloudflare is limiting new sessions. Stop another browser or retry shortly.':/net::ERR/.test(reason)?'The website could not load. Try another URL.':'Cloud browser: '+reason.split('\n')[0].slice(0,155);
        send({type:msg.seq?'response':'browser:error',seq:msg.seq,error});
      }
    }).catch(()=>send({type:'browser:error',error:'Invalid browser command'}));
  });
}
