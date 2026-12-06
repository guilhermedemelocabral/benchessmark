import { cleanup, createEvent, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CasoBenchessmark, EstadoConfiguracao, ModeloPublico, ProvedorAdministrativo } from '../src/types';

// A tela fala com o servidor só por api.ts; aqui cada função vira um dublê.
vi.mock('../src/lib/api', () => ({
  MENSAGEM_SEM_SERVIDOR: 'Não foi possível falar com o servidor.',
  obterEstadoConfiguracao: vi.fn(),
  conectarChave: vi.fn(),
  descobrirEndpoint: vi.fn(),
  conectarEndpoint: vi.fn(),
  trocarCodigoOpenRouter: vi.fn(),
  desconectarChave: vi.fn(),
  listarProvedores: vi.fn(),
  listarMotores: vi.fn(),
  listarModelosPublicos: vi.fn(),
  listarCasosBenchessmark: vi.fn(),
  consultarEstadoMotor: vi.fn(),
  executarItemBenchessmark: vi.fn()
}));

import {
  conectarChave, conectarEndpoint, consultarEstadoMotor, descobrirEndpoint, desconectarChave, executarItemBenchessmark, listarCasosBenchessmark, listarModelosPublicos,
  listarMotores, listarProvedores, obterEstadoConfiguracao, trocarCodigoOpenRouter
} from '../src/lib/api';
import { adminAutenticado, tokenAdmin, validarTokenAdmin } from '../src/lib/adminAuth';
import { guardarPkce, lerPkce } from '../src/lib/pkce';
import { PREFERENCIAS_PADRAO } from '../src/lib/storage';
import { Benchessmark } from '../src/components/Benchessmark';
import { Conectar } from '../src/components/Conectar';
import { Administracao } from '../src/components/Administracao';
import { Inicio } from '../src/components/Inicio';
import { PrepararPartida } from '../src/components/PrepararPartida';

const ESTADO_LOCAL: EstadoConfiguracao = {
  temModeloUtilizavel: false,
  servidorLocal: true,
  tokenAdministrativoDefinido: false,
  https: false,
  limiteJogadasModeloMinuto: 30
};

function provedorConectado(parcial: Partial<ProvedorAdministrativo> = {}): ProvedorAdministrativo {
  return {
    id: 'p1',
    nome: 'OpenAI',
    tipo: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    ativo: true,
    autenticacao: 'bearer',
    caminhoModelos: '/models',
    caminhoGeracao: '/chat/completions',
    tempoLimiteMs: 30000,
    chaveConfigurada: true,
    chaveMascarada: '••••1234',
    modelos: [],
    ...parcial
  };
}

function renderizarInicio(estado: EstadoConfiguracao | null, aoAbrirConectar = vi.fn()) {
  render(
    <Inicio
      preferencias={{ ...PREFERENCIAS_PADRAO, nomeJogador: 'Ana' }}
      existePartida={false}
      estadoConfiguracao={estado}
      aoAbrirConectar={aoAbrirConectar}
      aoEscolherModo={vi.fn()}
      aoRetomar={vi.fn()}
      aoAbrirAdministracao={vi.fn()}
      aoAbrirPreferencias={vi.fn()}
      aoAlternarSom={vi.fn()}
    />
  );
  return aoAbrirConectar;
}

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  window.history.replaceState({}, '', '/conectar');
  vi.mocked(obterEstadoConfiguracao).mockResolvedValue(ESTADO_LOCAL);
  vi.mocked(listarProvedores).mockResolvedValue([]);
  vi.mocked(conectarChave).mockReset();
  vi.mocked(descobrirEndpoint).mockReset();
  vi.mocked(conectarEndpoint).mockReset();
  vi.mocked(trocarCodigoOpenRouter).mockReset();
  vi.mocked(desconectarChave).mockReset();
  vi.mocked(listarMotores).mockResolvedValue([]);
  vi.mocked(listarModelosPublicos).mockReset();
  vi.mocked(listarCasosBenchessmark).mockReset();
  vi.mocked(executarItemBenchessmark).mockReset();
  vi.mocked(consultarEstadoMotor).mockResolvedValue({ nome: 'Stockfish 18', origem: 'nativo', threads: 1, hashMb: 64, disponivel: true });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('cartão de IA no Início', () => {
  it('Início sem IA e servidor local mostra botão Conectar IA', () => {
    const aoAbrirConectar = renderizarInicio(ESTADO_LOCAL);
    fireEvent.click(screen.getByRole('button', { name: 'Conectar IA' }));
    expect(aoAbrirConectar).toHaveBeenCalledTimes(1);
  });

  it('Início sem IA e visitante mostra "O dono deste servidor ainda não conectou uma IA" sem botão', () => {
    renderizarInicio({ ...ESTADO_LOCAL, servidorLocal: false, tokenAdministrativoDefinido: true });
    expect(screen.getByText('O dono deste servidor ainda não conectou uma IA')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Conectar IA' })).toBeNull();
  });

  it('Início com IA conectada não mostra o cartão', () => {
    renderizarInicio({ ...ESTADO_LOCAL, temModeloUtilizavel: true });
    expect(screen.queryByRole('button', { name: 'Conectar IA' })).toBeNull();
    expect(screen.queryByText('O dono deste servidor ainda não conectou uma IA')).toBeNull();
  });
});

describe('senha da área restrita no Início (spec §2)', () => {
  function abrirAreaRestrita(aoAbrirAdministracao = vi.fn()) {
    render(
      <Inicio
        preferencias={{ ...PREFERENCIAS_PADRAO, nomeJogador: 'Ana' }}
        existePartida={false}
        aoEscolherModo={vi.fn()}
        aoRetomar={vi.fn()}
        aoAbrirAdministracao={aoAbrirAdministracao}
        aoAbrirPreferencias={vi.fn()}
        aoAlternarSom={vi.fn()}
      />
    );
    fireEvent.click(screen.getByTitle('Área restrita'));
    fireEvent.change(screen.getByLabelText('Senha'), { target: { value: 'token-digitado' } });
    fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
    return aoAbrirAdministracao;
  }

  it('token recusado pelo servidor (403): mostra o erro, não guarda nada e não abre a administração', async () => {
    const fetchMock = vi.fn(async () => Response.json({ mensagem: 'Senha de administração inválida ou ausente.' }, { status: 403 }));
    vi.stubGlobal('fetch', fetchMock);
    const aoAbrirAdministracao = abrirAreaRestrita();
    expect(await screen.findByRole('alert')).toHaveTextContent(/recusou/);
    expect(aoAbrirAdministracao).not.toHaveBeenCalled();
    expect(adminAutenticado()).toBe(false);
    expect(sessionStorage.length).toBe(0);
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>)['x-token-administrativo']).toBe('token-digitado');
  });

  it('sem rede: avisa que não falou com o servidor, sem chamar de senha errada', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    const aoAbrirAdministracao = abrirAreaRestrita();
    const alerta = await screen.findByRole('alert');
    expect(alerta).toHaveTextContent(/Não foi possível falar com o servidor/);
    expect(alerta).not.toHaveTextContent(/recusou/);
    expect(aoAbrirAdministracao).not.toHaveBeenCalled();
  });

  it('token aceito (200): guarda e abre a administração', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ provedores: [] })));
    const aoAbrirAdministracao = abrirAreaRestrita();
    await waitFor(() => expect(aoAbrirAdministracao).toHaveBeenCalledTimes(1));
    expect(tokenAdmin()).toBe('token-digitado');
  });
});

