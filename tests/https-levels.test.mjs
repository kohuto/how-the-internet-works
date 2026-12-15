import '../scripts/network.js';
import '../scripts/settings.js';
import '../scripts/cloud.js';
import '../scripts/media.js';
import '../scripts/web.js';
import '../scripts/privacy.js';
import '../scripts/auth.js';
import '../scripts/vpn.js';
import '../scripts/phishing.js';
import '../scripts/mitm.js';
import '../scripts/mail.js';
import '../scripts/ads.js';
import '../scripts/simulation.js';
import '../scripts/browser-navigation.js';
import '../scripts/map.js';
import '../scripts/browser-ui.js';
import test from 'node:test';
import assert from 'node:assert/strict';

const {Network,LabSettings,Simulation,BrowserNavigation,browserView}=globalThis.InternetLab;
const create=features=>new Simulation(new Network(new LabSettings({features})));
function finish(s,expected='success') {
  const events=[];
  for(let n=0;s.status==='running'&&n<15000;n++){s.advanceFrame();events.push(...s.frame);}
  assert.equal(s.status,expected,s.current?.description);return events;
}
function web(s,extra={}) {assert(s.start('web',{address:'https://youtube.test/',...extra}));return finish(s);}
const kinds=s=>[...s.packets.values()].map(p=>p.kind);
const hasHandshake=s=>kinds(s).some(kind=>kind.startsWith('tls-'));

test('TLS handshake enables HTTPS, locks its dependency, and hiding the handshake keeps HTTPS',()=>{
  const simple=new LabSettings().toggle('https',true);assert(simple.has('https'));assert(!simple.has('tls'));
  const advanced=new LabSettings().toggle('tls',true);assert(advanced.has('https'));assert(advanced.has('tls'));
  assert.deepEqual(advanced.requiredBy('https').map(f=>f.id),['tls']);assert(advanced.toggle('https',false).has('https'));
  const hidden=advanced.toggle('tls',false);assert(hidden.has('https'));assert(!hidden.has('tls'));
  assert(!hidden.toggle('https',false).has('https'));
  const old=new LabSettings({features:['tls']});assert(old.has('https'));assert(old.toggle('tls',false).has('https'));
  const restored=new LabSettings(advanced.toJSON());assert(restored.has('https'));assert(restored.has('tls'));
});

test('HTTP, simple HTTPS and detailed TLS carry the same form with two, two and five packets independently of DNS',()=>{
  for(const dns of [false,true])for(const mode of ['http','https','tls']) {
    const s=create([...(mode==='http'?[]:[mode]),...(dns?['dns']:[])]),message='Stejný vzkaz 🐎';
    const events=web(s,{method:'POST',message}),secure=mode!=='http';
    assert.deepEqual(kinds(s),[...(dns?['dns-query','dns-response']:[]),...(mode==='tls'?['tls-client-hello','tls-server-response','tls-finished']:[]),...(secure?['https-request','https-response']:['http-request','http-response'])]);
    assert.equal(s.net.browser.receipt,message);assert.equal(s.net.server.lastRequest.message,message);
    assert.equal(s.net.browser.loadedSecure,secure);assert.equal(s.net.browser.certificateVerified,secure);
    assert.equal(events.some(e=>e.kind==='tls-verify'),mode==='tls');
    const request=[...s.packets.values()].find(p=>p.kind.endsWith('request'));
    assert.equal(request.initialHeader.dport,secure?443:80);
    assert.equal(!!request.payload.record,secure);
    if(secure)assert(!JSON.stringify(request.payload).includes(message));
  }
});

