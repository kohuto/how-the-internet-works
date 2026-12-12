/* Local authentication lesson: real PBKDF2, simulated HTTPS/server, memory only. */
(() => {
  'use strict';
  const {PRIVACY_OWNERS,webAddress}=globalThis.InternetLab;
  const encoder=new TextEncoder(),ITERATIONS=600000;
  const hex=bytes=>Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
  const unhex=s=>Uint8Array.from(s.match(/../g),x=>parseInt(x,16));
  const random=length=>hex(crypto.getRandomValues(new Uint8Array(length)));
  const seeds=[
    ['ctenar1','ctenar-1','32c896dc6d8e0d3506a1ee92a83921bd','cf3794a0404056ca1777428fc973e5505974f8c82d5d22ab50a7699dd863fec6'],
    ['matej','ctenar-2','fb16ab2ae6af027d8e88c3641ed1d020','2c449615f71bcc60bdb09146149261455aa8af218c063de2bd45dc2373bfa42c'],
    ['host','ctenar-3','9135499eaf6519c257b68df924c52ad1','7782168c8f89a1fa2fc1e19e0536f293a2fcb6c77ac502c53073162ee6d95ce1']
  ];
  async function passwordHash(password,salt,iterations=ITERATIONS){
    if(!globalThis.crypto?.subtle)throw new Error('Výpočet hesla vyžaduje Web Crypto. Otevři aplikaci v moderním prohlížeči přes localhost nebo HTTPS.');
    const key=await crypto.subtle.importKey('raw',encoder.encode(password),'PBKDF2',false,['deriveBits']);
    return hex(new Uint8Array(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:unhex(salt),iterations},key,256)));
  }
  class AuthService {
    constructor(sim){
      this.sim=sim;this.net=sim.net;this.pending=null;
      this.state=this.net.server.auth={serial:3,accounts:new Map(),sessions:new Map(),clients:{},last:null};
      for(const [username,id,salt,hash] of seeds)this.state.accounts.set(username,{username,id,email:sim.privacy.state.accounts.get(id).profile.email,salt,hash,algorithm:'PBKDF2-HMAC-SHA-256',iterations:ITERATIONS,watchLater:[]});
      for(const device of Object.keys(PRIVACY_OWNERS))this.state.clients[device]={user:null,watchLater:[],state:'ready',error:'',notice:'',lastOp:null};
      sim.privacy.auth=this;
    }
    publicUser(a){return a?{id:a.id,username:a.username}:null;}
    issue(a,secure=true){const token=random(32);this.state.sessions.set(token,{account:a.id,username:a.username,secure,created:this.net.cookieTime,expiresAt:this.net.cookieTime+3600});return token;}
    cookie(value,secure=true){return {name:'youtube_session',value,domain:'youtube.test',path:'/',secure,httpOnly:true,sameSite:'Lax',expiresAt:this.net.cookieTime+3600};}
    token(request){return /(?:^|;\s*)youtube_session=([a-f0-9]{64})(?:;|$)/.exec(request.cookie||'')?.[1];}
    account(request,secure=true){const session=this.state.sessions.get(this.token(request));return session&&session.expiresAt>this.net.cookieTime&&(!session.secure||secure)?[...this.state.accounts.values()].find(a=>a.id===session.account):null;}
    viewer(request,secure=true){const a=this.account(request,secure);return {user:this.publicUser(a),watchLater:a?[...(a.watchLater||[])]:[]};}
    validate(p){
      const address=webAddress(p.address),op=p.authOp;
      if(!this.state.clients[p.device||'laptop']||address?.server!=='web'||!['register','login','status','logout','saved','save','remove'].includes(op))return false;
      if(['save','remove'].includes(op))return globalThis.InternetLab.YOUTUBE_VIDEOS.some(v=>v.id===p.videoId);
      if(!['register','login'].includes(op))return true;
      return typeof p.username==='string'&&/^[a-z0-9_-]{3,24}$/.test(p.username)&&typeof p.password==='string'&&p.password.length>=4&&p.password.length<=80&&(!p.email||/^[^\s@]{1,40}@[^\s@]{1,40}\.test$/.test(p.email));
    }
    begin(device){Object.assign(this.state.clients[device],{state:'loading',error:'',notice:''});}
    response(status,op,message,account,setCookie){return {status,title:message,auth:{ok:status<400,op,message,user:this.publicUser(account),watchLater:account?[...(account.watchLater||[])]:[]},...(setCookie?{setCookie}:{}),revision:0};}
    sessionLine(token,secure=true,maxAge=3600){return `youtube_session=${token}; Path=/; Max-Age=${maxAge}${secure?'; Secure':''}; HttpOnly; SameSite=Lax`;}
    revoke(request){this.state.sessions.delete(this.token(request));}
    beginServer(request,packet){
      const sim=this.sim,op=request.path.split('/').at(-1),secure=packet.kind==='https-request',a=this.account(request,secure);
      const send=response=>this.send(response,packet);
      if(request.host!=='youtube.test'||request.method!==(['status','saved'].includes(op)?'GET':'POST')){send(this.response(400,op,'Neplatný požadavek na účet.'));return;}
      if(['status','saved'].includes(op)){send(this.response(a?200:401,op,a?'Přihlášení bylo ověřeno.':'Pro zobrazení uložených videí se přihlas.',a));return;}
      if(op==='logout'){this.revoke(request);send(this.response(200,op,'Byl jsi odhlášen.',null,this.net.featureEnabled('cookies')?this.sessionLine('',secure,0):null));return;}
      let body;try{body=JSON.parse(request.message);}catch{send(this.response(400,op,'Neplatný formulář.'));return;}
      if(['save','remove'].includes(op)){
        if(!a){send(this.response(401,op,'Pro uložení videa se přihlas.'));return;}
        if(!globalThis.InternetLab.YOUTUBE_VIDEOS.some(v=>v.id===body.videoId)){send(this.response(400,op,'Video nebylo nalezeno.'));return;}
        a.watchLater??=[];
        if(op==='save'&&!a.watchLater.includes(body.videoId))a.watchLater.push(body.videoId);
        if(op==='remove')a.watchLater=a.watchLater.filter(id=>id!==body.videoId);
        send(this.response(200,op,op==='save'?'Video bylo uloženo.':'Video bylo odebráno.',a));return;
      }
      if(!this.validate({...body,authOp:op,device:sim.clientId(),address:`${secure?'https':'http'}://youtube.test`})){send(this.response(400,op,'Zkontroluj uživatelské jméno a heslo.'));return;}
      const known=this.state.accounts.get(body.username);
      if(op==='register'&&known){send(this.response(409,op,'Toto uživatelské jméno už existuje.'));return;}
      const salt=op==='register'?random(16):(known||this.state.accounts.get('ctenar1')).salt,iterations=op==='register'?ITERATIONS:known?.iterations||ITERATIONS;
      const task={run:sim.run,op,username:body.username,email:body.email||body.username+'@youtube.test',salt,iterations,known,request,packet,secure,result:null,error:null};
      this.pending=task;this.state.last={op,username:task.username,phase:'hashing',salt,iterations,hash:null,storedHash:known?.hash||null,match:null};
      task.promise=passwordHash(body.password,salt,iterations).then(hash=>{task.result=hash;},error=>{task.error=error.message;}).then(()=>{
        if(this.pending!==task||sim.run!==task.run||sim.status!=='running')return;
        sim.next([{kind:'auth-finish',node:'web',packet,title:op==='register'?'Server ukládá otisk hesla':'Server porovnává otisk hesla',description:'Další krok provede uložení nebo ověření účtu v databázi.'}]);
        sim.onAsyncReady?.();
      });
    }
    get working(){return !!this.pending&&!this.pending.result&&!this.pending.error;}
    complete(){
      const t=this.pending;if(!t||t.run!==this.sim.run)return;
      this.pending=null;
      if(t.error){this.state.last.phase='error';this.send(this.response(503,t.op,t.error),t.packet);return;}
      Object.assign(this.state.last,{phase:'done',hash:t.result});
      if(t.op==='register'){
        if(this.state.accounts.has(t.username)){this.send(this.response(409,t.op,'Toto uživatelské jméno už existuje.'),t.packet);return;}
        const id=`ctenar-${++this.state.serial}`,account={id,username:t.username,email:t.email,salt:t.salt,hash:t.result,algorithm:'PBKDF2-HMAC-SHA-256',iterations:ITERATIONS,watchLater:[]};
        this.state.accounts.set(t.username,account);
        this.sim.privacy.state.accounts.set(id,{id,profile:{name:t.username,email:t.email,genres:'Zatím nevybrané'},visits:[],visitorIds:new Set(),collecting:true,erased:false,revision:0,hold:false,document:null});
        this.send(this.response(201,t.op,'Účet byl vytvořen. Nyní se můžeš přihlásit.'),t.packet);
      }else{
        let difference=0;const stored=t.known?.hash||'0'.repeat(64);for(let i=0;i<64;i++)difference|=stored.charCodeAt(i)^t.result.charCodeAt(i);
        const match=!!t.known&&difference===0;this.state.last.match=match;
        if(!match){this.send(this.response(401,t.op,'Uživatelské jméno nebo heslo není správné.'),t.packet);return;}
        this.revoke(t.request);
        const token=this.net.featureEnabled('cookies')?this.issue(t.known,t.secure):null;
        this.send(this.response(200,t.op,'Přihlášení proběhlo úspěšně.',t.known,token?this.sessionLine(token,t.secure):null),t.packet);
      }
    }
    send(response,packet){
      this.sim.current.description=response.auth.message+' Zařízení čeká na doručení odpovědi.';response.bodyBytes=encoder.encode(JSON.stringify(response.auth)).length;this.sim.webReply=response;
      this.sim.next(packet.kind==='https-request'?[{kind:'web-encrypt-response',node:'web',packet,title:'Server šifruje odpověď k účtu',description:'Výsledek a případná Set-Cookie putují zpět přes HTTPS.'}]:[this.sim.originate(this.sim.replyPacket('http-response',packet,response))]);
    }
    receivePage(device,viewer){Object.assign(this.state.clients[device],{user:viewer?.user||null,watchLater:[...(viewer?.watchLater||[])],state:'ready',error:'',notice:'',lastOp:null});}
    receive(device,response){
      const c=this.state.clients[device],jar=this.net.browserFor(device).cookies,p=response.auth;
      if(response.setCookie&&this.net.featureEnabled('cookies')){
        jar.lastReceived=response.setCookie;
        if(jar.allowed){if(p.op==='logout')jar.session=null;else jar.session=this.cookie(response.setCookie.split(';')[0].split('=')[1],/;\s*Secure(?:;|$)/.test(response.setCookie));jar.receiveNote='Přihlašovací cookie byla přijata.';}
        else jar.receiveNote='Přihlašovací cookie nebyla uložena: cookies jsou zakázané.';
      }
      Object.assign(c,{state:p.ok?'ready':'error',error:p.ok?'':p.message,notice:p.message,lastOp:p.op});
      if(p.op!=='register'){
        c.user=p.user;c.watchLater=[...(p.watchLater||[])];
        Object.assign(this.sim.privacy.state.clients[device],{snapshot:null,receipt:null,state:'idle',error:'',notice:'Načti údaje aktuálně přihlášeného účtu.'});
      }
    }
    failure(device){this.cancel();Object.assign(this.state.clients[device],{state:'error',error:'Odpověď nedorazila. Zkus požadavek zopakovat.'});}
    cancel(){this.pending=null;if(this.state.last?.phase==='hashing')this.state.last.phase='interrupted';}
  }
  Object.assign(globalThis.InternetLab,{AuthService,passwordHash,AUTH_ITERATIONS:ITERATIONS});
})();
