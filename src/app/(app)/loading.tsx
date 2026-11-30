// Shown instantly when you switch tabs, while the page's data loads.
export default function Loading() {
  return (
    <div className="skeleton-page" aria-busy="true" aria-label="Loading">
      <div className="sk sk-line" style={{ width: 160, height: 10 }} />
      <div className="sk sk-line" style={{ width: "min(460px, 80%)", height: 38, marginTop: 14 }} />
      <div className="sk sk-line" style={{ width: "min(320px, 60%)", height: 12, marginTop: 12, marginBottom: 30 }} />
      <div className="sk sk-hero" />
      <div className="metric-strip">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="sk sk-card" />
        ))}
      </div>
      <div className="workspace-grid">
        <div className="sk sk-panel" />
        <div className="sk sk-panel" />
      </div>
    </div>
  );
}