describe('modo "Contra a IA" no Início (Ruling R14)', () => {
  it('com modelo utilizável, o Início mostra "Contra a IA" a qualquer visitante e abre o modo modelo', () => {
    const aoEscolherModo = vi.fn();
    render(
      <Inicio
        preferencias={{ ...PREFERENCIAS_PADRAO, nomeJogador: 'Ana' }}
        existePartida={false}
        estadoConfiguracao={{ ...ESTADO_LOCAL, temModeloUtilizavel: true, servidorLocal: false, tokenAdministrativoDefinido: true }}
        aoEscolherModo={aoEscolherModo}
        aoRetomar={vi.fn()}
        aoAbrirAdministracao={vi.fn()}
        aoAbrirPreferencias={vi.fn()}
        aoAlternarSom={vi.fn()}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /Contra a IA/ }));
    expect(aoEscolherModo).toHaveBeenCalledWith('modelo');
  });

  it('sem modelo utilizável (ou sem resposta do servidor), o Início esconde "Contra a IA"', () => {
    renderizarInicio(ESTADO_LOCAL);
    expect(screen.queryByRole('button', { name: /Contra a IA/ })).toBeNull();
    cleanup();
    renderizarInicio(null);
    expect(screen.queryByRole('button', { name: /Contra a IA/ })).toBeNull();
  });

  it('a entrada do visitante abre uma partida só, sem controles de série, benchmark ou laboratório', () => {
    const aoIniciar = vi.fn();
    render(
      <PrepararPartida modo="modelo" entradaPublica modelos={[modeloPublico()]} aoVoltar={vi.fn()} aoIniciar={aoIniciar} aoAdministrar={vi.fn()} />
    );
    expect(screen.getByRole('heading', { name: 'Contra a IA' })).toBeInTheDocument();
    expect(screen.queryByText(/Laboratório|LAB ·/)).toBeNull();
    expect(screen.queryByLabelText('Partidas na série')).toBeNull();
    expect(screen.queryByText('Inverter cores a cada partida')).toBeNull();
    expect(screen.queryByText(/Custo estimado da série/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Iniciar série|Iniciar duelo/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Preparar tabuleiro/ }));
    expect(aoIniciar).toHaveBeenCalledWith(expect.objectContaining({ modo: 'modelo', modeloPublicoId: 'm1' }));
    expect(aoIniciar.mock.calls[0][0]).not.toHaveProperty('serie');
  });

  it('a entrada do visitante sem modelo não oferece a administração', () => {
    render(<PrepararPartida modo="modelo" entradaPublica modelos={[]} aoVoltar={vi.fn()} aoIniciar={vi.fn()} aoAdministrar={vi.fn()} />);
    expect(screen.queryByRole('button', { name: /administração/i })).toBeNull();
  });
});

