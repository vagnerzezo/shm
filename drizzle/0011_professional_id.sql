-- Profissional com código próprio (id). O nome vira só o que aparece na tela.
-- Fase "expandir": as tabelas ganham "professional_id" com o código, e as
-- colunas antigas "professional" (com o nome) ficam como estão, sem uso pelo
-- código novo. Assim o site no ar continua funcionando entre esta migração e
-- o deploy. As colunas antigas saem numa migração seguinte.
ALTER TABLE "professionals" ADD COLUMN "id" text;--> statement-breakpoint
ALTER TABLE "professionals" ADD COLUMN "removed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "professional_id" text;--> statement-breakpoint
ALTER TABLE "services" ADD COLUMN "professional_id" text;--> statement-breakpoint
ALTER TABLE "reservations" ADD COLUMN "professional_id" text;--> statement-breakpoint
ALTER TABLE "closures" ADD COLUMN "professional_id" text;--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "professional_id" text;--> statement-breakpoint
-- Todos os nomes citados em alguma tabela.
CREATE TEMP TABLE "shm_pro_refs" ON COMMIT DROP AS
  SELECT "professional" AS "name" FROM "users" WHERE "professional" IS NOT NULL
  UNION SELECT "professional" FROM "services" WHERE "professional" IS NOT NULL
  UNION SELECT "professional" FROM "reservations" WHERE "professional" IS NOT NULL
  UNION SELECT "professional" FROM "closures" WHERE "professional" IS NOT NULL
  UNION SELECT "professional" FROM "notifications" WHERE "professional" IS NOT NULL;--> statement-breakpoint
-- Tabela vazia = o sistema usava o catálogo padrão (Heitor e Jimmy). Grava o
-- padrão antes de gravar os removidos abaixo, senão ele deixaria de valer.
INSERT INTO "professionals" ("name", "color")
  SELECT v."name", v."color" FROM (VALUES ('Heitor', 'blue', 1), ('Jimmy', 'violet', 2)) AS v("name", "color", "ord")
  WHERE NOT EXISTS (SELECT 1 FROM "professionals") AND EXISTS (SELECT 1 FROM "shm_pro_refs")
  ORDER BY v."ord";--> statement-breakpoint
-- Nome citado de quem já foi removido do cadastro: volta como removido, para o histórico manter o nome.
INSERT INTO "professionals" ("name", "color", "removed_at")
  SELECT r."name", 'blue', now() FROM "shm_pro_refs" r
  WHERE NOT EXISTS (SELECT 1 FROM "professionals" p WHERE p."name" = r."name")
  ORDER BY r."name";--> statement-breakpoint
-- Código = nome sem acento, em minúsculas e com hífens ("Heitor" -> "heitor").
CREATE TEMP TABLE "shm_pro_ids" ON COMMIT DROP AS
  SELECT "name", CASE WHEN row_number() OVER (PARTITION BY "slug" ORDER BY "seq") = 1 THEN "slug" ELSE "slug" || '-' || "seq" END AS "id"
  FROM (
    SELECT "name", "seq",
      coalesce(nullif(left(trim(BOTH '-' FROM regexp_replace(
        lower(translate("name", 'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑáàâãäéèêëíìîïóòôõöúùûüçñ', 'AAAAAEEEEIIIIOOOOOUUUUCNaaaaaeeeeiiiiooooouuuucn')),
        '[^a-z0-9]+', '-', 'g')), 40), ''), 'profissional') AS "slug"
    FROM "professionals"
  ) x;--> statement-breakpoint
UPDATE "professionals" p SET "id" = m."id" FROM "shm_pro_ids" m WHERE m."name" = p."name";--> statement-breakpoint
UPDATE "users" t SET "professional_id" = m."id" FROM "shm_pro_ids" m WHERE m."name" = t."professional";--> statement-breakpoint
UPDATE "services" t SET "professional_id" = m."id" FROM "shm_pro_ids" m WHERE m."name" = t."professional";--> statement-breakpoint
UPDATE "reservations" t SET "professional_id" = m."id" FROM "shm_pro_ids" m WHERE m."name" = t."professional";--> statement-breakpoint
UPDATE "closures" t SET "professional_id" = m."id" FROM "shm_pro_ids" m WHERE m."name" = t."professional";--> statement-breakpoint
UPDATE "notifications" t SET "professional_id" = m."id" FROM "shm_pro_ids" m WHERE m."name" = t."professional";--> statement-breakpoint
-- A chave passa a ser o código.
ALTER TABLE "professionals" ALTER COLUMN "id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "professionals" DROP CONSTRAINT "professionals_pkey";--> statement-breakpoint
ALTER TABLE "professionals" ADD PRIMARY KEY ("id");
