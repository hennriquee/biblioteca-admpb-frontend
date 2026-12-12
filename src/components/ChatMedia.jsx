import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../api/client.js";
import { IconClose, IconPause, IconPlay } from "./Icons.jsx";
import { IconDownload, IconFile } from "./MoreIcons.jsx";
import {
  decodeWaveform,
  formatSeconds,
  formatSize,
  mediaPath,
  saveToDevice,
  useBlobUrl,
} from "../utils/waMedia.js";

/**
 * O ANEXO de uma mensagem das Conversas (desde 11/12/2026): foto, figurinha,
 * audio (com a "onda" e a velocidade, como no WhatsApp), video e documento.
 *
 * media vem do servidor (routes/whatsapp.js, mediaDto): state "ready" = o
 * arquivo esta no painel; "remote" = da para baixar ("Baixar"); "loading" /
 * pending = baixando; "large", "gone", "failed", "phone" = so no celular.
 * Foto, figurinha e audio baixam sozinhos ao chegar; video e documento, no
 * toque. Um documento nunca abre dentro do painel: so baixa para o aparelho.
 *
 * Props: message, onUpdate(mensagemAtualizada), notify(texto, tipo)
 */

const UNAVAILABLE = {
  large: "Arquivo grande demais para o painel. Abra no celular.",
  gone: "O WhatsApp não tem mais este arquivo. Abra no celular.",
  failed: "Não foi possível baixar este arquivo. Abra no celular.",
  phone: "Visualização única: só abre no celular.",
};

const NOUN = { image: "foto", sticker: "figurinha", audio: "áudio", video: "vídeo", document: "documento" };

function Spinner({ label = "Carregando…" }) {
  return (
    <span className="wamedia__loading" role="status">
      <span className="wamedia__spin" aria-hidden="true" />
      {label}
    </span>
  );
}

// Baixa o arquivo para o painel (POST .../download) e devolve a mensagem nova.
function useDownload(message, onUpdate, notify) {
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  async function download() {
    if (busy) return null;
    setBusy(true);
    try {
      const data = await api("/api/whatsapp/messages/" + message._id + "/download", { method: "POST" });
      if (data?.message) onUpdate?.(data.message);
      return data?.message || null;
    } catch (error) {
      // (se o servidor marcou o arquivo como indisponivel, a consulta de
      // novidades da conversa traz a mensagem atualizada em instantes)
      notify?.(error.message, "error");
      return null;
    } finally {
      if (mounted.current) setBusy(false);
    }
  }
  return { busy, download };
}

// ---------- Foto em tela cheia ----------

function Lightbox({ src, alt, onClose, onSave }) {
  const closeRef = useRef(null);
  useEffect(() => {
    const previous = document.activeElement;
    closeRef.current?.focus();
    function onKey(event) {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    }
    document.addEventListener("keydown", onKey, true);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.body.style.overflow = overflow;
      previous?.focus?.({ preventScroll: true });
    };
  }, [onClose]);
  return createPortal(
    <div className="walight" role="dialog" aria-modal="true" aria-label="Foto" onClick={onClose}>
      <div className="walight__bar" onClick={(event) => event.stopPropagation()}>
        <button type="button" className="walight__btn" onClick={onSave}>
          <IconDownload width={20} height={20} aria-hidden="true" />
          <span>Baixar</span>
        </button>
        <button type="button" className="walight__btn" onClick={onClose} ref={closeRef}>
          <IconClose width={20} height={20} aria-hidden="true" />
          <span className="sr-only">Fechar</span>
        </button>
      </div>
      <img className="walight__img" src={src} alt={alt} onClick={(event) => event.stopPropagation()} />
    </div>,
    document.body,
  );
}

// ---------- Audio ----------

// So um audio tocando por vez (como no WhatsApp).
let playingAudio = null;

const RATES = [1, 1.5, 2];

