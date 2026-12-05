import { conectarEndpointProprio, descobrirEndpoint } from './endpointProprio';
import 'dotenv/config';
import { Chess } from 'chess.js';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createHash, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import type { ModeloAdministrativo, TipoAutenticacao, TipoProvedor } from '../src/types';
import { type LadoBench, rodarBenchmark } from './benchmark';
import { CASOS_BENCHESSMARK, executarCasoBenchessmark, localizarCaso } from './benchessmark';
import { encerrarLc0, obterMotorLc0, statusLc0, statusLc0Async } from './lc0';
import { conectarComChave, desconectarProvedor } from './conectar';
import { trocarCodigoOpenRouter } from './openrouter';
import { atualizarPrecos, estimarCustos, precoDoModelo } from './precos';
import { buscarModelos, escolherJogada } from './providers';
import {
  abandonarPartida,
  desafiar,
  entrarSala,
  enviarChat,
  jogarOnline,
  listarPartidasPublicas,
  obterPartida,
  pingSala,
  responderDesafio,
  sairSala
} from './sala';
import {
  CABECALHOS_AGENT,
  cabecalhosJsonAgent,
  definirCorAgente,
  definirNivelAgente,
  desistirAgente,
  moverAgente,
  novaPartidaAgente,
  obterEstadoAgente,
  obterTokenAgente,
  renderizarHtmlAgente,
  renderizarHtmlLive,
  tokenAgenteValido,
  voltarLanceAgente
} from './agent';
import { fenSchema } from './fen';
import { ErroHttp, limitarPorIp } from './limite';
import { motorStockfish } from './stockfish';
import { idPublico, lerBanco, novoId, publico, salvarBanco, type ProvedorInterno } from './store';

const app=express();
app.disable('x-powered-by');
app.use(express.json({limit:'256kb'}));
app.use((_req,res,next)=>{
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy','same-origin');
  res.setHeader('Cross-Origin-Embedder-Policy','require-corp');
  next();
});

/** ——— Agente HTTP (sem JS): controla partida por links ——— */
function cabecalhosEstadoAgente(estado:{gameId:string;version:number;status:string;processing?:boolean}){
  return {
    ...CABECALHOS_AGENT,
    'X-Agent-Game-Id': estado.gameId,
    'X-Agent-Version': String(estado.version),
    'X-Agent-Status': estado.status,
    'X-Agent-Processing': estado.processing ? '1' : '0'
  };
}
function responderAgenteHtml(res:Response,token:string,estado:Awaited<ReturnType<typeof obterEstadoAgente>>,status=200){
  res.status(status).set(cabecalhosEstadoAgente(estado)).send(renderizarHtmlAgente(token,estado));
}
function querJson(req:Request):boolean{
  if(req.query.format==='json')return true;
  const accept=req.header('accept')||'';
  return accept.includes('application/json')&&!accept.includes('text/html');
}
function redirecionarAgente(res:Response,token:string){
  res.set({'Cache-Control':'no-store, no-cache, must-revalidate',Pragma:'no-cache',Expires:'0'});
  res.redirect(303,`/agent/${encodeURIComponent(token)}`);
}
async function comTokenAgente(req:Request,res:Response,fn:(token:string)=>Promise<void>){
  const token=String(req.params.token||'');
  if(!tokenAgenteValido(token)){
    if(querJson(req))return void res.status(404).set(cabecalhosJsonAgent()).json({mensagem:'Token inválido.'});
    return void res.status(404).set(CABECALHOS_AGENT).type('html').send('<!DOCTYPE html><html lang="pt-BR"><meta charset="utf-8"><title>404</title><body><pre>Token inválido.</pre></body></html>');
  }
  try{await fn(token);}
  catch(erro){
    const mensagem=erro instanceof Error?erro.message:'Falha no agente.';
    console.error(`[agent] ${mensagem}`);
    if(querJson(req))return void res.status(500).set(cabecalhosJsonAgent()).json({mensagem});
    const estado=await obterEstadoAgente(mensagem);
    responderAgenteHtml(res,token,estado,500);
  }
}

app.get('/agent/:token',(req,res,next)=>{void comTokenAgente(req,res,async(token)=>{
  const estado=await obterEstadoAgente();
  if(querJson(req))return void res.status(200).set({...cabecalhosJsonAgent(),'X-Agent-Game-Id':estado.gameId,'X-Agent-Version':String(estado.version),'X-Agent-Status':estado.status,'X-Agent-Processing':estado.processing?'1':'0'}).json(estado);
  responderAgenteHtml(res,token,estado);
}).catch(next);});

/** Tabuleiro visual ao vivo (HTML no servidor, auto-refresh) — não depende do React. */
app.get('/agent/:token/live',(req,res,next)=>{void comTokenAgente(req,res,async(token)=>{
  const estado=await obterEstadoAgente();
  if(querJson(req))return void res.status(200).set({...cabecalhosJsonAgent(),'X-Agent-Game-Id':estado.gameId,'X-Agent-Version':String(estado.version)}).json(estado);
  res.status(200).set(cabecalhosEstadoAgente(estado)).send(renderizarHtmlLive(token,estado));
}).catch(next);});

/** JSON de acompanhamento — mesmos headers de identidade da partida. */
app.get('/api/agent/:token',(req,res,next)=>{void comTokenAgente(req,res,async()=>{
  const estado=await obterEstadoAgente();
  res.status(200).set({...cabecalhosJsonAgent(),'X-Agent-Game-Id':estado.gameId,'X-Agent-Version':String(estado.version),'X-Agent-Status':estado.status,'X-Agent-Processing':estado.processing?'1':'0'}).json(estado);
}).catch(next);});

