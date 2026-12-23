import { useEffect, useRef } from "react";

/**
 * Fim da lista de livros (Acervo e Catalogo publico): chegando aqui com a
 * rolagem, a proxima leva vem sozinha, com os pontinhos pulando (os mesmos dos
 * cartoes da Inicio, maiores). So desenhe enquanto houver mais livros.
 *
 * - loading: uma leva esta vindo
 * - paused: a lista esta sendo recarregada (espera para pedir a proxima)
 * - failed: a ultima leva falhou. Para de tentar sozinho (senao ficaria
 *   pedindo sem parar com a internet fora) e mostra "Tentar de novo".
 * - onLoad(): pede a proxima leva
 */
export default function AutoLoadMore({ loading, paused, failed, onLoad }) {
  const ref = useRef(null);
  const onLoadRef = useRef(onLoad);
  useEffect(() => {
    onLoadRef.current = onLoad;
  });

  // Observa de novo a cada leva que termina: se os pontinhos continuam na tela
  // (tela alta), a seguinte ja e pedida.
  const idle = !loading && !paused && !failed;
  useEffect(() => {
    if (!idle || !ref.current) return undefined;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      onLoadRef.current();
    });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [idle]);

  return (
    <div className="loadmore" ref={ref}>
      {failed ? (
        <button type="button" className="btn btn--ghost" onClick={onLoad}>
          Tentar de novo
        </button>
      ) : (
        <span className="dots dots--big" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
      )}
      <span className="sr-only" role="status">
        {loading ? "Carregando mais livros" : ""}
      </span>
    </div>
  );
}
