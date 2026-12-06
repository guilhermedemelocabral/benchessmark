import { useState, type FormEvent } from 'react';
import { descobrirEndpoint } from '../../lib/api';
import type { DescobertaEndpoint } from '../../types';

interface Props {
  ocupado: boolean;
  /** Devolve `true` quando conectou; aí a aba limpa a chave e a descoberta. */
  aoConectar: (dados: { nome?: string; baseUrl: string; chave: string; liberados: string[] }) => Promise<boolean>;
  aoErro: (texto: string) => void;
  /** Some com o aviso anterior (por exemplo, a chave recusada) quando uma nova busca começa. */
  aoLimparMensagem: () => void;
}

/** A partir de quantos modelos aparece o filtro da lista. */
const MODELOS_PARA_FILTRO = 12;

const NOME_FORMATO: Record<DescobertaEndpoint['formato'], string> = {
  openai: 'OpenAI (chat/completions)',
  anthropic: 'Anthropic (messages)'
};

/**
 * Endpoint próprio (BYOK custom): o dono informa endereço e chave; o servidor faz GET nos caminhos de lista e devolve formato e
 * modelos. Mudar o endereço ou a chave descarta a descoberta, para não conectar uma lista de outro endpoint.
 */
export function AbaEndpointProprio({ ocupado, aoConectar, aoErro, aoLimparMensagem }: Props) {
  const [nome, setNome] = useState('');
  const [endereco, setEndereco] = useState('');
  const [chave, setChave] = useState('');
  const [buscando, setBuscando] = useState(false);
  const [descoberta, setDescoberta] = useState<DescobertaEndpoint | null>(null);
  const [marcados, setMarcados] = useState<string[]>([]);
  const [filtro, setFiltro] = useState('');

  function esquecerDescoberta() {
    setDescoberta(null);
    setMarcados([]);
    setFiltro('');
  }

  async function buscarModelos() {
    setBuscando(true);
    aoLimparMensagem();
    esquecerDescoberta();
    try {
      const achado = await descobrirEndpoint(endereco.trim(), chave);
      setDescoberta(achado);
      // Com um modelo só, ele já vem marcado.
      setMarcados(achado.modelos.length === 1 ? [achado.modelos[0].id] : []);
    } catch (erro) {
      aoErro(erro instanceof Error && erro.message ? erro.message : 'Não foi possível buscar os modelos desse endpoint.');
    } finally {
      setBuscando(false);
    }
  }

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (!descoberta) {
      await buscarModelos();
      return;
    }
    const conectou = await aoConectar({ nome: nome.trim() || undefined, baseUrl: endereco.trim(), chave, liberados: marcados });
    if (conectou) {
      // O próximo endpoint começa do zero; senão herdaria o nome e o endereço deste.
      setNome('');
      setEndereco('');
      setChave('');
      esquecerDescoberta();
    }
  }

  function alternar(id: string) {
    setMarcados((atual) => (atual.includes(id) ? atual.filter((m) => m !== id) : [...atual, id]));
  }

  const termo = filtro.trim().toLowerCase();
  const visiveis = descoberta?.modelos.filter((m) => !termo || m.id.toLowerCase().includes(termo) || m.nome.toLowerCase().includes(termo)) ?? [];
  const travado = ocupado || buscando;

  return (
    <form
      className="painel-aba"
      role="tabpanel"
      id="painel-endpoint"
      aria-labelledby="aba-endpoint"
      onSubmit={(e) => void enviar(e)}
      autoComplete="off"
    >
      <p className="texto-aba">
        Informe o endereço de um endpoint compatível com OpenAI ou Anthropic (seu gateway, vLLM, Ollama, LM Studio). O servidor
        consulta <code>/models</code> e <code>/v1/models</code> e descobre sozinho o formato e os modelos.
      </p>
      <div className="grade-conectar">
        <div className="campo-regio campo-largo">
          <label htmlFor="campo-endpoint-endereco">Endereço base</label>
          <input
            id="campo-endpoint-endereco"
            type="text"
            inputMode="url"
            spellCheck={false}
            placeholder="https://meu-gateway.exemplo/v1"
            value={endereco}
            disabled={buscando}
            onChange={(e) => {
              setEndereco(e.target.value);
              esquecerDescoberta();
            }}
          />
          <small>Normalmente termina em /v1.</small>
        </div>
        <div className="campo-regio">
          <label htmlFor="campo-endpoint-chave">Chave de API</label>
          <input
            id="campo-endpoint-chave"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={chave}
            disabled={buscando}
            onChange={(e) => {
              setChave(e.target.value);
              esquecerDescoberta();
            }}
          />
          <small>Deixe vazio se o endpoint não pede chave.</small>
        </div>
        <div className="campo-regio">
          <label htmlFor="campo-endpoint-nome">Nome (opcional)</label>
          <input id="campo-endpoint-nome" type="text" maxLength={60} value={nome} onChange={(e) => setNome(e.target.value)} />
          <small>Vazio = o endereço do endpoint.</small>
        </div>
      </div>

      {descoberta && (
        <section className="descoberta-endpoint" aria-label="Modelos encontrados">
          <p className="texto-aba">
            Formato: <strong>{NOME_FORMATO[descoberta.formato]}</strong>.{' '}
            {descoberta.modelos.length === 1 ? '1 modelo encontrado' : `${descoberta.modelos.length} modelos encontrados`}. Marque os
            que vão para as partidas; o primeiro marcado vira o padrão.
          </p>
          {descoberta.semCriptografia && (
            <p className="nota-conectar nota-atencao" role="alert">
              Este endereço usa http fora deste computador: a chave vai sem criptografia até o endpoint. Prefira https ou uma rede
              privada de confiança.
            </p>
          )}
          {descoberta.modelos.length >= MODELOS_PARA_FILTRO && (
            <div className="campo-regio">
              <label htmlFor="campo-endpoint-filtro">Filtrar modelos</label>
              <input
                id="campo-endpoint-filtro"
                type="search"
                value={filtro}
                onChange={(e) => setFiltro(e.target.value)}
                // Enter no filtro não pode enviar o formulário e conectar.
                onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }}
              />
            </div>
          )}
          <ul className="lista-modelos-endpoint">
            {visiveis.map((m) => (
              <li key={m.id}>
                <label>
                  <input type="checkbox" checked={marcados.includes(m.id)} onChange={() => alternar(m.id)} />
                  <span>{m.nome}</span>
                  {m.nome !== m.id && <code>{m.id}</code>}
                </label>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="acoes-conectar">
        {descoberta ? (
          <>
            <button type="submit" className="botao-principal" disabled={travado || !marcados.length}>
              Conectar endpoint
            </button>
            <button type="button" className="botao-texto-discreto" disabled={travado} onClick={() => void buscarModelos()}>
              Buscar de novo
            </button>
          </>
        ) : (
          <button type="submit" className="botao-principal" disabled={travado || !endereco.trim()}>
            {buscando ? 'Buscando…' : 'Buscar modelos'}
          </button>
        )}
      </div>
    </form>
  );
}