function statusAcaoAgente(resultado:{ok:boolean;processando?:boolean}):number{
  if(!resultado.ok)return 409;
  // Lance aceito; CPU ainda calculando em background
  if(resultado.processando)return 202;
  return 200;
}
app.get('/agent/:token/move/:uci',(req,res,next)=>{void comTokenAgente(req,res,async(token)=>{
  const resultado=await moverAgente(String(req.params.uci||''),req.query.version);
  if(querJson(req)){
    return void res.status(statusAcaoAgente(resultado)).set(cabecalhosJsonAgent()).json(resultado.ok?resultado.estado:{...resultado.estado,mensagem:resultado.erro});
  }
  if(!resultado.ok)return void responderAgenteHtml(res,token,resultado.estado,409);
  // HTML: PRG rápido — a página mostra "CPU pensando" e auto-refresh
  redirecionarAgente(res,token);
}).catch(next);});

app.get('/agent/:token/new',(req,res,next)=>{void comTokenAgente(req,res,async(token)=>{
  const resultado=await novaPartidaAgente(req.query.version);
  if(querJson(req))return void res.status(statusAcaoAgente(resultado)).set(cabecalhosJsonAgent()).json(resultado.ok?resultado.estado:{...resultado.estado,mensagem:resultado.erro});
  if(!resultado.ok)return void responderAgenteHtml(res,token,resultado.estado,409);
  redirecionarAgente(res,token);
}).catch(next);});

app.get('/agent/:token/color/:cor',(req,res,next)=>{void comTokenAgente(req,res,async(token)=>{
  const corRaw=String(req.params.cor||'').toLowerCase();
  const cor=corRaw==='black'||corRaw==='pretas'||corRaw==='b'?'b':corRaw==='white'||corRaw==='brancas'||corRaw==='w'?'w':null;
  if(!cor){
    const estado=await obterEstadoAgente('Cor inválida. Use white ou black.');
    if(querJson(req))return void res.status(400).set(cabecalhosJsonAgent()).json(estado);
    return void responderAgenteHtml(res,token,estado,400);
  }
  const resultado=await definirCorAgente(req.query.version,cor);
  if(querJson(req))return void res.status(statusAcaoAgente(resultado)).set(cabecalhosJsonAgent()).json(resultado.ok?resultado.estado:{...resultado.estado,mensagem:resultado.erro});
  if(!resultado.ok)return void responderAgenteHtml(res,token,resultado.estado,409);
  redirecionarAgente(res,token);
}).catch(next);});

app.get('/agent/:token/resign',(req,res,next)=>{void comTokenAgente(req,res,async(token)=>{
  const resultado=await desistirAgente(req.query.version);
  if(querJson(req))return void res.status(resultado.ok?200:409).set(cabecalhosJsonAgent()).json(resultado.ok?resultado.estado:{...resultado.estado,mensagem:resultado.erro});
  if(!resultado.ok)return void responderAgenteHtml(res,token,resultado.estado,409);
  redirecionarAgente(res,token);
}).catch(next);});

app.get('/agent/:token/undo',(req,res,next)=>{void comTokenAgente(req,res,async(token)=>{
  const resultado=await voltarLanceAgente(req.query.version);
  if(querJson(req))return void res.status(resultado.ok?200:409).set(cabecalhosJsonAgent()).json(resultado.ok?resultado.estado:{...resultado.estado,mensagem:resultado.erro});
  if(!resultado.ok)return void responderAgenteHtml(res,token,resultado.estado,409);
  redirecionarAgente(res,token);
}).catch(next);});

app.get('/agent/:token/level/:nivel',(req,res,next)=>{void comTokenAgente(req,res,async(token)=>{
  const resultado=await definirNivelAgente(req.query.version,String(req.params.nivel||''));
  if(querJson(req))return void res.status(resultado.ok?200:409).set(cabecalhosJsonAgent()).json(resultado.ok?resultado.estado:{...resultado.estado,mensagem:resultado.erro});
  if(!resultado.ok)return void responderAgenteHtml(res,token,resultado.estado,409);
  redirecionarAgente(res,token);
}).catch(next);});

function enderecoLocal(req:Request){const remoto=(req.socket.remoteAddress||'').replace('::ffff:','');return remoto==='127.0.0.1'||remoto==='::1'||remoto.startsWith('127.');}
const HOSTS_LOCAIS=new Set(['localhost','127.0.0.1','[::1]']);
/**
 * Pedido feito neste computador, sem proxy no meio.
 * Atrás de nginx o socket é sempre 127.0.0.1: os cabeçalhos de proxy denunciam o pedido externo.
 * O Host local barra DNS rebinding (página maliciosa apontando um domínio para 127.0.0.1).
 */
