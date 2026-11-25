// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { funcionariosExemplo } from '../dados/exemplo';
import { lerXLSX } from '../dados/importacao';
import { FOLGA, type EscalaSetor } from '../dominio/tipos';
import { montarTabelaEscala, pdfEscala, siglasUnicas, xlsxEscala } from './escala';
import { carregarExcelJS } from './exceljs';
import { pdfSeguro } from './pdf';

const func = funcionariosExemplo().slice(0, 2);
const escala: EscalaSetor = {
  id: 'Caixa',
  setor: 'Caixa',
  nome: 'Escala Caixa',
  inicio: '2026-12-13',
  semanas: 1,
  turnos: [
    { id: 'm', nome: 'Manhã', inicio: '07:00', fim: '16:00', intervaloMin: 60 },
    { id: 't', nome: 'Tarde', inicio: '12:00', fim: '21:00', intervaloMin: 60 },
  ],
  linhas: [
    { funcionarioId: func[0].id, celulas: [FOLGA, 'm', 'm', 'm', 'm', 'm', FOLGA] },
    { funcionarioId: func[1].id, celulas: ['t', FOLGA, 't', 't', 't', FOLGA, 't'] },
  ],
  atualizadoEm: '',
};

describe('tabela da escala', () => {
  it('monta colunas, siglas e horas por semana', () => {
    const t = montarTabelaEscala(escala, func);
    expect(t.colunas[0]).toBe('Dom 13/12');
    expect(t.linhas[0].celulas).toEqual(['F', 'MAN', 'MAN', 'MAN', 'MAN', 'MAN', 'F']);
    expect(t.linhas[0].horasPorSemana[0]).toBe('40h');
    expect(t.periodo).toBe('13/12/2026 a 19/12/2026');
  });

  it('separa os funcionários por turno, por semana e no período', () => {
    const t = montarTabelaEscala(escala, func);
    expect(t.gruposPorSemana[0].map((g) => [g.titulo, g.linhas])).toEqual([
      ['Manhã (07:00–16:00) · 1 funcionário(s)', [0]],
      ['Tarde (12:00–21:00) · 1 funcionário(s)', [1]],
    ]);
    expect(t.gruposPeriodo.map((g) => g.indice)).toEqual([0, 1]);
  });

  it('exporta só o turno selecionado', () => {
    const t = montarTabelaEscala(escala, func, { turnoId: 't' });
    expect(t.titulo).toBe('Escala — Caixa — turno Tarde');
    expect(t.gruposPorSemana[0].map((g) => g.linhas)).toEqual([[1]]);
    expect(t.gruposPeriodo.map((g) => g.titulo)).toEqual(['Tarde (12:00–21:00) · 1 funcionário(s)']);
    // Turno inexistente: exporta todos.
    expect(montarTabelaEscala(escala, func, { turnoId: 'x' }).gruposPeriodo).toHaveLength(2);
  });

  it('gera siglas únicas', () => {
    expect(siglasUnicas(['Manhã', 'Manhã 2', 'F'])).toEqual(['MAN', 'MA2', 'F2']);
  });

  it('turnos sem nome próprio aparecem como "Turno", não "NOV"', () => {
    expect(siglasUnicas(['Novo turno'])).toEqual(['Turno 1']);
    expect(siglasUnicas(['Turno 1', 'Turno 2', 'Novo turno'])).toEqual(['Turno 1', 'Turno 2', 'Turno 3']);
    expect(siglasUnicas(['Turno', 'turno'])).toEqual(['Turno', 'Turno-2']);
  });
});

describe('arquivos', () => {
  it('gera PDF', async () => {
    const b = await pdfEscala(escala, func, 'Empresa Teste');
    expect(b.size).toBeGreaterThan(1000);
  });

  it('gera PDF de um turno, mesmo sem ninguém nele na semana', async () => {
    const vazio = { ...escala, turnos: [...escala.turnos, { id: 'n', nome: 'Noite', inicio: '22:00', fim: '06:00', intervaloMin: 60 }] };
    const b = await pdfEscala(vazio, func, 'Empresa Teste', { turnoId: 'n' });
    expect(b.size).toBeGreaterThan(1000);
  });

  it('gera XLSX legível', async () => {
    const b = await xlsxEscala(escala, func, 'Empresa Teste');
    const linhas = await lerXLSX(await b.arrayBuffer());
    expect(linhas.length).toBeGreaterThan(2);
  });

  it('XLSX traz um título para cada turno antes das pessoas', async () => {
    const b = await xlsxEscala(escala, func, 'Empresa Teste');
    const ExcelJS = await carregarExcelJS();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await b.arrayBuffer());
    const colunaA: string[] = [];
    wb.worksheets[0].eachRow((r) => colunaA.push(String(r.getCell(1).value ?? '')));
    const i = colunaA.indexOf('Manhã (07:00–16:00) · 1 funcionário(s)');
    expect(i).toBeGreaterThan(0);
    expect(colunaA.slice(i, i + 4)).toEqual(['Manhã (07:00–16:00) · 1 funcionário(s)', func[0].nome, 'Tarde (12:00–21:00) · 1 funcionário(s)', func[1].nome]);
  });

  it('remove símbolos que a fonte do PDF não tem', () => {
    expect(pdfSeguro('44h → 42h ≈ ok ✔')).toBe('44h -> 42h ~ ok OK');
  });
});
