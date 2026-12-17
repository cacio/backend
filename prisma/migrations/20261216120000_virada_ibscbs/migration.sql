-- Virada IBS/CBS 2026 -> 2027 (LC 214/2025). Só CRIA tabelas novas e insere o seed; não altera nada existente.
-- Lidas por src/modules/reforma-tributaria (IbsCbsService). Se as tabelas não existirem ou estiverem vazias,
-- o backend NÃO bloqueia a venda: usa as vigências padrão do código e a regra 000/000001 sem redução (com alerta).

-- CreateTable
CREATE TABLE `ibscbs_vigencia` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `inicio` DATE NOT NULL,
    `fim` DATE NULL,
    `pCBS` DECIMAL(7, 4) NOT NULL,
    `pIBSUF` DECIMAL(7, 4) NOT NULL,
    `pIBSMun` DECIMAL(7, 4) NOT NULL,
    `fonte` VARCHAR(500) NULL,
    `ativo` BOOLEAN NOT NULL DEFAULT true,
    `created_at` TIMESTAMP(0) NULL DEFAULT CURRENT_TIMESTAMP(0),

    INDEX `ibscbs_vigencia_inicio_idx`(`inicio`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
-- CreateTable
CREATE TABLE `ibscbs_regra_ncm` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `idemp` VARCHAR(36) NULL,
    `ncm_prefixo` VARCHAR(8) NOT NULL DEFAULT '',
    `inicio` DATE NOT NULL,
    `fim` DATE NULL,
    `cst` CHAR(3) NOT NULL,
    `cclasstrib` CHAR(6) NOT NULL,
    `pRedIBS` DECIMAL(7, 4) NOT NULL DEFAULT 0.0000,
    `pRedCBS` DECIMAL(7, 4) NOT NULL DEFAULT 0.0000,
    `ativo` BOOLEAN NOT NULL DEFAULT true,
    `obs` VARCHAR(500) NULL,
    `created_at` TIMESTAMP(0) NULL DEFAULT CURRENT_TIMESTAMP(0),

    INDEX `ibscbs_regra_ncm_ncm_prefixo_inicio_idx`(`ncm_prefixo`, `inicio`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Seed: vigências (alíquotas nominais, %)
-- 2026: CBS 0,9 (LC 214 art. 346) | IBS UF 0,1 (art. 343) | IBS Mun 0
-- 2027-2028: CBS 10,4 = Resolução SF nº 61/2026 (DOU 11/12/2026, Seção 1, pág. 4, alíquota de referência 10,5%)
--            menos 0,1 p.p. do art. 347 da LC 214/2025 | IBS UF 0,05 + IBS Mun 0,05 (art. 344)
INSERT INTO `ibscbs_vigencia` (`inicio`, `fim`, `pCBS`, `pIBSUF`, `pIBSMun`, `fonte`) VALUES
    ('2026-01-01', '2026-12-31', 0.9000, 0.1000, 0.0000, 'LC 214/2025: CBS 0,9% (art. 346); IBS UF 0,1% (art. 343)'),
    ('2027-01-01', '2028-12-31', 10.4000, 0.0500, 0.0500, 'CBS: Resolução SF nº 61/2026 (DOU 11/12/2026, Seção 1, pág. 4), referência 10,5% menos 0,1 p.p. do art. 347 da LC 214/2025; IBS UF 0,05% + IBS Mun 0,05% (art. 344)');

-- Seed: regras por prefixo de NCM (decisão fiscal da empresa, confirmada pelo contador)
-- Até 31/12/2026: regra padrão 000/000001 sem redução (igual a hoje).
-- A partir de 01/01/2027: carnes do Anexo I (Cesta Básica) 200/200003 com redução de 100% de IBS e CBS;
--                         demais NCMs: regra padrão 000/000001, tributação integral.
INSERT INTO `ibscbs_regra_ncm` (`idemp`, `ncm_prefixo`, `inicio`, `fim`, `cst`, `cclasstrib`, `pRedIBS`, `pRedCBS`, `obs`) VALUES
    (NULL, '',       '2026-01-01', '2026-12-31', '000', '000001',   0.0000,   0.0000, 'Regra padrão 2026 (igual a hoje)'),
    (NULL, '',       '2027-01-01', NULL,         '000', '000001',   0.0000,   0.0000, 'Regra padrão: tributação integral (regra geral da LC 214)'),
    (NULL, '0201',   '2027-01-01', NULL,         '200', '200003', 100.0000, 100.0000, 'Carne bovina fresca/refrigerada - Anexo I LC 214 (Cesta Básica)'),
    (NULL, '0202',   '2027-01-01', NULL,         '200', '200003', 100.0000, 100.0000, 'Carne bovina congelada - Anexo I LC 214 (Cesta Básica)'),
    (NULL, '020421', '2027-01-01', NULL,         '200', '200003', 100.0000, 100.0000, 'Carcaça ovina fresca/refrigerada - Anexo I LC 214 (Cesta Básica)'),
    (NULL, '020610', '2027-01-01', NULL,         '200', '200003', 100.0000, 100.0000, 'Miudezas bovinas frescas/refrigeradas - Anexo I LC 214 (Cesta Básica)'),
    (NULL, '02062',  '2027-01-01', NULL,         '200', '200003', 100.0000, 100.0000, 'Miudezas bovinas congeladas - Anexo I LC 214 (Cesta Básica)');
