/**
 * Reforma Tributária (LC 214/2025) — regras puras de IBS/CBS, sem banco.
 *
 * Tudo aqui é determinístico e testável:
 *  - dataFiscal: a data que decide a vigência é a data de emissão no fuso de Brasília
 *    (LC 214, art. 10: fato gerador no fornecimento). Nunca usar getFullYear() em UTC:
 *    31/12 21:30 em Brasília já é 01/01 em UTC.
 *  - escolherVigencia: alíquotas (CBS, IBS UF, IBS Mun) vigentes na data.
 *  - escolherRegra: CST / cClassTrib / redução por prefixo de NCM; vence o prefixo mais longo.
 *  - montarGrupo: parâmetros para Make.tagProdIBSCBS (o cálculo dos valores é da biblioteca).
 *
 * A FONTE das vigências e regras fica atrás da interface FonteIBSCBS (ibscbs.service.ts).
 * Hoje: tabelas ibscbs_vigencia / ibscbs_regra_ncm. Em janeiro pode virar a natureza do
 * legado enviada pelo sync, sem mexer no transmissor nem nestas funções.
 */
import { formatInTimeZone } from 'date-fns-tz';

export const FUSO_FISCAL = 'America/Sao_Paulo';

/** Alíquotas nominais (em %) vigentes num intervalo de datas (inclusive). */
export interface VigenciaIBSCBS {
  inicio: string; // 'yyyy-MM-dd'
  fim: string | null; // 'yyyy-MM-dd' ou null = sem fim
  pCBS: number;
  pIBSUF: number;
  pIBSMun: number;
  fonte?: string;
}

/** Regra de tributação por prefixo de NCM. Prefixo '' = regra padrão (casa com qualquer NCM). */
export interface RegraNCM {
  idemp: string | null; // null = vale para todas as empresas
  ncmPrefixo: string;
  inicio: string;
  fim: string | null;
  cst: string; // 3 dígitos
  cClassTrib: string; // 6 dígitos
  pRedIBS: number; // % de redução da alíquota (0..100)
  pRedCBS: number;
  ativo?: boolean;
}

/** Parâmetros que vão para Make.tagProdIBSCBS. */
export interface GrupoIBSCBS {
  CST: string;
  cClassTrib: string;
  vBC: number;
  pIBSUF: number;
  pIBSMun: number;
  pCBS: number;
  /** Só presentes quando há redução (gera o grupo gRed na biblioteca 1.2.65+). */
  pRedIBS?: number;
  pRedCBS?: number;
}

/**
 * Vigências conhecidas. São as MESMAS do seed da migration e só são usadas se a tabela
 * estiver vazia ou não puder ser lida (nada pode bloquear a venda).
 * Fonte da CBS 2027: Resolução SF nº 61/2026 (DOU 11/12/2026, Seção 1, pág. 4),
 * alíquota de referência 10,5%, menos 0,1 p.p. do art. 347 da LC 214/2025 = 10,4%.
 */
export const VIGENCIAS_PADRAO: VigenciaIBSCBS[] = [
  { inicio: '2026-01-01', fim: '2026-12-31', pCBS: 0.9, pIBSUF: 0.1, pIBSMun: 0, fonte: 'LC 214/2025 arts. 343 e 346' },
  {
    inicio: '2027-01-01',
    fim: '2028-12-31',
    pCBS: 10.4,
    pIBSUF: 0.05,
    pIBSMun: 0.05,
    fonte: 'CBS: Res. SF 61/2026 (DOU 11/12/2026, S1, p.4) ref. 10,5% - 0,1 p.p. art. 347 LC 214; IBS: art. 344 LC 214',
  },
];

/** Regra geral: tributação integral, sem redução (igual a 2026). */
export const REGRA_PADRAO_INTEGRAL: RegraNCM = {
  idemp: null,
  ncmPrefixo: '',
  inicio: '2026-01-01',
  fim: null,
  cst: '000',
  cClassTrib: '000001',
  pRedIBS: 0,
  pRedCBS: 0,
  ativo: true,
};

