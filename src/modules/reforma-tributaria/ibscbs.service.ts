import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../datrabase/PrismaService';
import {
  GrupoIBSCBS,
  REGRA_PADRAO_INTEGRAL,
  RegraNCM,
  VIGENCIAS_PADRAO,
  VigenciaIBSCBS,
  dataFiscal,
  escolherRegra,
  escolherVigencia,
  montarGrupo,
  normalizarNCM,
} from './ibscbs.regras';

/**
 * De onde vêm vigências e regras. Hoje: tabelas do backend (FonteTabelasIBSCBS).
 * Janeiro/2027: pode passar a ser a natureza do legado enviada pelo sync
 * (CST/cClassTrib normal até 31/12/2026, _REGULAR a partir de 01/01/2027, redução do
 * REFORMA_CST_DETALHE) — basta outra implementação desta interface.
 */
export interface FonteIBSCBS {
  vigencias(): Promise<VigenciaIBSCBS[]>;
  regras(idemp: string | null): Promise<RegraNCM[]>;
}

const dataSql = (d: any): string | null => {
  if (d === null || d === undefined) return null;
  if (d instanceof Date) return d.toISOString().slice(0, 10); // coluna DATE: Prisma devolve 00:00 UTC
  return String(d).slice(0, 10);
};

/** Lê as tabelas ibscbs_vigencia e ibscbs_regra_ncm (SQL direto: não depende do client gerado). */
export class FonteTabelasIBSCBS implements FonteIBSCBS {
  constructor(private readonly prisma: PrismaService) {}

  async vigencias(): Promise<VigenciaIBSCBS[]> {
    const rows: any[] = await this.prisma.$queryRaw`
      SELECT inicio, fim, pCBS, pIBSUF, pIBSMun, fonte
        FROM ibscbs_vigencia
       WHERE ativo = 1`;
    return rows.map((r) => ({
      inicio: dataSql(r.inicio),
      fim: dataSql(r.fim),
      pCBS: Number(r.pCBS),
      pIBSUF: Number(r.pIBSUF),
      pIBSMun: Number(r.pIBSMun),
      fonte: r.fonte ?? undefined,
    }));
  }

  async regras(idemp: string | null): Promise<RegraNCM[]> {
    const rows: any[] = await this.prisma.$queryRaw`
      SELECT idemp, ncm_prefixo, inicio, fim, cst, cclasstrib, pRedIBS, pRedCBS
        FROM ibscbs_regra_ncm
       WHERE ativo = 1 AND (idemp IS NULL OR idemp = ${idemp})`;
    return rows.map((r) => ({
      idemp: r.idemp ?? null,
      ncmPrefixo: String(r.ncm_prefixo ?? ''),
      inicio: dataSql(r.inicio),
      fim: dataSql(r.fim),
      cst: String(r.cst),
      cClassTrib: String(r.cclasstrib),
      pRedIBS: Number(r.pRedIBS ?? 0),
      pRedCBS: Number(r.pRedCBS ?? 0),
      ativo: true,
    }));
  }
}

export interface ItemIBSCBS {
  dtemis: number | string | Date;
  ncm: number | string | null | undefined;
  idemp: string | null;
  vBC: number;
  /** Só para log (código do produto, nunca dado de cliente). */
  codigoProduto?: string;
}

const CACHE_MS = 5 * 60 * 1000;

@Injectable()
export class IbsCbsService {
  private readonly logger = new Logger('IBSCBS');
  private fonte: FonteIBSCBS;
  private cacheVig: { em: number; lista: VigenciaIBSCBS[] } | null = null;
  private cacheRegras = new Map<string, { em: number; lista: RegraNCM[] }>();

  constructor(prisma: PrismaService) {
    this.fonte = new FonteTabelasIBSCBS(prisma);
  }

  /** Troca a fonte (testes; em janeiro, a natureza do legado). */
  usarFonte(fonte: FonteIBSCBS) {
    this.fonte = fonte;
    this.cacheVig = null;
    this.cacheRegras.clear();
  }

  private async lerVigencias(): Promise<VigenciaIBSCBS[]> {
    if (this.cacheVig && Date.now() - this.cacheVig.em < CACHE_MS) return this.cacheVig.lista;
    try {
      const lista = await this.fonte.vigencias();
      this.cacheVig = { em: Date.now(), lista };
      return lista;
    } catch (e) {
      this.logger.warn(`ALERTA: falha ao ler ibscbs_vigencia (${(e as Error)?.message}); usando vigências padrão do código`);
      return [];
    }
  }

  private async lerRegras(idemp: string | null): Promise<RegraNCM[]> {
    const chave = idemp ?? '';
    const c = this.cacheRegras.get(chave);
    if (c && Date.now() - c.em < CACHE_MS) return c.lista;
    try {
      const lista = await this.fonte.regras(idemp);
      this.cacheRegras.set(chave, { em: Date.now(), lista });
      return lista;
    } catch (e) {
      this.logger.warn(`ALERTA: falha ao ler ibscbs_regra_ncm (${(e as Error)?.message}); usando regra padrão integral`);
      return [];
    }
  }

  /** Vigência na data fiscal. Nunca lança: sem tabela, usa VIGENCIAS_PADRAO com alerta. */
  async vigencia(dtemis: number | string | Date): Promise<{ data: string; vigencia: VigenciaIBSCBS }> {
    const data = dataFiscal(dtemis);
    let v = escolherVigencia(await this.lerVigencias(), data);
    if (!v) {
      v = escolherVigencia(VIGENCIAS_PADRAO, data);
      if (!v) {
        // Depois de 2028: repete a última conhecida até alguém cadastrar a nova.
        v = VIGENCIAS_PADRAO[VIGENCIAS_PADRAO.length - 1];
      }
      this.logger.warn(`ALERTA: sem vigência IBS/CBS cadastrada para ${data}; usando padrão do código (CBS ${v.pCBS}, IBS UF ${v.pIBSUF}, IBS Mun ${v.pIBSMun})`);
    }
    return { data, vigencia: v };
  }

  /** Regra do NCM na data. Nunca lança: sem regra, usa a padrão integral com alerta. */
  async regra(item: Pick<ItemIBSCBS, 'dtemis' | 'ncm' | 'idemp' | 'codigoProduto'>): Promise<RegraNCM> {
    const data = dataFiscal(item.dtemis);
    const r = escolherRegra(await this.lerRegras(item.idemp), item.ncm, data, item.idemp);
    if (r) return r;
    this.logger.warn(
      `ALERTA: sem regra IBS/CBS para NCM ${normalizarNCM(item.ncm)} (produto ${item.codigoProduto ?? '?'}) em ${data}; usando ${REGRA_PADRAO_INTEGRAL.cst}/${REGRA_PADRAO_INTEGRAL.cClassTrib} sem redução`,
    );
    return REGRA_PADRAO_INTEGRAL;
  }

  /** Grupo IBS/CBS completo do item (vigência + regra). */
  async grupoItem(item: ItemIBSCBS): Promise<GrupoIBSCBS> {
    const { vigencia } = await this.vigencia(item.dtemis);
    const regra = await this.regra(item);
    return montarGrupo(item.vBC, vigencia, regra);
  }
}
