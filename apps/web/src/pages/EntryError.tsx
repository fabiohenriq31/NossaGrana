import { EmptyState } from "@/components/common";
import { Button } from "@/components/ui/button";

/** Quem já usa o app vê isto quando o servidor não responde. */
export default function EntryError({
  text,
  retry,
}: {
  text: string;
  retry: () => void;
}) {
  return (
    <div className="login-page">
      <EmptyState
        text={text}
        action={<Button onClick={retry}>Tentar novamente</Button>}
      />
    </div>
  );
}
