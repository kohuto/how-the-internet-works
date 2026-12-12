import '../js/network.js';import '../js/settings.js';import '../js/cloud.js';import '../js/media.js';import '../js/web.js';
import '../js/privacy.js';import '../js/auth.js';import '../js/vpn.js';import '../js/phishing.js';import '../js/mitm.js';import '../js/mail.js';import '../js/ads.js';import '../js/simulation.js';
import '../js/browser-navigation.js';import '../js/map.js';import '../js/browser-ui.js';
import test from 'node:test';import assert from 'node:assert/strict';
const {Network,LabSettings,Simulation,BrowserNavigation,LibraryPreferences,WebCookies,browserView,requestText,responseBody,libraryHTML}=globalThis.InternetLab;
const create=(features=[])=>new Simulation(new Network(new LabSettings({features})));
function finish(s,nav){for(let i=0;s.status==='running'&&i<10000;i++){s.advance();nav?.sync(s);}assert.equal(s.status,'success',s.current?.description);}
function visit(s,{device='laptop',secure=false,nav}={}){assert(s.start('web',{device,address:`${secure?'https':'http'}://knihovna.test/`}));nav?.sync(s);finish(s,nav);return s.net.browserFor(device);}
const change=(s,key,value,device='laptop')=>assert(LibraryPreferences.change(s.net,device,key,value));
const prefs=s=>s.net.browser.preferences;
const reply=s=>[...s.packets.values()].find(p=>p.kind==='http-response')?.payload||s.webReply;
function view(s,nav=new BrowserNavigation(s.net)){return browserView(s.net,s,{browserNavigation:nav,address:s.net.browser.address});}

test('Without Cookies, language and theme change immediately but a fresh visit restores defaults',()=>{
  const s=create();visit(s);change(s,'language','en');change(s,'theme','dark');
  assert.deepEqual(prefs(s),{language:'en',theme:'dark'});assert.deepEqual(s.net.browser.cookies.items,[]);
  visit(s);assert.deepEqual(prefs(s),{language:'cs',theme:'light'});
  assert(!requestText(s.webRequest).includes('Cookie:'));assert(!reply(s).setCookie);assert.equal(s.net.server.cookies.visitors.size,0);
});

test('Page changes write separate client cookies without a transfer; the next request carries them and keeps the analytic ID',()=>{
  const s=create(['cookies']);visit(s);const run=s.run,packets=s.packets.size;
  change(s,'language','en');change(s,'theme','dark');
  assert.equal(s.run,run);assert.equal(s.packets.size,packets);assert.equal(s.net.server.cookies.visitors.get('v1').loads,1);
  const jar=s.net.browser.cookies;assert.equal(jar.items.length,3);
  for(const name of ['jazyk','vzhled']){const c=jar.items.find(c=>c.name===name);assert(!c.httpOnly);assert.equal(c.sameSite,'Lax');}
  assert(jar.items.find(c=>c.name==='navstevnik').httpOnly);
  visit(s);assert.match(requestText(s.webRequest),/Cookie: navstevnik=v1; jazyk=en; vzhled=dark/);
  assert.deepEqual(prefs(s),{language:'en',theme:'dark'});assert.equal(s.net.browser.visitor.id,'v1');assert.equal(s.net.browser.visitor.loads,2);
  const html=responseBody(reply(s));assert.match(html,/<html lang="en">/);assert.match(html,/data-theme="dark"/);assert.match(html,/<h1>Open today until 4 pm<\/h1>/);
});

test('Browser blocking prevents storing and sending preferences; unblocking restores the previously saved cookies',()=>{
  const s=create(['cookies']);visit(s);change(s,'language','en');change(s,'theme','dark');
  s.net.browser.cookies.allowed=false;visit(s);assert.deepEqual(prefs(s),{language:'cs',theme:'light'});
  change(s,'language','en');change(s,'theme','dark');change(s,'theme','light');
  assert.equal(s.net.browser.cookies.items.find(c=>c.name==='vzhled').value,'dark');
  visit(s);assert.deepEqual(prefs(s),{language:'cs',theme:'light'});assert(!s.webRequest.cookie);
  s.net.browser.cookies.allowed=true;visit(s);assert.deepEqual(prefs(s),{language:'en',theme:'dark'});
});

test('Clearing or expiring cookies keeps the open document, resets the next visit and preserves server records',()=>{
  for(const clear of [s=>WebCookies.clear(s.net.browser.cookies),s=>s.net.advanceCookieTime(3600)]){
    const s=create(['cookies']);visit(s);change(s,'language','en');change(s,'theme','dark');clear(s);
    assert.deepEqual(prefs(s),{language:'en',theme:'dark'});assert.equal(s.net.browser.cookies.items.length,0);
    visit(s);assert.deepEqual(prefs(s),{language:'cs',theme:'light'});assert.equal(s.net.browser.visitor.id,'v2');assert.equal(s.net.server.cookies.visitors.get('v1').loads,1);
  }
});

