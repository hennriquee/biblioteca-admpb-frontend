/**
 * Igreja e endereco na ficha da pessoa. Usado nas tres telas que editam uma
 * ficha (Usuarios / Novo emprestimo, Minha conta e manutencao), junto com os
 * campos em components/ChurchAddressFields.jsx.
 */

// A nossa igreja: e a de todo mundo que nao esta marcado como externo.
// (O servidor tem a mesma constante em backend/src/services/people.js.)
export const LOCAL_CHURCH = "ADMP Bairro Brasil";

// No lugar do nome da igreja, nas listas, de quem e externo e nao tem igreja.
export const NO_CHURCH = "sem igreja";

// O texto da caixinha (a sombra de carregamento usa o mesmo).
export const EXTERNAL_LABEL = "Externo (não é da nossa igreja)";

export const MAX_CHURCH_LENGTH = 80;
export const MAX_ADDRESS_LENGTH = 200;

// Como a ficha entra no formulario. "church" guarda so a igreja de FORA: ela
// continua ali se o "externo" for desmarcado sem querer e marcado de novo.
export function churchForm(person) {
  return {
    external: Boolean(person?.external),
    church: person?.external ? person.church || "" : "",
    address: person?.address || "",
  };
}

// A parte de igreja e endereco do pedido de salvar.
export function churchBody(form) {
  return {
    external: form.external,
    church: form.external ? form.church : "",
    address: form.address,
  };
}
