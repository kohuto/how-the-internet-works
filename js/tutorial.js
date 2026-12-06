/* Optional guidance around real application actions; no separate simulated network. */
(() => {
  'use strict';
  const {esc}=globalThis.InternetLab;
  const transferSteps=new Set(['controls','packet','packet-detail','finish-transfer','waiting']);
  class TutorialState {
    constructor(){this.step='idle';this.run=null;this.error='';}
    go(step){this.step=step;return step;}
    start(){this.run=null;this.error='';this.go('welcome');}
    end(){this.go('idle');this.run=null;}
    observe(s){
      if(this.run!==null&&transferSteps.has(this.step)&&(s.run!==this.run||['failed','cancelled','waiting'].includes(s.status))){this.error=s.run!==this.run?'Začal jiný přenos. Můžeš v něm pokračovat samostatně nebo si první pokus zopakovat.':s.error||'Přenos se nedokončil. Zkontroluj připojení a dostupnost serveru.';return this.go('error');}
      if(this.step==='settings'&&s.settingsOpen)return this.go('settings-open');
      if(this.step==='settings-open'&&!s.settingsOpen)return this.go('laptop');
      if(this.step==='laptop'&&s.monitorOpen&&s.device==='laptop')return this.go('browser');
      if(['browser','library'].includes(this.step)&&(!s.monitorOpen||s.device!=='laptop'))return this.go('laptop');
      if(this.step==='library'&&s.app!=='web')return this.go('browser');
      if(this.step==='browser'&&s.monitorOpen&&s.device==='laptop'&&s.app==='web')return this.go('library');
      if(this.step==='library'&&s.status==='running'&&s.isLibrary){this.run=s.run;return this.go('controls');}
      if(['controls','packet'].includes(this.step)&&s.packetOpen)return this.go('packet-detail');
      if(this.step==='packet-detail'&&!s.packetOpen)return this.go('finish-transfer');
      if(this.step==='finish-transfer'&&s.playing)return this.go('waiting');
      if(transferSteps.has(this.step)&&s.status==='success'&&s.monitorOpen&&s.device==='laptop'&&s.libraryReady)return this.go('result');
      return this.step;
    }
    stepped(){if(this.step==='controls')this.go('packet');}
  }
  const screens={
    welcome:{text:'Průvodce ti ukáže, jak s aplikací pracovat.',action:'Seznámit se s aplikací',modal:true},
    map:{title:'Ovládání mapy',text:'Mapu můžeš posouvat tažením volné plochy a přibližovat kolečkem nebo tlačítky + a −.',action:'Další',target:'.map-zoom-controls',back:'welcome'},
    settings:{title:'Otevři Nastavení',text:'Klikni na ozubené kolečko a prohlédni si nabídku nastavení.',target:'#open-settings',back:'map'},
    'settings-open':{title:'Prohlédni si Nastavení',text:'Prohlédni si volby v kategoriích Základní, Rozšiřující a Pokročilé. Potom okno zavři křížkem.',target:'#settings-dialog [data-settings-action="close"]'},
    laptop:{title:'Otevři svůj počítač',text:'Klikni na zvýrazněný notebook. Zobrazí se jeho obrazovka s aplikacemi.',target:'#nodes-layer [data-id="laptop"]'},
    browser:{title:'Spusť Prohlížeč',text:'Na ploše počítače klikni na Prohlížeč.',target:'#monitor-content [data-computer-app="web"]'},
    library:{title:'Načti stránku knihovny',text:'Klikni na záložku Knihovna.',target:'#monitor-content .browser-bookmarks [data-browser-url*="knihovna.test"]'},
    controls:{title:'Ovládání přenosu',text:'Přenos je pozastavený a počítač najdeš v kartičce vlevo dole. Klikni na Krok; tlačítko Vysvětlení zobrazí podrobnosti aktuálního kroku.',target:'#step'},
    packet:{title:'Otevři paket',text:'Kliknutím na zvýrazněný paket otevři jeho detail.',target:'#packet-layer [data-map-kind="packet"]'},
    'packet-detail':{title:'Detail paketu',text:'Až si prohlédneš detail paketu, zavři okno křížkem.',target:'#device-content [data-action="close-device"]'},
    'finish-transfer':{title:'Dokonči přenos',text:'Klikni na Pokračovat a nech přenos doběhnout.',target:'#play'},
    waiting:{title:'Dokončování přenosu',text:'Počkej na dokončení přenosu. Obrazovka počítače se znovu otevře automaticky.',target:'#network-map'},
    result:{title:'Průvodce je hotový',text:'Teď můžeš aplikaci prozkoumávat samostatně. Další možnosti i opětovné spuštění průvodce najdeš v Nastavení.',action:'Pokračovat samostatně',target:'#monitor-content .browser-library-home'},
    error:{title:'Tady se pokus zastavil',action:'Zkusit znovu',modal:true}
  };
  function tutorialProgress(step){
    const index={map:1,settings:2,'settings-open':2,laptop:3,browser:4,library:5,controls:6,packet:7,'packet-detail':7,'finish-transfer':8,waiting:8,result:8}[step];
    return index?`Krok ${index} z 8`:'Průvodce';
  }
  class TutorialPanel {
    constructor(actions){
      this.actions=actions;this.state=new TutorialState();this.lastStep='idle';this.syncing=false;this.priming=false;this.positionFrame=null;
      this.modal=document.createElement('dialog');this.modal.className='tutorial-modal';this.modal.setAttribute('aria-label','Úvodní průvodce');
      this.root=document.createElement('section');this.root.id='tutorial-root';this.root.className='tutorial-root';this.root.hidden=true;
      this.ring=document.createElement('div');this.ring.className='tutorial-highlight';this.ring.hidden=true;this.ring.setAttribute('aria-hidden','true');
      document.body.append(this.modal,this.ring,this.root);
      this.root.addEventListener('click',e=>{const action=e.target.closest('[data-tutorial-action]')?.dataset.tutorialAction;if(action)this.act(action);});
      this.modal.addEventListener('cancel',e=>{e.preventDefault();this.end();});
      document.addEventListener('keydown',e=>this.keyboard(e),true);
      document.addEventListener('click',e=>{if(this.state.step==='controls'&&e.target.closest('#step')){this.state.stepped();this.sync();}},{capture:false});
      window.addEventListener('resize',()=>this.position());document.addEventListener('scroll',()=>this.position(),true);
      this.resizeObserver=new ResizeObserver(()=>this.position());this.resizeObserver.observe(this.root);
    }
    boot(){this.start();}
    start(){if(this.state.step!=='idle')this.end();this.previousFocus=document.activeElement;this.actions.begin();this.state.start();this.sync();}
    end(){
      if(this.state.step==='idle')return;
      if(this.positionFrame!==null){cancelAnimationFrame(this.positionFrame);this.positionFrame=null;}
      this.state.end();this.root.hidden=true;this.ring.hidden=true;document.body.append(this.root);this.modal.close();this.lastStep='idle';document.body.classList.remove('tutorial-guiding','tutorial-running');document.documentElement.style.removeProperty('--tutorial-height');this.actions.end();
      const target=document.querySelector('#settings-dialog[open] [data-settings-action="close"]')||(this.previousFocus?.isConnected&&this.previousFocus.getClientRects().length?this.previousFocus:document.querySelector('#open-settings'));target?.focus({preventScroll:true});
    }
    go(step){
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
        if(screen.back)this.go(screen.back);return;
      }
      if(action!=='next'||!screen.action)return;
      if(step==='welcome')this.go('map');
      else if(step==='map')this.go('settings');
      else if(step==='error')this.practice();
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
        const previous=this.state.step;this.state.observe(this.actions.snapshot());
        if(previous==='settings-open'&&this.state.step==='laptop'){
          const error=this.actions.prepare();if(error){this.state.error=error;this.state.go('error');}
        }
        const step=this.state.step,screen=screens[step],changed=this.lastStep!==step;
        if(changed){
          this.lastStep=step;
          const label=step==='welcome'?'Přeskočit':'Ukončit průvodce';
          const welcome=step==='welcome';
          const accessibleName=screen.title||'Úvodní průvodce';this.modal.setAttribute('aria-label',accessibleName);
          this.root.innerHTML=`<div class="tutorial-card${welcome?' tutorial-welcome':''}" role="${screen.modal?'document':'dialog'}" aria-label="${esc(accessibleName)}" aria-describedby="tutorial-description"><header>${welcome?'':`<span class="tutorial-progress">${tutorialProgress(step)}</span>`}<button type="button" class="tutorial-close" data-tutorial-action="end" aria-label="Zavřít průvodce">×</button></header><p id="tutorial-description" tabindex="-1">${esc(step==='error'?this.state.error:screen.text)}</p><footer>${screen.back?'<button type="button" class="tutorial-back" data-tutorial-action="back">Zpět</button>':''}<button type="button" class="tutorial-skip" data-tutorial-action="end">${label}</button>${screen.action?`<button type="button" class="primary-button" data-tutorial-action="next">${screen.action}</button>`:''}</footer></div>`;
        }
        const settings=this.actions.snapshot().settingsOpen;let opened=false;
        if(settings){
          this.modal.close();document.querySelector('#settings-dialog').append(this.root);
        }else if(screen.modal){
          this.modal.append(this.root);if(!this.modal.open){this.modal.showModal();opened=true;}
        }else{
          document.body.append(this.root);this.modal.close();
        }
        this.root.querySelector('.tutorial-card').setAttribute('role',screen.modal?'document':'dialog');
        this.root.hidden=false;this.position();
        if(changed||opened){this.root.querySelector(this.state.step==='welcome'?'[data-tutorial-action="next"]':'#tutorial-description').focus({preventScroll:true});requestAnimationFrame(()=>this.position());}
      }finally{this.syncing=false;}
    }
    position(){
      if(this.positionFrame!==null){cancelAnimationFrame(this.positionFrame);this.positionFrame=null;}
      const screen=screens[this.state.step];if(!screen||this.root.hidden)return;
      document.body.classList.add('tutorial-guiding');document.body.classList.toggle('tutorial-running',transferSteps.has(this.state.step));
      const height=`${this.root.offsetHeight}px`;if(document.documentElement.style.getPropertyValue('--tutorial-height')!==height)document.documentElement.style.setProperty('--tutorial-height',height);
      this.root.style.removeProperty('left');this.root.style.removeProperty('top');
      this.ring.hidden=!!screen.modal||this.state.step==='waiting'||this.state.step==='settings-open';
      if(screen.modal||this.state.step==='settings-open')return;
      const target=document.querySelector(screen.target),rect=target?.getBoundingClientRect();
      if(!rect||!rect.width||!rect.height){this.ring.hidden=true;return;}
      const left=Math.max(5,rect.left-6),top=Math.max(5,rect.top-6),right=Math.min(innerWidth-5,rect.right+6),bottom=Math.min(innerHeight-5,rect.bottom+6);
      Object.assign(this.ring.style,{left:`${left}px`,top:`${top}px`,width:`${Math.max(0,right-left)}px`,height:`${Math.max(0,bottom-top)}px`});
      // Packet markers move after render; follow their displayed position until the animation settles.
      if(target.getAnimations().some(animation=>animation.playState==='running'))this.positionFrame=requestAnimationFrame(()=>this.position());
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
  Object.assign(globalThis.InternetLab,{TutorialState,TutorialPanel,tutorialProgress});
})();
