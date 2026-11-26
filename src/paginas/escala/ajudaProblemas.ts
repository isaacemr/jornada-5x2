/** Explicação e como ajustar cada problema que o montador de escala aponta (validarLinha). */
import { REGRAS } from '../../config/regras-ec141';
import type { LimitesCobertura } from '../../dominio/cobertura';
import { formatarDuracao } from '../../dominio/tempo';

export interface AjudaProblema {
  titulo: string;
  significa: string;
  comoAjustar: string[];
}

export function ajudaProblema(codigo: string, L: LimitesCobertura): AjudaProblema {
  switch (codigo) {
    case 'FOLGAS':
      return {
        titulo: 'Menos de 2 folgas na semana',
        significa: `Na escala 5x2 cada pessoa trabalha no máximo ${L.diasTrabalhoMax} dias e tem ${REGRAS.regraGeral.diasRepousoSemanal} dias de repouso em cada semana.`,
        comoAjustar: [
          'Clique num dia de trabalho dessa semana até ele virar "Folga".',
          'Ou arraste uma folga de outro dia para essa semana, na mesma linha.',
          'A folga fixa (com cadeado) já conta como uma das duas.',
        ],
      };
    case 'SEMANAL':
      return {
        titulo: 'Horas da semana acima do limite',
        significa: `Somando os turnos da semana (sem os intervalos), a pessoa passa de ${formatarDuracao(L.limiteSemanalMin)}, o limite semanal desta etapa.`,
        comoAjustar: [
          'Troque um dia de trabalho por folga nessa semana.',
          'Ou use um turno mais curto em algum dia.',
          'Se todos os turnos forem longos, ajuste início, fim ou intervalo em "Turnos desta escala".',
        ],
      };
    case 'DIARIO':
      return {
        titulo: 'Turno mais longo que o limite do dia',
        significa: `O turno, descontado o intervalo, passa de ${formatarDuracao(L.limiteDiarioMin)} por dia.`,
        comoAjustar: [
          'Encurte o turno em "Turnos desta escala" (início, fim ou intervalo).',
          'Ou divida-o em dois turnos menores.',
        ],
      };
    case 'INTERJORNADA':
      return {
        titulo: 'Pouco descanso entre dois dias',
        significa: `Entre o fim de um turno e o começo do próximo, a CLT exige pelo menos ${formatarDuracao(REGRAS.clt.interjornadaMin.valor)} de descanso (${REGRAS.clt.interjornadaMin.fonte}).`,
        comoAjustar: [
          'Evite um turno que termina tarde seguido de um que começa cedo no dia seguinte.',
          'Arraste na mesma coluna para trocar o turno desse dia com outra pessoa.',
          'Ou dê folga num dos dois dias.',
        ],
      };
    case 'DOMINGO':
      return {
        titulo: 'Domingos seguidos sem folga',
        significa: `Quem trabalha aos domingos precisa folgar em alguns deles. Mulheres: um domingo sim, outro não (CLT art. 386), sem exceção por acordo coletivo. Homens: a regra configurada em Dados da empresa.`,
        comoAjustar: [
          'Na mesma linha, arraste uma folga de um dia da semana para um dos domingos indicados.',
          'Ou, na coluna do domingo, troque com alguém que está de folga.',
          '"Gerar revezamento automático" tenta distribuir os domingos. Se continuar faltando, o turno precisa de mais gente no domingo; veja a calculadora de cobertura.',
        ],
      };
    default:
      return {
        titulo: 'Problema na escala',
        significa: 'A escala desta pessoa não atende a uma das regras da jornada.',
        comoAjustar: ['Ajuste os dias e turnos indicados.'],
      };
  }
}
