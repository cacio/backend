# Virada IBS/CBS 2026 → 2027 — homologação, deploy (passo 8) e rollback

Branch `virada-2027`. Biblioteca: `node-sped-nfe-custom` **1.2.65** (fork, branch `virada-2027`).
Decisão fiscal (empresa + contador): **nada pode bloquear a venda**.

| Período | CBS | IBS UF | IBS Mun | Regra |
|---|---|---|---|---|
| até 31/12/2026 | 0,9 | 0,1 | 0 | todos os NCM: 000 / 000001, sem redução (igual a hoje) |
| a partir de 01/01/2027 | 10,4 | 0,05 | 0,05 | 0201, 0202, 020421, 020610, 02062: 200 / 200003, redução 100/100 · demais: 000 / 000001 integral |

Fonte da CBS 2027: Resolução SF nº 61/2026 (DOU 11/12/2026, Seção 1, pág. 4, referência 10,5%) − 0,1 p.p. (art. 347 da LC 214/2025).

Sem tabela, sem linha vigente ou com erro de leitura, o backend usa as vigências do código (iguais ao seed)
e a regra 000/000001 sem redução, e escreve `[IBSCBS] ALERTA` no log (só NCM e código do produto).

---

## A. Homologação (cópia do banco em Docker no WSL)

Proposta: MySQL 8.0 em container `appnfe_homolog_mysql`, volume `appnfe_homolog_data`, banco `appnfe_homolog`,
porta **127.0.0.1:3317** (3307, 3308 e 3399 já estão em uso). Nada exposto fora da máquina.
Se o cabeçalho do dump indicar outro servidor (ex.: MySQL 5.7), troque a imagem.

### A1. Criar o container (só depois da sua autorização)
```bash
read -rsp "Senha root NOVA, só para a cópia (só letras e números: vai numa URL em A4): " HPW; echo
docker run -d --name appnfe_homolog_mysql \
  -e MYSQL_ROOT_PASSWORD="$HPW" -e MYSQL_DATABASE=appnfe_homolog \
  -p 127.0.0.1:3317:3306 -v appnfe_homolog_data:/var/lib/mysql \
  mysql:8.0 --character-set-server=utf8mb4 --collation-server=utf8mb4_unicode_ci
unset HPW
until docker exec appnfe_homolog_mysql sh -c 'mysqladmin ping -uroot -p"$MYSQL_ROOT_PASSWORD" --silent' >/dev/null 2>&1; do sleep 2; done; echo pronto
```

### A2. Restaurar o dump (lido só aqui; o arquivo não é copiado)
O `mysqldump` do WSL é do MariaDB; a 1ª linha pode ser `/*M!999999\- enable the sandbox mode */`, que o cliente MySQL recusa. O `sed` remove só essa linha do fluxo (o arquivo não muda).
```bash
gunzip -c ~/backups/prod_20261215_1716.sql.gz | sed '1{/enable the sandbox mode/d}' \
  | docker exec -i appnfe_homolog_mysql sh -c 'exec mysql -uroot -p"$MYSQL_ROOT_PASSWORD" appnfe_homolog'
echo "restauração: ${PIPESTATUS[*]}  (esperado: 0 0 0)"
```

### A3. Neutralizar a cópia (homologação + e-mails anulados)
```bash
docker exec -i appnfe_homolog_mysql sh -c 'exec mysql -uroot -p"$MYSQL_ROOT_PASSWORD" appnfe_homolog' <<'SQL'
UPDATE ConfiguracaoNFe SET tpAmb = 2, mailSmtp = 'smtp.invalid', mailUser = '', mailPass = '';
UPDATE fornecedor SET email = NULL;
SELECT tpAmb, COUNT(*) FROM ConfiguracaoNFe GROUP BY tpAmb;                       -- só 2
SELECT COUNT(*) AS emails_restantes FROM fornecedor WHERE email IS NOT NULL AND email <> '';  -- 0
SQL
```
(Se der "table doesn't exist", o servidor de origem usa nomes minúsculos: troque por `configuracaonfe`.)

