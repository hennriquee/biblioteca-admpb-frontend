// Leitor de codigo de barras (ZXing-C++ em WebAssembly, pacote zxing-wasm).
//
// Carregado so quando o administrador abre a camera do cadastro: o leitor
// pesa ~1 MB e nao entra na abertura do app. O arquivo .wasm vem do proprio
// site (o padrao do pacote seria buscar num CDN de fora), entao funciona
// igual em qualquer rede que abra o app.
import wasmUrl from "zxing-wasm/reader/zxing_reader.wasm?url";
import { classifyBarcode } from "./isbn.js";

// So o EAN-13 (o formato do codigo de barras de livro). Ler um formato so
// deixa a leitura mais rapida e evita confundir com outros codigos da capa.
// O "add-on" de 5 numeros ao lado (preco, em alguns livros) e ignorado.
const READER_OPTIONS = {
  formats: ["EAN13"],
  tryHarder: true,
  tryRotate: true,
  tryInvert: true,
  tryDownscale: true,
  eanAddOnSymbol: "Ignore",
  maxNumberOfSymbols: 4,
  // Quantas linhas de varredura do MESMO codigo precisam concordar na
  // imagem (o padrao e 2). Nos testes, leituras com numero errado que ainda
  // fechavam o digito verificador vinham sempre de poucas linhas.
  minLineCount: 5,
};

// Largura minima de cada barra fina na imagem lida, em pixels. Abaixo disso
// (codigo pequeno/longe demais) a leitura pode trocar numeros e ainda fechar
// a conta do digito verificador: nos testes, TODAS as leituras erradas
// tinham menos de ~1,35 px por barra. Codigo assim nao vale: o leitor pede
// para aproximar.
const MIN_MODULE_PX = 1.6;
// Um EAN-13 tem 95 barras finas (modulos) de ponta a ponta.
const EAN13_MODULES = 95;

// Tempo maximo para baixar e montar o leitor (internet lenta da igreja).
const LOAD_TIMEOUT_MS = 30000;

// O download em andamento (ou ja pronto). Separado do prazo: quando o prazo
// estoura, a pessoa ve o erro e pode tentar de novo, mas o download NAO
// recomeca do zero; a nova tentativa espera o mesmo download (internet
// lenta ainda chega la).
let loading = null;
let loadingSince = 0;
// Download parado ha mais que isso (conexao que travou de vez): a proxima
// tentativa desiste dele e comeca outro.
const STUCK_MS = 3 * 60 * 1000;

function startLoading() {
  let zxingRef = null;
  loadingSince = Date.now();
  loading = (async () => {
    const zxing = await import("zxing-wasm/reader");
    zxingRef = zxing;
    await zxing.prepareZXingModule({
      overrides: {
        locateFile: (path, prefix) =>
          path.endsWith(".wasm") ? wasmUrl : prefix + path,
      },
      fireImmediately: true,
    });
    return zxing;
  })();
  const mine = loading;
  let ready = false;
  loading = mine.then(
    (zxing) => {
      ready = true;
      return zxing;
    },
    (error) => {
      // Falhou de verdade (sem internet na hora): a proxima tentativa baixa
      // de novo. O pacote guarda a montagem que falhou; sem limpar, toda
      // nova tentativa devolveria o mesmo erro.
      if (loading === tracked) loading = null;
      if (zxingRef) zxingRef.purgeZXingModule();
      throw error;
    },
  );
  const tracked = loading;
  tracked.isReady = () => ready;
  return tracked;
}

// Carrega o leitor (uma vez so), com prazo para a tela nao esperar para
// sempre.
export function loadBarcodeReader() {
  if (loading && !loading.isReady() && Date.now() - loadingSince > STUCK_MS) {
    loading = null;
  }
  const current = loading || startLoading();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(
      () => reject(new Error("O leitor demorou demais para carregar.")),
      LOAD_TIMEOUT_MS,
    );
  });
  return Promise.race([current, timeout]).finally(() => clearTimeout(timer));
}

function barcodeLength(position) {
  if (!position) return 0;
  const { topLeft, topRight, bottomLeft, bottomRight } = position;
  // Linear: as pontas esquerda e direita das linhas lidas.
  return Math.max(
    Math.hypot(topRight.x - topLeft.x, topRight.y - topLeft.y),
    Math.hypot(bottomRight.x - bottomLeft.x, bottomRight.y - bottomLeft.y),
  );
}

function readable(results) {
  return results
    .filter((result) => result.isValid && result.format === "EAN13")
    .map((result) => {
      const modulePx = barcodeLength(result.position) / EAN13_MODULES;
      // Pequeno demais para confiar no numero: so serve para pedir
      // "chegue mais perto".
      if (modulePx < MIN_MODULE_PX) return { kind: "small" };
      return classifyBarcode(result.text);
    });
}

// Le os codigos de barras de um quadro da camera (ImageData) e devolve cada
// um ja classificado (ver classifyBarcode; "small" = pequeno demais).
export async function readBookBarcodes(imageData) {
  const zxing = await loadBarcodeReader();
  return readable(await zxing.readBarcodes(imageData, READER_OPTIONS));
}

// Abre uma foto (arquivo) pelo proprio navegador, que ja aplica a rotacao da
// camera do celular e entende os formatos que ele abre, e devolve os pixels.
// Foto muito grande e reduzida: o codigo de barras continua legivel e a
// leitura nao trava o celular.
const PHOTO_MAX_SIDE = 2400;
// Segunda leitura da foto, menor, para conferir.
const PHOTO_CHECK_SIDE = 1400;

function unreadablePhoto() {
  const error = new Error("Não deu para abrir essa foto.");
  error.code = "photo-unreadable";
  return error;
}

// Abre a foto UMA vez e devolve os pixels nos tamanhos pedidos (maior lado).
async function photoToImageData(file, sides) {
  let source;
  let release = () => {};
  try {
    source = await createImageBitmap(file, { imageOrientation: "from-image" });
    release = () => source.close?.();
  } catch {
    const url = URL.createObjectURL(file);
    release = () => URL.revokeObjectURL(url);
    try {
      source = await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(unreadablePhoto());
        img.src = url;
      });
    } catch (error) {
      release();
      throw error;
    }
  }
  try {
    const width = source.naturalWidth || source.width;
    const height = source.naturalHeight || source.height;
    if (!width || !height) throw unreadablePhoto();
    return sides.map((maxSide) => {
      const scale = Math.min(1, maxSide / Math.max(width, height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
      return ctx.getImageData(0, 0, canvas.width, canvas.height);
    });
  } finally {
    release();
  }
}

// Le os codigos de barras de uma foto tirada/escolhida. Uma foto e uma
// imagem so (na camera ao vivo sao dois quadros que precisam concordar),
// entao ela e lida em dois tamanhos: se as duas leituras acharem ISBNs
// DIFERENTES, nenhum vale (a pessoa tira outra foto ou usa a camera).
// Erro com code "photo-unreadable" = o navegador nao abre esse arquivo.
export async function readBookBarcodesFromPhoto(file) {
  const [big, small] = await photoToImageData(file, [PHOTO_MAX_SIDE, PHOTO_CHECK_SIDE]);
  const codes = await readBookBarcodes(big);
  if (!codes.some((code) => code.kind === "isbn")) return codes;
  const check = await readBookBarcodes(small);
  const isbns = new Set(
    [...codes, ...check].filter((code) => code.kind === "isbn").map((code) => code.isbn),
  );
  if (isbns.size > 1) {
    return codes.map((code) => (code.kind === "isbn" ? { kind: "small" } : code));
  }
  return codes;
}
