import { HYPHER_MARK_PATH } from "../hypherMarkPath";
import { cellAt, CELLS, LOOP_PATH, MARGIN, type Scene } from "./loopStory";

/**
 * What is behind the line: the soft glow at its tip, the rest of the outline catching it, and the old screen inside the mark, with its cells and
 * its scan lines. Returns null if the browser has no canvas, and the line then does without it.
 */
export function light(canvas: HTMLCanvasElement) {
  const pen = canvas.getContext("2d");
  if (!pen) return null;
  const mark = new Path2D(HYPHER_MARK_PATH);
  const outline = new Path2D(LOOP_PATH);
  let scale = 1; // pixels to one of the mark's units
  let ratio = 1;

  const glow = (x: number, y: number, radius: number, strength: number) => {
    const from = pen.createRadialGradient(x, y, 0, x, y, radius);
    for (const [at, share] of [[0, 1], [0.25, 0.62], [0.5, 0.26], [0.75, 0.06], [1, 0]]) {
      from.addColorStop(at, `rgba(237, 237, 237, ${(strength * share).toFixed(4)})`);
    }
    return from;
  };

  return {
    fit() {
      ratio = Math.min(window.devicePixelRatio || 1, 2);
      const box = canvas.getBoundingClientRect();
      canvas.width = Math.round(box.width * ratio);
      canvas.height = Math.round(box.height * ratio);
      scale = canvas.width / (446 + 2 * MARGIN);
    },
    clear() {
      pen.setTransform(1, 0, 0, 1, 0, 0);
      pen.clearRect(0, 0, canvas.width, canvas.height);
    },
    draw(scene: Scene, x: number, y: number) {
      this.clear();
      pen.setTransform(scale, 0, 0, scale, MARGIN * scale, MARGIN * scale);
      if (scene.tip > 0) {
        pen.fillStyle = glow(x, y, MARGIN, 0.1 * scene.tip);
        pen.fillRect(x - MARGIN, y - MARGIN, 2 * MARGIN, 2 * MARGIN);
        pen.strokeStyle = glow(x, y, 130, 0.22 * scene.tip);
        pen.lineWidth = (1.25 * ratio) / scale;
        pen.stroke(outline);
      }
      pen.save();
      pen.clip(mark);
      pen.fillStyle = "#ededed";
      for (const cell of CELLS) {
        const { bright, size } = cellAt(cell, scene, x, y);
        if (bright < 0.004) continue;
        const [w, h] = [cell.width * size, cell.height * size];
        const [left, top] = [cell.x + (cell.width - w) / 2, cell.y + (cell.height - h) / 2];
        // A bright cell spills onto the glass around it.
        if (bright > 0.3) {
          pen.globalAlpha = 0.14 * (bright - 0.3);
          pen.fillRect(left - 3, top - 3, w + 6, h + 6);
        }
        pen.globalAlpha = bright;
        pen.fillRect(left, top, w, h);
      }
      // Scan lines, on whole pixels. They close as the cells do, and are back as the screen goes out.
      const lines = 0.5 * Math.min(1, 1 - scene.open + scene.gone);
      if (lines > 0) {
        pen.setTransform(1, 0, 0, 1, 0, 0);
        pen.globalCompositeOperation = "destination-out";
        pen.globalAlpha = lines;
        const every = Math.max(3, Math.round(3.33 * scale));
        for (let at = 0; at < canvas.height; at += every) pen.fillRect(0, at, canvas.width, Math.max(1, Math.round(every * 0.4)));
      }
      pen.restore();
    },
  };
}
