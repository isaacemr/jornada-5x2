// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { limitesParaCobertura } from '../../dominio/cobertura';
import { ajudaProblema } from './ajudaProblemas';

describe('ajuda dos problemas da escala', () => {
  const L = limitesParaCobertura(1, false);

  it('todo problema apontado pela validação tem explicação e como ajustar', () => {
    for (const codigo of ['FOLGAS', 'SEMANAL', 'DIARIO', 'INTERJORNADA', 'DOMINGO']) {
      const a = ajudaProblema(codigo, L);
      expect(a.titulo, codigo).not.toBe('Problema na escala');
      expect(a.significa.length).toBeGreaterThan(20);
      expect(a.comoAjustar.length).toBeGreaterThan(0);
    }
  });

  it('usa os limites da etapa da escala', () => {
    expect(ajudaProblema('SEMANAL', L).significa).toMatch(/42h/);
    expect(ajudaProblema('SEMANAL', limitesParaCobertura(2, false)).significa).toMatch(/40h/);
    expect(ajudaProblema('INTERJORNADA', L).significa).toMatch(/11h/);
  });
});
