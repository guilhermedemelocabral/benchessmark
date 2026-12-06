import { useEffect, useRef, useState, type ReactNode } from 'react';
import { tokenAdmin, validarTokenAdmin } from '../lib/adminAuth';
import { MENSAGEM_SEM_SERVIDOR, conectarChave, conectarEndpoint, desconectarChave, listarProvedores, obterEstadoConfiguracao, trocarCodigoOpenRouter } from '../lib/api';
import { modelosLiberados } from '../lib/conectar';
import { lerPkce, limparPkce } from '../lib/pkce';
import type { EstadoConfiguracao, ProvedorAdministrativo, ResultadoConexao, TipoProvedor } from '../types';
import { AbaColarChave } from './conectar/AbaColarChave';
import { AbaEndpointProprio } from './conectar/AbaEndpointProprio';
import { AbaOpenRouter } from './conectar/AbaOpenRouter';
import { AvisoRevogarOpenRouter, ListaConectados } from './conectar/ListaConectados';
import { InstrucoesToken, PedirToken } from './conectar/PortaoConectar';
import { Icone } from './Icone';

interface Props {
  aoVoltar: () => void;
  aoAbrirAdministracao?: () => void;
  /** Abre uma partida contra a IA (o modo "Contra a IA" do Início); aparece junto da mensagem de conexão pronta. */
  aoJogarContraIa?: () => void;
  /** Leva o navegador à OpenRouter; padrão `window.location.assign`. */
  irPara?: (url: string) => void;
}

type Acesso = 'carregando' | 'instrucoes' | 'token' | 'liberado';
type Aba = 'openrouter' | 'colar' | 'endpoint';
interface Mensagem {
  tipo: 'sucesso' | 'erro';
  texto: string;
  extra?: ReactNode;
}

const CAMINHO_VOLTA = '/conectar/openrouter';
const MENSAGEM_RECOMECE = 'A volta da OpenRouter não confere com esta aba. Recomece a conexão.';

/**
 * Mensagem para a tela. O `fetch` rejeita com `TypeError` ("Failed to fetch", em inglês) quando a rede falha; esse vira a frase em
 * português. As outras mensagens vêm do servidor (api.ts) e já estão em português.
 */
function textoDoErro(erro: unknown, padrao: string): string {
  if (erro instanceof TypeError) return MENSAGEM_SEM_SERVIDOR;
  return erro instanceof Error && erro.message ? erro.message : padrao;
}

function resumoConexao(nome: string, resultado: ResultadoConexao): string {
  const n = modelosLiberados(resultado.provedor);
  const modelos = n === 1 ? '1 modelo liberado' : `${n} modelos liberados`;
  const base = `Conexão com ${nome} pronta: ${modelos} para as partidas.`;
  return resultado.aviso ? `${base} ${resultado.aviso}` : base;
}

/**
 * Assistente do dono para conectar uma IA: portão (local, token ou instruções), OpenRouter por OAuth (PKCE), chave colada e
 * a lista do que já está conectado. A chave só passa pelo corpo do POST; nunca vai para a URL nem para o armazenamento do navegador.
 */
