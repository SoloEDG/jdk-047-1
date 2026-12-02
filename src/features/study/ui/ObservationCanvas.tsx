import { useEffect, useRef } from 'react';
import type { CellObservation } from '../model/study';

interface Props {
  cells: CellObservation[];
  size: number;
  highlight?: { frame: number; cellIndex: number } | null;
  activeFrame: number;
  disabled?: boolean;
  onCycle: (index: number) => void;
}

const stateColor: Record<CellObservation, string> = { 0: '#c2cad5', 1: '#367e89', 2: '#eef1f4' };

export function ObservationCanvas({ cells, size, highlight, activeFrame, disabled, onCycle }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stroke = useRef<number | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;
    const step = canvas.width / size;
    context.clearRect(0, 0, canvas.width, canvas.height);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const index = y * size + x;
        const state = cells[index];
        context.fillStyle = stateColor[state];
        const inset = state === 1 ? 2.4 : 1.8;
        context.beginPath();
        context.roundRect(x * step + inset, y * step + inset, step - inset * 2, step - inset * 2, state === 1 ? 4 : 2);
        context.fill();
        if (state === 2) {
          context.strokeStyle = '#9aa8b6';
          context.lineWidth = 1;
          context.beginPath();
          context.moveTo(x * step + step * 0.32, y * step + step * 0.32);
          context.lineTo(x * step + step * 0.68, y * step + step * 0.68);
          context.moveTo(x * step + step * 0.68, y * step + step * 0.32);
          context.lineTo(x * step + step * 0.32, y * step + step * 0.68);
          context.stroke();
        }
      }
    }
    if (highlight && highlight.frame === activeFrame) {
      const x = highlight.cellIndex % size;
      const y = Math.floor(highlight.cellIndex / size);
      context.strokeStyle = '#d99860';
      context.lineWidth = 2.4;
      context.strokeRect(x * step + 1.5, y * step + 1.5, step - 3, step - 3);
    }
    context.strokeStyle = '#bcc4ce';
    context.setLineDash([4, 6]);
    context.lineWidth = 1;
    context.beginPath();
    context.moveTo(canvas.width / 2, 0); context.lineTo(canvas.width / 2, canvas.height);
    context.moveTo(0, canvas.height / 2); context.lineTo(canvas.width, canvas.height / 2);
    context.stroke();
    context.setLineDash([]);
  }, [cells, size, highlight, activeFrame]);

  function locate(event: React.PointerEvent<HTMLCanvasElement>): number {
    const box = event.currentTarget.getBoundingClientRect();
    const x = Math.min(size - 1, Math.max(0, Math.floor((event.clientX - box.left) / box.width * size)));
    const y = Math.min(size - 1, Math.max(0, Math.floor((event.clientY - box.top) / box.height * size)));
    return y * size + x;
  }

  return <canvas ref={canvasRef} width={528} height={528} role="img"
    aria-label={`第 ${activeFrame} 代观测网格，点击在遮挡、活格、空格间循环`}
    onPointerDown={event => {
      if (disabled || event.button !== 0) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      const index = locate(event);
      stroke.current = index;
      onCycle(index);
    }}
    onPointerMove={event => {
      if (disabled || stroke.current === null) return;
      const index = locate(event);
      if (index !== stroke.current) { stroke.current = index; onCycle(index); }
    }}
    onPointerUp={() => { stroke.current = null; }}
    onPointerCancel={() => { stroke.current = null; }}
    onLostPointerCapture={() => { stroke.current = null; }} />;
}
