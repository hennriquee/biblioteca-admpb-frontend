/**
 * Mais icones, no mesmo traco de components/Icons.jsx (24x24, contorno 1.6).
 * Ficam num arquivo a parte (11/12/2026) para nao misturar com mudancas que
 * outras frentes estejam fazendo no Icons.jsx ao mesmo tempo.
 */
const base = {
  width: 22,
  height: 22,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.6,
  strokeLinecap: "round",
  strokeLinejoin: "round",
};

// Clipe (anexar).
export const IconPaperclip = (props) => (
  <svg {...base} {...props}>
    <path d="m20.5 11.5-8.2 8.2a5 5 0 0 1-7.1-7.1l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4l7.8-7.8" />
  </svg>
);

// Microfone (gravar audio).
export const IconMic = (props) => (
  <svg {...base} {...props}>
    <rect x="9" y="3" width="6" height="11" rx="3" />
    <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M9 21h6" />
  </svg>
);

// Quadrado (parar a gravacao).
export const IconStop = (props) => (
  <svg {...base} {...props}>
    <rect x="6.5" y="6.5" width="11" height="11" rx="2" />
  </svg>
);

// Folha com a ponta dobrada (documento).
export const IconFile = (props) => (
  <svg {...base} {...props}>
    <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
    <path d="M14 3v5h5M8.5 13h7M8.5 16.5h5" />
  </svg>
);

// Seta para baixo numa bandeja (baixar).
export const IconDownload = (props) => (
  <svg {...base} {...props}>
    <path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14" />
  </svg>
);

// Rosto sorrindo com um "+" (reagir).
export const IconSmilePlus = (props) => (
  <svg {...base} {...props}>
    <path d="M20.8 11.2A9 9 0 1 1 12.8 3.03" />
    <path d="M8.5 14.5s1.2 1.8 3.5 1.8 3.5-1.8 3.5-1.8M9 9.5h.01M15 9.5h.01M18.5 2.5v5M16 5h5" />
  </svg>
);

// Alfinete de mapa (endereco).
export const IconMapPin = (props) => (
  <svg {...base} {...props}>
    <path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z" />
    <circle cx="12" cy="9.5" r="2.5" />
  </svg>
);

// Seta para a esquerda (voltar).
export const IconArrowLeft = (props) => (
  <svg {...base} {...props}>
    <path d="M19 12H5M11 6l-6 6 6 6" />
  </svg>
);
