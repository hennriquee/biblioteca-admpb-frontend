import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api } from "../api/client.js";
import Avatar from "../components/Avatar.jsx";
import ChatRowMenu from "../components/ChatRowMenu.jsx";
// (do robo, desligado em 12/11/2026: o arquivo esta todo comentado)
// import BotAnswersModal from "../components/BotAnswersModal.jsx";
import ChatThread from "../components/ChatThread.jsx";
import Confirm from "../components/Confirm.jsx";
import Modal from "../components/Modal.jsx";
import PersonPicker from "../components/PersonPicker.jsx";
import WhatsappConnect from "../components/WhatsappConnect.jsx";
import { useToast } from "../components/Toast.jsx";
import { IconChat, IconPlus, IconSearch } from "../components/Icons.jsx";
import { useWhatsappStatus, WHATSAPP_REFRESH_EVENT } from "../hooks/useWhatsappStatus.js";
import { listTime } from "../utils/chatTime.js";
import { formatBookTitle } from "../utils/bookTitle.js";
import { formatDate, loanProgress } from "../utils/dates.js";
import { useRefresh } from "../utils/refresh.js";
import { copyText } from "../utils/clipboard.js";
import { useChatAvatar } from "../utils/waMedia.js";
import {
  canCharge,
  chargeBlockReason,
  formatStoredPhone,
  nextChargeAt,
  samePhone,
} from "../utils/whatsapp.js";

/**
 * CONVERSAS: o WhatsApp da biblioteca dentro do painel. E aqui que abre o
 * "Cobrar" dos emprestimos atrasados (/conversas?cobrar=<id>): SO abre a
 * conversa da pessoa, com o campo VAZIO (nenhuma mensagem pronta, nada sai
 * sozinho). A primeira mensagem que o administrador escrever ali fica
 * registrada como a cobranca, no nome dele (regra de uma a cada 30 dias,
 * conferida no servidor; so conta se a mensagem sair). "Não registrar" tira
 * isso e a conversa segue normal.
 *
 * Enquanto esta tela esta aberta (e visivel), o WhatsApp fica conectado no
 * servidor; fora dela, a conexao fecha sozinha (sob demanda: ver
 * backend/src/services/whatsapp/service.js).
 *
 * No celular a tela mostra a lista OU a conversa; no computador, as duas lado
 * a lado.
 */

const LIST_POLL_MS = 6000;

function chatTitle(chat) {
  return (
    chat.person?.fullName ||
    chat.pushName ||
    (chat.phone ? formatStoredPhone(chat.phone) : "") ||
    "Número oculto"
  );
}

// Segurar a conversa por este tempo (celular) abre o menu dela.
const LONG_PRESS_MS = 500;

