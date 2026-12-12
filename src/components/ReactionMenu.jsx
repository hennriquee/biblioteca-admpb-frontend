import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { IconCopy } from "./Icons.jsx";

/**
 * REAGIR A UMA MENSAGEM (desde 11/12/2026), como no WhatsApp: segurar a
 * mensagem no celular (ou o botao direito / o botao de emoji no computador,
 * ou Shift+F10 no teclado) abre esta barra com os emojis mais usados. Tocar no
 * emoji que ja e o da biblioteca tira a reacao. Tem tambem "Copiar texto"
 * (segurar a mensagem deixa de selecionar o texto no celular).
 *
 * Props:
 * - menu: { message, x, y } (onde abrir, em pixels da janela) ou null
 * - mine: o emoji que a biblioteca ja pos nessa mensagem ('' = nenhum)
 * - blocked: por que nao da para reagir agora ('' = da)
 * - busy: uma reacao saindo
 * - onReact(emoji), onCopy(), onClose(devolverFoco)
 */
export const QUICK_REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🙏"];

export default function ReactionMenu({ menu, mine = "", blocked = "", busy = false, onReact, onCopy, onClose }) {
  const ref = useRef(null);
  const [place, setPlace] = useState(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useLayoutEffect(() => {
    if (!menu || !ref.current) {
      setPlace(null);
      return;
    }
    const box = ref.current.getBoundingClientRect();
    const margin = 8;
    let left = menu.x - box.width / 2;
    // Abre EM CIMA do dedo (o dedo nao tampa os emojis); sem espaco, embaixo.
    let top = menu.y - box.height - 14;
    if (top < margin) top = menu.y + 14;
    left = Math.min(Math.max(margin, left), window.innerWidth - margin - box.width);
    top = Math.min(Math.max(margin, top), window.innerHeight - margin - box.height);
    setPlace({ left, top });
  }, [menu]);

  useEffect(() => {
    if (menu && place) ref.current?.querySelector("button:not(:disabled)")?.focus({ preventScroll: true });
  }, [menu, place]);

  useEffect(() => {
    if (!menu) return undefined;
    function onPointerDown(event) {
      if (!ref.current?.contains(event.target)) onCloseRef.current(false);
    }
    function onScroll(event) {
      if (ref.current?.contains(event.target)) return;
      onCloseRef.current(false);
    }
    function onResize() {
      onCloseRef.current(false);
    }
    // (espera o gesto que abriu terminar)
    const timer = setTimeout(() => {
      document.addEventListener("pointerdown", onPointerDown, true);
      window.addEventListener("scroll", onScroll, true);
      window.addEventListener("resize", onResize);
    }, 0);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
  }, [menu]);

  if (!menu) return null;

  function onKeyDown(event) {
    const items = [...ref.current.querySelectorAll("button:not(:disabled)")];
    const index = items.indexOf(document.activeElement);
    if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault();
      onClose(true);
    } else if (["ArrowRight", "ArrowDown"].includes(event.key)) {
      event.preventDefault();
      items[(index + 1) % items.length]?.focus();
    } else if (["ArrowLeft", "ArrowUp"].includes(event.key)) {
      event.preventDefault();
      items[(index - 1 + items.length) % items.length]?.focus();
    }
  }

  const text = menu.message?.text || "";
  return createPortal(
    <div
      ref={ref}
      className="reactmenu"
      role="menu"
      aria-label="Mensagem"
      style={place ? { left: place.left, top: place.top } : { left: -9999, top: 0, visibility: "hidden" }}
      onKeyDown={onKeyDown}
      onContextMenu={(event) => event.preventDefault()}
    >
      <div className="reactmenu__row" role="group" aria-label="Reagir">
        {QUICK_REACTIONS.map((emoji) => (
          <button
            key={emoji}
            type="button"
            role="menuitemradio"
            aria-checked={mine === emoji}
            className={"reactmenu__emoji" + (mine === emoji ? " is-on" : "")}
            onClick={() => onReact(mine === emoji ? "" : emoji)}
            disabled={busy || Boolean(blocked)}
            title={mine === emoji ? "Tirar a reação" : "Reagir com " + emoji}
          >
            {emoji}
          </button>
        ))}
      </div>
      {blocked ? <p className="reactmenu__note">{blocked}</p> : null}
      {text ? (
        <button type="button" role="menuitem" className="reactmenu__item" onClick={onCopy}>
          <IconCopy width={17} height={17} aria-hidden="true" />
          Copiar texto
        </button>
      ) : null}
    </div>,
    document.body,
  );
}
