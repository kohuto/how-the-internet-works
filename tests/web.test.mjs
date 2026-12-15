import '../scripts/network.js';
import '../scripts/cloud.js';
import '../scripts/media.js';
import '../scripts/web.js';
import '../scripts/vpn.js';
import '../scripts/phishing.js';
import '../scripts/mitm.js';import '../scripts/mail.js';import '../scripts/privacy.js';import '../scripts/auth.js';import '../scripts/ads.js';import '../scripts/simulation.js';
import test from 'node:test';
import assert from 'node:assert/strict';
const {Simulation,webAddress,requestText,responseText,responseBody}=globalThis.InternetLab;
function finish(sim) {
  const events=[];for(let i=0;i<1000&&sim.status==='running';i++){sim.advance();events.push(structuredClone(sim.current));}
  assert.notEqual(sim.status,'running');return events;
}
function until(sim,predicate) {for(let i=0;i<1000&&sim.status==='running'&&!predicate();i++)sim.advance();assert(predicate());}
function run(sim,secure=true,extra={}) {assert(sim.start('web',{address:`${secure?'https':'http'}://youtube.test`,...extra}));return finish(sim);}
const post={method:'POST',message:'Tajný vzkaz: Žluťoučký kůň 🙂'};

test('HTTP and HTTPS use the same page and server; TLS completes before any protected HTTP request',()=> {
  const sim=new Simulation();run(sim,false);const page=sim.net.browser.content;
  assert.equal(sim.net.browser.loadedSecure,false);
  const events=run(sim),origins=events.filter(e=>e.kind==='origin').map(e=>e.packet.kind);
  assert.deepEqual(origins,['tls-client-hello','tls-server-response','tls-finished','https-request','https-response']);
  assert.equal(sim.net.browser.content,page);assert.equal(sim.net.browser.loadedSecure,true);assert.equal(sim.net.browser.certificateVerified,true);
  const request=events.findIndex(e=>e.kind==='origin'&&e.packet.kind==='https-request');
  assert(request>events.findIndex(e=>e.kind==='deliver'&&e.packet.kind==='tls-finished'));
  const packets=[...sim.packets.values()];assert(packets.filter(p=>p.source==='laptop').every(p=>p.initialHeader.dport===443));
  assert(packets.filter(p=>p.source==='web').every(p=>p.initialHeader.sport===443));
});

test('A fresh HTTPS visit keeps ordinary DNS and SNI visible while request and response stay opaque',()=> {
  const sim=new Simulation();run(sim,true,post);assert.equal(sim.status,'success');
  const packets=[...sim.packets.values()];assert(packets.some(p=>p.kind==='dns-query'&&p.payload.name==='youtube.test'));
  assert(packets.find(p=>p.kind==='tls-client-hello').payload.publicText.includes('youtube.test'));
  const protectedPackets=packets.filter(p=>p.payload.record);
  assert.equal(protectedPackets.length,4);
  for(const p of protectedPackets){assert(!JSON.stringify(p).includes(post.message));assert(!JSON.stringify(p.payload).includes('/vzkaz'));}
  assert.equal(sim.net.server.lastRequest.message,post.message);assert.equal(sim.net.browser.receipt,post.message);
});

test('HTTP form data is readable in both directions but the server receives it only on actual delivery',()=> {
  const sim=new Simulation();sim.start('web',{address:'http://youtube.test',...post});
  until(sim,()=>[...sim.packets.values()].some(p=>p.kind==='http-request'));
  const p=[...sim.packets.values()].find(p=>p.kind==='http-request');
  assert.equal(sim.net.server.lastRequest,null);assert.equal(p.initialHeader.dport,80);assert(requestText(p.payload).includes(post.message));
  until(sim,()=>sim.net.server.lastRequest!==null);assert.equal(sim.net.browser.receipt,'');
  assert(responseText([...sim.packets.values()].find(p=>p.kind==='http-response').payload).includes(post.message));
  finish(sim);assert.equal(sim.net.browser.receipt,post.message);assert.equal(sim.net.browser.loadedSecure,false);
});

test('HTTPS decrypts on endpoints; the server sees the form before the client receives confirmation',()=> {
  const sim=new Simulation();sim.start('web',{address:'https://youtube.test',...post});
  until(sim,()=>sim.current?.kind==='deliver'&&sim.current.packet.kind==='https-request');
  assert.equal(sim.net.server.lastRequest,null);assert.equal(sim.net.browser.receipt,'');
  assert.equal(sim.advance().kind,'web-decrypt-request');assert.equal(sim.net.server.lastRequest.message,post.message);assert.equal(sim.net.browser.tlsPhase,'processing');
  until(sim,()=>sim.current?.kind==='deliver'&&sim.current.packet.kind==='https-response');
  assert.equal(sim.net.browser.receipt,'');assert.equal(sim.net.browser.content,null);
  sim.advance();assert.equal(sim.status,'success');assert.equal(sim.net.browser.receipt,post.message);
});

