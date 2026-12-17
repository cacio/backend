import * as fs from 'fs';
import * as path from 'path';
import { RegraNCM, VIGENCIAS_PADRAO, VigenciaIBSCBS, escolherRegra, escolherVigencia, montarGrupo } from './ibscbs.regras';

/**
 * Garante que o seed da migration é o mesmo que os testes e o padrão do código usam.
 * Lê o arquivo SQL (não conecta em banco nenhum).
 */
const MIGRATION = path.join(__dirname, '..', '..', '..', 'prisma', 'migrations', '20261216120000_virada_ibscbs', 'migration.sql');
const sql = fs.readFileSync(MIGRATION, 'utf8');

/** Lê as tuplas do INSERT da tabela, respeitando aspas (os textos têm ';', ',' e parênteses). */
function tuplas(tabela: string): (string | null)[][] {
  const ini = sql.indexOf('INSERT INTO `' + tabela + '`');
  if (ini < 0) throw new Error(`INSERT de ${tabela} não encontrado`);
  let i = sql.indexOf('VALUES', ini) + 'VALUES'.length;
  const linhas: (string | null)[][] = [];
  let atual: (string | null)[] | null = null;
  let token = '';
  let emAspas = false;
  let foiString = false;
  const fecharToken = () => {
    const t = token.trim();
    if (foiString) atual.push(token);
    else if (t !== '') atual.push(t === 'NULL' ? null : t);
    token = '';
    foiString = false;
  };
  for (; i < sql.length; i++) {
    const c = sql[i];
    if (emAspas) {
      if (c === "'" && sql[i + 1] === "'") { token += "'"; i++; }
      else if (c === "'") emAspas = false;
      else token += c;
      continue;
    }
    if (c === "'") { emAspas = true; foiString = true; token = ''; }
    else if (c === '(') { atual = []; token = ''; }
    else if (c === ',' && atual) fecharToken();
    else if (c === ')') { fecharToken(); linhas.push(atual); atual = null; }
    else if (c === ';' && !atual) break;
    else if (atual && !foiString) token += c;
  }
  return linhas;
}

const vigencias: VigenciaIBSCBS[] = tuplas('ibscbs_vigencia').map(([inicio, fim, pCBS, pIBSUF, pIBSMun]) => ({
  inicio, fim, pCBS: Number(pCBS), pIBSUF: Number(pIBSUF), pIBSMun: Number(pIBSMun),
}));
const regras: RegraNCM[] = tuplas('ibscbs_regra_ncm').map(([idemp, ncmPrefixo, inicio, fim, cst, cClassTrib, pRedIBS, pRedCBS]) => ({
  idemp, ncmPrefixo, inicio, fim, cst, cClassTrib, pRedIBS: Number(pRedIBS), pRedCBS: Number(pRedCBS),
}));

describe('seed da migration 20261216120000_virada_ibscbs', () => {
  it('só cria tabelas novas e insere (nada de ALTER/DROP/UPDATE/DELETE)', () => {
    expect(sql).not.toMatch(/\b(ALTER|DROP|UPDATE|DELETE|TRUNCATE)\b/i);
    expect(sql.match(/CREATE TABLE/g)).toHaveLength(2);
  });

  it('registra a fonte da CBS 2027', () => {
    expect(sql).toContain('Resolução SF nº 61/2026');
    expect(sql).toContain('DOU 11/12/2026, Seção 1, pág. 4');
    expect(sql).toContain('art. 347');
  });

  it('vigências do seed = vigências padrão do código', () => {
    expect(vigencias).toEqual(VIGENCIAS_PADRAO.map(({ inicio, fim, pCBS, pIBSUF, pIBSMun }) => ({ inicio, fim, pCBS, pIBSUF, pIBSMun })));
  });

  it('7 regras: 2 padrão + 5 prefixos de carne', () => {
    expect(regras).toHaveLength(7);
    expect(regras.filter((r) => r.cClassTrib === '200003').map((r) => r.ncmPrefixo).sort()).toEqual(['0201', '0202', '020421', '020610', '02062']);
  });

  const casos: [string, string, string, string, number, number, number, number, number][] = [
    // ncm, data, CST, cClassTrib, pRed, pCBS, pIBSUF, pIBSMun
    ['02012010', '2026-12-31', '000', '000001', 0, 0.9, 0.1, 0, 0],
    ['02012010', '2027-01-01', '200', '200003', 100, 10.4, 0.05, 0.05, 100],
    ['15029000', '2027-01-01', '000', '000001', 0, 10.4, 0.05, 0.05, 0],
    ['02062990', '2027-01-01', '200', '200003', 100, 10.4, 0.05, 0.05, 100],
    ['05119999', '2027-01-01', '000', '000001', 0, 10.4, 0.05, 0.05, 0],
    ['00000000', '2027-01-01', '000', '000001', 0, 10.4, 0.05, 0.05, 0],
  ];
  it.each(casos)('%s em %s → %s/%s', (ncm, data, cst, ccl, pRed, pCBS, pIBSUF, pIBSMun) => {
    const g = montarGrupo(100, escolherVigencia(vigencias, data), escolherRegra(regras, Number(ncm), data, 'E1'));
    expect(g).toMatchObject({ CST: cst, cClassTrib: ccl, pCBS, pIBSUF, pIBSMun });
    expect(g.pRedIBS ?? 0).toBe(pRed);
    expect(g.pRedCBS ?? 0).toBe(pRed);
  });
});
