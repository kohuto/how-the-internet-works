/* Independent chat model. Prepared endpoint key; real AES-GCM, no key exchange or real service. */
(() => {
  'use strict';
  const encoder=new TextEncoder(),decoder=new TextDecoder();
  const devices=['laptop','friend','phone','cabin'];
  const owner=device=>device==='friend'?'matej':['laptop','phone','cabin'].includes(device)?'self':null;
  const port=device=>({laptop:51505,phone:51506,cabin:51507,friend:52505})[device];
  const name=account=>account==='matej'?'Matěj':'Ty';
  const aad=record=>encoder.encode(`${record.id}|${record.from}|${record.to}`);
  class EndpointCipher {
    #key=null;
    key(){if(!crypto?.subtle)throw new Error('Koncové šifrování vyžaduje Web Crypto přes localhost nebo HTTPS.');return this.#key??=crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);}
    async seal(device,record,content){
      if(owner(device)!==record.from)throw new Error('Šifrovat může pouze zařízení odesílatele.');
      const header=encoder.encode(JSON.stringify({type:content.type,name:content.name,size:content.size})),plain=new Uint8Array(4+header.length+content.bytes.length);
      new DataView(plain.buffer).setUint32(0,header.length);plain.set(header,4);plain.set(content.bytes,4+header.length);
      const iv=crypto.getRandomValues(new Uint8Array(12)),cipher=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad(record),tagLength:128},await this.key(),plain));
      const wire=new Uint8Array(iv.length+cipher.length);wire.set(iv);wire.set(cipher,iv.length);return wire;
    }
    async open(device,record,wire){
      if(!owner(device)||owner(device)!==record.to)throw new Error('Toto zařízení nemá klíč příjemce.');
      if(wire.length<32)throw new Error('Šifrovaná zpráva je neúplná.');
      let plain;try{plain=new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:wire.slice(0,12),additionalData:aad(record),tagLength:128},await this.key(),wire.slice(12)));}catch{throw new Error('Šifrovaná zpráva neprošla ověřením integrity.');}
      const length=new DataView(plain.buffer).getUint32(0);if(length>512||length+4>plain.length)throw new Error('Neplatná šifrovaná zpráva.');
      const info=JSON.parse(decoder.decode(plain.slice(4,4+length))),bytes=plain.slice(4+length);
      if(!globalThis.InternetLab.MESSAGE_TYPES[info.type]||info.size!==bytes.length)throw new Error('Neplatný obsah zprávy.');
      return {...info,bytes};
    }
  }
  class WhatsAppScenario {
    #cipher=new EndpointCipher();#pending=null;#result=null;#content=null;#stream=null;
    constructor(sim){
      this.sim=sim;this.net=sim.net;
      this.state=this.net.whatsapp={serial:0,replyDevice:'laptop',active:null,accounts:{self:{messages:[]},matej:{messages:[]}},clients:Object.fromEntries(devices.map(d=>[d,{hidden:new Set()}])),server:{messages:[],receiving:0,total:0}};
    }
    historyState(){return {pending:this.#pending,result:this.#result,content:this.#content,stream:this.#stream};}
    restoreHistory(s){this.#pending=s.pending;this.#result=s.result;this.#content=s.content;this.#stream=s.stream;}
    get pending(){return this.#pending?{promise:this.#pending.promise}:null;}
    get working(){return !!this.#pending&&!this.#pending.done;}
    messages(device){const account=owner(device);return account?this.state.accounts[account].messages.filter(m=>!this.state.clients[device].hidden.has(m.id)&&(m.direction==='incoming'||m.senderDevice===device||m.accepted)):[];}
    outgoing(id=this.state.active?.id){return Object.values(this.state.accounts).flatMap(a=>a.messages).find(m=>m.id===id&&m.direction==='outgoing');}
    record(id=this.state.active?.id){return this.state.server.messages.find(m=>m.id===id);}
    validate(p){return !!owner(p.device||'laptop')&&(p.resumeId?!!this.record(p.resumeId):['text','image','video'].includes(p.messageType||'text')&&((p.messageType||'text')!=='text'||typeof p.text==='string'&&p.text.trim().length>0&&p.text.length<=4000)&&(!p.targetDevice||owner(p.targetDevice)==='self'));}
    start(p){
      this.cancelCrypto();this.#stream=null;
      if(p.resumeId){const record=this.record(p.resumeId);this.state.active={...this.routing(record),phase:'checking',error:''};this.check(record);return;}
      const device=p.device||'laptop',from=owner(device),to=from==='self'?'matej':'self',recipientDevice=to==='matej'?'friend':p.targetDevice||this.state.replyDevice;
      if(from==='self')this.state.replyDevice=device;
      const id=++this.state.serial,encrypted=this.net.featureEnabled('e2ee'),content=globalThis.InternetLab.makeMessage(p.messageType||'text',p.text||'');
      this.#content=content;this.state.active={id,from,to,senderDevice:device,recipientDevice,encrypted,phase:encrypted?'encrypting':'preparing',error:''};
      this.state.accounts[from].messages.push({id,direction:'outgoing',senderDevice:device,encrypted,accepted:false,status:'sending',text:content.type==='text'?decoder.decode(content.bytes):'',content:{type:content.type,name:content.name,size:content.size}});
      this.sim.next([{kind:'wa-prepare',node:device,title:encrypted?'Zařízení šifruje zprávu pro příjemce':'Zařízení připravuje zprávu WhatsApp',description:encrypted?'Koncový klíč je připravený v zařízeních účastníků. Server ho nemá.':'Koncové šifrování je vypnuté; obsah bude čitelný i na serveru.'}]);
    }
    routing(r){return Object.fromEntries(['id','from','to','senderDevice','recipientDevice','encrypted'].map(k=>[k,r[k]]));}
    cancelCrypto(){this.#pending=null;this.#result=null;}
    asyncTask(work,next,node){
      const task={run:this.sim.run,id:this.state.active.id,done:false,promise:null};this.#pending=task;
      task.promise=Promise.resolve().then(work).then(result=>{
        if(this.#pending!==task||this.sim.run!==task.run||this.sim.status!=='running')return;
        task.done=true;this.#result=result;this.sim.next([{kind:next,node,title:next==='wa-show'?'Zařízení ověřilo a dešifrovalo zprávu':'Zařízení dokončilo koncové šifrování',description:next==='wa-show'?'Teprve nyní se může původní obsah zobrazit v chatu.':'Do sítě odešle šifrované bajty; klíč zůstává v zařízení.'}]);this.sim.onAsyncReady?.();
      }).catch(error=>{if(this.#pending!==task||this.sim.run!==task.run||this.sim.status!=='running')return;this.cancelCrypto();this.sim.failure(error.message,null,node);this.sim.onAsyncReady?.();});
    }
    packet(kind,from,to,payload={},header={}){return this.sim.createPacket(kind,from,to,payload,header);}
    packetize(kind,from,to,bytes,info,header={}){
      const MSS=globalThis.InternetLab.MESSAGE_MSS,total=Math.ceil(bytes.length/MSS),events=[],first=from==='whatsapp'?8001:1001,r=this.state.active;
      this.#stream=new globalThis.InternetLab.TCPReceiveStream(first,bytes.length);
      for(let position=0,index=0;position<bytes.length;position+=MSS,index++){
        const p=this.packet(kind,from,to,{bytes:bytes.slice(position,position+MSS),index,total,totalBytes:bytes.length,messageId:r.id,e2ee:r.encrypted,from:r.from,to:r.to,...(!r.encrypted?info:{})},{...header,seq:first+position,packetOrder:index+1});
        events.push({...this.sim.originate(p),at:this.sim.time+1+index*this.sim.packetGap(from,to)});
      }
      this.sim.next(events);
    }
    handle(e){
      const a=this.state.active;if(!a)return;
      if(!this.net.nodes[e.node]?.on)return this.sim.failure('Zařízení pro tento krok je vypnuté.',null,e.node);
      if(e.kind==='wa-prepare'){
        if(!this.net.accessReady(a.senderDevice))return this.sim.failure('Odesílatel není připojený k síti.',null,a.senderDevice);
        if(a.encrypted)this.asyncTask(()=>this.#cipher.seal(a.senderDevice,a,this.#content),'wa-encrypted',a.senderDevice);
        else{this.#result=this.#content.bytes.slice();this.sim.next([{kind:'wa-encrypted',node:a.senderDevice,title:'Zařízení odesílá čitelný obsah',description:'Zpráva není koncově šifrovaná.'}]);}
      }else if(e.kind==='wa-encrypted'){
        this.#pending=null;const wire=this.#result;this.#result=null;a.phase='upload';this.sim.totalBytes=wire.length;this.state.server.receiving=0;this.state.server.total=wire.length;
        this.packetize('wa-message',a.senderDevice,'whatsapp',wire,{contentType:this.#content.type,name:this.#content.name,size:this.#content.size});this.#content=null;
      }else if(e.kind==='wa-show'){
        const content=this.#result,r=this.record();this.#result=null;this.#pending=null;
        if(!content||!r)return this.sim.failure('Zpráva pro příjemce není dostupná.',null,a.recipientDevice);
        const list=this.state.accounts[a.to].messages;
        if(!list.some(m=>m.id===a.id))list.push({id:a.id,direction:'incoming',senderDevice:a.senderDevice,encrypted:a.encrypted,accepted:true,status:'delivered',text:content.type==='text'?decoder.decode(content.bytes):'',content:{type:content.type,name:content.name,size:content.size}});
        a.phase='confirming';this.sim.next([this.sim.originate(this.packet('wa-delivered',a.recipientDevice,'whatsapp',{messageId:a.id}))]);
      }
    }
    check(r){
      const outgoing=this.outgoing(r.id),device=!outgoing?.accepted||r.delivered?r.senderDevice:r.recipientDevice,purpose=!outgoing?.accepted?'accepted':r.delivered?'status':'delivery';
      if(!this.net.canReach(device,'whatsapp'))return this.wait(r,'Zařízení není dostupné. Zpráva zůstává uložená na serveru.');
      this.state.active.phase='checking';this.sim.next([this.sim.originate(this.packet('wa-check',device,'whatsapp',{messageId:r.id,purpose}))]);
    }
    notify(r){
      if(!this.net.canReach('whatsapp',r.senderDevice))return this.wait(r,'Příjemce zprávu získal; potvrzení čeká na připojení odesílatele.');
      this.state.active.phase='confirming';this.sim.next([this.sim.originate(this.packet('wa-status','whatsapp',r.senderDevice,{messageId:r.id,delivered:true},{dst:r.senderPeer.ip,dport:r.senderPeer.port}))]);
    }
    receive(p,e){
      const a=this.state.active;if(!a||p.payload.messageId!==a.id)return this.sim.failure('Paket nepatří k tomuto přenosu WhatsApp.',p,p.destination);
      if(['wa-message','wa-delivery'].includes(p.kind)){
        let stream;try{stream=this.#stream?.receive(p.seq,p.payload.bytes);if(!stream)throw new Error('Chybí přijímací proud WhatsApp.');}catch(error){return this.sim.failure(error.message,p,p.destination);}
        if(p.kind==='wa-message')this.state.server.receiving=stream.received;
        if(stream.contiguous!==p.payload.totalBytes)return;
        e.stepBoundary=true;
        const bytes=stream.bytes.slice();this.#stream=null;
        if(p.kind==='wa-message'){
          const info=a.encrypted?null:{contentType:p.payload.contentType,name:p.payload.name,size:p.payload.size};
          const r={...this.routing(a),bytes,info,delivered:false,notified:false,senderPeer:{ip:p.src,port:p.sport}};
          this.state.server.messages.push(r);a.phase='accepted';
          this.sim.next([this.sim.originate(this.sim.replyPacket('wa-accepted',p,{messageId:a.id,accepted:true}))]);
          e.description=a.encrypted?'Server uchoval šifrované bajty. Nemá klíč a zprávu nemůže přečíst.':'Server uchoval čitelný obsah zprávy.';
        }else{
          const r=this.record();a.phase=a.encrypted?'decrypting':'receiving';
          if(a.encrypted)this.asyncTask(()=>this.#cipher.open(a.recipientDevice,r,bytes),'wa-show',a.recipientDevice);
          else{this.#result={type:r.info.contentType,name:r.info.name,size:r.info.size,bytes};this.sim.next([{kind:'wa-show',node:a.recipientDevice,title:'Zařízení složilo celou zprávu',description:'Obsah dorazil a může se zobrazit v chatu.'}]);}
        }
      }else if(p.kind==='wa-accepted'){
        const own=this.outgoing();Object.assign(own,{accepted:true,status:'sent'});this.check(this.record());
      }else if(p.kind==='wa-check'){
        const r=this.record();if(!r)return this.sim.failure('Na serveru není požadovaná zpráva.',p,'whatsapp');
        if(p.payload.purpose==='accepted'||p.payload.purpose==='status'){
          if(p.source!==r.senderDevice)return this.sim.failure('Tento klient není odesílatelem zprávy.',p,'whatsapp');
          r.senderPeer={ip:p.src,port:p.sport};this.sim.next([this.sim.originate(this.sim.replyPacket(p.payload.purpose==='accepted'?'wa-accepted':'wa-status',p,{messageId:r.id,accepted:true,delivered:r.delivered}))]);
        }else{
          if(p.source!==r.recipientDevice||owner(p.source)!==r.to)return this.sim.failure('Tento klient není příjemcem zprávy.',p,'whatsapp');
          a.phase='delivery';this.packetize('wa-delivery','whatsapp',r.recipientDevice,r.bytes,r.info||{},{dst:p.src,dport:p.sport});
          e.description=r.encrypted?'WhatsApp předává stejný šifrovaný obsah bez dešifrování.':'WhatsApp předává uloženou zprávu příjemci.';
        }
      }else if(p.kind==='wa-delivered'){
        const r=this.record();if(p.source!==r.recipientDevice)return this.sim.failure('Potvrzení přišlo od nesprávného zařízení.',p,'whatsapp');
        r.delivered=true;this.notify(r);
      }else if(p.kind==='wa-status'){
        const r=this.record();if(!r.delivered||!p.payload.delivered)return this.sim.failure('Server nepotvrdil doručení zprávy.',p,p.destination);
        Object.assign(this.outgoing(),{accepted:true,status:'delivered'});r.notified=true;a.phase='done';a.error='';
        this.sim.finish('Zpráva WhatsApp byla doručena',a.encrypted?'Obsah se dešifroval až v zařízení příjemce. Server předával pouze šifrované bajty.':'Zpráva dorazila do zařízení příjemce.',a.recipientDevice);
      }
    }
    wait(r,reason){this.state.active={...this.routing(r),phase:'queued',error:reason};return this.sim.wait('Zpráva čeká na WhatsAppu',reason,'whatsapp');}
    failure(reason){
      this.cancelCrypto();this.#stream=null;const r=this.record(),outgoing=this.outgoing();if(this.state.active)this.state.active.error=reason;
      if(r)return this.wait(r,reason);
      if(outgoing)outgoing.status='failed';if(this.state.active)this.state.active.phase='failed';return null;
    }
    resumePending(){
      if(this.sim.status==='running'||!this.net.featureEnabled('whatsapp'))return false;
      const r=this.state.server.messages.find(r=>!r.notified&&this.net.canReach(r.delivered||!this.outgoing(r.id)?.accepted?r.senderDevice:r.recipientDevice,'whatsapp'));
      return r?this.sim.start('whatsapp',{device:r.senderDevice,resumeId:r.id}):false;
    }
    resetClient(device){const hidden=this.state.clients[device]?.hidden;if(hidden)for(const m of this.state.accounts[owner(device)].messages)hidden.add(m.id);}
  }
  Object.assign(globalThis.InternetLab,{WhatsAppScenario,EndpointCipher,whatsappOwner:owner,whatsappPort:port});
})();
