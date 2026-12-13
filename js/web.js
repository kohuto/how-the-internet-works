/* Local HTTP cookie and TLS visibility teaching model, not cryptography.
   Plain application records stay at the endpoints; packets carry opaque model bytes. */
(() => {
  'use strict';
  const encoder=new TextEncoder();
  function webAddress(value='youtube.test') {
    const {ARCADE_HOST,ARCADE_SERVER}=globalThis.InternetLab;
    const arcade=/^(?:(https?):\/\/)?([a-z0-9-]+\.test)(?:\/(stahnout\/(?:blocks|maze|snake))?)?$/i.exec(value.trim());
    if(arcade&&arcade[2].toLowerCase()===ARCADE_HOST) {
      const secure=arcade[1]?.toLowerCase()!=='http',host=ARCADE_HOST,path='/'+(arcade[3]?.toLowerCase()||'');
      return {secure,server:ARCADE_SERVER,host,path,url:`${secure?'https':'http'}://${host}${path}`};
    }
    const partner=/^(?:(https?):\/\/)?(obchod|zpravy)\.test\/?(?:\?tema=(cyklistika|hudba|cestovani))?$/i.exec(value.trim());
    if(partner){const secure=partner[1]?.toLowerCase()!=='http',server=partner[2].toLowerCase()==='obchod'?'shop':'news',host=partner[2].toLowerCase()+'.test',path=server==='shop'&&partner[3]?'/?tema='+partner[3].toLowerCase():'/';return {secure,server,host,path,url:`${secure?'https':'http'}://${host}${path}`};}
    const fake=/^(?:(https?):\/\/)?youtube-podpora\.test(?:\/(?:overeni)?)?(?:\?zprava=([1-9][0-9]*))?$/i.exec(value.trim());
    if(fake){const secure=fake[1]?.toLowerCase()==='https',messageId=Number(fake[2])||0;return {host:'youtube-podpora.test',secure,server:'phish-web',path:'/overeni',messageId,url:`${secure?'https':'http'}://youtube-podpora.test/overeni${messageId?'?zprava='+messageId:''}`};}
    const match=/^(https?):\/\/youtube\.test\/?$/i.exec(value.trim())||/^(youtube\.test)\/?$/i.exec(value.trim());
    return match?{host:'youtube.test',server:'web',path:'/',secure:match[1].toLowerCase()==='https',url:`${match[1].toLowerCase()==='https'?'https':'http'}://youtube.test/`}:null;
  }
  const YOUTUBE_VIDEOS=Object.freeze([
    {id:'duha',title:'Jak vzniká duha?',titleEn:'How does a rainbow form?',channel:'Malá laboratoř',duration:'4:12',views:'12 tis.',viewsEn:'12K',art:'rainbow'},
    {id:'vesmir',title:'Za hranice naší planety',titleEn:'Beyond our planet',channel:'Vesmír na dosah',duration:'8:34',views:'28 tis.',viewsEn:'28K',art:'space'},
    {id:'hra',title:'Postav si vlastní herní svět',titleEn:'Build your own game world',channel:'Level Up',duration:'6:08',views:'9 tis.',viewsEn:'9K',art:'game'},
    {id:'hudba',title:'Jeden rytmus, spousta nápadů',titleEn:'One beat, so many ideas',channel:'Zvukový pokoj',duration:'3:46',views:'16 tis.',viewsEn:'16K',art:'music'},
    {id:'priroda',title:'Malý výlet do velké přírody',titleEn:'A little trip into the great outdoors',channel:'Venku je líp',duration:'5:21',views:'7 tis.',viewsEn:'7K',art:'nature'},
    {id:'kod',title:'První program za pět minut',titleEn:'Your first program in five minutes',channel:'Zkus to s kódem',duration:'5:00',views:'21 tis.',viewsEn:'21K',art:'code'}
  ]);
  function youtubeCards(videos,{en=false,saved=[],busy=false}={}){
    const esc=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    const art={rainbow:'<path d="M38 108a72 72 0 0 1 144 0" stroke="#f9be7e" stroke-width="18" fill="none"/><path d="M60 108a50 50 0 0 1 100 0" stroke="#fb8f9b" stroke-width="16" fill="none"/><path d="M82 108a28 28 0 0 1 56 0" stroke="#c6b6ed" stroke-width="16" fill="none"/>',space:'<circle cx="110" cy="69" r="37" fill="#c9bef0"/><ellipse cx="110" cy="69" rx="68" ry="15" fill="none" stroke="#f6cf86" stroke-width="9" transform="rotate(-22 110 69)"/><path d="m40 29 3 8 8 3-8 3-3 8-3-8-8-3 8-3Zm133 65 3 7 7 3-7 3-3 7-3-7-7-3 7-3Z" fill="#fff1b8"/>',game:'<path d="m57 39 53-25 53 25-53 26Z" fill="#b2e3bf"/><path d="M57 39v57l53 28V65Z" fill="#5b9c7e"/><path d="M163 39v57l-53 28V65Z" fill="#81c09c"/><path d="m81 51 12 6m-12 9 12 6m35 12 13-7m-13 22 13-7" stroke="#d9f6b6" stroke-width="5"/>',music:'<path d="M67 83V51m22 46V37m22 72V25m22 72V37m22 46V51" stroke="#ffe0bf" stroke-width="12" stroke-linecap="round"/>',nature:'<circle cx="165" cy="35" r="20" fill="#ffdc8c"/><path d="m10 130 62-88 38 53 30-41 70 76Z" fill="#8ac0ab"/><path d="m72 42-18 25 18-7 18 7Zm68 12-15 21 15-6 15 6Z" fill="#f2f2d9"/><path d="m0 130 40-40 36 40 48-30 38 30Z" fill="#4c8f79"/>',code:'<rect x="33" y="23" width="154" height="94" rx="9" fill="#1f3848"/><path d="m80 52-19 18 19 18m60-36 19 18-19 18m-21-46-17 56" stroke="#b6e4dd" stroke-width="7" fill="none" stroke-linecap="round" stroke-linejoin="round"/>'};
    return `<div class="youtube-grid">${videos.map(v=>{const added=saved.includes(v.id);return `<article class="youtube-card"><div class="youtube-thumbnail art-${v.art}" role="img" aria-label="${esc(en?v.titleEn:v.title)}"><svg viewBox="0 0 220 140" aria-hidden="true">${art[v.art]}</svg><span class="youtube-duration">${v.duration}</span></div><div class="youtube-video-info"><span class="youtube-channel-avatar" aria-hidden="true">${esc(v.channel[0])}</span><div><h4>${esc(en?v.titleEn:v.title)}</h4><p>${esc(v.channel)}</p><p>${en?v.viewsEn+' views':v.views+' zhlédnutí'}</p></div></div><button type="button" class="youtube-save ${added?'is-saved':''}" data-youtube-save="${v.id}" aria-pressed="${added}" ${busy?'disabled':''}><span aria-hidden="true">${added?'✓':'＋'}</span>${added?(en?'Saved · remove':'Uloženo · odebrat'):(en?'Watch later':'Přehrát později')}</button></article>`;}).join('')}</div>`;
  }
  // Preferences belong to the loaded document; only cookies survive a fresh visit.
  const LibraryPreferences={
    options:{language:{cookie:'jazyk',values:['cs','en']},theme:{cookie:'vzhled',values:['light','dark']}},
    defaults() {return {language:'cs',theme:'light'};},
    fromHeader(header='') {
      const pairs=new Map(header.split(';').map(pair=>pair.trim().split('='))),preferences=this.defaults();
      for(const [key,option] of Object.entries(this.options))if(option.values.includes(pairs.get(option.cookie)))preferences[key]=pairs.get(option.cookie);
      return preferences;
    },
    change(net,device,key,value) {
      const option=Object.hasOwn(this.options,key)?this.options[key]:null,b=net.browserFor(device);
      if(!option?.values.includes(value)||b.loadedHost!=='youtube.test'||!b.pageDocument?.library||b.content===null)return false;
      b.preferences={...this.defaults(),...b.preferences,[key]:value};
      if(net.featureEnabled('cookies')&&b.cookies.allowed){
        WebCookies.expire(b.cookies,net.cookieTime);
        b.cookies.items=b.cookies.items.filter(c=>!(c.name===option.cookie&&c.domain==='youtube.test'&&c.path==='/'));
        b.cookies.items.push({name:option.cookie,value,domain:'youtube.test',path:'/',secure:false,httpOnly:false,sameSite:'Lax',expiresAt:net.cookieTime+3600});
      }
      return true;
    },
    localize(page,preferences) {
      if(preferences.language!=='en')return {...page};
      const translations={brand:['YouTube','YouTube'],kicker:['VÝUKOVÁ VERZE','EDUCATIONAL VERSION'],title:['Videa pro tebe','Videos for you'],description:['Objev nová videa a ulož si ta, ke kterým se chceš vrátit.','Discover new videos and save the ones you want to return to.']};
      return Object.fromEntries(Object.entries(page).map(([key,value])=>[key,translations[key]?.[0]===value?translations[key][1]:value]));
    },
    controls(preferences,{disabled=false,remember=false}={}) {
      const en=preferences.language==='en';
      return `<section class="library-preferences" aria-label="${en?'Page settings':'Nastavení stránky'}"><div class="library-preference-fields"><label>${en?'Language':'Jazyk'}<select data-library-preference="language" ${disabled?'disabled':''}><option value="cs" ${preferences.language==='cs'?'selected':''}>Čeština</option><option value="en" ${en?'selected':''}>English</option></select></label><label>${en?'Appearance':'Vzhled'}<select data-library-preference="theme" ${disabled?'disabled':''}><option value="light" ${preferences.theme==='light'?'selected':''}>${en?'Light':'Světlý'}</option><option value="dark" ${preferences.theme==='dark'?'selected':''}>${en?'Dark':'Tmavý'}</option></select></label></div>${remember?`<p>${en?'This browser will remember your choices.':'Tento prohlížeč si tvoje volby zapamatuje.'}</p>`:''}</section>`;
    }
  };
  // First-party visitor/preferences cookies and the separate secure library session.
  // All state stays in memory, independently of the browser's real cookies.
  const WebCookies={
    expire(jar,now) {
      if(jar.session?.expiresAt<=now)jar.session=null;
      const count=jar.items.length;jar.items=jar.items.filter(c=>c.expiresAt>now);
      if(count!==jar.items.length)jar.receiveNote='Platnost cookie vypršela. Další požadavek ji už neodešle.';
    },
    header(jar,address,path,now) {
      this.expire(jar,now);
      const eligible=[...jar.items,...(jar.session&&jar.session.expiresAt>now?[jar.session]:[])].filter(c=>c.domain===address.host&&(path===c.path||path.startsWith(c.path.endsWith('/')?c.path:c.path+'/')));
      const sent=jar.allowed?eligible.filter(c=>!c.secure||address.secure):[];
      jar.lastSent=sent.map(c=>`${c.name}=${c.value}`).join('; ');
      jar.sendNote=!jar.allowed?'Cookies jsou pro tento web zakázané.':jar.lastSent?'Prohlížeč připojil cookie k požadavku.':eligible.some(c=>c.secure&&!address.secure)?'Cookie má Secure. Přes HTTP ji prohlížeč neodešle.':'Pro tento požadavek není uložená platná cookie.';
      return jar.lastSent;
    },
    receive(jar,line,address,now) {
      if(!line)return false;
      this.expire(jar,now);jar.lastReceived=line;
      if(!jar.allowed){jar.receiveNote='Cookie nebyla uložena: cookies jsou pro tento web zakázané.';return false;}
      const [pair,...attributes]=line.split(';').map(x=>x.trim()),match=/^navstevnik=(v[1-9][0-9]*)$/.exec(pair);
      const attrs=Object.fromEntries(attributes.map(x=>{const at=x.indexOf('=');return at<0?[x.toLowerCase(),true]:[x.slice(0,at).toLowerCase(),x.slice(at+1)];}));
      if(!match||address.host!=='youtube.test'||attrs.domain||(attrs.path&&attrs.path!=='/')){jar.receiveNote='Cookie byla odmítnuta: model přijímá jen cookie navstevnik pro youtube.test a cestu /.';return false;}
      const secure=attrs.secure===true;
      if(!address.secure&&(secure||jar.items.some(c=>c.secure&&c.name==='navstevnik'&&c.domain===address.host))){jar.receiveNote=secure?'Cookie se Secure přišla přes HTTP, proto ji prohlížeč neuložil.':'HTTP nemůže přepsat dříve uloženou cookie se Secure.';return false;}
      const lifetime=Number(attrs['max-age']);if(!Number.isInteger(lifetime)||lifetime<=0){jar.receiveNote='Cookie nemá platnou modelovou dobu platnosti.';return false;}
      jar.items=jar.items.filter(c=>!(c.name==='navstevnik'&&c.domain===address.host&&c.path==='/'));
      jar.items.push({name:'navstevnik',value:match[1],domain:address.host,path:'/',secure,httpOnly:attrs.httponly===true,sameSite:attrs.samesite||'Lax',expiresAt:now+lifetime});
      jar.receiveNote='Cookie je uložená v tomto prohlížeči. Platnost se obnovila na jednu modelovou hodinu.';return true;
    },
    clear(jar) {jar.items=[];jar.session=null;jar.receiveNote='Cookies byly smazány pouze v tomto prohlížeči. Záznamy na serveru zůstaly.';},
    respond(state,request,meta,now) {
      const value=(request.cookie||'').split(';').map(x=>x.trim()).find(x=>/^navstevnik=v[1-9][0-9]*$/.test(x))?.split('=')[1];
      let row=state.visitors.get(value);const returning=!!row;
      if(!row){row={id:`v${++state.serial}`,loads:0,requests:0,lastIp:'',lastProtocol:'',lastAt:now};state.visitors.set(row.id,row);}
      row.requests++;if(request.method==='GET')row.loads++;
      Object.assign(row,{lastIp:meta.sourceIp,lastProtocol:meta.secure?'HTTPS':'HTTP',lastAt:now});
      const line=`navstevnik=${row.id}; Path=/; Max-Age=3600; HttpOnly; SameSite=Lax${state.secureOnly?'; Secure':''}`;
      state.last={setCookie:line,packetId:meta.packetId,id:row.id,received:request.cookie||'',returning,method:request.method,sourceIp:meta.sourceIp,secure:meta.secure};
      return {visitor:{id:row.id,loads:row.loads,requests:row.requests,returning},greeting:returning?'Vítej zpět! Server rozpoznal tento prohlížeč.':'Vítej! Server přidělil tomuto prohlížeči nový identifikátor.',setCookie:line};
    }
  };
  function requestText(p) {
    return `${p.method} ${p.path} HTTP/1.1\nHost: ${p.host||'youtube.test'}${p.cookie?`\nCookie: ${p.cookie}`:''}${p.authorization?`\nAuthorization: ${p.authorization}`:''}${p.method==='POST'?`\nContent-Type: ${p.contentType||'text/plain; charset=utf-8'}\nContent-Length: ${encoder.encode(p.message).length}\n\n${p.message}`:'\n'}`;
  }
  function responseBody(p) {
    if(p.arcadeFile)return `Výukový balíček · ${p.fileName}`;
    if(p.pageType==='arcade')return globalThis.InternetLab.arcadeHTML(p.document);
    if(p.advertising)return JSON.stringify(p.advertising);
    if(p.partnerPage)return globalThis.InternetLab.partnerHTML({...p.document,title:p.title},p.partnerPage.kind);
    if(p.auth)return JSON.stringify(p.auth);
    if(p.privacy)return JSON.stringify(p.privacy);
    if(p.document)return p.pageType==='phishing'?globalThis.InternetLab.phishingHTML({...p.document,title:p.title},p):libraryHTML({...p.document,title:p.title},p);
    return `${p.title}${p.greeting?`\n\n${p.greeting}${p.visitor?`\nIdentifikátor: ${p.visitor.id} · načtení stránky: ${p.visitor.loads}`:''}`:''}${p.receipt?`\n\nPřijatý vzkaz: ${p.receipt}`:''}`;
  }
  function libraryHTML(page,response={},markup='') {
    const esc=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    const preferences={...LibraryPreferences.defaults(),...response.preferences},library=page.library;
    if(library)page=LibraryPreferences.localize(page,preferences);
    return `<!doctype html>\n<html lang="${library?preferences.language:'cs'}">\n<head>\n  <meta charset="utf-8">\n  <title>${esc(page.brand)}</title>\n</head>\n<body${library?` data-theme="${preferences.theme}"`:''}>\n<header>${esc(page.brand)}</header>${library?'\n'+LibraryPreferences.controls(preferences,{remember:!!response.setCookie}):''}\n<main>\n  <p>${esc(page.kicker)}</p>\n  <h1>${esc(page.title)}</h1>\n  <p>${esc(page.description)}</p>${markup?'\n'+markup:''}${library?'\n'+youtubeCards(YOUTUBE_VIDEOS,{en:preferences.language==='en',saved:response.viewer?.watchLater||[]}):''}\n</main>${response.greeting?`\n<p>${esc(response.greeting)}</p>`:''}${response.visitor?`\n<p>Identifikátor: ${esc(response.visitor.id)} · načtení stránky: ${esc(response.visitor.loads)}</p>`:''}${response.receipt?`\n<p>Přijatý vzkaz: ${esc(response.receipt)}</p>`:''}\n</body>\n</html>`;
  }
  function responseText(p) {
    if(p.arcadeFile) {
      return `HTTP/1.1 200 OK\nContent-Type: application/octet-stream\nContent-Disposition: attachment; filename="${p.fileName}"\n\n${responseBody(p)}`;
    }
    return `HTTP/1.1 ${p.status} ${{200:'OK',201:'Created',400:'Bad Request',401:'Unauthorized',403:'Forbidden',409:'Conflict',503:'Service Unavailable'}[p.status]||'Response'}\nCache-Control: no-store\nContent-Type: ${p.document?'text/html':'text/plain'}; charset=utf-8${p.setCookie?`\nSet-Cookie: ${p.setCookie}`:''}\n\n${responseBody(p)}`;
  }
  class ModelTLS {
    #records=new Map();
    historyState(){return {records:this.#records};}
    restoreHistory(s){this.#records=s.records;}
    constructor(run,client) {this.id=`tls-${run}`;this.client=client;this.ready=false;this.serial=0;}
    seal(kind,value,to) {
      const text=JSON.stringify(value),length=encoder.encode(kind==='request'?requestText(value):kind==='response'?responseText(value):text).length+16;
      const id=++this.serial,data=new Uint8Array(length);
      // Opaque, deterministic illustration. No XOR cipher or real-world security claim.
      let seed=(id*2654435761+length*97+Number(this.id.slice(4)))>>>0;
      for(let i=0;i<data.length;i++){seed=(Math.imul(seed,1664525)+1013904223)>>>0;data[i]=seed>>>24;}
      this.#records.set(id,{kind,to,text,data:data.slice()});
      return {session:this.id,id,data};
    }
    open(record,to,kind) {
      const saved=this.#records.get(record?.id);
      if(record?.session!==this.id||!saved||saved.to!==to||saved.kind!==kind||record.data.length!==saved.data.length||!record.data.every((b,i)=>b===saved.data[i]))throw new Error('Kontrola integrity TLS selhala. Data byla změněna nebo nepatří tomuto spojení.');
      if(['request','response'].includes(kind)&&!this.ready)throw new Error('Zabezpečené spojení ještě není ověřené.');
      return JSON.parse(saved.text);
    }
  }
  Object.assign(globalThis.InternetLab,{webAddress,requestText,responseText,responseBody,libraryHTML,WebCookies,LibraryPreferences,YOUTUBE_VIDEOS,youtubeCards,ModelTLS});
})();