export function requisicaoLocal(req:Request):boolean{
  if(!enderecoLocal(req))return false;
  if(req.header('x-forwarded-for')||req.header('x-real-ip')||req.header('forwarded'))return false;
  const host=(req.header('host')||'').toLowerCase().replace(/:\d+$/,'');
  return HOSTS_LOCAIS.has(host);
}
function tokenAdministrativoValido(req:Request):boolean{
  const esperado=process.env.TOKEN_ADMINISTRATIVO?.trim();
  if(!esperado)return false;
  const recebido=req.header('x-token-administrativo')||'';
  const a=createHash('sha256').update(recebido).digest();
  const b=createHash('sha256').update(esperado).digest();
  return timingSafeEqual(a,b);
}
function tokenAdministrativoDefinido():boolean{return Boolean(process.env.TOKEN_ADMINISTRATIVO?.trim());}
/**
 * Aviso ao iniciar o servidor: atrás de um proxy sem `Host $host` e `X-Forwarded-For`, todo visitante parece local (socket 127.0.0.1, Host local).
 * Sem token, isso abre /conectar e a administração a qualquer um e tira o limite por IP. Só o token fecha essa porta com certeza.
 */
export function avisoProxySemToken(env:NodeJS.ProcessEnv):string|null{
  if(env.CONFIAR_PROXY!=='true'||env.TOKEN_ADMINISTRATIVO?.trim())return null;
  return 'Aviso: CONFIAR_PROXY=true sem TOKEN_ADMINISTRATIVO. Se o proxy não enviar Host $host e X-Forwarded-For, todo visitante passa por local: abre /conectar e a administração e não tem limite por IP. Defina TOKEN_ADMINISTRATIVO no .env (ver docs/seguranca.md).';
}
function protegerAdministracao(req:Request,res:Response,next:NextFunction){
  // Com token configurado, ele é exigido sempre (inclusive neste computador).
  if(tokenAdministrativoDefinido()){
    if(tokenAdministrativoValido(req))return next();
    return res.status(403).json({mensagem:'Senha de administração inválida ou ausente.'});
  }
  if(requisicaoLocal(req))return next();
  // Acesso remoto sem token nunca é liberado, mesmo com ADMINISTRACAO_REMOTA=true.
  res.status(403).json({mensagem:process.env.ADMINISTRACAO_REMOTA==='true'
    ?'Administração remota exige TOKEN_ADMINISTRATIVO no .env.'
    :'A administração está disponível somente no computador local.'});
}
function controleDeCancelamento(req:Request,res:Response):{sinal:AbortSignal;limpar:()=>void}{
  const controle=new AbortController();
  const cancelar=()=>{if(!res.writableEnded)controle.abort();};
  req.once('aborted',cancelar);
  res.once('close',cancelar);
  return{sinal:controle.signal,limpar:()=>{req.removeListener('aborted',cancelar);res.removeListener('close',cancelar);}};
}
app.use('/api/administracao',protegerAdministracao);
app.use('/api/benchessmark',protegerAdministracao);

// Limites por IP nas rotas que gastam CPU ou créditos de modelo. Pedidos deste computador não contam.
if(process.env.CONFIAR_PROXY==='true')app.set('trust proxy','loopback');
const limitePorMinuto=(variavel:string,padrao:number)=>Math.max(1,Number(process.env[variavel])||padrao);
// Lido uma vez: o limitador e /api/configuracao/estado precisam mostrar o mesmo número.
const limiteJogadasModeloMinuto=limitePorMinuto('LIMITE_JOGADAS_MODELO_MINUTO',30);
app.use(['/api/motor/jogada','/api/jogo/motor/jogada'],limitarPorIp({maximo:limitePorMinuto('LIMITE_JOGADAS_MOTOR_MINUTO',60),isentar:requisicaoLocal}));
app.use('/api/motor/analisar',limitarPorIp({maximo:limitePorMinuto('LIMITE_ANALISES_MINUTO',20),isentar:requisicaoLocal}));
app.use('/api/jogo/modelo/jogada',limitarPorIp({maximo:limiteJogadasModeloMinuto,isentar:requisicaoLocal}));

const protocolo=z.enum(['openai-chat','openai-responses','anthropic','google']);
const nivelEnum=z.enum(['400','800','1000','1200','1400','1600','1800','2000','2200','2500','maximo']);
const modeloSchema=z.object({id:z.string().min(1).max(240),nome:z.string().min(1).max(240),protocolo,liberado:z.boolean(),disponivel:z.boolean(),manual:z.boolean(),padrao:z.boolean()});
const provedorSchema=z.object({id:z.string().optional(),nome:z.string().min(1).max(120),tipo:z.enum(['minimax-openai','minimax-anthropic','stepfun','opencode-zen','opencode-go','llamacpp','openrouter','openai','anthropic','google','personalizado']),baseUrl:z.string().min(1).max(1000),ativo:z.boolean().default(true),autenticacao:z.enum(['bearer','x-api-key','nenhuma']),caminhoModelos:z.string().max(500),caminhoGeracao:z.string().max(500),tempoLimiteMs:z.number().int().min(3000).max(120000),modelos:z.array(modeloSchema).max(1000).default([]),chave:z.string().max(10000).optional()});
const jogadaSchema=z.object({modeloPublicoId:z.string().min(1),fen:fenSchema,pgn:z.string().max(100000),cor:z.enum(['w','b']),jogadasLegais:z.array(z.string()).max(300).optional(),jogadasSan:z.array(z.string()).max(300).optional(),estilo:z.enum(['cauteloso','equilibrado','agressivo','criativo']),assistencia:z.enum(['puro','orientado','regio']).default('regio'),tempoBrancas:z.number().nonnegative(),tempoPretas:z.number().nonnegative(),controle:z.string().max(120),idPartida:z.string().min(1).max(120),idPosicao:z.string().min(1).max(120)});
const motorJogadaSchema=z.object({
  motor:z.enum(['lc0','stockfish']).default('stockfish'),
  fen:fenSchema,
  nivel:nivelEnum.default('2000'),
  tempoDisponivelMs:z.number().nonnegative().optional(),
  idPartida:z.string().min(1).max(120).optional(),
  idPosicao:z.string().min(1).max(120).optional()
});
const motorAnaliseSchema=z.object({fen:fenSchema,tempoMs:z.number().int().min(50).max(30000).default(1200),multiPv:z.number().int().min(1).max(20).default(5)});
const benchessmarkSchema=z.object({modeloPublicoId:z.string().min(1),casoId:z.string().min(1),modo:z.enum(['puro','orientado','regio']).default('puro')});