describe('tela /conectar', () => {
  it('Conectar não local sem token mostra instruções e nenhum campo de chave', async () => {
    vi.mocked(obterEstadoConfiguracao).mockResolvedValue({ ...ESTADO_LOCAL, servidorLocal: false, tokenAdministrativoDefinido: false });
    const { container } = render(<Conectar aoVoltar={vi.fn()} />);
    expect(await screen.findByText(/TOKEN_ADMINISTRATIVO=/)).toBeInTheDocument();
    expect(container.querySelector('input[type="password"]')).toBeNull();
    expect(screen.queryByLabelText(/chave de api/i)).toBeNull();
    expect(listarProvedores).not.toHaveBeenCalled();
  });

  it('não local mostra o aviso de visitantes com o limite por minuto do servidor', async () => {
    vi.mocked(obterEstadoConfiguracao).mockResolvedValue({
      ...ESTADO_LOCAL,
      servidorLocal: false,
      tokenAdministrativoDefinido: true,
      limiteJogadasModeloMinuto: 12
    });
    render(<Conectar aoVoltar={vi.fn()} />);
    expect(
      await screen.findByText('Visitantes deste servidor jogam usando a sua chave, até 12 jogadas por minuto por endereço.')
    ).toBeInTheDocument();
  });

  it('retorno /conectar/openrouter com state divergente mostra "Recomece a conexão" e não chama trocarCodigoOpenRouter', async () => {
    guardarPkce({ verifier: 'verificador-da-aba', state: 'estado-certo' });
    window.history.replaceState({}, '', '/conectar/openrouter?code=codigo-123&state=estado-outro');
    render(<Conectar aoVoltar={vi.fn()} />);
    expect(await screen.findByText(/Recomece a conexão/)).toBeInTheDocument();
    expect(trocarCodigoOpenRouter).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe('/conectar');
    expect(window.location.search).toBe('');
    expect(lerPkce()).toBeNull();
  });

  it('retorno sem nada guardado na aba também pede para recomeçar, sem trocar', async () => {
    window.history.replaceState({}, '', '/conectar/openrouter?code=codigo-123&state=estado-certo');
    render(<Conectar aoVoltar={vi.fn()} />);
    expect(await screen.findByText(/Recomece a conexão/)).toBeInTheDocument();
    expect(trocarCodigoOpenRouter).not.toHaveBeenCalled();
    expect(window.location.search).toBe('');
  });

  it('retorno com state certo troca o código com o verifier da aba e mostra o aviso da troca', async () => {
    guardarPkce({ verifier: 'verificador-da-aba', state: 'estado-certo' });
    window.history.replaceState({}, '', '/conectar/openrouter?code=codigo-123&state=estado-certo');
    vi.mocked(trocarCodigoOpenRouter).mockResolvedValue({
      provedor: provedorConectado({ tipo: 'openrouter', nome: 'OpenRouter' }),
      aviso: 'Não deu para conferir a chave agora; ela será testada na primeira jogada.'
    });
    render(<Conectar aoVoltar={vi.fn()} />);
    expect(await screen.findByText(/ela será testada na primeira jogada/)).toBeInTheDocument();
    expect(trocarCodigoOpenRouter).toHaveBeenCalledTimes(1);
    expect(trocarCodigoOpenRouter).toHaveBeenCalledWith('codigo-123', 'verificador-da-aba');
    expect(window.location.search).toBe('');
    expect(lerPkce()).toBeNull();
  });

  it('colar chave chama conectarChave com o tipo escolhido e limpa o campo', async () => {
    vi.mocked(conectarChave).mockResolvedValue({ provedor: provedorConectado() });
    render(<Conectar aoVoltar={vi.fn()} />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Colar chave' }));
    expect(screen.getByText(/sem teto de gasto: crie no provedor uma chave com limite/i)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Provedor'), { target: { value: 'openai' } });
    const campo = screen.getByLabelText('Chave de API') as HTMLInputElement;
    expect(campo.type).toBe('password');
    fireEvent.change(campo, { target: { value: 'sk-teste-1234' } });
    fireEvent.click(screen.getByRole('button', { name: 'Conectar chave' }));
    await waitFor(() => expect(conectarChave).toHaveBeenCalledWith('openai', 'sk-teste-1234', undefined));
    expect(campo.value).toBe('');
    expect(localStorage.length).toBe(0);
    expect(JSON.stringify({ ...sessionStorage })).not.toContain('sk-teste-1234');
    expect(window.location.href).not.toContain('sk-teste-1234');
  });

  it('trocar o provedor apaga a chave colada (ela não vai para outro terceiro)', async () => {
    render(<Conectar aoVoltar={vi.fn()} />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Colar chave' }));
    fireEvent.change(screen.getByLabelText('Provedor'), { target: { value: 'openai' } });
    const campo = screen.getByLabelText('Chave de API') as HTMLInputElement;
    fireEvent.change(campo, { target: { value: 'sk-da-openai' } });
    fireEvent.change(screen.getByLabelText('Provedor'), { target: { value: 'anthropic' } });
    expect(campo.value).toBe('');
    expect(screen.getByRole('button', { name: 'Conectar chave' })).toBeDisabled();
    expect(conectarChave).not.toHaveBeenCalled();
  });

  it('falha de rede (TypeError do fetch) aparece em português, não "Failed to fetch"', async () => {
    vi.mocked(conectarChave).mockRejectedValue(new TypeError('Failed to fetch'));
    render(<Conectar aoVoltar={vi.fn()} />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Colar chave' }));
    fireEvent.change(screen.getByLabelText('Provedor'), { target: { value: 'openai' } });
    fireEvent.change(screen.getByLabelText('Chave de API'), { target: { value: 'sk-teste-1234' } });
    fireEvent.click(screen.getByRole('button', { name: 'Conectar chave' }));
    expect(await screen.findByText('Não foi possível falar com o servidor.')).toBeInTheDocument();
    expect(screen.queryByText(/Failed to fetch/)).toBeNull();
  });

  it('falha de rede ao ler o estado do servidor também aparece em português', async () => {
    vi.mocked(obterEstadoConfiguracao).mockRejectedValue(new TypeError('Failed to fetch'));
    render(<Conectar aoVoltar={vi.fn()} />);
    expect(await screen.findByText('Não foi possível falar com o servidor.')).toBeInTheDocument();
    expect(screen.queryByText(/Failed to fetch/)).toBeNull();
  });

  it('erro do servidor com mensagem continua mostrando a mensagem do servidor', async () => {
    vi.mocked(conectarChave).mockRejectedValue(new Error('Chave recusada por OpenAI. Confira se copiou a chave inteira e tente de novo.'));
    render(<Conectar aoVoltar={vi.fn()} />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Colar chave' }));
    fireEvent.change(screen.getByLabelText('Provedor'), { target: { value: 'openai' } });
    fireEvent.change(screen.getByLabelText('Chave de API'), { target: { value: 'sk-teste-1234' } });
    fireEvent.click(screen.getByRole('button', { name: 'Conectar chave' }));
    expect(await screen.findByText(/Chave recusada por OpenAI/)).toBeInTheDocument();
  });

  it('sucesso ao conectar oferece "Jogar contra a IA"', async () => {
    const liberado = { id: 'gpt', nome: 'GPT', protocolo: 'openai-chat' as const, liberado: true, disponivel: true, manual: false, padrao: true };
    vi.mocked(conectarChave).mockResolvedValue({ provedor: provedorConectado({ modelos: [liberado] }) });
    const aoJogarContraIa = vi.fn();
    render(<Conectar aoVoltar={vi.fn()} aoJogarContraIa={aoJogarContraIa} />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Colar chave' }));
    fireEvent.change(screen.getByLabelText('Provedor'), { target: { value: 'openai' } });
    fireEvent.change(screen.getByLabelText('Chave de API'), { target: { value: 'sk-teste-1234' } });
    fireEvent.click(screen.getByRole('button', { name: 'Conectar chave' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Jogar contra a IA' }));
    expect(aoJogarContraIa).toHaveBeenCalledTimes(1);
  });

  it('teto da OpenRouter: só aceita positivo abaixo de 1.000.000 com até 2 casas, ou vazio; o resto bloqueia e não sai da tela', async () => {
    const irPara = vi.fn();
    render(<Conectar aoVoltar={vi.fn()} irPara={irPara} />);
    const teto = (await screen.findByLabelText('Teto de gasto (US$)')) as HTMLInputElement;
    expect(teto.value).toBe('5');
    const botao = screen.getByRole('button', { name: 'Conectar com OpenRouter' });

    for (const invalido of ['0', '-1', '1000000', '5.123', '2,555', 'abc', '1e3']) {
      fireEvent.change(teto, { target: { value: invalido } });
      expect(screen.getByRole('alert')).toHaveTextContent(/maior que zero e menor que 1\.000\.000/);
      expect(botao).toBeDisabled();
      fireEvent.click(botao);
    }
    expect(irPara).not.toHaveBeenCalled();
    expect(lerPkce()).toBeNull();

    fireEvent.change(teto, { target: { value: '2,50' } });
    expect(botao).toBeEnabled();
    fireEvent.click(botao);
    await waitFor(() => expect(irPara).toHaveBeenCalledTimes(1));
    const destino = new URL(irPara.mock.calls[0][0] as string);
    expect(destino.origin + destino.pathname).toBe('https://openrouter.ai/auth');
    expect(destino.searchParams.get('limit')).toBe('2.5');
    expect(destino.searchParams.get('expiration')).toBe('never');
    expect(destino.searchParams.get('state')).toBe(lerPkce()?.state);

    fireEvent.change(teto, { target: { value: '' } });
    fireEvent.click(botao);
    await waitFor(() => expect(irPara).toHaveBeenCalledTimes(2));
    expect(new URL(irPara.mock.calls[1][0] as string).searchParams.has('limit')).toBe(false);
  });

  it('servidor hospedado sem https esconde a aba OpenRouter e explica X-Forwarded-Proto e CONFIAR_PROXY', async () => {
    sessionStorage.setItem('xadrez-admin-sessao', '1');
    sessionStorage.setItem('xadrez-admin-token', 'token-do-dono');
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ provedores: [] })));
    vi.mocked(obterEstadoConfiguracao).mockResolvedValue({ ...ESTADO_LOCAL, servidorLocal: false, tokenAdministrativoDefinido: true, https: false });
    render(<Conectar aoVoltar={vi.fn()} />);
    expect(await screen.findByLabelText('Chave de API')).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'OpenRouter' })).toBeNull();
    expect(screen.getByText(/X-Forwarded-Proto/)).toBeInTheDocument();
    expect(screen.getByText(/CONFIAR_PROXY=true/)).toBeInTheDocument();
  });

  it('lista de conectados mostra modelos liberados, chave mascarada e desconecta; na OpenRouter avisa onde revogar', async () => {
    const openrouter = provedorConectado({
      id: 'or',
      tipo: 'openrouter',
      nome: 'OpenRouter',
      chaveMascarada: '••••abcd',
      modelos: [
        { id: 'a', nome: 'A', protocolo: 'openai-chat', liberado: true, disponivel: true, manual: false, padrao: true },
        { id: 'b', nome: 'B', protocolo: 'openai-chat', liberado: true, disponivel: true, manual: false, padrao: false },
        { id: 'c', nome: 'C', protocolo: 'openai-chat', liberado: false, disponivel: true, manual: false, padrao: false }
      ]
    });
    vi.mocked(listarProvedores).mockResolvedValue([openrouter]);
    vi.mocked(desconectarChave).mockResolvedValue({ ...openrouter, ativo: false, chaveConfigurada: false, chaveMascarada: undefined });
    vi.stubGlobal('confirm', vi.fn(() => true));
    render(<Conectar aoVoltar={vi.fn()} />);
    expect(await screen.findByText('2 modelos liberados')).toBeInTheDocument();
    expect(screen.getByText('••••abcd')).toBeInTheDocument();
    const revogar = screen.getAllByRole('link', { name: /openrouter\.ai\/settings\/keys/ });
    expect(revogar[0]).toHaveAttribute('href', 'https://openrouter.ai/settings/keys');
    vi.mocked(listarProvedores).mockResolvedValue([]);
    fireEvent.click(screen.getByRole('button', { name: 'Desconectar OpenRouter' }));
    await waitFor(() => expect(desconectarChave).toHaveBeenCalledWith('or'));
  });
});

describe('validarTokenAdmin', () => {
  it('validarTokenAdmin com 403 não grava sessão', async () => {
    const fetchMock = vi.fn(async () => Response.json({ mensagem: 'Senha de administração inválida ou ausente.' }, { status: 403 }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await validarTokenAdmin('token-errado')).toBe('recusado');
    expect(adminAutenticado()).toBe(false);
    expect(tokenAdmin()).toBeNull();
    expect(sessionStorage.length).toBe(0);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/administracao/provedores');
    expect((init.headers as Record<string, string>)['x-token-administrativo']).toBe('token-errado');
  });

  it('validarTokenAdmin com 200 grava a sessão e o token', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ provedores: [] })));
    expect(await validarTokenAdmin('  token-certo  ')).toBe('aceito');
    expect(adminAutenticado()).toBe(true);
    expect(tokenAdmin()).toBe('token-certo');
  });

  it('validarTokenAdmin sem rede ou com 500 devolve sem-servidor e não grava nada', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    expect(await validarTokenAdmin('token')).toBe('sem-servidor');
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ mensagem: 'erro' }, { status: 500 })));
    expect(await validarTokenAdmin('token')).toBe('sem-servidor');
    expect(sessionStorage.length).toBe(0);
  });
});

