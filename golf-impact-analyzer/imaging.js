// Pure math: calibration transform, ink-blob detection, blob matching.
// No DOM access here — app.js owns the canvas/UI and calls into these.

const EPS = 1e-6;

// Build an affine transform from 3 tapped points in canvas-pixel space:
// p0 = grid center (0,0), p1 = a point along axis U (u=1,v=0), p2 = along axis V (u=0,v=1).
// Returns null if the taps are (near-)collinear.
export function computeAffine(p0, p1, p2) {
  const U = { x: p1.x - p0.x, y: p1.y - p0.y };
  const V = { x: p2.x - p0.x, y: p2.y - p0.y };
  const D = U.x * V.y - V.x * U.y;
  if (Math.abs(D) < EPS) return null;
  return {
    p0,
    U,
    V,
    toPixel(u, v) {
      return { x: p0.x + u * U.x + v * V.x, y: p0.y + u * U.y + v * V.y };
    },
    toGrid(q) {
      const dx = q.x - p0.x;
      const dy = q.y - p0.y;
      const u = (dx * V.y - dy * V.x) / D;
      const v = (dy * U.x - dx * U.y) / D;
      return { u, v };
    },
  };
}

// Bounding box (clamped to canvas bounds) of the taps mirrored through the
// origin in all 4 directions — ink can land in any quadrant, not just the
// one the user happened to tap toward.
export function scanBoxFromAffine(affine, canvasWidth, canvasHeight) {
  const corners = [
    affine.toPixel(1, 1),
    affine.toPixel(1, -1),
    affine.toPixel(-1, 1),
    affine.toPixel(-1, -1),
  ];
  const xs = corners.map((c) => c.x);
  const ys = corners.map((c) => c.y);
  const x = Math.max(0, Math.floor(Math.min(...xs)));
  const y = Math.max(0, Math.floor(Math.min(...ys)));
  const x2 = Math.min(canvasWidth, Math.ceil(Math.max(...xs)));
  const y2 = Math.min(canvasHeight, Math.ceil(Math.max(...ys)));
  return { x, y, width: Math.max(1, x2 - x), height: Math.max(1, y2 - y) };
}

function medianColor(colors) {
  const rs = colors.map((c) => c.r).sort((a, b) => a - b);
  const gs = colors.map((c) => c.g).sort((a, b) => a - b);
  const bs = colors.map((c) => c.b).sort((a, b) => a - b);
  const mid = Math.floor(colors.length / 2);
  return { r: rs[mid], g: gs[mid], b: bs[mid] };
}

function colorDistance(a, b) {
  return Math.sqrt((a.r - b.r) ** 2 + (a.g - b.g) ** 2 + (a.b - b.b) ** 2);
}