### A4. Conferências na cópia (só leitura)
```bash
hm() { docker exec -i appnfe_homolog_mysql sh -c 'exec mysql -uroot -p"$MYSQL_ROOT_PASSWORD" appnfe_homolog'; }
hm <<'SQL'
-- 1) CST/cClassTrib gravados nos produtos (até hoje o XML usava estes; agora usa a regra). Esperado: só 00 / 000001.
SELECT CSTIBSCBS, CClassTribIBSCBS, aliquotaCBS, aliquotaIBS, COUNT(*) FROM produtos GROUP BY 1,2,3,4;
-- 2) Produtos que em 2027 saem com tributação INTEGRAL (000/000001), para o contador conferir. Não bloqueia.
SELECT LPAD(ncm, 8, '0') AS ncm8, COUNT(*) AS produtos FROM produtos
 WHERE NOT (LPAD(ncm,8,'0') LIKE '0201%' OR LPAD(ncm,8,'0') LIKE '0202%' OR LPAD(ncm,8,'0') LIKE '020421%'
         OR LPAD(ncm,8,'0') LIKE '020610%' OR LPAD(ncm,8,'0') LIKE '02062%')
 GROUP BY ncm8 ORDER BY ncm8;
-- 3) Produtos que em 2027 saem 200/200003 com redução 100%.
SELECT LPAD(ncm, 8, '0') AS ncm8, COUNT(*) AS produtos FROM produtos
 WHERE LPAD(ncm,8,'0') LIKE '0201%' OR LPAD(ncm,8,'0') LIKE '0202%' OR LPAD(ncm,8,'0') LIKE '020421%'
    OR LPAD(ncm,8,'0') LIKE '020610%' OR LPAD(ncm,8,'0') LIKE '02062%'
 GROUP BY ncm8 ORDER BY ncm8;
SQL
# 4) Aplicar a migration NA CÓPIA (testa o SQL no MySQL de verdade):
hm < prisma/migrations/20261216120000_virada_ibscbs/migration.sql
hm <<'SQL'
SELECT * FROM ibscbs_vigencia;
SELECT ncm_prefixo, inicio, fim, cst, cclasstrib, pRedIBS, pRedCBS FROM ibscbs_regra_ncm ORDER BY inicio, ncm_prefixo;
SQL
# 5) Histórico de migrations da cópia (= produção no momento do dump). Decide o comando do passo 8.
read -rsp "Senha root da cópia: " HPW; echo
DATABASE_URL="mysql://root:${HPW}@127.0.0.1:3317/appnfe_homolog" npx prisma migrate status
# 6) Conferir os XMLs autorizados (vItem x vNF x pagamentos, grupos IBS/CBS, "null" no infAdFisco):
DATABASE_URL="mysql://root:${HPW}@127.0.0.1:3317/appnfe_homolog" node scripts/virada-ibscbs/conferir-autorizadas.js 2000 2026-01-01
unset HPW
```

### A5. Teste do gRed na SEFAZ de homologação (nota de 2026)
1. Só na cópia, regra temporária para a carne bovina fresca em 2026:
   ```sql
   INSERT INTO ibscbs_regra_ncm (idemp, ncm_prefixo, inicio, fim, cst, cclasstrib, pRedIBS, pRedCBS, obs)
   VALUES (NULL, '0201', '2026-01-01', '2026-12-31', '200', '200003', 100, 100, 'SÓ HOMOLOGAÇÃO: teste gRed');
   ```
2. Biblioteca 1.2.65 sem publicar e sem mexer no package.json/lock (PowerShell):
   ```powershell
   cd D:\www\node-sped-nfe; git switch virada-2027; npm pack          # gera node-sped-nfe-custom-1.2.65.tgz
   cd D:\www\AppNFe\backend; git switch virada-2027
   npm install --no-save ..\..\node-sped-nfe\node-sped-nfe-custom-1.2.65.tgz
   ```
3. Backend local apontando para a cópia (`DATABASE_URL=mysql://root:<senha>@127.0.0.1:3317/appnfe_homolog`), `npm run start:dev`.
4. Transmitir uma nota de 2026 com item 0201xxxx que ainda não tenha evento autorizado na cópia
   (se tiver, a transmissão devolve o evento antigo sem enviar).
5. Esperado: autorizada (cStat 100) em homologação; no XML, `CST 200 / cClassTrib 200003`, `gRed` com
   `pRedAliq 100.0000` e `pAliqEfet 0.0000`, valores 0.00; `vNFTot` = soma dos `vItem` = `vNF`;
   sem refNFe, sem e-mail, sem envio ao legado (log `[HOMOLOGACAO] ... suprimido`).
