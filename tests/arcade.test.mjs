import '../js/network.js';import '../js/settings.js';import '../js/cloud.js';import '../js/media.js';
import '../js/web.js';import '../js/privacy.js';import '../js/auth.js';import '../js/vpn.js';
import '../js/phishing.js';import '../js/mitm.js';import '../js/mail.js';import '../js/ads.js';
import '../js/whatsapp.js';import '../js/arcade-lesson.js';import '../js/arcade-games.js';import '../js/simulation.js';
import '../js/map.js';import '../js/packet-ui.js';
import test from 'node:test';
import assert from 'node:assert/strict';

const {Network,LabSettings,Simulation,ARCADE_HOST,ARCADE_SERVER,ARCADE_DEMO_ACCOUNT,arcadeGame}=globalThis.InternetLab;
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
  assert.equal(sim.net.dnsRecords[ARCADE_HOST],sim.net.nodes[ARCADE_SERVER].ip);
  open(sim,'/',true);
  assert.equal(sim.status,'success');
  assert.equal(sim.browser().pageType,'arcade');
  assert(sim.browser().loadedSecure);
  assert([...sim.packets.values()].some(p=>p.kind==='tls-client-hello'&&p.destination===ARCADE_SERVER));
  assert.deepEqual(sim.net.arcade.downloads,[]);
  assert.equal(sim.net.arcade.launch('blocks'),false);
});

test('A game is saved only after its response arrives; local document effects work offline and are recoverable',()=>{
  const sim=model(),lesson=sim.net.arcade;
  assert(sim.start('web',{device:'laptop',address:address('/stahnout/blocks')}));
  until(sim,()=>[...sim.packets.values()].some(p=>p.kind==='http-response'));
  assert.deepEqual(lesson.downloads,[]);
  sim.net.toggleLink('laptop-switch');finish(sim);
  assert.equal(sim.status,'failed');
  assert.deepEqual(lesson.downloads,[]);
  sim.net.toggleLink('laptop-switch');
  open(sim,'/stahnout/blocks');open(sim,'/stahnout/maze');
  assert.deepEqual(lesson.downloads,['blocks','maze']);
  assert.deepEqual(Object.values(lesson.documents),['ready','ready','ready']);
  lesson.backup();
  sim.net.setAccess('laptop','offline');
  assert(lesson.launch('blocks'));
  assert.equal(lesson.documents.plan,'locked');
  assert(lesson.launch('maze'));
  assert.equal(lesson.documents.notes,'missing');
  assert.equal(sim.status,'success','Launching a downloaded game does not start a network transfer');
  assert.equal(sim.net.cloud.local.laptop[0].name,'Poznámky k projektu.txt');
  lesson.restore();
  assert.deepEqual(Object.values(lesson.documents),['ready','ready','ready']);
});

test('The profile demonstration sends fixed fictional data and the server sees it only after delivery',()=>{
  const sim=model(),lesson=sim.net.arcade;
  assert(!sim.start('arcade-demo',{device:'laptop'}));
  open(sim,'/stahnout/snake');assert(lesson.launch('snake'));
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
  lesson.reset();
  assert.deepEqual(lesson.downloads,[]);
  assert.equal(lesson.demoReceived,false);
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
