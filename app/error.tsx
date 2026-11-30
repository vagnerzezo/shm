"use client";

import { ErrorScreen } from "@/app/_components/status-screen";

// Telas fora das áreas com moldura própria (início, login, senha, descadastrar).
export default function RootError(props: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <main className="flex min-h-dvh bg-[#f5f5f4]">
      <ErrorScreen {...props} home="/" />
    </main>
  );
}