describe('Administração: senha conferida no servidor', () => {
  function abrirAdministracao() {
    vi.mocked(listarProvedores).mockClear();
    render(<Administracao aoVoltar={vi.fn()} aoAbrirLab={vi.fn()} aoAbrirBenchessmark={vi.fn()} aoAbrirConectar={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Senha'), { target: { value: 'qualquer-coisa' } });
    fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
  }

  it('senha recusada (403) não abre o painel nem guarda nada', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ mensagem: 'Senha de administração inválida ou ausente.' }, { status: 403 })));
    abrirAdministracao();
    expect(await screen.findByRole('alert')).toHaveTextContent(/recusou esse token/);
    expect(screen.getByLabelText('Senha')).toBeInTheDocument();
    expect(sessionStorage.length).toBe(0);
    expect(listarProvedores).not.toHaveBeenCalled();
  });

  it('sem rede, diz que não falou com o servidor (não chama de senha errada)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    abrirAdministracao();
    const alerta = await screen.findByRole('alert');
    expect(alerta).toHaveTextContent(/Não foi possível falar com o servidor/);
    expect(alerta).not.toHaveTextContent(/recusou/);
  });

  it('senha aceita (200) abre o painel e carrega os provedores', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ provedores: [] })));
    vi.mocked(listarProvedores).mockResolvedValue([]);
    abrirAdministracao();
    await waitFor(() => expect(listarProvedores).toHaveBeenCalled());
    expect(tokenAdmin()).toBe('qualquer-coisa');
  });
});

