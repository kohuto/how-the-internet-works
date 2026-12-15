/* Presentation lifecycle only; packet creation and model stepping stay in Simulation. */
(() => {
  'use strict';
  class TransferJourney {
    constructor({onMinimize=()=>{},onRestore=()=>{},onClear=()=>{},setTimer=(fn,ms)=>setTimeout(fn,ms),clearTimer=id=>clearTimeout(id),departure=500,arrival=700}={}) {
      Object.assign(this,{onMinimize,onRestore,onClear,setTimer,clearTimer,departure,arrival});
      this.current=null;this.departTimer=null;this.returnTimer=null;
    }
    begin(sim,info) {
      this.clear();const context=this.current={...info,run:sim.run,phase:'departing'};
      this.departTimer=this.setTimer(()=>{this.departTimer=null;if(this.current===context)this.minimize();},this.departure);
      return context;
    }
    minimize() {
      if(!this.current)return;
      this.clearTimer(this.departTimer);this.departTimer=null;this.current.phase='map';this.onMinimize(this.current);
    }
    expand() {
      if(!this.current)return;
      this.clearTimer(this.departTimer);this.departTimer=null;this.current.phase='expanded';return this.current;
    }
    browse() {
      if(!this.current)return;
      this.clearTimer(this.departTimer);this.departTimer=null;this.current.phase='map';
    }
    observe(sim,{blocked=false,sourceOn=true}={}) {
      const context=this.current;if(!context)return;
      if(sim.run!==context.run||!sourceOn||sim.status==='cancelled'){this.clear();return;}
      const result=sim.replicaResult||{status:sim.status,current:sim.current};
      if(result.status==='running'){this.clearTimer(this.returnTimer);this.returnTimer=null;return;}
      if(blocked){this.clearTimer(this.returnTimer);this.returnTimer=null;return;}
      if(this.returnTimer!==null)return;
      this.returnTimer=this.setTimer(()=>{
        this.returnTimer=null;if(this.current!==context)return;
        this.clear();this.onRestore(context,result);
      },this.arrival);
    }
    clear() {
      this.clearTimer(this.departTimer);this.clearTimer(this.returnTimer);this.departTimer=null;this.returnTimer=null;
      const previous=this.current;this.current=null;if(previous)this.onClear(previous);
    }
  }
  // Timed feedback is presentation only: it never changes the model or retransmits packets.
  class TransferFailureFeedback {
    constructor({onChange=()=>{},setTimer=(fn,ms)=>setTimeout(fn,ms),clearTimer=id=>clearTimeout(id),now=()=>performance.now(),loss=600,wait=700}={}) {
      Object.assign(this,{onChange,setTimer,clearTimer,now,loss,wait});this.state=null;this.timer=null;this.deadline=0;this.remaining=0;
    }
    clear() {this.clearTimer(this.timer);this.timer=null;this.state=null;this.remaining=0;}
    observe(sim,{blocked=false}={}) {
      const result=sim.replicaResult||sim,web=sim.action?.type==='web'&&result.status==='failed'&&sim.browser().state==='error';
      const event=web?result.current:sim.current,packet=event?.packet?.state==='lost'?event.packet:null;
      if(sim.status==='cancelled'||(!web&&!packet)){this.clear();return;}
      const old=this.state;
      if(!old||old.sim!==sim||old.run!==sim.run||old.event!==event||old.web!==web) {
        this.clear();this.state={sim,run:sim.run,event,packet,web,device:sim.clientId(),phase:packet?'loss':'waiting'};
        this.remaining=packet?this.loss:this.wait;
      }
      if(blocked){
        if(this.timer!==null){this.remaining=Math.max(0,this.deadline-this.now());this.clearTimer(this.timer);this.timer=null;}
        return;
      }
      if(this.timer!==null||this.state.phase==='ready')return;
      const state=this.state;
      this.deadline=this.now()+this.remaining;
      this.timer=this.setTimer(()=>{
        if(this.state!==state)return;
        this.timer=null;state.phase=state.phase==='loss'&&state.web?'waiting':'ready';this.remaining=this.wait;
        this.observe(sim);
        this.onChange();
      },this.remaining);
    }
    get browserWait(){const s=this.state;return s?.web&&s.phase!=='ready'?{run:s.run,device:s.device}:null;}
    mapEvent(event) {const s=this.state;return s?.packet&&s.phase!=='loss'&&event?.packet===s.packet?{...event,packet:null}:event;}
  }
  function transferCaption(sim) {
    const a=sim.action||{},p=a.payload||{};
    if(a.type==='arcade-demo')return 'Hra odesílá ukázkový záznam';
    if(a.type==='web'&&p.address?.includes('/stahnout/'))return 'Stahuji hru';
    if(a.type==='web')return p.authOp?'Ověřuji přihlášení':p.privacyOp?'Načítám údaje ze serveru':p.method==='POST'?'Odesílám formulář':sim.webHost?.()==='youtube.test'?'Načítám YouTube':'Načítám webovou stránku';
    if(a.type==='cloud')return ({upload:'Nahrávám soubor',download:'Stahuji soubor',permissions:'Ukládám sdílení',list:'Načítám soubory z cloudu'})[p.request?.op]||'Pracuji s cloudem';
    if(a.type==='whatsapp')return p.messageType==='image'?'WhatsApp · posílám obrázek':p.messageType==='video'?'WhatsApp · posílám video':'WhatsApp · posílám zprávu';
    if(a.type==='message')return ['read','connect-read'].includes(sim.phase)?'Posílám potvrzení přečtení':p.messageType==='image'?'Posílám obrázek':p.messageType==='video'?'Posílám video':'Posílám zprávu';
    return ({print:'Posílám dokument do tiskárny',chatbot:'Čekám na odpověď chatbota','mail-send':'Posílám e-mail','phish-send':'Posílám e-mail','mail-check':'Načítám poštu','phish-results':'Načítám záznamy serveru',replicate:'Kopíruji data mezi servery'})[a.type]||'Přenos v síti';
  }
  Object.assign(globalThis.InternetLab,{TransferJourney,TransferFailureFeedback,transferCaption});
})();