function ChatRow({ chat, active, menuOpen, onMenu }) {
  const title = chatTitle(chat);
  const unread = chat.unread || 0;
  // Foto do cadastro; sem ela, a do perfil do WhatsApp (quando a pessoa mostra).
  const photo = useChatAvatar(chat);
  // Toque segurado: { x, y, timer }. suppress: o toque que abriu o menu nao
  // abre a conversa ao soltar o dedo.
  const press = useRef(null);
  const suppress = useRef(false);

  function cancelPress() {
    if (press.current) clearTimeout(press.current.timer);
    press.current = null;
  }
  useEffect(() => cancelPress, []);

  function onPointerDown(event) {
    suppress.current = false;
    cancelPress();
    // Mouse usa o botao direito (onContextMenu); aqui so dedo e caneta.
    if (event.pointerType === "mouse") return;
    const x = event.clientX;
    const y = event.clientY;
    const target = event.currentTarget;
    press.current = {
      x,
      y,
      timer: setTimeout(() => {
        press.current = null;
        suppress.current = true;
        navigator.vibrate?.(12);
        onMenu(chat, { x, y }, target);
      }, LONG_PRESS_MS),
    };
  }

  function onPointerMove(event) {
    // Arrastou (rolando a lista): nao e "segurar".
    if (press.current && Math.hypot(event.clientX - press.current.x, event.clientY - press.current.y) > 10) {
      cancelPress();
    }
  }

  function onContextMenu(event) {
    // Nunca o menu do navegador. No Android o "segurar" tambem chega aqui.
    event.preventDefault();
    const touch = Boolean(press.current) || suppress.current;
    cancelPress();
    if (menuOpen) return;
    const rect = event.currentTarget.getBoundingClientRect();
    // Pela tecla de menu (sem ponteiro) abre embaixo do nome.
    const fromKeyboard = event.clientX === 0 && event.clientY === 0;
    if (touch) suppress.current = true;
    onMenu(
      chat,
      fromKeyboard ? { x: rect.left + 60, y: rect.top + rect.height / 2 } : { x: event.clientX, y: event.clientY },
      event.currentTarget,
    );
  }


  // (sem os asteriscos do *negrito* do WhatsApp. O nome de quem enviou pelo
  // painel o servidor ja tira da previa: ver saveMessage, "preview".)
  const preview = chat.lastMessageText
    ? (chat.lastMessageFromMe ? "Você: " : "") +
      chat.lastMessageText.replace(/\*([^\s*](?:[^*\n]*[^\s*])?)\*/g, "$1")
    : "";
  return (
    <li>
      <Link
        to={"/conversas/" + chat._id}
        data-chat-id={chat._id}
        className={
          "chatrow" +
          (active ? " is-active" : "") +
          (unread ? " is-unread" : "") +
          (menuOpen ? " is-menu" : "")
        }
        aria-current={active ? "page" : undefined}
        aria-describedby="chatrow-menu-hint"
        // Sem o menu do navegador e sem selecionar texto ao segurar.
        draggable={false}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={cancelPress}
        onPointerCancel={cancelPress}
        onPointerLeave={cancelPress}
        onContextMenu={onContextMenu}
        onClick={(event) => {
          if (suppress.current) {
            event.preventDefault();
            suppress.current = false;
          }
        }}
      >
        <Avatar src={photo} name={title} size={46} decorative />
        <span className="chatrow__body">
          <span className="chatrow__top">
            <strong>{title}</strong>
            <time dateTime={chat.lastMessageAt || undefined}>
              {chat.lastMessageAt ? listTime(chat.lastMessageAt) : ""}
            </time>
          </span>
          <span className="chatrow__bottom">
            <span className="chatrow__preview">{preview || "Sem mensagens"}</span>
            {/* (do robo, desligado em 12/11/2026: "Pedido de empréstimo",
                "Aguardando administrador" e "Robô silenciado")
            {chat.attendance?.waiting ? (
              <span className="chatrow__waiting">
                {chat.attendance.reason === "request" ? "Pedido de empréstimo" : "Aguardando administrador"}
              </span>
            ) : chat.attendance?.muted ? (
              <span className="chatrow__waiting">Robô silenciado</span>
            ) : null} */}
            {unread ? (
              <span className="chatrow__badge">
                <span aria-hidden="true">{unread > 99 ? "99+" : unread}</span>
                <span className="sr-only">
                  {unread === 1 ? "1 mensagem não lida" : unread + " mensagens não lidas"}
                </span>
              </span>
            ) : null}
          </span>
        </span>
      </Link>
    </li>
  );
}

// "12/11 às 14:30" (fim da restrição do WhatsApp para iniciar conversas).
function restrictionEnd(until) {
  const date = new Date(until);
  if (Number.isNaN(date.getTime())) return "o fim da restrição";
  return (
    date.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" }) +
    " às " +
    date.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })
  );
}