function sanitizarPadrao(modelos:ModeloAdministrativo[]):ModeloAdministrativo[]{const liberados=modelos.filter(m=>m.liberado);let padraoUsado=false;return modelos.map(m=>{const padrao=m.liberado&&m.padrao&&!padraoUsado;if(padrao)padraoUsado=true;return{...m,padrao};}).map((m,i,t)=>!t.some(x=>x.padrao)&&liberados.length&&m.id===liberados[0].id?{...m,padrao:true}:m);}
function encontrarProvedor(id:string){const banco=lerBanco();const indice=banco.provedores.findIndex(p=>p.id===id);return{banco,indice,provedor:banco.provedores[indice]};}
function encontrarModeloPublico(modeloPublicoId:string):{provedor:ProvedorInterno;modelo:ModeloAdministrativo}|null{
  const banco=lerBanco();
  for(const provedor of banco.provedores){
    if(!provedor.ativo)continue;
    const modelo=provedor.modelos.find(item=>item.liberado&&idPublico(provedor.id,item.id)===modeloPublicoId);
    if(modelo)return{provedor,modelo};
  }
  return null;
}
/** Modelos que uma partida pode usar agora: provedor ativo, com chave (ou sem autenticação) e modelo liberado. */
function modelosUtilizaveis():{provedor:ProvedorInterno;modelo:ModeloAdministrativo}[]{
  return lerBanco().provedores.flatMap(provedor=>{
    const configurado=provedor.autenticacao==='nenhuma'||Boolean(provedor.chave);
    if(!provedor.ativo||!configurado)return[];
    return provedor.modelos.filter(modelo=>modelo.liberado).map(modelo=>({provedor,modelo}));
  });
}
function sanDaJogada(fen:string,uci:string):string{
  try{const jogo=new Chess(fen);return jogo.move({from:uci.slice(0,2),to:uci.slice(2,4),promotion:uci[4]||'q'}).san;}catch{return uci;}
}

app.get('/api/saude',async(_req,res)=>{
  const lc0=await statusLc0Async();
  res.json({estado:'pronto',lc0,stockfish:motorStockfish.estado()});
});
app.get('/api/motor/estado',(_req,res)=>res.json({motor:motorStockfish.estado()}));
// Pública: a interface decide o que mostrar (cartão da Home, assistente /conectar). Só estes 5 campos; nunca chave, endereço ou token.
app.get('/api/configuracao/estado',(req,res)=>{
  res.json({
    temModeloUtilizavel:modelosUtilizaveis().length>0,
    servidorLocal:requisicaoLocal(req),
    tokenAdministrativoDefinido:tokenAdministrativoDefinido(),
    // O Express só lê o X-Forwarded-Proto quando confia no proxy (CONFIAR_PROXY=true); sem isso o cabeçalho é ignorado.
    https:req.secure,
    limiteJogadasModeloMinuto
  });
});

/** ——— Sala multiplayer (presença + desafio + partida) ——— */
const salaEntrarSchema=z.object({nome:z.string().min(2).max(40),clienteId:z.string().min(16).max(80).optional()});
const salaPingSchema=z.object({clienteId:z.string().min(8).max(80)});
const salaDesafioSchema=z.object({
  deId:z.string().min(8).max(80),
  paraId:z.string().min(8).max(80),
  permitirEspectadores:z.boolean().optional()
});
const salaRespostaSchema=z.object({
  clienteId:z.string().min(8).max(80),
  desafioId:z.string().min(8).max(80),
  aceitar:z.boolean(),
  permitirEspectadores:z.boolean().optional()
});
const salaJogadaSchema=z.object({
  clienteId:z.string().min(8).max(80),
  de:z.string().regex(/^[a-h][1-8]$/),
  para:z.string().regex(/^[a-h][1-8]$/),
  promocao:z.enum(['q','r','b','n']).optional()
});
const salaChatSchema=z.object({
  clienteId:z.string().min(8).max(80),
  texto:z.string().min(1).max(280)
});

