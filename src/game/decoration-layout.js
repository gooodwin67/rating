const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

// All lengths are CSS pixels. WebGL raster size and DPR do not enter the fit.
export function fitDecoration(viewport, available, bounds) {
  const width = available.right - available.left;
  const height = available.bottom - available.top;
  if (width < 92 || height < 82 || bounds.right <= bounds.left || bounds.bottom <= bounds.top) {
    return null;
  }

  // Empty room around the measured pose accommodates idle bob and speech.
  const pad = 10;
  const scale = Math.min(1,
    width / (bounds.right - bounds.left + pad * 2),
    height / (bounds.bottom - bounds.top + pad * 2),
  );
  if (scale < 0.32) return null;
  const cx = (bounds.left + bounds.right) / 2;
  const cy = (bounds.top + bounds.bottom) / 2;
  const x = clamp(cx * (1 - scale), available.left - (bounds.left - pad) * scale,
    available.right - (bounds.right + pad) * scale);
  const y = clamp(cy * (1 - scale), available.top - (bounds.top - pad) * scale,
    available.bottom - (bounds.bottom + pad) * scale);

  // Convert the pixel translation to a homogeneous clip-space shift.
  // This fits before rasterization, so formerly off-canvas pixels stay visible.
  return {
    scale,
    x,
    y,
    ndcX: scale - 1 + x * 2 / viewport.width,
    ndcY: 1 - scale - y * 2 / viewport.height,
  };
}
