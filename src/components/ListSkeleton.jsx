/**
 * Esqueleto de lista: aparece NO LUGAR da lista assim que um filtro muda.
 * Assim a pessoa nunca ve itens do filtro anterior enquanto o novo carrega.
 *
 * `children` troca o texto de espera (ex.: aviso de servidor acordando).
 * `variant`: "books" (padrao) desenha a capa retangular do acervo; "people"
 * desenha a foto redonda e o numero da tela de Usuarios - a mesma forma do
 * `.personrow` de verdade, para a lista nao "pular" quando ele chega. Nela,
 * `lines` e quantas linhas pequenas vem embaixo do nome (WhatsApp, igreja e
 * emprestimos) e `actions` desenha os botoes da linha (tela de manutencao).
 */
export default function ListSkeleton({
  label = "Carregando…",
  children,
  variant = "books",
  lines = 3,
  actions = false,
}) {
  if (variant === "people") {
    return (
      <div className={actions ? "devgroup" : "peopleskel"}>
        <ul className="peoplelist" aria-hidden="true">
          {[0, 1, 2, 3, 4].map((index) => (
            <li key={index} className="personrow pub__skelrow">
              <span className="pubskel pubskel__code" />
              <span className="pubskel pubskel__avatar" />
              <span className="personrow__text">
                <span className="pubskel pubskel__line pubskel__line--lg" />
                {Array.from({ length: lines }, (_, line) => (
                  <span key={line} className="pubskel pubskel__line" />
                ))}
              </span>
              {actions ? (
                <span className="devrow__actions">
                  <span className="pubskel pubskel__btn" />
                  <span className="pubskel pubskel__btn" />
                </span>
              ) : null}
            </li>
          ))}
        </ul>
        <p className="muted pub__wait" role="status">
          {children || label}
        </p>
      </div>
    );
  }

  return (
    <>
      <ul className="booklist" aria-hidden="true">
        {[0, 1, 2, 3, 4].map((index) => (
          <li key={index} className="bookrow pub__skelrow">
            <span className="pubskel pubskel__cover" />
            <span className="bookrow__text">
              <span className="pubskel pubskel__line pubskel__line--lg" />
              <span className="pubskel pubskel__line" />
              <span className="pubskel pubskel__line pubskel__line--sm" />
            </span>
          </li>
        ))}
      </ul>
      <p className="muted pub__wait" role="status">
        {children || label}
      </p>
    </>
  );
}
