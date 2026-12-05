import { useState, type FormEvent } from 'react';
import { PROVEDORES_CONECTAVEIS } from '../../lib/provedoresConectaveis';
import type { TipoProvedor } from '../../types';

interface Props {
  ocupado: boolean;
  aoConectar: (tipo: TipoProvedor, chave: string, baseUrl?: string) => Promise<void>;
}

export function AbaColarChave({ ocupado, aoConectar }: Props) {
  const [tipo, setTipo] = useState<TipoProvedor>(PROVEDORES_CONECTAVEIS[0].tipo);
  const [chave, setChave] = useState('');
  const [endereco, setEndereco] = useState('');
  const catalogo = PROVEDORES_CONECTAVEIS.find((p) => p.tipo === tipo) ?? PROVEDORES_CONECTAVEIS[0];
  const semChave = catalogo.autenticacao === 'nenhuma';

  async function enviar(e: FormEvent) {
    e.preventDefault();
    const valor = chave;
    // A chave sai do estado da tela antes da resposta: nada dela fica no campo nem na memória do componente.
    setChave('');
    const base = catalogo.enderecoEditavel && endereco.trim() ? endereco.trim() : undefined;
    await aoConectar(catalogo.tipo, valor, base);
  }

  return (
    <form
      className="painel-aba"
      role="tabpanel"
      id="painel-colar"
      aria-labelledby="aba-colar"
      onSubmit={(e) => void enviar(e)}
      autoComplete="off"
    >
      <p className="texto-aba">
        Crie uma chave de API no site do provedor e cole aqui. O servidor confere a chave com o provedor antes de guardá-la.
      </p>
      <div className="grade-conectar">
        <div className="campo-regio">
          <label htmlFor="campo-provedor">Provedor</label>
          <select
            id="campo-provedor"
            value={tipo}
            onChange={(e) => {
              setTipo(e.target.value as TipoProvedor);
              // A chave colada é de um provedor: trocar o provedor a apaga, para ela não ir a outro terceiro.
              setChave('');
            }}
          >
            {PROVEDORES_CONECTAVEIS.map((p) => (
              <option key={p.tipo} value={p.tipo}>
                {p.nome}
              </option>
            ))}
          </select>
          <small>
            <a href={catalogo.ondePegarChave} target="_blank" rel="noopener noreferrer">
              {semChave ? 'Como ligar o servidor local' : 'Onde pegar a chave'}
            </a>
          </small>
        </div>
        <div className="campo-regio">
          <label htmlFor="campo-chave">Chave de API</label>
          <input
            id="campo-chave"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={chave}
            onChange={(e) => setChave(e.target.value)}
          />
          {semChave && <small>Opcional: só se o servidor local foi iniciado com --api-key.</small>}
        </div>
        {catalogo.enderecoEditavel && (
          <div className="campo-regio campo-largo">
            <label htmlFor="campo-endereco">Endereço do servidor local</label>
            <input
              id="campo-endereco"
              type="text"
              inputMode="url"
              placeholder={catalogo.baseUrl}
              value={endereco}
              onChange={(e) => setEndereco(e.target.value)}
            />
            <small>Só endereços deste computador (127.0.0.1, ::1 ou localhost). Vazio = {catalogo.baseUrl}.</small>
          </div>
        )}
      </div>
      {!semChave && (
        <p className="nota-conectar nota-atencao">
          Sem teto de gasto: crie no provedor uma chave com limite. Uma chave colada gasta até onde a conta do provedor deixar.
        </p>
      )}
      <div className="acoes-conectar">
        <button type="submit" className="botao-principal" disabled={ocupado || (!semChave && !chave.trim())}>
          Conectar chave
        </button>
      </div>
    </form>
  );
}
