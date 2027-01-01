import { useEffect, useRef, useState, type PointerEvent } from "react";

export type StrokePoint = { x: number; y: number };
export type SignatureStrokes = StrokePoint[][];

export function SignaturePad({
  label,
  strokes,
  onChange
}: {
  label: string;
  strokes: SignatureStrokes;
  onChange: (next: SignatureStrokes) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [drawing, setDrawing] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = "#17243a";
    ctx.lineWidth = 2.4;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    for (const stroke of strokes) {
      if (!stroke.length) continue;
      ctx.beginPath();
      stroke.forEach((pt, idx) => {
        const px = pt.x * canvas.width;
        const py = pt.y * canvas.height;
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      if (stroke.length === 1) {
        const px = stroke[0].x * canvas.width;
        const py = stroke[0].y * canvas.height;
        ctx.lineTo(px + 0.5, py);
      }
      ctx.stroke();
    }
  }, [strokes]);

  function getPoint(e: PointerEvent<HTMLCanvasElement>): StrokePoint {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    return { x: Math.round(x * 10000) / 10000, y: Math.round(y * 10000) / 10000 };
  }

  function handlePointerDown(e: PointerEvent<HTMLCanvasElement>) {
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrawing(true);
    onChange([...strokes, [getPoint(e)]]);
  }

  function handlePointerMove(e: PointerEvent<HTMLCanvasElement>) {
    if (!drawing || strokes.length === 0) return;
    const pt = getPoint(e);
    const next = [...strokes];
    next[next.length - 1] = [...next[next.length - 1], pt];
    onChange(next);
  }

  function handlePointerUp() {
    setDrawing(false);
  }

  return (
    <div className="sig-pad-wrap">
      <div className="sig-pad-head">
        <span>{label}</span>
        <div className="admin-actions">
          <button
            type="button"
            className="table-action"
            disabled={strokes.length === 0}
            onClick={() => onChange(strokes.slice(0, -1))}
          >
            Undo
          </button>
          <button
            type="button"
            className="table-action"
            disabled={strokes.length === 0}
            onClick={() => onChange([])}
          >
            Clear
          </button>
        </div>
      </div>
      <canvas
        ref={canvasRef}
        width={520}
        height={150}
        className="sig-canvas"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      />
      <small className="field-hint">
        Draw signature above using mouse, touch or stylus ({strokes.length} stroke(s) captured).
      </small>
    </div>
  );
}
