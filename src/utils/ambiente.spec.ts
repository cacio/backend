import { ehProducao } from './ambiente';

describe('ehProducao (travas de homologação)', () => {
  it('só tpAmb 1 é produção', () => {
    expect(ehProducao(1)).toBe(true);
    expect(ehProducao('1')).toBe(true);
    expect(ehProducao(' 1 ')).toBe(true);
  });
  it('2, vazio, nulo e lixo são homologação', () => {
    for (const v of [2, '2', '', null, undefined, 0, '01x', 'producao']) {
      expect(ehProducao(v)).toBe(false);
    }
  });
});
