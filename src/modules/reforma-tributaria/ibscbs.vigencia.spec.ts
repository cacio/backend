import { VIGENCIAS_PADRAO, VigenciaIBSCBS, dataFiscal, escolherVigencia, normalizarNCM } from './ibscbs.regras';
import { FonteIBSCBS, IbsCbsService } from './ibscbs.service';

// Instantes em Brasília (UTC-3, sem horário de verão):
const T_2026_12_31_2359 = 1798772340000; // 2027-01-01T02:59:00Z
const T_2027_01_01_0001 = 1798772460000; // 2027-01-01T03:01:00Z
const T_2026_12_31_2130 = 1798763400000; // 2027-01-01T00:30:00Z — em UTC já é 2027

/** Mesmo conteúdo do seed da migration. */
const SEED_VIGENCIAS: VigenciaIBSCBS[] = [
  { inicio: '2026-01-01', fim: '2026-12-31', pCBS: 0.9, pIBSUF: 0.1, pIBSMun: 0 },
  { inicio: '2027-01-01', fim: '2028-12-31', pCBS: 10.4, pIBSUF: 0.05, pIBSMun: 0.05 },
];

function servicoCom(fonte: Partial<FonteIBSCBS>): IbsCbsService {
  const s = new IbsCbsService(null as any);
  s.usarFonte({
    vigencias: fonte.vigencias ?? (async () => SEED_VIGENCIAS),
    regras: fonte.regras ?? (async () => []),
  });
  (s as any).logger = { warn: jest.fn(), log: jest.fn(), error: jest.fn() };
  return s;
}

describe('dataFiscal (fuso America/Sao_Paulo)', () => {
  it('31/12/2026 23:59 em Brasília é 2026', () => {
    expect(dataFiscal(T_2026_12_31_2359)).toBe('2026-12-31');
  });
  it('31/12/2026 21:30 em Brasília é 2026 (em UTC já seria 2027)', () => {
    expect(new Date(T_2026_12_31_2130).getUTCFullYear()).toBe(2027);
    expect(dataFiscal(T_2026_12_31_2130)).toBe('2026-12-31');
  });
  it('01/01/2027 00:01 em Brasília é 2027', () => {
    expect(dataFiscal(T_2027_01_01_0001)).toBe('2027-01-01');
  });
  it('aceita Date e string ISO', () => {
    expect(dataFiscal(new Date(T_2026_12_31_2130))).toBe('2026-12-31');
    expect(dataFiscal('2027-01-01T00:30:00.000Z')).toBe('2026-12-31');
  });
  it('rejeita data ausente ou inválida', () => {
    expect(() => dataFiscal(undefined as any)).toThrow();
    expect(() => dataFiscal('xx')).toThrow();
  });
});

describe('normalizarNCM', () => {
  it('completa com zeros até 8 dígitos (ncm é Int no banco)', () => {
    expect(normalizarNCM(2012010)).toBe('02012010');
    expect(normalizarNCM(15029000)).toBe('15029000');
    expect(normalizarNCM(0)).toBe('00000000');
    expect(normalizarNCM(null)).toBe('00000000');
  });
});

describe('escolherVigencia', () => {
  it('2026 e 2027-2028 do seed', () => {
    expect(escolherVigencia(SEED_VIGENCIAS, '2026-12-31')).toMatchObject({ pCBS: 0.9, pIBSUF: 0.1, pIBSMun: 0 });
    expect(escolherVigencia(SEED_VIGENCIAS, '2027-01-01')).toMatchObject({ pCBS: 10.4, pIBSUF: 0.05, pIBSMun: 0.05 });
    expect(escolherVigencia(SEED_VIGENCIAS, '2028-12-31')).toMatchObject({ pCBS: 10.4 });
    expect(escolherVigencia(SEED_VIGENCIAS, '2029-01-01')).toBeNull();
  });
  it('padrão do código é igual ao seed', () => {
    expect(VIGENCIAS_PADRAO.map(({ inicio, fim, pCBS, pIBSUF, pIBSMun }) => ({ inicio, fim, pCBS, pIBSUF, pIBSMun }))).toEqual(SEED_VIGENCIAS);
  });
});

describe('IbsCbsService.vigencia', () => {
  it('usa a data de Brasília', async () => {
    const s = servicoCom({});
    expect((await s.vigencia(T_2026_12_31_2359)).vigencia.pCBS).toBe(0.9);
    expect((await s.vigencia(T_2026_12_31_2130)).vigencia.pCBS).toBe(0.9);
    expect((await s.vigencia(T_2027_01_01_0001)).vigencia.pCBS).toBe(10.4);
  });
  it('tabela vazia: não bloqueia, usa o padrão do código e alerta', async () => {
    const s = servicoCom({ vigencias: async () => [] });
    const r = await s.vigencia(T_2027_01_01_0001);
    expect(r.vigencia).toMatchObject({ pCBS: 10.4, pIBSUF: 0.05, pIBSMun: 0.05 });
    expect((s as any).logger.warn).toHaveBeenCalled();
  });
  it('erro de leitura (tabela inexistente): não bloqueia', async () => {
    const s = servicoCom({
      vigencias: async () => {
        throw new Error("Table 'ibscbs_vigencia' doesn't exist");
      },
    });
    const r = await s.vigencia(T_2026_12_31_2359);
    expect(r.vigencia).toMatchObject({ pCBS: 0.9, pIBSUF: 0.1, pIBSMun: 0 });
    expect((s as any).logger.warn).toHaveBeenCalled();
  });
  it('cache de 5 minutos: lê a fonte uma vez', async () => {
    const vig = jest.fn(async () => SEED_VIGENCIAS);
    const s = servicoCom({ vigencias: vig });
    await s.vigencia(T_2026_12_31_2359);
    await s.vigencia(T_2027_01_01_0001);
    expect(vig).toHaveBeenCalledTimes(1);
  });
});