test('Simple HTTPS preserves browser history and protocol selection; explicit HTTP stays readable even with handshake enabled',()=>{
  for(const mode of ['https','tls']) {
    const s=create([mode]),nav=new BrowserNavigation(s.net),ui={browserNavigation:nav,address:''};
    assert(s.start('web',{address:'https://youtube.test/'}));nav.sync(s);finish(s);nav.sync(s);
    assert.equal(nav.active('laptop').url,'https://youtube.test/');assert(s.net.browser.certificateVerified);
    nav.state('laptop').panel='menu';
    const html=browserView(s.net,s,ui);assert(html.includes('data-web-protocol="http"'));assert(html.includes('data-web-protocol="https"'));
    assert(s.repeat());finish(s);assert.equal(hasHandshake(s),mode==='tls');
    web(s,{address:'http://youtube.test/',method:'POST',message:'Čitelný HTTP vzkaz'});
    assert.deepEqual(kinds(s),['http-request','http-response']);assert.equal(s.net.browser.loadedSecure,false);
  }
});

test('Simple HTTPS still authenticates the server and rejects altered protected records',()=>{
  for(const change of [{valid:false},{trusted:false},{name:'jina.test'}]) {
    const s=create(['https']);Object.assign(s.net.server.certificate,change);
    assert(s.start('web',{address:'https://youtube.test/',method:'POST',message:'Nesmí odejít'}));finish(s,'failed');
    assert(!hasHandshake(s));assert.equal(s.net.server.lastRequest,null);assert.equal(s.net.browser.certificateVerified,false);
    assert(!kinds(s).includes('https-request'));
  }
  for(const kind of ['https-request','https-response']) {
    const s=create(['https']);assert(s.start('web',{address:'https://youtube.test/',method:'POST',message:'Chráněný obsah'}));
    for(let n=0;!kinds(s).includes(kind)&&n<1500;n++)s.advance();
    const p=[...s.packets.values()].find(p=>p.kind===kind);assert(p);p.payload.record.data[0]^=1;
    finish(s,'failed');assert(!hasHandshake(s));assert.equal(s.net.browser.receipt,'');
  }
});

test('Simple HTTPS protects cookies, account and privacy requests without handshake packets',()=>{
  const s=create(['https','cookies']);web(s);web(s);
  assert(s.webRequest.cookie);assert(s.net.server.cookies.last.returning);assert(!hasHandshake(s));
  const a=s.auth.state.accounts.get('ctenar1');s.net.browser.cookies.session=s.auth.cookie(s.auth.issue(a));
  for(const extra of [{authOp:'status'},{privacyOp:'read'}]) {
    web(s,extra);assert.equal(s.webReply.status,200);assert.deepEqual(kinds(s),['https-request','https-response']);
  }
});

test('Simple HTTPS keeps partner and advertising requests separate and protected',()=>{
  const s=create(['https','ads']);web(s,{address:'https://obchod.test/?tema=hudba'});
  assert.deepEqual(kinds(s),['https-request','https-response','https-request','https-response']);
  assert(s.net.browser.adPage.ad);assert(s.net.ads.clients.laptop.cookie.secure);assert(!s.net.featureEnabled('tls'));
  const requests=[...s.packets.values()].filter(p=>p.kind==='https-request');
  assert.deepEqual(requests.map(p=>p.destination),['shop','ads']);assert(requests.every(p=>p.payload.record));
});

test('Mail and website administration keep their prepared protected connections with HTTPS alone',()=>{
  const s=create(['https','hacker']);assert(s.start('phish-send',{device:'hacker',target:'laptop'}));finish(s);
  assert([...s.packets.values()].every(p=>p.payload.record));assert(!hasHandshake(s));
  assert(s.start('mail-check',{device:'laptop'}));finish(s);assert([...s.packets.values()].every(p=>p.payload.record));
  const address=s.net.phishing.clients.laptop.inbox.link;web(s,{address,method:'POST',phishLogin:true});
  assert.equal(s.net.phishing.captures.size,1);assert.deepEqual(kinds(s),['https-request','https-response']);
  assert(s.start('phish-results',{device:'hacker'}));finish(s);
  assert.equal(s.net.phishing.hacker.results.length,1);assert([...s.packets.values()].every(p=>p.payload.record));assert(!hasHandshake(s));
});
