/* A closed teaching model. Downloads are identifiers, and document effects are display states. */
(() => {
  'use strict';
  const HOST = 'arkadovy-archiv.test';
  const SERVER = 'hosting-web-3';
  const GAMES = Object.freeze([
    {id:'blocks', title:'Orbitální bloky', file:'orbitalni-bloky.hra', description:'Otáčej dílky a skládej celé řady.'},
    {id:'maze', title:'Majáky v mlze', file:'majaky-v-mlze.hra', description:'Rozsviť majáky a vyhni se hlídkám.'},
    {id:'snake', title:'Had na orbitě', file:'had-na-orbite.hra', description:'Sbírej energii pro stále delšího hada.'}
  ].map(Object.freeze));
  const DOCUMENTS = Object.freeze([
    {id:'plan', title:'Plán výletu.txt', text:'V sobotu se sejdeme v devět u nádraží. Na cestu si vezmeme mapu.'},
    {id:'notes', title:'Zápis z tréninku.txt', text:'Příští trénink začne v úterý v šestnáct hodin.'},
    {id:'list', title:'Seznam pomůcek.txt', text:'Papír, fixy, pravítko a tři kabely.'}
  ].map(Object.freeze));
  const PAGE = Object.freeze({brand:'Arkádový archiv', kicker:'HERNÍ KATALOG', title:'Arkádový archiv', description:'Tři malé hry ke stažení.'});
  const CERTIFICATE = Object.freeze({name:HOST, issuer:'Výuková certifikační autorita', valid:true, trusted:true});
  // Fixed exercise data. There is deliberately no field or event that accepts user data here.
  const DEMO_ACCOUNT = Object.freeze({profil:'Hráč z Lipova', udalost:'Ukázkové přihlášení'});

  class ArcadeLesson {
    constructor() {
      this.run = 0;
      this.reset();
    }
    reset() {
      this.run++;
      this.downloads = [];
      this.played = [];
      this.active = null;
      this.documents = Object.fromEntries(DOCUMENTS.map(({id})=>[id,'ready']));
      this.savedBackup = null;
      this.demoStatus = 'idle';
      this.demoReceived = false;
    }
    download(id) {
      if(GAMES.some(game=>game.id===id)&&!this.downloads.includes(id))this.downloads.push(id);
    }
    launch(id) {
      if(!this.downloads.includes(id))return false;
      this.active=id;
      this.run++;
      if(this.played.includes(id))return true;
      this.played.push(id);
      if(id==='blocks')this.documents.plan='locked';
      if(id==='maze')this.documents.notes='missing';
      return true;
    }
    backup() {
      if(Object.values(this.documents).every(state=>state==='ready'))this.savedBackup={...this.documents};
    }
    restore() {
      if(this.savedBackup)this.documents={...this.savedBackup};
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
    ARCADE_GAMES:GAMES, ARCADE_DOCUMENTS:DOCUMENTS, ARCADE_PAGE:PAGE,
    ARCADE_CERTIFICATE:CERTIFICATE, ARCADE_DEMO_ACCOUNT:DEMO_ACCOUNT
  });
})();
