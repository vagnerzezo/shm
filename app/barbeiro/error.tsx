"use client";

import { ErrorScreen } from "@/app/_components/status-screen";

export default function BarbeiroError(props: { error: Error & { digest?: string }; retry: () => void }) {
  return <ErrorScreen {...props} home="/barbeiro" />;
}
