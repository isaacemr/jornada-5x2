/** Exportação da escala em PDF e XLSX. */
import { CORES_TURNO_ARGB } from '../componentes/EditorTurnos';
import { duracaoTrabalhadaTurno } from '../dominio/cobertura';
import { agruparPorTurno, rotulosColunas } from '../dominio/escala';
import { formatarData, formatarDuracao, somarDias } from '../dominio/tempo';
import { FOLGA, type EscalaSetor, type Funcionario } from '../dominio/tipos';
import { carregarExcelJS, ESTILO_CABECALHO, workbookParaBlob } from './exceljs';
import { cabecalho, criarPdf, finalizar, pdfParaBlob, tabela, yAposTabela } from './pdf';

export interface TabelaEscala {
  titulo: string;
  periodo: string;
  colunas: string[];
  linhas: { nome: string; celulas: string[]; horasPorSemana: string[] }[];
  legenda: { sigla: string; descricao: string; indice: number }[];
  /** Funcionários separados por turno em cada semana (como na tela). */
  gruposPorSemana: GrupoTurno[][];
  /** Separação pelo turno mais trabalhado no período todo (planilha, com todas as semanas lado a lado). */
  gruposPeriodo: GrupoTurno[];
}

export interface GrupoTurno {
  titulo: string;
  /** Índice do turno (cor); -1 = só folgas. */
  indice: number;
  /** Posições em `linhas`. */
  linhas: number[];
}

function gruposDaEscala(e: EscalaSetor, semana: number | null): GrupoTurno[] {
  return agruparPorTurno(e.linhas, e.turnos, semana).map((g) => ({
    titulo: `${g.turno ? `${g.turno.nome} (${g.turno.inicio}–${g.turno.fim})` : semana === null ? 'Folga em todo o período' : 'Folga a semana toda'} · ${g.itens.length} funcionário(s)`,
    indice: g.indice,
    linhas: g.itens.map((i) => i.li),
  }));
}

/** Sigla curta do turno para caber na célula (primeiras letras); turnos sem nome próprio aparecem como "Turno N". */
export function siglaTurno(nome: string, indice: number): string {
  const generico = nome.trim().match(/^(novo\s+)?turno(?:\s+(\d+))?$/i);
  if (generico) return generico[1] ? `Turno ${indice + 1}` : generico[2] ? `Turno ${generico[2]}` : 'Turno';
  const s = nome.trim().slice(0, 3).toUpperCase();
  return s || `Turno ${indice + 1}`;
}

/** Siglas únicas para cada turno (acrescenta número em caso de repetição). */
export function siglasUnicas(nomes: string[]): string[] {
  const usadas = new Set<string>(['F']);
  return nomes.map((n, i) => {
    let s = siglaTurno(n, i);
    let k = 2;
    const base = siglaTurno(n, i);
    while (usadas.has(s)) s = base.startsWith('Turno') ? `${base}-${k++}` : `${base.slice(0, 2)}${k++}`;
    usadas.add(s);
    return s;
  });
}

export interface OpcoesExportacao {
  /** Exporta só as pessoas deste turno (id). Vazio = todos os turnos. */
  turnoId?: string;
}

export function montarTabelaEscala(e: EscalaSetor, funcionarios: Funcionario[], opcoes: OpcoesExportacao = {}): TabelaEscala {
  const turnoSel = e.turnos.find((t) => t.id === opcoes.turnoId);
  const so = (gs: GrupoTurno[]) => (turnoSel ? gs.filter((g) => g.indice === e.turnos.indexOf(turnoSel)) : gs);
  const siglas = siglasUnicas(e.turnos.map((t) => t.nome));
  const porId = new Map(e.turnos.map((t, i) => [t.id, { t, i, sigla: siglas[i] }]));
  const nomes = new Map(funcionarios.map((f) => [f.id, f.nome]));
  const fim = somarDias(e.inicio, e.semanas * 7 - 1);
  return {
    titulo: `Escala — ${e.setor}${turnoSel ? ` — turno ${turnoSel.nome}` : ''}`,
    periodo: `${formatarData(e.inicio)} a ${formatarData(fim)}`,
    colunas: rotulosColunas(e.inicio, e.semanas),
    linhas: e.linhas.map((l) => ({
      nome: nomes.get(l.funcionarioId) ?? '(funcionário removido)',
      celulas: l.celulas.map((c) => (c === FOLGA || !porId.has(c) ? 'F' : porId.get(c)!.sigla)),
      horasPorSemana: Array.from({ length: e.semanas }, (_, w) =>
        formatarDuracao(
          l.celulas.slice(w * 7, w * 7 + 7).reduce((s, c) => s + (porId.has(c) ? duracaoTrabalhadaTurno(porId.get(c)!.t) : 0), 0),
        ),
      ),
    })),
    legenda: [
      ...e.turnos.map((t, i) => ({ sigla: siglas[i], descricao: `${t.nome}: ${t.inicio}-${t.fim} (intervalo ${t.intervaloMin} min)`, indice: i })),
      { sigla: 'F', descricao: 'Folga (repouso semanal)', indice: -1 },
    ],
    gruposPorSemana: Array.from({ length: e.semanas }, (_, w) => so(gruposDaEscala(e, w))),
    gruposPeriodo: so(gruposDaEscala(e, null)),
  };
}