function AudioPlayer({ message, onUpdate, notify }) {
  const media = message.media;
  const ready = media.state === "ready";
  const { url, error } = useBlobUrl(ready ? mediaPath(message._id) : "");
  const { busy, download } = useDownload(message, onUpdate, notify);
  const audioRef = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(media.seconds || 0);
  const [rate, setRate] = useState(1);
  const wantPlay = useRef(false);
  const bars = decodeWaveform(media.waveform) || DEFAULT_BARS;
  const progress = duration > 0 ? Math.min(1, time / duration) : 0;

  useEffect(
    () => () => {
      if (playingAudio === audioRef.current) playingAudio = null;
    },
    [],
  );

  // Baixou pelo toque no "play": toca assim que o arquivo chega.
  useEffect(() => {
    if (url && wantPlay.current) {
      wantPlay.current = false;
      toggle();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url]);

  function toggle() {
    const audio = audioRef.current;
    if (!url) {
      if (media.state === "remote" && !busy) {
        wantPlay.current = true;
        download();
      }
      return;
    }
    if (!audio) return;
    if (audio.paused) {
      if (playingAudio && playingAudio !== audio) playingAudio.pause();
      playingAudio = audio;
      audio.playbackRate = rate;
      audio.play().catch(() => notify?.("Não foi possível tocar este áudio aqui. Abra no celular.", "error"));
    } else {
      audio.pause();
    }
  }

  function seek(event) {
    const audio = audioRef.current;
    const value = Number(event.target.value);
    setTime(value);
    if (audio && Number.isFinite(value)) audio.currentTime = value;
  }

  function nextRate() {
    const next = RATES[(RATES.indexOf(rate) + 1) % RATES.length];
    setRate(next);
    if (audioRef.current) audioRef.current.playbackRate = next;
  }

  const loading = busy || media.state === "loading" || media.pending || (ready && !url && !error);
  const unavailable = UNAVAILABLE[media.state];
  if (unavailable) return <p className="wamedia__note">{unavailable}</p>;
  return (
    <div className={"waaudio" + (media.ptt ? " waaudio--ptt" : "")}>
      <button
        type="button"
        className="waaudio__play"
        onClick={toggle}
        disabled={loading}
        aria-label={playing ? "Pausar áudio" : url ? "Tocar áudio" : "Baixar e tocar áudio"}
      >
        {loading ? (
          <span className="wamedia__spin wamedia__spin--sm" aria-hidden="true" />
        ) : playing ? (
          <IconPause width={20} height={20} aria-hidden="true" />
        ) : url ? (
          <IconPlay width={20} height={20} aria-hidden="true" />
        ) : (
          <IconDownload width={20} height={20} aria-hidden="true" />
        )}
      </button>
      <div className="waaudio__track">
        <div className="waaudio__bars" aria-hidden="true">
          {bars.map((value, index) => (
            <span
              key={index}
              className={index / bars.length < progress ? "is-played" : ""}
              style={{ height: Math.max(12, value) + "%" }}
            />
          ))}
        </div>
        <input
          type="range"
          className="waaudio__seek"
          min={0}
          max={duration || 1}
          step={0.1}
          value={Math.min(time, duration || 1)}
          onChange={seek}
          disabled={!url}
          aria-label="Posição do áudio"
        />
      </div>
      <span className="waaudio__time">{formatSeconds(playing || time > 0 ? time : duration)}</span>
      <button type="button" className="waaudio__rate" onClick={nextRate} aria-label={"Velocidade " + rate + "x"}>
        {String(rate).replace(".", ",")}×
      </button>
      {url ? (
        <audio
          ref={audioRef}
          src={url}
          preload="metadata"
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => {
            setPlaying(false);
            setTime(0);
          }}
          onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)}
          onLoadedMetadata={(event) => {
            const value = event.currentTarget.duration;
            if (Number.isFinite(value) && value > 0) setDuration(value);
          }}
        />
      ) : null}
    </div>
  );
}

// Sem a "onda" (audio de quem nao manda): barras de altura media.
const DEFAULT_BARS = Array.from({ length: 64 }, (_, i) => 30 + Math.round(18 * Math.abs(Math.sin(i * 0.7))));

// ---------- Foto, figurinha, video, documento ----------

function ImageMedia({ message, onUpdate, notify, sticker }) {
  const media = message.media;
  const ready = media.state === "ready";
  const { url, error } = useBlobUrl(ready ? mediaPath(message._id) : "");
  const { busy, download } = useDownload(message, onUpdate, notify);
  const [open, setOpen] = useState(false);
  const ratio = media.width && media.height ? media.width / media.height : 1;
  const style = sticker ? undefined : { aspectRatio: String(Math.max(0.5, Math.min(2, ratio))) };
  const unavailable = UNAVAILABLE[media.state];
  const loading = busy || media.state === "loading" || media.pending || (ready && !url && !error);

  async function save() {
    try {
      await saveToDevice(message._id, "foto-" + message._id + ".jpg");
    } catch (saveError) {
      notify?.(saveError.message, "error");
    }
  }

  if (url) {
    return (
      <>
        <button
          type="button"
          className={sticker ? "wasticker" : "waimage"}
          style={style}
          onClick={() => !sticker && setOpen(true)}
          aria-label={sticker ? "Figurinha" : "Abrir a foto"}
          tabIndex={sticker ? -1 : 0}
        >
          <img src={url} alt={sticker ? "Figurinha" : "Foto"} draggable={false} />
        </button>
        {open ? <Lightbox src={url} alt="Foto" onClose={() => setOpen(false)} onSave={save} /> : null}
      </>
    );
  }
  return (
    <div className={sticker ? "wasticker wasticker--empty" : "waimage waimage--empty"} style={style}>
      {media.thumb ? <img src={media.thumb} alt="" className="waimage__thumb" draggable={false} /> : null}
      <span className="waimage__over">
        {unavailable ? (
          <span className="wamedia__note">{unavailable}</span>
        ) : loading ? (
          <Spinner />
        ) : error ? (
          <span className="wamedia__note">{error}</span>
        ) : (
          <button type="button" className="wamedia__get" onClick={download}>
            <IconDownload width={18} height={18} aria-hidden="true" />
            Baixar {NOUN[message.kind] || "arquivo"}
            {media.size ? " · " + formatSize(media.size) : ""}
          </button>
        )}
      </span>
    </div>
  );
}

