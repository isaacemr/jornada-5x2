import { DndContext, PointerSensor, TouchSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { REGRAS } from '../../config/regras-ec141';
import { db } from '../../dados/db';
import { agoraISO } from '../../dados/padroes';
import { limitesParaCobertura, type LimitesCobertura } from '../../dominio/cobertura';
import { domingoACadaSemanas } from '../../dominio/domingos';
import {
  agruparPorTurno,
  aplicarFolgasFixas,
  contarCobertura,
  diasFolgaFixa,
  domingoDaSemana,
  rotulosColunas,
  sugerirEscala,
  validarLinha,
  type ProblemaLinha,
} from '../../dominio/escala';
import { hojeISO, paraMinutos } from '../../dominio/tempo';
import { DIAS_SEMANA, FOLGA, type EscalaSetor, type Funcionario, type TurnoBase, type TurnoCobertura } from '../../dominio/tipos';
import { baixarBlob, nomeSeguro } from '../../exportacao/baixar';
import { useContexto, useFuncionarios } from '../../hooks/useDados';
import { corTurno, EditorTurnos, novoTurno } from '../../componentes/EditorTurnos';
import { Botao, BotaoLink } from '../../componentes/ui/Botao';
import { Alerta, CabecalhoPagina, Carregando, Cartao, Modal, severidadeParaAlerta } from '../../componentes/ui/Basicos';
import { CampoSelect, CampoTexto } from '../../componentes/ui/Campos';
import { ajudaProblema } from './ajudaProblemas';

/** Turnos a partir das grades dos funcionários (horários distintos mais comuns). */
function turnosDasGrades(equipe: Funcionario[]): TurnoBase[] {
  const cont = new Map<string, { t: TurnoBase; n: number }>();
  for (const f of equipe) {
    const g = f.gradeNova ?? f.gradeAtual;
    for (const d of DIAS_SEMANA) {
      const dia = g[d];
      if (!dia.trabalha) continue;
      const k = `${dia.entrada}-${dia.saida}-${dia.intervaloMin}`;
      const atual = cont.get(k);
      if (atual) atual.n++;
      else cont.set(k, { t: { id: k, nome: '', inicio: dia.entrada, fim: dia.saida, intervaloMin: dia.intervaloMin }, n: 1 });
    }
  }
  const lista = [...cont.values()].sort((a, b) => b.n - a.n).slice(0, 4).map((x) => x.t);
  lista.sort((a, b) => paraMinutos(a.inicio) - paraMinutos(b.inicio));
  return lista.map((t, i) => ({ ...t, nome: lista.length === 1 ? 'Turno' : ['Manhã', 'Tarde', 'Noite', 'Extra'][i] ?? `Turno ${i + 1}` }));
}

/** Monta as linhas a partir das grades (para visualizar a escala atual/nova). Respeita o turno definido no cadastro. */
function linhasDasGrades(equipe: Funcionario[], turnos: TurnoBase[], semanas: number) {
  return equipe.map((f) => {
    const g = f.gradeNova ?? f.gradeAtual;
    const fixo = turnos.find((t) => t.id === f.turnoId);
    const celulas: string[] = [];
    for (let w = 0; w < semanas; w++)
      for (const d of DIAS_SEMANA) {
        const dia = g[d];
        // Turno do cadastro ou, sem ele, o de início mais próximo da entrada da pessoa.
        const t = !dia.trabalha
          ? undefined
          : (fixo ??
            [...turnos].sort((a, b) => Math.abs(paraMinutos(a.inicio) - paraMinutos(dia.entrada)) - Math.abs(paraMinutos(b.inicio) - paraMinutos(dia.entrada)))[0]);
        celulas.push(t ? t.id : FOLGA);
      }
    return { funcionarioId: f.id, celulas };
  });
}

export default function MontadorEscala() {
  const funcionarios = useFuncionarios();
  const coberturas = useLiveQuery(() => db.coberturas.toArray(), []);
  const escalas = useLiveQuery(() => db.escalas.toArray(), []);
  const { empresa, prazos } = useContexto();
  const [params, setParams] = useSearchParams();
  const [escala, setEscala] = useState<EscalaSetor | null>(null);
  const [vista, setVista] = useState<'semana' | 'mes'>('semana');
  const [semana, setSemana] = useState(0);
  const [confirmarSugestao, setConfirmarSugestao] = useState(false);
  const [msg, setMsg] = useState('');
  /** Problemas de uma pessoa numa semana, abertos ao clicar em "N erro(s)". */
  const [detalhe, setDetalhe] = useState<{ funcionarioId: string; semana: number; problemas: ProblemaLinha[] } | null>(null);
  const [exportando, setExportando] = useState(false);
  /** Turno a exportar ('' = todos). */
  const [turnoExportar, setTurnoExportar] = useState('');

  const setores = useMemo(() => [...new Set((funcionarios ?? []).map((f) => f.setor))].filter(Boolean).sort(), [funcionarios]);
  const setor = params.get('setor') ?? setores[0] ?? '';
  const equipe = useMemo(() => (funcionarios ?? []).filter((f) => f.setor === setor), [funcionarios, setor]);
  // Folga fixa de cada pessoa (dias de folga da jornada atual no cadastro): travada na escala.
  const fixas = useMemo(() => new Map(equipe.map((f) => [f.id, diasFolgaFixa(f)])), [equipe]);
  const cobertura = coberturas?.find((c) => c.id === setor);
  // Regra dos homens; mulheres seguem o revezamento quinzenal (veja domingoACadaSemanas).
  const N = empresa?.config.domingoFolgaACadaSemanas ?? REGRAS.domingos.homensRegraGeral;
  // Limites conforme a etapa em que a escala começa.
  const etapaEscala = escala && escala.inicio >= prazos.inicioEtapa2 ? 2 : 1;
  const Lescala = limitesParaCobertura(etapaEscala, empresa?.config.acordoAmpliaJornadaEtapa1 === 'sim' && etapaEscala === 1);

  const sensores = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } }),
  );

  // Carrega ou cria a escala do setor
  useEffect(() => {
    if (!escalas || !coberturas || !funcionarios || !setor) return;
    if (escala?.setor === setor) return;
    const existente = escalas.find((e) => e.id === setor);
    const semanas = Math.max(N, 4) <= 8 ? Math.max(N, 4) : 8;
    const inicioBase = hojeISO() > prazos.inicioEtapa1 ? hojeISO() : prazos.inicioEtapa1;
    let e: EscalaSetor;
    if (existente) {
      e = existente;
    } else {
      const turnos: TurnoBase[] = cobertura?.turnos.length
        ? cobertura.turnos.map(({ demanda: _d, ...t }) => t)
        : turnosDasGrades(equipe).length
          ? turnosDasGrades(equipe)
          : [novoTurno(false)];
      e = {
        id: setor,
        setor,
        nome: `Escala ${setor}`,
        inicio: domingoDaSemana(inicioBase),
        semanas,
        turnos,
        linhas: linhasDasGrades(equipe, turnos, semanas),
        atualizadoEm: agoraISO(),
      };
    }
    // Sincroniza com a equipe atual do setor
    const ids = new Set(equipe.map((f) => f.id));
    const linhas = e.linhas.filter((l) => ids.has(l.funcionarioId));
    // Quem entrou no setor depois: começa pelos próprios horários (e pelo turno do cadastro, se houver).
    for (const f of equipe) if (!linhas.some((l) => l.funcionarioId === f.id)) linhas.push(...linhasDasGrades([f], e.turnos, e.semanas));
    setEscala({ ...e, linhas: aplicarFolgasFixas(linhas, fixas) });
    setSemana(0);
  }, [escalas, coberturas, funcionarios, setor, escala?.setor, equipe, fixas, cobertura, N, prazos]);

  // Sugestão vinda da calculadora (?sugerir=1): aplica uma vez quando a escala do setor é carregada.
  useEffect(() => {
    if (escala && params.get('sugerir') === '1' && cobertura) {
      aplicarSugestao();
      const p = new URLSearchParams(params);
      p.delete('sugerir');
      setParams(p, { replace: true });
    }
  }, [escala?.setor, cobertura]);

  // Salva automaticamente
  useEffect(() => {
    if (!escala) return;
    const t = setTimeout(() => void db.escalas.put({ ...escala, atualizadoEm: agoraISO() }), 400);
    return () => clearTimeout(t);
  }, [escala]);

  const problemas = useMemo(() => {
    const m = new Map<string, ProblemaLinha[]>();
    const sexo = new Map(funcionarios?.map((f) => [f.id, f.sexo]));
    if (escala)
      for (const l of escala.linhas)
        m.set(
          l.funcionarioId,
          validarLinha(
            l.celulas,
            escala.turnos,
            Lescala,
            domingoACadaSemanas(sexo.get(l.funcionarioId), N),
            escala.inicio,
            sexo.get(l.funcionarioId) === 'F' ? 'erro' : 'aviso',
          ),
        );
    return m;
  }, [escala, funcionarios, Lescala.limiteDiarioMin, Lescala.limiteSemanalMin, N]);

  if (!funcionarios || !escalas || !coberturas) return <Carregando />;

  function aplicarSugestao() {
    if (!escala || !cobertura) return;
    const turnos: TurnoCobertura[] = cobertura.turnos;
    const linhas = aplicarFolgasFixas(sugerirEscala(equipe, turnos, escala.semanas, N, Lescala), fixas);
    setEscala({ ...escala, turnos: turnos.map(({ demanda: _d, ...t }) => t), linhas });
    setMsg('Escala sugerida gerada a partir da calculadora de cobertura. Ajuste à vontade.');
    setConfirmarSugestao(false);
  }

  const total = (escala?.semanas ?? 0) * 7;
  const colunas = escala ? rotulosColunas(escala.inicio, escala.semanas) : [];
  const nomes = new Map(equipe.map((f) => [f.id, f.nome]));
  const idxTurno = new Map(escala?.turnos.map((t, i) => [t.id, i]) ?? []);

  const ciclo = (atual: string): string => {
    if (!escala) return FOLGA;
    const ordem = [FOLGA, ...escala.turnos.map((t) => t.id)];
    const i = ordem.indexOf(atual);
    return ordem[(i + 1) % ordem.length];
  };
  const travada = (linha: number, col: number) => !!escala && (fixas.get(escala.linhas[linha]?.funcionarioId)?.includes(col % 7) ?? false);
  const AVISO_TRAVADA = 'Folga fixa: definida na jornada atual do cadastro. Para mudar, edite o funcionário em 1. Funcionários.';
  const setCelula = (linha: number, col: number, valor: string) => {
    if (!escala) return;
    if (travada(linha, col)) {
      setMsg(AVISO_TRAVADA);
      return;
    }
    setEscala({ ...escala, linhas: escala.linhas.map((l, i) => (i === linha ? { ...l, celulas: l.celulas.map((c, j) => (j === col ? valor : c)) } : l)) });
  };

  function aoSoltar(ev: DragEndEvent) {
    if (!escala || !ev.over) return;
    const [la, ca] = String(ev.active.id).split(':').map(Number);
    const [lb, cb] = String(ev.over.id).split(':').map(Number);
    if (la === lb && ca === cb) return;
    if (travada(la, ca) || travada(lb, cb)) {
      setMsg(AVISO_TRAVADA);
      return;
    }
    if (la !== lb && ca !== cb) {
      setMsg('Arraste dentro da mesma linha (troca dias da pessoa) ou da mesma coluna (troca turnos entre pessoas no mesmo dia).');
      return;
    }
    const linhas = escala.linhas.map((l) => ({ ...l, celulas: [...l.celulas] }));
    const a = linhas[la].celulas[ca];
    linhas[la].celulas[ca] = linhas[lb].celulas[cb];
    linhas[lb].celulas[cb] = a;
    setEscala({ ...escala, linhas });
    setMsg('');
  }

  function mudarSemanas(n: number) {
    if (!escala) return;
    const s = Math.min(8, Math.max(1, n));
    setEscala({
      ...escala,
      semanas: s,
      linhas: escala.linhas.map((l) => ({ ...l, celulas: Array.from({ length: s * 7 }, (_, i) => l.celulas[i % l.celulas.length] ?? FOLGA) })),
    });
    setSemana((w) => Math.min(w, s - 1));
  }

  async function exportar(tipo: 'pdf' | 'xlsx') {
    if (!escala) return;
    setExportando(true);
    try {
      const mod = await import('../../exportacao/escala');
      const turno = escala.turnos.find((t) => t.id === turnoExportar);
      const opcoes = { turnoId: turno?.id };
      const blob =
        tipo === 'pdf'
          ? await mod.pdfEscala(escala, equipe, empresa?.razaoSocial ?? '', opcoes)
          : await mod.xlsxEscala(escala, equipe, empresa?.razaoSocial ?? '', opcoes);
      baixarBlob(blob, `escala-${nomeSeguro(escala.setor)}${turno ? `-${nomeSeguro(turno.nome)}` : ''}-${escala.inicio}.${tipo}`);
    } finally {
      setExportando(false);
    }
  }

  const semanasVisiveis = vista === 'semana' ? [semana] : Array.from({ length: escala?.semanas ?? 0 }, (_, i) => i);
  const totalErros = [...problemas.values()].flat().filter((p) => p.severidade === 'erro').length;

  return (
    <>
      <CabecalhoPagina
        titulo="Montador de escala"
        descricao="Monte a escala 5x2 por setor. Arraste uma célula para trocar dias (mesma pessoa) ou turnos (mesmo dia). Clique para alternar entre folga e turnos."
        acoes={
          <>
            <BotaoLink to={`/escala/cobertura?setor=${encodeURIComponent(setor)}`} variante="secundario">
              Calculadora de cobertura
            </BotaoLink>
          </>
        }
      />

      {setores.length === 0 ? (
        <Alerta tipo="info">Cadastre funcionários com setor para montar escalas.</Alerta>
      ) : !escala ? (
        <Carregando />
      ) : (
        <div className="space-y-4">
          <Cartao>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <CampoSelect
                rotulo="Setor"
                value={setor}
                onChange={(e) => {
                  setParams({ setor: e.target.value }, { replace: true });
                  setEscala(null);
                }}
                opcoes={setores.map((s) => ({ valor: s, texto: s }))}
              />
              <CampoTexto
                rotulo="Começa no domingo"
                type="date"
                value={escala.inicio}
                onChange={(e) => e.target.value && setEscala({ ...escala, inicio: domingoDaSemana(e.target.value) })}
              />
              <CampoTexto rotulo="Semanas" type="number" min={1} max={8} value={escala.semanas} onChange={(e) => mudarSemanas(Number(e.target.value) || 1)} />
              <div>
                <span className="mb-1 block text-sm font-medium text-slate-800">Visualização</span>
                <div className="flex gap-1" role="group" aria-label="Visualização">
                  {(['semana', 'mes'] as const).map((v) => (
                    <button
                      key={v}
                      type="button"
                      aria-pressed={vista === v}
                      onClick={() => setVista(v)}
                      className={`min-h-11 flex-1 rounded-md border px-3 text-sm ${vista === v ? 'border-marca-700 bg-marca-700 text-white' : 'border-slate-400 bg-white'}`}
                    >
                      {v === 'semana' ? 'Semanal' : 'Mensal'}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div className="mt-4 flex flex-wrap items-end gap-2">
              <Botao variante="secundario" onClick={() => setConfirmarSugestao(true)} disabled={!cobertura}>
                Gerar revezamento automático
              </Botao>
              <CampoSelect
                rotulo="Exportar"
                className="min-w-48"
                value={escala.turnos.some((t) => t.id === turnoExportar) ? turnoExportar : ''}
                onChange={(e) => setTurnoExportar(e.target.value)}
                opcoes={[{ valor: '', texto: 'Todos os turnos' }, ...escala.turnos.map((t) => ({ valor: t.id, texto: `Só ${t.nome} (${t.inicio}–${t.fim})` }))]}
              />
              <Botao variante="secundario" onClick={() => void exportar('pdf')} disabled={exportando}>
                Exportar PDF
              </Botao>
              <Botao variante="secundario" onClick={() => void exportar('xlsx')} disabled={exportando}>
                Exportar XLSX
              </Botao>
            </div>
            {!cobertura && (
              <p className="mt-2 text-sm text-slate-700">
                Para gerar o revezamento automático, informe as pessoas necessárias por turno na{' '}
                <Link className="underline" to={`/escala/cobertura?setor=${encodeURIComponent(setor)}`}>
                  calculadora de cobertura
                </Link>
                .
              </p>
            )}
          </Cartao>

          <details className="rounded-lg border border-slate-200 bg-white p-4">
            <summary className="cursor-pointer font-semibold">Turnos desta escala ({escala.turnos.length})</summary>
            <div className="mt-3">
              <EditorTurnos<TurnoBase>
                turnos={escala.turnos}
                comDemanda={false}
                criar={() => novoTurno(false)}
                onChange={(t) => {
                  const ids = new Set(t.map((x) => x.id));
                  setEscala({ ...escala, turnos: t, linhas: escala.linhas.map((l) => ({ ...l, celulas: l.celulas.map((c) => (ids.has(c) ? c : FOLGA)) })) });
                }}
              />
            </div>
          </details>

          {msg && (
            <Alerta tipo="info" vivo>
              {msg}
            </Alerta>
          )}
          <Alerta tipo={totalErros ? 'erro' : 'sucesso'} vivo>
            {totalErros ? `${totalErros} problema(s) na escala — veja os detalhes abaixo de cada semana.` : 'Nenhum erro: 2 folgas por semana, limites de horas e interjornada respeitados.'}
          </Alerta>

          <div className="flex flex-wrap items-center gap-2 text-sm" aria-label="Legenda">
            <span className="font-medium">Legenda:</span>
            {escala.turnos.map((t, i) => (
              <span key={t.id} className={`rounded border px-2 py-1 ${corTurno(i)}`}>
                {t.nome} {t.inicio}–{t.fim}
              </span>
            ))}
            <span className="rounded border border-slate-400 bg-slate-200 px-2 py-1">Folga</span>
            <span className="inline-flex items-center gap-1 rounded border border-dashed border-slate-500 bg-slate-300 px-2 py-1">
              <svg aria-hidden="true" viewBox="0 0 16 16" className="h-3 w-3 shrink-0 fill-current">
                <path d="M4 7V5a4 4 0 1 1 8 0v2h.5A1.5 1.5 0 0 1 14 8.5v5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 13.5v-5A1.5 1.5 0 0 1 3.5 7H4Zm2 0h4V5a2 2 0 1 0-4 0v2Z" />
              </svg>
              Folga fixa (muda só no cadastro do funcionário)
            </span>
          </div>

          {vista === 'semana' && (
            <div className="flex flex-wrap gap-1" role="group" aria-label="Semana exibida">
              {Array.from({ length: escala.semanas }, (_, i) => (
                <button
                  key={i}
                  type="button"
                  aria-pressed={i === semana}
                  onClick={() => setSemana(i)}
                  className={`min-h-9 rounded-md border px-3 text-sm ${i === semana ? 'border-marca-700 bg-marca-700 text-white' : 'border-slate-400 bg-white'}`}
                >
                  Semana {i + 1}
                </button>
              ))}
            </div>
          )}

          <DndContext
            sensors={sensores}
            onDragEnd={aoSoltar}
            accessibility={{
              screenReaderInstructions: { draggable: 'Use o clique (ou Enter) para alternar o valor da célula. Com o mouse ou toque, arraste para trocar.' },
              announcements: {
                onDragStart: () => 'Movendo célula.',
                onDragOver: () => '',
                onDragEnd: ({ over }) => (over ? 'Células trocadas.' : 'Movimento cancelado.'),
                onDragCancel: () => 'Movimento cancelado.',
              },
            }}
          >
            {semanasVisiveis.map((w) => (
              <section key={w} aria-label={`Semana ${w + 1}`} className="rounded-lg border border-slate-200 bg-white p-2 sm:p-3">
                <h2 className="mb-2 px-1 text-base">
                  Semana {w + 1} <span className="font-normal text-slate-700">({colunas[w * 7]} a {colunas[w * 7 + 6]})</span>
                </h2>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[40rem] border-collapse text-sm">
                    <thead>
                      <tr>
                        <th scope="col" className="sticky left-0 z-10 bg-white p-1 text-left">
                          Funcionário
                        </th>
                        {colunas.slice(w * 7, w * 7 + 7).map((c, i) => (
                          <th key={c} scope="col" className={`p-1 text-center font-semibold ${i === 0 ? 'text-red-800' : ''}`}>
                            {c}
                          </th>
                        ))}
                        <th scope="col" className="p-1 text-center">Situação</th>
                      </tr>
                    </thead>
                    {agruparPorTurno(escala.linhas, escala.turnos, w).map((g) => (
                      <tbody key={g.turno?.id ?? 'folga'}>
                        <tr className="border-t-2 border-slate-300">
                          <th scope="colgroup" colSpan={9} className="bg-slate-50 p-1.5 text-left text-sm">
                            <span className="sticky left-1 flex w-fit items-center gap-2">
                              <span
                                aria-hidden="true"
                                className={`h-3 w-3 shrink-0 rounded-sm border ${g.turno ? corTurno(g.indice) : 'border-slate-400 bg-slate-200'}`}
                              />
                              <span className="font-semibold">{g.turno ? g.turno.nome : 'Folga a semana toda'}</span>
                              {g.turno && (
                                <span className="font-normal text-slate-700">
                                  {g.turno.inicio}–{g.turno.fim}
                                </span>
                              )}
                              <span className="font-normal text-slate-700">· {g.itens.length} funcionário(s)</span>
                            </span>
                          </th>
                        </tr>
                        {g.itens.map(({ l, li }) => {
                          const probs = (problemas.get(l.funcionarioId) ?? []).filter((p) => p.texto.startsWith(`Semana ${w + 1}:`) || (p.celula !== undefined && Math.floor(p.celula / 7) === w) || p.codigo === 'DOMINGO');
                          const erros = probs.filter((p) => p.severidade === 'erro').length;
                          return (
                            <tr key={l.funcionarioId} className="border-t border-slate-200">
                              <th scope="row" className="sticky left-0 z-10 max-w-40 truncate bg-white p-1 text-left font-medium">
                                {nomes.get(l.funcionarioId)}
                              </th>
                              {l.celulas.slice(w * 7, w * 7 + 7).map((c, i) => {
                                const col = w * 7 + i;
                                const ti = idxTurno.get(c);
                                const turno = ti !== undefined ? escala.turnos[ti] : undefined;
                                const comErro = probs.some((p) => p.celula === col && p.severidade === 'erro');
                                return (
                                  <td key={col} className="p-0.5">
                                    <Celula
                                      id={`${li}:${col}`}
                                      texto={turno ? turno.nome : 'Folga'}
                                      travada={travada(li, col)}
                                      classe={turno ? corTurno(ti!) : 'bg-slate-200 text-slate-800 border-slate-400'}
                                      erro={comErro}
                                      rotulo={
                                        travada(li, col)
                                          ? `${nomes.get(l.funcionarioId)}, ${colunas[col]}: folga fixa do cadastro. Para mudar, edite o funcionário.`
                                          : `${nomes.get(l.funcionarioId)}, ${colunas[col]}: ${turno ? `${turno.nome} ${turno.inicio}–${turno.fim}` : 'folga'}. Clique para alternar.`
                                      }
                                      onClick={() => setCelula(li, col, ciclo(c))}
                                    />
                                  </td>
                                );
                              })}
                              <td className="p-1 text-center">
                                {erros ? (
                                  <button
                                    type="button"
                                    className="min-h-11 font-semibold text-red-800 underline underline-offset-2 hover:text-red-900"
                                    aria-haspopup="dialog"
                                    aria-label={`${erros} erro(s) de ${nomes.get(l.funcionarioId)} na semana ${w + 1}: ver explicação`}
                                    onClick={() => setDetalhe({ funcionarioId: l.funcionarioId, semana: w, problemas: probs })}
                                  >
                                    {erros} erro(s)
                                  </button>
                                ) : (
                                  <span className="text-marca-800">OK</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    ))}
                    {cobertura && (
                      <tfoot>
                        {escala.turnos.map((t, ti) => {
                          const ct = cobertura.turnos.find((x) => x.id === t.id);
                          if (!ct) return null;
                          const cont = contarCobertura(escala.linhas, t.id, total);
                          return (
                            <tr key={t.id} className="border-t-2 border-slate-300">
                              <th scope="row" className="sticky left-0 bg-white p-1 text-left text-xs font-medium">
                                {t.nome}: escalados / necessários
                              </th>
                              {DIAS_SEMANA.map((d, i) => {
                                const col = w * 7 + i;
                                const falta = cont[col] < ct.demanda[d];
                                return (
                                  <td key={d} className={`relative p-1 text-center text-xs font-semibold ${falta ? 'bg-red-50 text-red-800' : 'text-slate-800'}`}>
                                    {cont[col]}/{ct.demanda[d]}
                                    {falta && <span className="sr-only"> faltam pessoas</span>}
                                  </td>
                                );
                              })}
                              <td className={`p-1 ${corTurno(ti)}`} aria-hidden="true" />
                            </tr>
                          );
                        })}
                      </tfoot>
                    )}
                  </table>
                </div>
                <ListaProblemas linhas={escala.linhas} problemas={problemas} nomes={nomes} semana={w} />
              </section>
            ))}
          </DndContext>
        </div>
      )}

      <Modal
        aberto={detalhe !== null}
        aoFechar={() => setDetalhe(null)}
        titulo={detalhe ? `${nomes.get(detalhe.funcionarioId) ?? 'Funcionário'} — semana ${detalhe.semana + 1}` : ''}
      >
        {detalhe && <DetalheProblemas problemas={detalhe.problemas} limites={Lescala} funcionarioId={detalhe.funcionarioId} />}
      </Modal>

      <Modal aberto={confirmarSugestao} aoFechar={() => setConfirmarSugestao(false)} titulo="Gerar revezamento automático?">
        <p className="mb-4">A escala atual deste setor será substituída por uma sugestão baseada na calculadora de cobertura. Deseja continuar?</p>
        <div className="flex justify-end gap-2">
          <Botao variante="secundario" onClick={() => setConfirmarSugestao(false)}>
            Cancelar
          </Botao>
          <Botao onClick={aplicarSugestao}>Gerar</Botao>
        </div>
      </Modal>
    </>
  );
}

function Celula({
  id,
  texto,
  classe,
  erro,
  rotulo,
  onClick,
  travada = false,
}: {
  id: string;
  texto: string;
  classe: string;
  erro: boolean;
  rotulo: string;
  onClick: () => void;
  /** Folga fixa do cadastro: não alterna nem entra no arraste. */
  travada?: boolean;
}) {
  const drag = useDraggable({ id, disabled: travada });
  const drop = useDroppable({ id, disabled: travada });
  const estilo = drag.transform ? { transform: `translate3d(${drag.transform.x}px, ${drag.transform.y}px, 0)`, zIndex: 20, position: 'relative' as const } : undefined;
  return (
    <button
      type="button"
      ref={(el) => {
        drag.setNodeRef(el);
        drop.setNodeRef(el);
      }}
      {...drag.listeners}
      aria-label={rotulo}
      aria-disabled={travada || undefined}
      title={travada ? 'Folga fixa do cadastro' : undefined}
      onClick={onClick}
      style={estilo}
      className={`flex min-h-11 w-full touch-none items-center justify-center gap-1 rounded border px-1 text-xs font-medium select-none ${
        travada ? 'cursor-not-allowed border-dashed border-slate-500 bg-slate-300 text-slate-800' : classe
      } ${erro ? 'ring-2 ring-red-700' : ''} ${drop.isOver ? 'outline-2 outline-marca-700' : ''} ${drag.isDragging ? 'opacity-80 shadow-lg' : ''}`}
    >
      {travada && (
        <svg aria-hidden="true" viewBox="0 0 16 16" className="h-3 w-3 shrink-0 fill-current">
          <path d="M4 7V5a4 4 0 1 1 8 0v2h.5A1.5 1.5 0 0 1 14 8.5v5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 13.5v-5A1.5 1.5 0 0 1 3.5 7H4Zm2 0h4V5a2 2 0 1 0-4 0v2Z" />
        </svg>
      )}
      {texto}
    </button>
  );
}

/** Explica cada tipo de problema da pessoa na semana e como ajustar. */
function DetalheProblemas({ problemas, limites, funcionarioId }: { problemas: ProblemaLinha[]; limites: LimitesCobertura; funcionarioId: string }) {
  const ordem = { erro: 0, aviso: 1, info: 2 } as const;
  const codigos = [...new Set([...problemas].sort((a, b) => ordem[a.severidade] - ordem[b.severidade]).map((p) => p.codigo))];
  return (
    <div className="space-y-4">
      {codigos.map((codigo) => {
        const ajuda = ajudaProblema(codigo, limites);
        const doTipo = problemas.filter((p) => p.codigo === codigo);
        const sev = doTipo.some((p) => p.severidade === 'erro') ? 'erro' : doTipo.some((p) => p.severidade === 'aviso') ? 'aviso' : 'info';
        return (
          <Alerta key={codigo} tipo={severidadeParaAlerta(sev)} titulo={ajuda.titulo}>
            <ul className="mb-2 list-disc pl-5">
              {doTipo.map((p, i) => (
                <li key={i}>{p.texto}</li>
              ))}
            </ul>
            <p className="mb-1">
              <strong>O que significa:</strong> {ajuda.significa}
            </p>
            <p className="mb-1 font-semibold">Como ajustar:</p>
            <ul className="list-disc pl-5">
              {ajuda.comoAjustar.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
          </Alerta>
        );
      })}
      <p className="text-sm text-slate-700">
        Folgas com cadeado vêm da jornada atual do cadastro e só mudam lá:{' '}
        <Link className="underline" to={`/funcionarios/${funcionarioId}`}>
          abrir o cadastro do funcionário
        </Link>
        .
      </p>
    </div>
  );
}

function ListaProblemas({
  linhas,
  problemas,
  nomes,
  semana,
}: {
  linhas: EscalaSetor['linhas'];
  problemas: Map<string, ProblemaLinha[]>;
  nomes: Map<string, string>;
  semana: number;
}) {
  const itens = linhas.flatMap((l) =>
    (problemas.get(l.funcionarioId) ?? [])
      .filter((p) => p.texto.startsWith(`Semana ${semana + 1}:`) || (p.celula !== undefined && Math.floor(p.celula / 7) === semana))
      .map((p) => ({ ...p, nome: nomes.get(l.funcionarioId) ?? '' })),
  );
  if (itens.length === 0) return null;
  return (
    <ul className="mt-2 space-y-1">
      {itens.map((p, i) => (
        <li key={i}>
          <Alerta tipo={severidadeParaAlerta(p.severidade)}>
            <strong>{p.nome}:</strong> {p.texto}
          </Alerta>
        </li>
      ))}
    </ul>
  );
}
