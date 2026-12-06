/* Optional guidance around real application actions; no separate simulated network. */
(() => {
  'use strict';
  const {esc}=globalThis.InternetLab;
  const TUTORIAL_PREFERENCE='internet-lab:hide-tutorial';
  const transferSteps=new Set(['controls','packet','packet-detail','finish-transfer','waiting']);
  class TutorialState {
    constructor(){this.step='idle';this.run=null;this.error='';}
    go(step){this.step=step;return step;}
    start(){this.run=null;this.error='';this.go('welcome');}
    end(){this.go('idle');this.run=null;}
    observe(s){
      if(this.run!==null&&transferSteps.has(this.step)&&(s.run!==this.run||['failed','cancelled','waiting'].includes(s.status))){this.error=s.run!==this.run?'Začal jiný přenos. Můžeš v něm pokračovat samostatně nebo si první pokus zopakovat.':s.error||'Přenos se nedokončil. Zkontroluj připojení a dostupnost serveru.';return this.go('error');}
      if(this.step==='settings'&&s.settingsOpen)return this.go('settings-open');
      if(this.step==='settings-open'&&!s.settingsOpen)return this.go('offer');
      if(this.step==='laptop'&&s.monitorOpen&&s.device==='laptop')return this.go('browser');
      if(['browser','library'].includes(this.step)&&(!s.monitorOpen||s.device!=='laptop'))return this.go('laptop');
      if(this.step==='library'&&s.app!=='web')return this.go('browser');
      if(this.step==='browser'&&s.monitorOpen&&s.device==='laptop'&&s.app==='web')return this.go('library');
      if(this.step==='library'&&s.status==='running'&&s.isLibrary){this.run=s.run;return this.go('controls');}
      if(['controls','packet'].includes(this.step)&&s.packetOpen)return this.go('packet-detail');
      if(this.step==='packet-detail'&&!s.packetOpen)return this.go('finish-transfer');
      if(transferSteps.has(this.step)&&s.status==='success'&&s.monitorOpen&&s.device==='laptop'&&s.libraryReady)return this.go('result');
      return this.step;
    }
    stepped(){if(this.step==='controls')this.go('packet');}
  }
  const screens={
    welcome:{title:'Poprvé v Síti pod lupou?',text:'Poznej mapu a nastavení aplikace. Potom si můžeš vyzkoušet první přenos — otevření stránky knihovny.',action:'Seznámit se s aplikací',center:true},
    map:{title:'Tady probíhají tvoje pokusy',text:'Mapa ukazuje zařízení a jejich propojení. Volnou plochu můžeš táhnout a mapu přibližovat kolečkem nebo tlačítky + a −.',action:'Další: Nastavení',target:'#network-map',back:'welcome'},
    settings:{title:'Nejdřív se podívej do Nastavení',text:'Ozubeným kolečkem zapínáš další zařízení, služby a podrobnosti. Otevři ho a prohlédni si nabídku.',action:'Otevřít nastavení',target:'#open-settings',back:'map'},
    'settings-open':{title:'Vyber si, co chceš zkoumat',text:'Volby jsou rozdělené na Základní, Rozšiřující a Pokročilé. Pro první pokus stačí základní sestava. Teď nemusíš nic měnit.',action:'Pokračovat',back:'settings'},
    offer:{title:'Chceš si vyzkoušet první přenos?',text:'Společně otevřeme počítač, načteme stránku knihovny a podíváme se, jak data putují sítí.',action:'Vyzkoušet první přenos',center:true,back:'settings'},
    laptop:{title:'Otevři svůj počítač',text:'Klikni na zvýrazněný notebook. Zobrazí se jeho obrazovka s aplikacemi.',action:'Otevřít notebook',target:'#nodes-layer [data-id="laptop"]',back:'offer'},
    browser:{title:'Spusť Prohlížeč',text:'Na ploše počítače otevři Prohlížeč. V něm si vybereš stránku, kterou chceš načíst.',action:'Otevřít Prohlížeč',target:'#monitor-content [data-computer-app="web"]',back:'laptop'},
    library:{title:'Načti stránku knihovny',text:'Klikni na záložku Knihovna. Počítač pošle požadavek na server a ty uvidíš jeho cestu v mapě.',action:'Otevřít Knihovnu',target:'#monitor-content .browser-bookmarks [data-browser-url*="knihovna.test"]',back:'browser'},
    controls:{title:'Sleduj cestu dat',text:'Počítač se zmenšil do kartičky vlevo dole. První přenos jsme pozastavili. Tlačítko Krok posune dění; Vysvětlení popíše aktuální krok.',action:'Vyzkoušet Krok',target:'.transport-playback'},
    packet:{title:'Prozkoumej paket',text:'Paket je část přenášených dat. Klikni na zvýrazněný paket a podívej se, odkud a kam putuje a co přenáší.',action:'Otevřít paket',target:'#packet-layer [data-map-kind="packet"]'},
    'packet-detail':{title:'Odkud, kam a s jakými daty',text:'Hlavička ukazuje zdroj a cíl. V části Data najdeš přenášený obsah. Během prohlížení paketu je přenos zastavený.',action:'Zavřít paket',target:'#packet-title'},
    'finish-transfer':{title:'Nech odpověď dorazit',text:'Tlačítkem Pokračovat znovu rozběhneš přenos. Server přijme požadavek a pošle stránku zpět do počítače.',action:'Pokračovat v přenosu',target:'#play'},
    waiting:{title:'Data putují sítí',text:'Sleduj cestu požadavku a odpovědi. Po doručení se vrátíš k obrazovce počítače.',target:'#network-map'},
    result:{title:'Tvůj první přenos je hotový',text:'Počítač požádal server o stránku. Server poslal odpověď a prohlížeč ji po doručení vykreslil. Další možnosti i tohoto průvodce najdeš v Nastavení.',action:'Pokračovat samostatně',target:'#monitor-content .browser-library-home'},
    error:{title:'Tady se pokus zastavil',action:'Zkusit první přenos znovu',center:true}
  };
  function tutorialProgress(step){
    if(['map','settings','settings-open','offer'].includes(step))return `Seznámení · krok ${step==='map'?1:step==='offer'?3:2} ze 3`;
    const index={laptop:1,browser:2,library:2,controls:3,packet:4,'packet-detail':4,'finish-transfer':5,waiting:5,result:5}[step];
    return index?`První přenos · krok ${index} z 5`:'Síť pod lupou · průvodce';
  }
  class TutorialPanel {
    constructor(actions){
      this.actions=actions;this.state=new TutorialState();this.lastStep='idle';this.syncing=false;this.priming=false;
      this.modal=document.createElement('dialog');this.modal.className='tutorial-modal';this.modal.setAttribute('aria-labelledby','tutorial-title');
      this.root=document.createElement('section');this.root.id='tutorial-root';this.root.className='tutorial-root';this.root.hidden=true;
      this.ring=document.createElement('div');this.ring.className='tutorial-highlight';this.ring.hidden=true;this.ring.setAttribute('aria-hidden','true');
      document.body.append(this.modal,this.ring,this.root);
      this.root.addEventListener('click',e=>{const action=e.target.closest('[data-tutorial-action]')?.dataset.tutorialAction;if(action)this.act(action);});
      this.root.addEventListener('change',e=>{if(e.target.id==='tutorial-hide-next')this.remember(e.target.checked);});
      this.modal.addEventListener('cancel',e=>{e.preventDefault();this.end();});
      document.addEventListener('keydown',e=>this.keyboard(e),true);
      document.addEventListener('click',e=>{if(this.state.step==='controls'&&e.target.closest('#step')){this.state.stepped();this.sync();}},{capture:false});
      window.addEventListener('resize',()=>this.position());document.addEventListener('scroll',()=>this.position(),true);
    }
    hiddenNext(){try{return localStorage.getItem(TUTORIAL_PREFERENCE)==='1';}catch{return false;}}
    remember(value){try{if(value)localStorage.setItem(TUTORIAL_PREFERENCE,'1');else localStorage.removeItem(TUTORIAL_PREFERENCE);}catch{/* Guidance also works without persistent storage. */}}
    boot(){if(!this.hiddenNext())this.start();}
    start(){if(this.state.step!=='idle')this.end();this.previousFocus=document.activeElement;this.actions.begin();this.state.start();this.sync();}
    end(){
      if(this.state.step==='idle')return;
      this.state.end();this.root.hidden=true;this.ring.hidden=true;document.body.append(this.root);this.modal.close();this.lastStep='idle';this.actions.end();
      const target=document.querySelector('#settings-dialog[open] [data-settings-action="close"]')||(this.previousFocus?.isConnected&&this.previousFocus.getClientRects().length?this.previousFocus:document.querySelector('#open-settings'));target?.focus({preventScroll:true});
    }
    go(step){
      // Leave native settings before showing a modal card or pointing at the map.
      if(this.actions.snapshot().settingsOpen&&step!=='settings-open')this.actions.closeSettings();
      this.state.go(step);this.sync();
    }
    practice(){
      this.priming=true;this.modal.close();const error=this.actions.prepare();this.priming=false;
      this.state.run=null;this.state.error=error||'';this.go(error?'error':'laptop');
    }
    act(action){
      if(action==='end'){this.end();return;}
      const step=this.state.step,screen=screens[step];
      if(action==='back'){
        const previous=screen.back;
        if(previous==='laptop')this.actions.revealMap();
        if(previous==='browser')this.actions.openDesktop();
        this.go(previous);return;
      }
      if(action!=='next')return;
      if(step==='welcome')this.go('map');
      else if(step==='map')this.go('settings');
      else if(step==='settings')this.actions.openSettings();
      else if(step==='settings-open')this.go('offer');
      else if(step==='offer'||step==='error')this.practice();
      else if(step==='laptop')this.actions.openLaptop();
      else if(step==='browser')this.actions.openBrowser();
      else if(step==='library')this.actions.openLibrary();
      else if(step==='controls'){this.actions.step();this.state.stepped();this.sync();}
      else if(step==='packet')this.actions.openPacket();
      else if(step==='packet-detail')this.actions.closePacket();
      else if(step==='finish-transfer'){this.go('waiting');this.actions.resume();}
      else if(step==='result')this.end();
      this.sync();
    }
    afterStart(){
      if(this.state.step!=='controls')return;
      this.priming=true;this.actions.prime();this.priming=false;this.sync();
    }
    sync(){
      if(this.syncing||this.priming||this.state.step==='idle')return;
      this.syncing=true;
      try{
        this.state.observe(this.actions.snapshot());
        const step=this.state.step,screen=screens[step],changed=this.lastStep!==step;
        if(changed){
          this.lastStep=step;
          const label=step==='welcome'?'Přeskočit':step==='offer'?'Pokračovat samostatně':'Ukončit průvodce';
          this.root.innerHTML=`<div class="tutorial-card" role="${screen.center?'document':'dialog'}" aria-labelledby="tutorial-title" aria-describedby="tutorial-description"><header><span class="tutorial-progress">${tutorialProgress(step)}</span><button type="button" class="tutorial-close" data-tutorial-action="end" aria-label="Zavřít průvodce">×</button></header><h2 id="tutorial-title" tabindex="-1">${esc(screen.title)}</h2><p id="tutorial-description">${esc(step==='error'?this.state.error:screen.text)}</p>${step==='welcome'?`<label class="tutorial-preference"><input type="checkbox" id="tutorial-hide-next" ${this.hiddenNext()?'checked':''}> Příště nezobrazovat</label>`:''}<footer>${screen.back?'<button type="button" class="tutorial-back" data-tutorial-action="back">Zpět</button>':''}<button type="button" class="tutorial-skip" data-tutorial-action="end">${label}</button>${screen.action?`<button type="button" class="primary-button" data-tutorial-action="next">${screen.action}</button>`:''}</footer></div>`;
        }
        const settings=this.actions.snapshot().settingsOpen;
        if(settings){
          this.modal.close();const form=document.querySelector('#settings-dialog form');form.querySelector('.settings-header').after(this.root);this.root.classList.add('tutorial-inline');
        }else if(step==='packet-detail'&&document.querySelector('#device-content .device-window-bar')){
          this.modal.close();document.querySelector('#device-content .device-window-bar').after(this.root);this.root.classList.add('tutorial-inline');
        }else if(screen.center){
          this.root.classList.remove('tutorial-inline');this.modal.append(this.root);if(!this.modal.open)this.modal.showModal();
        }else{
          document.body.append(this.root);this.modal.close();this.root.classList.remove('tutorial-inline');
        }
        this.root.querySelector('.tutorial-card').setAttribute('role',screen.center?'document':this.root.classList.contains('tutorial-inline')?'region':'dialog');
        this.root.hidden=false;this.position();
        if(changed){this.root.querySelector('#tutorial-title').focus({preventScroll:true});requestAnimationFrame(()=>this.position());}
      }finally{this.syncing=false;}
    }
    position(){
      const screen=screens[this.state.step];if(!screen||this.root.hidden)return;
      this.ring.hidden=!!screen.center||this.root.classList.contains('tutorial-inline')||this.state.step==='waiting';
      if(screen.center||this.root.classList.contains('tutorial-inline'))return;
      const target=document.querySelector(screen.target),rect=target?.getBoundingClientRect();
      if(!rect||!rect.width||!rect.height){this.ring.hidden=true;return;}
      const left=Math.max(5,rect.left-6),top=Math.max(5,rect.top-6),right=Math.min(innerWidth-5,rect.right+6),bottom=Math.min(innerHeight-5,rect.bottom+6);
      Object.assign(this.ring.style,{left:`${left}px`,top:`${top}px`,width:`${Math.max(0,right-left)}px`,height:`${Math.max(0,bottom-top)}px`});
      const width=this.root.offsetWidth,height=this.root.offsetHeight,pad=12;
      const candidates=[[innerWidth-width-pad,innerHeight-height-pad],[pad,innerHeight-height-pad],[innerWidth-width-pad,pad],[pad,pad]];
      const protectedRects=[...document.querySelectorAll('#transfer-card:not([hidden]),.transport-buttons:not([hidden])')].map(el=>el.getBoundingClientRect());
      const area=([x,y],r)=>Math.max(0,Math.min(x+width,r.right)-Math.max(x,r.left))*Math.max(0,Math.min(y+height,r.bottom)-Math.max(y,r.top));
      const overlap=point=>area(point,{left,top,right,bottom})*10+protectedRects.reduce((sum,r)=>sum+area(point,r),0);
      const [x,y]=candidates.sort((a,b)=>overlap(a)-overlap(b))[0];Object.assign(this.root.style,{left:`${Math.max(pad,x)}px`,top:`${Math.max(pad,y)}px`});
    }
    keyboard(e){
      if(this.state.step==='idle')return;
      if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();this.end();return;}
      if(e.key!=='Tab'||this.modal.open)return;
      const context=document.querySelector('#settings-dialog[open]')||document.querySelector('#device-overlay:not([hidden])')||document.querySelector('#monitor-overlay:not([hidden])');
      const target=document.querySelector(screens[this.state.step]?.target||'#open-settings');
      const roots=[this.root,...(context?[context]:[]),...(target?[target]:[])];
      const items=[...new Set(roots.flatMap(root=>[...(root.matches('button,[tabindex="0"]')?[root]:[]),...root.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled),[tabindex="0"]')]))].filter(el=>el.getClientRects().length&&!el.closest('[inert]'));
      if(!items.length)return;e.preventDefault();e.stopImmediatePropagation();const index=items.indexOf(document.activeElement);items[index<0?(e.shiftKey?items.length-1:0):(index+(e.shiftKey?-1:1)+items.length)%items.length].focus({preventScroll:true});
    }
  }
  Object.assign(globalThis.InternetLab,{TutorialState,TutorialPanel,TUTORIAL_PREFERENCE,tutorialProgress});
})();
