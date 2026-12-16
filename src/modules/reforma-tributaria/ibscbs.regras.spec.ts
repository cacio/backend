import {
  REGRA_PADRAO_INTEGRAL,
  RegraNCM,
  VigenciaIBSCBS,
  aliquotaEfetiva,
  escolherRegra,
  montarGrupo,
} from './ibscbs.regras';
import { IbsCbsService } from './ibscbs.service';

const T_2026_12_31_2359 = 1798772340000;
const T_2026_12_31_2130 = 1798763400000;
const T_2027_01_01_0001 = 1798772460000;

/** Mesmo conteúdo do seed da migration (decisão fiscal da empresa + contador). */
const SEED_VIGENCIAS: VigenciaIBSCBS[] = [
  { inicio: '2026-01-01', fim: '2026-12-31', pCBS: 0.9, pIBSUF: 0.1, pIBSMun: 0 },
  { inicio: '2027-01-01', fim: '2028-12-31', pCBS: 10.4, pIBSUF: 0.05, pIBSMun: 0.05 },
];
const carne = (ncmPrefixo: string): RegraNCM => ({
  idemp: null, ncmPrefixo, inicio: '2027-01-01', fim: null, cst: '200', cClassTrib: '200003', pRedIBS: 100, pRedCBS: 100,
});
const SEED_REGRAS: RegraNCM[] = [
  { idemp: null, ncmPrefixo: '', inicio: '2026-01-01', fim: '2026-12-31', cst: '000', cClassTrib: '000001', pRedIBS: 0, pRedCBS: 0 },
  { idemp: null, ncmPrefixo: '', inicio: '2027-01-01', fim: null, cst: '000', cClassTrib: '000001', pRedIBS: 0, pRedCBS: 0 },
  carne('0201'),
  carne('0202'),
  carne('020421'),
  carne('020610'),
  carne('02062'),
];

function servico(regras: () => Promise<RegraNCM[]> = async () => SEED_REGRAS): IbsCbsService {
  const s = new IbsCbsService(null as any);
  s.usarFonte({ vigencias: async () => SEED_VIGENCIAS, regras });
  (s as any).logger = { warn: jest.fn(), log: jest.fn(), error: jest.fn() };
  return s;
}

/** Valores como a biblioteca calcula: vBC × alíquota (efetiva, se houver redução) / 100, 2 casas. */
function valores(g: ReturnType<typeof montarGrupo>) {
  const efUF = aliquotaEfetiva(g.pIBSUF, g.pRedIBS ?? 0);
  const efMun = aliquotaEfetiva(g.pIBSMun, g.pRedIBS ?? 0);
  const efCBS = aliquotaEfetiva(g.pCBS, g.pRedCBS ?? 0);
  const v = (p: number) => ((g.vBC * p) / 100).toFixed(2);
  return { vIBSUF: v(efUF), vIBSMun: v(efMun), vCBS: v(efCBS), efUF, efMun, efCBS };
}

/**
 * O que o transmissor fazia ATÉ HOJE (28a61f7) para uma nota de 2026, com o produto
 * como o sync grava (CST '00', cClassTrib '000001', aliquotaCBS 0.9, aliquotaIBS 0.9).
 */
function grupoDeHoje2026(produto: { CSTIBSCBS: string; CClassTribIBSCBS: string; aliquotaCBS: number }, vBC: number) {
  return {
    CST: String(produto.CSTIBSCBS ?? '000').padStart(3, '0'),
    cClassTrib: String(produto.CClassTribIBSCBS).padStart(6, '0'),
    vBC,
    pIBSUF: 0.1,
    pIBSMun: 0,
    pCBS: produto.aliquotaCBS,
  };
}

