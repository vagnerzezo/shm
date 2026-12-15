// Cria (ou recria a senha de) uma conta de cliente, uma de admin e uma de barbeiro no banco
// de desenvolvimento (DATABASE_URL do .env.local; sem ele, o script para). As senhas são geradas aqui e gravadas em
// .data/contas-teste.txt, que fica fora do git.
//
// Uso: npx tsx scripts/criar-contas-teste.ts

import { randomBytes, randomUUID, scryptSync } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";

// Só no banco do desenvolvimento (DATABASE_URL do .env.local, branch "dev" do Neon). O .env é a
// produção: sem o .env.local o script para, em vez de criar contas com senha conhecida lá.
const local = fs.existsSync(".env.local") ? parseEnv(fs.readFileSync(".env.local", "utf8")) : {};
if (!local.DATABASE_URL) {
  console.error("Sem DATABASE_URL no .env.local: as contas de teste só vão para o banco de desenvolvimento.");
  process.exit(1);
}
// Vale mesmo se o shell tiver outro DATABASE_URL exportado.
process.env.DATABASE_URL = local.DATABASE_URL;

const DIR = path.join(process.cwd(), ".data");
const CREDENTIALS = path.join(DIR, "contas-teste.txt");

const accounts = [
  { name: "Cliente Teste", email: "cliente@shm.test", phone: "51900000001", role: undefined },
  { name: "Admin Teste", email: "admin@shm.test", phone: "51900000002", role: "admin" as const },
  { name: "Heitor Teste", email: "heitor@shm.test", phone: "51900000003", role: "barbeiro" as const, professionalId: "heitor" },
];

// Mesmo formato de app/_lib/auth.ts: "salt:hash" com scrypt de 64 bytes.
function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
}

async function main() {
  const { updateDb } = await import("../app/_lib/db");
  const lines: string[] = [];
  await updateDb((db) => {
    for (const account of accounts) {
      const password = randomBytes(9).toString("base64url");
      const passwordHash = hashPassword(password);
      const existing = db.users.find((u) => u.email === account.email);
      if (existing) {
        Object.assign(existing, { passwordHash, role: account.role, professionalId: account.professionalId });
      } else {
        db.users.push({
          id: randomUUID(),
          name: account.name,
          phone: account.phone,
          email: account.email,
          passwordHash,
          createdAt: new Date().toISOString(),
          ...(account.role && { role: account.role }),
          ...(account.professionalId && { professionalId: account.professionalId }),
        });
      }
      const label = account.role === "admin" ? "Admin   " : account.role === "barbeiro" ? "Barbeiro" : "Cliente ";
      lines.push(`${label} ${account.email}  ${password}`);
    }
  });

  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(CREDENTIALS, `${lines.join("\n")}\n`, { mode: 0o600 });
  console.log(`Contas prontas. Logins e senhas em ${path.relative(process.cwd(), CREDENTIALS)}`);
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
