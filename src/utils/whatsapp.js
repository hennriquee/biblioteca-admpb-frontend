import { parsePhoneNumberFromString } from "libphonenumber-js";
import { formatDate, loanProgress, parseDate } from "./dates.js";
import { formatBookTitle } from "./bookTitle.js";
import { LIBRARY_CONTACT_WHATSAPP } from "./support.js";

// Mostra o numero salvo (so digitos com DDI) de forma legivel:
// 5534997885466 -> +55 34 99788 5466
// O WhatsApp guarda alguns celulares brasileiros SEM o 9 (553496560351):
// para mostrar, poe o 9 de volta (+55 34 99656-0351), como a pessoa conhece.
export function formatStoredPhone(phone) {
  let digits = String(phone || "").replace(/\D/g, "");
  if (/^55\d{2}[6-9]\d{7}$/.test(digits)) digits = digits.slice(0, 4) + "9" + digits.slice(4);
  const parsed = digits ? parsePhoneNumberFromString("+" + digits) : null;
  return parsed ? parsed.formatInternational() : phone || "";
}

// Diz em qual situacao o emprestimo esta, para escolher a mensagem:
// "late" (prazo vencido), "soon" (faltam 3 dias ou menos) ou "ok".
export function reminderKind(loan) {
  if (loan.status !== "ativo" || !loan.dueDate) return "ok";
  const { daysLeft } = loanProgress(loan.startDate, loan.dueDate);
  if (daysLeft < 0) return "late";
  if (daysLeft <= 3) return "soon";
  return "ok";
}

// ---------- Cobranca de atraso ----------
// No maximo uma cobranca a cada 30 dias por emprestimo (a regra vale no
// servidor: services/charges.js), contando o AVISO AUTOMATICO do primeiro
// atraso. O botao so aparece com o livro atrasado.
export const CHARGE_INTERVAL_DAYS = 30;

// O mesmo numero com e sem o 9 de celular (Brasil e Argentina), como o servidor
// (backend/src/services/whatsapp/phone.js): so os digitos, sem o 9 que o
// WhatsApp as vezes tira.
export function canonicalPhone(value) {
  const digits = String(value || "").replace(/\D/g, "");
  if (/^55\d{2}9\d{8}$/.test(digits)) return digits.slice(0, 4) + digits.slice(5);
  if (/^549\d{10}$/.test(digits)) return "54" + digits.slice(3);
  return digits;
}

export function samePhone(a, b) {
  const first = canonicalPhone(a);
  return Boolean(first) && first === canonicalPhone(b);
}

export function isLoanOverdue(loan) {
  return reminderKind(loan) === "late";
}

// O dia (inicio do dia) em que a proxima cobranca fica liberada, ou null se
// ja pode. Conta por DIA, como o servidor: cobrado no dia 7, libera no dia 7
// do mes seguinte, a qualquer hora.
export function nextChargeAt(loan) {
  if (!loan.overdueSentAt) return null;
  const sent = new Date(loan.overdueSentAt);
  if (Number.isNaN(sent.getTime())) return null;
  const next = new Date(
    sent.getFullYear(),
    sent.getMonth(),
    sent.getDate() + CHARGE_INTERVAL_DAYS,
  );
  return next > new Date() ? next : null;
}

// A ultima cobranca, para a tela: "Cobrado por Fulano em 10/12/2026" ou "Aviso
// automático enviado em 10/12/2026".
export function lastChargeText(loan) {
  if (!loan.overdueSentAt) return "";
  const day = " em " + formatDate(loan.overdueSentAt);
  if (loan.overdueSentAuto) return "Aviso automático enviado" + day;
  return "Cobrado" + (loan.overdueSentByName ? " por " + loan.overdueSentByName : "") + day;
}

// Pode cobrar agora: em atraso, com WhatsApp e sem cobranca nos ultimos 30 dias.
export function canCharge(loan) {
  return isLoanOverdue(loan) && Boolean(loan.personPhone) && !nextChargeAt(loan);
}

// Por que a cobranca nao pode sair agora (texto para a tela), ou "" se pode.
export function chargeBlockReason(loan) {
  if (loan.status !== "ativo") return "Esse empréstimo já foi devolvido.";
  if (!loan.personPhone) return "Esse empréstimo não tem WhatsApp cadastrado.";
  if (!isLoanOverdue(loan)) {
    return "O prazo desse empréstimo ainda não venceu: a cobrança só vale para livro atrasado.";
  }
  const next = nextChargeAt(loan);
  if (next) {
    // (so o primeiro nome de quem cobrou, como nas Conversas)
    return (
      (loan.overdueSentAuto
        ? "O aviso automático de atraso já foi enviado em "
        : (String(loan.overdueSentByName || "").trim().split(/\s+/)[0] || "Alguém") +
          " já cobrou em ") +
      formatDate(loan.overdueSentAt) +
      ". Nova cobrança liberada em " +
      formatDate(next) +
      "."
    );
  }
  return "";
}