export default function Conversations() {
  const { chatId } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { notify } = useToast();
  const { status, reload, setStatus } = useWhatsappStatus({ active: true });
  const connected = status?.state === "open";
  // Conectando (ou acordando a conexao sob demanda): "em instantes", nao "fora".
  const waking = ["sleeping", "connecting", "reconnecting", "standby"].includes(status?.state);
  // UMA CONVERSA POR VEZ: a situacao da vez, com a hora em que chegou (os
  // tempos do servidor sao relativos; a conversa conta a partir dai).
  const floor = useMemo(
    () => (status?.floor ? { ...status.floor, receivedAt: Date.now() } : null),
    [status],
  );
  const endFloor = useCallback(
    async (id) => {
      try {
        await api("/api/whatsapp/floor/end", { method: "POST", body: { chatId: id } });
        notify("Conversa encerrada.", "success");
      } catch (error) {
        notify(error.message, "error");
      } finally {
        reload();
      }
    },
    [notify, reload],
  );

  // ---------- lista ----------
  // null = carregando
  const [chats, setChats] = useState(null);
  const [listError, setListError] = useState("");
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [search, setSearch] = useState("");
  const [term, setTerm] = useState("");
  const listRequest = useRef(0);
  const chatsRef = useRef(null);
  chatsRef.current = chats;
  const hasMoreRef = useRef(false);
  hasMoreRef.current = hasMore;
  const termRef = useRef("");
  termRef.current = term;
  // Conversas apagadas por aqui: uma consulta que ja estava a caminho nao as
  // traz de volta. (Se a pessoa escrever de novo, a conversa nova tem outro id.)
  const deletedRef = useRef(new Set());
  const notDeleted = (list) => list.filter((c) => !deletedRef.current.has(c._id));

  useEffect(() => {
    const timer = setTimeout(() => setTerm(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);

  const loadList = useCallback(
    async ({ silent = false } = {}) => {
      const requestId = ++listRequest.current;
      try {
        const data = await api(
          "/api/whatsapp/chats?limit=60" + (term ? "&search=" + encodeURIComponent(term) : ""),
        );
        if (requestId !== listRequest.current) return;
        const current = chatsRef.current;
        const page = notDeleted(data.chats);
        if (silent && current) {
          // Atualizacao em segundo plano: renova a primeira pagina e MANTEM as
          // conversas mais antigas que "Carregar mais" ja trouxe (antes, a lista
          // encolhia sozinha para 100 a cada 6 s).
          // So fica o que e MAIS ANTIGO que a ultima da pagina nova (o que
          // "Carregar mais" trouxe). Conversa que saiu da primeira pagina por
          // ter sido apagada ou vencido (mensagens temporarias) sai da tela.
          const fresh = new Set(page.map((c) => c._id));
          const lastAt = page.length ? Date.parse(page[page.length - 1].lastMessageAt) : NaN;
          const nowMs = Date.now();
          const tail =
            data.hasMore && !Number.isNaN(lastAt)
              ? notDeleted(
                  current.filter(
                    (c) =>
                      !fresh.has(c._id) &&
                      c.lastMessageAt &&
                      Date.parse(c.lastMessageAt) <= lastAt &&
                      !(c.expiresAt && Date.parse(c.expiresAt) <= nowMs),
                  ),
                )
              : [];
          setChats([...page, ...tail]);
          setHasMore(tail.length ? hasMoreRef.current : data.hasMore);
        } else {
          setChats(page);
          setHasMore(data.hasMore);
        }
        setListError("");
      } catch (error) {
        if (requestId !== listRequest.current) return;
        // Atualizacao em segundo plano que falha: a lista continua na tela.
        if (!silent || chatsRef.current === null) setListError(error.message);
      }
    },
    [term],
  );

  useEffect(() => {
    setChats((current) => (term ? null : current));
    loadList();
  }, [loadList, term]);

  useEffect(() => {
    function tick() {
      if (document.visibilityState === "visible") loadList({ silent: true });
    }
    const timer = setInterval(tick, LIST_POLL_MS);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [loadList]);

  useRefresh(() => Promise.all([loadList({ silent: true }), reload()]));

  async function loadMore() {
    const last = chats?.[chats.length - 1];
    if (!last?.lastMessageAt || loadingMore) return;
    setLoadingMore(true);
    const startedTerm = term;
    try {
      const data = await api(
        "/api/whatsapp/chats?limit=60&before=" +
          encodeURIComponent(last.lastMessageAt) +
          (term ? "&search=" + encodeURIComponent(term) : ""),
      );
      // A busca mudou no meio: essa resposta e de outra lista.
      if (termRef.current !== startedTerm) return;
      setChats((current) => {
        const known = new Set((current || []).map((c) => c._id));
        return [...(current || []), ...notDeleted(data.chats).filter((c) => !known.has(c._id))];
      });
      setHasMore(data.hasMore);
    } catch (error) {
      notify(error.message, "error");
    } finally {
      setLoadingMore(false);
    }
  }

  // ---------- conversa aberta ----------
  const [fetchedChat, setFetchedChat] = useState(null);
  const [chatError, setChatError] = useState("");
  useEffect(() => {
    setFetchedChat(null);
    setChatError("");
    if (!chatId) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const data = await api("/api/whatsapp/chats/" + chatId);
        if (!cancelled) setFetchedChat(data.chat);
      } catch (error) {
        if (!cancelled) setChatError(error.status === 404 ? "Essa conversa não existe." : error.message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [chatId]);
  const selected = useMemo(
    () => chats?.find((c) => c._id === chatId) || (fetchedChat?._id === chatId ? fetchedChat : null),
    [chats, chatId, fetchedChat],
  );

  // Rascunhos: um por conversa, para nao perder o que foi escrito ao trocar.
  const draftsRef = useRef({});
  const [draft, setDraft] = useState("");
  useEffect(() => {
    setDraft(chatId ? draftsRef.current[chatId] ?? "" : "");
  }, [chatId]);
  const chatIdRef = useRef(chatId);
  chatIdRef.current = chatId;
  // O rascunho e guardado POR conversa: uma resposta atrasada (um envio lento
  // da conversa A) nao apaga o que ja esta sendo escrito na B.
  // (text pode ser uma funcao: recebe o rascunho atual DAQUELA conversa)
  const changeDraft = useCallback((id, text) => {
    if (!id) return;
    const next = typeof text === "function" ? text(draftsRef.current[id] ?? "") : text;
    draftsRef.current[id] = next;
    if (chatIdRef.current === id) setDraft(next);
  }, []);

  // ENVIO EM ANDAMENTO, um por conversa (ver send em ChatThread): a mensagem
  // que saiu do campo e ainda nao foi confirmada. Enquanto ela existe, a
  // conversa nao envia outra (nada de mensagem duplicada). Fica aqui, e nao na
  // conversa, para valer mesmo trocando de conversa no meio do envio.
  // onlyIf: so troca se o envio guardado ainda e aquele (clientId). Devolve
  // se trocou (false: ja tinha saido, por exemplo confirmado pelo eco).
  const [outbox, setOutbox] = useState({});
  const outboxRef = useRef({});
  const changeOutgoing = useCallback((id, item, onlyIf = null) => {
    if (!id) return false;
    const current = outboxRef.current;
    if (onlyIf && current[id]?.clientId !== onlyIf) return false;
    if (!item && !current[id]) return false;
    const next = { ...current };
    if (item) next[id] = item;
    else delete next[id];
    outboxRef.current = next;
    setOutbox(next);
    return true;
  }, []);

  // A conversa foi lida: zera a bolinha dela na lista e a total.
  const handleRead = useCallback(
    (id) => {
      setChats((current) =>
        current ? current.map((c) => (c._id === id ? { ...c, unread: 0 } : c)) : current,
      );
      setFetchedChat((current) => (current?._id === id ? { ...current, unread: 0 } : current));
      // O total de nao lidas vem do servidor: este aviso faz a tela e a bolinha
      // da aba (que tem a propria consulta) o buscarem agora.
      window.dispatchEvent(new Event(WHATSAPP_REFRESH_EVENT));
    },
    [],
  );

  // O servidor devolveu a conversa atualizada (ex.: quem atende agora).
  const handleChatChange = useCallback((updated) => {
    if (!updated?._id) return;
    setChats((current) =>
      current ? current.map((c) => (c._id === updated._id ? { ...c, ...updated } : c)) : current,
    );
    setFetchedChat((current) => (current?._id === updated._id ? { ...current, ...updated } : current));
  }, []);

  // ---------- menu da conversa (segurar / botao direito) e apagar ----------
  // menu = { chat, title, x, y }; menuRowRef = a linha que o abriu (o foco
  // volta para ela).
  const [menu, setMenu] = useState(null);
  const menuRowRef = useRef(null);
  const openMenu = useCallback((chat, point, row) => {
    menuRowRef.current = row;
    setMenu({ chat, title: chatTitle(chat), x: point.x, y: point.y });
  }, []);
  // A conversa do menu saiu da lista (outro administrador apagou, ou venceu):
  // o menu fecha junto.
  useEffect(() => {
    if (menu && chats && !chats.some((c) => c._id === menu.chat._id)) setMenu(null);
  }, [menu, chats]);
  function closeMenu(restoreFocus) {
    setMenu(null);
    if (restoreFocus) menuRowRef.current?.focus({ preventScroll: true });
  }

  // O aviso automatico do primeiro atraso: liga/desliga para esta pessoa.
  async function toggleAuto(chat) {
    setMenu(null);
    menuRowRef.current?.focus({ preventScroll: true });
    try {
      const data = await api("/api/whatsapp/chats/" + chat._id + "/auto-notices", {
        method: "POST",
        body: { on: Boolean(chat.autoOff) },
      });
      if (data?.chat) handleChatChange(data.chat);
      notify(
        data?.chat?.autoOff
          ? "Pronto: esta pessoa não recebe mais o aviso automático de atraso."
          : "Pronto: o aviso automático de atraso volta a valer para esta pessoa.",
        "success",
      );
    } catch (error) {
      notify(error.message, "error");
    }
  }

  async function copyLink(chat) {
    setMenu(null);
    menuRowRef.current?.focus({ preventScroll: true });
    // So abre para quem entrar como administrador (o painel pede o login e
    // volta para a conversa).
    const ok = await copyText(window.location.origin + "/conversas/" + chat._id);
    notify(
      ok
        ? "Link da conversa copiado. Só abre para quem entrar como administrador."
        : "Não foi possível copiar o link.",
      ok ? "success" : "error",
    );
  }

  // Conversa a apagar (a confirmacao esta aberta) e se o pedido esta em curso.
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const deletingRef = useRef(false);
  const listHeadingRef = useRef(null);
  // De onde veio o pedido de apagar (a linha da lista ou a lixeira), para o
  // foco voltar la se desistir.
  const deleteFromRef = useRef(null);

  function askDelete(chat, from) {
    setMenu(null);
    deleteFromRef.current = from || null;
    setDeleteTarget({ _id: chat._id, title: chatTitle(chat) });
  }

  function cancelDelete() {
    if (deletingRef.current) return;
    setDeleteTarget(null);
    const from = deleteFromRef.current;
    requestAnimationFrame(() => from?.isConnected && from.focus({ preventScroll: true }));
  }

  // A conversa saiu do painel: sai da lista e, se era a aberta, a tela volta
  // para a lista. O foco vai para o titulo "Conversas" (senao cairia no nada).
  const handleDeleted = useCallback(
    (id) => {
      deletedRef.current.add(id);
      delete draftsRef.current[id];
      changeOutgoing(id, null);
      setChats((current) => (current ? current.filter((c) => c._id !== id) : current));
      setFetchedChat((current) => (current?._id === id ? null : current));
      window.dispatchEvent(new Event(WHATSAPP_REFRESH_EVENT));
      if (chatIdRef.current === id) {
        lastOpenRef.current = "";
        navigate("/conversas", { replace: true });
      }
      // O foco vai para o titulo DEPOIS que a conversa apagada sai da tela (o
      // modal devolve o foco a lixeira ao fechar, e ela some logo depois).
      focusAfterDeleteRef.current = id;
      setFocusTick((n) => n + 1);
    },
    [navigate, changeOutgoing],
  );
  const focusAfterDeleteRef = useRef("");
  const [focusTick, setFocusTick] = useState(0);
  useEffect(() => {
    const id = focusAfterDeleteRef.current;
    if (!id || chatId === id) return undefined;
    focusAfterDeleteRef.current = "";
    const timer = setTimeout(() => listHeadingRef.current?.focus({ preventScroll: true }), 0);
    return () => clearTimeout(timer);
  }, [focusTick, chatId]);

  async function confirmDelete() {
    const target = deleteTarget;
    if (!target || deletingRef.current) return;
    deletingRef.current = true;
    setDeleting(true);
    try {
      await api("/api/whatsapp/chats/" + target._id, { method: "DELETE" });
      notify("Conversa apagada do painel.", "success");
      setDeleteTarget(null);
      handleDeleted(target._id);
    } catch (error) {
      if (error.status === 404) {
        // Outro administrador (ou o tempo) ja apagou: o resultado e o mesmo.
        notify("Essa conversa já tinha saído do painel.", "success");
        setDeleteTarget(null);
        handleDeleted(target._id);
      } else {
        notify(error.message, "error");
      }
    } finally {
      deletingRef.current = false;
      setDeleting(false);
    }
  }

  // ---------- cobranca (vem de Emprestimos > Cobrar) ----------
  const cobrarId = params.get("cobrar") || "";
  // { data } | { error } | null
  const [loan, setLoan] = useState(null);
  const [chargeOn, setChargeOn] = useState(true);
  const [chargeDone, setChargeDone] = useState(null);
  const [openError, setOpenError] = useState("");

  useEffect(() => {
    setLoan(null);
    setChargeOn(true);
    setChargeDone(null);
    setOpenError("");
    if (!cobrarId) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const data = await api("/api/loans/" + cobrarId);
        if (!cancelled) setLoan({ data });
      } catch (error) {
        if (!cancelled) {
          setLoan({ error: error.status === 404 ? "Esse empréstimo não existe mais." : error.message });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [cobrarId]);

  // /conversas?cobrar=<id>: abre (ou cria) a conversa da pessoa do emprestimo.
  useEffect(() => {
    if (!cobrarId || chatId) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const data = await api("/api/whatsapp/chats", {
          method: "POST",
          body: { loanId: cobrarId },
        });
        if (!cancelled) {
          navigate("/conversas/" + data.chat._id + "?cobrar=" + encodeURIComponent(cobrarId), {
            replace: true,
          });
        }
      } catch (error) {
        if (!cancelled) setOpenError(error.message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [cobrarId, chatId, navigate]);

  // A cobranca e de OUTRA pessoa (endereco editado a mao)? Nao e esta conversa.
  // (Nenhuma mensagem vem pronta: o campo fica como estava - vazio ou com o
  // rascunho que o administrador ja tinha escrito.)
  const otherPerson = Boolean(
    loan?.data && selected && !samePhone(loan.data.personPhone, selected.phone),
  );

  const chargeReady = Boolean(
    loan?.data && chargeOn && !chargeDone && !otherPerson && canCharge(loan.data),
  );

  function dropCharge() {
    setChargeOn(false);
  }

  const charge = useMemo(() => {
    if (!cobrarId) return null;
    if (chargeDone) {
      const next = nextChargeAt(chargeDone);
      return {
        mode: "done",
        title: "Cobrança registrada",
        detail:
          "Ficou no nome de " +
          (String(chargeDone.overdueSentByName || "").trim().split(/\s+/)[0] || "quem enviou") +
          (next ? ". Uma nova cobrança só pode sair a partir de " + formatDate(next) + "." : "."),
      };
    }
    if (!loan) return null;
    if (loan.error) return { mode: "blocked", title: "Não foi possível abrir a cobrança", detail: loan.error };
    if (!chargeOn) return null;
    const data = loan.data;
    if (otherPerson) {
      return {
        mode: "blocked",
        title: "Essa cobrança é de outra pessoa",
        detail:
          "O empréstimo de “" +
          formatBookTitle(data.bookTitle) +
          "” é de " +
          data.personName +
          ". Abra a conversa dela para cobrar.",
      };
    }
    const book = "“" + formatBookTitle(data.bookTitle) + "”";
    if (canCharge(data)) {
      const days = Math.abs(loanProgress(data.startDate, data.dueDate).daysLeft || 0);
      return {
        mode: "ready",
        title: "Cobrança de atraso · " + book,
        detail:
          days +
          (days === 1 ? " dia" : " dias") +
          " de atraso. A próxima mensagem que você enviar aqui fica registrada como a cobrança, no seu nome (a pessoa recebe sem o seu nome).",
        actions: [{ label: "Não registrar como cobrança", onClick: dropCharge }],
      };
    }
    return {
      mode: "blocked",
      title: "Cobrança de " + book,
      detail: chargeBlockReason(data) + " Dá para conversar normalmente.",
      actions: [{ label: "Fechar", onClick: dropCharge }],
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cobrarId, loan, chargeOn, chargeDone, chatId, otherPerson]);

  // Celular (uma coluna): ao voltar para a lista, o foco volta para a conversa
  // que estava aberta (senao fica no nada e o leitor de tela se perde).
  const lastOpenRef = useRef("");
  useEffect(() => {
    if (chatId) {
      lastOpenRef.current = chatId;
      return;
    }
    const id = lastOpenRef.current;
    lastOpenRef.current = "";
    if (id && window.matchMedia("(max-width: 859px)").matches) {
      requestAnimationFrame(() => document.querySelector('[data-chat-id="' + id + '"]')?.focus());
    }
  }, [chatId]);

  // ---------- nova conversa ----------
  const [newOpen, setNewOpen] = useState(false);
  // (do robo, desligado em 12/11/2026) "Respostas do robô": as palavras-chave
  // e respostas do atendimento automático.
  // const [answersOpen, setAnswersOpen] = useState(false);
  const [opening, setOpening] = useState(false);
  async function startWith(person) {
    if (opening) return;
    setOpening(true);
    try {
      const data = await api("/api/whatsapp/chats", {
        method: "POST",
        body: { personId: person._id },
      });
      setNewOpen(false);
      navigate("/conversas/" + data.chat._id);
    } catch (error) {
      notify(error.message, "error");
    } finally {
      setOpening(false);
    }
  }

  const showThread = Boolean(chatId);
  // Com o QR (ou o aviso de desconectado) na tela o cartao e alto: a pagina
  // rola normalmente em vez de caber numa altura fixa.
  const tallCard = ["qr", "idle", "logged-out", "wrong-number", "unreadable", "error"].includes(
    status?.state,
  );
  const empty = chats && chats.length === 0 && !term;

  return (
    <div
      className={
        "chatpage" + (showThread ? " is-thread" : "") + (tallCard ? " is-free" : "")
      }
    >
      <WhatsappConnect
        status={status}
        autoConnect
        onRetry={reload}
        onChange={(next) => setStatus((current) => ({ ...(current || {}), ...next }))}
      />

      <div className="chatpage__body">
        <aside className="chatlist" aria-label="Conversas">
          <div className="chatlist__head">
            <h1 ref={listHeadingRef} tabIndex={-1}>
              Conversas
            </h1>
            <div className="chatlist__actions">
              {/* (do robo, desligado em 12/11/2026)
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => setAnswersOpen(true)}
                title="Ensinar o atendimento automático: palavras-chave e respostas"
              >
                Respostas do robô
              </button> */}
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={() => setNewOpen(true)}
              >
                <IconPlus width={16} height={16} aria-hidden="true" />
                Nova
              </button>
            </div>
          </div>

          {status?.restriction ? (
            <div className="warestrict" role="alert">
              <strong>O WhatsApp restringiu este número para iniciar conversas.</strong>
              Por segurança, até {restrictionEnd(status.restriction.until)} não escreva a quem
              nunca mandou mensagem. Responder a quem escreveu continua liberado.
            </div>
          ) : null}

          <div className="searchbar">
            <IconSearch width={18} height={18} aria-hidden="true" />
            <input
              type="search"
              placeholder="Buscar por nome ou número"
              aria-label="Buscar conversa"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              maxLength={80}
            />
          </div>

          {/* (lido pelo leitor de tela em cada conversa: aria-describedby) */}
          <p id="chatrow-menu-hint" className="sr-only">
            Para copiar o link, ligar ou desligar o aviso automático de atraso ou apagar, segure a
            conversa ou use Shift+F10.
          </p>

          <div className="chatlist__scroll">
            {chats === null && !listError ? (
              <p className="muted chatlist__state" role="status">
                Carregando as conversas
                <span className="loadingdots" aria-hidden="true">
                  <span>.</span>
                  <span>.</span>
                  <span>.</span>
                </span>
              </p>
            ) : null}

            {listError ? (
              <div className="chatlist__state" role="alert">
                <p>{listError}</p>
                <button type="button" className="btn btn--ghost btn--sm" onClick={() => loadList()}>
                  Tentar de novo
                </button>
              </div>
            ) : null}

            {empty ? (
              <div className="chatlist__state chatlist__empty">
                <IconChat width={30} height={30} aria-hidden="true" />
                <p>Nenhuma conversa ainda.</p>
                <p className="muted">
                  As mensagens que chegarem no WhatsApp da biblioteca aparecem aqui. Para
                  escrever primeiro, toque em “Nova”.
                </p>
              </div>
            ) : null}

            {chats && chats.length === 0 && term ? (
              <p className="muted chatlist__state">Nenhuma conversa com “{term}”.</p>
            ) : null}

            {chats && chats.length ? (
              <ul className="chatlist__items">
                {chats.map((chat) => (
                  <ChatRow
                    key={chat._id}
                    chat={chat}
                    active={chat._id === chatId}
                    menuOpen={menu?.chat._id === chat._id}
                    onMenu={openMenu}
                  />
                ))}
              </ul>
            ) : null}

            {hasMore && chats?.length ? (
              <button
                type="button"
                className="btn btn--ghost btn--sm chatlist__more"
                onClick={loadMore}
                disabled={loadingMore}
              >
                {loadingMore ? "Carregando…" : "Carregar mais"}
              </button>
            ) : null}
          </div>
        </aside>

        <section className="chatmain" aria-label="Conversa aberta">
          {chatId && selected ? (
            <ChatThread
              key={chatId}
              chatId={chatId}
              chat={selected}
              connected={connected}
              waking={waking}
              floor={floor}
              onEndFloor={endFloor}
              draft={draft}
              onDraftChange={changeDraft}
              outgoing={outbox[chatId] || null}
              onOutgoing={changeOutgoing}
              charge={charge}
              chargeLoanId={chargeReady ? loan.data._id : ""}
              onChargeSent={(updated) => {
                setChargeDone(updated);
                setLoan({ data: updated });
              }}
              onChargeRefused={(message, fresh) => {
                // A cobranca nao valeu (alguem cobrou antes, foi devolvido, ou o
                // envio ficou sem resposta): o emprestimo atualizado troca a
                // faixa. O texto fica no campo (foi a pessoa que escreveu); um
                // novo toque envia como mensagem comum.
                if (fresh) setLoan({ data: fresh });
              }}
              onRead={handleRead}
              onChatChange={handleChatChange}
              onAskDelete={() => askDelete(selected, document.activeElement)}
              onBack={() => {
                // Voltar de verdade (o botao Voltar do navegador nao reabre a
                // conversa); sem historico (endereco aberto direto), vai para a lista.
                if ((window.history.state?.idx ?? 0) > 0) navigate(-1);
                else navigate("/conversas", { replace: true });
              }}
            />
          ) : chatId && chatError ? (
            <div className="chatmain__empty" role="alert">
              <p>{chatError}</p>
              <Link to="/conversas" className="btn btn--ghost">
                Voltar às conversas
              </Link>
            </div>
          ) : chatId ? (
            <div className="chatmain__empty" role="status">
              <p className="muted">
                Abrindo a conversa
                <span className="loadingdots" aria-hidden="true">
                  <span>.</span>
                  <span>.</span>
                  <span>.</span>
                </span>
              </p>
            </div>
          ) : cobrarId ? (
            <div className="chatmain__empty" role={openError ? "alert" : "status"}>
              {openError ? (
                <>
                  <p>{openError}</p>
                  <Link to="/emprestimos" className="btn btn--ghost">
                    Voltar aos empréstimos
                  </Link>
                </>
              ) : (
                <p className="muted">
                  Abrindo a conversa da cobrança
                  <span className="loadingdots" aria-hidden="true">
                    <span>.</span>
                    <span>.</span>
                    <span>.</span>
                  </span>
                </p>
              )}
            </div>
          ) : (
            <div className="chatmain__empty">
              <IconChat width={38} height={38} aria-hidden="true" />
              <p>Escolha uma conversa ao lado</p>
              <p className="muted">ou toque em “Nova” para escrever para alguém do cadastro.</p>
            </div>
          )}
        </section>
      </div>

      {/* (do robo, desligado em 12/11/2026)
      <BotAnswersModal open={answersOpen} onClose={() => setAnswersOpen(false)} notify={notify} /> */}

      <Modal
        open={newOpen}
        onClose={() => (opening ? undefined : setNewOpen(false))}
        title="Nova conversa"
        size="sm"
        placement="center"
        footer={
          <button type="button" className="btn btn--ghost" onClick={() => setNewOpen(false)} disabled={opening}>
            Cancelar
          </button>
        }
      >
        <p className="muted newchat__hint">
          Escolha alguém do cadastro que tenha WhatsApp. Só dá para escrever para quem está
          cadastrado.
        </p>
        <PersonPicker picked={null} onPick={startWith} onClear={() => {}} inputId="newchat-person" />
      </Modal>

      <ChatRowMenu
        menu={menu}
        anchor={menuRowRef.current}
        onClose={closeMenu}
        onCopy={copyLink}
        onToggleAuto={toggleAuto}
        onDelete={(chat) => askDelete(chat, menuRowRef.current)}
      />

      <Confirm
        open={Boolean(deleteTarget)}
        title="Apagar esta conversa do painel?"
        message={
          "A conversa com " +
          (deleteTarget?.title || "") +
          " e todas as mensagens dela saem do painel agora, para todos os administradores. " +
          "No celular da biblioteca e no da pessoa nada muda. Se a pessoa escrever de novo, " +
          "a conversa volta, só com as mensagens novas."
        }
        confirmLabel={deleting ? "Apagando…" : "Apagar conversa"}
        cancelLabel="Voltar"
        tone="danger"
        onConfirm={confirmDelete}
        onCancel={cancelDelete}
      />
    </div>
  );
}
