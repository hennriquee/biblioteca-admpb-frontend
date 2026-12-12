// Regras do ISBN e do codigo de barras do livro (EAN-13).
//
// O codigo de barras de um livro e um EAN-13 do "Bookland": comeca com 978
// ou 979 e os 13 numeros SAO o ISBN-13. Outros prefixos que aparecem em
// livros e revistas e que NAO sao ISBN:
//  - 977: ISSN (revistas, colecoes, series). Ha livros que trazem o ISSN
//    escrito em cima do codigo de barras e o ISBN dentro dele, e outros que
//    tem os dois codigos lado a lado; por isso o leitor decide pelos
//    NUMEROS LIDOS das barras, nunca pelo texto impresso em volta.
//  - 9790: ISMN (partituras).
//  - qualquer outro (789…, etc.): produto comum ou etiqueta de loja.

export function onlyIsbnChars(value) {
  return String(value || "")
    .replace(/[^0-9Xx]/g, "")
    .toUpperCase();
}

// Digito verificador de um EAN-13/ISBN-13 (pesos 1 e 3 alternados).
function ean13Check(first12) {
  let sum = 0;
  for (let i = 0; i < 12; i += 1) {
    sum += Number(first12[i]) * (i % 2 === 0 ? 1 : 3);
  }
  return String((10 - (sum % 10)) % 10);
}

export function isValidEan13(digits) {
  return /^\d{13}$/.test(digits) && ean13Check(digits) === digits[12];
}

// Digito verificador do ISBN-10 (pesos 10..2, modulo 11; 10 vira "X").
function isbn10Check(first9) {
  let sum = 0;
  for (let i = 0; i < 9; i += 1) sum += Number(first9[i]) * (10 - i);
  const check = (11 - (sum % 11)) % 11;
  return check === 10 ? "X" : String(check);
}

export function isValidIsbn10(value) {
  return /^\d{9}[\dX]$/.test(value) && isbn10Check(value) === value[9];
}

// ISBN-13 de verdade: EAN-13 valido com prefixo de livro (978 ou 979, menos
// o 9790, que e partitura).
export function isValidIsbn13(value) {
  return (
    isValidEan13(value) && /^97[89]/.test(value) && !value.startsWith("9790")
  );
}

export function isbn10To13(isbn10) {
  const first12 = "978" + isbn10.slice(0, 9);
  return first12 + ean13Check(first12);
}

// Digito verificador do ISSN (pesos 8..2, modulo 11; 10 vira "X").
function issnCheck(first7) {
  let sum = 0;
  for (let i = 0; i < 7; i += 1) sum += Number(first7[i]) * (8 - i);
  const check = (11 - (sum % 11)) % 11;
  return check === 10 ? "X" : String(check);
}

export function isValidIssn(value) {
  return /^\d{7}[\dX]$/.test(value) && issnCheck(value) === value[7];
}

export function formatIssn(value) {
  return value.slice(0, 4) + "-" + value.slice(4);
}

// O que um codigo de barras lido significa para o cadastro.
//  { kind: "isbn",  isbn }  ISBN-13 pronto para buscar
//  { kind: "issn",  issn }  codigo de ISSN (977…), com o ISSN "XXXX-XXXX"
//  { kind: "ismn" }         partitura (9790…)
//  { kind: "other" }        produto comum, etiqueta de loja…
//  { kind: "invalid" }      numeros que nao fecham a conta (leitura errada)
export function classifyBarcode(text) {
  const digits = String(text || "").replace(/\D/g, "");
  if (!isValidEan13(digits)) return { kind: "invalid" };
  if (digits.startsWith("9790")) return { kind: "ismn" };
  if (/^97[89]/.test(digits)) return { kind: "isbn", isbn: digits };
  if (digits.startsWith("977")) {
    const first7 = digits.slice(3, 10);
    return { kind: "issn", issn: formatIssn(first7 + issnCheck(first7)) };
  }
  return { kind: "other", code: digits };
}

// Escreve o ISBN-13 com os grupos mais comuns no Brasil so para mostrar
// (978-85-…): a ficha continua salvando so os numeros.
export function formatIsbnForDisplay(isbn) {
  if (/^\d{13}$/.test(isbn)) {
    return isbn.slice(0, 3) + "-" + isbn.slice(3, 12) + "-" + isbn.slice(12);
  }
  return isbn;
}

// Confere o ISBN digitado antes de buscar. Nao barra ISBN com digito
// verificador errado (existem livros impressos assim), so avisa; mas barra
// o que claramente nao e ISBN, como o ISSN de 8 numeros.
//  { ok: true, isbn, warning? } | { ok: false, error }
export function checkTypedIsbn(value) {
  const raw = String(value || "").trim();
  const isbn = onlyIsbnChars(raw);
  // "X" so existe na ultima posicao do ISBN-10.
  const misplacedX =
    /X/.test(isbn.slice(0, -1)) || (isbn.length === 13 && isbn.includes("X"));

  if (/^\d{7}[\dX]$/.test(isbn)) {
    return {
      ok: false,
      error:
        "Esse número tem 8 dígitos: parece um ISSN (de revista ou coleção), não o ISBN. " +
        "O ISBN tem 10 ou 13 dígitos e costuma estar no código de barras (começando com 978 ou 979) " +
        "ou na ficha catalográfica, nas primeiras páginas.",
    };
  }
  if ((isbn.length !== 10 && isbn.length !== 13) || misplacedX) {
    return { ok: false, error: "O ISBN precisa ter 10 ou 13 dígitos." };
  }
  if (isbn.length === 13 && /^977/.test(isbn)) {
    return {
      ok: false,
      error:
        "Esse número começa com 977: é o código do ISSN (de revista ou coleção), não o ISBN. " +
        "Procure o número que começa com 978 ou 979.",
    };
  }
  const valid = isbn.length === 10 ? isValidIsbn10(isbn) : isValidIsbn13(isbn);
  if (!valid) {
    return {
      ok: true,
      isbn,
      warning:
        "Confira o ISBN: algum número pode ter sido digitado errado (a conta do último dígito não fecha).",
    };
  }
  return { ok: true, isbn };
}
