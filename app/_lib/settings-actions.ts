"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { getCurrentUser } from "./auth";
import { addDays, nowInStudio, STEP_OPTIONS, toMinutes } from "./availability";
import { getCatalog } from "./catalog";
import { readParts, updateDb, type SocialNetwork } from "./db";
import { setTeamMember } from "./domain/team";
import { shortDate } from "./format";
import { pushNotification } from "./notifications";
import { emailProviderReady, sendEmail } from "./email";
import { messageOf } from "./errors";
import { buildSample, isEmailKind } from "./email-templates/preview";
import { EMAIL_TEXT_SPEC, validateEmailTexts, type EmailTextField } from "./email-templates/texts";
import { parseReminderForm } from "./reminders";
import { getStudio } from "./studio";

export type SettingsState = { error: string | null; saved: boolean };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

async function assertAdmin() {
  const user = await getCurrentUser();
  if (user?.role !== "admin") redirect("/login?next=%2Fadmin%2Fconfiguracoes");
  return user;
}

const text = (formData: FormData, name: string) => String(formData.get(name) ?? "").trim();

export async function addClosure(_prev: SettingsState, formData: FormData): Promise<SettingsState> {
  const admin = await assertAdmin();
  const start = text(formData, "inicio");
  const end = text(formData, "fim") || start;
  const professionalId = text(formData, "profissional");
  const reason = text(formData, "motivo");
  const today = nowInStudio().date;

  if (!DATE_RE.test(start) || !DATE_RE.test(end)) return { error: "Informe as datas de início e fim.", saved: false };
  if (end < start) return { error: "A data final precisa ser igual ou depois da inicial.", saved: false };
  if (end < today) return { error: "Esse período já passou.", saved: false };
  if (end > addDays(start, 365)) return { error: "O período pode ter no máximo um ano.", saved: false };
  const professional = professionalId ? (await getCatalog()).professionals.find((p) => p.id === professionalId) : undefined;
  if (professionalId && !professional) return { error: "Profissional inválido.", saved: false };
  if (reason.length < 2 || reason.length > 60) return { error: "Escreva o motivo (até 60 caracteres).", saved: false };

  await updateDb((db) => {
    db.closures.push({
      id: crypto.randomUUID(),
      start,
      end,
      professionalId: professionalId || undefined,
      reason,
      createdAt: new Date().toISOString(),
    });
    // Quem atende nesse período fica sabendo (barbeiro do profissional, ou todos se for o estúdio todo).
    const period = start === end ? shortDate(start, { year: false }) : `${shortDate(start, { year: false })} a ${shortDate(end, { year: false })}`;
    pushNotification(db, {
      kind: "dia_fechado",
      actorId: admin.id,
      professionalId: professionalId || undefined,
      date: start,
      text: `Agenda fechada: ${reason} · ${period}${professional ? ` · ${professional.name}` : ""}`,
    });
  });
  refresh();
  return { error: null, saved: true };
}

/** Remove o período: os dias voltam a aceitar agendamentos. */
export async function deleteClosure(formData: FormData) {
  await assertAdmin();
  const id = text(formData, "id");
  await updateDb((db) => {
    db.closures = db.closures.filter((c) => c.id !== id);
  });
  refresh();
}

export async function saveSchedule(_prev: SettingsState, formData: FormData): Promise<SettingsState> {
  await assertAdmin();
  const openWeekdays = [...new Set(formData.getAll("dia").map(Number))]
    .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
    .sort();
  const openTime = text(formData, "abre");
  const lastStartTime = text(formData, "ultimo");
  const stepMinutes = Number(text(formData, "intervalo"));
  const maxDaysAhead = Number(text(formData, "janela"));
  const minNoticeHours = Number(text(formData, "antecedencia"));

  if (openWeekdays.length === 0) return { error: "Marque pelo menos um dia de atendimento.", saved: false };
  if (!TIME_RE.test(openTime) || !TIME_RE.test(lastStartTime)) return { error: "Informe os horários.", saved: false };
  if (toMinutes(lastStartTime) <= toMinutes(openTime)) {
    return { error: "O último horário de início precisa ser depois da abertura.", saved: false };
  }
  if (!STEP_OPTIONS.includes(stepMinutes)) return { error: "Intervalo inválido.", saved: false };
  if (!Number.isInteger(maxDaysAhead) || maxDaysAhead < 1 || maxDaysAhead > 365) {
    return { error: "A janela de agendamento precisa ser de 1 a 365 dias.", saved: false };
  }
  if (!Number.isInteger(minNoticeHours) || minNoticeHours < 0 || minNoticeHours > 72) {
    return { error: "A antecedência mínima precisa ser de 0 a 72 horas.", saved: false };
  }

  await updateDb((db) => {
    db.schedule = {
      openWeekdays,
      openTime,
      lastStartTime,
      stepMinutes,
      maxDaysAhead,
      minNoticeMinutes: minNoticeHours * 60,
    };
  });
  refresh();
  return { error: null, saved: true };
}

