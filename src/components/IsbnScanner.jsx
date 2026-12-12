import { useEffect, useRef, useState } from "react";
import Modal from "./Modal.jsx";
import { IconBarcode, IconCamera, IconFlash } from "./Icons.jsx";
import {
  loadBarcodeReader,
  readBookBarcodes,
  readBookBarcodesFromPhoto,
} from "../utils/barcodeReader.js";

/**
 * Leitor do codigo de barras do livro pela camera (cadastro de livro).
 *
 * Le o EAN-13 das barras e so aceita ISBN de verdade (978/979 com o digito
 * verificador certo). Para nao errar:
 *  - cada leitura so vale com o codigo grande o bastante na imagem e
 *    varias linhas de varredura concordando (ver utils/barcodeReader.js);
 *  - na camera ao vivo, o MESMO ISBN precisa ser lido em dois quadros
 *    antes de valer (um quadro tremido nao basta);
 *  - codigo de ISSN (977), de partitura ou de etiqueta de loja nunca vira
 *    ISBN: aparece um aviso dizendo o que foi lido e onde procurar o ISBN.
 *    Se o ISSN e o ISBN aparecem juntos na imagem, vale o ISBN. O texto
 *    impresso em volta das barras (ex.: "ISSN 1234-5678" em cima de um
 *    codigo que e de ISBN) nao conta: vale o numero das barras.
 *
 * Sem camera ao vivo (permissao negada, navegador sem suporte), da para
 * mandar uma FOTO do codigo de barras, lida do mesmo jeito.
 *
 * Props:
 *  - open, onClose()
 *  - onDetected(isbn13): ISBN lido; quem abriu fecha o leitor e busca a ficha
 */

// Leituras iguais necessarias e o intervalo maximo entre elas.
const CONFIRM_READS = 2;
const CONFIRM_WINDOW_MS = 2500;
// Maior lado do quadro enviado ao leitor: nitido o bastante para as barras e
// leve para o celular ler varias vezes por segundo.
const FRAME_MAX_SIDE = 1280;
// Pausa entre uma leitura e a proxima (deixa a tela respirar).
const FRAME_GAP_MS = 60;
// Quanto tempo o aviso de "isso nao e ISBN" fica depois de o codigo sair
// da frente da camera.
const NOTICE_HOLD_MS = 4000;

function cameraErrorMessage(error) {
  const name = error?.name || "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return "O navegador não deixou usar a câmera. Libere a câmera para este site (no cadeado ao lado do endereço) e toque em “Tentar de novo”, ou use uma foto do código de barras.";
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") {
    return "Nenhuma câmera foi encontrada neste aparelho. Você pode usar uma foto do código de barras.";
  }
  if (name === "NotReadableError" || name === "AbortError") {
    return "A câmera está sendo usada por outro aplicativo. Feche o outro aplicativo e toque em “Tentar de novo”.";
  }
  return "Não deu para abrir a câmera. Toque em “Tentar de novo” ou use uma foto do código de barras.";
}

// Explica um codigo lido que nao e ISBN (ou "" se nao ha o que dizer).
export function noticeFor(codes) {
  const issn = codes.find((code) => code.kind === "issn");
  if (issn) {
    return (
      "Esse código de barras é do ISSN " +
      issn.issn +
      " (de revista ou coleção), não do ISBN. Procure outro código de barras que comece com 978 ou 979. Se o livro não tiver, digite o ISBN da ficha catalográfica (nas primeiras páginas)."
    );
  }
  if (codes.some((code) => code.kind === "ismn")) {
    return "Esse código de barras é de partitura (ISMN), não de ISBN. Se houver outro código de barras, aponte para ele; se não, digite o ISBN.";
  }
  const other = codes.find((code) => code.kind === "other");
  if (other) {
    // Comecando com 0 quase sempre e leitura tremida/borrada de um codigo de
    // livro (nos testes, 978… borrado virava 0700…), nao etiqueta de loja.
    if (other.code?.startsWith("0")) {
      return "Não consegui ler direito. Segure firme, deixe o código de barras reto e bem iluminado e chegue um pouco mais perto.";
    }
    return "Esse código de barras não parece ser de ISBN (pode ser uma etiqueta de loja). O do livro começa com 978 ou 979 e costuma ficar na contracapa. Se for esse mesmo, segure firme e chegue um pouco mais perto.";
  }
  if (codes.some((code) => code.kind === "small")) {
    return "Chegue mais perto: o código de barras precisa aparecer grande e nítido para a leitura ser confiável.";
  }
  return "";
}

function stopStream(stream) {
  if (stream) stream.getTracks().forEach((track) => track.stop());
}

