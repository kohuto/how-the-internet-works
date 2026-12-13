/* Original, small arcade games. Game input is used only for movement on the board. */
(() => {
  'use strict';
  const empty = (width,height)=>Array.from({length:height},()=>Array(width).fill(''));
  const step = {left:[-1,0], right:[1,0], up:[0,-1], down:[0,1]};
  const PIECES=[
    [[0,0],[1,0],[2,0],[1,1],[1,2]],
    [[0,0],[1,0],[1,1]],
    [[0,0],[1,0],[2,0],[3,0]],
    [[0,0],[0,1],[1,1],[2,1]],
    [[0,0],[1,0],[1,1],[2,1]],
    [[0,0],[1,0],[0,1],[1,1]]
  ];

  class OrbitalBlocks {
    constructor() {
      this.width=9;
      this.height=16;
      this.delay=580;
      this.score=0;
      this.lines=0;
      this.over=false;
      this.grid=empty(this.width,this.height);
      this.serial=0;
      this.spawn();
    }
    spawn() {
      const piece=this.nextPiece();
      this.serial++;
      this.piece={...piece,x:3,y:0};
      this.over=!this.fits(this.piece.cells,this.piece.x,this.piece.y);
    }
    nextPiece() {
      const index=this.serial%PIECES.length;
      return {cells:PIECES[index],tone:'tone-'+(1+index)};
    }
    fits(cells,x,y) {
      return cells.every(([dx,dy])=>x+dx>=0&&x+dx<this.width&&y+dy<this.height&&!this.grid[y+dy][x+dx]);
    }
    tick() {
      const {cells,x,y,tone}=this.piece;
      if(this.fits(cells,x,y+1)){this.piece.y++;return;}
      for(const [dx,dy] of cells)this.grid[y+dy][x+dx]=tone;
      const rows=this.grid.filter(row=>row.some(cell=>!cell));
      const cleared=this.height-rows.length;
      this.score+=10+cleared*100;
      this.lines+=cleared;
      this.grid=[...empty(this.width,cleared),...rows];
      this.spawn();
    }
    move(action) {
      const {x,y,cells}=this.piece;
      if(action==='left'||action==='right') {
        const next=x+step[action][0];
        if(this.fits(cells,next,y))this.piece.x=next;
      } else if(action==='up') {
        const height=Math.max(...cells.map(([,cy])=>cy));
        const rotated=cells.map(([cx,cy])=>[height-cy,cx]);
        const column=Math.min(x,this.width-1-Math.max(...rotated.map(([cx])=>cx)));
        if(this.fits(rotated,column,y))Object.assign(this.piece,{cells:rotated,x:column});
      } else if(action==='down')this.tick();
    }
    board() {
      const result=this.grid.map(row=>row.slice());
      if(!this.over)for(const [dx,dy] of this.piece.cells)result[this.piece.y+dy][this.piece.x+dx]=this.piece.tone;
      return result;
    }
  }

  const MAZE=[
    '#############',
    '#.....#.....#',
    '#.###.#.###.#',
    '#.#...+...#.#',
    '#.#.##.##.#.#',
    '#.+...@...+.#',
    '#.#.##.##.#.#',
    '#.#...+...#.#',
    '#.###.#.###.#',
    '#.....#.....#',
    '#############'
  ];
  const mazeWalls=MAZE.map((row,y)=>Array.from(row,(cell,x)=>{
    if(cell!=='#')return '';
    const edges=Object.entries(step)
      .filter(([, [dx,dy]])=>MAZE[y+dy]?.[x+dx]&&MAZE[y+dy][x+dx]!=='#')
      .map(([edge])=>'edge-'+edge);
    return ['wall',...edges].join(' ');
  }));
  const PATROL=[2,3,4,5,6,7,8,9,10,9,8,7,6,5,4,3];
  class FogBeacons {
    constructor() {
      this.width=MAZE[0].length;
      this.height=MAZE.length;
      this.delay=400;
      this.score=0;
      this.over=false;
      this.won=false;
      this.x=6;
      this.y=5;
      this.direction='right';
      this.guardStep=0;
      this.lights=new Map();
      MAZE.forEach((row,y)=>Array.from(row).forEach((cell,x)=>{
        if(cell==='.'||cell==='+')this.lights.set(`${x},${y}`,cell==='+'?'prize':'crumb');
      }));
    }
    guard() {
      return [PATROL[this.guardStep%PATROL.length],5];
    }
    tick() {
      this.guardStep++;
      this.checkGuard();
    }
    checkGuard() {
      const [x,y]=this.guard();
      if(this.x===x&&this.y===y)this.over=true;
    }
    move(action) {
      const [dx,dy]=step[action],x=this.x+dx,y=this.y+dy;
      const cell=MAZE[y]?.[x];
      if(!cell||cell==='#')return;
      this.x=x;this.y=y;this.direction=action;
      this.checkGuard();
      if(this.over)return;
      const key=`${x},${y}`,light=this.lights.get(key);
      if(light) {
        this.lights.delete(key);
        this.score+=light==='prize'?100:10;
      }
      if(!this.lights.size){this.won=true;this.over=true;}
    }
    board() {
      const result=mazeWalls.map(row=>row.slice());
      for(const [key,light] of this.lights) {
        const [x,y]=key.split(',').map(Number);
        result[y][x]=light;
      }
      const [x,y]=this.guard();
      result[y][x]='guard';
      result[this.y][this.x]='pilot facing-'+this.direction;
      return result;
    }
  }

  class OrbitalSnake {
    constructor() {
      this.width=13;
      this.height=11;
      this.delay=245;
      this.score=0;
      this.over=false;
      this.won=false;
      this.parts=[[4,5],[3,5],[2,5]];
      this.direction='right';
      this.next='right';
      this.power=[8,5];
    }
    move(action) {
      const [dx,dy]=step[this.direction],[nx,ny]=step[action];
      if(dx!==-nx||dy!==-ny)this.next=action;
    }
    tick() {
      this.direction=this.next;
      const [dx,dy]=step[this.direction],[hx,hy]=this.parts[0],x=hx+dx,y=hy+dy;
      const grow=x===this.power[0]&&y===this.power[1];
      const body=grow?this.parts:this.parts.slice(0,-1);
      if(x<0||y<0||x>=this.width||y>=this.height||body.some(([bx,by])=>x===bx&&y===by)){
        this.over=true;return;
      }
      this.parts.unshift([x,y]);
      if(!grow){this.parts.pop();return;}
      this.score+=100;
      const free=[];
      for(let row=1;row<this.height-1;row++)for(let col=1;col<this.width-1;col++) {
        if(!this.parts.some(([bx,by])=>bx===col&&by===row))free.push([col,row]);
      }
      if(!free.length){this.won=true;this.over=true;return;}
      this.power=free[Math.floor(Math.random()*free.length)];
    }
    board() {
      const result=empty(this.width,this.height);
      const [x,y]=this.power;
      result[y][x]='prize';
      this.parts.forEach(([col,row],index)=>{result[row][col]=index?'tail':'pilot facing-'+this.direction;});
      return result;
    }
  }

  function arcadeGame(id) {
    switch(id) {
      case 'blocks':return new OrbitalBlocks();
      case 'maze':return new FogBeacons();
      case 'snake':return new OrbitalSnake();
      default:return null;
    }
  }
  Object.assign(globalThis.InternetLab,{arcadeGame});
})();