/** Data fiscal 'yyyy-MM-dd' no fuso de Brasília. Aceita epoch ms, Date ou string ISO. */
export function dataFiscal(dtemis: number | string | Date): string {
  if (dtemis === null || dtemis === undefined || dtemis === '') {
    throw new Error('Data de emissão ausente');
  }
  const d = dtemis instanceof Date ? dtemis : new Date(dtemis as any);
  if (isNaN(d.getTime())) {
    throw new Error('Data de emissão inválida');
  }
  return formatInTimeZone(d, FUSO_FISCAL, 'yyyy-MM-dd');
}

/** NCM do banco (Int, perde zero à esquerda) → string de 8 dígitos. */
export function normalizarNCM(ncm: number | string | null | undefined): string {
  const s = String(ncm ?? '').replace(/\D/g, '');
  return s.padStart(8, '0').slice(-8);
}

function vigente(inicio: string, fim: string | null, data: string): boolean {
  return inicio <= data && (fim === null || fim === undefined || fim === '' || data <= fim);
}

/**
 * Vigência para a data. Se houver mais de uma, vence a de início mais recente.
 * Retorna null se nenhuma cobrir a data.
 */
export function escolherVigencia(lista: VigenciaIBSCBS[], data: string): VigenciaIBSCBS | null {
  const candidatas = (lista || []).filter((v) => vigente(v.inicio, v.fim, data));
  if (candidatas.length === 0) return null;
  candidatas.sort((a, b) => (a.inicio < b.inicio ? 1 : a.inicio > b.inicio ? -1 : 0));
  return candidatas[0];
}

/**
 * Regra para o NCM na data. Critérios, nesta ordem:
 *  1. prefixo mais longo;
 *  2. regra da empresa antes da regra geral (idemp null);
 *  3. início de vigência mais recente.
 * Retorna null se nenhuma regra (nem a padrão '') cobrir.
 */
export function escolherRegra(
  regras: RegraNCM[],
  ncm: number | string | null | undefined,
  data: string,
  idemp: string | null,
): RegraNCM | null {
  const ncm8 = normalizarNCM(ncm);
  const candidatas = (regras || []).filter(
    (r) =>
      r.ativo !== false &&
      (r.idemp === null || r.idemp === undefined || r.idemp === idemp) &&
      ncm8.startsWith(r.ncmPrefixo ?? '') &&
      vigente(r.inicio, r.fim, data),
  );
  if (candidatas.length === 0) return null;
  candidatas.sort((a, b) => {
    const pa = (a.ncmPrefixo ?? '').length;
    const pb = (b.ncmPrefixo ?? '').length;
    if (pa !== pb) return pb - pa;
    const ea = a.idemp ? 1 : 0;
    const eb = b.idemp ? 1 : 0;
    if (ea !== eb) return eb - ea;
    return a.inicio < b.inicio ? 1 : a.inicio > b.inicio ? -1 : 0;
  });
  return candidatas[0];
}

/** Parâmetros do grupo IBS/CBS do item. Redução só entra quando > 0. */
export function montarGrupo(vBC: number, vig: VigenciaIBSCBS, regra: RegraNCM): GrupoIBSCBS {
  const grupo: GrupoIBSCBS = {
    CST: String(regra.cst).padStart(3, '0'),
    cClassTrib: String(regra.cClassTrib).padStart(6, '0'),
    vBC: Number(vBC ?? 0),
    pIBSUF: Number(vig.pIBSUF),
    pIBSMun: Number(vig.pIBSMun),
    pCBS: Number(vig.pCBS),
  };
  const pRedIBS = Number(regra.pRedIBS || 0);
  const pRedCBS = Number(regra.pRedCBS || 0);
  if (pRedIBS > 0 || pRedCBS > 0) {
    grupo.pRedIBS = pRedIBS;
    grupo.pRedCBS = pRedCBS;
  }
  return grupo;
}

/**
 * Alíquota efetiva com redução (NT 2025.002: pAliqEfet = pAliq × (1 − pRedAliq/100)),
 * com 4 casas. Usada nos testes e na conferência; o XML é calculado pela biblioteca.
 */
export function aliquotaEfetiva(pAliq: number, pRed: number): number {
  return Number((Number(pAliq) * (1 - Number(pRed || 0) / 100)).toFixed(4));
}
