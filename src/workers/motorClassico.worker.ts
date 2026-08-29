/// <reference lib="webworker" />
import { Chess, type Move } from 'chess.js';

interface Pedido { id: string; fen: string; profundidade: number; aleatoriedade: number }
const valores: Record<string, number> = { p:100, n:320, b:335, r:500, q:900, k:20000 };
const centro = new Set(['c3','d3','e3','f3','c4','d4','e4','f4','c5','d5','e5','f5','c6','d6','e6','f6']);

function avaliar(jogo: Chess): number {
  if (jogo.isCheckmate()) return jogo.turn()==='w' ? -100000 : 100000;
  if (jogo.isDraw()) return 0;
  let total=0;
  for(const rank of ['1','2','3','4','5','6','7','8']) for(const file of ['a','b','c','d','e','f','g','h']) {
    const casa=`${file}${rank}` as Parameters<Chess['get']>[0]; const peca=jogo.get(casa); if(!peca) continue;
    let valor=valores[peca.type]; if(centro.has(casa)) valor+=peca.type==='p'?14:8; if(peca.type==='p') valor+=(peca.color==='w'?Number(rank)-2:7-Number(rank))*5;
    total+=peca.color==='w'?valor:-valor;
  }
  total+=(jogo.turn()==='w'?1:-1)*jogo.moves().length*1.5;
  return total;
}
function ordenar(movimentos: Move[]): Move[] { return [...movimentos].sort((a,b)=>((b.captured?valores[b.captured]:0)+(b.promotion?valores[b.promotion]:0)+(b.san.includes('+')?35:0))-((a.captured?valores[a.captured]:0)+(a.promotion?valores[a.promotion]:0)+(a.san.includes('+')?35:0))); }
function busca(jogo:Chess,profundidade:number,alfa:number,beta:number):number{
  if(profundidade<=0||jogo.isGameOver())return avaliar(jogo); const max=jogo.turn()==='w'; let melhor=max?-Infinity:Infinity;
  for(const movimento of ordenar(jogo.moves({verbose:true}))){ jogo.move(movimento); const nota=busca(jogo,profundidade-1,alfa,beta); jogo.undo(); if(max){melhor=Math.max(melhor,nota);alfa=Math.max(alfa,melhor);}else{melhor=Math.min(melhor,nota);beta=Math.min(beta,melhor);} if(beta<=alfa)break; }
  return melhor;
}
self.onmessage=(evento:MessageEvent<Pedido>)=>{ const {id,fen,profundidade,aleatoriedade}=evento.data; try{ const jogo=new Chess(fen); const max=jogo.turn()==='w'; const candidatos:Array<{uci:string;nota:number}>=[]; for(const movimento of ordenar(jogo.moves({verbose:true}))){jogo.move(movimento);const nota=busca(jogo,Math.max(0,profundidade-1),-Infinity,Infinity);jogo.undo();candidatos.push({uci:`${movimento.from}${movimento.to}${movimento.promotion||''}`,nota});} candidatos.sort((a,b)=>max?b.nota-a.nota:a.nota-b.nota); const faixa=Math.max(1,Math.min(candidatos.length,1+Math.round(aleatoriedade*5))); const indice=aleatoriedade>0?Math.floor(Math.random()*faixa):0; self.postMessage({id,jogada:candidatos[indice]?.uci||null}); }catch{self.postMessage({id,jogada:null});} };
export {};