export default function IsbnScanner({ open, onClose, onDetected }) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const canvasRef = useRef(null);
  const fileRef = useRef(null);
  const onDetectedRef = useRef(onDetected);
  onDetectedRef.current = onDetected;
  const openRef = useRef(open);
  openRef.current = open;
  // Camera escolhida em "Trocar câmera" (null = a de tras, padrao).
  const deviceIdRef = useRef(null);
  // Fim da leitura: depois do primeiro ISBN aceito nada mais e entregue.
  const doneRef = useRef(false);

  const liveSupported =
    typeof navigator !== "undefined" &&
    Boolean(navigator.mediaDevices?.getUserMedia);

  // Camera ao vivo ligada? (false enquanto a pessoa usa uma foto)
  const [wantLive, setWantLive] = useState(liveSupported);
  // Cada "Tentar de novo"/"Trocar câmera" abre a camera outra vez.
  const [session, setSession] = useState(0);
  // starting | live | camera-error | reader-error | paused
  const [status, setStatus] = useState(liveSupported ? "starting" : "paused");
  const [errorText, setErrorText] = useState("");
  const [notice, setNotice] = useState("");
  const [photoBusy, setPhotoBusy] = useState(false);
  const [torch, setTorch] = useState({ supported: false, on: false });
  const [cameras, setCameras] = useState([]);
  const [pageHidden, setPageHidden] = useState(
    typeof document !== "undefined" && document.hidden,
  );
  const msgsRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onVisibility = () => setPageHidden(document.hidden);
    onVisibility();
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [open]);

  // Aviso novo (ISSN, chegue mais perto, erro): no celular deitado ou com
  // fonte grande a camera ocupa a janela toda e o aviso ficaria escondido
  // embaixo; rola so o necessario para ele aparecer.
  useEffect(() => {
    if (!notice && !errorText) return;
    msgsRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [notice, errorText]);

  // Cada abertura comeca do zero.
  useEffect(() => {
    doneRef.current = false;
    deviceIdRef.current = null;
    setNotice("");
    setPhotoBusy(false);
    setWantLive(liveSupported);
    setStatus(liveSupported ? "starting" : "paused");
    setErrorText(
      liveSupported
        ? ""
        : "Este navegador não abre a câmera ao vivo aqui. Use uma foto do código de barras.",
    );
  }, [open, liveSupported]);

  // Abre a camera (e carrega o leitor, em paralelo). A limpeza desliga a
  // camera desta rodada: ao fechar, ao trocar de camera, ao ir para a foto.
  useEffect(() => {
    // Com o app escondido (outra aba, celular bloqueado) a camera fica
    // desligada; volta sozinha quando o app aparece de novo.
    if (!open || !liveSupported || !wantLive || pageHidden) return undefined;
    let cancelled = false;
    let stream = null;

    async function start() {
      setStatus("starting");
      // Abrindo de novo (Tentar de novo, voltar ao app depois de liberar a
      // camera nos ajustes): o erro da tentativa anterior sai da tela.
      setErrorText("");
      setNotice("");
      setTorch({ supported: false, on: false });
      const readerReady = loadBarcodeReader();
      // Sem isso, o leitor falhando antes da camera responder viraria "erro
      // nao tratado" no console; o erro e tratado mais abaixo.
      readerReady.catch(() => {});
      const size = { width: { ideal: 1920 }, height: { ideal: 1080 } };
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: deviceIdRef.current
            ? { deviceId: { exact: deviceIdRef.current }, ...size }
            : { facingMode: { ideal: "environment" }, ...size },
          audio: false,
        });
      } catch (error) {
        if (cancelled) return;
        setErrorText(cameraErrorMessage(error));
        setStatus("camera-error");
        return;
      }
      if (cancelled) {
        stopStream(stream);
        return;
      }
      streamRef.current = stream;
      const track = stream.getVideoTracks()[0];

      // Foco continuo e lanterna, onde o aparelho deixa.
      let caps = {};
      try {
        caps = track?.getCapabilities?.() || {};
      } catch {
        caps = {};
      }
      if (Array.isArray(caps.focusMode) && caps.focusMode.includes("continuous")) {
        track.applyConstraints({ advanced: [{ focusMode: "continuous" }] }).catch(() => {});
      }
      setTorch({ supported: Boolean(caps.torch), on: false });
      track?.addEventListener("ended", () => {
        if (cancelled || doneRef.current) return;
        setErrorText("A câmera foi desligada. Toque em “Tentar de novo”.");
        setStatus("camera-error");
      });

      // Lista as cameras (os nomes so aparecem depois da permissao).
      navigator.mediaDevices
        .enumerateDevices?.()
        .then((devices) => {
          if (!cancelled) {
            setCameras(devices.filter((device) => device.kind === "videoinput"));
          }
        })
        .catch(() => {});

      const video = videoRef.current;
      if (video) {
        video.srcObject = stream;
        await video.play().catch(() => {});
      }

      try {
        await readerReady;
      } catch {
        if (cancelled) return;
        stopStream(stream);
        setErrorText(
          "Não deu para carregar o leitor de código de barras. Confira a internet e toque em “Tentar de novo”.",
        );
        setStatus("reader-error");
        return;
      }
      if (!cancelled) setStatus("live");
    }

    start();
    return () => {
      cancelled = true;
      stopStream(stream);
      if (streamRef.current === stream) streamRef.current = null;
      if (videoRef.current) videoRef.current.srcObject = null;
    };
  }, [open, liveSupported, wantLive, session, pageHidden]);

  // Leitura continua dos quadros da camera.
  useEffect(() => {
    if (!open || status !== "live") return undefined;
    let stopped = false;
    let timer = null;
    const seen = new Map();
    let pending = { text: "", count: 0, at: 0 };

    // Um quadro sim, outro nao: a imagem inteira (reduzida) e o MEIO da
    // imagem na resolucao da camera (onde fica a mira). O meio em resolucao
    // cheia le codigo mais longe/menor; a imagem inteira le codigo fora da
    // mira ou deitado. E duas leituras iguais vindas de recortes diferentes
    // confirmam melhor o numero.
    let frameIndex = 0;
    function grabFrame(video) {
      const width = video.videoWidth;
      const height = video.videoHeight;
      const center = frameIndex++ % 2 === 1;
      const sw = center ? Math.round(width * 0.7) : width;
      const sh = center ? Math.round(height * 0.6) : height;
      const sx = Math.round((width - sw) / 2);
      const sy = Math.round((height - sh) / 2);
      const scale = Math.min(1, FRAME_MAX_SIDE / Math.max(sw, sh));
      if (!canvasRef.current) canvasRef.current = document.createElement("canvas");
      const canvas = canvasRef.current;
      canvas.width = Math.max(1, Math.round(sw * scale));
      canvas.height = Math.max(1, Math.round(sh * scale));
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(video, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
      return ctx.getImageData(0, 0, canvas.width, canvas.height);
    }

    function handle(codes) {
      const now = Date.now();
      const isbns = codes.filter((code) => code.kind === "isbn");
      for (const { isbn } of isbns) {
        const entry = seen.get(isbn);
        const count =
          entry && now - entry.at <= CONFIRM_WINDOW_MS ? entry.count + 1 : 1;
        seen.set(isbn, { count, at: now });
        if (count >= CONFIRM_READS) {
          deliver(isbn);
          return;
        }
      }
      if (isbns.length) return;
      const text = noticeFor(codes);
      if (text) {
        // O aviso so aparece depois de ler o mesmo tipo de codigo duas vezes.
        pending =
          pending.text === text && now - pending.at <= CONFIRM_WINDOW_MS
            ? { text, count: pending.count + 1, at: now }
            : { text, count: 1, at: now };
        if (pending.count >= CONFIRM_READS) setNotice(text);
      } else if (pending.text && now - pending.at > NOTICE_HOLD_MS) {
        pending = { text: "", count: 0, at: 0 };
        setNotice("");
      }
    }

    async function tick() {
      if (stopped) return;
      const video = videoRef.current;
      if (!document.hidden && video && video.readyState >= 2 && video.videoWidth) {
        try {
          const codes = await readBookBarcodes(grabFrame(video));
          if (stopped) return;
          handle(codes);
          if (doneRef.current) return;
        } catch {
          // Um quadro que falha na leitura nao derruba o leitor: segue para
          // o proximo.
        }
      }
      if (!stopped) timer = setTimeout(tick, FRAME_GAP_MS);
    }

    tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
    // deliver so usa refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, status]);

  function deliver(isbn) {
    if (doneRef.current || !openRef.current) return;
    doneRef.current = true;
    try {
      navigator.vibrate?.(80);
    } catch {
      // vibrar e so um extra
    }
    stopStream(streamRef.current);
    streamRef.current = null;
    onDetectedRef.current(isbn);
  }

  function restartLive() {
    setNotice("");
    setErrorText("");
    setWantLive(true);
    setSession((n) => n + 1);
  }

  function switchCamera() {
    if (cameras.length < 2) return;
    const current =
      streamRef.current?.getVideoTracks()[0]?.getSettings?.().deviceId ||
      deviceIdRef.current;
    const index = cameras.findIndex((camera) => camera.deviceId === current);
    deviceIdRef.current = cameras[(index + 1) % cameras.length].deviceId;
    setNotice("");
    setSession((n) => n + 1);
  }

  async function toggleTorch() {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const on = !torch.on;
    try {
      await track.applyConstraints({ advanced: [{ torch: on }] });
      setTorch({ supported: true, on });
    } catch {
      setTorch({ supported: false, on: false });
    }
  }

  function choosePhoto() {
    // Solta a camera ao vivo: no celular, a camera do sistema (para a foto)
    // pode nao abrir com ela ainda presa aqui.
    if (wantLive) {
      setWantLive(false);
      setStatus("paused");
      setNotice("");
      setErrorText("");
    }
    fileRef.current?.click();
  }

  async function onPhoto(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setPhotoBusy(true);
    setNotice("");
    setErrorText("");
    try {
      const codes = await readBookBarcodesFromPhoto(file);
      if (!openRef.current || doneRef.current) return;
      const found = codes.find((code) => code.kind === "isbn");
      if (found) {
        deliver(found.isbn);
        return;
      }
      setErrorText(
        noticeFor(codes) ||
          "Não achei o código de barras nessa foto. Tire de perto, com o código inteiro aparecendo, reto e bem iluminado.",
      );
      // (Foto com o codigo pequeno demais cai no "Chegue mais perto".)
    } catch (error) {
      if (!openRef.current) return;
      setErrorText(
        error?.code === "photo-unreadable"
          ? "Não deu para abrir essa foto (o formato pode não ser aceito pelo navegador, como HEIC). Tente de novo tirando a foto na hora (escolha a câmera ao mandar a foto) ou mande uma foto em JPG ou PNG."
          : "Não deu para carregar o leitor de código de barras. Confira a internet e tente de novo, ou digite o ISBN.",
      );
    } finally {
      setPhotoBusy(false);
    }
  }

  const live = wantLive && (status === "starting" || status === "live");
  const showRetry =
    liveSupported && (!wantLive || status === "camera-error" || status === "reader-error");

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Ler código de barras"
      closeOnBackdrop={false}
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Digitar o ISBN
          </button>
          <button
            type="button"
            className="btn btn--ghost"
            onClick={choosePhoto}
            disabled={photoBusy}
          >
            <IconCamera width={17} height={17} />
            {photoBusy ? "Lendo a foto…" : "Usar uma foto"}
          </button>
        </>
      }
    >
      <div className="scanner">
        <div className={"scanner__view" + (live ? "" : " scanner__view--off")}>
          <video
            ref={videoRef}
            className="scanner__video"
            autoPlay
            playsInline
            muted
          />
          {live && status === "live" ? (
            <div className="scanner__frame" aria-hidden="true">
              <span className="scanner__line" />
            </div>
          ) : null}
          {live && status === "starting" ? (
            <div className="scanner__status">
              <span className="photocut__spin" aria-hidden="true" />
              <p>Abrindo a câmera…</p>
              <p className="scanner__permission">
                Se o navegador perguntar, toque em “Permitir”.
              </p>
            </div>
          ) : null}
          {!live ? (
            <div className="scanner__status">
              {photoBusy ? (
                <>
                  <span className="photocut__spin" aria-hidden="true" />
                  <p>Lendo a foto…</p>
                </>
              ) : (
                <IconBarcode width={44} height={44} />
              )}
            </div>
          ) : null}
        </div>

        {/* Logo abaixo da camera, para nao ficar escondido embaixo no
            celular deitado ou com a fonte grande. */}
        <div
          className="scanner__msgs"
          role="status"
          aria-live="polite"
          ref={msgsRef}
        >
          {notice ? <p className="scanner__notice">{notice}</p> : null}
          {errorText ? <p className="scanner__notice">{errorText}</p> : null}
        </div>

        {live && status === "live" && (torch.supported || cameras.length > 1) ? (
          <div className="scanner__tools">
            {torch.supported ? (
              <button
                type="button"
                className={"btn btn--ghost btn--sm" + (torch.on ? " is-on" : "")}
                aria-pressed={torch.on}
                onClick={toggleTorch}
              >
                <IconFlash width={16} height={16} />
                Lanterna
              </button>
            ) : null}
            {cameras.length > 1 ? (
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={switchCamera}
              >
                <IconCamera width={16} height={16} />
                Trocar câmera
              </button>
            ) : null}
          </div>
        ) : null}

        {live ? (
          <p className="muted scanner__hint">
            Aponte para o código de barras do livro (costuma ficar na
            contracapa). A leitura é automática.
          </p>
        ) : null}

        {showRetry ? (
          <button
            type="button"
            className="btn btn--primary btn--block"
            onClick={restartLive}
            disabled={photoBusy}
          >
            {wantLive ? "Tentar de novo" : "Usar a câmera ao vivo"}
          </button>
        ) : null}

        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          hidden
          onChange={onPhoto}
        />
      </div>
    </Modal>
  );
}