app.post('/api/sala/entrar',(req,res,next)=>{
  try{
    const e=salaEntrarSchema.parse(req.body);
    res.json(entrarSala(e.nome,e.clienteId));
  }catch(erro){next(erro);}
});
app.post('/api/sala/ping',(req,res,next)=>{
  try{
    const e=salaPingSchema.parse(req.body);
    res.json(pingSala(e.clienteId));
  }catch(erro){next(erro);}
});
app.post('/api/sala/sair',(req,res,next)=>{
  try{
    const e=salaPingSchema.parse(req.body);
    sairSala(e.clienteId);
    res.json({ok:true});
  }catch(erro){next(erro);}
});
app.post('/api/sala/desafiar',(req,res,next)=>{
  try{
    const e=salaDesafioSchema.parse(req.body);
    res.json({desafio:desafiar(e.deId,e.paraId,e.permitirEspectadores??false)});
  }catch(erro){next(erro);}
});
app.post('/api/sala/responder',(req,res,next)=>{
  try{
    const e=salaRespostaSchema.parse(req.body);
    res.json(responderDesafio(e.clienteId,e.desafioId,e.aceitar,e.permitirEspectadores??false));
  }catch(erro){next(erro);}
});
app.get('/api/sala/partidas-publicas',(_req,res)=>{
  res.json({partidas:listarPartidasPublicas()});
});
app.get('/api/sala/partida/:id',(req,res,next)=>{
  try{
    // A credencial vem no cabeçalho, nunca na URL (que cai em log de proxy).
    const clienteId=req.header('x-cliente-sala')||undefined;
    const p=obterPartida(req.params.id,clienteId);
    if(!p)return res.status(404).json({mensagem:'Partida não encontrada.'});
    res.json({partida:p});
  }catch(erro){next(erro);}
});
app.post('/api/sala/partida/:id/jogada',(req,res,next)=>{
  try{
    const e=salaJogadaSchema.parse(req.body);
    const partida=jogarOnline(req.params.id,e.clienteId,e.de,e.para,e.promocao);
    res.json({partida});
  }catch(erro){next(erro);}
});
app.post('/api/sala/partida/:id/chat',(req,res,next)=>{
  try{
    const e=salaChatSchema.parse(req.body);
    res.json({partida:enviarChat(req.params.id,e.clienteId,e.texto)});
  }catch(erro){next(erro);}
});
app.post('/api/sala/partida/:id/abandonar',(req,res,next)=>{
  try{
    const e=salaPingSchema.parse(req.body);
    res.json({partida:abandonarPartida(req.params.id,e.clienteId)});
  }catch(erro){next(erro);}
});
app.post('/api/motor/jogada',async(req,res,next)=>{
  const cancelamento=controleDeCancelamento(req,res);
  try{
    const entrada=motorJogadaSchema.parse(req.body);
    if(entrada.motor==='lc0'){
      const st=statusLc0();
      if(!st.disponivel)return res.status(503).json({mensagem:st.motivo||'Lc0 indisponível neste computador.'});
      let jogo:Chess;
      try{jogo=new Chess(entrada.fen);}catch{return res.status(400).json({mensagem:'A posição FEN não é válida.'});}
      const t0=Date.now();
      const jogada=await obterMotorLc0().jogar({
        fen:entrada.fen,
        nivel:entrada.nivel,
        tempoDisponivelMs:entrada.tempoDisponivelMs,
        signal:cancelamento.sinal
      });
      const de=jogada.slice(0,2);const para=jogada.slice(2,4);const promo=jogada[4] as 'q'|'r'|'b'|'n'|undefined;
      const legal=jogo.moves({verbose:true}).some(m=>m.from===de&&m.to===para&&(!m.promotion||m.promotion===promo));
      if(!legal)return res.status(502).json({mensagem:'A Leela devolveu uma jogada ilegal.'});
      return res.json({jogada,motor:'lc0',nomeMotor:'Leela Chess Zero',origem:'gpu',duracaoMs:Date.now()-t0,profundidade:0,idPartida:entrada.idPartida,idPosicao:entrada.idPosicao});
    }
    const resultado=await motorStockfish.jogar(entrada.fen,entrada.nivel,entrada.tempoDisponivelMs,cancelamento.sinal);
    res.json({jogada:resultado.melhorJogada,motor:'stockfish',nomeMotor:resultado.nomeMotor,origem:resultado.origem,duracaoMs:resultado.duracaoMs,profundidade:resultado.linhas[0]?.profundidade??0,idPartida:entrada.idPartida,idPosicao:entrada.idPosicao});
  }catch(erro){if(!cancelamento.sinal.aborted)next(erro);}
  finally{cancelamento.limpar();}
});
app.post('/api/motor/analisar',async(req,res,next)=>{
  const cancelamento=controleDeCancelamento(req,res);
  try{
    const entrada=motorAnaliseSchema.parse(req.body);
    const resultado=await motorStockfish.analisar(entrada.fen,{tempoMs:entrada.tempoMs,multiPv:entrada.multiPv,limitarForca:false,sinal:cancelamento.sinal});
    res.json({nomeMotor:resultado.nomeMotor,origem:resultado.origem,duracaoMs:resultado.duracaoMs,melhorJogada:resultado.melhorJogada,linhas:resultado.linhas.map(linha=>({ordem:linha.ordem,jogada:linha.jogada,san:sanDaJogada(entrada.fen,linha.jogada),avaliacaoCp:linha.avaliacaoCp,mate:linha.mate,profundidade:linha.profundidade,variante:linha.variante}))});
  }catch(erro){if(!cancelamento.sinal.aborted)next(erro);}
  finally{cancelamento.limpar();}
});