6. Uma segunda nota com item fora da carne: grupo 000/000001 idêntico ao de hoje.
7. No fim: `npm install` (volta a árvore ao lock) e, se quiser, `docker rm -f appnfe_homolog_mysql && docker volume rm appnfe_homolog_data`.

---

## B. Passo 8 — deploy na quinta 17/12 de manhã

> O merge na `main` faz o deploy (render.yaml: `autoDeploy: true`, branch `main`).
> **Atenção:** o render.yaml também tem `buildFilter.paths: [Dockerfile]`. Se o Render respeitar esse filtro,
> um merge que não muda o Dockerfile **não dispara deploy**. Confira no painel (passo B7) e, se não começar,
> use *Manual Deploy → Deploy latest commit*.

> **Atenção 2:** o `package-lock.json` atual não tem `node-sped-nfe-custom`; o Docker roda `npm install` e resolve
> pelo package.json. Na `main` está `^1.2.64`. Por isso a 1.2.65 foi publicada em 16/12 com a dist-tag **`next`**:
> o npm escolhe a versão da tag `latest` (1.2.64) quando ela satisfaz o intervalo, então um build da `main` antiga
> continua pegando a 1.2.64. A `latest` só passa para 1.2.65 **depois** do deploy confirmado (B7.4).
> (O yarn.lock não é usado no Docker; o yarn 1 ignora dist-tags e pegaria a maior versão.)

### B1. Antes de tudo (Windows, PowerShell)
```powershell
cd D:\www\AppNFe\backend
git -c core.autocrlf=true switch virada-2027
git -c core.autocrlf=true status --short          # vazio
npx jest src/modules/reforma-tributaria src/utils # 41 testes passando
```

### B2. Backup da produção (WSL/bash, só leitura) — igual ao de 15/12
```bash
read -rsp "Cole a DATABASE_URL de produção (não aparece): " DATABASE_URL; echo
CNF=$(mktemp ~/.dump-XXXX.cnf); chmod 600 "$CNF"
DB=$(DATABASE_URL="$DATABASE_URL" python3 -I - "$CNF" <<'EOF'
import os, sys
from urllib.parse import urlparse, unquote
u = urlparse(os.environ["DATABASE_URL"])
pw = unquote(u.password or "").replace("\\", "\\\\").replace('"', '\\"')
with open(sys.argv[1], "w") as f:
    f.write(f'[client]\nhost={u.hostname}\nport={u.port or 3306}\nuser={unquote(u.username or "")}\npassword="{pw}"\n')
print(u.path.lstrip("/"))
EOF
)
ARQ=~/backups/prod_$(date +%Y%m%d_%H%M)_pre_virada.sql.gz
mysqldump --defaults-extra-file="$CNF" --single-transaction --quick --routines --triggers \
  --hex-blob --no-tablespaces --default-character-set=utf8mb4 "$DB" | gzip > "$ARQ"
echo "mysqldump: ${PIPESTATUS[0]} (0 = ok)"; chmod 600 "$ARQ"; ls -lh "$ARQ"   # ~4 MB
# NÃO apague $CNF nem DATABASE_URL ainda: são usados em B3. Apague no fim (B3.4).
```

### B3. Tabelas novas na produção (antes do merge; o código atual ignora tabelas novas)
1. Ver o histórico (só leitura):
   ```bash
   cd /mnt/d/www/AppNFe/backend && git -c core.autocrlf=true switch virada-2027
   DATABASE_URL="$DATABASE_URL" npx prisma migrate status
   ```
2. **Se** a única pendente for `20261216120000_virada_ibscbs`:
   ```bash
   DATABASE_URL="$DATABASE_URL" npx prisma migrate deploy
   ```
   **Senão** (histórico divergente, outras pendentes ou "drift"), aplicar só este SQL e marcar como aplicada:
   ```bash
   mysql --defaults-extra-file="$CNF" "$DB" < prisma/migrations/20261216120000_virada_ibscbs/migration.sql
   DATABASE_URL="$DATABASE_URL" npx prisma migrate resolve --applied 20261216120000_virada_ibscbs
   ```
