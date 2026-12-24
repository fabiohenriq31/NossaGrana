export function LoadingSkeleton() {
  return (
    <div
      className="loading-grid"
      aria-label="Carregando nossas finanças"
      role="status"
    >
      {Array.from({ length: 10 }, (_, i) => (
        <div key={i} className="skeleton" />
      ))}
    </div>
  );
}
