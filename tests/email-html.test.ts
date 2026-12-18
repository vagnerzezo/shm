import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { renderHtmlTemplate, sanitizeHtml } from "../app/_lib/email-html";

describe("links dos templates", () => {
  const template = sanitizeHtml('<p>Oi <a href="{{nome}}">aqui</a> e <a href="{{link_agendamento}}">agende</a></p>');

  test("valor de variável com javascript: não vira link", () => {
    const html = renderHtmlTemplate(template, { nome: "javascript:alert(1)", link_agendamento: "https://shm.example/agendamento" });
    assert.doesNotMatch(html, /javascript:/i);
    assert.match(html, /href="https:\/\/shm\.example\/agendamento"/);
  });

  test("valor com espaço ou entidade antes do esquema também não", () => {
    for (const nome of [" javascript:alert(1)", "&#106;avascript:alert(1)", "data:text/html,oi"]) {
      const html = renderHtmlTemplate(template, { nome, link_agendamento: "https://shm.example/agendamento" });
      assert.doesNotMatch(html, /href="[^"]*(javascript|data):/i, nome);
    }
  });

  test("texto e links normais continuam iguais", () => {
    const html = renderHtmlTemplate(template, { nome: "https://shm.example/perfil", link_agendamento: "https://shm.example/agendamento" });
    assert.match(html, /href="https:\/\/shm\.example\/perfil"/);
    const text = renderHtmlTemplate(sanitizeHtml("<p>Oi, {{nome}}!</p>"), { nome: "Ana <b>" });
    assert.match(text, /^<p>Oi, Ana &#60;b&#62;!<\/p>$/);
  });
});
