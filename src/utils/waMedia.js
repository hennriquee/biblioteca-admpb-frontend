import { useEffect, useState } from "react";
import { apiBlob } from "../api/client.js";

/**
 * ARQUIVOS DAS CONVERSAS DO WHATSAPP (desde 11/12/2026).
 *
 * - Foto do perfil, foto, figurinha, audio, video e documento vem da API com
 *   o login do painel (apiBlob) e viram enderecos locais (blob:), guardados
 *   aqui para nao baixar de novo a cada vez que a tela desenha.
 * - Para ENVIAR, o arquivo e preparado no aparelho como o proprio WhatsApp
 *   faz: a foto e reduzida (lado maior 1600 px, JPEG), sai uma miniatura
 *   pequena, o video informa duracao e tamanho, e a mensagem de voz leva a
 *   "onda" (64 valores) que o WhatsApp desenha no audio.
 */

const MB = 1024 * 1024;
export const LIMITS = {
  image: 30 * MB, // a foto original (ela e reduzida antes de subir)
  video: 15 * MB,
  document: 15 * MB,
  voiceSeconds: 15 * 60,
};

// ---------- Cache dos arquivos (endereco blob:) ----------

const cache = new Map(); // caminho -> { url, at } | { promise }
const MAX_CACHED = 150;

function remember(path, url) {
  cache.set(path, { url, at: Date.now() });
  if (cache.size > MAX_CACHED) {
    // Os mais antigos saem (o endereco local deles e liberado).
    const oldest = [...cache.entries()].filter(([, v]) => v.url).sort((a, b) => a[1].at - b[1].at);
    for (const [key, value] of oldest.slice(0, cache.size - MAX_CACHED)) {
      URL.revokeObjectURL(value.url);
      cache.delete(key);
    }
  }
}

/** O endereco local (blob:) do arquivo da API, baixando so uma vez. */
export function loadBlobUrl(path) {
  const hit = cache.get(path);
  if (hit?.url) {
    hit.at = Date.now();
    return Promise.resolve(hit.url);
  }
  if (hit?.promise) return hit.promise;
  const promise = apiBlob(path)
    .then((blob) => {
      const url = URL.createObjectURL(blob);
      remember(path, url);
      return url;
    })
    .catch((error) => {
      cache.delete(path);
      throw error;
    });
  cache.set(path, { promise });
  return promise;
}

export function cachedBlobUrl(path) {
  return path ? cache.get(path)?.url || "" : "";
}

/** { url, error } do arquivo; path vazio = nada a buscar. */
export function useBlobUrl(path) {
  const [state, setState] = useState(() => ({ url: cachedBlobUrl(path), error: "" }));
  useEffect(() => {
    if (!path) {
      setState({ url: "", error: "" });
      return undefined;
    }
    const ready = cachedBlobUrl(path);
    if (ready) {
      setState({ url: ready, error: "" });
      return undefined;
    }
    let alive = true;
    setState({ url: "", error: "" });
    loadBlobUrl(path)
      .then((url) => alive && setState({ url, error: "" }))
      .catch((error) => alive && setState({ url: "", error: error.message || "Não foi possível abrir." }));
    return () => {
      alive = false;
    };
  }, [path]);
  return state;
}

/** Foto do perfil do WhatsApp da conversa (so quando o cadastro nao tem). */
export function useChatAvatar(chat) {
  const path =
    chat && !chat.person?.photo && chat.avatar
      ? "/api/whatsapp/chats/" + chat._id + "/avatar?v=" + encodeURIComponent(chat.avatar)
      : "";
  const { url } = useBlobUrl(path);
  return chat?.person?.photo || url || "";
}

export function mediaPath(messageId) {
  return "/api/whatsapp/media/" + messageId;
}

// ---------- Salvar no aparelho ----------

/**
 * Baixa o arquivo para o aparelho (nunca abre numa aba: um documento que
 * chegou pelo WhatsApp e coisa de fora e nao roda dentro do painel).
 */
export async function saveToDevice(messageId, fileName) {
  const blob = await apiBlob(mediaPath(messageId) + "?download=1");
  const safe = new Blob([blob], { type: "application/octet-stream" });
  const url = URL.createObjectURL(safe);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName || "arquivo";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30 * 1000);
}

// ---------- Textos ----------

export function formatSize(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return n + " B";
  if (n < MB) return Math.round(n / 1024) + " KB";
  return (n / MB).toFixed(n < 10 * MB ? 1 : 0).replace(".", ",") + " MB";
}

export function formatSeconds(value) {
  const total = Math.max(0, Math.round(Number(value) || 0));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m + ":" + String(s).padStart(2, "0");
}