test('Expired, untrusted or wrong-domain certificates prevent sending the form; HTTP still works',()=> {
  for(const change of [{valid:false},{trusted:false},{name:'jiny-web.test'}]) {
    const sim=new Simulation();Object.assign(sim.net.server.certificate,change);run(sim,true,post);
    assert.equal(sim.status,'failed');assert.equal(sim.net.server.lastRequest,null);assert.equal(sim.net.browser.certificateVerified,false);
    assert(![...sim.packets.values()].some(p=>p.kind==='https-request'));assert(sim.net.browser.error.includes('certifikát'));
    run(sim,false,post);assert.equal(sim.status,'success');assert.equal(sim.net.browser.receipt,post.message);
    Object.assign(sim.net.server.certificate,{valid:true,trusted:true,name:'youtube.test'});run(sim,true,post);assert.equal(sim.status,'success');
  }
});

test('Modified protected request or response fails integrity checks without exposing a new result',()=> {
  for(const kind of ['https-request','https-response','tls-server-response']) {
    const sim=new Simulation();run(sim,false);const previous=sim.net.browser.content;sim.net.server.lastRequest=null;
    sim.start('web',{address:'https://youtube.test',...post});
    until(sim,()=>[...sim.packets.values()].some(p=>p.kind===kind));
    const p=[...sim.packets.values()].find(p=>p.kind===kind);p.payload.record.data[3]^=1;
    finish(sim);assert.equal(sim.status,'failed');assert(sim.net.browser.error.includes('integrity'));
    assert.equal(sim.net.browser.receipt,'');assert.equal(sim.net.browser.content,previous);
    if(kind!=='https-response')assert.equal(sim.net.server.lastRequest,null);
    assert(sim.repeat());finish(sim);assert.equal(sim.status,'success');assert.equal(sim.net.browser.receipt,post.message);
  }
});

test('HTTPS handshake and response use observed NAT mappings and monotonically increasing SEQ',()=> {
  const sim=new Simulation();run(sim,true,post);assert.equal(sim.status,'success');
  const packets=[...sim.packets.values()].filter(p=>p.connection==='https'),out=packets.filter(p=>p.source==='laptop'),back=packets.filter(p=>p.source==='web');
  assert(out.every(p=>p.src==='192.0.2.1'));
  assert(back.every(p=>p.initialHeader.dst==='192.0.2.1'&&p.initialHeader.dport===out[0].sport&&p.dst==='192.168.10.10'&&p.dport===51000));
  for(const direction of [out,back])for(let i=1;i<direction.length;i++)assert(direction[i].seq>direction[i-1].seq);
  assert.equal(sim.net.nat.home.rows.filter(r=>r.remotePort===443).length,1);
});

test('A lost NAT binding on return prevents a response from being rendered and retry restores it',()=> {
  const sim=new Simulation();sim.start('web',{address:'https://youtube.test',...post});
  until(sim,()=>[...sim.packets.values()].some(p=>p.kind==='https-response'));sim.net.clearNat('home');finish(sim);
  assert.equal(sim.status,'failed');assert.equal(sim.net.browser.content,null);assert.equal(sim.net.browser.receipt,'');
  assert.equal(sim.net.server.lastRequest.message,post.message);assert(sim.repeat());finish(sim);assert.equal(sim.status,'success');
});

test('HTTPS works through laptop Wi-Fi and both phone accesses and fails with the selected path down',()=> {
  for(const [device,mode,link] of [['laptop','wifi','laptop-wifi'],['phone','wifi','phone-wifi'],['phone','cellular','phone-bts-lipova']]) {
    const sim=new Simulation();sim.net.setAccess(device,mode);const events=run(sim,true,{device,...post});
    assert.equal(sim.status,'success');assert.equal(sim.net.browserFor(device).receipt,post.message);
    assert(events.some(e=>e.kind==='hop'&&e.link===link));
    sim.net.toggleLink(link);if(mode==='cellular')sim.net.toggleNode('bts-park');run(sim,true,{device,...post});assert.equal(sim.status,'failed');
    assert.equal(sim.net.browserFor(device).receipt,post.message,'Previously delivered receipt is preserved with old content');
  }
});

test('Changing access during TLS stops the old session; repeating uses a new session and address',()=> {
  const sim=new Simulation();sim.start('web',{address:'https://youtube.test',...post});until(sim,()=>sim.net.browser.certificateVerified);
  const session=sim.tls.id;sim.net.setAccess('laptop','wifi');sim.connectionChanged('laptop');assert.equal(sim.status,'failed');
  assert(sim.repeat());finish(sim);assert.equal(sim.status,'success');assert.notEqual(sim.tls.id,session);
  assert.equal([...sim.packets.values()].find(p=>p.kind==='https-request').initialHeader.src,'192.168.10.11');
});

test('Encrypted response snapshots server content when decrypted request is processed, not at display time',()=> {
  const sim=new Simulation();sim.start('web',{address:'https://youtube.test',...post});
  until(sim,()=>sim.current?.kind==='web-decrypt-request');const title=sim.net.server.title;
  sim.net.server.title='Pozdější změna';sim.net.server.revision++;finish(sim);
  assert.equal(sim.net.browser.content,title);assert.equal(sim.net.browser.revision,1);
  assert(sim.repeat());finish(sim);assert.equal(sim.net.browser.content,'Pozdější změna');assert.equal(sim.net.browser.receipt,post.message);
});

