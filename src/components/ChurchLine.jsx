import { NO_CHURCH } from "../utils/church.js";

/**
 * A linha da igreja no cartao de uma pessoa (Usuarios, manutencao e a busca de
 * pessoa). Aparece para TODO MUNDO, e nao so para quem e de fora: assim os
 * cartoes ficam todos da mesma altura. Quem e externo ganha o selo na frente.
 */
export default function ChurchLine({ person }) {
  const church = person.church || (person.external ? NO_CHURCH : "");
  return (
    <small className="churchline" title={church}>
      {person.external ? (
        <>
          <span className="chip chip--external">externo</span>{" "}
        </>
      ) : null}
      {church}
    </small>
  );
}
