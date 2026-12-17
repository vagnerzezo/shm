-- Fase "contrair" da 0011: apaga as colunas antigas "professional" (com o nome).
-- O código usa só "professional_id" desde o deploy de 15/12; conferido antes de rodar
-- que toda linha com nome antigo tem o código preenchido (dev e produção, 17/12).
ALTER TABLE "closures" DROP COLUMN "professional";--> statement-breakpoint
ALTER TABLE "notifications" DROP COLUMN "professional";--> statement-breakpoint
ALTER TABLE "reservations" DROP COLUMN "professional";--> statement-breakpoint
ALTER TABLE "services" DROP COLUMN "professional";--> statement-breakpoint
ALTER TABLE "users" DROP COLUMN "professional";