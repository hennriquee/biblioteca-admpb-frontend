import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { api, apiUpload } from "../api/client.js";
import Avatar from "./Avatar.jsx";
import { useToast } from "./Toast.jsx";
import RegisterRequestModal from "./RegisterRequestModal.jsx";
import ChatMedia from "./ChatMedia.jsx";
import ReactionMenu from "./ReactionMenu.jsx";
import VoiceRecorder from "./VoiceRecorder.jsx";
import AttachPreview from "./AttachPreview.jsx";
import { IconCamera, IconChevronLeft, IconImage, IconSend, IconTimer, IconTrash } from "./Icons.jsx";
import { IconFile, IconMic, IconPaperclip, IconSmilePlus } from "./MoreIcons.jsx";
import { copyText } from "../utils/clipboard.js";
import {
  canRecord,
  formatSeconds,
  prepareDocument,
  prepareImage,
  PrepareError,
  prepareVideo,
  useChatAvatar,
} from "../utils/waMedia.js";
import {
  dayKey,
  dayLabel,
  disappearAt,
  disappearLabel,
  formatClock,
} from "../utils/chatTime.js";
import { formatStoredPhone } from "../utils/whatsapp.js";
import { WHATSAPP_REFRESH_EVENT } from "../hooks/useWhatsappStatus.js";

// Quanto a tela espera a resposta de um envio antes de dar "Sem confirmação"
// (o servidor desiste em bem menos: fila + "digitando…" + 25 s do WhatsApp).
const SEND_WAIT_MS = 90 * 1000;
// Arquivo: o WhatsApp sobe o arquivo antes de mandar (o servidor espera ate 90 s).
const MEDIA_SEND_WAIT_MS = 150 * 1000;
const UPLOAD_WAIT_MS = 120 * 1000;
// Segurar a mensagem por este tempo (celular) abre as reacoes.
const LONG_PRESS_MS = 450;