const RGB_TURNO: [number, number, number][] = [
  [254, 243, 199],
  [237, 233, 254],
  [220, 252, 231],
  [224, 242, 254],
  [255, 228, 230],
];

const COR_FOLGA: [number, number, number] = [226, 232, 240];

export async function pdfEscala(e: EscalaSetor, funcionarios: Funcionario[], empresa: string, opcoes: OpcoesExportacao = {}): Promise<Blob> {
  const t = montarTabelaEscala(e, funcionarios, opcoes);
  const doc = await criarPdf('l');
  let y = cabecalho(doc, t.titulo, `${empresa ? `${empresa} · ` : ''}Período: ${t.periodo}`);
  const siglaIndice = new Map(t.legenda.map((l) => [l.sigla, l.indice]));
  for (let w = 0; w < e.semanas; w++) {
    await tabela(doc, {
      startY: y,
      head: [['Funcionário', ...t.colunas.slice(w * 7, w * 7 + 7), 'Horas']],
      // Uma linha de título para cada turno, seguida das pessoas daquele turno na semana.
      body: (t.gruposPorSemana[w].length ? t.gruposPorSemana[w] : [{ titulo: 'Ninguém neste turno nesta semana', indice: -1, linhas: [] }]).flatMap((g) => [
        [
          {
            content: g.titulo,
            colSpan: 9,
            styles: { halign: 'left' as const, fontStyle: 'bold' as const, fillColor: g.indice === -1 ? COR_FOLGA : RGB_TURNO[g.indice % RGB_TURNO.length] },
          },
        ],
        ...g.linhas.map((i) => {
          const l = t.linhas[i];
          return [l.nome, ...l.celulas.slice(w * 7, w * 7 + 7), l.horasPorSemana[w]];
        }),
      ]),
      styles: { fontSize: 8, halign: 'center' },
      columnStyles: { 0: { halign: 'left', cellWidth: 55 } },
      didParseCell: (d) => {
        if (d.section !== 'body' || d.column.index === 0 || d.column.index > 7) return;
        const i = siglaIndice.get(String(d.cell.raw));
        if (i === -1) d.cell.styles.fillColor = COR_FOLGA;
        else if (i !== undefined) d.cell.styles.fillColor = RGB_TURNO[i % RGB_TURNO.length];
      },
    });
    y = yAposTabela(doc, y);
  }
  doc.setFontSize(8);
  doc.text(t.legenda.map((l) => `${l.sigla} = ${l.descricao}`).join('   |   '), 12, Math.min(y, doc.internal.pageSize.getHeight() - 16), {
    maxWidth: doc.internal.pageSize.getWidth() - 24,
  });
  finalizar(doc);
  return pdfParaBlob(doc);
}

export async function xlsxEscala(e: EscalaSetor, funcionarios: Funcionario[], empresa: string, opcoes: OpcoesExportacao = {}): Promise<Blob> {
  const t = montarTabelaEscala(e, funcionarios, opcoes);
  const ExcelJS = await carregarExcelJS();
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Escala', { views: [{ state: 'frozen', xSplit: 1, ySplit: 3 }] });
  ws.addRow([`${t.titulo}${empresa ? ` — ${empresa}` : ''}`]).font = { bold: true, size: 13 };
  ws.addRow([`Período: ${t.periodo}`]);
  const cab = ws.addRow(['Funcionário', ...t.colunas, ...t.linhas[0]?.horasPorSemana.map((_, w) => `Horas sem. ${w + 1}`) ?? []]);
  cab.eachCell((c) => Object.assign(c, { style: ESTILO_CABECALHO }));
  const siglaIndice = new Map(t.legenda.map((l) => [l.sigla, l.indice]));
  const corDe = (idx: number | undefined) => (idx === -1 ? 'FFE2E8F0' : idx !== undefined ? CORES_TURNO_ARGB[idx % CORES_TURNO_ARGB.length] : undefined);
  const ultimaColuna = 1 + t.colunas.length + (t.linhas[0]?.horasPorSemana.length ?? 0);
  // Todas as semanas ficam lado a lado: cada pessoa entra no turno em que mais trabalha no período.
  for (const g of t.gruposPeriodo) {
    const titulo = ws.addRow([g.titulo]);
    ws.mergeCells(titulo.number, 1, titulo.number, ultimaColuna);
    titulo.font = { bold: true };
    titulo.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: corDe(g.indice)! } };
    for (const i of g.linhas) {
      const l = t.linhas[i];
      const r = ws.addRow([l.nome, ...l.celulas, ...l.horasPorSemana]);
      l.celulas.forEach((s, c) => {
        const cor = corDe(siglaIndice.get(s));
        const cel = r.getCell(c + 2);
        cel.alignment = { horizontal: 'center' };
        if (cor) cel.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: cor } };
      });
    }
  }
  ws.getColumn(1).width = 30;
  for (let i = 2; i <= t.colunas.length + 1; i++) ws.getColumn(i).width = 10;
  ws.addRow([]);
  ws.addRow(['Legenda']).font = { bold: true };
  for (const l of t.legenda) ws.addRow([`${l.sigla} = ${l.descricao}`]);
  return workbookParaBlob(wb);
}
