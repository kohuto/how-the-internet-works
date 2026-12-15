(() => {
  'use strict';
  const {Network,MESSAGE_MSS,makeMessage,messagePlan,CHATBOT_REPLY,webAddress,requestText,responseText,responseBody,WebCookies,LibraryPreferences,ModelTLS,PrivacyService,AuthService,AdsScenario,VPNTransport,PhishingScenario,MITMScenario,MailScenario}=globalThis.InternetLab;
  const encoder=new TextEncoder(),decoder=new TextDecoder();
  const MSS=MESSAGE_MSS;
  const DELIVERY_MSS=MESSAGE_MSS;
  const PACKET_GAP=3;
  const CLOUD_MSS=160;
  const DEFAULT_MESSAGE='Čau Matěji! Nechceš zítra po škole vyrazit ven?';
  // These are bookkeeping/forwarding events, not separate stops in the playback UI.
  const ROUTINE_STEP_EVENTS=new Set(['prepare','segment','origin','switch','route','radio-relay','satellite-relay','satellite-flight','cloud-prepare','chatbot-prepare','ig-check-prepare','relay','receipt-relay','mail-part','wa-encrypted']);
  class TCPReceiveStream {
    constructor(firstSeq,length) {
      this.firstSeq=firstSeq>>>0;this.length=length;
      this.bytes=new Uint8Array(length);this.covered=new Uint8Array(length);
      this.parts=new Map();this.received=0;this.contiguous=0;
    }
    receive(seq,data) {
      if(!Number.isInteger(seq)||seq<0||seq>0xffffffff)throw new Error('Neplatné pořadové číslo TCP.');
      const position=(seq-this.firstSeq)>>>0;
      if(position>this.length||data.length>this.length-position)throw new Error('TCP SEQ je mimo očekávaný proud dat.');
      for(let i=0;i<data.length;i++)if(this.covered[position+i]&&this.bytes[position+i]!==data[i])throw new Error('Překrývající se TCP data se neshodují.');
      for(let i=0;i<data.length;i++) {
        if(!this.covered[position+i]){this.covered[position+i]=1;this.received++;}
        this.bytes[position+i]=data[i];
      }
      this.parts.set(seq,data);
      while(this.contiguous<this.length&&this.covered[this.contiguous])this.contiguous++;
      return this;
    }
    get complete() {return this.contiguous===this.length;}
  }
  class Simulation {
    constructor(network=new Network()) {
      this.net=network;this.queue=[];this.packets=new Map();this.current=null;this.status='idle';this.lastAction=null;this.action=null;this.run=0;this.serial=0;this.steps=0;this.tcpStream=null;this.totalBytes=0;this.packetOrders=new Map();
      this.time=0;this.order=0;this.linkReady=new Map();this.frame=[];this.phase='upload';this.vpn=new VPNTransport(this);this.phishing=new PhishingScenario(this);this.mitm=new MITMScenario(this);this.mail=new MailScenario(this);this.privacy=new PrivacyService(this.net);this.auth=new AuthService(this);this.ads=new AdsScenario(this);this.whatsapp=globalThis.InternetLab.WhatsAppScenario?new globalThis.InternetLab.WhatsAppScenario(this):null;if(this.whatsapp)this.net.whatsappScenario=this.whatsapp;
      this.connectionProfiles=structuredClone(this.net.connectionProfiles);
      this.replicaResult=null;this.replicaAttempt=null;this.replicaActive=false;this.replicaStream=null;
      this.net.captureClientDefaults();this.net.onClientPowerOff=id=>this.clientPowerOff(id);
    }
    clientPowerOff(id) {
      if(this.status!=='running'||this.replicaResult)return;
      const packet=[...this.packets.values()].find(p=>{const logical=this.vpn.logical(p);return ['waiting','transit'].includes(p.state)&&(logical.source===id||logical.destination===id);});
      const ownAction=this.clientId()===id&&this.action.type!=='replicate'&&(this.action.type!=='message'||!this.net.instagram.text);
      const pendingMessage=this.action.type==='message'&&this.net.instagram.recipientDevice===id&&this.net.instagram.text&&['queued','delivering'].includes(this.net.instagram.state);
      const pendingWhatsApp=this.action.type==='whatsapp'&&this.whatsapp.state.active?.recipientDevice===id;
      if(packet||ownAction||pendingMessage||pendingWhatsApp)this.failure(`${this.net.nodes[id].name} je vypnutý. Jeho rozpracovaný přenos je ukončen.`,packet,id);
    }
    clientId() {return this.action?.payload.device||'laptop';}
    get foregroundRunning() {return this.status==='running'&&!this.replicaResult;}
    clientName() {return this.net.nodes[this.clientId()].name;}
    instagramName(device) {return device==='friend'?'Matěj':'Ty';}
    deviceModeChanged() {
      for(const n of Object.values(this.net.nodes))if(['switch','ap'].includes(n.type)){n.macTable={};n.lastDecision=null;}
      if(!this.net.detailEnabled('devices')) {
        this.queue=this.queue.filter(e=>!e.copy);this.frame=this.frame.filter(e=>!e.copy);
      }
      if(this.current?.kind==='switch'||this.current?.copy)this.current={kind:'ready',at:this.time,node:this.current.node,title:'Přenos je připravený pokračovat',description:'Pokračuj přehráním nebo krokováním.'};
    }
    instagramRecipient() {return this.net.instagram.recipientDevice;}
    instagramEntry() {return this.net.instagram.history.find(m=>m.id===this.net.instagram.id);}
    instagramStatus(status,extra={}) {const entry=this.instagramEntry();if(entry)Object.assign(entry,{status},extra);}
    browser() {return this.net.browserFor(this.clientId());}
    connectionChanged(id) {
      if(this.replicaResult)return; // A client disconnect does not interrupt server-to-server replication.
      if(this.status!=='running')return;
      const p=[...this.packets.values()].find(p=>['waiting','transit'].includes(p.state)&&(p.source===id||p.destination===id));
      const pendingWhatsApp=this.action.type==='whatsapp'&&this.whatsapp.state.active?.recipientDevice===id;
      if(p||pendingWhatsApp||((!this.packets.size||(['whatsapp','chatbot','web','phish-results'].includes(this.action?.type)||this.mail.accepts(this.action?.type)))&&this.clientId()===id))this.failure(`${this.net.nodes[id].name} změnil připojení. Původní přenos je ukončený; spusť akci znovu.`,p,id);
    }
    createPacket(kind,src,dst,payload={},header={}) {
      const protocol=kind.startsWith('dns')?'UDP':'TCP';
      const response=kind.endsWith('response');
      const p={id:`${this.run}.${++this.serial}`,kind,src:this.net.nodes[src].ip,dst:this.net.nodes[dst].ip,source:src,destination:dst,protocol,ttl:64,payload,location:src,state:'waiting',run:this.run,
        sport:response?(protocol==='UDP'?53:80):(protocol==='UDP'?53000:kind==='print'?51001:51000),dport:response?(protocol==='UDP'?53000:51000):(protocol==='UDP'?53:kind==='print'?9100:80),seq:protocol==='TCP'?(response?8001:1001):null,
        label:kind==='dns-query'?'DNS · dotaz':kind==='dns-response'?'DNS · odpověď':kind==='http-request'?'HTTP · požadavek':kind==='http-response'?'HTTP · obsah':kind==='print'?'Dokument':`Část zprávy ${payload.index+1}/${payload.total}`,direction:response?'response':'request'};
      if(kind.startsWith('wa-')){const server=src==='whatsapp',client=server?dst:src,clientPort=globalThis.InternetLab.whatsappPort(client);Object.assign(p,{sport:server?443:clientPort,dport:server?clientPort:443,seq:server?8001:1001,connection:'whatsapp',direction:server?'response':'request',label:`WhatsApp · ${kind==='wa-message'?'zpráva':kind==='wa-delivery'?'doručení':kind==='wa-check'?'kontrola zpráv':'potvrzení'}${payload.total?' '+(payload.index+1)+'/'+payload.total:''}`});}
      if(kind==='message')Object.assign(p,{sport:src==='friend'?52002:51002,dport:443,connection:src==='friend'?'instagram-matej':'ty-instagram',label:`${this.instagramName(src)} → Instagram · ${payload.index+1}/${payload.total}`});
      if(kind==='ig-delivery')Object.assign(p,{sport:443,dport:dst==='friend'?52002:51002,seq:8001,connection:dst==='friend'?'instagram-matej':'ty-instagram',direction:'delivery',label:`Instagram → ${this.instagramName(dst)} · ${payload.index+1}/${payload.total}`});
      if(kind==='ig-read'){const client=src==='instagram'?dst:src;Object.assign(p,{sport:src==='instagram'?443:client==='friend'?52002:51002,dport:src==='instagram'?(client==='friend'?52002:51002):443,seq:src==='instagram'?12001:4001,connection:client==='friend'?'instagram-matej':'ty-instagram',direction:'receipt',label:src==='instagram'?`Přečtení · Instagram → ${this.instagramName(dst)}`:`Přečtení · ${this.instagramName(src)} → Instagram`});}
      if(kind.startsWith('cloud-'))Object.assign(p,{sport:response?443:51003,dport:response?51003:443,connection:'cloud',label:`Cloud · ${response?'odpověď':'požadavek'} ${payload.index+1}/${payload.total}`});
      if(kind.startsWith('chatbot-'))Object.assign(p,{sport:response?443:51004,dport:response?51004:443,connection:'chatbot',label:`Chatbot · ${response?'odpověď':'dotaz'} ${payload.index+1}/${payload.total}`});
      if(kind==='cloud-replica')Object.assign(p,{sport:52004,dport:443,connection:'replica',direction:'replication',label:`Kopie A → B · ${payload.index+1}/${payload.total}`});
      if(kind==='arcade-demo')Object.assign(p,{sport:51006,dport:80,connection:'arcade-demo',label:'Hra · ukázkový záznam'});
      if(kind==='ig-connect')Object.assign(p,{sport:src==='friend'?52002:51002,dport:443,connection:src==='friend'?'instagram-matej':'ty-instagram',label:`Připojení · ${this.net.nodes[src].name} → Instagram`});
      if(kind==='ig-check')Object.assign(p,{sport:src==='friend'?52002:51002,dport:443,connection:src==='friend'?'instagram-matej':'ty-instagram',label:'Kontrola nových zpráv'});
      if(kind.startsWith('http-')){p.connection='http';if(payload.cookie)p.label='HTTP · Cookie';else if(payload.setCookie)p.label='HTTP · Set-Cookie';}
      if(kind.startsWith('https-')||kind.startsWith('tls-')) {
        const labels={'tls-client-hello':'TLS · ClientHello','tls-server-response':'TLS · odpověď serveru','tls-finished':'TLS · dokončení','https-request':'HTTPS · požadavek','https-response':'HTTPS · obsah'};
        Object.assign(p,{sport:response?443:51000,dport:response?51000:443,connection:'https',label:labels[kind],seq:this.webSeq[response?'response':'request']});
        this.webSeq[response?'response':'request']+=(payload.record?.data.length||0)+encoder.encode(payload.publicText||'').length;
      }
      if(this.ads.embedded&&['http-request','http-response','https-request','https-response'].includes(kind))p.label=`${kind.startsWith('https')?'HTTPS':'HTTP'} · ${response?'vybraná reklama':'žádost o reklamu'}`;
      Object.assign(p,header);
      const flow=[src,dst,p.protocol,p.sport,p.dport].join('|');
      p.packetOrder=header.packetOrder??(this.packetOrders.get(flow)||0)+1;this.packetOrders.set(flow,p.packetOrder);
      this.vpn.prepare(p);p.initialHeader=this.net.packetHeader(p);p.natHistory=[];
      this.packets.set(p.id,p);return p;
    }
    replyPacket(kind,request,payload) {
      return this.createPacket(kind,request.destination,request.source,payload,{src:request.dst,sport:request.dport,dst:request.src,dport:request.sport});
    }
    instagramCheck() {
      const device=this.instagramRecipient();
      return {kind:'ig-check-prepare',node:device,title:`${this.net.nodes[device].name} kontroluje nové zprávy`,description:'Aplikace příjemce automaticky odešle kontrolu. Model ukazuje jednu kontrolu místo pravidelných dotazů na pozadí.'};
    }
    receiptRelay() {
      return {kind:'receipt-relay',node:'instagram',title:`Instagram připravuje potvrzení pro ${this.net.nodes[this.net.instagram.senderDevice].name}`,description:'Odpověď použije spojení otevřené zařízením směrem ven.'};
    }
    start(type,payload={}) {
      // Completed client work must not wait for automatic server-to-server replication.
      if(this.foregroundRunning)return false;
      if(type==='web'&&!this.net.featureEnabled('https')){
        const address=this.net.webAddress(payload.address||'youtube.test');
        if(address)payload={...payload,address:address.url};
      }
      const feature={print:'printer',message:'instagram',whatsapp:'whatsapp',cloud:'cloud',replicate:'cloud',chatbot:'chatbot','phish-send':'hacker','phish-results':'hacker'}[type];
      if(!this.net.nodeAvailable(payload.device||'laptop')||feature&&!this.net.featureEnabled(feature))return false;
      if(this.mail.accepts(type)&&!this.net.featureEnabled('mail'))return false;
      if(['mail-send','phish-send'].includes(type)&&(!this.net.nodeAvailable(payload.target)||!this.net.nodeAvailable(globalThis.InternetLab.mailServerFor(payload.target))))return false;
      if(!['web','print','message','cloud','replicate','chatbot','whatsapp','arcade-demo'].includes(type)&&!this.phishing.accepts(type)&&!this.mail.accepts(type))return false;
      if(type==='arcade-demo') {
        const lesson=this.net.arcade;
        if(payload.device!=='laptop'||lesson?.active!=='snake'||lesson.demoStatus==='received')return false;
        payload={device:'laptop'};
      }
      if(this.mail.accepts(type)&&!this.mail.validate(type,payload))return false;
      if(this.phishing.accepts(type)&&!this.phishing.validate(type,payload))return false;
      if(type==='web'&&payload.authOp&&!this.auth.validate(payload))return false;
      if(type==='web'&&payload.privacyOp&&!this.privacy.validate(payload))return false;
      if(type==='whatsapp'&&(!this.whatsapp||!this.whatsapp.validate(payload)))return false;
      if(type==='chatbot'&&(!this.net.chatbot.clients[payload.device||'laptop']||typeof payload.prompt!=='string'||!payload.prompt.trim()))return false;
      if(type==='cloud') {
        if(!this.net.cloud.user(payload.device))return false;
        const request=this.net.cloud.prepareRequest(payload.device,payload.request??{},payload.uploadKey);
        payload={...payload,server:payload.server==='cloud-backup'?'cloud-backup':'cloud',request};
      }
      if(type==='message'&&(!['laptop','friend','phone','cabin'].includes(payload.device||'laptop')||(payload.device==='friend'&&payload.targetDevice&&!['laptop','phone','cabin'].includes(payload.targetDevice))||['queued','delivering'].includes(this.net.instagram.state)))return false;
      // Repeating an unfinished experiment must not leave a pending conversation behind.
      if(this.action?.type==='chatbot'&&['sending','processing','receiving'].includes(this.chatTurn()?.state)) {
        Object.assign(this.chatTurn(),{state:'error',error:'Původní pokus byl ukončen. Odešli dotaz znovu.'});
        if(this.net.chatbot.server.state==='processing')this.net.chatbot.server.state='interrupted';
      }
      if(this.replicaResult)Object.assign(this.net.cloud.replica,{state:'pending',message:'Přerušená automatická synchronizace se znovu připraví po dokončení požadavku.'});
      this.replicaResult=null;this.replicaAttempt=null;this.replicaActive=false;this.replicaStream=null;
      this.auth.cancel();this.ads.reset();this.mitm.reset();this.vpn.reset();for(const c of Object.values(this.net.vpn.clients))c.path=[];
      this.run++;this.serial=0;this.steps=0;this.packets.clear();this.packetOrders.clear();this.queue=[];this.tcpStream=null;this.current=null;this.totalBytes=0;
      this.time=0;this.order=0;this.linkReady.clear();this.frame=[];
      this.connectionProfiles=structuredClone(this.net.connectionProfiles);
      this.tls=null;this.webSeq={request:1001,response:8001};this.webRequest=null;this.webReply=null;
      this.action={type,payload:{...payload}};this.lastAction={type,payload:{...payload}};this.status='running';
      for(const n of Object.values(this.net.nodes))n.lastDecision=null;
      if(this.mail.accepts(type)){this.mail.start(type);
      }else if(this.phishing.accepts(type)) {this.phishing.start(type);
      } else if(type==='whatsapp') {this.whatsapp.start(payload);
      } else if(type==='chatbot') {
        const turn={id:++this.net.chatbot.serial,prompt:payload.prompt,answer:'',state:'sending',sentBytes:0,requestBytes:encoder.encode(payload.prompt).length,receivedBytes:0,responseBytes:0,error:''};
        this.action.payload.turnId=turn.id;
        this.net.chatbot.clients[this.clientId()].turns.push(turn);
        this.next([{kind:'chatbot-prepare',node:this.clientId(),title:`${this.clientName()} připravuje dotaz chatbotovi`,description:'Zařízení odešle text. Odpověď připraví vzdálený server.'}]);
      } else if(type==='replicate') {
        Object.assign(this.net.cloud.replica,{state:'sending',message:'Připravuje se přenos kopie z centra A do centra B.'});
        this.next([{kind:'replica-prepare',node:'cloud',title:'Cloud A připravuje kopii pro centrum B',description:'Soubory a přístupová práva se přenesou po síti.'}]);
      } else if(type==='arcade-demo') {
        this.net.arcade.demoStatus='sending';
        this.next([{kind:'arcade-demo-prepare',node:'laptop',title:'Hra připravuje ukázkový záznam'}]);
      } else if(type==='web') {
        if(payload.authOp)this.auth.begin(this.clientId());
        if(payload.privacyOp){this.privacy.begin(this.action.payload);this.lastAction.payload={...this.action.payload};}
        const secure=!!webAddress(payload.address||'youtube.test')?.secure;
        Object.assign(this.browser(),{state:'loading',error:'',errorCode:null,address:payload.address||'youtube.test',secure,tlsPhase:this.net.featureEnabled('dns')?'dns':secure&&this.net.featureEnabled('tls')?'handshake':'request',certificateVerified:false});
        this.next([{kind:'prepare',title:`${this.clientName()} připravuje otevření webu`,description:this.net.featureEnabled('dns')?'Nejprve potřebuje IP adresu serveru.':secure?(this.net.featureEnabled('tls')?'Naváže zabezpečené spojení a požádá server o stránku.':'Použije připravené zabezpečené spojení a požádá server o stránku.'):'Požádá server o stránku.',node:this.clientId()}]);
      } else if(type==='print') {
        this.net.printer.state='sending';
        this.next([{kind:'prepare',title:'Dokument je připravený k odeslání',description:'Tiskárna má adresu ve stejné podsíti jako notebook.',node:this.clientId()}]);
      } else if(type==='cloud') {
        const client=this.net.cloud.clients[this.clientId()];
        if(payload.preview)client.preview=null;
        Object.assign(client,{state:'sending',message:'Požadavek čeká na odeslání do cloudu.',sentBytes:0,receivedBytes:0,totalBytes:0,requestBytes:0,server:payload.server,phase:'request'});
        this.next([{kind:'cloud-prepare',title:`${this.clientName()} připravuje cloudový požadavek`,description:'Soubor i přístupová práva zpracuje vzdálený cloudový server.',node:this.clientId()}]);
      } else {
        const content=makeMessage(payload.messageType||'text',payload.text||DEFAULT_MESSAGE),text=content.type==='text'?new TextDecoder().decode(content.bytes):content.name;
        Object.assign(this.net.sender,{text,content,sentBytes:0,sentPackets:0,state:'sending'});
        Object.assign(this.net.instagram,{id:this.net.instagram.id+1,text:'',content:null,state:'receiving',totalBytes:content.size,totalPackets:messagePlan(content.size).packets,receivedBytes:0,receivedPackets:0,sentBytes:0,sentPackets:0,streamBytes:0,readRequested:false,readKnown:false,readNotified:false,readDevice:null,cancelled:false,error:'',senderDevice:this.clientId(),recipientDevice:this.clientId()==='friend'?(payload.targetDevice||this.net.instagram.replyDevice):'friend'});
        const ig=this.net.instagram;
        ig.history.push({id:ig.id,senderDevice:ig.senderDevice,recipientDevice:ig.recipientDevice,text,content:{type:content.type,name:content.name,size:content.size},status:'sending',accepted:false,delivered:false,read:false,error:''});
        Object.assign(this.net.friend,{text:'',content:null,state:'idle',receivedBytes:0,receivedPackets:0,streamBytes:0,read:false});
        this.phase='upload';
        this.next([{kind:'segment',title:`${this.clientName()} připravuje zprávu pro ${this.clientId()==='friend'?'@ty.na.lipove':'@matej'}`,description:'První spojení vede ze zařízení odesílatele ke službě Instagram.',node:this.clientId()}]);
      }
      return true;
    }
    repeat() {
      if(!this.lastAction)return false;
      if(this.action?.type==='whatsapp'&&this.whatsapp?.record()&&!this.whatsapp.record().notified)return this.start('whatsapp',{device:this.whatsapp.record().senderDevice,resumeId:this.whatsapp.record().id});
      if(this.action?.type==='message'&&this.net.instagram.text&&['queued','delivering'].includes(this.net.instagram.state)) {
        this.net.instagram.state='queued';this.wait('Zpráva čeká na Instagramu','Pro doručení musí být dostupné připojení příjemce.','instagram');return this.resumePending();
      }
      return this.start(this.lastAction.type,this.lastAction.payload);
    }
    cancel() {
      if(this.status!=='running')return false;
      const reason='Přenos byl zrušen.';
      this.failure(reason,null,this.clientId());this.auth.cancel();
      if(this.action.type==='web'&&this.browser().state==='error')Object.assign(this.browser(),{state:'cancelled',tlsPhase:'idle'});
      if(this.action.type==='message') {
        const ig=this.net.instagram;Object.assign(ig,{state:'cancelled',cancelled:true,readRequested:false,error:reason});
        if(this.net.sender.state==='sending'||this.net.sender.state==='failed')this.net.sender.state=ig.text?'sent':'cancelled';
        if(['sending','sent','failed'].includes(this.instagramEntry()?.status))this.instagramStatus(ig.text?'sent':'cancelled',{error:reason});
      }
      if(this.replicaActive)Object.assign(this.net.cloud.replica,{state:'pending',message:'Automatická synchronizace byla přerušena. Hlavní úložiště zůstává zachované.'});
      for(const p of this.packets.values())if(p.state==='waiting'||p.state==='transit')p.state='stopped';
      this.queue=[];this.frame=[];this.tcpStream=null;this.linkReady.clear();this.replicaResult=null;this.replicaActive=false;this.replicaStream=null;
      this.status='cancelled';this.current={kind:'cancelled',at:this.time,node:this.clientId(),title:reason,description:'Můžeš začít jinou akci. Data, která už dorazila na server, zůstávají zachovaná.'};
      return true;
    }
    replicaEvent(event) {return event.kind==='replica-prepare'||event.packet?.kind==='cloud-replica';}
    resumeReplication({parallel=false}={}) {
      const storage=this.net.cloud;
      if(this.replicaActive||this.status==='waiting'||this.status==='cancelled'||this.replicaResult||!this.net.featureEnabled('cloud')||storage.replicaCurrent())return false;
      if(this.status==='running'&&(!parallel||this.action?.type!=='cloud'))return false;
      if(!this.net.nodeAvailable('cloud')||!this.net.nodeAvailable('cloud-backup'))return false;
      if(!this.net.physicalCanReach('cloud','cloud-backup')) {
        Object.assign(storage.replica,{state:'pending',message:'Automatická synchronizace čeká na obnovení spojení mezi centry.'});return false;
      }
      const attempt=`${storage.revision}:${this.net.version}`;
      if(this.replicaAttempt===attempt)return false;
      const concurrent=this.status==='running';
      this.replicaAttempt=attempt;this.replicaActive=true;this.replicaStream=null;
      if(!concurrent)this.replicaResult={status:this.status,current:this.current};
      this.action??={type:'replicate',payload:{automatic:true}};
      if(!concurrent){this.queue=[];this.tcpStream=null;this.linkReady.clear();}this.status='running';
      Object.assign(storage.replica,{state:'sending',message:'Cloud automaticky připravuje kopii souborů a práv pro centrum B.'});
      const event={kind:'replica-prepare',node:'cloud',title:'Cloud automaticky synchronizuje centrum B',description:'Změněné soubory a přístupová práva se přenesou po síti.'};
      if(!concurrent)this.current={...event,at:this.time};this.next([event]);return true;
    }
    completeReplication(success,reason='') {
      const result=this.replicaResult;this.replicaResult=null;this.replicaActive=false;this.replicaStream=null;
      this.queue=this.queue.filter(e=>!this.replicaEvent(e));
      for(const p of this.packets.values())if(p.kind==='cloud-replica'&&(p.state==='waiting'||p.state==='transit'))p.state='stopped';
      if(!success)Object.assign(this.net.cloud.replica,{state:'pending',message:`${reason} Automatická synchronizace se obnoví po opravě spojení.`});
      if(!result){if(success)this.resumeReplication({parallel:true});return this.current;}
      this.status=result.status==='failed'?'failed':'success';
      this.current=result.status==='failed'?result.current:{kind:'complete',at:this.time,node:'cloud-backup',title:success?'Cloudová data se automaticky zkopírovala do centra B':'Automatická synchronizace čeká na obnovení spojení',description:success?'Celé soubory, verze i přístupová práva dorazily do druhého centra.':`${reason} Uložení v hlavním centru zůstává zachované.`};
      return this.current;
    }
    wait(title,description,node='instagram') {
      for(const p of this.packets.values())if(p.state==='transit'||p.state==='waiting')p.state='stopped';
      this.status='waiting';this.queue=[];this.current={kind:'waiting',at:this.time,title,description,node,packet:this.current?.packet};return this.current;
    }
    continuation() {
      if(this.action?.type!=='message'){this.run++;this.serial=0;this.packets.clear();this.packetOrders.clear();this.time=0;this.order=0;}
      for(const p of this.packets.values())if(p.state==='transit'||p.state==='waiting')p.state='stopped';
      this.queue=[];this.tcpStream=null;this.linkReady.clear();this.frame=[];this.totalBytes=this.net.instagram.totalBytes;
      this.connectionProfiles=structuredClone(this.net.connectionProfiles);
      this.action={type:'message',payload:{text:this.net.sender.text,messageType:this.net.instagram.content?.type||'text',device:this.net.instagram.senderDevice,targetDevice:this.net.instagram.recipientDevice}};this.lastAction={...this.action,payload:{...this.action.payload}};this.status='running';
    }
    resumePending() {
      if(this.status==='running'||this.status==='cancelled'||this.net.instagram.cancelled)return false;
      const ig=this.net.instagram,recipient=ig.recipientDevice,reader=ig.readDevice||recipient;
      if(ig.text&&ig.state==='queued'&&this.net.canReach(recipient,'instagram')) {
        this.continuation();this.phase='check-delivery';
        this.next([this.instagramCheck()]);
      } else if(ig.readRequested&&!ig.readNotified&&this.net.canReach(ig.readKnown?'instagram':reader,ig.readKnown?ig.senderDevice:'instagram')) {
        this.continuation();this.phase='read';
        this.next([ig.readKnown?this.receiptRelay():this.originate(this.createPacket('ig-read',reader,'instagram',{messageId:ig.id}))]);
      } else return false;
      this.current={kind:'ready',at:this.time,node:this.phase==='read'?'instagram':recipient,title:this.phase==='read'?'Potvrzení přečtení je připravené':'Příjemce připravuje kontrolu nových zpráv',description:'Přenos spusť přehráním nebo krokováním.'};return true;
    }
    markRead(device=this.instagramRecipient()) {
      const friend=this.net.friend,ig=this.net.instagram;
      if(!this.net.sameInstagramUser(device,ig.recipientDevice)||!this.net.nodes[device]?.on||!this.instagramEntry()?.delivered||ig.hidden?.[device]?.has(ig.id))return false;
      friend.read=true;friend.state='read';
      for(const entry of ig.history)if(this.net.sameInstagramUser(entry.recipientDevice,device)&&entry.delivered&&!ig.hidden?.[device]?.has(entry.id))entry.read=true;
      if((device==='friend'?friend.receipts:ig.selfReceipts)&&!ig.readNotified){if(!ig.readRequested)ig.readDevice=device;ig.readRequested=true;}
      return this.resumePending();
    }
    messagePackets(kind,from,to,bytes,size,header={}) {
      const total=Math.ceil(bytes.length/size),events=[],firstSeq=kind.endsWith('response')||kind==='ig-delivery'?8001:1001;
      this.tcpStream=new TCPReceiveStream(firstSeq,bytes.length);
      for(let position=0,index=0;position<bytes.length;position+=size,index++) {
        const data=bytes.slice(position,position+size);
        const p=this.createPacket(kind,from,to,{bytes:data,index,total,totalBytes:bytes.length,packetCount:1,mss:size,contentType:this.net.sender.content?.type||'text',messageId:this.net.instagram.id},{...header,seq:(firstSeq+position)>>>0,packetOrder:index+1});
        events.push({...this.originate(p),at:this.time+1+index*this.packetGap(from,to)});
      }
      this.next(events);return total;
    }
    cloudPackets(kind,from,to,value,header={}) {
      const bytes=encoder.encode(JSON.stringify(value));
      const total=Math.ceil(bytes.length/CLOUD_MSS),events=[],firstSeq=kind.endsWith('response')||kind==='ig-delivery'?8001:1001;
      const stream=new TCPReceiveStream(firstSeq,bytes.length);
      if(kind==='cloud-replica')this.replicaStream=stream;else this.tcpStream=stream;
      for(let position=0,index=0;position<bytes.length;position+=CLOUD_MSS,index++) {
        const data=bytes.slice(position,position+CLOUD_MSS);
        const p=this.createPacket(kind,from,to,{bytes:data,index,total,totalBytes:bytes.length},{...header,seq:(firstSeq+position)>>>0,packetOrder:index+1});
        events.push({...this.originate(p),at:this.time+1+index*this.packetGap(from,to)});
      }
      this.next(events);return bytes.length;
    }
    chatTurn() {return this.net.chatbot.clients[this.clientId()]?.turns.find(t=>t.id===this.action?.payload.turnId);}
    chatbotPackets(kind,from,to,text,header={}) {
      const bytes=encoder.encode(text);
      const total=Math.ceil(bytes.length/MSS),events=[],firstSeq=kind.endsWith('response')||kind==='ig-delivery'?8001:1001;
      this.tcpStream=new TCPReceiveStream(firstSeq,bytes.length);
      for(let position=0,index=0;position<bytes.length;position+=MSS,index++) {
        const data=bytes.slice(position,position+MSS);
        const p=this.createPacket(kind,from,to,{bytes:data,index,total,totalBytes:bytes.length,turnId:this.chatTurn().id},{...header,seq:(firstSeq+position)>>>0,packetOrder:index+1});
        events.push({...this.originate(p),at:this.time+1+index*this.packetGap(from,to)});
      }
      this.next(events);return bytes.length;
    }
    receiveTCPData(p) {
      try {
        const stream=p.kind==='cloud-replica'?this.replicaStream:this.tcpStream;
        if(!stream)throw new Error('TCP spojení nemá připravený přijímací proud.');
        return stream.receive(p.seq,p.payload.bytes);
      }catch(error){this.failure(error.message,p,p.location);return null;}
    }
    receiveChatbot(p,event) {
      const turn=this.chatTurn(),server=this.net.chatbot.server,request=p.kind==='chatbot-request';
      const stream=this.receiveTCPData(p);if(!stream)return;
      const received=stream.received;
      if(request) {
        turn.sentBytes=received;
        if(stream.parts.size===1)Object.assign(server,{prompt:'',answer:'',step:0,client:this.clientId()});
        Object.assign(server,{state:'receiving',receivedBytes:received,totalBytes:p.payload.totalBytes});
      }else turn.receivedBytes=received;
      const contiguous=stream.contiguous;
      event.description=`${request?'Server přijímá dotaz':'Zařízení přijímá odpověď'}: ${received} / ${p.payload.totalBytes} B. Aplikace čeká na všechny bajty v pořadí.`;
      if(contiguous!==p.payload.totalBytes)return;
      event.stepBoundary=true;
      const bytes=stream.bytes;
      const text=decoder.decode(bytes);this.tcpStream=null;
      if(request) {
        Object.assign(server,{state:'processing',step:0,prompt:text,answer:'',client:this.clientId()});turn.state='processing';
        // Reply to the tuple actually seen by the server, including the client's NAT translation.
        this.chatReplyHeader={src:p.dst,sport:p.dport,dst:p.src,dport:p.sport};
        event.title='Chatbot přijal celý dotaz na serveru';event.description='Text je na serveru. Nyní začne zpracování; žádná odpověď ještě nevyrazila.';
        this.next([{kind:'chatbot-compute',node:'chatbot',step:1,title:'Server zpracovává dotaz · 1 / 3',description:'Server načte přijatý text do své aplikace.'}]);
      } else {
        turn.answer=text;turn.state='ready';
        this.finish('Odpověď chatbota dorazila do zařízení','Zařízení složilo doručené bajty a teprve teď zobrazilo odpověď serveru.',this.clientId());
      }
    }
    receiveCloud(p,event) {
      const client=this.net.cloud.clients[this.clientId()],request=p.kind==='cloud-request';
      const stream=this.receiveTCPData(p);if(!stream)return;
      const received=stream.received;
      if(request)client.sentBytes=received;else client.receivedBytes=received;
      const contiguous=stream.contiguous;
      event.description=`Cloudový ${request?'požadavek':'výsledek'}: přijato ${received} / ${p.payload.totalBytes} B, v pořadí ${contiguous} B. Aplikace čeká na celý přenos.`;
      if(contiguous!==p.payload.totalBytes)return;
      event.stepBoundary=true;
      const bytes=stream.bytes;
      const value=JSON.parse(decoder.decode(bytes));this.tcpStream=null;
      if(request) {
        const revision=this.net.cloud.revision;
        const response=this.net.cloud.handle(this.clientId(),value,p.destination);
        this.net.nodes[p.destination].lastDecision={kind:'cloud',operation:value.op,user:this.net.cloud.user(this.clientId()).name,status:response.status,message:response.message,packetId:p.id};
        client.phase='response';client.message='Čekání na úplnou odpověď cloudového serveru.';client.totalBytes=this.cloudPackets('cloud-response',p.destination,this.clientId(),response,{src:p.dst,sport:p.dport,dst:p.src,dport:p.sport});
        if(this.net.cloud.revision!==revision)this.resumeReplication({parallel:true});
        event.title=`${this.net.nodes[p.destination].name}: ${response.status} · ${response.status<300?'požadavek přijat':'požadavek zamítnut'}`;
        event.description=`${response.message} Výsledek teď musí dorazit zpět do zařízení.`;
      } else {
        const {localId,preview,uploadKey,request}=this.action.payload;
        this.net.cloud.receive(this.clientId(),value,localId,!!preview,{uploadKey,requestId:request.requestId});
        this.finish(value.status<300?(this.action.payload.preview?'Dokument byl otevřen z cloudu':'Cloudový přenos je dokončený'):'Cloudový server požadavek zamítl',this.action.payload.preview&&value.status<300?'Celý obsah dokumentu dorazil do náhledu v zařízení.':`${value.status} · ${value.message}`,this.clientId(),value.status<300?'success':'failed');
      }
    }
    receiveReplica(p,event) {
      const stream=this.receiveTCPData(p);if(!stream)return;
      const received=stream.received;
      this.net.cloud.replica.message=`Přijato ${received} / ${p.payload.totalBytes} B kopie. Původní úplná kopie zůstává zachovaná.`;
      event.description=this.net.cloud.replica.message;
      const contiguous=stream.contiguous;
      if(contiguous!==p.payload.totalBytes)return;
      event.stepBoundary=true;
      const bytes=stream.bytes;
      this.net.cloud.applyReplica(JSON.parse(decoder.decode(bytes)));this.replicaStream=null;
      if(this.replicaActive){this.completeReplication(true);return;}
      this.finish('Kopie dorazila do cloudového centra B','Soubory, verze i přístupová práva jsou zkopírované. Centrum B je může poskytovat ke čtení.','cloud-backup');
    }
    webTarget() {return this.ads.address()?.server||'web';}
    webHost() {return this.ads.address()?.host||'youtube.test';}
    webSecure() {return !!this.ads.address()?.secure;}
    webCertificate(target=this.webTarget()) {
      if(this.webHost()===globalThis.InternetLab.ARCADE_HOST)return globalThis.InternetLab.ARCADE_CERTIFICATE;
      return this.ads.certificate(target)||(target==='phish-web'?this.net.phishing.certificate:this.net.server.certificate);
    }
    verifyWebCertificate(cert,packet=null) {
      if(cert.name!==this.webHost()||!cert.valid||!cert.trusted) {
        this.failure(`HTTPS nelze navázat: certifikát serveru není platný, důvěryhodný nebo nepatří doméně ${this.webHost()}. Požadavek s formulářem nebyl odeslán.`,packet,this.clientId(),'tls');return false;
      }
      this.browser().certificateVerified=true;return true;
    }
    prepareWebCookies() {
      delete this.webRequest.cookie;
      if(!this.net.featureEnabled('cookies'))return;
      if(this.ads.embedded){this.ads.cookieHeader();return;}
      const b=this.browser(),address=webAddress(b.address),cookie=WebCookies.header(b.cookies,address,this.webRequest.path,this.net.cookieTime);
      if(cookie)this.webRequest.cookie=cookie;
    }
    webConnect() {
      const client=this.clientId(),b=this.browser(),target=this.webTarget();
      if(!this.net.nodeAvailable(target)){this.failure('Tato webová služba není v současné sestavě zapnutá.',null,client);return;}
      if(this.webSecure()) {
        this.tls=new ModelTLS(this.run*2+(this.ads.embedded?1:0),client);
        if(this.net.featureEnabled('tls')) {
          b.tlsPhase='handshake';
          this.next([this.originate(this.createPacket('tls-client-hello',client,target,{publicText:`ClientHello · TLS 1.3\nServer Name (SNI): ${this.webHost()}\nNabídka parametrů a veřejný příspěvek k dohodě klíčů.`}))]);
        }else {
          // HTTPS assumes an established, authenticated connection; only the handshake is omitted.
          if(!this.verifyWebCertificate(this.webCertificate(target)))return;
          this.tls.ready=true;b.tlsPhase='established';
          this.next([{kind:'web-encrypt-request',node:client,title:'Prohlížeč šifruje HTTP požadavek',description:'Požadavek odešle přes připravené zabezpečené spojení.'}]);
        }
      } else {
        b.tlsPhase='request';this.prepareWebCookies();
        this.next([this.originate(this.createPacket('http-request',client,target,this.webRequest))]);
      }
    }
    webResponse(request,secure,packet) {
      if(this.net.arcade&&request.host===globalThis.InternetLab.ARCADE_HOST)return globalThis.InternetLab.arcadeResponse(request.path);
      if(packet.destination==='phish-web')return this.phishing.respondWeb(request,secure,packet);
      if(['shop','news'].includes(packet.destination))return this.ads.page(request,packet);
      const server=this.net.server;
      if(request.path.startsWith('/soukromi/')){
        const response=this.privacy.handle(request,secure);response.bodyBytes=encoder.encode(responseBody(response)).length;return response;
      }
      server.lastRequest=this.privacy.shouldRecord(request)?{...request,secure,client:this.clientId(),sourceIp:packet.src,sourcePort:packet.sport}:null;
      const meta={secure,sourceIp:packet.src,packetId:packet.id};
      const file=server.files['index.html'];
      const cookies=this.net.featureEnabled('cookies')?(this.privacy.shouldRecord(request)?WebCookies.respond(server.cookies,request,meta,this.net.cookieTime):{greeting:'Dobrovolný profil a historie tohoto účtu byly vymazány. Sběr zůstává vypnutý.'}):{};
      const response={status:200,cacheControl:'no-store',fileName:file.name,document:structuredClone(file.content),title:file.content.title,viewer:this.auth.viewer(request,secure),preferences:LibraryPreferences.fromHeader(this.net.featureEnabled('cookies')?request.cookie:''),revision:server.revision,receipt:request.method==='POST'?request.message:'',...cookies};
      if(this.net.featureEnabled('cookies'))this.privacy.observe(request,response,meta);
      response.bodyBytes=encoder.encode(responseBody(response)).length;return response;
    }
    showWeb(response,secure) {
      if(response.partnerPage){this.ads.receivePage(response,secure);return;}
      if(response.advertising){this.ads.receive(response);return;}
      if(response.auth){
        this.auth.receive(this.clientId(),response);Object.assign(this.browser(),{state:'ready',tlsPhase:'done',loadedSecure:secure});
        this.finish(response.auth.ok?'Odpověď k účtu dorazila':'Server žádost odmítl',response.auth.message,this.clientId());return;
      }
      if(response.privacy){
        this.privacy.receive(this.clientId(),response);Object.assign(this.browser(),{state:'ready',tlsPhase:'done',loadedSecure:secure});
        this.finish(response.privacy.ok?(response.privacy.op==='erase'?'Potvrzení výmazu dorazilo do zařízení':'Přehled osobních údajů dorazil do zařízení'):'Server žádost odmítl',response.privacy.ok?'Uživatel vidí až přijatou odpověď. Skutečný stav je v okně webového serveru.':response.privacy.message,this.clientId());return;
      }
      const b=this.browser();if(this.net.featureEnabled('cookies'))WebCookies.receive(b.cookies,response.setCookie,webAddress(b.address),this.net.cookieTime);
      if(this.webHost()==='youtube.test')this.auth.receivePage(this.clientId(),response.viewer);
      Object.assign(b,{pageType:response.pageType||'library',loadedHost:this.webHost(),loadedMessageId:response.messageId||0,submitted:!!response.submitted,visitor:response.visitor||null,greeting:response.greeting||'',preferences:{...LibraryPreferences.defaults(),...response.preferences},content:response.title,pageDocument:response.document?{...structuredClone(response.document),title:response.title}:null,revision:response.revision,receipt:response.receipt||'',state:'ready',loadedSecure:secure,tlsPhase:'done'});
      if(response.pageType==='arcade') {
        if(response.arcadeFile)this.net.arcade.download(response.arcadeFile);
        this.finish(
          response.arcadeFile?'Hra byla stažena':'Herní katalog dorazil',
          response.arcadeFile?'Stažená hra je dostupná v aplikaci Soubory.':'Prohlížeč zobrazil doručenou stránku.',
          this.clientId()
        );
        return;
      }
      if(response.pageType==='phishing'){this.finish(response.submitted?'Ukázkové údaje dorazily na podvodný server':'Podvodná stránka dorazila do prohlížeče',response.submitted?`${secure?'Data se dešifrovala na podvodném serveru.':'Data dorazila čitelným HTTP přenosem na podvodný server.'} Útočník si je může načíst ze svého počítače.`:'Otevření stránky v tomto pokusu neodeslalo přihlašovací údaje. Prohlédni skutečnou doménu.',this.clientId());return;}
      this.finish(this.clientId()==='phone'?'Web se zobrazil na telefonu':'Web se zobrazil na notebooku',`${secure?'Prohlížeč dešifroval odpověď. ':''}Doručený obsah verze ${response.revision}${response.receipt?' včetně potvrzení přijatého vzkazu':''}.${this.net.featureEnabled('cookies')?' '+b.cookies.receiveNote:''}`,this.clientId());
    }
    webEvent(e) {
      const p=e.packet,client=this.clientId(),b=this.browser(),target=this.webTarget();
      if(!this.net.nodes[e.node].on)return this.failure(`${this.net.nodes[e.node].name} je vypnutý.`,p,e.node);
      try {
        if(e.kind==='tls-verify') {
          const cert=this.mitm.certificateFor(p)||this.tls.open(p.payload.record,client,'handshake');
          if(!this.verifyWebCertificate(cert,p))return this.current;
          b.tlsPhase='finishing';
          e.description=`Prohlížeč ověřil doménu ${this.webHost()}, platnost a důvěryhodnost certifikátu. Certifikát ověřuje doménu, nikoli poctivost provozovatele.`;
          this.next([this.originate(this.createPacket('tls-finished',client,target,{record:this.tls.seal('finished',{confirmed:true},target)}))]);
        } else if(e.kind==='web-encrypt-request') {
          b.tlsPhase='request';this.prepareWebCookies();
          this.next([this.originate(this.createPacket('https-request',client,target,{record:this.tls.seal('request',this.webRequest,target)}))]);
          e.description=`Metoda HTTP, cesta${this.net.featureEnabled('cookies')?', cookies':''} i text formuláře jsou chráněné TLS. IP adresy a TCP porty zůstávají viditelné.`;
        } else if(e.kind==='web-decrypt-request') {
          const request=this.tls.open(p.payload.record,target,'request');
          b.tlsPhase='processing';
          if(target==='ads'){this.ads.pending=request;this.next([{kind:'ads-select',node:'ads',packet:p,title:'Reklamní server vybírá obsah',description:'Server dešifruje požadavek, případně vyhledá svůj profil podle cookie a vybere reklamu.'}]);e.description='Požadavek dorazil jiné společnosti. HTTPS chrání cestu; reklamní server přijatá data zná.';return this.current;}
          if(request.path.startsWith('/ucet/')){
            e.description='HTTPS požadavek dorazil. Server jej dešifroval; při registraci a přihlášení nyní zná zadané heslo. V síti jej chrání TLS.';
            this.next([{kind:'auth-begin',node:target,packet:p,title:this.action.payload.authOp==='register'?'Server vytváří náhodnou sůl a počítá otisk':this.action.payload.authOp==='login'?'Server počítá otisk se solí uloženého účtu':'Server ověřuje přihlašovací relaci',description:'Heslo se ověřuje na serveru. Přihlašovací cookie slouží k dalším požadavkům.'}]);return this.current;
          }
          this.webReply=this.webResponse(request,true,p);
          e.description=this.webReply.partnerPage?'Web připravil hlavní stránku s vloženým reklamním kódem. Pro reklamu se prohlížeč následně obrátí na reklamy.test.':this.webReply.privacy?(this.webReply.privacy.ok?`Server ověřil přihlašovací cookie a zpracoval ${request.path}. ${this.webReply.privacy.op==='erase'?'Výmaz na serveru už proběhl; zařízení teprve čeká na potvrzení.':'Připravil přehled údajů tohoto účtu.'}`:`Server žádost odmítl: ${this.webReply.privacy.message}`):`Server dešifroval a zpracoval ${request.method} ${request.path}${request.method==='POST'?' včetně celého formuláře':''}. Připravil obsah verze ${this.webReply.revision}.`;
          this.next([{kind:'web-encrypt-response',node:target,packet:p,title:'Server šifruje odpověď pro prohlížeč',description:'Stejnou stránku odešle zpět v šifrované podobě.'}]);
        } else if(e.kind==='web-encrypt-response') {
          b.tlsPhase='response';
          this.next([this.originate(this.replyPacket('https-response',p,{record:this.tls.seal('response',this.webReply,client)}))]);
        } else if(e.kind==='web-decrypt-response')this.showWeb(this.tls.open(p.payload.record,client,'response'),true);
      } catch(error){return this.failure(error.message,p,e.node,'tls');}
      return this.current;
    }
    packetGap(from,to) {
      const profiles=[from,to].map(id=>this.connectionProfiles[id]).filter(Boolean);
      return profiles.length&&profiles.every(p=>p.bandwidth==='high')?1:PACKET_GAP;
    }
    connectionTiming(event) {
      const p=this.vpn.logical(event.packet);
      const device=[p.source,p.destination].find(id=>this.connectionProfiles[id]&&this.net.connectionLink(id)===event.link);
      return device?{device,...this.connectionProfiles[device]}:null;
    }
    next(events) {
      for(const event of events) {
        let at=event.at??this.time+1;
        // One frame per directed link and time slot; different links run concurrently.
        if(event.kind==='hop') {
          const key=`${event.link}:${event.from}`,timing=this.connectionTiming(event),ready=at;
          // Latency delays each packet independently; it never reserves the link for the whole wait.
          if(timing) {
            const shapedKey=`${key}:${timing.device}`;
            at=Math.max(at+(timing.latency==='high'?6:0),this.linkReady.get(shapedKey)||0,this.linkReady.get(key)||0);
            this.linkReady.set(shapedKey,at+(timing.bandwidth==='high'?1:PACKET_GAP));
          } else at=Math.max(at,this.linkReady.get(key)||0);
          this.linkReady.set(key,at+1);
          if(timing)for(let wait=ready;wait<at;wait++)this.queue.push({...event,kind:'connection-wait',node:event.from,at:wait,order:++this.order});
          const travel=this.net.links[event.link].travelSteps||1;
          for(let part=1;part<travel;part++)this.queue.push({...event,kind:'satellite-flight',progress:part/travel,startProgress:(part-1)/travel,at:at+part-1,order:++this.order});
          if(travel>1){event.startProgress=(travel-1)/travel;at+=travel-1;}
        }
        this.queue.push({...event,at,order:++this.order});
      }
      this.queue.sort((a,b)=>a.at-b.at||a.order-b.order);
    }
    originate(packet,node) {if(!node&&this.vpn.needsWrap(packet))return this.vpn.event(packet);node??=packet.source;return {kind:'origin',packet,node,title:`${this.net.nodes[node].name} odesílá: ${packet.label}`,description:`IP ${packet.src} → ${packet.dst}`};}
    hop(from,link,packet,frame,copy=false) {return {kind:'hop',from,to:this.net.peer(link,from),link:link.id,packet,copy,frame:{...frame,medium:link.medium},title:`${packet.label} ${link.medium==='wifi'?'putuje přes Wi-Fi':link.medium==='satellite'?'putuje přes satelitní rádio':link.medium==='cellular'?'putuje přes mobilní rádio':'putuje po spoji'}`,description:`${this.net.nodes[from].name} → ${this.net.nodes[this.net.peer(link,from)].name}`};}
    browserErrorCode(packet) {
      if(!this.net.accessReady(this.clientId()))return 'offline';
      if(this.browser().tlsPhase==='dns'||packet&&this.vpn.logical(packet)?.kind.startsWith('dns-'))return 'dns';
      return 'timeout';
    }
    failure(reason,packet,node,webErrorCode=null) {
      const errorCode=this.action?.type==='web'?(webErrorCode||this.browserErrorCode(packet)):null;
      // Certificate validation rejects a delivered handshake; it is not a lost network packet.
      if(packet&&errorCode!=='tls') {packet.state='lost';packet.location=node||packet.location;packet.visual={kind:'failure',node:packet.location};}
      if(this.replicaActive&&(packet?.kind==='cloud-replica'||this.replicaResult)) {
        for(const p of this.packets.values())if(p.kind==='cloud-replica'&&(p.state==='waiting'||p.state==='transit'))p.state='stopped';
        if(this.current)this.current.stepBoundary=true;
        this.current={kind:'failure',at:this.time,title:'Záložní kopie se nepodařila doručit',description:reason,packet,node:node||packet?.location};
        return this.completeReplication(false,reason);
      }
      for(const p of this.packets.values())if((!this.replicaActive||p.kind!=='cloud-replica')&&(p.state==='waiting'||p.state==='transit'))p.state='stopped';
      if(this.replicaActive&&this.current)this.current.stepBoundary=true;
      this.status='failed';this.queue=this.replicaActive?this.queue.filter(e=>this.replicaEvent(e)):[];
      if(this.mail.accepts(this.action.type)&&this.mail.failure(reason))return this.current;
      if(this.phishing.accepts(this.action.type))this.phishing.failure(reason);
      if(this.action.type==='replicate')Object.assign(this.net.cloud.replica,{state:'error',message:`${reason} Předchozí úplná kopie zůstala zachovaná.`});
      if(this.action.type==='web') {this.browser().state='error';this.browser().error=reason;this.browser().errorCode=errorCode;this.browser().tlsPhase='error';if(this.action.payload.privacyOp)this.privacy.failure(this.clientId());if(this.action.payload.authOp)this.auth.failure(this.clientId());this.ads.failure();}
      if(this.action.type==='whatsapp'){const result=this.whatsapp.failure(reason);if(result)return result;}
      if(this.action.type==='print')this.net.printer.state='error';
      if(this.action.type==='cloud')Object.assign(this.net.cloud.clients[this.clientId()],{state:'error',message:`${reason} Pokud už server požadavek převzal, změna na něm zůstala. Obnov seznam nebo opakuj akci.`});
      if(this.action.type==='arcade-demo')this.net.arcade.demoStatus='failed';
      if(this.action.type==='chatbot') {
        Object.assign(this.chatTurn(),{state:'error',error:reason});
        if(['receiving','processing'].includes(this.net.chatbot.server.state))this.net.chatbot.server.state='interrupted';
      }
      if(this.action.type==='message') {
        const ig=this.net.instagram;ig.error=reason;
        if(ig.text) {
          if(packet?.kind==='ig-read'||['read','connect-read'].includes(this.phase))return this.wait('Potvrzení přečtení čeká na připojení',reason,packet?.location||node);
          ig.state='queued';this.instagramStatus('sent',{error:reason});Object.assign(this.net.friend,{state:'idle',receivedBytes:0,receivedPackets:0,streamBytes:0});
          return this.wait('Zpráva zůstala na Instagramu',`${reason} Po obnovení připojení může server zkusit nové doručení.`);
        }
        ig.state='failed';this.net.sender.state='failed';this.instagramStatus('failed',{error:reason});
      }
      this.current={kind:'failure',at:this.time,title:'Přenos se nepodařilo doručit',description:reason,packet,node:node||packet?.location};
      this.retainReplication({status:'failed',current:this.current});
      return this.current;
    }
    retainReplication(result) {
      if(!this.replicaActive)return false;
      this.replicaResult=result;this.status='running';this.tcpStream=null;
      this.queue=this.queue.filter(e=>this.replicaEvent(e));
      for(const p of this.packets.values())if(p.kind!=='cloud-replica'&&(p.state==='waiting'||p.state==='transit'))p.state='stopped';
      return true;
    }
    finish(title,description,node,status='success') {
      this.status=status;this.current={kind:status==='failed'?'rejected':'complete',at:this.time,title,description,node,packet:this.current?.packet};
      if(!this.retainReplication({status,current:this.current}))this.queue=[];
      return this.current;
    }
    stepBoundary(event) {
      if(event.stepBoundary)return true;
      if(event.kind==='hop')return true;
      if(ROUTINE_STEP_EVENTS.has(event.kind))return false;
      if(event.kind==='wa-prepare')return !!this.whatsapp?.state.active?.encrypted;
      if(event.kind==='mail-prepare')return this.net.featureEnabled('https');
      if(event.kind==='deliver') {
        const p=event.packet;
        // Partial chunks and encrypted envelopes are handed to their dedicated service/crypto event.
        if(p.kind.startsWith('tls-')||p.kind.startsWith('dns-'))return true;
        return !p.payload.bytes&&!p.payload.record&&!p.kind.startsWith('vpn-')&&event.node!=='vpn';
      }
      // Service work, DNS, authentication, TLS/VPN, explicit waits and errors remain visible.
      return true;
    }
    advanceStep() {
      const events=[];
      while(true) {
        const processed=[],result=this.advanceFrame(e=>processed.push(e));if(!result)break;
        events.push(...processed);
        if(this.status!=='running'||this.auth.working||this.whatsapp?.working||processed.some(e=>this.stepBoundary(e)))break;
      }
      if(!events.length)return null;
      // A coalesced satellite hop should animate the entire link, including the hidden flight parts.
      for(const event of events)if(event.kind==='satellite-flight') {
        const p=event.packet;
        if(p.visual?.kind==='hop'&&p.visual.link===event.link)p.visual={...p.visual,startProgress:Math.min(p.visual.startProgress||0,event.startProgress||0)};
      }
      this.frame=events;return this.current;
    }
    advanceFrame(onEvent=null) {
      this.resumeReplication();
      if(this.status!=='running'||!this.queue.length)return null;
      const at=this.queue[0].at,events=[];
      do {const event=this.queue[0];events.push(this.advance());onEvent?.(event);}while(this.status==='running'&&this.queue[0]?.at===at);
      this.frame=events;
      if(events.length>1&&this.status==='running'&&!this.replicaResult&&this.action.type==='message') {
        const connecting=this.phase.startsWith('connect-'),checking=this.phase==='check-delivery',kind=checking?'ig-check':connecting?'ig-connect':this.phase==='upload'?'message':this.phase==='delivery'?'ig-delivery':'ig-read';
        const packets=[...this.packets.values()].filter(p=>this.vpn.logical(p).kind===kind&&p.state!=='stopped'&&p.state!=='lost'),count=p=>p.payload.packetCount||1,active=packets.filter(p=>p.state==='transit').reduce((n,p)=>n+count(p),0),delivered=packets.filter(p=>p.state==='delivered').reduce((n,p)=>n+count(p),0),total=packets.reduce((n,p)=>n+count(p),0);
        this.current={...events.at(-1),kind:'parallel',title:`${checking?'Kontrola nových zpráv':connecting?'Otevření spojení k Instagramu':this.phase==='upload'?`${this.instagramName(this.net.instagram.senderDevice)} → Instagram`:this.phase==='delivery'?`Instagram → ${this.instagramName(this.instagramRecipient())}`:'Potvrzení přečtení'} · na cestě ${active} z ${total}`,description:`Doručeno ${delivered} / ${total}. ${events.at(-1).title}`};
      }
      this.resumeReplication();
      return this.current;
    }
    advance() {
      if(this.status!=='running'||!this.queue.length)return null;
      const e=this.queue.shift();this.current=e;this.frame=[e];this.time=e.at;this.steps++;
      const p=e.packet;
      if(p)e.header=this.net.packetHeader(p);
      if(e.kind.startsWith('wa-')){this.whatsapp.handle(e);return this.current;}
      if(['ads-prepare','ads-select'].includes(e.kind)){this.ads.handle(e);return this.current;}
      if(['auth-begin','auth-finish'].includes(e.kind)){
        if(!this.net.nodes.web.on)return this.failure('Webový server je vypnutý. Výpočet nemůže dokončit.',p,'web');
        if(e.kind==='auth-begin')this.auth.beginServer(p.kind==='https-request'?this.tls.open(p.payload.record,'web','request'):p.payload,p);else this.auth.complete();
        return this.current;
      }
      if(['mail-prepare','mail-part'].includes(e.kind)){this.mail.handle(e);return this.current;}
      if(e.kind==='mitm'){this.mitm.inspect(e);return this.current;}
      if(e.kind==='phishing-prepare'){this.phishing.prepare(e);return this.current;}
      if(['vpn-wrap','vpn-unpack'].includes(e.kind))return this.vpn.handle(e);
      if(['tls-verify','web-encrypt-request','web-decrypt-request','web-encrypt-response','web-decrypt-response'].includes(e.kind))return this.webEvent(e);
      if(e.kind==='chatbot-prepare') {
        const client=this.clientId();
        if(!this.net.nodes[client].on||!this.net.accessReady(client))return this.failure(`${this.clientName()} nemá dostupné připojení.`,null,client);
        const bytes=this.chatbotPackets('chatbot-request',client,'chatbot',this.chatTurn().prompt);
        e.description=`Dotaz má ${bytes} B. Pakety s nejvýše ${MSS} B dat putují k serveru 203.0.113.30. Odpověď se v zařízení nepočítá.`;
      } else if(e.kind==='chatbot-compute') {
        if(!this.net.nodes.chatbot.on)return this.failure('Server chatbota je vypnutý. Nemůže dokončit zpracování dotazu.',null,'chatbot');
        const server=this.net.chatbot.server;server.step=e.step;
        if(e.step<3)this.next([{kind:'chatbot-compute',node:'chatbot',step:e.step+1,title:`Server zpracovává dotaz · ${e.step+1} / 3`,description:e.step===1?'Server spouští program chatbota. V této ukázce vybírá vždy stejný text.':'Server dokončí odpověď a připraví ji k odeslání.'}]);
        else {
          // The fixed teaching response is created here, never by the sending client.
          server.answer=CHATBOT_REPLY;server.processed++;server.state='ready';
          const turn=this.chatTurn();turn.state='receiving';
          turn.responseBytes=this.chatbotPackets('chatbot-response','chatbot',this.clientId(),server.answer,this.chatReplyHeader);
          e.title='Server dokončil výpočet a odesílá odpověď';e.description='Odpověď vznikla na serveru. Zařízení ji uvidí až po návratu všech paketů.';
        }
      } else if(e.kind==='replica-prepare') {
        const snapshot=this.net.cloud.snapshot();
        const size=this.cloudPackets('cloud-replica','cloud','cloud-backup',snapshot);
        e.description=`Snímek verze ${snapshot.revision}: ${size} B dat a práv. Nová kopie se zpřístupní až po přijetí všech částí.`;
      } else if(e.kind==='cloud-prepare') {
        const device=this.clientId();
        if(!this.net.nodes[device].on||!this.net.accessReady(device))return this.failure(`${this.clientName()} nemá dostupné připojení.`,null,device);
        const client=this.net.cloud.clients[device];
        client.message='Odesílání požadavku do cloudu…';
        client.requestBytes=this.cloudPackets('cloud-request',device,this.action.payload.server,this.action.payload.request);
        e.description=`${client.requestBytes} B požadavku se rozdělí na části do ${CLOUD_MSS} B. Další část vyrazí dříve, než předchozí dorazí do cloudu.`;
      } else if(e.kind==='arcade-demo-prepare') {
        if(!this.net.accessReady('laptop'))return this.failure('Notebook je odpojený. Záznam zůstal v simulaci na notebooku.',null,'laptop');
        const {ARCADE_SERVER,ARCADE_DEMO_ACCOUNT}=globalThis.InternetLab;
        const packet=this.createPacket('arcade-demo','laptop',ARCADE_SERVER,{...ARCADE_DEMO_ACCOUNT});
        this.next([this.originate(packet)]);
      } else if(e.kind==='prepare') {
        const client=this.clientId();
        if(!this.net.nodes[client].on)return this.failure(`${this.clientName()} je vypnutý.`,null,client);
        if(!this.net.accessReady(client))return this.failure(`${this.clientName()} nemá dostupné připojení.`,null,client);
        if(this.action.type==='web') {
          const address=webAddress(this.browser().address);
          if(!address)return this.failure('V modelu otevři youtube.test, obchod.test nebo zpravy.test, přes HTTP či HTTPS.',null,client);
          if(address.host===globalThis.InternetLab.ARCADE_HOST&&(!this.net.arcade||client!=='laptop'||this.action.payload.method==='POST')) {
            return this.failure('Herní katalog je dostupný na notebooku po zapnutí ukázky v nastavení.',null,client);
          }
          if(['shop','news'].includes(address.server)&&this.action.payload.method==='POST')return this.failure('Ukázkové partnerské weby podporují načtení stránky.',null,client);
          const method=this.action.payload.method==='POST'?'POST':'GET';let message=this.action.payload.message||'';
          if(address.server==='phish-web'&&method==='POST'){if(!this.action.payload.phishLogin)return this.failure('Použij formulář s ukázkovým přihlášením.',null,client);message=this.phishing.prepareLogin(address);if(!message)return this.failure(this.phishing.blocked(client,address.messageId)?'Zpráva byla označena jako phishing. Přihlašovací údaje se neodešlou.':'Vyplň jméno do 128 znaků a heslo do 256 znaků.',null,client);}
          if(!this.action.payload.privacyOp&&!this.action.payload.authOp&&address.server!=='phish-web'&&method==='POST'&&(!message.trim()||message.length>160))return this.failure('Vzkaz musí mít 1 až 160 znaků.',null,client);
          this.webRequest={method,path:address.server==='phish-web'?address.path+(address.messageId?'?zprava='+address.messageId:''):method==='POST'?'/vzkaz':address.path,host:address.host,...(method==='POST'?{message}:{})};
          if(this.action.payload.privacyOp){const erase=this.action.payload.privacyOp==='erase';this.webRequest={method:erase?'POST':'GET',path:erase?'/soukromi/vymaz':'/soukromi/udaje',host:address.host,...(erase?{message:JSON.stringify({requestId:this.action.payload.privacyRequestId}),contentType:'application/json'}:{})};}
          if(this.action.payload.authOp){const {authOp,username,password,email,videoId}=this.action.payload,get=['status','saved'].includes(authOp);this.webRequest={method:get?'GET':'POST',path:'/ucet/'+authOp,host:address.host,...(!get?{message:JSON.stringify(authOp==='logout'?{}:['save','remove'].includes(authOp)?{videoId}:{username,password,...(authOp==='register'&&email?{email}:{})}),contentType:'application/json'}:{})};}
          const cached=this.browser().dnsCache[address.host];
          if(!this.net.featureEnabled('dns')) {
            // With the DNS lesson disabled, endpoint addresses are prepared.
            // Do not fabricate a DNS response or populate the learned cache.
            e.description=address.secure?'Následuje navázání TLS a šifrovaný požadavek na server.':'Zařízení odešle HTTP požadavek na server.';
            this.webConnect();
          } else if(cached) {
            e.description=`DNS odpověď už zařízení zná: ${address.host} → ${cached}. ${address.secure?'Následuje navázání TLS a až potom šifrovaný požadavek.':'Nový HTTP požadavek přesto odešle po síti.'}`;
            this.webConnect();
          } else this.next([this.originate(this.createPacket('dns-query',client,'dns',{name:address.host,type:'A'}))]);
        } else this.next([this.originate(this.createPacket('print',client,'printer',{document:this.action.payload.document||'Poznámky k projektu.pdf'}))]);
      } else if(e.kind==='segment') {
        if(!this.net.nodes[this.clientId()].on)return this.failure(`${this.clientName()} je vypnutý.`,null,this.clientId());
        if(!this.net.accessReady(this.clientId()))return this.failure(`${this.clientName()} nemá dostupné připojení.`,null,this.clientId());
        const bytes=this.net.sender.content.bytes;this.totalBytes=bytes.length;
        const total=this.messagePackets('message',this.clientId(),'instagram',bytes,MSS);
        e.description=`${bytes.length} B → ${total} datových paketů, nejvýše ${MSS} B dat v jednom. Pakety odcházejí jednotlivě s odstupem.`;
      } else if(e.kind==='ig-check-prepare') {
        const ig=this.net.instagram,device=ig.recipientDevice;
        if(!this.net.canReach(device,'instagram')) {ig.state='queued';return this.wait('Zpráva čeká na Instagramu','Příjemce zatím nemůže zkontrolovat nové zprávy. Uložená zpráva čeká na obnovení jeho připojení.');}
        this.phase='check-delivery';
        this.next([this.originate(this.createPacket('ig-check',device,'instagram',{account:device==='friend'?'@matej':'@ty.na.lipove'}))]);
      } else if(e.kind==='relay') {
        const ig=this.net.instagram,device=ig.recipientDevice;
        if(!this.net.canReach('instagram',device)) {ig.state='queued';return this.wait('Zpráva čeká na Instagramu','Zařízení příjemce nebo cesta k němu je nedostupná. Zpráva je uložená pro pozdější doručení.');}
        const channel=this.net.instagramChannel(device);
        if(p?.kind!=='ig-check'||p.source!==device||p.destination!=='instagram'||p.state!=='delivered'||!channel||channel.ip!==p.src||channel.port!==p.sport) {
          this.phase='check-delivery';this.next([this.instagramCheck()]);return e;
        }
        ig.state='delivering';ig.error='';this.phase='delivery';this.tcpStream=null;Object.assign(this.net.friend,{state:'receiving',receivedBytes:0,receivedPackets:0,streamBytes:0});ig.sentBytes=0;ig.sentPackets=0;
        const total=this.messagePackets('ig-delivery','instagram',device,ig.content.bytes,DELIVERY_MSS,{dst:p.src,dport:p.sport});
        e.title=`Instagram odpovídá zprávou pro ${this.net.nodes[device].name}`;e.description=`Kontrola nových zpráv dorazila od ${p.src}:${p.sport}. Server pošle ${total} nových částí jako odpověď na tento požadavek.`;
      } else if(e.kind==='receipt-relay') {
        const ig=this.net.instagram,device=ig.senderDevice,channel=this.net.instagramChannel(device);
        if(!this.net.canReach('instagram',device))return this.wait('Instagram uchoval potvrzení přečtení','Zařízení odesílatele nebo jeho připojení je nedostupné.');
        if(!channel) {
          this.phase='connect-read';
          e.title=`${this.net.nodes[device].name} obnovuje spojení k Instagramu`;e.description='Po změně připojení musí zařízení otevřít nové spojení ze svého aktuálního připojení.';
          this.next([this.originate(this.createPacket('ig-connect',device,'instagram',{purpose:'read'}))]);
        } else {this.phase='read';this.next([this.originate(this.createPacket('ig-read','instagram',device,{messageId:ig.id},{dst:channel.ip,dport:channel.port}))]);}
      } else if(e.kind==='origin') {
        if(!this.net.nodes[e.node].on)return this.failure(`${this.net.nodes[e.node].name} je vypnutý.`,p,e.node);
        const out=this.net.ethernetFor(e.node,p.dst);
        if(!out)return this.failure('Odesílatel nezná další uzel pro cílovou IP adresu.',p,e.node);
        p.state='transit';p.location=e.node;p.visual={kind:'origin',node:e.node};
        const logical=this.vpn.logical(p);
        if(!p.sent&&['message','ig-delivery'].includes(logical.kind)){const source=logical.kind==='message'?this.net.sender:this.net.instagram;source.sentBytes+=logical.payload.bytes.length;source.sentPackets+=logical.payload.packetCount||1;}p.sent=true;
        e.frame={...out.frame};this.next([this.hop(e.node,out.link,p,out.frame)]);
      } else if(e.kind==='connection-wait') {
        const l=this.net.links[e.link];if(!this.net.isActive(l))return this.failure(`Spoj „${l.name}“ není dostupný.`,p,e.from);
        p.state='transit';p.location=e.from;p.visual={kind:'connection-wait',node:e.from};
        e.title=`${this.net.nodes[e.from].name} čeká na předání paketu`;e.description='Zdržení a rozestupy odpovídají nastaveným vlastnostem připojení. Ostatní pakety mohou pokračovat souběžně.';
      } else if(e.kind==='satellite-flight') {
        const l=this.net.links[e.link];if(!this.net.isActive(l))return this.failure(`Satelitní spoj „${l.name}“ není dostupný.`,p,e.from);
        p.frame={...e.frame};p.visual={kind:'hop',from:e.from,to:e.to,link:e.link,progress:e.progress,startProgress:e.startProgress};
        e.title=`${p.label} · let rádiového signálu`;e.description=`${this.net.nodes[e.from].name} → ${this.net.nodes[e.to].name}. Zpomalený let je výukový, nikoliv měření skutečné odezvy.`;
      } else if(e.kind==='hop') {
        const l=this.net.links[e.link];
        if(!this.net.isActive(l))return this.failure(`Spoj „${l.name}“ není dostupný. Tento paket se ztratil; opakuj akci po změně sítě.`,p,e.from);
        const n=this.net.nodes[e.to];if(!e.copy)this.vpn.observeHop(p,l.id);
        const accepts=['switch','ap','bts','terminal','satellite'].includes(n.type)||(e.frame.satellite?n.type==='router':e.frame.cellular?(n.type==='router'&&l.medium==='backhaul'||n.id==='phone'&&this.net.access.phone.mode==='cellular'):this.net.iface(e.to,l).mac===e.frame.dst);
        if(!accepts) {
          e.discarded=true;
          e.title=`${n.name} kopii rámce nepřevezme`;
          e.description='Cílová MAC adresa patří jinému zařízení. Tato kopie se zde zahodí.';
        } else {
          if(!e.copy){p.location=e.to;p.frame={...e.frame};p.visual={kind:'hop',from:e.from,to:e.to,link:e.link,startProgress:e.startProgress};if(l.medium==='satellite'){p.satelliteHistory??=[];p.satelliteHistory.push({link:l.id,from:e.from,to:e.to,ttl:p.ttl,header:this.net.packetHeader(p)});}}
          if(n.id==='cafe-attacker'&&!e.copy)this.next([{kind:'mitm',node:n.id,inLink:l.id,frame:e.frame,packet:p}]);
          else if(['switch','ap'].includes(n.type)) this.next([{kind:'switch',node:n.id,inLink:l.id,frame:e.frame,packet:p,copy:e.copy}]);
          else if(['terminal','satellite'].includes(n.type))this.next([{kind:'satellite-relay',node:n.id,inLink:l.id,frame:e.frame,packet:p}]);
          else if(n.type==='bts')this.next([{kind:'radio-relay',node:n.id,inLink:l.id,frame:e.frame,packet:p}]);
          else if(n.type==='router') this.next([{kind:'route',node:n.id,inLink:l.id,packet:p,frame:e.frame}]);
          else if(n.ip===p.dst||n.id==='vpn'&&!this.net.detailEnabled('nat')&&this.net.vpnClientFor(p.dst)) this.next([{kind:'deliver',node:n.id,packet:p,frame:e.frame}]);
          else return this.failure('IP paket dorazil na jiné cílové zařízení.',p,e.to);
        }
      } else if(e.kind==='switch') {
        const n=this.net.nodes[e.node];if(!n.on)return this.failure(`${n.name} je vypnutý.`,p,n.id);
        if(!e.copy)p.visual={kind:'switch',node:n.id};
        const decision=this.net.switchFrame(n.id,e.inLink,e.frame,p.id);e.decision=decision;
        const direct=decision.action==='direct';
        e.title=direct?`${n.name} předává paket směrem k cíli`:decision.known?`${n.name} zná cílovou MAC adresu`:`${n.name} zatím nezná cílovou MAC adresu`;
        e.description=direct?'Paket pokračuje jediným spojem směrem k cíli.':`Ze zdrojové adresy se naučí port ${decision.input}. `+(decision.known?`Rámec pošle na ${decision.known}.`:`Kopii pošle na ostatní aktivní porty: ${decision.ports.join(', ')||'žádné'}.`);
        if(!decision.ports.length) {
          if(e.copy){e.discarded=true;e.title=`${n.name} nemá další port pro kopii rámce`;}
          else return this.failure(direct?'Zařízení nemá dostupný spoj směrem k cíli.':'Přepínač nemá aktivní výstupní port pro tento rámec.',p,n.id);
        }
        // Wrong-destination copies are observable too; the intended copy is last.
        const outputs=decision.ports.map(port=>this.net.links[n.interfaces[port].link]);
        outputs.sort((a,b)=> {
          const ma=this.net.linkLeadsTo(a,n.id,e.frame.dst)?1:0;
          const mb=this.net.linkLeadsTo(b,n.id,e.frame.dst)?1:0;return ma-mb;
        });
        this.next(outputs.map(l=>this.hop(n.id,l,p,e.frame,e.copy||!this.net.linkLeadsTo(l,n.id,e.frame.dst))));
      } else if(e.kind==='satellite-relay') {
        const n=this.net.nodes[e.node],out=this.net.adjacent(n.id).find(l=>l.id!==e.inLink&&this.net.isActive(l));
        if(!n.on||!out)return this.failure(`${n.name} nemůže předat satelitní data dál. Zkontroluj napájení, výhled antény a spoje.`,p,n.id);
        p.visual={kind:'satellite-relay',node:n.id};n.forwarded=(n.forwarded||0)+(p.payload.packetCount||1);
        n.lastDecision={kind:'satellite',packetId:p.id,input:this.net.port(this.net.links[e.inLink],n.id),out:this.net.port(out,n.id),version:this.net.version};
        e.title=`${n.name} předává data`;e.description='Satelitní přístup nese původní IP paket. V tomto zjednodušeném modelu přenosová část nemění jeho IP adresy, porty ani TTL a nesestavuje zprávu.';
        this.next([this.hop(n.id,out,p,{satellite:true,target:p.dst})]);
      } else if(e.kind==='radio-relay') {
        const n=this.net.nodes[e.node],out=this.net.adjacent(n.id).find(l=>l.id!==e.inLink&&this.net.isActive(l));
        if(!n.on||!out)return this.failure(`${n.name} nemůže předat data dál.`,p,n.id);
        p.visual={kind:'radio-relay',node:n.id};
        n.lastDecision={kind:'cellular',packetId:p.id,input:this.net.port(this.net.links[e.inLink],n.id),out:this.net.port(out,n.id),version:this.net.version};
        e.title=`${n.name} předává mobilní data`;e.description=out.medium==='cellular'?'Z připojené sítě rádiem do telefonu.':`Z rádiového spoje po kabelové přípojce k zařízení ${this.net.nodes[this.net.peer(out,n.id)].name}. BTS nesestavuje aplikační zprávu ani nesnižuje TTL vnitřního IP paketu.`;
        this.next([this.hop(n.id,out,p,e.frame)]);
      } else if(e.kind==='route') {
        const n=this.net.nodes[e.node];if(!n.on)return this.failure(`${n.name} je vypnutý.`,p,n.id);
        p.visual={kind:'route',node:n.id};
        if(p.ttl<=1)return this.failure('Paket vyčerpal TTL a byl zahozen.',p,n.id);
        let nat=this.net.natIncoming(n.id,p,e.inLink);
        if(nat?.blocked){n.lastDecision={kind:'nat-drop',packetId:p.id,reason:nat.reason,version:this.net.version};e.decision=n.lastDecision;return this.failure(nat.reason,p,n.id);}
        const out=this.net.ethernetFor(n.id,p.dst);
        const firewall=out?this.net.firewall.inspect(n.id,p,e.inLink,out.link.id):null;
        if(firewall?.action==='block') {
          p.firewall=firewall;n.lastDecision={kind:'firewall-drop',packetId:p.id,reason:firewall.reason,firewall,version:this.net.version};
          const result=this.failure(`Firewall: ${firewall.reason}`,p,n.id);
          result.title='Firewall zablokoval paket';result.packet=p;result.firewall=firewall;return result;
        }
        if(out&&!nat)nat=this.net.natOutgoing(n.id,p,e.inLink,out.link.id);
        if(nat?.blocked){n.lastDecision={kind:'nat-drop',packetId:p.id,reason:nat.reason,version:this.net.version};e.decision=n.lastDecision;return this.failure(nat.reason,p,n.id);}
        n.lastDecision={kind:'route',packetId:p.id,dst:p.dst,row:out?.row?{...out.row}:null,nat,firewall,version:this.net.version};e.decision=n.lastDecision;e.header=this.net.packetHeader(p);e.firewall=firewall;
        e.title=`${n.name} vybírá další krok podle cílové IP`;
        if(!out)return this.failure(`${n.name} nemá v aktuální směrovací tabulce cestu pro ${p.dst}.`,p,n.id);
        if(n.id==='sat-gateway')n.forwarded=(n.forwarded||0)+(p.payload.packetCount||1);
        p.ttl--;e.description=`Cíl ${p.dst} odpovídá ${out.row.prefix}. Výstup ${out.row.out}; ${out.row.next?`další router ${this.net.nodes[out.row.next].name} (${out.row.nextIp})`:'cílové zařízení v přímo připojené síti'}.`;
        if(nat) {e.title=`${n.name}: NAT ${nat.direction==='out'?'směrem do internetu':'zpět do domácnosti'}`;e.description=`${nat.direction==='out'?`${nat.before.src}:${nat.before.sport} → ${nat.after.src}:${nat.after.sport}`:`${nat.before.dst}:${nat.before.dport} → ${nat.after.dst}:${nat.after.dport}`}. ${e.description}`;}
        if(firewall){e.title=`${n.name}: firewall povolil paket`;e.description=`${firewall.reason} ${e.description}`;}
        this.next([this.hop(n.id,out.link,p,out.frame)]);
      } else if(e.kind==='deliver') {
        const n=this.net.nodes[e.node];if(!n.on)return this.failure(`${n.name} je vypnutý.`,p,n.id);
        p.state='delivered';p.location=n.id;p.visual={kind:'deliver',node:n.id};e.title=`${n.name} přijímá: ${p.label}`;e.description=`IP paket je u cíle ${p.dst}.`;
        if(p.kind.startsWith('vpn-')||n.id==='vpn'){this.vpn.receive(p,e);return this.current;}
        if(['smtp','imap'].includes(p.connection)){this.mail.receive(p,e);return this.current;}
        if(p.connection==='phishing-api'){this.phishing.receive(p,e);return this.current;}
        if(p.destination==='instagram'&&p.source!=='instagram')this.net.rememberInstagramChannel(p);
        if(p.kind==='ig-check') {
          e.title='Instagram přijal kontrolu nových zpráv';e.description=`Příjemce ${p.payload.account} požádal o nové zprávy. Server připraví odpověď na pozorovanou adresu ${p.src}:${p.sport}.`;
          this.next([{kind:'relay',node:'instagram',packet:p,title:'Instagram připravuje odpověď na kontrolu zpráv',description:'Uchovanou zprávu odešle až po přijetí požadavku příjemce.'}]);
        } else if(p.kind==='ig-connect') {
          e.title='Instagram přijal spojení otevřené klientem';e.description=`Pro odpovědi použije ${p.src}:${p.sport}. Server použije adresu a port pozorované na přijatém paketu.`;
          this.next([this.receiptRelay()]);
        } else if(p.kind.startsWith('wa-'))this.whatsapp.receive(p,e);
        else if(p.kind.startsWith('chatbot-'))this.receiveChatbot(p,e);
        else if(p.kind==='arcade-demo') {
          this.net.arcade.demoReceived=true;
          this.net.arcade.demoStatus='received';
          this.finish('Server přijal ukázkový záznam','Připravený záznam je vidět v detailu serveru.',this.clientId());
        } else if(p.kind==='cloud-replica')this.receiveReplica(p,e);
        else if(p.kind.startsWith('cloud-'))this.receiveCloud(p,e);
        else if(p.kind==='dns-query') {
          this.next([this.originate(this.replyPacket('dns-response',p,{name:p.payload.name,answer:this.net.dnsRecords[p.payload.name],type:'A'}))]);
          e.description=`DNS server připravil odpověď: ${p.payload.name} → ${this.net.dnsRecords[p.payload.name]}. Obsah webu neposkytuje.`;
        } else if(p.kind==='dns-response') {
          this.browser().dnsCache[p.payload.name]=p.payload.answer;
          this.webConnect();
          e.description=`Zařízení zná IP adresu. ${this.webSecure()?(this.net.featureEnabled('tls')?'Nejprve naváže TLS spojení se serverem.':'Použije připravené zabezpečené spojení HTTPS.')+' HTTPS samo nešifruje tento běžný DNS dotaz.':'Nyní může odeslat HTTP požadavek.'}`;
        } else if(p.kind==='tls-client-hello') {
          const record=this.tls.seal('handshake',this.webCertificate(p.destination),p.source);
          this.next([this.originate(this.replyPacket('tls-server-response',p,{publicText:'ServerHello · TLS 1.3\nVolba parametrů a veřejný příspěvek k dohodě klíčů.',record}))]);
          e.description='Server odpovídá parametry TLS a chráněnou částí handshake s certifikátem. Jde o zjednodušený společný přenos několika TLS zpráv.';
        } else if(p.kind==='tls-server-response') {
          this.browser().tlsPhase='certificate';
          this.next([{kind:'tls-verify',node:p.destination,packet:p,title:'Prohlížeč ověřuje certifikát serveru',description:'Ověří název domény, platnost a důvěryhodnost certifikátu.'}]);
        } else if(p.kind==='tls-finished') {
          try{this.tls.open(p.payload.record,p.destination,'finished');}catch(error){return this.failure(error.message,p,p.destination,'tls');}
          this.tls.ready=true;this.browser().tlsPhase='established';
          this.next([{kind:'web-encrypt-request',node:p.source,title:'Prohlížeč šifruje HTTP požadavek',description:'TLS je ověřené. Nyní lze bezpečně odeslat aplikační data.'}]);
          e.title='Zabezpečené spojení TLS je navázané';e.description='Prohlížeč i server mohou chránit obsah. Routery nepotřebují znát šifrovací klíče.';
        } else if(p.kind==='https-request'||p.kind==='https-response') {
          const request=p.kind==='https-request';
          this.next([{kind:request?'web-decrypt-request':'web-decrypt-response',node:p.destination,packet:p,title:request?'Server dešifruje a zpracuje požadavek':'Prohlížeč dešifruje odpověď',description:'Čitelný obsah je dostupný na konci zabezpečeného spojení.'}]);
          e.description='Dorazil šifrovaný obsah. Příjemce ho nyní musí dešifrovat a ověřit jeho integritu.';
        } else if(p.kind==='http-request') {
          if(p.destination==='web'&&p.payload.path.startsWith('/ucet/')){this.next([{kind:'auth-begin',node:'web',packet:p,title:'Server zpracovává požadavek na účet',description:'Přihlašovací údaje dorazily čitelně přes HTTP.'}]);return this.current;}
          if(p.destination==='ads'){this.ads.pending=p.payload;this.browser().tlsPhase='processing';this.next([{kind:'ads-select',node:'ads',packet:p,title:'Reklamní server vybírá obsah',description:'Server přečte požadavek, případně vyhledá svůj profil podle cookie a vybere reklamu.'}]);e.description='Čitelný HTTP požadavek dorazil reklamnímu serveru.';return this.current;}
          const server=this.net.server;
          this.browser().tlsPhase='response';
          try{this.next([this.originate(this.replyPacket('http-response',p,this.webResponse(p.payload,false,p)))]);}
          catch(error){return this.failure(error.message,p,p.destination);}
          if(['shop','news'].includes(p.destination))e.description='Hlavní web připravil stránku s reklamním kódem. Následně prohlížeč kontaktuje reklamy.test samostatně.';
          else if(p.destination==='phish-web')e.description='Podvodný server připravil odpověď. Při přijetí formuláře se ukázkové údaje uloží právě zde.';
          else if(!this.net.featureEnabled('cookies'))e.description='Server načetl uloženou stránku index.html a připravil odpověď. Její kopie nyní putuje do prohlížeče.';
          else if(server.cookies.last)e.description=`Server ${server.cookies.last.returning?'rozpoznal prohlížeč podle cookie':'vytvořil nové ID prohlížeče'} ${server.cookies.last.id}. Do odpovědi přidal Set-Cookie a obsah verze ${server.revision}. Změna obsahu po tomto okamžiku už tuto odpověď nezmění.`;
        } else if(p.kind==='http-response') {
          this.showWeb(p.payload,false);
        } else if(p.kind==='print') {
          this.net.printer.count++;this.net.printer.document=p.payload.document;this.net.printer.state='ready';
          this.finish('Dokument je vytištěný',`${p.payload.document} dorazil do tiskárny po místní síti.`,'printer');
        } else if(p.kind==='message'||p.kind==='ig-delivery') {
          const recipient=p.kind==='message'?this.net.instagram:this.net.friend;
          const stream=this.receiveTCPData(p);if(!stream)return this.current;
          recipient.receivedPackets=stream.parts.size;recipient.receivedBytes=stream.received;
          const contiguous=stream.contiguous;
          recipient.streamBytes=contiguous;
          e.description=`TCP přijalo ${recipient.receivedBytes} B a v pořadí předalo aplikaci ${contiguous} B. ${p.kind==='message'?'Instagram':this.net.nodes[p.destination].name} čeká na všech ${this.totalBytes} B.`;
          if(stream.complete) {
            e.stepBoundary=true;
            const bytes=stream.bytes;
            const original=p.kind==='message'?this.net.sender.content:this.net.instagram.content;
            recipient.content={...original,bytes};recipient.text=original.type==='text'?decoder.decode(bytes):original.name;
            if(p.kind==='message') {
              recipient.state='queued';this.net.sender.state='sent';this.instagramStatus('sent',{accepted:true,error:''});
              e.title='Instagram převzal celou zprávu';e.description=`Zpráva je uložená pro ${this.instagramName(this.instagramRecipient())}. Server ji odešle až po kontrole nových zpráv z jeho zařízení.`;
              this.next([this.instagramCheck()]);
            } else {
              recipient.state='delivered';this.net.instagram.state='delivered';this.net.sender.state='delivered';
              this.instagramStatus('delivered',{delivered:true,error:''});
              if(this.net.instagram.senderDevice!=='friend')this.net.instagram.replyDevice=this.net.instagram.senderDevice;
              this.finish(`Zpráva dorazila: ${this.instagramName(p.destination)}`,`${this.totalBytes} B je složeno v zařízení ${this.net.nodes[p.destination].name}. Přečtení nastane po otevření konverzace.`,p.destination);
              const reader=p.destination==='friend'?(recipient.chatOpen?'friend':null):this.net.instagram.openDevice;
              if(reader&&this.net.sameInstagramUser(reader,p.destination))this.markRead(reader);
            }
          }
        } else if(p.kind==='ig-read') {
          if(p.destination==='instagram') {
            this.net.instagram.readKnown=true;e.title='Instagram přijal potvrzení přečtení';
            if(this.net.canReach('instagram',this.net.instagram.senderDevice))this.next([this.receiptRelay()]);
            else return this.wait('Instagram uchoval potvrzení přečtení','Zařízení odesílatele je nedostupné. Potvrzení dorazí po obnovení připojení.');
          } else {
            this.net.instagram.readNotified=true;this.net.sender.state='read';
            for(const entry of this.net.instagram.history)if(this.net.sameInstagramUser(entry.recipientDevice,this.instagramRecipient())&&entry.read&&entry.delivered)entry.status='read';
            this.finish(`${this.instagramName(this.instagramRecipient())} · zpráva přečtena`, 'Potvrzení přečtení dorazilo přes Instagram zpět do zařízení odesílatele.',this.net.instagram.senderDevice);
          }
        }
      }
      // A flooded copy can be the last surviving event when the target port is down.
      if(this.status==='running'&&!this.queue.length&&!this.whatsapp?.working)return this.failure('Cílové zařízení rámec neobdrželo. Zkontroluj jeho napájení a připojení.',p,p?.location);
      return this.current;
    }
  }
  Object.assign(globalThis.InternetLab,{Simulation,TCPReceiveStream,MSS,DELIVERY_MSS,CLOUD_MSS,DEFAULT_MESSAGE});
})();