/** Nome, endereço, contato e redes do estúdio (sidebar e e-mails). */
export async function saveStudio(_prev: SettingsState, formData: FormData): Promise<SettingsState> {
  await assertAdmin();
  const name = text(formData, "nome");
  const address = formData
    .getAll("endereco")
    .map((line) => String(line).trim())
    .filter(Boolean)
    .slice(0, 3);
  const phone = text(formData, "telefone").replace(/\D/g, "");

  if (name.length < 2 || name.length > 60) return { error: "Informe o nome do estúdio (até 60 caracteres).", saved: false };
  if (address.some((line) => line.length > 80)) return { error: "Cada linha do endereço pode ter até 80 caracteres.", saved: false };
  if (phone && (phone.length < 10 || phone.length > 11)) return { error: "Informe um telefone com DDD.", saved: false };

  const email = text(formData, "email").toLowerCase();
  if (email && !/^\S+@\S+\.\S+$/.test(email)) return { error: "Informe um e-mail de contato válido.", saved: false };

  const social: Partial<Record<SocialNetwork, string>> = {};
  for (const network of ["instagram", "facebook", "linkedin"] as const) {
    const url = text(formData, network);
    if (!url) continue;
    if (!/^https:\/\/\S+\.\S+$/.test(url) || url.length > 200) {
      return { error: `O link do ${network} precisa ser um endereço completo, começando com https://.`, saved: false };
    }
    social[network] = url;
  }

  await updateDb((db) => {
    db.studio = { name, address, phone, email: email || undefined, social };
  });
  refresh();
  return { error: null, saved: true };
}

/** Configurações → Lembrete ao cliente: liga/desliga e a antecedência. */
export async function saveReminder(_prev: SettingsState, formData: FormData): Promise<SettingsState> {
  await assertAdmin();
  const reminder = parseReminderForm(formData);
  if ("error" in reminder) return { error: reminder.error, saved: false };
  await updateDb((db) => {
    db.reminder = reminder;
  });
  refresh();
  return { error: null, saved: true };
}

export type TestEmailState = { error: string | null; sentTo: string | null };

/** Admin manda para si mesmo (ou outro endereço) um exemplo de e-mail do sistema. */
export async function sendSystemEmailTest(_prev: TestEmailState, formData: FormData): Promise<TestEmailState> {
  const admin = await getCurrentUser();
  if (admin?.role !== "admin") redirect("/login?next=%2Fadmin%2Fmarketing%2Ftemplates");
  const kind = text(formData, "modelo");
  const to = text(formData, "email").toLowerCase();
  if (!isEmailKind(kind)) return { error: "Escolha um modelo.", sentTo: null };
  if (!/^\S+@\S+\.\S+$/.test(to)) return { error: "Informe um e-mail válido.", sentTo: null };
  if (!emailProviderReady()) {
    return { error: "Resend não configurado: defina RESEND_API_KEY e MARKETING_EMAIL_FROM.", sentTo: null };
  }
  const email = await buildSample(kind, admin, await getStudio(), undefined, (await readParts({}, ["systemEmails"])).systemEmails?.[kind]);
  try {
    await sendEmail({
      to,
      subject: `[Teste] ${email.subject}`,
      html: email.html,
      text: email.text,
      attachments: email.attachments,
      idempotencyKey: `teste-sistema:${crypto.randomUUID()}`,
    });
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Falha ao enviar.", sentTo: null };
  }
  return { error: null, sentTo: to };
}

export type SystemEmailState = {
  error: string | null;
  field?: EmailTextField;
  saved: boolean;
  /** O que foi digitado, para não perder com erro (o React limpa o formulário depois de enviar). */
  values?: Partial<Record<EmailTextField, string>>;
};

/** Marketing → Templates: salva os textos de um e-mail do sistema. Igual ao original = não guarda nada. */
export async function saveSystemEmailTexts(_prev: SystemEmailState, formData: FormData): Promise<SystemEmailState> {
  const admin = await getCurrentUser();
  if (admin?.role !== "admin") redirect("/login?next=%2Fadmin%2Fmarketing%2Ftemplates");
  const kind = text(formData, "modelo");
  if (!isEmailKind(kind)) return { error: "Escolha um modelo.", saved: false };
  const fields = Object.keys(EMAIL_TEXT_SPEC[kind].fields) as EmailTextField[];
  // Sem `trim` aqui: a validação cuida dos espaços e das quebras de linha.
  const input = Object.fromEntries(fields.map((f) => [f, String(formData.get(f) ?? "")]));
  const result = validateEmailTexts(kind, input);
  if ("error" in result) return { error: result.error, field: result.field, saved: false, values: input };
  await updateDb((db) => {
    const all = { ...db.systemEmails };
    if (Object.keys(result.texts).length) all[kind] = result.texts;
    else delete all[kind];
    db.systemEmails = Object.keys(all).length ? all : undefined;
  });
  refresh();
  return { error: null, saved: true };
}

/** Volta um e-mail do sistema ao texto original. */
export async function resetSystemEmailTexts(formData: FormData) {
  const admin = await getCurrentUser();
  if (admin?.role !== "admin") redirect("/login?next=%2Fadmin%2Fmarketing%2Ftemplates");
  const kind = text(formData, "modelo");
  if (!isEmailKind(kind)) return;
  await updateDb((db) => {
    if (!db.systemEmails?.[kind]) return;
    const rest = { ...db.systemEmails };
    delete rest[kind];
    db.systemEmails = Object.keys(rest).length ? rest : undefined;
  });
  refresh();
}

export type TeamState = { error: string | null; saved?: boolean };

/** Configurações → Equipe: papel (admin/barbeiro) de uma pessoa. Só admin. */
export async function saveTeamMember(_prev: TeamState, formData: FormData): Promise<TeamState> {
  const user = await getCurrentUser();
  if (user?.role !== "admin") redirect("/login?next=%2Fadmin%2Fconfiguracoes");
  try {
    await setTeamMember(user.id, text(formData, "id"), { role: text(formData, "papel") });
  } catch (error) {
    return { error: messageOf(error) };
  }
  refresh();
  return { error: null, saved: true };
}
