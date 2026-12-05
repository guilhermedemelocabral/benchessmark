import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { ModeloAdministrativo, ProvedorAdministrativo, TipoAutenticacao, TipoProvedor } from '../src/types';

export interface ProvedorInterno extends Omit<ProvedorAdministrativo,'chaveConfigurada'|'chaveMascarada'> { chave?: string }
interface Banco { versao:1; provedores:ProvedorInterno[] }
interface Envelope { versao:1; iv:string; etiqueta:string; conteudo:string }
const pastaPadrao=resolve(process.cwd(),'.dados-locais');
let pasta=pastaPadrao; let arquivo=resolve(pasta,'configuracao.enc'); let arquivoChave=resolve(pasta,'chave-mestra.bin');

function modelo(id:string,protocolo:ModeloAdministrativo['protocolo'],nome=id):ModeloAdministrativo{return{id,nome,protocolo,liberado:false,disponivel:true,manual:false,padrao:false};}
function provedor(id:string,nome:string,tipo:TipoProvedor,baseUrl:string,autenticacao:TipoAutenticacao,caminhoModelos:string,caminhoGeracao:string,modelos:ModeloAdministrativo[],chave?:string):ProvedorInterno{return{id,nome,tipo,baseUrl,ativo:true,autenticacao,caminhoModelos,caminhoGeracao,tempoLimiteMs:30000,modelos,chave,atualizadoEm:new Date().toISOString()};}
function iniciais():ProvedorInterno[]{return[
  provedor('minimax-openai','MiniMax · formato OpenAI','minimax-openai',process.env.MINIMAX_OPENAI_BASE_URL||'https://api.minimax.io/v1','bearer','/models','/chat/completions',[modelo('MiniMax-M3','openai-chat')],process.env.MINIMAX_OPENAI_API_KEY),
  provedor('minimax-anthropic','MiniMax · formato Anthropic','minimax-anthropic',process.env.MINIMAX_ANTHROPIC_BASE_URL||'https://api.minimax.io/anthropic','x-api-key','/v1/models','/v1/messages',[modelo('MiniMax-M3','anthropic')],process.env.MINIMAX_ANTHROPIC_API_KEY),
  provedor('stepfun','StepFun · Step Plan','stepfun',process.env.STEPFUN_BASE_URL||'https://api.stepfun.ai/step_plan/v1','bearer','/models','/chat/completions',[modelo('step-3.7-flash','openai-chat'),modelo('step-3.5-flash-2603','openai-chat'),modelo('step-3.5-flash','openai-chat')],process.env.STEPFUN_API_KEY),
  provedor('opencode-zen','OpenCode Zen','opencode-zen',process.env.OPENCODE_ZEN_BASE_URL||'https://opencode.ai/zen/v1','bearer','/models','/chat/completions',[],process.env.OPENCODE_ZEN_API_KEY),
  provedor('opencode-go','OpenCode Go','opencode-go',process.env.OPENCODE_GO_BASE_URL||'https://opencode.ai/zen/go/v1','bearer','/models','/chat/completions',[],process.env.OPENCODE_GO_API_KEY),
  provedor('llamacpp','llama.cpp local','llamacpp',process.env.LLAMACPP_BASE_URL||'http://127.0.0.1:8085/v1',process.env.LLAMACPP_API_KEY?'bearer':'nenhuma','/models','/chat/completions',[],process.env.LLAMACPP_API_KEY)
];}
function chaveMestra():Buffer{mkdirSync(pasta,{recursive:true});if(process.env.CHAVE_MESTRA_LOCAL)return createHash('sha256').update(process.env.CHAVE_MESTRA_LOCAL).digest();if(existsSync(arquivoChave))return readFileSync(arquivoChave);const chave=randomBytes(32);writeFileSync(arquivoChave,chave,{mode:0o600});return chave;}
function criptografar(banco:Banco):Envelope{const iv=randomBytes(12);const cifra=createCipheriv('aes-256-gcm',chaveMestra(),iv);const conteudo=Buffer.concat([cifra.update(JSON.stringify(banco),'utf8'),cifra.final()]);return{versao:1,iv:iv.toString('base64'),etiqueta:cifra.getAuthTag().toString('base64'),conteudo:conteudo.toString('base64')};}
function descriptografar(envelope:Envelope):Banco{const decifra=createDecipheriv('aes-256-gcm',chaveMestra(),Buffer.from(envelope.iv,'base64'));decifra.setAuthTag(Buffer.from(envelope.etiqueta,'base64'));return JSON.parse(Buffer.concat([decifra.update(Buffer.from(envelope.conteudo,'base64')),decifra.final()]).toString('utf8')) as Banco;}
function gravar(banco:Banco){mkdirSync(dirname(arquivo),{recursive:true});writeFileSync(arquivo,JSON.stringify(criptografar(banco)),{mode:0o600});}
let cache:Banco|null=null;
/** Pasta dos dados locais (banco cifrado, chave mestra e, mais adiante, o cache de preços). */
export function pastaDados():string{return pasta;}
/** Troca a pasta dos dados (testes usam uma pasta temporária); `null` volta ao padrão. Zera o cache em memória. */
export function configurarPastaDados(nova:string|null):void{pasta=nova?resolve(nova):pastaPadrao;arquivo=resolve(pasta,'configuracao.enc');arquivoChave=resolve(pasta,'chave-mestra.bin');cache=null;}
export function lerBanco():Banco{if(cache)return structuredClone(cache);if(!existsSync(arquivo)){cache={versao:1,provedores:iniciais()};gravar(cache);return structuredClone(cache);}try{cache=descriptografar(JSON.parse(readFileSync(arquivo,'utf8')) as Envelope);return structuredClone(cache);}catch{throw new Error('A configuração protegida não pôde ser lida. Remova a pasta .dados-locais para recomeçar.');}}
export function salvarBanco(banco:Banco){cache=structuredClone(banco);gravar(cache);}
export function publico(provedor:ProvedorInterno):ProvedorAdministrativo{const configurada=Boolean(provedor.chave)||provedor.autenticacao==='nenhuma';return{...provedor,chave:undefined,chaveConfigurada:configurada,chaveMascarada:provedor.chave?`••••${provedor.chave.slice(-4)}`:undefined} as ProvedorAdministrativo;}
export function idPublico(provedorId:string,modeloId:string):string{return`modelo_${createHash('sha256').update(`${provedorId}\0${modeloId}`).digest('hex').slice(0,24)}`;}
export function novoId():string{return`provedor_${randomUUID()}`;}
