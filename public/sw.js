// Service worker dos avisos no celular (Web Push). Só mostra o aviso e abre a
// tela certa ao tocar. Não guarda páginas nem intercepta requisições.

// Assume as abas já abertas, para o toque no aviso conseguir levar a elas.
self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", (event) => {
  if (!event.data) return;
  let data;
  try {
    data = event.data.json();
  } catch {
    return;
  }
  event.waitUntil(
    (async () => {
      if (await conversationOnScreen(data)) return;
      await self.registration.showNotification(data.title || "Studio Heitor Macks", {
        body: data.body || "",
        icon: "/icons/icon-192.png",
        badge: "/icons/icon-192.png",
        tag: data.tag,
        renotify: Boolean(data.tag),
        data: { url: data.url || "/" },
      });
    })(),
  );
});

// O Safari (iPhone e Mac) cancela a inscrição de quem recebe aviso sem mostrar nada:
// lá o aviso aparece sempre.
const isApple = /iPhone|iPad|Macintosh/.test(self.navigator.userAgent) && !/Chrome|CriOS|Firefox|FxiOS|Edg/.test(self.navigator.userAgent);

/** Mensagem do chat com a mesma conversa aberta e em foco na tela: a pessoa já está vendo, não precisa do aviso. */
async function conversationOnScreen(data) {
  if (isApple || !String(data.tag || "").startsWith("chat-") || !data.url) return false;
  const target = new URL(data.url, self.location.origin);
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  return windows.some((w) => {
    if (!w.focused || w.visibilityState !== "visible") return false;
    const open = new URL(w.url);
    const customer = target.searchParams.get("cliente");
    return open.pathname === target.pathname && (!customer || open.searchParams.get("cliente") === customer);
  });
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || "/", self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const mine = windows.find((w) => new URL(w.url).origin === self.location.origin);
      if (mine) {
        try {
          await mine.focus();
          if ("navigate" in mine && (await mine.navigate(url))) return;
        } catch {
          // Janela que este worker não controla: abre uma nova abaixo.
        }
      }
      return self.clients.openWindow(url);
    })(),
  );
});
