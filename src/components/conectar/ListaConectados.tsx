import { ENDERECO_REVOGAR_OPENROUTER, modelosLiberados, provedorConectado } from '../../lib/conectar';
import type { ProvedorAdministrativo } from '../../types';

interface Props {
  provedores: ProvedorAdministrativo[];
  ocupado: boolean;
  aoDesconectar: (provedor: ProvedorAdministrativo) => void;
}

function textoLiberados(n: number): string {
  if (n === 0) return 'nenhum modelo liberado';
  return n === 1 ? '1 modelo liberado' : `${n} modelos liberados`;
}

export function AvisoRevogarOpenRouter() {
  return (
    <>
      A chave continua válida na OpenRouter até ser revogada em{' '}
      <a href={ENDERECO_REVOGAR_OPENROUTER} target="_blank" rel="noopener noreferrer">
        openrouter.ai/settings/keys
      </a>
      .
    </>
  );
}

export function ListaConectados({ provedores, ocupado, aoDesconectar }: Props) {
  const conectados = provedores.filter(provedorConectado);
  return (
    <section className="lista-conectados" aria-labelledby="titulo-conectados">
      <h2 id="titulo-conectados">Conectados neste servidor</h2>
      {conectados.length === 0 ? (
        <p className="vazio-conectados">Nenhuma IA conectada ainda.</p>
      ) : (
        <ul>
          {conectados.map((p) => (
            <li key={p.id} className="item-conectado">
              <div className="dados-conectado">
                <strong>{p.nome}</strong>
                <span>{textoLiberados(modelosLiberados(p))}</span>
                <code>{p.chaveMascarada ?? 'sem chave'}</code>
              </div>
              <button
                type="button"
                className="botao-contorno"
                aria-label={`Desconectar ${p.nome}`}
                disabled={ocupado}
                onClick={() => aoDesconectar(p)}
              >
                Desconectar
              </button>
              {p.tipo === 'openrouter' && (
                <p className="nota-conectar">
                  <AvisoRevogarOpenRouter />
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
