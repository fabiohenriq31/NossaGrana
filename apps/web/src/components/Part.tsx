import { useEffect, useState, type ComponentType, type ReactNode } from "react";
import { partFile, reloadIfSafe } from "@/lib/part";
import EntryError from "@/pages/EntryError";

/**
 * Tela em arquivo separado que nunca vira tela em branco. Usada no lugar de
 * `lazy`, que guarda a falha e não deixa buscar o arquivo de novo.
 */
export function part<P extends object>(
  get: () => Promise<ComponentType<P>>,
  {
    fallback = null,
    inApp = false,
    quiet = false,
  }: {
    fallback?: ReactNode;
    /** aparece dentro do menu do app, não na página toda */
    inApp?: boolean;
    /** acessório: se falhar, tenta mais tarde sem avisar */
    quiet?: boolean;
  } = {},
) {
  // dentro de um objeto porque um componente é uma função
  const file = partFile(() => get().then((Screen) => ({ Screen })));
  function Part(props: P) {
    const [content, setContent] = useState(file.ready),
      [failed, setFailed] = useState(false),
      [attempt, setAttempt] = useState(0);
    useEffect(() => {
      if (content) return;
      let gone = false,
        timer = 0;
      file.load().then(
        (value) => !gone && setContent(value),
        async () => {
          if (gone) return;
          if (quiet)
            timer = window.setTimeout(() => setAttempt((n) => n + 1), 5000);
          else if (!(await reloadIfSafe(attempt > 0, () => !gone)) && !gone)
            setFailed(true);
        },
      );
      return () => {
        gone = true;
        clearTimeout(timer);
      };
    }, [content, attempt]);
    if (content) return <content.Screen {...props} />;
    if (!failed) return fallback;
    return (
      <EntryError
        inApp={inApp}
        text="Esta tela não abriu. Confira a internet e tente de novo."
        retry={() => {
          setFailed(false);
          setAttempt((n) => n + 1);
        }}
      />
    );
  }
  /** Adianta o arquivo em silêncio: falhar aqui não muda nada na tela. */
  const preload = () => void file.load().catch(() => {});
  return Object.assign(Part, { preload });
}
