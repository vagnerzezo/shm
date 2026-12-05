"use server";

import { currentToken, getCurrentUser } from "../auth";
import { isPushEndpoint, pushEnabled } from "./dispatch";
import { deletePushSubscription, hasPushSubscription, savePushSubscription, type PushKeys } from "./subscriptions";

// Ligar e desligar os avisos no celular deste aparelho. Equipe (agenda e chat)
// e cliente (respostas do estúdio e lembrete do horário).

async function signedIn() {
  const user = await getCurrentUser();
  const token = await currentToken();
  if (!user || !token) return null;
  return { user, token };
}

function isPushKeys(v: unknown): v is PushKeys {
  if (!v || typeof v !== "object") return false;
  const { endpoint, keys } = v as Partial<PushKeys>;
  if (typeof endpoint !== "string" || endpoint.length > 2048 || !isPushEndpoint(endpoint)) return false;
  return Boolean(keys && typeof keys.p256dh === "string" && typeof keys.auth === "string" && keys.p256dh && keys.auth);
}

export async function subscribePush(sub: unknown): Promise<{ ok: true } | { error: string }> {
  const me = await signedIn();
  if (!me) return { error: "Sua sessão expirou. Entre de novo para ligar os avisos." };
  if (!pushEnabled()) return { error: "Os avisos no celular ainda não estão disponíveis." };
  if (!isPushKeys(sub)) return { error: "Não foi possível ligar os avisos neste aparelho." };
  await savePushSubscription(me.token, me.user.id, {
    endpoint: sub.endpoint,
    keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth },
  });
  return { ok: true };
}

export async function unsubscribePush(endpoint: unknown): Promise<void> {
  const me = await signedIn();
  if (!me || typeof endpoint !== "string") return;
  await deletePushSubscription(endpoint, me.user.id);
}

export async function pushSubscriptionStatus(endpoint: unknown): Promise<boolean> {
  const me = await signedIn();
  if (!me || typeof endpoint !== "string") return false;
  return hasPushSubscription(me.token, endpoint);
}
