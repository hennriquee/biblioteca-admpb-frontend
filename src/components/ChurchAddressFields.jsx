import { useRef } from "react";
import { flushSync } from "react-dom";
import {
  EXTERNAL_LABEL,
  LOCAL_CHURCH,
  MAX_ADDRESS_LENGTH,
  MAX_CHURCH_LENGTH,
} from "../utils/church.js";

/**
 * Os campos "Igreja" e "Endereço" da ficha de uma pessoa, iguais nas tres
 * telas que editam uma ficha: PersonFormModal (Usuarios e Novo emprestimo),
 * Minha conta e manutencao.
 *
 * A igreja comeca sendo a nossa e o campo fica travado. Marcar "Externo" abre
 * o campo, vazio e ja com o cursor, para digitar de qual igreja a pessoa e -
 * ou deixar vazio, se nao for de nenhuma. Desmarcar volta para a nossa.
 *
 * Props:
 *  - idPrefix: diferencia os ids quando ha dois formularios na mesma pagina
 *  - form: { external, church, address } (ver utils/church.js)
 *  - onChange(mudancas): so os campos que mudaram
 */
export default function ChurchAddressFields({ idPrefix, form, onChange }) {
  const churchRef = useRef(null);
  const churchId = idPrefix + "-church";
  const addressId = idPrefix + "-address";

  function toggleExternal(event) {
    const external = event.target.checked;
    // flushSync: o campo destrava ja, e o foco acontece ainda dentro do toque -
    // no iPhone, foco dado depois nao abre o teclado.
    flushSync(() => onChange({ external }));
    if (external) churchRef.current?.focus();
  }

  return (
    <>
      <div className="field">
        <label className="field__label" htmlFor={churchId}>
          Igreja
        </label>
        <input
          id={churchId}
          ref={churchRef}
          className={form.external ? undefined : "field__locked"}
          value={form.external ? form.church : LOCAL_CHURCH}
          placeholder="Ex.: Igreja Batista Central"
          maxLength={MAX_CHURCH_LENGTH}
          autoComplete="off"
          readOnly={!form.external}
          aria-describedby={form.external ? churchId + "-hint" : undefined}
          onChange={(event) => onChange({ church: event.target.value })}
        />
        <label className="field__check">
          <input
            type="checkbox"
            checked={form.external}
            onChange={toggleExternal}
          />
          <span>{EXTERNAL_LABEL}</span>
        </label>
        {form.external ? (
          <small id={churchId + "-hint"} className="field__hint">
            Se a pessoa não é de nenhuma igreja, deixe o campo vazio.
          </small>
        ) : null}
      </div>

      <div className="field">
        <label className="field__label" htmlFor={addressId}>
          Endereço (opcional)
        </label>
        <textarea
          id={addressId}
          value={form.address}
          placeholder="Rua, número, bairro e cidade"
          rows={2}
          maxLength={MAX_ADDRESS_LENGTH}
          autoComplete="off"
          onChange={(event) => onChange({ address: event.target.value })}
        />
      </div>
    </>
  );
}