export function Conectar({ aoVoltar, aoAbrirAdministracao, aoJogarContraIa, irPara = (url) => window.location.assign(url) }: Props) {
  const [estado, setEstado] = useState<EstadoConfiguracao | null>(null);
  const [erroEstado, setErroEstado] = useState('');
  const [acesso, setAcesso] = useState<Acesso>('carregando');
  const [aba, setAba] = useState<Aba>('openrouter');
  const [provedores, setProvedores] = useState<ProvedorAdministrativo[]>([]);
  const [ocupado, setOcupado] = useState(false);
  const [mensagem, setMensagem] = useState<Mensagem | null>(null);
  const retornoTratado = useRef(false);

  /** Conexão pronta; com modelo liberado, oferece a partida contra a IA ali mesmo. */
  function mensagemDeSucesso(nome: string, resultado: ResultadoConexao): Mensagem {
    const jogar =
      aoJogarContraIa && modelosLiberados(resultado.provedor) > 0 ? (
        <button type="button" className="botao-textual" onClick={aoJogarContraIa}>
          Jogar contra a IA
        </button>
      ) : undefined;
    return { tipo: 'sucesso', texto: resumoConexao(nome, resultado), extra: jogar };
  }

  async function recarregarProvedores() {
    try {
      setProvedores(await listarProvedores());
    } catch (erro) {
      setMensagem({ tipo: 'erro', texto: textoDoErro(erro, 'Não foi possível ler os provedores deste servidor.') });
    }
  }

  // Volta da OpenRouter: roda uma vez só (o StrictMode repete efeitos e o código vale para uma troca).
  useEffect(() => {
    if (retornoTratado.current) return;
    retornoTratado.current = true;
    if (window.location.pathname !== CAMINHO_VOLTA) return;
    const parametros = new URLSearchParams(window.location.search);
    const code = parametros.get('code');
    const state = parametros.get('state');
    const salvo = lerPkce();
    // Sempre: o código e o state saem da barra e o verifier sai da aba, dê certo ou não.
    limparPkce();
    window.history.replaceState(window.history.state, '', '/conectar');
    if (!code || !state || !salvo || salvo.state !== state) {
      setMensagem({ tipo: 'erro', texto: MENSAGEM_RECOMECE });
      return;
    }
    setOcupado(true);
    trocarCodigoOpenRouter(code, salvo.verifier)
      .then((resultado) => {
        setMensagem(mensagemDeSucesso('OpenRouter', resultado));
        void recarregarProvedores();
      })
      .catch((erro: unknown) => setMensagem({ tipo: 'erro', texto: textoDoErro(erro, MENSAGEM_RECOMECE) }))
      .finally(() => setOcupado(false));
  }, []);

  useEffect(() => {
    let ativo = true;
    obterEstadoConfiguracao()
      .then(async (e) => {
        if (!ativo) return;
        setEstado(e);
        if (!e.servidorLocal && !e.https) setAba('colar');
        // Com token definido o servidor o exige sempre, até neste computador (protegerAdministracao).
        if (e.tokenAdministrativoDefinido) {
          const guardado = tokenAdmin();
          const resultado = guardado ? await validarTokenAdmin(guardado) : 'recusado';
          if (ativo) setAcesso(resultado === 'aceito' ? 'liberado' : 'token');
          return;
        }
        setAcesso(e.servidorLocal ? 'liberado' : 'instrucoes');
      })
      .catch((erro: unknown) => {
        if (ativo) setErroEstado(textoDoErro(erro, MENSAGEM_SEM_SERVIDOR));
      });
    return () => {
      ativo = false;
    };
  }, []);

  useEffect(() => {
    if (acesso === 'liberado') void recarregarProvedores();
  }, [acesso]);

  async function aoColarChave(tipo: TipoProvedor, chave: string, baseUrl?: string) {
    setOcupado(true);
    setMensagem(null);
    try {
      const resultado = await conectarChave(tipo, chave, baseUrl);
      setMensagem(mensagemDeSucesso(resultado.provedor.nome, resultado));
      await recarregarProvedores();
    } catch (erro) {
      setMensagem({ tipo: 'erro', texto: textoDoErro(erro, 'Não foi possível conectar essa chave.') });
    } finally {
      setOcupado(false);
    }
  }

  async function aoConectarEndpoint(dados: { nome?: string; baseUrl: string; chave: string; liberados: string[] }): Promise<boolean> {
    setOcupado(true);
    setMensagem(null);
    try {
      const resultado = await conectarEndpoint(dados);
      setMensagem(mensagemDeSucesso(resultado.provedor.nome, resultado));
      await recarregarProvedores();
      return true;
    } catch (erro) {
      setMensagem({ tipo: 'erro', texto: textoDoErro(erro, 'Não foi possível conectar esse endpoint.') });
      return false;
    } finally {
      setOcupado(false);
    }
  }

  async function aoDesconectar(provedor: ProvedorAdministrativo) {
    if (!window.confirm(`Desconectar ${provedor.nome}? A chave é apagada deste servidor e os modelos dele saem das partidas.`)) return;
    setOcupado(true);
    setMensagem(null);
    try {
      await desconectarChave(provedor.id);
      setMensagem({
        tipo: 'sucesso',
        texto: `${provedor.nome}: a chave foi apagada deste servidor.`,
        extra: provedor.tipo === 'openrouter' ? <AvisoRevogarOpenRouter /> : undefined
      });
      await recarregarProvedores();
    } catch (erro) {
      setMensagem({ tipo: 'erro', texto: textoDoErro(erro, 'Não foi possível desconectar.') });
    } finally {
      setOcupado(false);
    }
  }

  const openRouterDisponivel = Boolean(estado && (estado.servidorLocal || estado.https));
  const abaAtual: Aba = openRouterDisponivel || aba !== 'openrouter' ? aba : 'colar';

  return (
    <main className="tela-administracao tela-conectar">
      <header className="cabecalho-administracao">
        <button type="button" className="botao-voltar" onClick={aoVoltar}>
          <Icone nome="voltar" /> Voltar ao jogo
        </button>
        <div className="marca-admin">
          <span>
            <Icone nome="coroa" tamanho={25} />
          </span>
          <div>
            <strong>XADREZ</strong>
            <small>CONECTAR IA</small>
          </div>
        </div>
        <div className="selo-local">
          {aoAbrirAdministracao && (
            <button type="button" className="botao-texto-discreto" onClick={aoAbrirAdministracao}>
              Administração avançada
            </button>
          )}
        </div>
      </header>

      <section className="intro-administracao">
        <div>
          <span>CONFIGURAÇÃO DESTE SERVIDOR</span>
          <h1>Conectar uma IA</h1>
          <p>
            Com uma IA conectada, este servidor joga contra modelos de linguagem e roda o Benchessmark. Os modos clássicos,
            com Stockfish e entre pessoas, funcionam sem isso.
          </p>
        </div>
        <div className="aviso-seguranca">
          <Icone nome="escudo" />
          <p>
            <strong>A chave fica neste servidor.</strong>
            <br />
            Ela é guardada cifrada e não volta para o navegador; aqui aparecem só os 4 últimos caracteres.
          </p>
        </div>
      </section>

      <div className="corpo-conectar">
        {mensagem && (
          <p
            role={mensagem.tipo === 'erro' ? 'alert' : 'status'}
            className={`aviso-conexao ${mensagem.tipo === 'erro' ? 'aviso-conexao-erro' : 'aviso-conexao-sucesso'}`}
          >
            {mensagem.texto}
            {mensagem.extra && <> {mensagem.extra}</>}
          </p>
        )}

        {estado && !estado.servidorLocal && (
          <p className="nota-conectar nota-visitantes">
            Visitantes deste servidor jogam usando a sua chave, até {estado.limiteJogadasModeloMinuto} jogadas por minuto por
            endereço.
          </p>
        )}

        {erroEstado && (
          <p role="alert" className="aviso-conexao aviso-conexao-erro">
            {erroEstado}
          </p>
        )}
        {!erroEstado && acesso === 'carregando' && <p className="texto-aba">Conferindo este servidor…</p>}
        {acesso === 'instrucoes' && <InstrucoesToken />}
        {acesso === 'token' && <PedirToken aoLiberar={() => setAcesso('liberado')} />}

        {acesso === 'liberado' && (
          <>
            <section className="conectar-nova" aria-label="Conectar uma IA">
              <div className="abas-conectar" role="tablist" aria-label="Forma de conectar">
                {openRouterDisponivel && (
                  <button
                    type="button"
                    role="tab"
                    id="aba-openrouter"
                    aria-controls="painel-openrouter"
                    aria-selected={abaAtual === 'openrouter'}
                    className={abaAtual === 'openrouter' ? 'aba-conectar ativa' : 'aba-conectar'}
                    onClick={() => setAba('openrouter')}
                  >
                    OpenRouter
                  </button>
                )}
                <button
                  type="button"
                  role="tab"
                  id="aba-colar"
                  aria-controls="painel-colar"
                  aria-selected={abaAtual === 'colar'}
                  className={abaAtual === 'colar' ? 'aba-conectar ativa' : 'aba-conectar'}
                  onClick={() => setAba('colar')}
                >
                  Colar chave
                </button>
                <button
                  type="button"
                  role="tab"
                  id="aba-endpoint"
                  aria-controls="painel-endpoint"
                  aria-selected={abaAtual === 'endpoint'}
                  className={abaAtual === 'endpoint' ? 'aba-conectar ativa' : 'aba-conectar'}
                  onClick={() => setAba('endpoint')}
                >
                  Endpoint próprio
                </button>
              </div>
              {!openRouterDisponivel && (
                <p className="nota-conectar">
                  A conexão pela OpenRouter precisa de https neste servidor. Atrás de nginx, o servidor só sabe que o acesso é
                  https quando o nginx envia o cabeçalho <code>X-Forwarded-Proto</code> e o <code>.env</code> tem{' '}
                  <code>CONFIAR_PROXY=true</code>. Enquanto isso, cole uma chave.
                </p>
              )}
              {abaAtual === 'openrouter' && (
                <AbaOpenRouter irPara={irPara} aoErro={(texto) => setMensagem({ tipo: 'erro', texto })} />
              )}
              {abaAtual === 'colar' && <AbaColarChave ocupado={ocupado} aoConectar={aoColarChave} />}
              {abaAtual === 'endpoint' && (
                <AbaEndpointProprio
                  ocupado={ocupado}
                  aoConectar={aoConectarEndpoint}
                  aoErro={(texto) => setMensagem({ tipo: 'erro', texto })}
                  aoLimparMensagem={() => setMensagem(null)}
                />
              )}
            </section>
            <ListaConectados provedores={provedores} ocupado={ocupado} aoDesconectar={(p) => void aoDesconectar(p)} />
          </>
        )}
      </div>
    </main>
  );
}
