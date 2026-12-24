/**
 * Esqueleto de FORMULARIO: entra no lugar de uma tela de EDICAO enquanto os
 * dados dela nao chegam (ex.: Configuracoes > Minha conta).
 *
 * Por que nao serve o ListSkeleton: ele desenha linhas com capa e espaco de
 * titulo, ou seja, promete uma LISTA de itens - e o que aparece depois e um
 * formulario, que nao tem nada a ver. O esqueleto precisa ter a forma do que
 * esta chegando: a foto redonda, os campos e o botao de salvar.
 *
 * As classes .pubskel e .pub__wait sao as mesmas do esqueleto de lista (o
 * brilho e o texto de espera): o prefixo nasceu no acervo publico, mas as duas
 * valem para qualquer tela - e melhor reaproveitar do que ter dois brilhos
 * parecidos para manter.
 *
 * Props:
 *  - label: o texto de espera que fica embaixo
 *  - fields: quantos campos desenhar (padrao 4)
 *  - hints: { indice do campo (0 = o primeiro): texto da dica de verdade }. O
 *    texto fica invisivel, so para a sombra quebrar em duas linhas no celular
 *    onde a dica quebra - e o que faz o formulario entrar no lugar sem a tela
 *    dar um salto
 *  - checks: { indice do campo: texto } da caixinha de marcar que vem embaixo
 *    (ex.: o "Externo" da igreja), invisivel pelo mesmo motivo
 *  - tall: indices dos campos de duas linhas (ex.: o endereco)
 *  - photo: desenhar a foto redonda no topo (padrao sim)
 */
export default function FormSkeleton({
  label = "Carregando…",
  fields = 4,
  hints = {},
  checks = {},
  tall = [],
  photo = true,
}) {
  return (
    <>
      <div className="card form formskel" aria-hidden="true">
        {photo ? (
          <div className="formskel__photo">
            <span className="pubskel formskel__avatar" />
          </div>
        ) : null}

        {Array.from({ length: fields }, (_, index) => (
          <div key={index} className="formskel__field">
            <span className="pubskel formskel__label" />
            <span
              className={
                "pubskel formskel__input" +
                (tall.includes(index) ? " formskel__input--tall" : "")
              }
            />
            {checks[index] ? (
              <span className="formskel__check">
                <span className="pubskel formskel__box" />
                <span className="pubskel formskel__checktext">
                  {checks[index]}
                </span>
              </span>
            ) : null}
            {hints[index] ? (
              <span className="pubskel formskel__hint">{hints[index]}</span>
            ) : null}
          </div>
        ))}

        <span className="pubskel formskel__button" />
      </div>
      <p className="muted pub__wait" role="status">
        {label}
      </p>
    </>
  );
}
