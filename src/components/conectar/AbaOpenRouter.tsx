import { useState } from 'react';
import { EXPIRACOES, validarTetoUsd } from '../../lib/conectar';
import { desafioS256, gerarVerifier, guardarPkce, urlAutorizacao } from '../../lib/pkce';

interface Props {
  /** Leva o navegador à OpenRouter. Nos testes, um dublê. */
  irPara: (url: string) => void;
  aoErro: (texto: string) => void;
}

/** Endereço desta mesma tela em `localhost`, para quando a OpenRouter não aceitar a volta em 127.0.0.1. */
function enderecoLocalhost(): string | null {
  if (window.location.hostname !== '127.0.0.1') return null;
  const porta = window.location.port ? `:${window.location.port}` : '';
  return `${window.location.protocol}//localhost${porta}/conectar`;
}

export function AbaOpenRouter({ irPara, aoErro }: Props) {
  const [teto, setTeto] = useState('5');
  const [expiracao, setExpiracao] = useState('never');
  const [saindo, setSaindo] = useState(false);
  const validado = validarTetoUsd(teto);
  const localhost = enderecoLocalhost();

  async function conectar() {
    const conferido = validarTetoUsd(teto);
    if (!conferido.valido || saindo) return;
    setSaindo(true);
    try {
      const verifier = gerarVerifier();
      const state = gerarVerifier();
      const desafio = await desafioS256(verifier);
      // O verifier fica só na sessionStorage desta aba; a URL leva apenas o desafio (o hash).
      guardarPkce({ verifier, state });
      irPara(
        urlAutorizacao({
          origem: window.location.origin,
          desafio,
          state,
          limiteUsd: conferido.valorUsd,
          expiracao,
          host: window.location.host
        })
      );
    } catch {
      aoErro('Este navegador não conseguiu preparar a conexão segura. Use a aba Colar chave.');
    } finally {
      setSaindo(false);
    }
  }

  return (
    <div className="painel-aba" role="tabpanel" id="painel-openrouter" aria-labelledby="aba-openrouter">
      <p className="texto-aba">
        Você entra na OpenRouter, aprova e volta para cá. A chave é criada lá com o teto que você escolher e fica guardada só
        neste servidor. A OpenRouter dá acesso a modelos de vários fabricantes com uma conta só.
      </p>
      <div className="grade-conectar">
        <div className="campo-regio">
          <label htmlFor="campo-teto">Teto de gasto (US$)</label>
          <input
            id="campo-teto"
            type="text"
            inputMode="decimal"
            value={teto}
            aria-invalid={!validado.valido}
            aria-describedby="ajuda-teto"
            onChange={(e) => setTeto(e.target.value)}
          />
          <small id="ajuda-teto">Limite de crédito da chave na OpenRouter. Vazio = sem teto.</small>
        </div>
        <div className="campo-regio">
          <label htmlFor="campo-validade">Validade da chave</label>
          <select id="campo-validade" value={expiracao} onChange={(e) => setExpiracao(e.target.value)}>
            {EXPIRACOES.map((opcao) => (
              <option key={opcao.valor} value={opcao.valor}>
                {opcao.rotulo}
              </option>
            ))}
          </select>
        </div>
      </div>
      {!validado.valido && (
        <p role="alert" className="erro-campo">
          {validado.mensagem}
        </p>
      )}
      <div className="acoes-conectar">
        <button type="button" className="botao-principal" disabled={!validado.valido || saindo} onClick={() => void conectar()}>
          Conectar com OpenRouter
        </button>
      </div>
      {localhost && (
        <p className="nota-conectar">
          Se a OpenRouter recusar a volta para 127.0.0.1, abra esta tela em <a href={localhost}>{localhost}</a> e conecte de lá.
          Contas e partidas salvas no navegador ficam separadas por endereço: o que está em 127.0.0.1 não aparece em
          localhost.
        </p>
      )}
    </div>
  );
}
