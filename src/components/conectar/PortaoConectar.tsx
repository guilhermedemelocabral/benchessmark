import { useState, type FormEvent } from 'react';
import { validarTokenAdmin } from '../../lib/adminAuth';
import { Icone } from '../Icone';

const GERAR_TOKEN = `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`;

/** Servidor acessado de outro computador e sem `TOKEN_ADMINISTRATIVO`: só o passo a passo, nenhum campo de chave. */
export function InstrucoesToken() {
  return (
    <section className="portao-conectar" aria-labelledby="titulo-portao">
      <span className="selo-portao">
        <Icone nome="escudo" tamanho={24} />
      </span>
      <h2 id="titulo-portao">Antes, proteja este servidor</h2>
      <p>
        Esta página foi aberta de outro computador. Para conectar uma IA daqui, o servidor precisa de um token de
        administração, que só o dono conhece.
      </p>
      <ol className="passos-portao">
        <li>
          No computador do servidor, abra o arquivo <code>.env</code> na pasta do Xeque Régio. Se ele não existir, copie o{' '}
          <code>.env.example</code> com esse nome.
        </li>
        <li>
          Preencha a linha <code>TOKEN_ADMINISTRATIVO=</code> com uma senha longa e só sua. Para gerar uma:
          <pre>{GERAR_TOKEN}</pre>
        </li>
        <li>Reinicie o servidor.</li>
        <li>Recarregue esta página e digite o token.</li>
      </ol>
      <p className="nota-portao">No próprio computador do servidor, sem token definido, esta tela abre direto.</p>
    </section>
  );
}

/** Com token definido: pede e confere no servidor antes de liberar os campos. */
export function PedirToken({ aoLiberar }: { aoLiberar: () => void }) {
  const [token, setToken] = useState('');
  const [erro, setErro] = useState('');
  const [conferindo, setConferindo] = useState(false);

  async function entrar(e: FormEvent) {
    e.preventDefault();
    const valor = token;
    setToken('');
    if (!valor.trim()) {
      setErro('Digite o token de administração.');
      return;
    }
    setConferindo(true);
    setErro('');
    const aceito = await validarTokenAdmin(valor);
    setConferindo(false);
    if (aceito) aoLiberar();
    else setErro('O servidor recusou esse token. Confira o valor de TOKEN_ADMINISTRATIVO no .env.');
  }

  return (
    <form className="portao-conectar" aria-labelledby="titulo-token" onSubmit={(e) => void entrar(e)}>
      <span className="selo-portao">
        <Icone nome="escudo" tamanho={24} />
      </span>
      <h2 id="titulo-token">Token de administração</h2>
      <p>Este servidor tem um token definido no <code>.env</code>. Digite-o para conectar ou desconectar uma IA.</p>
      <label className="campo-regio">
        <span>Token</span>
        <input
          type="password"
          autoComplete="current-password"
          value={token}
          onChange={(e) => {
            setToken(e.target.value);
            setErro('');
          }}
          autoFocus
        />
      </label>
      {erro && (
        <p role="alert" className="erro-campo">
          {erro}
        </p>
      )}
      <div className="acoes-conectar">
        <button type="submit" className="botao-principal" disabled={conferindo}>
          {conferindo ? 'Conferindo…' : 'Entrar'}
        </button>
      </div>
    </form>
  );
}
