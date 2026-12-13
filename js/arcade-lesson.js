/* A closed teaching model. Downloads are identifiers, and document effects are display states. */
(() => {
  'use strict';
  const HOST = 'arkadovy-archiv.test';
  const SERVER = 'hosting-web-3';
  const GAMES = Object.freeze([
    {id:'blocks', title:'Tetris', file:'orbitalni-bloky.hra', controls:'Šipka nahoru otočí dílek. Šipka dolů jej posune níž.'},
    {id:'maze', title:'Pacman', file:'majaky-v-mlze.hra', controls:'Šipkami měníš směr v bludišti.'},
    {id:'snake', title:'Had', file:'had.hra', controls:'Šipkami měníš směr hada.'}
  ].map(Object.freeze));
  const PAGE = Object.freeze({brand:'Arkádový archiv', kicker:'HERNÍ KATALOG', title:'Arkádový archiv', description:'Tři malé hry ke stažení.'});
  const CERTIFICATE = Object.freeze({name:HOST, issuer:'Výuková certifikační autorita', valid:true, trusted:true});
  // Fixed exercise data. There is deliberately no field or event that accepts user data here.
  const DEMO_ACCOUNT = Object.freeze({profil:'Hráč z Lipova', udalost:'Ukázkové přihlášení'});
  const DEMO_LOGIN = Object.freeze({username:'hrac1',password:'1234'});

  class ArcadeLesson {
    constructor() {
      this.run = 0;
      this.downloads = [];
      this.active = null;
      this.fileStates = new Map();
      this.demoStatus = 'idle';
      this.demoReceived = false;
    }
    download(id) {
      if(GAMES.some(game=>game.id===id)&&!this.downloads.includes(id))this.downloads.push(id);
    }
    launch(id,documents) {
      if(!this.downloads.includes(id))return false;
      this.active=id;
      this.run++;
      if(id==='snake')this.demoStatus='idle';
      // Only presentation flags on the notebook's in-memory document records.
      if(id==='blocks'||id==='maze')for(const file of documents) {
        if(this.fileStates.get(file.id)!=='missing')this.fileStates.set(file.id,id==='blocks'?'locked':'missing');
      }
      return true;
    }
  }

  function arcadeResponse(path) {
    const game=GAMES.find(game=>path==='/stahnout/'+game.id);
    return {
      status:200, pageType:'arcade', title:PAGE.title, document:{...PAGE},
      ...(game?{arcadeFile:game.id, fileName:game.file}:{})
    };
  }
  function arcadeHTML(page) {
    const markup=GAMES.map(game=>`  <p><a href="/stahnout/${game.id}">${game.title}</a></p>`).join('\n');
    return globalThis.InternetLab.libraryHTML(page,{},markup);
  }

  Object.assign(globalThis.InternetLab,{
    ArcadeLesson, arcadeResponse, arcadeHTML, ARCADE_HOST:HOST, ARCADE_SERVER:SERVER,
    ARCADE_GAMES:GAMES, ARCADE_PAGE:PAGE,
    ARCADE_CERTIFICATE:CERTIFICATE, ARCADE_DEMO_ACCOUNT:DEMO_ACCOUNT, ARCADE_DEMO_LOGIN:DEMO_LOGIN
  });
})();
