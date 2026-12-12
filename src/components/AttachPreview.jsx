import { useEffect, useRef, useState } from "react";
import Modal from "./Modal.jsx";
import { IconFile } from "./MoreIcons.jsx";
import { formatSeconds, formatSize } from "../utils/waMedia.js";

/**
 * Antes de enviar foto, video ou documento (desde 11/12/2026): a previa e a
 * legenda (opcional), como no WhatsApp. A legenda sai com o nome de quem
 * envia, igual as mensagens de texto.
 *
 * Props: prepared ({ sendAs, previewUrl, fileName, size, seconds }) ou null,
 * title (com quem), onSend(legenda), onCancel()
 */
const MAX_CAPTION = 1024;
const TITLES = { image: "Enviar foto", video: "Enviar vídeo", document: "Enviar documento" };

export default function AttachPreview({ prepared, who, onSend, onCancel }) {
  const [caption, setCaption] = useState("");
  const fieldRef = useRef(null);
  useEffect(() => {
    setCaption("");
    if (prepared) requestAnimationFrame(() => fieldRef.current?.focus({ preventScroll: true }));
  }, [prepared]);

  function submit(event) {
    event?.preventDefault();
    onSend(caption.trim());
  }

  return (
    <Modal
      open={Boolean(prepared)}
      onClose={onCancel}
      title={prepared ? TITLES[prepared.sendAs] || "Enviar arquivo" : ""}
      size="sm"
      placement="center"
      className="attachpv"
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onCancel}>
            Cancelar
          </button>
          <button type="submit" form="attachpv-form" className="btn btn--whatsapp">
            Enviar
          </button>
        </>
      }
    >
      {prepared ? (
        <form id="attachpv-form" className="attachpv__body" onSubmit={submit}>
          {who ? <p className="muted attachpv__who">Para {who}</p> : null}
          {prepared.sendAs === "image" ? (
            <img className="attachpv__media" src={prepared.previewUrl} alt="Foto a enviar" />
          ) : prepared.sendAs === "video" ? (
            <video className="attachpv__media" src={prepared.previewUrl} controls playsInline muted />
          ) : (
            <div className="wadoc attachpv__doc">
              <span className="wadoc__icon" aria-hidden="true">
                <IconFile width={22} height={22} />
              </span>
              <span className="wadoc__text">
                <strong title={prepared.fileName}>{prepared.fileName}</strong>
                <small>{formatSize(prepared.size || prepared.blob?.size || 0)}</small>
              </span>
            </div>
          )}
          {prepared.sendAs === "video" && prepared.seconds ? (
            <small className="muted">{formatSeconds(prepared.seconds)}</small>
          ) : null}
          <label className="field attachpv__caption">
            <span className="sr-only">Legenda</span>
            <textarea
              ref={fieldRef}
              rows={2}
              maxLength={MAX_CAPTION}
              value={caption}
              placeholder="Escreva uma legenda (opcional)"
              onChange={(event) => setCaption(event.target.value)}
              onKeyDown={(event) => {
                if (
                  event.key === "Enter" &&
                  !event.shiftKey &&
                  !event.nativeEvent.isComposing &&
                  window.matchMedia("(pointer: fine)").matches
                ) {
                  submit(event);
                }
              }}
            />
          </label>
        </form>
      ) : null}
    </Modal>
  );
}