describe('escolherRegra', () => {
  it('vence o prefixo mais longo', () => {
    const regras = [...SEED_REGRAS, { ...carne('02'), cClassTrib: '999999' }];
    expect(escolherRegra(regras, 2012010, '2027-01-01', null).cClassTrib).toBe('200003');
    expect(escolherRegra(regras, 2099999, '2027-01-01', null).cClassTrib).toBe('999999');
  });
  it('NCM Int sem zero à esquerda é completado (2012010 → 02012010)', () => {
    expect(escolherRegra(SEED_REGRAS, 2012010, '2027-01-01', null).cst).toBe('200');
  });
  it('prefixos da carne: 0201, 0202, 020421, 020610, 02062', () => {
    for (const ncm of ['02011000', '02012010', '02013000', '02022090', '02023000', '02042100', '02061000', '02062100', '02062200', '02062910', '02062990']) {
      expect([ncm, escolherRegra(SEED_REGRAS, Number(ncm), '2027-01-01', null).cClassTrib]).toEqual([ncm, '200003']);
    }
  });
  it('fora da carne em 2027: regra padrão integral', () => {
    for (const ncm of ['01029000', '05040090', '05119999', '15029000', '15220000', '39235000', '00000000', '02042200']) {
      const r = escolherRegra(SEED_REGRAS, Number(ncm), '2027-01-01', null);
      expect([ncm, r.cst, r.cClassTrib, r.pRedIBS, r.pRedCBS]).toEqual([ncm, '000', '000001', 0, 0]);
    }
  });
  it('carne em 2026 continua 000/000001 (regra de carne só vale de 01/01/2027)', () => {
    expect(escolherRegra(SEED_REGRAS, 2012010, '2026-12-31', null).cClassTrib).toBe('000001');
  });
  it('regra da empresa vence a geral com o mesmo prefixo', () => {
    const regras = [...SEED_REGRAS, { ...carne('0201'), idemp: 'E1', cClassTrib: '111111' }];
    expect(escolherRegra(regras, 2012010, '2027-01-01', 'E1').cClassTrib).toBe('111111');
    expect(escolherRegra(regras, 2012010, '2027-01-01', 'E2').cClassTrib).toBe('200003');
  });
  it('regra inativa é ignorada', () => {
    const regras = SEED_REGRAS.map((r) => (r.ncmPrefixo === '0201' ? { ...r, ativo: false } : r));
    expect(escolherRegra(regras, 2012010, '2027-01-01', null).cClassTrib).toBe('000001');
  });
  it('tabela vazia: null', () => {
    expect(escolherRegra([], 2012010, '2027-01-01', null)).toBeNull();
  });
});

