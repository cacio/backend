/**
 * Travas de homologação: e-mail ao destinatário, envio ao sistema legado e refNFe
 * só acontecem em PRODUÇÃO (tpAmb = 1). Qualquer outro valor (2, vazio, nulo) é tratado
 * como homologação, para que uma cópia do banco nunca fale com clientes nem com o legado.
 */
export function ehProducao(tpAmb: unknown): boolean {
  return String(tpAmb ?? '').trim() === '1';
}