function modeloPublico(parcial: Partial<ModeloPublico> = {}): ModeloPublico {
  return { idPublico: 'm1', provedor: 'OpenAI', nome: 'GPT Régio', disponivel: true, padrao: true, ...parcial };
}

function casosDeTeste(ids: string[]): CasoBenchessmark[] {
  return ids.map(id => ({ id, titulo: id, tema: 'tema', dificuldade: 'essencial', fen: '8/8/8/8/8/8/8/8 w - - 0 1', descricao: id }));
}

const ESTIMATIVA = {
  partida: { tipico: 0.12, pior: 0.8 },
  casoBenchessmark: { tipico: 0.02, pior: 0.07 }
};

/** Modelo com teto elevado pelo raciocínio (Ruling R13): a interface mostra só o pior caso. */
const ESTIMATIVA_SO_TETO = {
  partida: { tipico: 1.03, pior: 122.4, soTeto: true as const },
  casoBenchessmark: { tipico: 1.0, pior: 3.0, soTeto: true as const }
};

describe('custos na interface', () => {
  it('PrepararPartida mostra a faixa de custo de um modelo com estimativa', async () => {
    const modelos = [
      modeloPublico({ preco: { entradaUsdPorMilhao: 2, saidaUsdPorMilhao: 8 }, estimativa: ESTIMATIVA }),
      modeloPublico({ idPublico: 'm2', nome: 'Modelo Sem Preço', padrao: false }),
      modeloPublico({
        idPublico: 'm3',
        nome: 'Modelo Barato',
        padrao: false,
        estimativa: { partida: { tipico: 0.004, pior: 0.009 }, casoBenchessmark: { tipico: 0, pior: 0 } }
      })
    ];
    render(<PrepararPartida modo="modelo" modelos={modelos} aoVoltar={vi.fn()} aoIniciar={vi.fn()} aoAdministrar={vi.fn()} />);
    expect(await screen.findByRole('option', { name: /GPT Régio.*~US\$ 0,12 a US\$ 0,80 por partida/ })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /Modelo Sem Preço.*preço desconhecido/ })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /Modelo Barato.*< US\$ 0,01 por partida/ })).toBeInTheDocument();
  });

  it('PrepararPartida mostra só o teto ("até") para modelo com teto elevado pelo raciocínio', async () => {
    const modelos = [modeloPublico({ estimativa: ESTIMATIVA_SO_TETO })];
    render(<PrepararPartida modo="modelo" modelos={modelos} aoVoltar={vi.fn()} aoIniciar={vi.fn()} aoAdministrar={vi.fn()} />);
    expect(await screen.findByRole('option', { name: /GPT Régio — até US\$ 122,40 por partida$/ })).toBeInTheDocument();
  });

  it('série do benchmark assistido mostra partidas × custo (lado A + lado B) antes de "Iniciar série"', () => {
    const modelos = [
      modeloPublico({ estimativa: ESTIMATIVA }),
      modeloPublico({ idPublico: 'm2', nome: 'GPT Barato', padrao: false, estimativa: { partida: { tipico: 0.05, pior: 0.2 }, casoBenchessmark: { tipico: 0, pior: 0 } } })
    ];
    render(<PrepararPartida modo="benchmark" modelos={modelos} aoVoltar={vi.fn()} aoIniciar={vi.fn()} aoAdministrar={vi.fn()} />);
    // Dois lados Stockfish: nada a pagar, nenhuma linha de custo.
    expect(screen.queryByText(/Custo estimado da série/)).toBeNull();
    const [modeloA, modeloB] = screen.getAllByRole('button', { name: 'Modelo' });
    fireEvent.click(modeloA);
    // Só A é modelo: 4 partidas × (US$ 0,12 a US$ 0,80).
    expect(screen.getByText('Custo estimado da série: ~US$ 0,48 a US$ 3,20')).toBeInTheDocument();
    fireEvent.click(modeloB);
    // A + B: 4 × (0,12 + 0,05) a 4 × (0,80 + 0,20).
    expect(screen.getByText('Custo estimado da série: ~US$ 0,68 a US$ 4,00')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Partidas na série'), { target: { value: '2' } });
    expect(screen.getByText('Custo estimado da série: ~US$ 0,34 a US$ 2,00')).toBeInTheDocument();
    // A linha fica junto do botão de rodar a série.
    const botao = screen.getByRole('button', { name: /Iniciar série/ });
    expect(botao.previousElementSibling).toHaveTextContent('Custo estimado da série: ~US$ 0,34 a US$ 2,00');
  });

  it('série com um lado "só teto" mostra "até"; sem preço em nenhum lado, "preço desconhecido"', () => {
    const comTeto = [modeloPublico({ estimativa: ESTIMATIVA }), modeloPublico({ idPublico: 'm2', nome: 'GPT Teto', padrao: false, estimativa: ESTIMATIVA_SO_TETO })];
    const primeira = render(<PrepararPartida modo="benchmark" modelos={comTeto} aoVoltar={vi.fn()} aoIniciar={vi.fn()} aoAdministrar={vi.fn()} />);
    for (const botao of screen.getAllByRole('button', { name: 'Modelo' })) fireEvent.click(botao);
    // 4 × (US$ 0,80 + US$ 122,40) no pior caso.
    expect(screen.getByText('Custo estimado da série: até US$ 492,80')).toBeInTheDocument();
    primeira.unmount();

    const semPreco = [modeloPublico({ nome: 'Sem Preço A' }), modeloPublico({ idPublico: 'm2', nome: 'Sem Preço B', padrao: false })];
    render(<PrepararPartida modo="benchmark" modelos={semPreco} aoVoltar={vi.fn()} aoIniciar={vi.fn()} aoAdministrar={vi.fn()} />);
    for (const botao of screen.getAllByRole('button', { name: 'Modelo' })) fireEvent.click(botao);
    expect(screen.getByText('Custo estimado da série: preço desconhecido')).toBeInTheDocument();
  });

  it('Benchessmark mostra "até" quando algum modelo escolhido tem só o teto', async () => {
    vi.mocked(listarCasosBenchessmark).mockResolvedValue(casosDeTeste(['mate-escolar', 'ruy-lopez']));
    vi.mocked(listarModelosPublicos).mockResolvedValue([
      modeloPublico({ estimativa: ESTIMATIVA }),
      modeloPublico({ idPublico: 'm2', nome: 'GPT Teto', padrao: false, estimativa: ESTIMATIVA_SO_TETO })
    ]);
    render(<Benchessmark aoVoltar={vi.fn()} aoAdministrar={vi.fn()} />);
    // 2 casos × (US$ 0,07 + US$ 3,00) no pior caso: só o total de cima.
    expect(await screen.findByText('Custo estimado: até US$ 6,14')).toBeInTheDocument();
  });

  it('Benchessmark mostra o total estimado para N casos antes de rodar', async () => {
    const rapidos = ['mate-escolar', 'ruy-lopez', 'gambito-dama', 'figado-frito', 'rei-e-peao', 'meio-jogo-complexo'];
    vi.mocked(listarCasosBenchessmark).mockResolvedValue(casosDeTeste([...rapidos, 'final-torres', 'final-bispos']));
    vi.mocked(listarModelosPublicos).mockResolvedValue([modeloPublico({ estimativa: ESTIMATIVA })]);
    render(<Benchessmark aoVoltar={vi.fn()} aoAdministrar={vi.fn()} />);

    // Suíte rápida: 6 casos × (US$ 0,02 típico, US$ 0,07 pior).
    expect(await screen.findByText('Custo estimado: ~US$ 0,12 a US$ 0,42')).toBeInTheDocument();
    // Suíte completa: 8 casos × (US$ 0,02 típico, US$ 0,07 pior).
    fireEvent.click(screen.getByRole('button', { name: /Completa/ }));
    expect(screen.getByText('Custo estimado: ~US$ 0,16 a US$ 0,56')).toBeInTheDocument();
    // O custo aparece antes do botão e nada rodou.
    expect(screen.getByRole('button', { name: /Executar Benchessmark/ })).toBeEnabled();
    expect(executarItemBenchessmark).not.toHaveBeenCalled();
  });

  it('Benchessmark sem preço mostra "preço desconhecido" e, com vários modelos, soma só os que têm preço', async () => {
    vi.mocked(listarCasosBenchessmark).mockResolvedValue(casosDeTeste(['mate-escolar', 'ruy-lopez']));
    vi.mocked(listarModelosPublicos).mockResolvedValue([modeloPublico({ idPublico: 'sem', nome: 'Sem Preço' })]);
    const primeira = render(<Benchessmark aoVoltar={vi.fn()} aoAdministrar={vi.fn()} />);
    expect(await screen.findByText('Custo estimado: preço desconhecido')).toBeInTheDocument();
    primeira.unmount();

    vi.mocked(listarModelosPublicos).mockResolvedValue([
      modeloPublico({ estimativa: ESTIMATIVA }),
      modeloPublico({ idPublico: 'sem', nome: 'Sem Preço', padrao: false })
    ]);
    render(<Benchessmark aoVoltar={vi.fn()} aoAdministrar={vi.fn()} />);
    // 2 casos × (US$ 0,02, US$ 0,07) só do modelo com preço.
    expect(await screen.findByText('Custo estimado: ~US$ 0,04 a US$ 0,14 (sem preço: 1 modelo)')).toBeInTheDocument();
  });
});