describe('TESTES OBRIGATÓRIOS da virada', () => {
  it('02012010 em 31/12/2026 23:59 (Brasília) → igual a hoje: 000/000001, CBS 0,9, IBS UF 0,1', async () => {
    const g = await servico().grupoItem({ dtemis: T_2026_12_31_2359, ncm: 2012010, idemp: 'E1', vBC: 1000 });
    expect(g).toEqual({ CST: '000', cClassTrib: '000001', vBC: 1000, pIBSUF: 0.1, pIBSMun: 0, pCBS: 0.9 });
    expect(g.pRedIBS).toBeUndefined();
  });

  it('02012010 em 31/12/2026 21:30 (Brasília) → 2026 (hoje sai 2027 pelo UTC)', async () => {
    expect(new Date(T_2026_12_31_2130).getUTCFullYear()).toBe(2027); // o bug de hoje: o container roda em UTC
    const g = await servico().grupoItem({ dtemis: T_2026_12_31_2130, ncm: 2012010, idemp: 'E1', vBC: 1000 });
    expect(g).toEqual({ CST: '000', cClassTrib: '000001', vBC: 1000, pIBSUF: 0.1, pIBSMun: 0, pCBS: 0.9 });
  });

  it('02012010 em 01/01/2027 00:01 → 200/200003, gRed 100 / efetiva 0, valores 0,00', async () => {
    const g = await servico().grupoItem({ dtemis: T_2027_01_01_0001, ncm: 2012010, idemp: 'E1', vBC: 1234.56 });
    expect(g).toEqual({
      CST: '200', cClassTrib: '200003', vBC: 1234.56,
      pIBSUF: 0.05, pIBSMun: 0.05, pCBS: 10.4, pRedIBS: 100, pRedCBS: 100,
    });
    expect(valores(g)).toEqual({ vIBSUF: '0.00', vIBSMun: '0.00', vCBS: '0.00', efUF: 0, efMun: 0, efCBS: 0 });
  });

  it('15029000 em 01/01/2027 → 000/000001, CBS 10,4, IBS 0,05 + 0,05, sem redução', async () => {
    const g = await servico().grupoItem({ dtemis: T_2027_01_01_0001, ncm: 15029000, idemp: 'E1', vBC: 1000 });
    expect(g).toEqual({ CST: '000', cClassTrib: '000001', vBC: 1000, pIBSUF: 0.05, pIBSMun: 0.05, pCBS: 10.4 });
    expect(valores(g)).toMatchObject({ vIBSUF: '0.50', vIBSMun: '0.50', vCBS: '104.00' });
  });

  it('regressão 2026: o grupo IBS/CBS é o mesmo de hoje para todos os NCMs da base', async () => {
    const produtoSync = { CSTIBSCBS: '00', CClassTribIBSCBS: '000001', aliquotaCBS: 0.9 };
    const ncms = ['00000000', '01029000', '02011000', '02012010', '02012020', '02012090', '02013000', '02022090', '02023000',
      '02042100', '02061000', '02062100', '02062200', '02062910', '02062990', '05040090', '05119999', '15029000', '15220000',
      '39235000', '41015010', '44011000', '48171000', '48211000', '74152900', '85364900', '87024090', '93063000'];
    const s = servico();
    for (const ncm of ncms) {
      for (const vBC of [0.01, 1.075, 99.99, 1234.56]) {
        const g = await s.grupoItem({ dtemis: T_2026_12_31_2359, ncm: Number(ncm), idemp: 'E1', vBC });
        expect([ncm, g]).toEqual([ncm, grupoDeHoje2026(produtoSync, vBC)]);
      }
    }
  });
});

describe('sem regra nenhuma: não bloqueia', () => {
  it('tabela vazia → padrão integral + alerta com NCM e código do produto', async () => {
    const s = servico(async () => []);
    const g = await s.grupoItem({ dtemis: T_2027_01_01_0001, ncm: 2012010, idemp: 'E1', vBC: 100, codigoProduto: 'P-77' });
    expect(g).toMatchObject({ CST: '000', cClassTrib: '000001', pCBS: 10.4 });
    const msg = (s as any).logger.warn.mock.calls.map((c: any[]) => c[0]).join('\n');
    expect(msg).toContain('02012010');
    expect(msg).toContain('P-77');
  });
  it('erro de leitura → padrão integral + alerta', async () => {
    const s = servico(async () => {
      throw new Error("Table 'ibscbs_regra_ncm' doesn't exist");
    });
    const g = await s.grupoItem({ dtemis: T_2026_12_31_2359, ncm: 2012010, idemp: 'E1', vBC: 100 });
    expect(g).toMatchObject({ CST: '000', cClassTrib: '000001', pCBS: 0.9 });
    expect((s as any).logger.warn).toHaveBeenCalled();
  });
  it('a regra padrão do código é 000/000001 sem redução', () => {
    expect(REGRA_PADRAO_INTEGRAL).toMatchObject({ ncmPrefixo: '', cst: '000', cClassTrib: '000001', pRedIBS: 0, pRedCBS: 0 });
  });
});

describe('aliquotaEfetiva', () => {
  it('4 casas', () => {
    expect(aliquotaEfetiva(10.4, 60)).toBe(4.16);
    expect(aliquotaEfetiva(0.05, 100)).toBe(0);
    expect(aliquotaEfetiva(0.9, 0)).toBe(0.9);
  });
});
