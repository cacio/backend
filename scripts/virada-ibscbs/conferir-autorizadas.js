/* eslint-disable */
/**
 * Conferência SÓ LEITURA das NF-e autorizadas (nfe_evento, cstat 100) para a virada IBS/CBS.
 *
 * Para cada XML autorizado:
 *  - recalcula o vItem de cada item pela regra VB01-10 (a mesma da node-sped-nfe-custom 1.2.65);
 *  - compara a soma dos vItem com o vNF e com a soma dos pagamentos (vPag);
 *  - mostra o grupo IBS/CBS (CST, cClassTrib, alíquotas) e se o infAdFisco tem "null".
 *
 * Não grava nada, não envia nada, não imprime dados de cliente (só número da nota e valores).
 *
 * Uso (WSL/bash, na pasta do backend):
 *   read -rsp "DATABASE_URL: " DATABASE_URL; echo
 *   DATABASE_URL="$DATABASE_URL" node scripts/virada-ibscbs/conferir-autorizadas.js [quantidade=500] [desde=yyyy-mm-dd]
 *   unset DATABASE_URL
 */
const { PrismaClient } = require('@prisma/client');
const { XMLParser } = require('fast-xml-parser');

const LIMITE = Number(process.argv[2] || 500);
const DESDE = process.argv[3] || '2026-01-01';

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@', parseTagValue: false });
const lista = (x) => (x === undefined || x === null ? [] : Array.isArray(x) ? x : [x]);
const c = (v) => {
  const x = Number(v);
  return isFinite(x) ? Math.round(x * 100) : 0;
};

function vItem(det) {
  const prod = det.prod || {};
  const imp = det.imposto || {};
  const icms = imp.ICMS ? Object.values(imp.ICMS)[0] || {} : {};
  const ipi = (imp.IPI && imp.IPI.IPITrib) || {};
  let t = c(prod.vProd) - c(prod.vDesc) + c(prod.vFrete) + c(prod.vSeg) + c(prod.vOutro);
  if (String(icms.indDeduzDeson || '') === '1') t -= c(icms.vICMSDeson);
  t += c(icms.vICMSST) + c(icms.vICMSMonoReten) + c(icms.vFCPST);
  t += c(imp.II && imp.II.vII) + c(ipi.vIPI) + c(det.impostoDevol && det.impostoDevol.IPI && det.impostoDevol.IPI.vIPIDevol);
  return t;
}

(async () => {
  const prisma = new PrismaClient();
  try {
    const linhas = await prisma.$queryRaw`
      SELECT codigo_nfe, serie, data_evento, caminho_xml
        FROM nfe_evento
       WHERE cstat = '100' AND data_evento >= ${new Date(DESDE + 'T00:00:00-03:00')}
       ORDER BY data_evento DESC
       LIMIT ${LIMITE}`;
    let ok = 0, divergeVNF = 0, risco866 = 0, comNull = 0, semXml = 0;
    const grupos = new Map();
    const icmsCst = new Map();
    const exemplos = [];
    for (const l of linhas) {
      if (!l.caminho_xml) { semXml++; continue; }
      const j = parser.parse(String(l.caminho_xml));
      const infNFe = (j.nfeProc && j.nfeProc.NFe && j.nfeProc.NFe.infNFe) || (j.NFe && j.NFe.infNFe);
      if (!infNFe) { semXml++; continue; }
      const dets = lista(infNFe.det);
      const soma = dets.reduce((a, d) => a + vItem(d), 0);
      const vNF = c(infNFe.total && infNFe.total.ICMSTot && infNFe.total.ICMSTot.vNF);
      const vPag = lista(infNFe.pag && infNFe.pag.detPag).reduce((a, p) => a + c(p.vPag), 0);
      const vNFTotAntigo = infNFe.total && infNFe.total.vNFTot;
      for (const d of dets) {
        const g = d.imposto && d.imposto.IBSCBS;
        const gg = g && g.gIBSCBS;
        const chave = g
          ? `${g.CST}/${g.cClassTrib} UF ${gg && gg.gIBSUF && gg.gIBSUF.pIBSUF} Mun ${gg && gg.gIBSMun && gg.gIBSMun.pIBSMun} CBS ${gg && gg.gCBS && gg.gCBS.pCBS}${gg && gg.gIBSUF && gg.gIBSUF.gRed ? ' gRed' : ''}`
          : 'sem IBSCBS';
        grupos.set(chave, (grupos.get(chave) || 0) + 1);
        const icms = d.imposto && d.imposto.ICMS ? Object.keys(d.imposto.ICMS)[0] : '?';
        icmsCst.set(icms, (icmsCst.get(icms) || 0) + 1);
      }
      const adf = String((infNFe.infAdic && infNFe.infAdic.infAdFisco) || '');
      if (/\bnull\b|\bundefined\b/.test(adf)) comNull++;
      if (Math.abs(soma - vNF) <= 1) ok++;
      else {
        divergeVNF++;
        if (exemplos.length < 15) exemplos.push(`NF ${l.serie}/${l.codigo_nfe}: soma vItem ${(soma / 100).toFixed(2)} | vNF ${(vNF / 100).toFixed(2)} | vPag ${(vPag / 100).toFixed(2)} | vNFTot antigo ${vNFTotAntigo}`);
      }
      if (vPag > soma && vPag > vNF) risco866++;
    }
    console.log(`Notas lidas: ${linhas.length} (desde ${DESDE}); sem XML: ${semXml}`);
    console.log(`Soma dos vItem = vNF (±0,01): ${ok}`);
    console.log(`Soma dos vItem diferente do vNF: ${divergeVNF}  (o backend usa vNFTot = vNF nesses casos, com alerta)`);
    console.log(`Pagamentos > vNF (risco de rejeição 866 já existente hoje): ${risco866}`);
    console.log(`infAdFisco com "null"/"undefined" (corrigido na virada): ${comNull}`);
    console.log('\nGrupos IBS/CBS encontrados (itens):');
    for (const [k, v] of [...grupos].sort((a, b) => b[1] - a[1])) console.log(`  ${v}\t${k}`);
    console.log('\nGrupos de ICMS (itens):');
    for (const [k, v] of [...icmsCst].sort((a, b) => b[1] - a[1])) console.log(`  ${v}\t${k}`);
    if (exemplos.length) console.log('\nExemplos de divergência:\n  ' + exemplos.join('\n  '));
  } finally {
    await prisma.$disconnect();
  }
})().catch((e) => {
  console.error('ERRO:', e.message);
  process.exit(1);
});