test('Web addresses are bounded to the model, both schemes share DNS, and UTF-8 form survives transport',()=> {
  for(const input of ['javascript:alert(1)','https://cizi.test','https://youtube.test/cizi','youtube.test.evil'])assert.equal(webAddress(input),null);
  assert.equal(webAddress(' HTTPS://YOUTUBE.TEST/ ').secure,true);assert.equal(webAddress('youtube.test/').secure,false);
  const sim=new Simulation(),message='漢'.repeat(160);run(sim,true,{method:'POST',message});assert.equal(sim.status,'success');assert.equal(sim.net.browser.receipt,message);
  const events=run(sim,false);assert(!events.some(e=>e.kind==='origin'&&e.packet.kind==='dns-query'));
});

test('The library file exists before browsing and survives a server power outage',()=>{
  const sim=new Simulation(),file=sim.net.server.files['index.html'];
  assert.equal(file.name,'index.html');assert.equal(file.mediaType,'text/html; charset=utf-8');
  assert.equal(file.content.title,'Videa pro tebe');
  assert.equal(sim.net.browser.pageDocument,null);assert.equal(sim.net.browser.content,null);
  sim.net.toggleNode('web');run(sim,false);assert.equal(sim.status,'failed');
  assert.equal(sim.net.server.files['index.html'],file);assert.equal(sim.net.browser.pageDocument,null);
  sim.net.toggleNode('web');run(sim,false);assert.equal(sim.status,'success');
  assert.deepEqual(sim.net.browser.pageDocument,file.content);
});

test('HTTP and HTTPS deliver a separate copy of the stored library document',()=>{
  for(const secure of [false,true]){
    const sim=new Simulation(),file=sim.net.server.files['index.html'];
    file.content.description='Text uložený pouze na serveru 🙂';
    sim.start('web',{address:`${secure?'https':'http'}://youtube.test/`});
    until(sim,()=>[...sim.packets.values()].some(p=>p.kind===(secure?'https-response':'http-response')));
    assert.equal(sim.net.browser.pageDocument,null,'The document is not displayed before the response is processed');
    finish(sim);assert.equal(sim.status,'success');
    const reply=secure?sim.webReply:[...sim.packets.values()].find(p=>p.kind==='http-response').payload;
    assert.equal(reply.fileName,file.name);assert.deepEqual(sim.net.browser.pageDocument,file.content);
    assert.notEqual(sim.net.browser.pageDocument,file.content);
    assert.equal(reply.bodyBytes,new TextEncoder().encode(responseBody(reply)).length);
    assert(responseText(reply).includes('Content-Type: text/html; charset=utf-8'));
    assert(responseBody(reply).includes('<h1>Videa pro tebe</h1>'));
    assert(responseBody(reply).includes(file.content.description));
    assert(responseBody(reply).includes(`Identifikátor: ${reply.visitor.id} · načtení stránky: ${reply.visitor.loads}`));
    if(secure)assert(!JSON.stringify([...sim.packets.values()]).includes(file.content.description));
    else assert([...sim.packets.values()].some(p=>p.kind==='http-response'&&responseText(p.payload).includes(file.content.description)));
  }
});

test('A document response snapshots the server file and later server changes cannot alter the received copy',()=>{
  for(const secure of [false,true]){
    const sim=new Simulation(),file=sim.net.server.files['index.html'];
    sim.start('web',{address:`${secure?'https':'http'}://youtube.test/`});
    until(sim,()=>[...sim.packets.values()].some(p=>p.kind===(secure?'https-response':'http-response')));
    const reply=secure?sim.webReply:[...sim.packets.values()].find(p=>p.kind==='http-response').payload;
    const sent=structuredClone(reply.document);
    file.content.title='Pozdější nadpis';file.content.description='Pozdější text';
    finish(sim);assert.deepEqual(sim.net.browser.pageDocument,sent);
    run(sim,secure);assert.deepEqual(sim.net.browser.pageDocument,file.content);
  }
});

test('Library HTML escapes stored text and submitted messages without changing their delivered values',()=>{
  const sim=new Simulation(),file=sim.net.server.files['index.html'];
  file.content.title='<img src=x onerror=alert(1)>';file.content.description='YouTube & čtenáři';
  run(sim,false,{method:'POST',message:'<script>ukázka</script>'});assert.equal(sim.status,'success');
  const html=responseBody([...sim.packets.values()].find(p=>p.kind==='http-response').payload);
  assert(!html.includes('<img'));assert(!html.includes('<script>'));
  assert(html.includes('&lt;img'));assert(html.includes('YouTube &amp; čtenáři'));
  assert.equal(sim.net.browser.content,file.content.title);
  assert.equal(sim.net.browser.receipt,'<script>ukázka</script>');
});
