import '../scripts/network.js';import '../scripts/settings.js';import '../scripts/cloud.js';import '../scripts/media.js';
import '../scripts/web.js';import '../scripts/privacy.js';import '../scripts/auth.js';import '../scripts/vpn.js';
import '../scripts/phishing.js';import '../scripts/mitm.js';import '../scripts/mail.js';import '../scripts/ads.js';
import '../scripts/whatsapp.js';import '../scripts/arcade-lesson.js';import '../scripts/arcade-games.js';import '../scripts/simulation.js';
import '../scripts/map.js';import '../scripts/packet-ui.js';
import '../scripts/cloud-ui.js';
import test from 'node:test';
import assert from 'node:assert/strict';

const {Network,LabSettings,Simulation,ARCADE_HOST,ARCADE_SERVER,ARCADE_DEMO_ACCOUNT,arcadeGame,filesApp,cloudApp}=globalThis.InternetLab;
const model=(features=['arcade'])=>new Simulation(new Network(new LabSettings({features})));
const address=(path='/',secure=false)=>`${secure?'https':'http'}://${ARCADE_HOST}${path}`;
function until(sim,done) {
  for(let i=0;i<1000&&sim.status==='running'&&!done();i++)sim.advanceStep();
  assert(done(),sim.current?.description);
}
const finish=sim=>until(sim,()=>sim.status!=='running');
function open(sim,path,secure=false) {
  assert(sim.start('web',{device:'laptop',address:address(path,secure)}));
  finish(sim);
}

test('Games are optional and browsing their catalog does not download or run a game',()=>{
  const base=model([]);
  assert(!base.net.arcade);
  open(base,'/');assert.equal(base.status,'failed');
  const sim=model(['arcade','dns','tls']);
  assert.equal(sim.net.dnsRecords['hry-ke-stazeni.test'],sim.net.nodes[ARCADE_SERVER].ip);
  open(sim,'/',true);
  assert.equal(sim.status,'success');
  assert.equal(sim.browser().pageType,'arcade');
  assert.equal(sim.browser().loadedHost,'hry-ke-stazeni.test');
  assert.equal(sim.browser().content,'Hry ke stažení');
  assert(sim.browser().loadedSecure);
  assert(sim.browser().certificateVerified);
  assert([...sim.packets.values()].some(p=>p.kind==='tls-client-hello'&&p.destination===ARCADE_SERVER));
  assert.deepEqual(sim.net.arcade.downloads,[]);
  assert.equal(sim.net.arcade.launch('blocks'),false);
});

test('Downloaded games affect the notebook’s ordinary Files list offline, including documents created by the user',()=>{
  const sim=model(['arcade','cloud']),{net}=sim,lesson=net.arcade;
  assert(sim.start('web',{device:'laptop',address:address('/stahnout/blocks')}));
  until(sim,()=>[...sim.packets.values()].some(p=>p.kind==='http-response'));
  assert.deepEqual(lesson.downloads,[]);
  sim.net.toggleLink('laptop-switch');finish(sim);
  assert.equal(sim.status,'failed');
  assert.deepEqual(lesson.downloads,[]);
  sim.net.toggleLink('laptop-switch');
  open(sim,'/stahnout/blocks');open(sim,'/stahnout/maze');
  assert.deepEqual(lesson.downloads,['blocks','maze']);
  const own=net.cloud.saveLocal('laptop',{name:'Vlastní poznámky.txt',content:'Moje poznámky'});
  const ui={files:{laptop:{view:'files',editorKey:0}},cloud:{laptop:{view:'files',remoteId:null,uploadOpen:true,uploadId:own.id}}};
  const list=()=>filesApp(net,sim,ui,'laptop');
  const picker=()=>cloudApp(net,sim,ui,'laptop');
  const source=structuredClone(net.cloud.local.laptop);
  assert(list().includes('Plán výletu.txt'));
  assert(list().includes('tetris.hra'));
  assert(list().includes(`data-files-open="${own.id}"`));
  assert(picker().includes(`data-cloud-pick="${own.id}"`));
  assert(!list().includes('Dokumenty pokusu'));

  net.setAccess('laptop','offline');
  assert(lesson.launch('blocks',net.cloud.local.laptop));
  assert(source.every(file=>net.localFileState('laptop',file.id)==='locked'));
  assert(list().includes(own.name)&&list().includes('Zašifrováno'));
  assert(!list().includes(`data-files-open="${own.id}"`));
  assert(!picker().includes(own.name));

  assert(lesson.launch('maze',net.cloud.local.laptop));
  assert(source.every(file=>net.localFileState('laptop',file.id)==='missing'));
  assert(!list().includes(own.name));
  assert(!list().includes('Plán výletu.txt'));
  assert(!picker().includes(own.name));
  assert(list().includes('pacman.hra'));
  assert.equal(sim.status,'success','Launching a downloaded game does not start a network transfer');
  assert.equal(net.localFileState('friend',net.cloud.local.friend[0].id),'ready');
  assert.deepEqual(net.cloud.local.laptop,source,'Document contents are simulated and left intact');
  const fresh=model();
  assert.equal(fresh.net.localFileState('laptop',source[0].id),'ready');
});

test('The profile demonstration sends fixed fictional data and the server sees it only after delivery',()=>{
  const sim=model(),lesson=sim.net.arcade;
  assert(!sim.start('arcade-demo',{device:'laptop'}));
  open(sim,'/stahnout/snake');assert(lesson.launch('snake',sim.net.cloud.local.laptop));
  sim.net.setAccess('laptop','offline');
  assert(sim.start('arcade-demo',{device:'laptop'}));finish(sim);
  assert.equal(lesson.demoStatus,'failed');
  assert.equal(lesson.demoReceived,false);
  sim.net.setAccess('laptop','cable');
  assert(sim.start('arcade-demo',{device:'laptop',arbitrary:'unused'}));
  until(sim,()=>sim.packets.size>0);
  assert.equal(lesson.demoReceived,false);
  const [packet]=sim.packets.values();
  assert.deepEqual(packet.payload,ARCADE_DEMO_ACCOUNT);
  assert.equal(packet.destination,ARCADE_SERVER);
  assert.match(globalThis.InternetLab.packetView(sim.net,packet),/Hráč z Lipova\s+Ukázkové přihlášení/);
  finish(sim);
  assert.equal(lesson.demoStatus,'received');
  assert.equal(lesson.demoReceived,true);
  assert(!sim.start('arcade-demo',{device:'laptop'}));
  assert(lesson.launch('snake',sim.net.cloud.local.laptop));
  assert.equal(lesson.demoStatus,'idle');
  assert.equal(lesson.demoReceived,true);
  assert(sim.start('arcade-demo',{device:'laptop'}));finish(sim);
  assert.equal(lesson.demoStatus,'received');
});

test('Each original board responds to its own game controls',()=>{
  const blocks=arcadeGame('blocks'),initial=blocks.board();
  const next=blocks.nextPiece();
  blocks.move('left');
  assert.notDeepEqual(initial,blocks.board());
  for(let tick=0;tick<blocks.height;tick++)blocks.tick();
  assert(blocks.score>=10);
  assert.equal(blocks.piece.tone,next.tone);
  assert.deepEqual(blocks.piece.cells,next.cells);
  const maze=arcadeGame('maze');
  maze.move('up');maze.move('up');
  assert.equal(maze.score,110);
  maze.move('down');maze.move('up');
  assert.equal(maze.score,110);
  const snake=arcadeGame('snake');
  for(let tick=0;tick<4;tick++)snake.tick();
  assert.equal(snake.score,100);
  assert.equal(snake.parts.length,4);
});