3. Conferência:
   ```bash
   mysql --defaults-extra-file="$CNF" "$DB" -e "SELECT inicio, fim, pCBS, pIBSUF, pIBSMun FROM ibscbs_vigencia;
     SELECT ncm_prefixo, inicio, fim, cst, cclasstrib, pRedIBS, pRedCBS FROM ibscbs_regra_ncm ORDER BY inicio, ncm_prefixo;"
   ```
   Esperado: 2 vigências (2026: 0.9/0.1/0; 2027–2028: 10.4/0.05/0.05) e 7 regras (2 padrão + 5 de carne em 2027).
4. Limpar: `rm -f "$CNF"; unset DATABASE_URL DB`

### B4. Conferir a biblioteca no npm (publicada em 16/12 como `next`; NÃO publicar de novo)
```powershell
npm dist-tag ls node-sped-nfe-custom          # latest: 1.2.64   next: 1.2.65
npm view node-sped-nfe-custom@1.2.65 version  # 1.2.65
```
Se `latest` já estiver 1.2.65 antes do merge, pare: a `main` antiga pegaria a 1.2.65 num novo build.
Volte com `npm dist-tag add node-sped-nfe-custom@1.2.64 latest` e siga.

### B5. Lock do backend com a 1.2.65 (Windows)
```powershell
cd D:\www\AppNFe\backend
npm install node-sped-nfe-custom@1.2.65 --save-exact
npm ls node-sped-nfe-custom                  # node-sped-nfe-custom@1.2.65
npx jest src/modules/reforma-tributaria src/utils
git -c core.autocrlf=true add package.json package-lock.json
git -c core.autocrlf=true diff --cached --stat
git -c core.autocrlf=true commit -m "virada IBS/CBS: lock com node-sped-nfe-custom 1.2.65"
```

### B6. Merge = deploy
```powershell
git -c core.autocrlf=true switch main
git -c core.autocrlf=true pull --ff-only
git -c core.autocrlf=true merge --no-ff virada-2027 -m "Virada IBS/CBS 2027 (vigências, regras por NCM, gRed, vItem/vNFTot, travas de homologação)"
git -c core.autocrlf=true log --oneline -3
git -c core.autocrlf=true push origin main
```

### B7. Acompanhar o deploy e conferir as primeiras notas
1. Render → serviço `backend-prodnfe` → *Events*: o deploy do commit do merge começou? (senão: *Manual Deploy → Deploy latest commit*).
   No log do build, procure `node-sped-nfe-custom@1.2.65`.
2. Logs do serviço depois das primeiras transmissões:
   - não deve aparecer `[IBSCBS] ERRO` (biblioteca antiga);
   - `[IBSCBS] ALERTA` em 2026 só se as tabelas não tiverem sido criadas (não bloqueia, mas investigar).
3. Primeiras notas autorizadas (só leitura, mesmo `$CNF` do B2 recriado):
   ```sql
   SELECT codigo_nfe, data_evento,
          SUBSTRING_INDEX(SUBSTRING_INDEX(caminho_xml,'<IBSCBS>',-1),'</IBSCBS>',1)  AS ibscbs_item1,
          SUBSTRING_INDEX(SUBSTRING_INDEX(caminho_xml,'<vNF>',-1),'</vNF>',1)        AS vNF,
          SUBSTRING_INDEX(SUBSTRING_INDEX(caminho_xml,'<vNFTot>',-1),'</vNFTot>',1)  AS vNFTot,
          caminho_xml LIKE '%<infAdFisco>%null%'                                     AS adfisco_null
     FROM nfe_evento WHERE cstat = '100' ORDER BY data_evento DESC LIMIT 10;
   ```
   Esperado nas notas novas: grupo IBS/CBS **igual** ao das notas de ontem (`CST 000`, `cClassTrib 000001`,
   `pIBSUF 0.1000`, `pIBSMun 0.0000`, `pCBS 0.9000`, mesmos valores) e **`vNFTot = vNF`** (antes era vNF + IBS + CBS);
   `adfisco_null = 0`. Cada `<det>` tem `<vItem>` = vProd + vOutro + vICMSST (+ vIPI ...).
   Também dá para rodar `node scripts/virada-ibscbs/conferir-autorizadas.js 20 2026-12-17` com a URL de produção (só leitura).
4. **Só depois** do deploy confirmado e das primeiras notas conferidas, promover a 1.2.65 a `latest`:
   ```powershell
   npm dist-tag add node-sped-nfe-custom@1.2.65 latest
   npm dist-tag ls node-sped-nfe-custom          # latest: 1.2.65   next: 1.2.65
   ```

