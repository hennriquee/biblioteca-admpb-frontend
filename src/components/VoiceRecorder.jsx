import { useCallback, useEffect, useRef, useState } from "react";
import { IconPause, IconPlay, IconSend, IconTrash } from "./Icons.jsx";
import { IconStop } from "./MoreIcons.jsx";
import { formatSeconds, LIMITS, recorderMime, waveformOf } from "../utils/waMedia.js";

/**
 * GRAVAR MENSAGEM DE VOZ (desde 11/12/2026), no lugar do campo de escrever.
 *
 * - Gravando: lixeira (descarta), tempo + nivel do microfone, "parar" (para
 *   ouvir antes) e enviar (para e envia na hora, como no WhatsApp Web).
 * - Parado: ouvir, lixeira e enviar.
 * Enquanto grava, a pessoa ve "gravando áudio…" (onPresence), como no celular.
 * O navegador grava Opus (Chrome/Edge/Android em WebM, Firefox em Ogg): o
 * servidor so troca a "caixa" para a de mensagem de voz do WhatsApp.
 *
 * Props: onSend({ blob, waveform, seconds }) (devolve false se nao deu para
 * enviar agora: o audio fica no gravador), onCancel(), onPresence(state),
 * onError(texto), blocked (por que nao da para enviar agora; '' = da - a
 * gravacao continua, so o Enviar espera)
 */

const PRESENCE_EVERY_MS = 8000;