app.get('/api/jogo/motores',async(_req,res)=>{
  const lc0=await statusLc0Async();
  const sf=motorStockfish.estado();
  const ondeLc0=lc0.origem==='remoto'?'gpu-remoto-tailscale':'servidor-local';
  const descLc0=lc0.origem==='remoto'
    ?`Leela no worker GPU · ${lc0.remotoUrl||lc0.backend}`
    :'Rede neural na GPU local (RTX).';
  res.json({
    motores:[
      {id:'stockfish',nome:'Stockfish 18',onde:'servidor-local',disponivel:sf.disponivel,descricao:`Servidor · ${sf.origem} · ${sf.threads} threads · hash ${sf.hashMb} MB`,detalhe:sf},
      {id:'lc0',nome:'Leela Chess Zero',onde:ondeLc0,disponivel:lc0.disponivel,descricao:descLc0,detalhe:lc0}
    ]
  });
});
app.get('/api/jogo/modelos',(_req,res)=>{
  // Renova os preços em segundo plano (no máximo a cada 24 h, ver precos.ts): a lista sai já, com o que está em cache, e nunca falha por causa dos preços.
  void atualizarPrecos();
  const modelos=modelosUtilizaveis().map(({provedor:p,modelo:m})=>{
    const preco=precoDoModelo(p.tipo,m.id);
    return{
      idPublico:idPublico(p.id,m.id),provedor:p.nome,nome:m.nome,disponivel:m.disponivel,padrao:m.padrao,
      ...(preco?{preco:{entradaUsdPorMilhao:preco.entradaUsdPorMilhao,saidaUsdPorMilhao:preco.saidaUsdPorMilhao},estimativa:estimarCustos(p,m,preco)}:{})
    };
  });
  res.json({modelos});
});
app.post('/api/jogo/modelo/jogada',async(req,res,next)=>{
  const cancelamento=controleDeCancelamento(req,res);
  try{
    const entrada=jogadaSchema.parse(req.body);
    const encontrado=encontrarModeloPublico(entrada.modeloPublicoId);
    if(!encontrado||!encontrado.provedor.ativo)return res.status(403).json({mensagem:'O modelo não está liberado para partidas.'});
    const resultado=await escolherJogada(encontrado.provedor,encontrado.modelo,{
      fen:entrada.fen,pgn:entrada.pgn,cor:entrada.cor,estilo:entrada.estilo,assistencia:entrada.assistencia,
      tempoBrancas:entrada.tempoBrancas,tempoPretas:entrada.tempoPretas,controle:entrada.controle
    },{sinal:cancelamento.sinal});
    res.json({...resultado,idPartida:entrada.idPartida,idPosicao:entrada.idPosicao});
  }catch(erro){if(!cancelamento.sinal.aborted)next(erro);}
  finally{cancelamento.limpar();}
});
// Compat: rota antiga de motor de partida
app.post('/api/jogo/motor/jogada',async(req,res,next)=>{
  req.url='/api/motor/jogada';
  try{
    const body=req.body as Record<string,unknown>;
    if(!body.motor)body.motor='stockfish';
    const cancelamento=controleDeCancelamento(req,res);
    try{
      const entrada=motorJogadaSchema.parse(body);
      if(entrada.motor==='lc0'){
        const st=statusLc0();
        if(!st.disponivel)return res.status(503).json({mensagem:st.motivo||'Lc0 indisponível.'});
        const t0=Date.now();
        const jogada=await obterMotorLc0().jogar({
          fen:entrada.fen,
          nivel:entrada.nivel,
          tempoDisponivelMs:entrada.tempoDisponivelMs,
          signal:cancelamento.sinal
        });
        return res.json({jogada,motor:'lc0',duracaoMs:Date.now()-t0});
      }
      const resultado=await motorStockfish.jogar(entrada.fen,entrada.nivel,entrada.tempoDisponivelMs,cancelamento.sinal);
      res.json({jogada:resultado.melhorJogada,motor:'stockfish',nomeMotor:resultado.nomeMotor,origem:resultado.origem,duracaoMs:resultado.duracaoMs});
    }catch(erro){if(!cancelamento.sinal.aborted)next(erro);}
    finally{cancelamento.limpar();}
  }catch(erro){next(erro);}
});

app.get('/api/benchessmark/casos',(_req,res)=>res.json({casos:CASOS_BENCHESSMARK}));
app.post('/api/benchessmark/executar-item',async(req,res,next)=>{
  const cancelamento=controleDeCancelamento(req,res);
  try{
    const entrada=benchessmarkSchema.parse(req.body);
    const caso=localizarCaso(entrada.casoId);
    if(!caso)return res.status(404).json({mensagem:'Caso do Benchessmark não encontrado.'});
    const encontrado=encontrarModeloPublico(entrada.modeloPublicoId);
    if(!encontrado)return res.status(403).json({mensagem:'O modelo não está liberado para o Benchessmark.'});
    const resultado=await executarCasoBenchessmark(caso,encontrado.provedor,encontrado.modelo,entrada.modeloPublicoId,entrada.modo,cancelamento.sinal);
    res.json({resultado});
  }catch(erro){if(!cancelamento.sinal.aborted)next(erro);}
  finally{cancelamento.limpar();}
});

const ladoBenchSchema=z.object({
  tipo:z.enum(['lc0','modelo','aleatorio','stockfish']),
  nome:z.string().min(1).max(120),
  nivel:nivelEnum.optional(),
  modeloPublicoId:z.string().optional(),
  estilo:z.string().optional()
});
const benchmarkSchema=z.object({
  brancas:ladoBenchSchema,
  pretas:ladoBenchSchema,
  partidas:z.number().int().min(1).max(32).default(2),
  limiteLances:z.number().int().min(20).max(600).optional(),
  inverterCores:z.boolean().optional()
});
app.post('/api/benchmark/rodar',async(req,res,next)=>{
  try{
    const remotoPermitido=process.env.BENCHMARK_REMOTO==='true'&&tokenAdministrativoValido(req);
    if(!requisicaoLocal(req)&&!remotoPermitido){
      return res.status(403).json({mensagem:'Benchmark headless só é permitido neste computador.'});
    }
    const entrada=benchmarkSchema.parse(req.body);
    const relatorio=await rodarBenchmark({
      brancas:entrada.brancas as LadoBench,
      pretas:entrada.pretas as LadoBench,
      partidas:entrada.partidas,
      limiteLances:entrada.limiteLances,
      inverterCores:entrada.inverterCores
    });
    res.json(relatorio);
  }catch(erro){next(erro);}
});