// Detect ink blobs inside `box` (canvas-pixel rect) of `imageData`
// (an ImageData whose data covers exactly `box`, i.e. box.width/height ===
// imageData.width/height). Returns blob centroids in canvas-pixel space.
export function detectBlobs(imageData, box, options = {}) {
  const { sensitivity = 50, minBlobSizeCells = 3, targetCellsPerSide = 180 } = options;

  const cellSize = Math.max(4, Math.round(Math.max(box.width, box.height) / targetCellsPerSide));
  const cols = Math.max(1, Math.ceil(box.width / cellSize));
  const rows = Math.max(1, Math.ceil(box.height / cellSize));
  const data = imageData.data;
  const imgW = imageData.width;

  const cellColors = new Array(cols * rows);
  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      const x0 = gx * cellSize;
      const y0 = gy * cellSize;
      const x1 = Math.min(box.width, x0 + cellSize);
      const y1 = Math.min(box.height, y0 + cellSize);
      let rSum = 0, gSum = 0, bSum = 0, count = 0;
      for (let y = y0; y < y1; y++) {
        let idx = (y * imgW + x0) * 4;
        for (let x = x0; x < x1; x++) {
          rSum += data[idx];
          gSum += data[idx + 1];
          bSum += data[idx + 2];
          count++;
          idx += 4;
        }
      }
      cellColors[gy * cols + gx] = count
        ? { r: rSum / count, g: gSum / count, b: bSum / count }
        : { r: 255, g: 255, b: 255 };
    }
  }

  const bg = medianColor(cellColors);
  const deltas = cellColors.map((c) => colorDistance(c, bg));

  const mean = deltas.reduce((a, b) => a + b, 0) / deltas.length;
  const variance = deltas.reduce((a, b) => a + (b - mean) ** 2, 0) / deltas.length;
  const stddev = Math.sqrt(variance);
  const baseThreshold = mean + 2 * stddev;
  // sensitivity 0 -> 1.5x threshold (less sensitive), 100 -> 0.5x (more sensitive)
  const factor = 1.5 - (sensitivity / 100) * 1.0;
  const threshold = Math.max(1, baseThreshold * factor);

  const inkMask = deltas.map((d) => d > threshold);
  const visited = new Array(cols * rows).fill(false);
  const blobs = [];

  for (let start = 0; start < cols * rows; start++) {
    if (!inkMask[start] || visited[start]) continue;
    const stack = [start];
    visited[start] = true;
    const cells = [];
    while (stack.length) {
      const idx = stack.pop();
      cells.push(idx);
      const cx = idx % cols;
      const cy = (idx / cols) | 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
          const nIdx = ny * cols + nx;
          if (!visited[nIdx] && inkMask[nIdx]) {
            visited[nIdx] = true;
            stack.push(nIdx);
          }
        }
      }
    }
    if (cells.length < minBlobSizeCells) continue;

    let sumX = 0, sumY = 0, sumW = 0;
    for (const idx of cells) {
      const cx = idx % cols;
      const cy = (idx / cols) | 0;
      const w = deltas[idx];
      sumX += (cx + 0.5) * w;
      sumY += (cy + 0.5) * w;
      sumW += w;
    }
    const centroidCellX = sumW > 0 ? sumX / sumW : 0;
    const centroidCellY = sumW > 0 ? sumY / sumW : 0;
    blobs.push({
      centroidPixel: {
        x: box.x + centroidCellX * cellSize,
        y: box.y + centroidCellY * cellSize,
      },
      sizeCells: cells.length,
      strength: sumW / cells.length,
    });
  }

  return blobs;
}

// Classify blobs (grid-space u,v computed via `affine`) as "new" or
// "existing" by comparing against previously logged shot positions for the
// active sticker (also in grid space, so it's invariant across separately
// photographed/recalibrated instances of the same physical sticker).
export function classifyBlobs(blobs, affine, prevPoints, matchThreshold) {
  return blobs.map((b) => {
    const { u, v } = affine.toGrid(b.centroidPixel);
    let minDist = Infinity;
    for (const p of prevPoints) {
      const d = Math.hypot(u - p.u, v - p.v);
      if (d < minDist) minDist = d;
    }
    const status = minDist > matchThreshold ? 'new' : 'existing';
    return { ...b, u, v, status };
  });
}

// Quadrant key convention: first letter = sign of u ('p'/'n'), second = sign of v.
export function quadrantKey(u, v) {
  return (u >= 0 ? 'p' : 'n') + (v >= 0 ? 'p' : 'n');
}

function describeAxis(axis, t) {
  const endLabel = t >= 0 ? axis.positiveEndLabel : axis.negativeEndLabel;
  const magnitude = Math.abs(t);
  let valueStr = '';
  if (axis.stops && axis.stops.length) {
    let nearest = axis.stops[0];
    let nearestDist = Math.abs(nearest.t - t);
    for (const s of axis.stops) {
      const d = Math.abs(s.t - t);
      if (d < nearestDist) {
        nearest = s;
        nearestDist = d;
      }
    }
    valueStr = nearest.value;
  }
  const pct = `${Math.round(magnitude * 100)}% toward ${endLabel}`;
  return valueStr ? `${pct} (${valueStr})` : pct;
}

// Resolve a shot's grid coordinates into human-readable readouts using a
// template's axis labels/stops and printed quadrant values.
export function resolveReading(template, u, v) {
  const quadrant = quadrantKey(u, v);
  const quadrantLabel = (template.quadrants && template.quadrants[quadrant]) || '';
  return {
    quadrant,
    quadrantLabel,
    axisUReading: describeAxis(template.axisU, u),
    axisVReading: describeAxis(template.axisV, v),
  };
}