// ---------- Preparar para enviar ----------

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("toBlob"))), type, quality);
  });
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function loadImage(file) {
  if (typeof createImageBitmap === "function") {
    try {
      return await createImageBitmap(file, { imageOrientation: "from-image" });
    } catch {
      /* navegador sem a opcao, ou formato que ele nao le assim: tenta a <img> */
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function drawScaled(source, width, height, maxSide) {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d");
  // (fundo branco: PNG transparente vira JPEG sem fundo preto)
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

// Miniatura que vai junto (o WhatsApp mostra enquanto o arquivo carrega).
async function thumbOf(source, width, height) {
  const canvas = drawScaled(source, width, height, 96);
  return blobToBase64(await canvasToBlob(canvas, "image/jpeg", 0.6));
}

export class PrepareError extends Error {}

/** Foto: JPEG de ate 1600 px no lado maior (como o WhatsApp manda). */
export async function prepareImage(file) {
  if (file.size > LIMITS.image) throw new PrepareError("Foto grande demais.");
  let source;
  try {
    source = await loadImage(file);
  } catch {
    throw new PrepareError("Não foi possível abrir essa foto. Escolha outra (JPG ou PNG).");
  }
  const width = source.width;
  const height = source.height;
  if (!width || !height) throw new PrepareError("Não foi possível abrir essa foto.");
  const canvas = drawScaled(source, width, height, 1600);
  const blob = await canvasToBlob(canvas, "image/jpeg", 0.82);
  const thumb = await thumbOf(source, width, height);
  source.close?.();
  return {
    sendAs: "image",
    blob,
    previewUrl: URL.createObjectURL(blob),
    width: canvas.width,
    height: canvas.height,
    thumb,
    fileName: "",
    mime: "image/jpeg",
  };
}

/** Video: so MP4 (o que todo aparelho toca), com a primeira imagem e a duracao. */
export async function prepareVideo(file) {
  if (file.type !== "video/mp4") {
    throw new PrepareError("Só dá para enviar vídeo em MP4. Envie como documento.");
  }
  if (file.size > LIMITS.video) throw new PrepareError("Vídeo grande demais (até 15 MB). Envie um menor.");
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.src = url;
  try {
    await new Promise((resolve, reject) => {
      video.onloadeddata = resolve;
      video.onerror = () => reject(new Error("video"));
      setTimeout(() => reject(new Error("timeout")), 15000);
    });
    const at = Math.min(0.5, (video.duration || 1) / 2);
    await new Promise((resolve) => {
      video.onseeked = resolve;
      video.currentTime = at;
      setTimeout(resolve, 3000);
    });
    const width = video.videoWidth;
    const height = video.videoHeight;
    const thumb = width && height ? await thumbOf(video, width, height) : "";
    return {
      sendAs: "video",
      blob: file,
      previewUrl: url,
      width,
      height,
      seconds: Math.round(video.duration || 0),
      thumb,
      fileName: "",
      mime: "video/mp4",
    };
  } catch {
    URL.revokeObjectURL(url);
    throw new PrepareError("Não foi possível abrir esse vídeo. Envie como documento.");
  }
}

// Programas e afins: o servidor recusa (o painel avisa antes).
const BLOCKED = /\.(exe|msi|bat|cmd|com|scr|pif|vbs|vbe|js|jse|wsf|wsh|ps1|psm1|jar|apk|aab|ipa|dmg|pkg|deb|rpm|sh|run|reg|lnk|hta|cpl|dll|sys)$/i;

export function prepareDocument(file) {
  if (file.size > LIMITS.document) throw new PrepareError("Arquivo grande demais (até 15 MB).");
  if (BLOCKED.test(file.name || "")) throw new PrepareError("Por segurança, esse tipo de arquivo não é enviado.");
  return {
    sendAs: "document",
    blob: file,
    previewUrl: "",
    fileName: file.name || "documento",
    mime: file.type || "application/octet-stream",
    size: file.size,
  };
}

// ---------- Mensagem de voz ----------

/** O formato que o navegador grava (o melhor para o WhatsApp primeiro). */
export function recorderMime() {
  if (typeof MediaRecorder === "undefined") return null;
  const options = ["audio/ogg;codecs=opus", "audio/webm;codecs=opus", "audio/mp4", "audio/webm"];
  return options.find((type) => MediaRecorder.isTypeSupported?.(type)) || "";
}

export function canRecord() {
  return Boolean(navigator.mediaDevices?.getUserMedia) && recorderMime() !== null;
}

/**
 * A "onda" da mensagem de voz: 64 valores de 0 a 100 (como o WhatsApp
 * desenha), em base64. Sem como ler o audio, null (vai sem).
 */
export async function waveformOf(blob) {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  const ctx = new Ctx();
  try {
    const buffer = await ctx.decodeAudioData(await blob.arrayBuffer());
    const data = buffer.getChannelData(0);
    const samples = 64;
    const block = Math.max(1, Math.floor(data.length / samples));
    const levels = [];
    for (let i = 0; i < samples; i += 1) {
      let sum = 0;
      const start = i * block;
      const end = Math.min(data.length, start + block);
      for (let j = start; j < end; j += 1) sum += data[j] * data[j];
      levels.push(Math.sqrt(sum / Math.max(1, end - start)));
    }
    const max = Math.max(...levels, 1e-6);
    const bytes = new Uint8Array(levels.map((v) => Math.max(0, Math.min(100, Math.round((v / max) * 100)))));
    let text = "";
    bytes.forEach((b) => {
      text += String.fromCharCode(b);
    });
    return { waveform: btoa(text), seconds: buffer.duration };
  } catch {
    return null;
  } finally {
    ctx.close?.();
  }
}

/** Os 64 valores (0-100) de uma "onda" em base64, para desenhar. */
export function decodeWaveform(value) {
  if (!value) return null;
  try {
    const text = atob(value);
    if (text.length !== 64) return null;
    return Array.from(text, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}