// Identidade de cada mensagem enviada (ver send): repetir a mesma nunca envia
// duas vezes.
function newClientId() {
  const bytes = new Uint8Array(16);
  if (window.crypto?.getRandomValues) window.crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

// "1:05", "0:09"
function clockText(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m + ":" + String(s).padStart(2, "0");
}

/**
 * A conversa aberta: cabecalho, mensagens e o campo para escrever.
 *
 * - As mensagens chegam por consulta a cada 3 s (so com a aba visivel): a
 *   primeira vez as ultimas 50; depois so o que mudou (mensagem nova, entrega,
 *   leitura, edicao), com a hora do SERVIDOR (nao depende do relogio do
 *   aparelho).
 * - Abrir a conversa (e receber mensagem com ela aberta) marca como lida.
 * - Tudo que chega de fora e mostrado como TEXTO puro (nunca HTML).
 * - Enviar: uma mensagem de cada vez. Ela sai do campo e fica como
 *   "Enviando…" ate o servidor confirmar; a proxima so envia depois (ver
 *   send). Recusada de vez, o texto volta para o campo.
 *
 * Props:
 * - chatId, chat (resumo para o cabecalho), connected (WhatsApp conectado),
 *   waking (nao conectado AINDA: a conexao sob demanda esta abrindo)
 * - floor: UMA CONVERSA POR VEZ (backend/src/services/whatsapp/floor.js) - a
 *   conversa em andamento ({ chatId, chatName, byName, active, endsInMs,
 *   freeInMs, receivedAt }) ou null. Outra conversa em andamento (ou que
 *   acabou ha pouco): o campo daqui fica TRAVADO, com a contagem; nesta
 *   conversa: a faixa "Conversa em andamento" com "Encerrar conversa".
 * - onEndFloor(chatId): "Encerrar conversa"
 * - draft / onDraftChange(idDaConversa, texto): o rascunho vive na pagina, um
 *   por conversa, para nao se perder ao trocar
 * - charge: { mode: "ready"|"blocked"|"done", title, detail, actions } ou null.
 *   "ready" = o que for enviado agora e a cobranca de atraso
 * - chargeLoanId: id do emprestimo, enviado junto quando e cobranca
 * - onChargeSent(emprestimo) / onChargeRefused(mensagem, emprestimo|null, idDaConversa)
 * - onRead(chatId), onBack()
 * - onChatChange(conversa): o servidor devolveu a conversa atualizada (quem
 *   atende: o robo ou um administrador)
 * - onAskDelete(): a lixeira do cabecalho (a pagina pergunta e apaga)
 *
 * MENSAGENS TEMPORARIAS: cada mensagem some do painel chat.disappearDays dias
 * depois de enviada (como no WhatsApp da biblioteca). O cabecalho diz quando a
 * conversa inteira some (se ninguem mais escrever) e cada dia diz quando as
 * mensagens dele somem; o que ja venceu sai da tela na hora.
 *
 * ATENDIMENTO: a faixa em cima do campo diz se o atendimento automatico (o
 * robo do menu) esta respondendo nesta conversa. Responder por aqui pausa o
 * robo; "Devolver ao atendimento automatico" o liga de novo.
 */

const KIND_LABEL = {
  image: "Foto",
  video: "Vídeo",
  audio: "Áudio",
  document: "Documento",
  sticker: "Figurinha",
  location: "Localização",
  contact: "Contato",
  poll: "Enquete",
  other: "Mensagem sem texto",
};

const POLL_MS = 3000;
// A consulta seguinte pede um pouco antes: cobre gravacoes que estavam em curso.
const SINCE_MARGIN_MS = 2500;
const MAX_TEXT = 4096;

function mergeMessages(current, incoming) {
  const byId = new Map((current || []).map((message) => [message._id, message]));
  for (const message of incoming) byId.set(message._id, message);
  return [...byId.values()].sort(
    (a, b) =>
      new Date(a.at) - new Date(b.at) || (a._id < b._id ? -1 : a._id > b._id ? 1 : 0),
  );
}

function sinceFrom(serverNow) {
  const time = Date.parse(serverNow);
  return Number.isNaN(time) ? "" : new Date(time - SINCE_MARGIN_MS).toISOString();
}

function firstName(name) {
  return String(name || "").trim().split(/\s+/)[0] || "";
}

// Quem mandou as mensagens do proprio sistema.
const AUTO_LABEL = {
  bot: "Atendimento automático",
  overdue: "Aviso de atraso",
  handoff: "Aviso ao administrador",
  request: "Aviso de pedido",
};

// Mensagem com o link de uma solicitacao do acervo publico: o botao para
// aprovar (abre o "Registrar solicitação" ja preenchido, sem sair da
// conversa) ou em que pe ela esta. request vem do servidor:
// { token, state: "pending" | "registered" | "gone", personName }.
function RequestAction({ request, onApprove, busy }) {
  if (request.state === "pending") {
    return (
      <div className="msg__request">
        <button
          type="button"
          className="btn btn--primary btn--sm"
          onClick={() => onApprove(request.token)}
          disabled={busy}
        >
          {busy ? "Abrindo…" : "Aprovar solicitação"}
        </button>
        <small>Confira a pessoa e preencha a data de retirada.</small>
      </div>
    );
  }
  return (
    <div className="msg__request">
      <small className={"msg__reqstate" + (request.state === "gone" ? " msg__reqstate--gone" : "")}>
        {request.state === "registered"
          ? "✓ Solicitação registrada" +
            (request.personName ? " para " + firstName(request.personName) : "")
          : "Esta solicitação não está mais aberta (virou empréstimo, foi excluída ou o link venceu)."}
      </small>
    </div>
  );
}

// *negrito* do WhatsApp, como no celular. So vira <strong> (elemento do
// React, nunca HTML): o resto do texto continua texto puro.
function RichText({ text }) {
  // Como no WhatsApp: o asterisco de abrir e o de fechar ficam colados no
  // texto ("*1*", "*Dom Casmurro*"); "2 * 3" continua texto comum.
  const parts = String(text).split(/(\*[^\s*](?:[^*\n]*[^\s*])?\*)/g);
  return parts.map((part, index) =>
    /^\*[^\s*](?:[^*\n]*[^\s*])?\*$/.test(part) ? (
      <strong key={index}>{part.slice(1, -1)}</strong>
    ) : (
      part
    ),
  );
}

function Ticks({ status, errorCode }) {
  if (status === 0) {
    return (
      <span
        className="msg__ticks msg__ticks--err"
        role="img"
        aria-label="Não entregue: o WhatsApp recusou a mensagem"
        title={"O WhatsApp recusou esta mensagem" + (errorCode ? " (código " + errorCode + ")" : "") + ". Ela não chegou à pessoa."}
      >
        ! não entregue
      </span>
    );
  }
  if (status >= 4) {
    return (
      <span className="msg__ticks msg__ticks--read" role="img" aria-label="Lida">
        ✓✓
      </span>
    );
  }
  if (status === 3) {
    return (
      <span className="msg__ticks" role="img" aria-label="Entregue">
        ✓✓
      </span>
    );
  }
  return (
    <span className="msg__ticks" role="img" aria-label="Enviada">
      ✓
    </span>
  );
}

// As reacoes embaixo do balao (a da pessoa e a da biblioteca), como no WhatsApp.
// As reacoes de uma mensagem. Tocar nelas (desde 15/12/2026) mostra QUEM
// reagiu: a pessoa da conversa (pelo nome) e/ou o administrador que reagiu
// pelo painel (ou "Celular da biblioteca", se foi pelo aparelho).
function Reactions({ reactions, who, contactName }) {
  const them = reactions?.them || "";
  const me = reactions?.me || "";
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState(null);
  const buttonRef = useRef(null);
  const popRef = useRef(null);

  // Sumiu a reacao com o balao aberto: fecha.
  const has = Boolean(them || me);
  useEffect(() => {
    if (!has) setOpen(false);
  }, [has]);

  // Em cima do botao; sem espaco, embaixo. Dentro da janela.
  useLayoutEffect(() => {
    if (!open) {
      setPlace(null);
      return;
    }
    const button = buttonRef.current?.getBoundingClientRect();
    const box = popRef.current?.getBoundingClientRect();
    if (!button || !box) return;
    const margin = 8;
    let top = button.top - box.height - 6;
    if (top < margin) top = button.bottom + 6;
    let left = button.left + button.width / 2 - box.width / 2;
    left = Math.min(Math.max(margin, left), window.innerWidth - margin - box.width);
    top = Math.min(Math.max(margin, top), window.innerHeight - margin - box.height);
    setPlace({ left, top });
  }, [open, them, me]);

  useEffect(() => {
    if (open && place) popRef.current?.focus({ preventScroll: true });
  }, [open, place]);

  useEffect(() => {
    if (!open) return undefined;
    function onPointerDown(event) {
      if (popRef.current?.contains(event.target) || buttonRef.current?.contains(event.target)) return;
      setOpen(false);
    }
    function onScroll(event) {
      if (popRef.current?.contains(event.target)) return;
      setOpen(false);
    }
    function onResize() {
      setOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
  }, [open]);

  if (!has) return null;
  const meName = reactions.meBy || "Celular da biblioteca";
  const themName = contactName || who || "A pessoa";
  const label = [
    them ? (who || "A pessoa") + " reagiu com " + them : "",
    me ? (reactions.meBy ? reactions.meBy : "A biblioteca") + " reagiu com " + me : "",
  ]
    .filter(Boolean)
    .join("; ");

  function close(returnFocus) {
    setOpen(false);
    if (returnFocus) buttonRef.current?.focus({ preventScroll: true });
  }

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={"msg__reacts" + (open ? " is-open" : "")}
        aria-label={label + ". Ver quem reagiu"}
        aria-expanded={open}
        title="Ver quem reagiu"
        // (o toque aqui nao e o "segurar" da mensagem nem o menu dela)
        onPointerDown={(event) => event.stopPropagation()}
        onContextMenu={(event) => {
          event.preventDefault();
          event.stopPropagation();
        }}
        onClick={(event) => {
          event.stopPropagation();
          setOpen((value) => !value);
        }}
      >
        {them === me ? (
          <>
            {them}
            <small>2</small>
          </>
        ) : (
          <>
            {them}
            {me}
          </>
        )}
      </button>
      {open
        ? createPortal(
            <div
              ref={popRef}
              className="reactwho"
              role="dialog"
              aria-label="Quem reagiu"
              tabIndex={-1}
              style={place ? { left: place.left, top: place.top } : { left: -9999, top: 0, visibility: "hidden" }}
              onKeyDown={(event) => {
                if (event.key === "Escape" || event.key === "Tab") {
                  event.preventDefault();
                  close(true);
                }
              }}
            >
              <ul className="reactwho__list">
                {them ? (
                  <li>
                    <span className="reactwho__emoji" aria-hidden="true">{them}</span>
                    <span className="reactwho__name">{themName}</span>
                    <span className="sr-only"> reagiu com {them}</span>
                  </li>
                ) : null}
                {me ? (
                  <li>
                    <span className="reactwho__emoji" aria-hidden="true">{me}</span>
                    <span className="reactwho__name">
                      {meName}
                      {reactions.meBy ? <small> · administrador</small> : null}
                    </span>
                    <span className="sr-only"> reagiu com {me}</span>
                  </li>
                ) : null}
              </ul>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

// Arquivo da mensagem que ja tem lugar proprio (o resto e so o aviso).
const SHOWN_KINDS = new Set(["image", "sticker", "audio", "video", "document"]);

function Message({ message, onApprove, approving, onUpdate, onMenu, menuOpen, canReact, who, contactName, notify }) {
  const mine = message.fromMe;
  const shown = Boolean(message.media) && SHOWN_KINDS.has(message.kind);
  const label = shown ? "" : KIND_LABEL[message.kind];
  const sticker = message.kind === "sticker" && shown;
  // Segurar (celular): { x, y, timer }. suppress: o toque que abriu as reacoes
  // nao "clica" no que estava embaixo ao soltar o dedo.
  const press = useRef(null);
  const suppress = useRef(false);
  const bubbleRef = useRef(null);

  function cancelPress() {
    if (press.current) clearTimeout(press.current.timer);
    press.current = null;
  }
  useEffect(() => cancelPress, []);

  function open(point) {
    if (message.deleted || !onMenu) return;
    onMenu(message, point, bubbleRef.current);
  }

  function onPointerDown(event) {
    suppress.current = false;
    cancelPress();
    if (event.pointerType === "mouse" || message.deleted) return;
    const x = event.clientX;
    const y = event.clientY;
    press.current = {
      x,
      y,
      timer: setTimeout(() => {
        press.current = null;
        suppress.current = true;
        navigator.vibrate?.(12);
        open({ x, y });
      }, LONG_PRESS_MS),
    };
  }

  function onPointerMove(event) {
    if (press.current && Math.hypot(event.clientX - press.current.x, event.clientY - press.current.y) > 10) {
      cancelPress();
    }
  }

  function onContextMenu(event) {
    if (message.deleted) return;
    // (no Android o "segurar" tambem chega aqui; no computador, o botao direito)
    event.preventDefault();
    const touch = Boolean(press.current) || suppress.current;
    cancelPress();
    if (menuOpen) return;
    if (touch) suppress.current = true;
    const rect = event.currentTarget.getBoundingClientRect();
    const fromKeyboard = event.clientX === 0 && event.clientY === 0;
    open(fromKeyboard ? { x: rect.left + rect.width / 2, y: rect.top } : { x: event.clientX, y: event.clientY });
  }

  const reacted = Boolean(message.reactions?.them || message.reactions?.me);
  return (
    <div className={"msg " + (mine ? "msg--me" : "msg--them") + (reacted ? " msg--reacted" : "")}>
      <div
        ref={bubbleRef}
        className={
          "msg__bubble" +
          (message.charge ? " msg__bubble--charge" : "") +
          (message.auto ? " msg__bubble--auto" : "") +
          (shown && message.kind !== "audio" && message.kind !== "document" ? " msg__bubble--media" : "") +
          (sticker ? " msg__bubble--sticker" : "") +
          (menuOpen ? " is-menu" : "")
        }
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={cancelPress}
        onPointerCancel={cancelPress}
        onPointerLeave={cancelPress}
        onContextMenu={onContextMenu}
        onClickCapture={(event) => {
          if (suppress.current) {
            event.preventDefault();
            event.stopPropagation();
            suppress.current = false;
          }
        }}
        onKeyDown={(event) => {
          // Shift+F10 / tecla de menu numa mensagem focada (Tab)
          if ((event.key === "F10" && event.shiftKey) || event.key === "ContextMenu") {
            event.preventDefault();
            const rect = event.currentTarget.getBoundingClientRect();
            open({ x: rect.left + rect.width / 2, y: rect.top });
          }
        }}
      >
        {message.deleted ? (
          <em className="msg__deleted">Mensagem apagada</em>
        ) : (
          <>
            {shown ? <ChatMedia message={message} onUpdate={onUpdate} notify={notify} /> : null}
            {label ? <span className="msg__kind">{label}</span> : null}
            {message.text ? (
              <span className="msg__text">
                <RichText text={message.text} />
              </span>
            ) : null}
            {label ? (
              <small className="msg__hint">Abra no celular para ver.</small>
            ) : null}
            {message.request ? (
              <RequestAction
                request={message.request}
                onApprove={onApprove}
                busy={approving === message.request.token}
              />
            ) : null}
          </>
        )}
        <span className="msg__meta">
          {message.charge ? <b>Cobrança · </b> : null}
          {mine
            ? (AUTO_LABEL[message.auto] ||
                (message.sentByName ? firstName(message.sentByName) : "pelo celular")) + " · "
            : ""}
          {formatClock(message.at)}
          {message.edited && !message.deleted ? " · editada" : ""}
          {mine && !message.deleted ? (
            <Ticks status={message.status} errorCode={message.errorCode} />
          ) : null}
        </span>
        <Reactions reactions={message.reactions} who={who} contactName={contactName} />
      </div>
      {/* Computador: o botao de reagir aparece ao passar o mouse. */}
      {!message.deleted && canReact ? (
        <button
          type="button"
          className="msg__reactbtn"
          onClick={(event) => {
            const rect = event.currentTarget.getBoundingClientRect();
            open({ x: rect.left + rect.width / 2, y: rect.top });
          }}
          aria-label="Reagir ou copiar"
          title="Reagir"
        >
          <IconSmilePlus width={18} height={18} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}

// O arquivo que esta saindo (ainda sem confirmacao do WhatsApp).
function OutgoingMedia({ media }) {
  if (media.sendAs === "image" || media.sendAs === "video") {
    const ratio = media.width && media.height ? media.width / media.height : 1;
    const src =
      media.sendAs === "image" && media.previewUrl
        ? media.previewUrl
        : media.thumb
          ? "data:image/jpeg;base64," + media.thumb
          : "";
    return (
      <span className="waimage waimage--empty" style={{ aspectRatio: String(Math.max(0.5, Math.min(2, ratio))) }}>
        {src ? <img src={src} alt="" className={media.sendAs === "video" ? "waimage__thumb" : ""} /> : null}
        {media.sendAs === "video" ? (
          <span className="waimage__over">
            <span className="wamedia__get">Vídeo{media.seconds ? " · " + formatSeconds(media.seconds) : ""}</span>
          </span>
        ) : null}
      </span>
    );
  }
  if (media.sendAs === "audio") {
    return (
      <span className="waout__audio">
        <IconMic width={18} height={18} aria-hidden="true" />
        Mensagem de voz{media.seconds ? " · " + formatSeconds(media.seconds) : ""}
      </span>
    );
  }
  return (
    <span className="wadoc">
      <span className="wadoc__icon" aria-hidden="true">
        <IconFile width={22} height={22} />
      </span>
      <span className="wadoc__text">
        <strong title={media.fileName}>{media.fileName || "Documento"}</strong>
      </span>
    </span>
  );
}

// O texto para copiar, sem a linha do nome de quem enviou pelo painel.
function plainText(message) {
  const text = String(message?.text || "");
  const body = message?.sentByName ? text.replace(/^\*[^*\n]+:\*\n/, "") : text;
  return body.replace(/\*([^\s*](?:[^*\n]*[^\s*])?)\*/g, "$1");
}

export default function ChatThread({
  chatId,
  chat,
  connected,
  waking = false,
  floor = null,
  onEndFloor,
  draft,
  onDraftChange,
  outgoing = null,
  onOutgoing,
  charge,
  chargeLoanId,
  onChargeSent,
  onChargeRefused,
  onRead,
  onBack,
  onChatChange,
  onAskDelete,
}) {
  const { notify } = useToast();
  // const [switching, setSwitching] = useState(false); // (robo desligado)

  // ---------- uma conversa por vez ----------
  // Os tempos vem relativos (o relogio do aparelho pode estar errado): contam
  // a partir de quando a situacao chegou (floor.receivedAt).
  const [floorNow, setFloorNow] = useState(() => Date.now());
  const floorMine = Boolean(floor && floor.chatId === chatId && floor.active);
  const floorLeft = floor ? floor.receivedAt + floor.freeInMs - floorNow : 0;
  const floorEndsLeft = floor ? floor.receivedAt + floor.endsInMs - floorNow : 0;
  const floorBusy = Boolean(floor && floor.chatId !== chatId && floor.active && floorEndsLeft > 0);
  const floorWait = Boolean(floor && floor.chatId !== chatId && !floorBusy && floorLeft > 0);
  const floorLocked = floorBusy || floorWait;
  const [ending, setEnding] = useState(false);
  useEffect(() => {
    if (!floor) return undefined;
    const timer = setInterval(() => setFloorNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [floor]);
  // A contagem chegou a zero aqui: pede a situacao nova ao servidor.
  const floorDue = Boolean(floor && floor.chatId !== chatId && floorLeft <= 0);
  useEffect(() => {
    if (floorDue) window.dispatchEvent(new Event(WHATSAPP_REFRESH_EVENT));
  }, [floorDue]);

  async function endConversation() {
    if (ending || !onEndFloor) return;
    setEnding(true);
    try {
      await onEndFloor(chatId);
    } finally {
      setEnding(false);
    }
  }
  // A conversa saiu do painel (outro administrador apagou ou as mensagens
  // sumiram pelo tempo) enquanto estava aberta.
  const [gone, setGone] = useState(false);
  // Relogio da tela: as mensagens vencidas saem e "some em ..." se atualiza.
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setClock(Date.now()), 60 * 1000);
    return () => clearInterval(timer);
  }, []);
  // null = carregando
  const [messages, setMessages] = useState(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [sending, setSending] = useState(false);
  const [newBelow, setNewBelow] = useState(0);

  const sinceRef = useRef("");
  const scrollerRef = useRef(null);
  const fieldRef = useRef(null);
  const stickRef = useRef(true);
  const scrolledFor = useRef(null);
  const lastIdRef = useRef(null);
  const prependRef = useRef(null);
  const sendingRef = useRef(false);
  const sectionRef = useRef(null);
  const readingRef = useRef(false);
  const chatIdRef = useRef(chatId);
  chatIdRef.current = chatId;
  const onReadRef = useRef(onRead);
  onReadRef.current = onRead;
  const messagesRef = useRef(null);

  const loaded = messages !== null;
  messagesRef.current = messages;

  // Uma mensagem mudou (arquivo baixado, reacao): entra no lugar da antiga.
  const updateMessage = useCallback((message) => {
    if (!message?._id) return;
    setMessages((current) => (current ? mergeMessages(current, [message]) : current));
  }, []);

  // ---------- reagir (segurar a mensagem) ----------
  // reactMenu = { message, x, y }; reactAnchorRef = o balao que abriu (o foco
  // volta para la).
  const [reactMenu, setReactMenu] = useState(null);
  const [reacting, setReacting] = useState(false);
  const reactAnchorRef = useRef(null);
  const openReactMenu = useCallback((message, point, anchor) => {
    reactAnchorRef.current = anchor;
    setReactMenu({ message, x: point.x, y: point.y });
  }, []);
  function closeReactMenu(restore) {
    setReactMenu(null);
    if (restore) reactAnchorRef.current?.focus?.({ preventScroll: true });
  }

  // ---------- aprovar a solicitacao de uma mensagem ----------
  // approveLink = o que GET /api/requests/link/:token devolveu (o "Registrar
  // solicitação" abre com ele); approving = o link sendo aberto agora.
  const [approveLink, setApproveLink] = useState(null);
  const [approving, setApproving] = useState("");
  const approvingRef = useRef("");
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  function markRequest(token, state, personName = "") {
    setMessages((current) =>
      current
        ? current.map((message) =>
            message.request?.token === token
              ? { ...message, request: { ...message.request, state, personName } }
              : message,
          )
        : current,
    );
  }

  async function approve(token) {
    if (approvingRef.current) return;
    approvingRef.current = token;
    setApproving(token);
    try {
      const data = await api("/api/requests/link/" + encodeURIComponent(token));
      // Saiu da conversa enquanto abria: nao abre nada em outra.
      if (mountedRef.current) setApproveLink(data);
    } catch (error) {
      if (!mountedRef.current) return;
      notify(error.message, "error");
      const code = error.payload?.code;
      if (code === "LINK_USED") markRequest(token, "registered", error.payload?.personName || "");
      else if (code === "LINK_GONE") markRequest(token, "gone");
    } finally {
      approvingRef.current = "";
      if (mountedRef.current) setApproving("");
    }
  }

  // Celular (uma coluna): a lista some ao abrir a conversa e o foco do teclado
  // ficaria no nada; vai para a conversa (o leitor de tela a anuncia).
  useEffect(() => {
    if (window.matchMedia("(max-width: 859px)").matches) {
      sectionRef.current?.focus({ preventScroll: true });
    }
  }, [chatId]);

  // ---------- carregar ----------
  useEffect(() => {
    let cancelled = false;
    setMessages(null);
    setHasMore(false);
    setLoadError("");
    setNewBelow(0);
    stickRef.current = true;
    scrolledFor.current = null;
    lastIdRef.current = null;
    sinceRef.current = "";
    setGone(false);
    (async () => {
      try {
        const data = await api("/api/whatsapp/chats/" + chatId + "/messages?limit=50");
        if (cancelled) return;
        sinceRef.current = sinceFrom(data.now);
        setHasMore(data.hasMore);
        setMessages(data.messages);
      } catch (error) {
        if (cancelled) return;
        if (error.status === 404) setGone(true);
        else setLoadError(error.message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [chatId, reloadKey]);

  const markRead = useCallback(async () => {
    if (readingRef.current) return;
    readingRef.current = true;
    const id = chatIdRef.current;
    try {
      await api("/api/whatsapp/chats/" + id + "/read", { method: "POST" });
      if (chatIdRef.current === id) onReadRef.current?.(id);
    } catch {
      /* tenta de novo na proxima mensagem */
    } finally {
      readingRef.current = false;
    }
  }, []);

  // Abriu a conversa com mensagens nao lidas (ou elas chegaram com ela aberta).
  const unread = chat?.unread || 0;
  useEffect(() => {
    if (loaded && unread > 0 && document.visibilityState === "visible") markRead();
  }, [loaded, unread, markRead, chatId]);

  // ---------- novidades ----------
  useEffect(() => {
    if (!loaded) return undefined;
    let cancelled = false;
    let busy = false;
    async function poll() {
      if (busy || document.visibilityState !== "visible" || !sinceRef.current) return;
      busy = true;
      try {
        const data = await api(
          "/api/whatsapp/chats/" + chatId + "/messages?since=" + encodeURIComponent(sinceRef.current),
        );
        if (cancelled) return;
        sinceRef.current = sinceFrom(data.now) || sinceRef.current;
        if (data.messages.length) {
          const known = new Set((messagesRef.current || []).map((m) => m._id));
          const arrived = data.messages.some((m) => !m.fromMe && !known.has(m._id));
          setMessages((current) => mergeMessages(current, data.messages));
          if (arrived) markRead();
        }
      } catch (error) {
        // A conversa nao existe mais (apagada ou sumiu pelo tempo).
        if (!cancelled && error.status === 404) setGone(true);
        /* sem rede por um instante: a proxima tentativa resolve */
      } finally {
        busy = false;
      }
    }
    if (gone) return undefined;
    const timer = setInterval(poll, POLL_MS);
    document.addEventListener("visibilitychange", poll);
    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [chatId, loaded, markRead, gone]);

  // ---------- rolagem ----------
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || !messages) return;
    const last = messages[messages.length - 1];
    if (scrolledFor.current !== chatId) {
      scrolledFor.current = chatId;
      lastIdRef.current = last?._id || null;
      scroller.scrollTop = scroller.scrollHeight;
      return;
    }
    if (prependRef.current) {
      // Mensagens antigas entraram em cima: a tela fica onde estava.
      const { height, top } = prependRef.current;
      prependRef.current = null;
      scroller.scrollTop = scroller.scrollHeight - height + top;
      return;
    }
    if (last && last._id !== lastIdRef.current) {
      lastIdRef.current = last._id;
      if (stickRef.current || last.fromMe) {
        scroller.scrollTop = scroller.scrollHeight;
      } else {
        setNewBelow((count) => count + 1);
      }
    }
  }, [messages, chatId]);

  function onScroll() {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const near = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 80;
    stickRef.current = near;
    if (near) setNewBelow(0);
  }

  function goToEnd() {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    scroller.scrollTop = scroller.scrollHeight;
    stickRef.current = true;
    setNewBelow(0);
  }

  async function loadOlder() {
    const first = messages?.[0];
    const scroller = scrollerRef.current;
    if (!first || !scroller || loadingOlder) return;
    setLoadingOlder(true);
    prependRef.current = { height: scroller.scrollHeight, top: scroller.scrollTop };
    try {
      const data = await api(
        "/api/whatsapp/chats/" +
          chatId +
          "/messages?limit=50&before=" +
          encodeURIComponent(first.at),
      );
      if (chatIdRef.current !== chatId) return;
      setHasMore(data.hasMore);
      setMessages((current) => mergeMessages(current, data.messages));
    } catch (error) {
      prependRef.current = null;
      notify(error.message, "error");
    } finally {
      setLoadingOlder(false);
    }
  }

  // ---------- escrever ----------
  // O campo cresce com o texto (ate uns 6 linhas) e depois rola.
  // A altura e border-box: o scrollHeight nao conta a borda, entao ela entra
  // na conta (sem isso sobravam 2px e aparecia a barra de rolagem com uma
  // linha so). A barra so aparece quando o texto passa do teto.
  const fitField = useCallback(() => {
    const field = fieldRef.current;
    if (!field) return;
    field.style.height = "auto";
    // (escondido: nada a medir; fica no tamanho natural)
    if (!field.getClientRects().length) {
      field.style.height = "";
      return;
    }
    const border = field.offsetHeight - field.clientHeight;
    const full = field.scrollHeight + border;
    field.style.height = Math.min(full, 150) + "px";
    field.style.overflowY = full > 150 ? "auto" : "hidden";
  }, []);
  useLayoutEffect(fitField, [draft, chatId, fitField]);
  // Largura nova (girar o celular, janela) muda as quebras de linha.
  useEffect(() => {
    window.addEventListener("resize", fitField);
    return () => window.removeEventListener("resize", fitField);
  }, [fitField]);

  // ---------- enviar (uma mensagem de cada vez) ----------
  // A mensagem sai do campo na hora e aparece como "Enviando…" no fim da
  // conversa (outgoing, guardado pela pagina). Da para ir escrevendo a
  // proxima, mas ela SO envia depois que a anterior for confirmada: um envio
  // lento nunca vira duas mensagens. Cada mensagem leva um clientId: tentar de
  // novo a mesma nunca a envia duas vezes (o servidor confere: ver sendOnce em
  // routes/whatsapp.js).
  // - saiu: some o "Enviando…" e entra a mensagem de verdade;
  // - recusada de vez (sem conexao com o WhatsApp, limite, outra conversa em
  //   andamento): o texto volta para o campo;
  // - sem confirmacao (sem resposta a tempo, internet caiu): fica "Sem
  //   confirmação" ate a mensagem aparecer na conversa (ai vale como
  //   enviada) ou a pessoa tocar em "Tentar de novo" / "Descartar".
  const busyOut = Boolean(outgoing);

  function newItem(fields) {
    const mine = (messages || []).filter((message) => message.fromMe);
    return {
      clientId: newClientId(),
      chargeLoanId: chargeLoanId || "",
      // As minhas mensagens que ja estavam na tela: a confirmacao automatica
      // so aceita uma mais nova que a ultima delas.
      afterAt: mine.length ? mine[mine.length - 1].at : "",
      ...fields,
    };
  }

  function send(retry = null) {
    if (retry) return deliver(retry, true);
    const text = draft.trim();
    if (!text || busyOut || floorLocked) return undefined;
    return deliver(newItem({ text }), false);
  }

  // ARQUIVO (foto, video, documento, audio): o mesmo envio da mensagem de
  // texto (uma de cada vez, sem duplicar), com o arquivo subindo antes.
  // file = o que utils/waMedia.js preparou; caption = a legenda.
  function sendFile(file, caption = "") {
    if (sendingRef.current || gone || !connected || busyOut || floorLocked) return undefined;
    const media = {
      sendAs: file.sendAs,
      previewUrl: file.previewUrl || "",
      thumb: file.thumb || "",
      width: file.width || 0,
      height: file.height || 0,
      seconds: file.seconds || 0,
      waveform: file.waveform || "",
      fileName: file.fileName || "",
      mime: file.mime || "",
      size: file.blob?.size || 0,
    };
    return deliver(newItem({ text: caption, media, blob: file.blob }), false);
  }

  async function deliver(start, retry) {
    if (sendingRef.current || gone || !connected || !onOutgoing) return;
    let item = { ...start, state: "sending" };
    sendingRef.current = true;
    setSending(true);
    const id = chatId;
    onOutgoing(id, item, retry ? start.clientId : null);
    if (!retry && !item.media) onDraftChange(id, "");
    stickRef.current = true;
    const timeout = (ms) => (typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(ms) : undefined);
    let uploading = false;
    try {
      // O arquivo sobe primeiro (fica guardado no servidor ate sair).
      if (item.media && !item.uploadId) {
        uploading = true;
        const params = new URLSearchParams({
          as: item.media.sendAs,
          name: item.media.fileName || "",
          type: item.media.mime || "",
        });
        const up = await apiUpload("/api/whatsapp/uploads?" + params.toString(), item.blob, {
          signal: timeout(UPLOAD_WAIT_MS),
        });
        uploading = false;
        if (!up?.uploadId) throw new Error("Não foi possível enviar o arquivo. Tente de novo.");
        item = {
          ...item,
          uploadId: up.uploadId,
          media: { ...item.media, seconds: up.seconds || item.media.seconds },
        };
        onOutgoing(id, item, item.clientId);
      }
      const result = await api("/api/whatsapp/chats/" + id + "/messages", {
        method: "POST",
        body: {
          text: item.text,
          clientId: item.clientId,
          ...(item.chargeLoanId ? { chargeLoanId: item.chargeLoanId } : {}),
          ...(item.media
            ? {
                media: {
                  uploadId: item.uploadId,
                  thumb: item.media.thumb || undefined,
                  width: item.media.width || undefined,
                  height: item.media.height || undefined,
                  seconds: item.media.seconds || undefined,
                  waveform: item.media.waveform || undefined,
                },
              }
            : {}),
        },
        // Sem resposta neste tempo: "sem confirmação" (pode ter saido).
        signal: timeout(item.media ? MEDIA_SEND_WAIT_MS : SEND_WAIT_MS),
      });
      // (Se a pessoa trocou de conversa no meio, esta tela ja foi desmontada: a
      // mensagem saiu mesmo assim, e o "Enviando…" sai SO da conversa que enviou.)
      setMessages((current) => mergeMessages(current, [result.message]));
      onOutgoing(id, null, item.clientId);
      if (result.chat) onChatChange?.(result.chat);
      if (result.loan) onChargeSent?.(result.loan);
      requestAnimationFrame(() => fieldRef.current?.focus());
    } catch (error) {
      const code = String(error.payload?.code || "");
      // (o arquivo nem chegou ao servidor: nada saiu)
      const unsure =
        !uploading &&
        (error.status === 0 ||
          code === "SEND_TIMEOUT" ||
          code === "SEND_UNCONFIRMED" ||
          Boolean(error.payload?.maybeSent) ||
          (error.status >= 500 && !code));
      // (false: a mensagem ja apareceu na conversa - saiu, nada a avisar)
      // (o proprio balao "Sem confirmação" explica; aviso so na repeticao cedo)
      if (unsure) {
        if (onOutgoing(id, { ...item, state: "unconfirmed" }, item.clientId) && code === "SEND_UNCONFIRMED") {
          notify(error.message, "error");
        }
      } else if (item.media) {
        // Arquivo que nao saiu: fica no fim da conversa com "Tentar de novo"
        // (o arquivo continua guardado) - a nao ser que ele ja tenha sumido.
        if (code === "UPLOAD_GONE" || !item.uploadId) onOutgoing(id, null, item.clientId);
        else onOutgoing(id, { ...item, state: "failed", error: error.message }, item.clientId);
        notify(error.message, "error");
      } else {
        // Nao saiu: o texto volta para o campo (antes do que ja foi escrito
        // depois, se for o caso).
        if (onOutgoing(id, null, item.clientId)) {
          onDraftChange(id, (current) => (current.trim() ? item.text + "\n" + current : item.text));
        }
        notify(error.message, "error");
        // Uma conversa por vez: outra conversa pegou a vez antes (a tela ainda
        // nao sabia). Busca a situacao agora para travar o campo.
        if (code.startsWith("FLOOR")) window.dispatchEvent(new Event(WHATSAPP_REFRESH_EVENT));
      }
      // Cobranca que nao valeu (ou que ficou sem resposta): a pagina atualiza o
      // emprestimo e tira o texto pronto do campo.
      if (error.payload?.loan) onChargeRefused?.(error.message, error.payload.loan, id);
      else if (error.status === 409 && item.chargeLoanId && !unsure) {
        onChargeRefused?.(error.message, null, id);
      }
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }

  // Se a mensagem ja apareceu na conversa (o WhatsApp avisa das enviadas, as
  // vezes antes da resposta do envio), ela saiu: o "Enviando…"/"Sem
  // confirmação" some sozinho (e nunca aparece junto com ela).
  const outgoingId = outgoing?.clientId || "";
  const unconfirmed = outgoing?.state === "unconfirmed";
  const failed = outgoing?.state === "failed";
  const outgoingArrived = Boolean(
    outgoing &&
      !failed &&
      messages?.some(
        (message) =>
          message.fromMe &&
          !message.deleted &&
          new Date(message.at).getTime() >
            (outgoing.afterAt ? new Date(outgoing.afterAt).getTime() : 0) &&
          // (arquivo: o mesmo tipo e a mesma legenda; texto: o mesmo texto)
          (outgoing.media
            ? message.kind === outgoing.media.sendAs &&
              (outgoing.text ? String(message.text || "").endsWith(outgoing.text) : !message.text)
            : String(message.text || "").endsWith(outgoing.text)),
      ),
  );
  useEffect(() => {
    if (outgoingArrived) onOutgoing?.(chatId, null, outgoingId);
  }, [outgoingArrived, outgoingId, chatId, onOutgoing]);

  // A mensagem entrou como "Enviando…": a conversa desce ate ela.
  const outgoingRef = useRef(null);
  useLayoutEffect(() => {
    if (!outgoingId || !stickRef.current) return;
    const scroller = scrollerRef.current;
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
  }, [outgoingId, unconfirmed]);

  // A area das mensagens encolheu (entrou a faixa "Conversa em andamento", o
  // aviso de espera, o teclado do celular): quem estava no fim continua no
  // fim - senao o fim da ultima mensagem (e os botoes do "Sem confirmação")
  // ficava escondido embaixo.
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || typeof ResizeObserver === "undefined") return undefined;
    let height = scroller.clientHeight;
    const observer = new ResizeObserver(() => {
      const next = scroller.clientHeight;
      if (next < height && stickRef.current) scroller.scrollTop = scroller.scrollHeight;
      height = next;
    });
    observer.observe(scroller);
    return () => observer.disconnect();
  }, [loaded]);

  function discardOutgoing() {
    if (!outgoing || sendingRef.current) return;
    onOutgoing?.(chatId, null, outgoing.clientId);
    requestAnimationFrame(() => fieldRef.current?.focus());
  }

  // ---------- reagir ----------
  // Por que nao da para reagir agora ('' = da).
  const reactBlocked = gone
    ? "Esta conversa saiu do painel."
    : !connected
      ? waking
        ? "Conectando o WhatsApp… tente em instantes."
        : "O WhatsApp da biblioteca não está conectado agora."
      : floorLocked
        ? "Outra conversa em andamento: por segurança, uma conversa por vez."
        : "";

  async function react(emoji) {
    const target = reactMenu?.message;
    setReactMenu(null);
    if (!target || reacting || reactBlocked) return;
    const before = target.reactions || { me: "", meBy: "", them: "" };
    if ((before.me || "") === emoji) return;
    setReacting(true);
    // Na tela na hora; volta atras se o WhatsApp recusar.
    updateMessage({ ...target, reactions: { ...before, me: emoji, meBy: "" } });
    try {
      const data = await api("/api/whatsapp/messages/" + target._id + "/reaction", {
        method: "POST",
        body: { emoji },
      });
      if (data?.message) updateMessage(data.message);
    } catch (error) {
      updateMessage({ ...target, reactions: before });
      notify(error.message, "error");
      if (String(error.payload?.code || "").startsWith("FLOOR")) {
        window.dispatchEvent(new Event(WHATSAPP_REFRESH_EVENT));
      }
    } finally {
      setReacting(false);
    }
  }

  async function copyMessage() {
    const target = reactMenu?.message;
    closeReactMenu(true);
    if (!target) return;
    const ok = await copyText(plainText(target));
    notify(ok ? "Texto copiado." : "Não foi possível copiar.", ok ? "success" : "error");
  }

  // ---------- anexar e gravar ----------
  const [prepared, setPrepared] = useState(null);
  const [preparing, setPreparing] = useState(false);
  const [attachOpen, setAttachOpen] = useState(false);
  const [recording, setRecording] = useState(false);
  // (o campo volta depois da gravacao: mede de novo, com o rascunho que ficou)
  useLayoutEffect(fitField, [recording, fitField]);
  const photoInputRef = useRef(null);
  const cameraInputRef = useRef(null);
  const docInputRef = useRef(null);
  const attachRef = useRef(null);
  const canWrite = connected && !gone && !floorLocked && !busyOut;
  const touch = typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches;

  // Por que nao da para ENVIAR agora ('' = da). A gravacao e a previa do
  // arquivo NAO somem por isso (a conexao pode voltar em segundos, a outra
  // conversa pode terminar): o Enviar espera, com o motivo escrito.
  const sendBlocked = !connected
    ? waking
      ? "Conectando o WhatsApp… em instantes dá para enviar."
      : "O WhatsApp da biblioteca não está conectado agora."
    : floorLocked
      ? "Outra conversa em andamento: por segurança, uma conversa por vez."
      : busyOut
        ? "Aguarde a mensagem anterior ser enviada."
        : "";

  // A conversa saiu do painel no meio da gravacao: a gravacao para (avisa).
  useEffect(() => {
    if (recording && gone) {
      setRecording(false);
      notify("A gravação parou: esta conversa saiu do painel.", "error");
    }
  }, [recording, gone, notify]);

  useEffect(() => {
    if (!attachOpen) return undefined;
    function onDown(event) {
      if (!attachRef.current?.contains(event.target)) setAttachOpen(false);
    }
    function onKey(event) {
      if (event.key === "Escape") setAttachOpen(false);
    }
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [attachOpen]);

  async function onPicked(event, kind) {
    const file = event.target.files?.[0];
    event.target.value = "";
    setAttachOpen(false);
    if (!file || preparing) return;
    setPreparing(true);
    try {
      let ready;
      if (kind === "document") ready = prepareDocument(file);
      else if (file.type.startsWith("video/")) ready = await prepareVideo(file);
      else if (file.type.startsWith("image/") || kind === "camera") ready = await prepareImage(file);
      else ready = prepareDocument(file);
      if (mountedRef.current) setPrepared(ready);
      else if (ready.previewUrl) URL.revokeObjectURL(ready.previewUrl);
    } catch (error) {
      notify(error instanceof PrepareError ? error.message : "Não foi possível abrir esse arquivo.", "error");
    } finally {
      if (mountedRef.current) setPreparing(false);
    }
  }

  function cancelPrepared() {
    if (prepared?.previewUrl) URL.revokeObjectURL(prepared.previewUrl);
    setPrepared(null);
    requestAnimationFrame(() => fieldRef.current?.focus());
  }

  function sendPrepared(caption) {
    const file = prepared;
    if (!file) return;
    // Nao da para enviar agora: a previa (e a legenda) fica aberta.
    if (sendBlocked || gone || sendingRef.current) {
      notify(sendBlocked || "Não dá para enviar agora.", "error");
      return;
    }
    setPrepared(null);
    sendFile(file, caption);
  }

  function presence(state) {
    api("/api/whatsapp/chats/" + chatId + "/presence", { method: "POST", body: { state } }).catch(() => {});
  }

// (do robo, desligado em 12/11/2026)
//   // Quem atende: "human" (o administrador assume) ou "bot" (devolve ao robo).
//   async function setAttendance(mode) {
//     if (switching) return;
//     setSwitching(true);
//     const id = chatId;
//     try {
//       const result = await api("/api/whatsapp/chats/" + id + "/attendance", {
//         method: "POST",
//         body: { mode },
//       });
//       onChatChange?.(result.chat);
//       notify(
//         mode === "bot"
//           ? "O atendimento automático voltou a responder nesta conversa."
//           : "Atendimento assumido: o robô não responde nesta conversa.",
//         "success",
//       );
//     } catch (error) {
//       notify(error.message, "error");
//     } finally {
//       setSwitching(false);
//     }
//   }

  function onKeyDown(event) {
    // No computador, Enter envia e Shift+Enter quebra a linha. No celular o
    // Enter sempre quebra a linha (o botao envia).
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing &&
      window.matchMedia("(pointer: fine)").matches
    ) {
      event.preventDefault();
      send();
    }
  }

  const name = chat?.person?.fullName || chat?.pushName || "";
  const phone = chat?.phone ? formatStoredPhone(chat.phone) : "";
  const title = name || phone || "Número oculto";
  // Foto do cadastro; sem ela, a do perfil do WhatsApp.
  const photo = useChatAvatar(chat);
  // const attendance = chat?.attendance || null; // (robo desligado)

  // Mensagens temporarias: o que ja venceu sai da tela (a limpeza do servidor
  // passa de meia em meia hora).
  const days = chat?.disappearDays > 0 ? chat.disappearDays : 0;
  const now = new Date(clock);
  const shown =
    messages && days
      ? messages.filter((message) => {
          const end = disappearAt(message.at, days);
          return !end || end > now;
        })
      : messages;
  const daysText = days === 1 ? "1 dia" : days + " dias";
  const expiresAt = days && chat?.expiresAt && !gone ? chat.expiresAt : null;
  const expiresLabel = expiresAt ? disappearLabel(expiresAt, now, { clock: true }) : "";

  let lastDay = "";
  return (
    <section className="chat" aria-label={"Conversa com " + title} ref={sectionRef} tabIndex={-1}>
      <header className="chathead">
        <button type="button" className="icon-button chathead__back" onClick={onBack}>
          <IconChevronLeft width={20} height={20} />
          <span className="sr-only">Voltar</span>
        </button>
        <Avatar src={photo} name={title} size={40} decorative />
        <div className="chathead__who">
          <strong>{title}</strong>
          <small>
            {name && phone ? <span className="nowrap">{phone}</span> : null}
            {chat?.person?.code ? " · cadastro #" + chat.person.code : chat ? " · fora do cadastro" : ""}
            {chat?.shared ? " · número de mais " + chat.shared + " pessoa(s)" : ""}
            {chat?.autoOff ? " · sem aviso automático" : ""}
          </small>
          {/* Celular estreito: o prazo vem numa linha propria (a pilula ao lado some). */}
          {expiresLabel ? (
            <small className="chathead__timer-inline">
              <IconTimer width={12} height={12} aria-hidden="true" />
              Some {expiresLabel}
              <span className="sr-only">, se ninguém mais escrever</span>
            </small>
          ) : null}
        </div>
        {expiresLabel ? (
          <span
            className="chathead__timer"
            title={
              "Se ninguém mais escrever, esta conversa some do painel " +
              expiresLabel +
              ". Cada mensagem some " +
              daysText +
              " depois de enviada, como no WhatsApp da biblioteca."
            }
          >
            <IconTimer width={15} height={15} aria-hidden="true" />
            <span>Some {expiresLabel}</span>
            <span className="sr-only">, se ninguém mais escrever</span>
          </span>
        ) : null}
        {!gone ? (
          <button
            type="button"
            className="icon-button chathead__delete"
            onClick={() => onAskDelete?.()}
            // (no meio de um envio, espera ele terminar)
            disabled={sending}
            title="Apagar conversa do painel"
          >
            <IconTrash width={19} height={19} aria-hidden="true" />
            <span className="sr-only">Apagar conversa do painel</span>
          </button>
        ) : null}
      </header>

      <div className="chat__viewport">
      <div
        className="chat__scroller"
        ref={scrollerRef}
        onScroll={onScroll}
        tabIndex={0}
        aria-label="Histórico da conversa (use as setas para rolar)"
      >
        {gone ? (
          <div className="chat__state" role="status">
            <p>Esta conversa saiu do painel.</p>
            <p className="muted">
              Foi apagada por um administrador ou as mensagens sumiram pelo tempo. Se a pessoa
              escrever de novo, ela volta para a lista.
            </p>
            <button type="button" className="btn btn--ghost btn--sm" onClick={onBack}>
              Voltar às conversas
            </button>
          </div>
        ) : null}

        {!loaded && !loadError && !gone ? (
          <p className="muted chat__state" role="status">
            Carregando a conversa
            <span className="loadingdots" aria-hidden="true">
              <span>.</span>
              <span>.</span>
              <span>.</span>
            </span>
          </p>
        ) : null}

        {loadError ? (
          <div className="chat__state" role="alert">
            <p>{loadError}</p>
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => setReloadKey((n) => n + 1)}
            >
              Tentar de novo
            </button>
          </div>
        ) : null}

        {loaded && !gone && hasMore ? (
          <button
            type="button"
            className="btn btn--ghost btn--sm chat__older"
            onClick={loadOlder}
            disabled={loadingOlder}
          >
            {loadingOlder ? "Carregando…" : "Ver mensagens anteriores"}
          </button>
        ) : null}

        {loaded && !gone && !hasMore && days ? (
          <p className="chat__notice">
            <IconTimer width={15} height={15} aria-hidden="true" />
            <span>
              Mensagens temporárias: cada mensagem some deste painel {daysText} depois de
              enviada, como no WhatsApp da biblioteca.
            </span>
          </p>
        ) : null}

        {loaded && !gone && shown.length === 0 ? (
          <p className="muted chat__state">
            {messages.length
              ? "As mensagens desta conversa já sumiram (mensagens temporárias)."
              : "Ainda não há mensagens nesta conversa. Escreva abaixo para começar."}
          </p>
        ) : null}

        {loaded && !gone && shown.length ? (
          <ol className="chat__list" role="log" aria-live="polite" aria-label="Mensagens">
            {shown.map((message) => {
              const key = dayKey(message.at);
              const showDay = key !== lastDay;
              lastDay = key;
              const end = showDay && days ? disappearAt(message.at, days) : null;
              return (
                <li key={message._id} className="chat__item">
                  {showDay ? (
                    <div className="chat__day">
                      <span>
                        {dayLabel(message.at, now)}
                        {end ? (
                          <span className="chat__dayend"> · some {disappearLabel(end, now)}</span>
                        ) : null}
                      </span>
                    </div>
                  ) : null}
                  <Message
                    message={message}
                    onApprove={approve}
                    approving={approving}
                    onUpdate={updateMessage}
                    onMenu={openReactMenu}
                    menuOpen={reactMenu?.message?._id === message._id}
                    canReact={!gone}
                    who={name ? name.split(/\s+/)[0] : ""}
                    contactName={name}
                    notify={notify}
                  />
                </li>
              );
            })}
          </ol>
        ) : null}

        {/* A mensagem que esta saindo (ou que ficou sem confirmacao). */}
        {loaded && !gone && outgoing && !outgoingArrived ? (
          <div className="msg msg--me msg--outgoing" ref={outgoingRef}>
            <div
              className={
                "msg__bubble" +
                (unconfirmed || failed ? " msg__bubble--unsure" : "") +
                (outgoing.media && ["image", "video"].includes(outgoing.media.sendAs) ? " msg__bubble--media" : "")
              }
            >
              {outgoing.media ? <OutgoingMedia media={outgoing.media} /> : null}
              {outgoing.text ? <span className="msg__text">{outgoing.text}</span> : null}
              {failed ? (
                <span className="msg__unsure" role="alert">
                  Não foi enviada{outgoing.error ? ": " + outgoing.error : "."}
                  <span className="msg__unsureactions">
                    <button
                      type="button"
                      className="linkish"
                      onClick={() => send(outgoing)}
                      disabled={sending || !connected || floorLocked}
                    >
                      Tentar de novo
                    </button>
                    <button type="button" className="linkish" onClick={discardOutgoing} disabled={sending}>
                      Descartar
                    </button>
                  </span>
                </span>
              ) : unconfirmed ? (
                <span className="msg__unsure" role="status">
                  Sem confirmação do WhatsApp. Confira se chegou antes de enviar de novo.
                  <span className="msg__unsureactions">
                    <button
                      type="button"
                      className="linkish"
                      onClick={() => send(outgoing)}
                      disabled={sending || !connected}
                    >
                      Tentar de novo
                    </button>
                    <button type="button" className="linkish" onClick={discardOutgoing} disabled={sending}>
                      Descartar
                    </button>
                  </span>
                </span>
              ) : (
                <span className="msg__meta" role="status">
                  Enviando…
                  <IconTimer width={12} height={12} aria-hidden="true" />
                </span>
              )}
            </div>
          </div>
        ) : null}
      </div>

      {newBelow > 0 ? (
        <button type="button" className="chat__newbelow" onClick={goToEnd}>
          {newBelow === 1 ? "1 mensagem nova" : newBelow + " mensagens novas"} ↓
        </button>
      ) : null}
      </div>

      <form
        className="composer"
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
      >
        {/* (do robo, desligado em 12/11/2026: a barra "Atendimento automático ativo" / "Assumir atendimento")
        {attendance ? (
          <div
            className={
              "attbar" +
              (attendance.waiting || attendance.muted
                ? " attbar--waiting"
                : attendance.mode === "human"
                  ? " attbar--human"
                  : "")
            }
            role="status"
          >
            <span className="attbar__text">
              {attendance.waiting && attendance.reason === "request" ? (
                <>
                  <strong>Pedido de empréstimo aguardando um administrador</strong>
                  <span>O robô está pausado. A solicitação se aprova no botão da mensagem; combine a retirada respondendo por aqui.</span>
                </>
              ) : attendance.waiting ? (
                <>
                  <strong>Pediu para falar com um administrador</strong>
                  <span>O robô está pausado. Responda por aqui.</span>
                </>
              ) : attendance.mode === "human" ? (
                <>
                  <strong>Atendimento por administrador</strong>
                  <span>O robô está pausado nesta conversa.</span>
                </>
              ) : attendance.muted ? (
                <>
                  <strong>Atendimento automático silenciado</strong>
                  <span>Muitas mensagens seguidas nesta conversa. Responda por aqui ou devolva ao robô.</span>
                </>
              ) : (
                <>
                  <strong>Atendimento automático ativo</strong>
                  <span>O robô responde com o menu. Ao responder por aqui, ele pausa.</span>
                </>
              )}
            </span>
            <button
              type="button"
              className="linkish attbar__action"
              onClick={() =>
                setAttendance(attendance.mode === "human" || attendance.muted ? "bot" : "human")
              }
              disabled={switching}
            >
              {attendance.mode === "human" || attendance.muted
                ? "Devolver ao atendimento automático"
                : "Assumir atendimento"}
            </button>
          </div>
        ) : null} */}

        {charge ? (
          <div
            className={"chargebar chargebar--" + charge.mode}
            role={charge.mode === "blocked" ? "status" : "region"}
            aria-label="Cobrança de atraso"
          >
            <div className="chargebar__text">
              <strong>{charge.title}</strong>
              {charge.detail ? <span>{charge.detail}</span> : null}
            </div>
            {charge.actions?.length ? (
              <div className="chargebar__actions">
                {charge.actions.map((action) => (
                  <button
                    key={action.label}
                    type="button"
                    className="linkish"
                    onClick={action.onClick}
                    disabled={sending}
                  >
                    {action.label}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* UMA CONVERSA POR VEZ (floor.js) */}
        {floorMine ? (
          <div className="chargebar chargebar--blocked floorbar" role="region" aria-label="Conversa em andamento">
            <div className="chargebar__text">
              <strong>Conversa em andamento</strong>
              <span>
                Por segurança, uma conversa por vez. Encerre ao terminar (sem mensagens, encerra
                sozinha {floorEndsLeft > 0 ? "em " + clockText(floorEndsLeft) : "em instantes"}).
              </span>
            </div>
            <div className="chargebar__actions">
              <button type="button" className="linkish" onClick={endConversation} disabled={ending || sending}>
                {ending ? "Encerrando…" : "Encerrar conversa"}
              </button>
            </div>
          </div>
        ) : floorLocked ? (
          <div className="chargebar chargebar--blocked floorbar" role="status" aria-label="Uma conversa por vez">
            <div className="chargebar__text">
              {floorBusy ? (
                <>
                  <strong>
                    {"Conversando agora com " + (floor.chatName || "outra pessoa")}
                    {floor.byName ? " (" + (/^(Aviso|Celular)/.test(floor.byName) ? floor.byName : firstName(floor.byName)) + ")" : ""}
                  </strong>
                  <span>
                    Por segurança, uma conversa por vez. Encerre aquela para escrever aqui
                    {floorEndsLeft > 0 ? " (encerra sozinha em " + clockText(floorEndsLeft) + ")" : ""}.
                  </span>
                </>
              ) : (
                <>
                  <strong>{"Próxima conversa liberada em " + clockText(floorLeft)}</strong>
                  <span>Intervalo de segurança entre conversas.</span>
                </>
              )}
            </div>
            {floorBusy ? (
              <div className="chargebar__actions">
                <Link className="linkish" to={"/conversas/" + floor.chatId}>
                  Ir para aquela conversa
                </Link>
              </div>
            ) : null}
          </div>
        ) : null}

        {!connected ? (
          <p className="composer__off" role="status">
            {waking
              ? "Conectando o WhatsApp da biblioteca… em instantes dá para enviar."
              : "O WhatsApp da biblioteca não está conectado agora: não dá para enviar."}
          </p>
        ) : null}

        {recording ? (
          <VoiceRecorder
            blocked={sendBlocked}
            onSend={(voice) => {
              // (o Enviar do gravador ja fica travado com sendBlocked; isto e a
              // rede de seguranca: o audio continua no gravador)
              if (sendBlocked || sendingRef.current) {
                notify(sendBlocked || "Não dá para enviar agora.", "error");
                return false;
              }
              setRecording(false);
              sendFile({
                sendAs: "audio",
                blob: voice.blob,
                mime: voice.blob.type,
                seconds: voice.seconds,
                waveform: voice.waveform,
              });
            }}
            onCancel={() => {
              setRecording(false);
              requestAnimationFrame(() => fieldRef.current?.focus());
            }}
            onPresence={presence}
            onError={(text) => notify(text, "error")}
          />
        ) : (
        <div className="composer__row">
          <div className="composer__attach" ref={attachRef}>
            <button
              type="button"
              className="icon-button composer__clip"
              onClick={() => setAttachOpen((open) => !open)}
              disabled={!canWrite || preparing}
              aria-haspopup="menu"
              aria-expanded={attachOpen}
              title="Anexar"
            >
              {preparing ? (
                <span className="wamedia__spin wamedia__spin--sm" aria-hidden="true" />
              ) : (
                <IconPaperclip width={21} height={21} aria-hidden="true" />
              )}
              <span className="sr-only">Anexar foto, vídeo ou documento</span>
            </button>
            {attachOpen ? (
              <div className="attachmenu" role="menu" aria-label="Anexar">
                <button type="button" role="menuitem" className="attachmenu__item" onClick={() => photoInputRef.current?.click()}>
                  <span className="attachmenu__icon attachmenu__icon--photo" aria-hidden="true">
                    <IconImage width={19} height={19} />
                  </span>
                  Foto ou vídeo
                </button>
                {touch ? (
                  <button type="button" role="menuitem" className="attachmenu__item" onClick={() => cameraInputRef.current?.click()}>
                    <span className="attachmenu__icon attachmenu__icon--camera" aria-hidden="true">
                      <IconCamera width={19} height={19} />
                    </span>
                    Câmera
                  </button>
                ) : null}
                <button type="button" role="menuitem" className="attachmenu__item" onClick={() => docInputRef.current?.click()}>
                  <span className="attachmenu__icon attachmenu__icon--doc" aria-hidden="true">
                    <IconFile width={19} height={19} />
                  </span>
                  Documento
                </button>
              </div>
            ) : null}
            <input ref={photoInputRef} type="file" accept="image/*,video/mp4" hidden onChange={(event) => onPicked(event, "photo")} />
            <input ref={cameraInputRef} type="file" accept="image/*" capture="environment" hidden onChange={(event) => onPicked(event, "camera")} />
            <input ref={docInputRef} type="file" hidden onChange={(event) => onPicked(event, "document")} />
          </div>
          <textarea
            ref={fieldRef}
            className="composer__field"
            rows={1}
            maxLength={MAX_TEXT}
            value={draft}
            onChange={(event) => onDraftChange(chatId, event.target.value)}
            onKeyDown={onKeyDown}
            // "readOnly" e nao "disabled": um campo desligado perde o foco do
            // teclado quando o WhatsApp reconecta e ele volta a ligar.
            // (Durante um envio da para ir escrevendo a proxima: o que trava e
            // o botao Enviar.)
            readOnly={!connected || gone || floorLocked}
            aria-disabled={!connected || floorLocked}
            placeholder={
              !connected
                ? waking
                  ? "Conectando…"
                  : "WhatsApp desconectado"
                : floorBusy
                  ? "Outra conversa em andamento"
                  : floorWait
                    ? "Aguarde " + clockText(floorLeft)
                    : "Escreva uma mensagem"
            }
            aria-label={"Mensagem para " + title}
            enterKeyHint="enter"
          />
          {/* Campo vazio: o microfone (como no WhatsApp); com texto, enviar. */}
          {!draft.trim() && canRecord() ? (
            <button
              type="button"
              className="btn btn--whatsapp composer__send"
              onClick={() => setRecording(true)}
              disabled={!canWrite}
              title="Gravar mensagem de voz"
            >
              <IconMic width={20} height={20} aria-hidden="true" />
              <span className="sr-only">Gravar mensagem de voz</span>
            </button>
          ) : (
            <button
              type="submit"
              className="btn btn--whatsapp composer__send"
              disabled={!draft.trim() || !connected || busyOut || gone || floorLocked}
            >
              <IconSend width={19} height={19} aria-hidden="true" />
              <span className="sr-only">{sending ? "Enviando" : "Enviar"}</span>
            </button>
          )}
        </div>
        )}
        {/* (sem confirmacao, o proprio balao explica) */}
        {busyOut && !unconfirmed && draft.trim() ? (
          <small className="composer__wait" role="status">
            Aguarde a mensagem anterior ser enviada.
          </small>
        ) : null}
        {draft.length > MAX_TEXT - 500 ? (
          <small className="composer__count" aria-live="polite">
            {draft.length} / {MAX_TEXT}
          </small>
        ) : null}
      </form>

      <ReactionMenu
        menu={reactMenu}
        mine={reactMenu?.message?.reactions?.me || ""}
        blocked={reactBlocked}
        busy={reacting}
        onReact={react}
        onCopy={copyMessage}
        onClose={closeReactMenu}
      />

      <AttachPreview prepared={prepared} who={title} onSend={sendPrepared} onCancel={cancelPrepared} />

      {/* "Aprovar solicitação" de uma mensagem: o mesmo registro do link.
          (No corpo da pagina: dentro da conversa ficaria preso a rolagem e
          as camadas dela.) */}
      {approveLink
        ? createPortal(
            <RegisterRequestModal
              open
              link={approveLink}
              onClose={() => setApproveLink(null)}
              onSaved={(saved) => {
                markRequest(approveLink.token, "registered", saved.personName || "");
                setApproveLink(null);
              }}
            />,
            document.body,
          )
        : null}
    </section>
  );
}