test('Preferences are isolated by device and cookies are sent only to the matching host and path',()=>{
  const s=create(['cookies','phone']);visit(s);change(s,'language','en');change(s,'theme','dark');
  const phone=visit(s,{device:'phone'});assert.deepEqual(phone.preferences,{language:'cs',theme:'light'});
  change(s,'theme','dark','phone');visit(s,{device:'phone'});assert.deepEqual(phone.preferences,{language:'cs',theme:'dark'});
  visit(s);assert.deepEqual(prefs(s),{language:'en',theme:'dark'});
  assert.equal(WebCookies.header(s.net.browser.cookies,{host:'cizi.test',secure:false},'/',0),'');
  assert.match(WebCookies.header(s.net.browser.cookies,{host:'knihovna.test',secure:false},'/katalog',0),/jazyk=en; vzhled=dark/);
});

test('New tabs use saved preferences only after loading; switching an existing tab preserves its document',()=>{
  for(const enabled of [false,true]){
    const s=create(enabled?['cookies']:[]),nav=new BrowserNavigation(s.net);
    visit(s,{nav});const first=nav.active('laptop').id;change(s,'language','en');change(s,'theme','dark');
    assert(nav.add('laptop'));visit(s,{nav});assert.deepEqual(prefs(s),enabled?{language:'en',theme:'dark'}:{language:'cs',theme:'light'});
    nav.select('laptop',first);assert.deepEqual(prefs(s),{language:'en',theme:'dark'});
    nav.reset('laptop');visit(s,{nav});assert.deepEqual(prefs(s),enabled?{language:'en',theme:'dark'}:{language:'cs',theme:'light'});
  }
});

test('Preference values are validated and unrelated server pages keep their original HTML',()=>{
  const s=create(['cookies']);assert(!LibraryPreferences.change(s.net,'laptop','theme','dark'));visit(s);
  for(const [key,value] of [['theme','neon'],['language','<script>'],['__proto__','bad']])assert(!LibraryPreferences.change(s.net,'laptop',key,value));
  assert.deepEqual(prefs(s),LibraryPreferences.defaults());assert.equal(s.net.browser.cookies.items.length,1);
  assert.deepEqual(LibraryPreferences.fromHeader('jazyk=<script>; vzhled=neon'),LibraryPreferences.defaults());
  assert(!libraryHTML({brand:'Pekárna',title:'Chléb',kicker:'Ráno',description:'Čerstvý'}).includes('data-library-preference'));
  s.net.server.title='<img src=x onerror=alert(1)>';visit(s);change(s,'language','en');
  const nav=new BrowserNavigation(s.net);visit(s,{nav});const html=view(s,nav);
  assert(html.includes('&lt;img src=x onerror=alert(1)&gt;'));assert(!html.includes('<img src=x'));
});

test('HTTPS protects preference cookie headers while the endpoints restore the same preferences',()=>{
  const s=create(['cookies','https']);visit(s,{secure:true});change(s,'language','en');change(s,'theme','dark');visit(s,{secure:true});
  const request=[...s.packets.values()].find(p=>p.kind==='https-request');assert(request.payload.record);
  assert(!JSON.stringify(request.payload).includes('jazyk=en'));assert.match(s.webRequest.cookie,/jazyk=en; vzhled=dark/);
  assert.deepEqual(prefs(s),{language:'en',theme:'dark'});assert.match(responseBody(reply(s)),/Open today until 4 pm/);
});

test('A lost response preserves the previously displayed preferences until another response arrives',()=>{
  const s=create(['cookies']);visit(s);change(s,'language','en');change(s,'theme','dark');WebCookies.clear(s.net.browser.cookies);
  assert(s.start('web',{address:'http://knihovna.test/'}));
  for(let i=0;![...s.packets.values()].some(p=>p.kind==='http-response')&&i<1000;i++)s.advance();assert([...s.packets.values()].some(p=>p.kind==='http-response'));
  s.net.toggleLink('uplink');for(let i=0;s.status==='running'&&i<10000;i++)s.advance();assert.equal(s.status,'failed');
  assert.deepEqual(prefs(s),{language:'en',theme:'dark'});assert.equal(s.net.browser.cookies.items.length,0);
  s.net.toggleLink('uplink');visit(s);assert.deepEqual(prefs(s),LibraryPreferences.defaults());
});

test('The page always offers both controls; cookie details label their purpose and show HttpOnly accurately',()=>{
  for(const enabled of [false,true]){
    const s=create(enabled?['cookies']:[]),nav=new BrowserNavigation(s.net);visit(s,{nav});
    let html=view(s,nav);assert.match(html,/data-library-preference="language"/);assert.match(html,/data-library-preference="theme"/);
    change(s,'language','en');change(s,'theme','dark');html=view(s,nav);
    assert.match(html,/the corner library/);assert.match(html,/Open today until 4 pm/);assert.match(html,/data-theme="dark"/);
    assert(html.includes(enabled?'This browser will remember your choices.':'Your choices apply until the page is loaded again.'));
    if(enabled){nav.state('laptop').panel='cookies';html=view(s,nav);assert.equal((html.match(/<span>Preferenční cookie<\/span>/g)||[]).length,2);assert.equal((html.match(/HttpOnly · SameSite=/g)||[]).length,1);assert(html.includes('Analytická cookie'));}
  }
});
