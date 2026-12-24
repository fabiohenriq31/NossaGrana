/**
 * Regras das telas que chegam em arquivo separado. A busca pode falhar (sem
 * internet, ou versão nova publicada com a página aberta) e tem de poder
 * recomeçar sem apagar o que a pessoa digitou.
 */
export interface PartFile<T> {
  /** o conteúdo do arquivo, se já chegou */
  ready(): T | null;
  /** depois de uma falha, chamar de novo busca o arquivo outra vez */
  load(): Promise<T>;
}
export function partFile<T>(get: () => Promise<T>): PartFile<T> {
  let content: T | null = null,
    waiting: Promise<T> | null = null,
    unstyled: unknown = null;
  return {
    ready: () => content,
    load() {
      // o Vite não busca de novo um CSS que falhou: a tela viria sem estilo.
      // Aqui só recarregar a página resolve
      if (unstyled) return Promise.reject(unstyled);
      return (waiting ??= get().then(
        (value) => (content = value),
        (e) => {
          waiting = null;
          if (/preload CSS/i.test(String((e as Error)?.message))) unstyled = e;
          throw e;
        },
      ));
    },
  };
}

const KEY = "ng-reload",
  WAIT_MS = 60000;
export interface ReloadState {
  /** a pessoa tocou em "Tentar novamente" */
  asked: boolean;
  online: boolean;
  typed: boolean;
  last: number;
  now: number;
}
/** Sozinha, a página recarrega no máximo uma vez por minuto. */
export const canReload = (s: ReloadState) =>
  s.online && !s.typed && (s.asked || s.now - s.last >= WAIT_MS);

type Field = Pick<HTMLInputElement, "type" | "value" | "isConnected"> & {
  closest(selector: string): unknown;
};
const PICKED = ["checkbox", "radio", "file", "select-one", "select-multiple"];
/** Há algo preenchido em um campo que ainda está na tela? */
export const hasTyped = (fields: Iterable<Field>, ignoreSearch = false) =>
  [...fields].some(
    (f) =>
      f.isConnected &&
      (PICKED.includes(f.type) || !!f.value) &&
      !(ignoreSearch && f.closest(".global-search")),
  );

const touched = new Set<Field>();
export function watchTyping() {
  const note = (e: Event) => {
    for (const f of touched) if (!f.isConnected) touched.delete(f);
    if (e.target instanceof Element && "value" in e.target)
      touched.add(e.target as HTMLInputElement);
  };
  document.addEventListener("input", note, true);
  document.addEventListener("change", note, true);
}

/** Recarrega se for seguro. Só chame quando a pessoa precisa da tela. */
export async function reloadIfSafe(asked: boolean, needed: () => boolean) {
  const safe = () =>
    needed() &&
    canReload({
      asked,
      online: navigator.onLine,
      typed: hasTyped(touched, asked),
      last: Number(sessionStorage.getItem(KEY)),
      now: Date.now(),
    });
  if (!safe()) return false;
  // sem resposta do site, recarregar trocaria o aviso pelo erro do navegador
  const up = await fetch("/", {
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  }).then(
    (r) => r.ok,
    () => false,
  );
  if (!up || !safe()) return false;
  sessionStorage.setItem(KEY, String(Date.now()));
  window.location.reload();
  return true;
}
