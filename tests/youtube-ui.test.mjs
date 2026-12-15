import '../scripts/network.js';import '../scripts/settings.js';import '../scripts/cloud.js';import '../scripts/media.js';import '../scripts/web.js';import '../scripts/privacy.js';import '../scripts/auth.js';import '../scripts/vpn.js';import '../scripts/phishing.js';import '../scripts/mitm.js';import '../scripts/mail.js';import '../scripts/ads.js';import '../scripts/simulation.js';import '../scripts/browser-navigation.js';import '../scripts/map.js';import '../scripts/auth-ui.js';import '../scripts/privacy-ui.js';import '../scripts/browser-ui.js';import '../scripts/server-ui.js';
import test from 'node:test';import assert from 'node:assert/strict';
const {Network,LabSettings,Simulation,BrowserNavigation,browserView,authServer,serverStorage,YOUTUBE_VIDEOS,LibraryPreferences}=globalThis.InternetLab;
function setup(features=[]){const s=new Simulation(new Network(new LabSettings({features}))),nav=new BrowserNavigation(s.net),ui={browserNavigation:nav,address:'',authDraft:Object.fromEntries(Object.keys(s.auth.state.clients).map(id=>[id,{mode:'login',username:'ctenar1',password:'1234',confirm:''}]))};return {s,nav,ui};}
async function request(t,extra={}){assert(t.s.start('web',{address:'https://youtube.test',...extra}));t.nav.sync(t.s);for(let n=0;t.s.status==='running'&&n<10000;n++){if(!t.s.queue.length)await t.s.auth.pending.promise;t.s.advance();t.nav.sync(t.s);}assert.equal(t.s.status,'success');}
const html=t=>browserView(t.s.net,t.s,t.ui);

test('The base site is a signed-out YouTube page with six fictional thumbnails and no external media',async()=>{
 const t=setup();await request(t);const h=html(t);assert(h.includes('youtube-site'));assert(h.includes('YouTube'));assert(h.includes('výuková verze'));assert(h.includes('Přihlásit se'));assert.equal((h.match(/class="youtube-card"/g)||[]).length,6);assert(!h.includes('<iframe'));assert(!h.includes('<video'));assert(!h.includes('youtube.com'));assert(!h.includes('čtenář'));assert(h.includes('data-library-preference="language"'));
});
test('Login and registration forms expose only the required fields, with no email or hash explanations',async()=>{
 const t=setup();await request(t);t.nav.active('laptop').page='account';let h=html(t);assert(h.includes('value="ctenar1"'));assert(h.includes('value="1234"'));assert(!h.includes('data-auth-field="email"'));assert(!h.includes('PBKDF2'));assert(!h.includes('HttpOnly'));
 Object.assign(t.ui.authDraft.laptop,{mode:'register',username:'',password:'',confirm:''});h=html(t);for(const field of ['username','password','confirm'])assert(h.includes(`data-auth-field="${field}"`));assert(!h.includes('data-auth-op="logout"'));
});
test('Registration confirmation leaves the form signed out; login shows an avatar and logout control',async()=>{
 const t=setup(['cookies','https']);await request(t);t.nav.active('laptop').page='account';await request(t,{authOp:'register',username:'video_student',password:'heslo123'});assert.equal(t.s.auth.state.clients.laptop.user,null);
 Object.assign(t.ui.authDraft.laptop,{mode:'register',username:'video_student',password:'heslo123',confirm:'heslo123'});assert(html(t).includes('Účet byl vytvořen.'));assert(html(t).includes('Přejít k přihlášení'));
 t.ui.authDraft.laptop.mode='login';await request(t,{authOp:'login',username:'video_student',password:'heslo123'});const h=html(t);assert(h.includes('youtube-profile'));assert(h.includes('video_student'));assert(h.includes('data-auth-op="logout"'));assert(!h.includes('data-auth-field="password"'));
});
test('Watch-later has an empty state and renders only the authenticated account selection',async()=>{
 const t=setup(['cookies']);await request(t);await request(t,{authOp:'login',username:'ctenar1',password:'1234'});t.nav.active('laptop').page='saved';assert(html(t).includes('Zatím nemáš žádná uložená videa.'));
 await request(t,{authOp:'save',videoId:'duha'});let h=html(t);assert.equal((h.match(/class="youtube-card"/g)||[]).length,1);assert(h.includes('Jak vzniká duha?'));assert(!h.includes('Za hranice naší planety'));
 await request(t,{authOp:'logout'});h=html(t);assert(h.includes('Pro zobrazení uložených videí se přihlas.'));assert(!h.includes('class="youtube-card"'));
});
test('Server storage is HTML source and a separate two-column database highlights the last registered account',async()=>{
 const t=setup();await request(t,{authOp:'register',username:'novy_ucet',password:'test1234'});const h=authServer(t.s.net,t.s);assert(h.includes('Databáze uživatelů'));assert(h.includes('<th>Přihlašovací jméno</th><th>Otisk hesla</th>'));assert.equal((h.match(/<th>/g)||[]).length,2);assert(h.includes('class="auth-row-active"'));assert(h.includes('novy_ucet'));assert(!h.includes('test1234'));assert(h.includes(t.s.auth.state.accounts.get('novy_ucet').hash));assert(h.includes('Nový účet'));
 const source=serverStorage(t.s.net.server,'youtube.test');assert(source.includes('&lt;!doctype html&gt;'));assert(source.includes('Jak vzniká duha?'));assert(!source.includes('<article class="youtube-card"'));
});
test('Language and theme cover the catalogue, account forms and signed-in page without changing browser chrome',async()=>{
 const t=setup(['cookies']);await request(t);LibraryPreferences.change(t.s.net,'laptop','language','en');LibraryPreferences.change(t.s.net,'laptop','theme','dark');let h=html(t);assert(h.includes('data-theme="dark"'));assert(h.includes('How does a rainbow form?'));assert(h.includes('Watch later'));assert(h.includes('Nová karta'));
 t.nav.active('laptop').page='account';h=html(t);assert(h.includes('Sign in to YouTube'));assert(h.includes('Create an account'));assert(h.includes('Username'));assert(h.includes('Password'));
});
test('Account and content values are escaped, and stored ids cannot inject HTML into the page',async()=>{
 const t=setup();await request(t);t.s.auth.state.clients.laptop.user={id:'test',username:'<img src=x>'};t.s.auth.state.clients.laptop.watchLater=['<script>'];let h=html(t);assert(h.includes('&lt;img src=x&gt;'));assert(!h.includes('<img src=x>'));t.nav.active('laptop').page='saved';h=html(t);assert(!h.includes('<script>'));assert.equal(YOUTUBE_VIDEOS.length,6);
});