// (A mensagem de cobranca pronta - buildMessage/whatsappLink - saiu em
// 13/11/2026: o "Cobrar" so abre a conversa da pessoa nas Conversas, com o
// campo vazio. Quem cobra escreve.)

// ---------- Solicitar emprestimo (acervo publico) ----------

// Para onde vai a mensagem do "Solicitar empréstimo": o WhatsApp da
// biblioteca, o mesmo do painel (Conversas) e do botao flutuante do catalogo
// (+1 365 796 3315: LIBRARY_CONTACT_WHATSAPP em utils/support.js). Desde
// 14/11/2026 e SEMPRE ele - tambem quando o servidor nem responde (mensagem
// sem o link). Antes, com o painel fora do ar, ia para o brasileiro.
export const LIBRARY_WHATSAPP = LIBRARY_CONTACT_WHATSAPP;

// O numero que o servidor mandou usar (o da biblioteca; o brasileiro so com a
// chave de emergencia REQUESTS_WHATSAPP=brasil no Render), ou o da biblioteca.
export function requestWhatsapp(data) {
  const number = String(data?.whatsapp || "");
  if (/^\d{10,15}$/.test(number)) {
    return { number, via: data.via === "brasil" ? "brasil" : "robo" };
  }
  return { number: LIBRARY_WHATSAPP, via: "robo" };
}

// "sexta-feira, 30 de outubro de 2026"
export function formatPickupDay(value) {
  const date = parseDate(value);
  if (!date) return "—";
  return date.toLocaleDateString("pt-BR", {
    weekday: "long",
    day: "2-digit",
    month: "long",
    year: "numeric",
  });
}

// "Fulano", "Fulano e Beltrano", "Fulano, Beltrano e Sicrano".
function joinNames(names) {
  const list = (names || []).map((name) => String(name).trim()).filter(Boolean);
  if (list.length <= 1) return list[0] || "";
  return list.slice(0, -1).join(", ") + " e " + list[list.length - 1];
}

// Endereco do link que vai no fim da mensagem (ver pages/RequestLink.jsx e
// frontend/api/solicitacao.js, que monta a previa com a capa do livro).
export function requestLinkUrl(token) {
  return window.location.origin + "/solicitacao/" + encodeURIComponent(token);
}

/**
 * A mensagem que a pessoa manda para a biblioteca. link pode faltar (o
 * servidor nao respondeu): a equipe registra a solicitacao na mao. isNew: a
 * pessoa nao esta no cadastro (tocou em "Nao sou nenhuma dessas pessoas", ou
 * o nome nao foi achado) - vai "(novo cadastro)" logo depois do nome, em
 * NEGRITO no WhatsApp (os asteriscos em volta), para a equipe ver de cara.
 */
export function buildRequestMessage({
  book,
  name,
  isNew = false,
  pickupDate,
  link,
}) {
  const authors = joinNames(book.authors);
  return (
    "Olá, meu nome é " +
    name +
    (isNew ? " *(novo cadastro)*" : "") +
    ' e gostaria de pegar emprestado o livro "' +
    formatBookTitle(book.title) +
    '"' +
    (authors ? ", de " + authors : "") +
    ", da Biblioteca ADMP Brasil.\n\n" +
    "📅 Dia de preferência para pegar o livro: " +
    formatPickupDay(pickupDate) +
    ".\n\n" +
    "Podemos combinar a retirada com um dos administradores? Desde já, agradeço! 📚" +
    (link
      ? "\n\nLink da solicitação (para a equipe da biblioteca):\n" + link
      : "")
  );
}

export function libraryWhatsappUrl(text, number = LIBRARY_WHATSAPP) {
  return "https://wa.me/" + number + "?text=" + encodeURIComponent(text);
}

// O mesmo, pelo endereco do proprio aplicativo: no Android abre o WhatsApp
// direto, sem a aba em branco do wa.me (ver components/RequestLoanModal.jsx).
export function libraryWhatsappAppUrl(text, number = LIBRARY_WHATSAPP) {
  return (
    "whatsapp://send?phone=" + number + "&text=" + encodeURIComponent(text)
  );
}