describe('aba Endpoint próprio (BYOK custom)', () => {
  const DESCOBERTA = {
    formato: 'openai' as const,
    autenticacao: 'bearer' as const,
    semCriptografia: false,
    modelos: [{ id: 'modelo-a', nome: 'modelo-a' }, { id: 'modelo-b', nome: 'Modelo B' }]
  };

  async function abrirAba() {
    render(<Conectar aoVoltar={vi.fn()} />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Endpoint próprio' }));
  }

  it('buscar mostra o formato e os modelos, sem marcar nenhum quando há vários', async () => {
    vi.mocked(descobrirEndpoint).mockResolvedValue(DESCOBERTA);
    await abrirAba();
    fireEvent.change(screen.getByLabelText('Endereço base'), { target: { value: ' https://gw.exemplo/v1 ' } });
    fireEvent.change(screen.getByLabelText('Chave de API'), { target: { value: 'sk-teste' } });
    fireEvent.click(screen.getByRole('button', { name: 'Buscar modelos' }));
    expect(await screen.findByText('OpenAI (chat/completions)')).toBeInTheDocument();
    expect(descobrirEndpoint).toHaveBeenCalledWith('https://gw.exemplo/v1', 'sk-teste');
    expect(screen.getByLabelText(/Modelo B/)).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'Conectar endpoint' })).toBeDisabled();
    expect(screen.queryByText(/sem criptografia/)).toBeNull();
  });

  it('http remoto mostra o aviso de chave sem criptografia', async () => {
    vi.mocked(descobrirEndpoint).mockResolvedValue({ ...DESCOBERTA, semCriptografia: true });
    await abrirAba();
    fireEvent.change(screen.getByLabelText('Endereço base'), { target: { value: 'http://198.51.100.20:8080/v1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Buscar modelos' }));
    expect(await screen.findByText(/a chave vai sem criptografia/)).toBeInTheDocument();
  });

  it('trocar o endereço descarta a lista encontrada', async () => {
    vi.mocked(descobrirEndpoint).mockResolvedValue(DESCOBERTA);
    await abrirAba();
    fireEvent.change(screen.getByLabelText('Endereço base'), { target: { value: 'https://gw.exemplo/v1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Buscar modelos' }));
    await screen.findByText('OpenAI (chat/completions)');
    fireEvent.change(screen.getByLabelText('Endereço base'), { target: { value: 'https://outro.exemplo/v1' } });
    expect(screen.queryByText('OpenAI (chat/completions)')).toBeNull();
    expect(screen.getByRole('button', { name: 'Buscar modelos' })).toBeEnabled();
  });

  it('conectar manda os marcados e limpa a chave', async () => {
    vi.mocked(descobrirEndpoint).mockResolvedValue(DESCOBERTA);
    vi.mocked(conectarEndpoint).mockResolvedValue({
      provedor: provedorConectado({ tipo: 'personalizado', nome: 'Meu gateway', modelos: [] })
    });
    await abrirAba();
    fireEvent.change(screen.getByLabelText('Endereço base'), { target: { value: 'https://gw.exemplo/v1' } });
    fireEvent.change(screen.getByLabelText('Chave de API'), { target: { value: 'sk-teste' } });
    fireEvent.change(screen.getByLabelText('Nome (opcional)'), { target: { value: 'Meu gateway' } });
    fireEvent.click(screen.getByRole('button', { name: 'Buscar modelos' }));
    fireEvent.click(await screen.findByLabelText(/Modelo B/));
    fireEvent.click(screen.getByRole('button', { name: 'Conectar endpoint' }));
    expect(await screen.findByText(/Conexão com Meu gateway pronta/)).toBeInTheDocument();
    expect(conectarEndpoint).toHaveBeenCalledWith({ nome: 'Meu gateway', baseUrl: 'https://gw.exemplo/v1', chave: 'sk-teste', liberados: ['modelo-b'] });
    expect(screen.getByLabelText('Chave de API')).toHaveValue('');
    // O próximo endpoint começa do zero: nome e endereço do anterior não passam para ele.
    expect(screen.getByLabelText('Nome (opcional)')).toHaveValue('');
    expect(screen.getByLabelText('Endereço base')).toHaveValue('');
  });

  it('Enter no filtro não conecta', async () => {
    const muitos = Array.from({ length: 14 }, (_, i) => ({ id: `m-${i}`, nome: `m-${i}` }));
    vi.mocked(descobrirEndpoint).mockResolvedValue({ ...DESCOBERTA, modelos: muitos });
    await abrirAba();
    fireEvent.change(screen.getByLabelText('Endereço base'), { target: { value: 'https://gw.exemplo/v1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Buscar modelos' }));
    fireEvent.click(await screen.findByLabelText('m-3'));
    const filtro = screen.getByLabelText('Filtrar modelos');
    const enter = createEvent.keyDown(filtro, { key: 'Enter' });
    fireEvent(filtro, enter);
    expect(enter.defaultPrevented).toBe(true);
    expect(conectarEndpoint).not.toHaveBeenCalled();
  });

  it('erro na busca aparece na tela', async () => {
    vi.mocked(descobrirEndpoint).mockRejectedValue(new Error('O endpoint recusou a chave. Confira se copiou a chave inteira e tente de novo.'));
    await abrirAba();
    fireEvent.change(screen.getByLabelText('Endereço base'), { target: { value: 'https://gw.exemplo/v1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Buscar modelos' }));
    expect(await screen.findByText(/O endpoint recusou a chave/)).toBeInTheDocument();
    // Nova busca que dá certo tira o aviso antigo da tela.
    vi.mocked(descobrirEndpoint).mockResolvedValue(DESCOBERTA);
    fireEvent.click(screen.getByRole('button', { name: 'Buscar modelos' }));
    expect(await screen.findByText('OpenAI (chat/completions)')).toBeInTheDocument();
    expect(screen.queryByText(/O endpoint recusou a chave/)).toBeNull();
  });
});
