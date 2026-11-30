"use client";

import { ErrorScreen } from "@/app/_components/status-screen";

// "/" leva cada um ao próprio início (cliente, admin ou barbeiro).
export default function PainelError(props: { error: Error & { digest?: string }; retry: () => void }) {
  return <ErrorScreen {...props} home="/" />;
}