### B8. Rollback
- **Preferido:** Render → *Deploys* → deploy anterior ao merge → *Rollback*. Volta a imagem antiga inteira
  (código + biblioteca 1.2.64 que estava nela). As tabelas novas podem ficar: o código antigo não as usa.
- **Se precisar reverter no git:** `git revert -m 1 <hash do merge>` **e** fixar `"node-sped-nfe-custom": "1.2.64"` (exato)
  no package.json no mesmo commit; sem isso o build pegaria a 1.2.65 com o código antigo (depois do B7.4, `^1.2.64` já resolve 1.2.65).
  Se o rollback acontecer antes do B7.4, a `latest` continua 1.2.64 e não há nada a fazer no npm.
- Banco: nada a desfazer (só tabelas novas). Se quiser removê-las: `DROP TABLE ibscbs_regra_ncm, ibscbs_vigencia;`
  e `DELETE FROM _prisma_migrations WHERE migration_name = '20261216120000_virada_ibscbs';` — só se reverter o código também.

---

## C. Janeiro/2027 — fonte das regras no legado (desenho já preparado)

O transmissor só chama `IbsCbsService.grupoItem(...)`. A origem de vigências e regras fica atrás da interface
`FonteIBSCBS` (`src/modules/reforma-tributaria/ibscbs.service.ts`); hoje a implementação é `FonteTabelasIBSCBS`.

No legado, NATUREZA tem `CST_IBSCBS`, `CCLASSTRIB_IBSCBS`, `CCLASSTRIB_IBSCBS_REGULAR`, `ALIQUOTA_CBS`,
`ALIQUOTA_IBS_ESTADUAL`, `ALIQUOTA_IBS_MUNICIPAL`; `REFORMA_CST_DETALHE` tem a redução por cClassTrib
(`PRECENTUAL_REDUCAO_IBS/CBS`; 200003 = 100/100). Em janeiro:
1. o sync envia esses campos da natureza (e o detalhe do cClassTrib);
2. nova `FonteNaturezaLegado implements FonteIBSCBS`: código normal até 31/12/2026, `_REGULAR` a partir de
   01/01/2027, redução vinda do `REFORMA_CST_DETALHE`; as tabelas do backend ficam como contingência;
3. `ibsCbsService.usarFonte(...)` (ou provider no módulo) — **sem mexer no transmissor**.

Também para janeiro: DECIMAL(7,4) nas colunas antigas, códigos HTTP do sync de produtos, retry do sync,
arredondamento Decimal (hoje 1.075 → 1.07 por float, igual antes; tolerância ±0,01), autenticação dos
endpoints, `.env`/GITHUB_TOKEN/JWT fora do código.

---

## D. Portar para o backend-v2 (`D:\www\AppNFe\backend-v2`, sem git)

| O quê | Como |
|---|---|
| `src/modules/reforma-tributaria/` (3 arquivos + 3 specs) | copiar inteiro |
| `src/utils/ambiente.ts` (+ spec) | copiar |
| `sped-nfe-transmissor.module.ts` | `imports: [ReformaTributariaModule]` |
| Transmissor, bloco IBS/CBS (v2 ≈ linhas 526–582) | trocar pelo `grupoItem` + `tagProdIBSCBS(index, grupo)`; remover cálculo de vItem/vCBS |
| Transmissor, totais | `calcTotaisReformaTributaria()` com a contingência vNFTot = vNF |
| Transmissor, infAdFisco (v2 ≈ linha 672) | junção sem "null" |
| Travas | v2 já protege o refNFe (tpAmb = 1). Falta: e-mail (transmissão e reenvio), `filaLegado.enfileirarEEnviar` (2 pontos) só com tpAmb = 1, busca de manifestos no legado |
| `prisma/schema.prisma` | 2 models novos |
| `prisma/migrations/20261216120000_virada_ibscbs/` | copiar. Fica depois das 3 migrations do v2 (202611xx), sem conflito; no deploy do v2 as 202611xx entram como pendentes e o `migrate deploy` aplica |
| `package.json` | `"node-sped-nfe-custom": "1.2.65"` exato |
| `scripts/virada-ibscbs/conferir-autorizadas.js` | copiar |
