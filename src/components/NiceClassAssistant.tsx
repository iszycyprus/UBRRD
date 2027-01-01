import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { searchNiceClasses } from "../data/niceClasses";

export function NiceClassAssistant({
  selectedClasses = [],
  onToggleClass,
  compact = false
}: {
  selectedClasses?: number[];
  onToggleClass?: (classNumber: number) => void;
  compact?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [kindFilter, setKindFilter] = useState<"all" | "goods" | "services">("all");

  const results = useMemo(() => {
    const matches = searchNiceClasses(query);
    return kindFilter === "all" ? matches : matches.filter(x => x.kind === kindFilter);
  }, [query, kindFilter]);

  return (
    <div className={`nice-assistant ${compact ? "compact" : ""}`}>
      <div className="nice-assistant-tools">
        <div className="searchbox">
          <Search size={15} />
          <input
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Search Nice classes (e.g. cosmetics, fintech, software, 25, 35)..."
          />
        </div>
        <div className="category-row">
          {(["all", "goods", "services"] as const).map(k => (
            <button
              key={k}
              type="button"
              className={kindFilter === k ? "category active" : "category"}
              onClick={() => setKindFilter(k)}
            >
              {k === "all" ? "All 45 classes" : k === "goods" ? "Goods (1–34)" : "Services (35–45)"}
            </button>
          ))}
        </div>
      </div>

      {selectedClasses.length > 0 && (
        <div className="nice-selected-bar">
          <small>Selected Nice class(es):</small>
          {selectedClasses.map(n => (
            <button
              key={n}
              type="button"
              className="status-pill"
              onClick={() => onToggleClass?.(n)}
              title="Click to remove"
            >
              Class {n} {onToggleClass ? "×" : ""}
            </button>
          ))}
        </div>
      )}

      <div className="nice-class-grid">
        {results.slice(0, compact ? 12 : 45).map(item => {
          const isSelected = selectedClasses.includes(item.classNumber);
          return (
            <button
              type="button"
              key={item.classNumber}
              className={`nice-class-card ${isSelected ? "active" : ""}`}
              onClick={() => onToggleClass?.(item.classNumber)}
            >
              <div className="nice-card-top">
                <b>Class {item.classNumber}</b>
                <span className="status-pill">{item.kind}</span>
              </div>
              <strong>{item.title}</strong>
              <small>{item.examples}</small>
            </button>
          );
        })}
      </div>
      <small className="privacy-note">
        Nice Classification guidance is preliminary; final class acceptance and examination rest with
        the Nigerian Trademarks Registry (IPO Nigeria).
      </small>
    </div>
  );
}