app.get('/api/administracao/provedores',(_req,res)=>{res.json({provedores:lerBanco().provedores.map(publico)});});
app.post('/api/administracao/provedores',(req,res,next)=>{try{const dados=provedorSchema.parse(req.body);const banco=lerBanco();const provedor:ProvedorInterno={id:novoId(),nome:dados.nome,tipo:dados.tipo as TipoProvedor,baseUrl:dados.baseUrl,ativo:dados.ativo,autenticacao:dados.autenticacao as TipoAutenticacao,caminhoModelos:dados.caminhoModelos,caminhoGeracao:dados.caminhoGeracao,tempoLimiteMs:dados.tempoLimiteMs,modelos:sanitizarPadrao(dados.modelos as ModeloAdministrativo[]),chave:dados.chave?.trim()||undefined,atualizadoEm:new Date().toISOString()};banco.provedores.push(provedor);salvarBanco(banco);res.status(201).json({provedor:publico(provedor)});}catch(e){next(e);}});
app.patch('/api/administracao/provedores/:id',(req,res,next)=>{try{const dados=provedorSchema.partial({id:true}).parse(req.body);const {banco,indice,provedor}=encontrarProvedor(req.params.id);if(indice<0||!provedor)return res.status(404).json({mensagem:'Provedor não encontrado.'});const atualizado:ProvedorInterno={...provedor,...dados,id:provedor.id,modelos:dados.modelos?sanitizarPadrao(dados.modelos as ModeloAdministrativo[]):provedor.modelos,chave:dados.chave?.trim()||provedor.chave,atualizadoEm:new Date().toISOString()} as ProvedorInterno;delete (atualizado as unknown as Record<string,unknown>).chaveConfigurada;delete (atualizado as unknown as Record<string,unknown>).chaveMascarada;banco.provedores[indice]=atualizado;salvarBanco(banco);res.json({provedor:publico(atualizado)});}catch(e){next(e);}});
app.delete('/api/administracao/provedores/:id',(req,res)=>{const {banco,indice}=encontrarProvedor(req.params.id);if(indice<0)return res.status(404).json({mensagem:'Provedor não encontrado.'});banco.provedores.splice(indice,1);salvarBanco(banco);res.json({removido:true});});
app.post('/api/administracao/provedores/:id/descobrir',async(req,res,next)=>{try{const {banco,indice,provedor}=encontrarProvedor(req.params.id);if(indice<0||!provedor)return res.status(404).json({mensagem:'Provedor não encontrado.'});const resultado=await buscarModelos(provedor,true);provedor.modelos=sanitizarPadrao(resultado.modelos);provedor.atualizadoEm=new Date().toISOString();banco.provedores[indice]=provedor;salvarBanco(banco);res.json({provedor:publico(provedor),mensagem:resultado.usouFallback?'O endpoint não listou modelos; foi usado o catálogo conhecido.':'Modelos atualizados.'});}catch(e){next(e);}});
app.post('/api/administracao/provedores/:id/testar',async(req,res,next)=>{try{const {provedor}=encontrarProvedor(req.params.id);if(!provedor)return res.status(404).json({mensagem:'Provedor não encontrado.'});const resultado=await buscarModelos(provedor,false);res.json({mensagem:`Conexão realizada com sucesso. ${resultado.modelos.length} modelo(s) encontrado(s).`});}catch(e){next(e);}});
const conectarSchema=z.object({tipo:z.string().min(1).max(60),chave:z.string().max(10000),baseUrl:z.string().max(1000).optional()});
// Endpoint próprio (BYOK custom): o servidor faz GET no endereço informado para descobrir formato, autenticação e modelos.
const descobrirEndpointSchema=z.object({baseUrl:z.string().min(1).max(1000),chave:z.string().max(10000).default('')});
const conectarEndpointSchema=descobrirEndpointSchema.extend({nome:z.string().max(120).optional(),liberados:z.array(z.string().min(1).max(240)).max(1000)});
app.post('/api/administracao/endpoint-proprio/descobrir',async(req,res,next)=>{try{const dados=descobrirEndpointSchema.parse(req.body);const d=await descobrirEndpoint(dados);res.json({formato:d.formato,autenticacao:d.autenticacao,semCriptografia:d.semCriptografia,modelos:d.modelos.map(m=>({id:m.id,nome:m.nome}))});}catch(e){next(e);}});
app.post('/api/administracao/endpoint-proprio',async(req,res,next)=>{try{res.json(await conectarEndpointProprio(conectarEndpointSchema.parse(req.body)));}catch(e){next(e);}});
app.post('/api/administracao/conectar',async(req,res,next)=>{try{const dados=conectarSchema.parse(req.body);res.json(await conectarComChave({tipo:dados.tipo as TipoProvedor,chave:dados.chave,baseUrl:dados.baseUrl}));}catch(e){next(e);}});
// Volta do OAuth da OpenRouter: o navegador entrega o código e o verifier; a chave nasce e fica no servidor e só o provedor mascarado sai.
const trocarOpenRouterSchema=z.object({code:z.string().max(2000),codeVerifier:z.string().max(2000)});
// A chave acabou de nascer na troca: se a OpenRouter a recusa, "confira se copiou a chave" não faz sentido, e o código já foi gasto.
const MENSAGEM_CHAVE_CRIADA_RECUSADA='A OpenRouter recusou a chave criada. Recomece a conexão.';
app.post('/api/administracao/openrouter/trocar',async(req,res,next)=>{try{const dados=trocarOpenRouterSchema.parse(req.body);const chave=await trocarCodigoOpenRouter(dados.code,dados.codeVerifier);try{res.json(await conectarComChave({tipo:'openrouter',chave}));}catch(erro){if(erro instanceof ErroHttp&&erro.status===401)throw new ErroHttp(401,MENSAGEM_CHAVE_CRIADA_RECUSADA);throw erro;}}catch(e){next(e);}});
app.delete('/api/administracao/provedores/:id/chave',(req,res,next)=>{try{res.json({provedor:desconectarProvedor(req.params.id)});}catch(e){next(e);}});

