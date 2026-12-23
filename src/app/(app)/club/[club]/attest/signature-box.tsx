"use client";

import { useEffect, useRef, useState } from "react";

const W = 480, H = 200;

/** A signature or stamp: draw it with a finger or the mouse, or choose a photo. Goes along with the form as a small PNG. */
export function SignatureBox({ name, label, value, texts }: {
  name: string; label: string; value: string | null; texts: { choose: string; clear: string; hint: string };
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const last = useRef<{ x: number; y: number } | null>(null);
  const [data, setData] = useState(value ?? "");

  // Fits the picture in the box, without stretching it.
  const paint = (img: CanvasImageSource, w: number, h: number) => {
    const g = canvas.current!.getContext("2d")!;
    const k = Math.min(W / w, H / h, 1);
    g.clearRect(0, 0, W, H);
    g.drawImage(img, (W - w * k) / 2, (H - h * k) / 2, w * k, h * k);
  };
  useEffect(() => {
    if (!value) return;
    const img = new Image();
    img.onload = () => paint(img, img.width, img.height);
    img.src = value;
  }, [value]);

  const keep = () => setData(canvas.current!.toDataURL("image/png"));
  const point = (e: React.PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) * W) / r.width, y: ((e.clientY - r.top) * H) / r.height };
  };
  const draw = (e: React.PointerEvent) => {
    if (!last.current) return;
    const p = point(e);
    const g = canvas.current!.getContext("2d")!;
    g.strokeStyle = "#1e293b";
    g.lineWidth = 3;
    g.lineCap = "round";
    g.beginPath();
    g.moveTo(last.current.x, last.current.y);
    g.lineTo(p.x, p.y);
    g.stroke();
    last.current = p;
  };
  const stop = () => {
    if (!last.current) return;
    last.current = null;
    keep();
  };
  const choose = async (file: File | undefined) => {
    if (!file) return;
    const bitmap = await createImageBitmap(file).catch(() => null);
    if (!bitmap) return;
    paint(bitmap, bitmap.width, bitmap.height);
    bitmap.close();
    keep();
  };
  const clear = () => {
    canvas.current!.getContext("2d")!.clearRect(0, 0, W, H);
    setData("");
  };

  return (
    <div className="flex flex-col gap-1">
      <span className="label">{label}</span>
      <canvas
        ref={canvas} width={W} height={H} role="img" aria-label={label}
        className="w-full max-w-md touch-none rounded-lg border border-slate-300 bg-white"
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); last.current = point(e); draw(e); }}
        onPointerMove={draw} onPointerUp={stop} onPointerCancel={stop}
      />
      <input type="hidden" name={name} value={data} />
      <div className="flex flex-wrap items-center gap-3">
        <label className="btn-secondary cursor-pointer py-1">
          {texts.choose}
          <input type="file" accept="image/*" className="sr-only" onChange={(e) => void choose(e.target.files?.[0])} />
        </label>
        <button type="button" className="text-sm text-slate-600 underline" onClick={clear}>{texts.clear}</button>
        <span className="text-xs text-slate-500">{texts.hint}</span>
      </div>
    </div>
  );
}