function VideoMedia({ message, onUpdate, notify }) {
  const media = message.media;
  const ready = media.state === "ready";
  const [play, setPlay] = useState(false);
  const { url, error } = useBlobUrl(ready && play ? mediaPath(message._id) : "");
  const { busy, download } = useDownload(message, onUpdate, notify);
  const unavailable = UNAVAILABLE[media.state];
  const ratio = media.width && media.height ? media.width / media.height : 16 / 9;
  const style = { aspectRatio: String(Math.max(0.5, Math.min(2, ratio))) };

  if (play && url) {
    return (
      <div className="waimage" style={style}>
        <video src={url} controls autoPlay playsInline className="wavideo" />
      </div>
    );
  }
  const loading = busy || media.state === "loading" || (play && ready && !url && !error);
  return (
    <div className="waimage waimage--empty" style={style}>
      {media.thumb ? <img src={media.thumb} alt="" className="waimage__thumb" draggable={false} /> : null}
      <span className="waimage__over">
        {unavailable ? (
          <span className="wamedia__note">{unavailable}</span>
        ) : loading ? (
          <Spinner />
        ) : error ? (
          <span className="wamedia__note">{error}</span>
        ) : ready ? (
          <button type="button" className="wamedia__get" onClick={() => setPlay(true)}>
            <IconPlay width={18} height={18} aria-hidden="true" />
            Assistir{media.seconds ? " · " + formatSeconds(media.seconds) : ""}
          </button>
        ) : (
          <button
            type="button"
            className="wamedia__get"
            onClick={async () => {
              const fresh = await download();
              if (fresh?.media?.state === "ready") setPlay(true);
            }}
          >
            <IconDownload width={18} height={18} aria-hidden="true" />
            Baixar vídeo{media.size ? " · " + formatSize(media.size) : ""}
          </button>
        )}
      </span>
    </div>
  );
}

function DocumentMedia({ message, onUpdate, notify }) {
  const media = message.media;
  const { busy, download } = useDownload(message, onUpdate, notify);
  const [saving, setSaving] = useState(false);
  const unavailable = UNAVAILABLE[media.state];
  const name = media.fileName || "Documento";
  const ext = (name.match(/\.([a-z0-9]{1,5})$/i)?.[1] || "").toUpperCase();

  async function get() {
    if (saving || busy) return;
    let current = message;
    if (current.media.state !== "ready") {
      current = await download();
      if (current?.media?.state !== "ready") return;
    }
    setSaving(true);
    try {
      await saveToDevice(message._id, name);
    } catch (error) {
      notify?.(error.message, "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="wadoc">
      <span className="wadoc__icon" aria-hidden="true">
        <IconFile width={22} height={22} />
        {ext ? <small>{ext}</small> : null}
      </span>
      <span className="wadoc__text">
        <strong title={name}>{name}</strong>
        <small>{[ext, media.size ? formatSize(media.size) : ""].filter(Boolean).join(" · ") || "Arquivo"}</small>
      </span>
      {unavailable ? null : (
        <button
          type="button"
          className="icon-button wadoc__get"
          onClick={get}
          disabled={busy || saving || media.state === "loading"}
          aria-label={"Baixar " + name}
          title="Baixar"
        >
          {busy || saving || media.state === "loading" ? (
            <span className="wamedia__spin wamedia__spin--sm" aria-hidden="true" />
          ) : (
            <IconDownload width={19} height={19} aria-hidden="true" />
          )}
        </button>
      )}
      {unavailable ? <p className="wamedia__note wadoc__note">{unavailable}</p> : null}
    </div>
  );
}

export default function ChatMedia({ message, onUpdate, notify }) {
  if (!message.media) return null;
  if (message.kind === "image") return <ImageMedia message={message} onUpdate={onUpdate} notify={notify} />;
  if (message.kind === "sticker") return <ImageMedia message={message} onUpdate={onUpdate} notify={notify} sticker />;
  if (message.kind === "audio") return <AudioPlayer message={message} onUpdate={onUpdate} notify={notify} />;
  if (message.kind === "video") return <VideoMedia message={message} onUpdate={onUpdate} notify={notify} />;
  if (message.kind === "document") return <DocumentMedia message={message} onUpdate={onUpdate} notify={notify} />;
  return null;
}