const dist=resolve(process.cwd(),'dist');if(existsSync(dist)){app.use(express.static(dist,{index:false,maxAge:'1h'}));app.use((req,res,next)=>{if(req.method==='GET'&&!req.path.startsWith('/api/')&&!req.path.startsWith('/agent'))return res.sendFile(resolve(dist,'index.html'));next();});}
app.use((req,res)=>res.status(404).json({mensagem:'Caminho não encontrado.'}));
app.use((erro:unknown,_req:Request,res:Response,_next:NextFunction)=>{let mensagem='Não foi possível concluir a operação.';let status=500;if(erro instanceof z.ZodError){mensagem='Os dados enviados não são válidos.';status=400;}else if(erro instanceof ErroHttp){mensagem=erro.message;status=erro.status;}else if(erro instanceof Error){mensagem=erro.message;status=/chave|autoriz|recusada/i.test(mensagem)?401:/não encontrado/i.test(mensagem)?404:/endereço|dados|posição|cor/i.test(mensagem)?400:502;}console.error(`[servidor] ${mensagem.replace(/Bearer\s+\S+/gi,'Bearer [oculto]').replace(/[A-Za-z0-9_-]{24,}/g,'[dado oculto]')}`);res.status(status).json({mensagem});});

const porta=Number(process.env.PORT||3000);const host=process.env.APP_HOST||'127.0.0.1';
let servidorHttp:ReturnType<typeof app.listen>|null=null;
function aoSair(sinal?:string){
  console.error(`[servidor] encerrando${sinal?` (${sinal})`:''}…`);
  try{servidorHttp?.close();}catch{/* ignore */}
  try{encerrarLc0();}catch{/* ignore */}
  try{motorStockfish.encerrar();}catch{/* ignore */}
  // defer exit para flush de logs
  setTimeout(()=>process.exit(sinal==='SIGTERM'||sinal==='SIGINT'?0:1),50);
}
if(process.env.NODE_ENV!=='test'){
  process.on('SIGINT',()=>aoSair('SIGINT'));
  process.on('SIGTERM',()=>aoSair('SIGTERM'));
  // Stockfish/IO não podem derrubar o processo inteiro (evita 502 + partida fantasma)
  process.on('uncaughtException',(erro)=>{
    console.error('[servidor] uncaughtException (mantendo processo):',erro instanceof Error?erro.stack||erro.message:erro);
  });
  process.on('unhandledRejection',(motivo)=>{
    console.error('[servidor] unhandledRejection (mantendo processo):',motivo);
  });
  servidorHttp=app.listen(porta,host,()=>{
    void (async()=>{
      const lc0=await statusLc0Async();
      const sf=motorStockfish.estado();
      const tokenAgente=obterTokenAgente();
      console.log(`Xadrez disponível em http://${host}:${porta} · pid ${process.pid}`);
      console.log(sf.disponivel?`Stockfish pronto (${sf.origem}) · ${sf.threads} thr · hash ${sf.hashMb} MB`:`Stockfish indisponível`);
      if(lc0.origem==='remoto'){
        console.log(lc0.disponivel
          ?`Lc0 remoto OK · ${lc0.remotoUrl} · ${lc0.backend}`
          :`Lc0 remoto falhou · ${lc0.remotoUrl} · ${lc0.motivo}`);
      }else{
        console.log(lc0.disponivel?`Lc0 local pronto (${lc0.backend}) · rede: ${lc0.rede}`:`Lc0 indisponível: ${lc0.motivo}`);
      }
      console.log(`Agente HTTP (segredo): http://${host}:${porta}/agent/${tokenAgente}`);
      const aviso=avisoProxySemToken(process.env);
      if(aviso)console.warn(aviso);
    })();
  });
  servidorHttp.on('error',(erro:NodeJS.ErrnoException)=>{
    console.error(`[servidor] falha ao escutar ${host}:${porta}:`,erro.message);
    // EADDRINUSE = outro processo na porta (não mascarar como sucesso)
    process.exit(1);
  });
  // Preços dos modelos: baixa em segundo plano, sem segurar a porta; se a rede falhar, o preço fica desconhecido.
  void atualizarPrecos();
}
export { app };
