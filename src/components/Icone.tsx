import type { SVGProps } from 'react';

export type NomeIcone = 'som'|'mudo'|'engrenagem'|'girar'|'voltar'|'mais'|'copiar'|'baixar'|'bandeira'|'empate'|'desfazer'|'tela'|'fechar'|'xadrez'|'modelo'|'pessoas'|'relogio'|'escudo'|'atualizar'|'teste'|'salvar'|'lixeira'|'coroa'|'inicio'|'historico'|'olho'|'chave'|'servidor'|'adicionar'|'avancar';

const caminhos: Record<NomeIcone, React.ReactNode> = {
  som: <><path d="M4 10v4h4l5 4V6L8 10H4Z"/><path d="M17 9a4 4 0 0 1 0 6M19.5 6.5a8 8 0 0 1 0 11"/></>,
  mudo: <><path d="M4 10v4h4l5 4V6L8 10H4Z"/><path d="m17 10 5 5m0-5-5 5"/></>,
  engrenagem: <><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06-2.83 2.83-.06-.06A1.7 1.7 0 0 0 15 19.4a1.7 1.7 0 0 0-1 .6 1.7 1.7 0 0 0-.4 1.1V21h-4v-.1A1.7 1.7 0 0 0 8.6 19.4a1.7 1.7 0 0 0-1.88.34l-.06.06-2.83-2.83.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-.6-1 1.7 1.7 0 0 0-1.1-.4H3v-4h.1A1.7 1.7 0 0 0 4.6 8.6a1.7 1.7 0 0 0-.34-1.88l-.06-.06 2.83-2.83.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-.6 1.7 1.7 0 0 0 .4-1.1V3h4v.1A1.7 1.7 0 0 0 15.4 4.6a1.7 1.7 0 0 0 1.88-.34l.06-.06 2.83 2.83-.06.06A1.7 1.7 0 0 0 19.4 9c.13.35.34.67.6 1 .28.29.67.43 1.1.4h.1v4h-.1c-.43-.03-.82.11-1.1.4-.26.33-.47.65-.6 1Z"/></>,
  girar: <><path d="M20 7v5h-5"/><path d="M4 17v-5h5"/><path d="M6.1 8A8 8 0 0 1 20 12M17.9 16A8 8 0 0 1 4 12"/></>,
  voltar: <><path d="m15 18-6-6 6-6"/><path d="M9 12h11"/></>,
  mais: <><circle cx="12" cy="5" r="1" fill="currentColor"/><circle cx="12" cy="12" r="1" fill="currentColor"/><circle cx="12" cy="19" r="1" fill="currentColor"/></>,
  copiar: <><rect x="8" y="8" width="11" height="11" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/></>,
  baixar: <><path d="M12 3v12m-5-5 5 5 5-5"/><path d="M5 21h14"/></>,
  bandeira: <><path d="M5 22V4"/><path d="M5 5h11l-2 4 2 4H5"/></>,
  empate: <><path d="M5 8h14M5 16h14"/><path d="m8 5-3 3 3 3m8 2 3 3-3 3"/></>,
  desfazer: <><path d="M9 7 4 12l5 5"/><path d="M5 12h8a6 6 0 0 1 6 6"/></>,
  tela: <><rect x="3" y="4" width="18" height="14" rx="2"/><path d="M8 22h8M12 18v4"/></>,
  fechar: <path d="m6 6 12 12M18 6 6 18"/>,
  xadrez: <><path d="M8 21h8M7 17h10l-1 4H8l-1-4Z"/><path d="M9 17v-4l2-2-2-2 3-6 3 6-2 2 2 2v4"/></>,
  modelo: <><path d="M12 3 4.5 7.2v9.6L12 21l7.5-4.2V7.2L12 3Z"/><path d="m4.8 7.5 7.2 4.1 7.2-4.1M12 21v-9.4"/></>,
  pessoas: <><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></>,
  relogio: <><circle cx="12" cy="13" r="8"/><path d="M12 9v4l3 2M9 2h6"/></>,
  escudo: <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/>,
  atualizar: <><path d="M20 7v5h-5M4 17v-5h5"/><path d="M6.1 8A8 8 0 0 1 20 12M17.9 16A8 8 0 0 1 4 12"/></>,
  teste: <><path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.7 3h10.6A2 2 0 0 0 19 18l-5-9V3"/><path d="M8 15h8"/></>,
  salvar: <><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2Z"/><path d="M17 21v-8H7v8M7 3v5h8"/></>,
  lixeira: <><path d="M3 6h18M8 6V4h8v2M19 6l-1 15H6L5 6"/><path d="M10 11v6M14 11v6"/></>,
  coroa: <><path d="M4 18h16l-1.5-10-4 4L12 5l-2.5 7-4-4L4 18Z"/><path d="M5 21h14"/></>,
  inicio: <><path d="m3 11 9-8 9 8"/><path d="M5 10v11h14V10M9 21v-7h6v7"/></>,
  historico: <><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5M12 7v5l3 2"/></>,
  olho: <><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></>,
  chave: <><circle cx="8" cy="15" r="4"/><path d="m11 12 9-9m-3 3 3 3m-6 0 3 3"/></>,
  servidor: <><rect x="3" y="3" width="18" height="6" rx="2"/><rect x="3" y="15" width="18" height="6" rx="2"/><path d="M7 6h.01M7 18h.01"/></>,
  adicionar: <path d="M12 5v14M5 12h14"/>,
  avancar: <><path d="m9 18 6-6-6-6"/><path d="M4 12h11"/></>
};

interface IconeProps extends SVGProps<SVGSVGElement> { nome: NomeIcone; tamanho?: number }
export function Icone({ nome, tamanho = 22, ...props }: IconeProps) {
  return <svg width={tamanho} height={tamanho} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>{caminhos[nome]}</svg>;
}
