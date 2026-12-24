import { Inbox } from "lucide-react";

/**
 * Aviso de que o servidor não respondeu ou uma tela não carregou. Vai junto com
 * a Home, sem depender de outro arquivo: por isso não usa `common` nem `Button`.
 */
export default function EntryError({
  text,
  retry,
  inApp,
}: {
  text: string;
  retry: () => void;
  inApp?: boolean;
}) {
  return (
    <div className={inApp ? undefined : "login-page"} role="alert">
      <div className="empty">
        <Inbox size={30} />
        <p>{text}</p>
        <button type="button" className="ui-button primary" onClick={retry}>
          Tentar novamente
        </button>
      </div>
    </div>
  );
}
