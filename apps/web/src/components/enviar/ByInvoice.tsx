import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Send } from "lucide-react";
import { api } from "@/lib/api";
import { flowTo } from "@/lib/flow";
import { createScene, fillWater, foam, strokeWater, tide } from "@/lib/water";

interface TelegramStatus {
  enabled: boolean;
  connected: boolean;
  username: string | null;
}

/** Enquanto a leitura não existe no app, a fatura vai pelo Telegram. */
export function ByInvoice() {
  const [status, setStatus] = useState<TelegramStatus | null>(null),
    [failed, setFailed] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null),
    band = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let alive = true;
    const check = () =>
      api<TelegramStatus>("/integrations/telegram")
        .then((s) => {
          if (!alive) return;
          setStatus(s);
          setFailed(false);
        })
        .catch(() => alive && setFailed(true));
    void check();
    window.addEventListener("focus", check);
    return () => {
      alive = false;
      window.removeEventListener("focus", check);
    };
  }, []);
  useEffect(() => {
    const s = createScene(
      canvas.current!,
      (s) => {
        const surface = (x: number) => 14 + tide(s, x, 2.4);
        fillWater(s, surface, s.colors.extra);
        foam(s, surface);
        strokeWater(s, surface);
      },
      9000,
    );
    s?.wake();
    flowTo(band.current);
    return () => s?.destroy();
  }, []);
  return (
    <section className="by-invoice">
      <div className="invoice-band" ref={band}>
        <canvas ref={canvas} aria-hidden="true" />
        <h1>A fatura inteira, de uma vez</h1>
        <p>
          Por enquanto ela entra pelo Telegram: você manda, o Coflu separa as
          compras e nada é lançado sem a sua confirmação.
        </p>
      </div>
      <div className="invoice-body">
        <ol>
          <li>
            <strong>Conecte o seu Telegram</strong>
            <span>Uma vez só, em Configurações.</span>
          </li>
          <li>
            <strong>Mande o print ou o PDF</strong>
            <span>Na conversa com o Coflu. Pode ser uma vez por semana.</span>
          </li>
          <li>
            <strong>Confira e confirme</strong>
            <span>As compras entram no mês, com as parcelas.</span>
          </li>
        </ol>
        <div className="invoice-action">
          <p role="status">
            {failed
              ? "Não deu para verificar a sua conexão agora."
              : !status
                ? "Verificando a sua conexão…"
                : status.connected
                  ? "Seu Telegram está conectado" +
                    (status.username ? " como @" + status.username : "") +
                    ". É só mandar a fatura por lá."
                  : status.enabled
                    ? "Seu Telegram ainda não está conectado."
                    : "O Telegram ainda não foi ligado neste servidor. Até lá, anote gasto a gasto."}
          </p>
          <Link
            to="/configuracoes"
            className={
              "send-button " +
              (status && (status.connected || !status.enabled)
                ? "quiet"
                : "strong")
            }
          >
            <Send size={20} />
            {status?.connected
              ? "Ver a conexão"
              : status && !status.enabled
                ? "Ver em Configurações"
                : "Conectar em Configurações"}
          </Link>
        </div>
      </div>
    </section>
  );
}
