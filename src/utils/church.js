/**
 * Igreja e endereco na ficha da pessoa. Usado nas tres telas que editam uma
 * ficha (Usuarios / Novo emprestimo, Minha conta e manutencao), junto com os
 * campos em components/ChurchAddressFields.jsx.
 */

// A nossa igreja: e a de todo mundo que nao esta marcado como externo.
// (O servidor tem a mesma constante em backend/src/services/people.js.)
export const LOCAL_CHURCH = "ADMP Bairro Brasil";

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

// O que falta para salvar ("" = nada).
export function churchError(form) {
  if (form.external && !form.church.trim()) {
    return "Informe de qual igreja a pessoa é.";
  }
  return "";
}

// A parte de igreja e endereco do pedido de salvar.
export function churchBody(form) {
  return {
    external: form.external,
    church: form.external ? form.church : "",
    address: form.address,
  };
}