export default function VoiceRecorder({ onSend, onCancel, onPresence, onError, blocked = "" }) {
  // "starting" | "recording" | "review" | "sending"
  const [phase, setPhase] = useState("starting");
  const [elapsed, setElapsed] = useState(0);
  const [levels, setLevels] = useState(() => Array(24).fill(8));
  const [review, setReview] = useState(null); // { blob, url, seconds }
  const [playing, setPlaying] = useState(false);
  const streamRef = useRef(null);
  const recorderRef = useRef(null);
  const chunksRef = useRef([]);
  const startedRef = useRef(0);
  const ctxRef = useRef(null);
  const rafRef = useRef(0);
  const sendAfterStop = useRef(false);
  const audioRef = useRef(null);
  const aliveRef = useRef(true);
  const callbacks = useRef({ onSend, onCancel, onPresence, onError });
  callbacks.current = { onSend, onCancel, onPresence, onError };

  const cleanup = useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    ctxRef.current?.close?.().catch?.(() => {});
    ctxRef.current = null;
  }, []);

  const finish = useCallback(
    async (blob) => {
      if (!aliveRef.current) return;
      callbacks.current.onPresence?.("paused");
      const seconds = (Date.now() - startedRef.current) / 1000;
      if (!blob?.size || seconds < 0.7) {
        callbacks.current.onError?.("Áudio curto demais. Segure um pouco mais.");
        callbacks.current.onCancel?.();
        return;
      }
      if (sendAfterStop.current) {
        setPhase("sending");
        const info = await waveformOf(blob);
        if (!aliveRef.current) return;
        const ok = callbacks.current.onSend?.({ blob, waveform: info?.waveform || "", seconds: info?.seconds || seconds });
        if (ok !== false) return;
        // (nao deu para enviar agora: o audio fica para ouvir/enviar depois)
      }
      setReview({ blob, url: URL.createObjectURL(blob), seconds });
      setPhase("review");
    },
    [],
  );

  // Liga o microfone ao abrir. (cancelled e DESTA montagem: o React pode
  // montar, desmontar e montar de novo - e um microfone pedido pela montagem
  // que ja saiu nao pode virar um segundo gravador escrevendo no mesmo audio.)
  useEffect(() => {
    let cancelled = false;
    aliveRef.current = true;
    let presenceTimer = null;
    let tick = null;
    (async () => {
      const mime = recorderMime();
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
        });
      } catch (error) {
        if (cancelled) return;
        callbacks.current.onError?.(
          error?.name === "NotAllowedError"
            ? "Permita o uso do microfone no navegador para gravar."
            : "Não foi possível usar o microfone deste aparelho.",
        );
        callbacks.current.onCancel?.();
        return;
      }
      if (cancelled) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;
      let recorder;
      try {
        recorder = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: 32000 });
      } catch {
        cleanup();
        callbacks.current.onError?.("Este navegador não consegue gravar áudio.");
        callbacks.current.onCancel?.();
        return;
      }
      recorderRef.current = recorder;
      // (os pedacos sao DESTE gravador)
      const chunks = [];
      chunksRef.current = chunks;
      recorder.ondataavailable = (event) => {
        if (event.data?.size) chunks.push(event.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(chunks, { type: recorder.mimeType || mime || "audio/webm" });
        cleanup();
        if (!cancelled) finish(blob);
      };
      recorder.start(1000);
      startedRef.current = Date.now();
      setPhase("recording");
      callbacks.current.onPresence?.("recording");
      presenceTimer = setInterval(() => callbacks.current.onPresence?.("recording"), PRESENCE_EVERY_MS);
      tick = setInterval(() => {
        const seconds = (Date.now() - startedRef.current) / 1000;
        setElapsed(seconds);
        if (seconds >= LIMITS.voiceSeconds && recorder.state === "recording") recorder.stop();
      }, 250);
      // Nivel do microfone (as barrinhas que mexem enquanto fala).
      try {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        const ctx = new Ctx();
        ctxRef.current = ctx;
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        ctx.createMediaStreamSource(stream).connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);
        let last = 0;
        const draw = (now) => {
          rafRef.current = requestAnimationFrame(draw);
          if (now - last < 90) return;
          last = now;
          analyser.getByteTimeDomainData(data);
          let peak = 0;
          for (const value of data) peak = Math.max(peak, Math.abs(value - 128));
          const level = Math.min(100, 8 + (peak / 128) * 160);
          setLevels((current) => [...current.slice(1), level]);
        };
        rafRef.current = requestAnimationFrame(draw);
      } catch {
        /* sem o nivel: grava do mesmo jeito */
      }
    })();
    return () => {
      cancelled = true;
      aliveRef.current = false;
      clearInterval(presenceTimer);
      clearInterval(tick);
      const recorder = recorderRef.current;
      if (recorder && recorder.state !== "inactive") {
        recorder.onstop = null;
        try {
          recorder.stop();
        } catch {
          /* ja parado */
        }
      }
      cleanup();
      callbacks.current.onPresence?.("paused");
    };
  }, [cleanup, finish]);

  useEffect(() => () => review?.url && URL.revokeObjectURL(review.url), [review]);

  function stop(send) {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state === "inactive") return;
    sendAfterStop.current = send;
    try {
      recorder.requestData?.();
    } catch {
      /* alguns navegadores nao deixam: o stop entrega o resto */
    }
    recorder.stop();
    if (send) setPhase("sending");
  }

  async function sendReview() {
    if (!review) return;
    setPhase("sending");
    audioRef.current?.pause();
    const info = await waveformOf(review.blob);
    if (!aliveRef.current) return;
    const ok = onSend({ blob: review.blob, waveform: info?.waveform || "", seconds: info?.seconds || review.seconds });
    if (ok === false) setPhase("review");
  }

  function togglePlay() {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) audio.play().catch(() => {});
    else audio.pause();
  }

  const recording = phase === "recording" || phase === "starting";
  return (
    <div className="recorder" role="group" aria-label="Gravar mensagem de voz">
      <button
        type="button"
        className="icon-button recorder__trash"
        onClick={() => onCancel()}
        disabled={phase === "sending"}
        aria-label="Descartar o áudio"
        title="Descartar"
      >
        <IconTrash width={20} height={20} aria-hidden="true" />
      </button>

      {recording ? (
        <div className="recorder__live" role="status">
          <span className="recorder__dot" aria-hidden="true" />
          <span className="recorder__time">{phase === "starting" ? "0:00" : formatSeconds(elapsed)}</span>
          <span className="sr-only">Gravando</span>
          <span className="recorder__levels" aria-hidden="true">
            {levels.map((value, index) => (
              <span key={index} style={{ height: value + "%" }} />
            ))}
          </span>
        </div>
      ) : (
        <div className="recorder__live recorder__live--review">
          {review ? (
            <>
              <button
                type="button"
                className="icon-button recorder__play"
                onClick={togglePlay}
                disabled={phase === "sending"}
                aria-label={playing ? "Pausar" : "Ouvir"}
              >
                {playing ? <IconPause width={18} height={18} /> : <IconPlay width={18} height={18} />}
              </button>
              <span className="recorder__time">{formatSeconds(review.seconds)}</span>
              <audio
                ref={audioRef}
                src={review.url}
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
                onEnded={() => setPlaying(false)}
              />
            </>
          ) : (
            <span className="recorder__time">Preparando…</span>
          )}
        </div>
      )}

      {phase === "recording" ? (
        <button
          type="button"
          className="icon-button recorder__stop"
          onClick={() => stop(false)}
          aria-label="Parar para ouvir"
          title="Parar"
        >
          <IconStop width={20} height={20} aria-hidden="true" />
        </button>
      ) : null}

      {blocked ? (
        <p className="recorder__blocked" role="status">
          {blocked}
        </p>
      ) : null}

      <button
        type="button"
        className="btn btn--whatsapp composer__send"
        onClick={() => (phase === "recording" ? stop(true) : sendReview())}
        disabled={Boolean(blocked) || phase === "starting" || phase === "sending" || (phase === "review" && !review)}
        aria-label="Enviar áudio"
        title={blocked || "Enviar áudio"}
      >
        {phase === "sending" ? (
          <span className="wamedia__spin wamedia__spin--sm wamedia__spin--light" aria-hidden="true" />
        ) : (
          <IconSend width={19} height={19} aria-hidden="true" />
        )}
      </button>
    </div>
  );
}
