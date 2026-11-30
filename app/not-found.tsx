import Link from "next/link";
import { StatusScreen } from "./_components/status-screen";
import { primaryButton } from "./_components/ui";

export default function NotFound() {
  return (
    <main className="flex min-h-dvh bg-[#f5f5f4]">
      <StatusScreen
        eyebrow="404"
        title="Página não encontrada"
        actions={
          <Link href="/" className={primaryButton}>
            Voltar ao início
          </Link>
        }
      >
        <p>O endereço pode estar incorreto ou a página foi removida.</p>
      </StatusScreen>
    </main>
  );
}
