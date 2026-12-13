(() => {
  'use strict';
  const lab=globalThis.InternetLab;
  const {esc,ARCADE_GAMES,ARCADE_HOST,ARCADE_DOCUMENTS,ARCADE_DEMO_ACCOUNT}=lab;
  const button=(action,label,disabled=false)=>
    `<button type="button" class="secondary-button" data-arcade-action="${action}" ${disabled?'disabled':''}>${label}</button>`;
  const tiles=rows=>rows.flat().map(tile=>`<i class="${tile}" aria-hidden="true"></i>`).join('');
  const coverTiles={
    blocks:[
      '      333',
      '  111  3 ',
      '   1     ',
      '  16  2  ',
      '444662255'
    ].map(row=>Array.from(row,tone=>tone===' '?'':'tone-'+tone)),
    maze:[
      ['wall edge-down','wall edge-down','wall edge-down','wall edge-down','wall edge-down','wall edge-down','wall edge-down','wall edge-down','wall edge-down'],
      ['','pilot facing-right','crumb','crumb','prize','crumb','crumb','guard',''],
      ['wall edge-up','wall edge-up','wall edge-up','wall edge-up','wall edge-up','wall edge-up','wall edge-up','wall edge-up','wall edge-up']
    ],
    snake:[
      ['', '', '', '', '', '', '', '', ''],
      ['', 'tail', 'tail', 'tail', '', '', '', '', ''],
      ['', 'tail', '', 'tail', 'tail', 'pilot facing-right', '', 'prize', ''],
      ['', '', '', '', '', '', '', '', '']
    ]
  };

  function arcadePage(lesson,browser,busy) {
    const protocol=browser.loadedSecure?'https':'http';
    const cards=ARCADE_GAMES.map(game=>`<article class="arcade-card arcade-${game.id}">
      <div class="arcade-art" aria-hidden="true"><div class="arcade-tiles" style="--arcade-cols:9">${tiles(coverTiles[game.id])}</div></div>
      <div class="arcade-card-content"><h4>${game.title}</h4><p>${game.description}</p>
      <button type="button" class="primary-button" data-browser-url="${protocol}://${ARCADE_HOST}/stahnout/${game.id}" ${busy?'disabled':''}>Stáhnout ${game.title}</button></div>
    </article>`).join('');
    return `<div class="arcade-site">
      <header><span>Arkádový archiv</span><h3>Vyber si hru</h3></header>
      <div class="arcade-catalog">${cards}</div>
      ${lesson.downloads.length?`<footer>${button('files','Otevřít stažené hry')}</footer>`:''}
    </div>`;
  }

  function arcadeFiles(lesson,busy) {
    const downloads=ARCADE_GAMES.filter(game=>lesson.downloads.includes(game.id)).map(game=>`<li>
      <span><strong>${game.title}</strong><small>${game.file}</small></span>
      <button type="button" class="secondary-button" data-arcade-launch="${game.id}" ${busy?'disabled':''}>Spustit ${game.title}</button>
    </li>`).join('');
    const documents=ARCADE_DOCUMENTS.filter(doc=>lesson.documents[doc.id]!=='missing').map(doc=>{
      if(lesson.documents[doc.id]==='locked')return `<li class="arcade-locked"><strong>${doc.title}</strong><span>🔒 Zašifrováno</span></li>`;
      return `<li><details data-detail-key="arcade-${doc.id}"><summary>${doc.title}</summary><p>${doc.text}</p></details></li>`;
    }).join('');
    const lost=Object.values(lesson.documents).includes('missing');
    const locked=Object.values(lesson.documents).includes('locked');
    return `<section class="arcade-files" aria-label="Soubory výukového pokusu">
      <h3>Stažené hry</h3>
      ${downloads?`<ul class="arcade-file-list">${downloads}</ul>`:'<p>Stažené hry se objeví po doručení z Arkádového archivu.</p>'}
      <h3>Dokumenty pokusu</h3>
      ${locked?'<p class="arcade-alert" role="status">Jeden dokument je zašifrovaný. Útočník požaduje výkupné.</p>':''}
      ${lost?'<p class="arcade-alert" role="status">Jeden ukázkový dokument zmizel.</p>':''}
      <ul class="arcade-file-list">${documents}</ul>
      <div class="arcade-buttons">
        ${lesson.savedBackup?button('restore','Obnovit ze zálohy',busy||!lost&&!locked):button('backup','Vytvořit zálohu',busy||lost||locked)}
        ${lesson.downloads.length?button('reset','Začít pokus znovu',busy):''}
      </div>
      ${lesson.savedBackup&&!lost&&!locked?'<p class="arcade-muted" role="status">Záloha je připravená. Všechny dokumenty jsou dostupné.</p>':''}
    </section>`;
  }

  function arcadeApp(lesson,busy) {
    const game=ARCADE_GAMES.find(item=>item.id===lesson.active);
    const status={
      idle:'',
      sending:'Hra odesílá ukázkový záznam…',
      failed:'Ukázkový záznam nedorazil. Zkontroluj připojení a zkus to znovu.',
      received:'Pevný ukázkový záznam z profilu dorazil na server Arkádového archivu.'
    }[lesson.demoStatus];
    const hint=game.id==='blocks'?'Šipka nahoru otočí dílek. Šipka dolů jej posune níž.':'Šipkami měníš směr.';
    return `<div class="arcade-game arcade-${game.id}">
      <section class="arcade-game-info">
        <header><h3>${game.title}</h3><p>${game.description}</p>${button('files','Soubory')}</header>
        ${game.id==='snake'? `<section class="arcade-profile">
          <span>Ukázkový profil</span><strong>${esc(ARCADE_DEMO_ACCOUNT.profil)}</strong>
          ${lesson.demoStatus!=='received'?button('demo',lesson.demoStatus==='failed'?'Zkusit znovu':'Použít ukázkový profil',busy):''}
          ${status?`<p role="status">${status}</p>`:''}
        </section>`:''}
      </section>
      <div class="arcade-play-area">
        <div class="arcade-board arcade-tiles" role="region" aria-label="Herní plocha pro ${game.title}" tabindex="0" data-arcade-board></div>
        <div class="arcade-play-controls">
          <div class="arcade-score"><span data-arcade-score>Skóre 0</span><button type="button" class="secondary-button" data-arcade-control="start">Hrát</button></div>
          ${game.id==='blocks'?`<div class="arcade-blocks-hud">
            <div><span>Další dílek</span><div class="arcade-next arcade-tiles" aria-hidden="true" data-arcade-next></div></div>
            <div><span>Řady</span><output data-arcade-lines>0</output></div>
          </div>`:''}
          <p class="arcade-muted">${hint}</p>
          <div class="arcade-directions" aria-label="Ovládání hry">${[
            ['left','←','Vlevo'],['up','↑',game.id==='blocks'?'Otočit dílek':'Nahoru'],['down','↓','Dolů'],['right','→','Vpravo']
          ].map(([id,icon,label])=>`<button type="button" class="secondary-button" data-arcade-control="${id}" aria-label="${label}">${icon}</button>`).join('')}</div>
        </div>
      </div>
    </div>`;
  }

  function arcadeServer(lesson) {
    const {ARCADE_PAGE,arcadeHTML}=lab;
    const site={files:{'index.html':{name:'index.html',content:ARCADE_PAGE}}};
    return lab.serverStorage(site,ARCADE_HOST,{
      source:arcadeHTML(ARCADE_PAGE),
      help:'Arkádový archiv je další samostatný web na stejném hostingu.'
    })+`<section class="arcade-server-record" aria-label="Záznam ze hry">
      <div class="section-label">ZÁZNAM ZE HRY</div>
      ${lesson.demoReceived?`<div class="note-card"><strong>${esc(ARCADE_DEMO_ACCOUNT.profil)}</strong>
        ${esc(ARCADE_DEMO_ACCOUNT.udalost)}</div>`:'<p>Zatím nedorazil žádný ukázkový záznam.</p>'}
    </section>`;
  }

  class ArcadeControls {
    bind(board,lesson) {
      clearInterval(this.timer);
      this.board=board;
      if(!board)return;
      if(this.session!==lesson) { this.session=lesson; this.run=null; }
      if(this.run!==lesson.run) {
        this.run=lesson.run;
        this.id=lesson.active;
        this.game=lab.arcadeGame(this.id);
        this.playing=false;
      }
      this.panel=board.closest('.arcade-play-area');
      this.panel.onclick=event=>{
        const action=event.target.closest('[data-arcade-control]')?.dataset.arcadeControl;
        if(action)this.control(action);
      };
      board.onkeydown=event=>{
        const action={ArrowLeft:'left',ArrowRight:'right',ArrowUp:'up',ArrowDown:'down'}[event.key];
        if(!action||!this.playing)return;
        event.preventDefault();
        event.stopPropagation();
        this.control(action);
      };
      this.paint();
      this.schedule();
    }
    schedule() {
      clearInterval(this.timer);
      if(this.playing&&this.board&&!this.game.over)this.timer=setInterval(()=>{
        this.game.tick();
        this.paint();
        if(this.game.over)clearInterval(this.timer);
      },this.game.delay);
    }
    control(action) {
      if(action==='start') {
        if(this.game.over) {
          this.game=lab.arcadeGame(this.id);
          this.playing=true;
        } else this.playing=!this.playing;
        this.schedule();
        if(this.playing)this.board.focus({preventScroll:true});
      } else if(this.playing&&!this.game.over) {
        this.game.move(action);
      }
      this.paint();
    }
    paint() {
      const game=this.game,button=this.panel.querySelector('[data-arcade-control="start"]');
      this.board.style.setProperty('--arcade-cols',game.width);
      this.board.style.aspectRatio=`${game.width} / ${game.height}`;
      this.board.innerHTML=tiles(game.board());
      this.panel.querySelector('[data-arcade-score]').textContent=game.won?`Vyhráno · ${game.score}`:game.over?`Konec kola · ${game.score}`:`Skóre ${game.score}`;
      if(this.id==='blocks') {
        const {cells,tone}=game.nextPiece();
        const preview=Array.from({length:3},()=>Array(4).fill(''));
        for(const [x,y] of cells)preview[y][x]=tone;
        this.panel.querySelector('[data-arcade-next]').innerHTML=tiles(preview);
        this.panel.querySelector('[data-arcade-lines]').value=game.lines;
      }
      button.textContent=game.over?'Hrát znovu':this.playing?'Pauza':game.score?'Pokračovat':'Hrát';
    }
  }

  Object.assign(lab,{arcadePage,arcadeFiles,arcadeApp,arcadeServer,ArcadeControls});
})();
