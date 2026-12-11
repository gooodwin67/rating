const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

// All lengths are CSS pixels. WebGL raster size and DPR do not enter the fit.
export function fitDecoration(viewport, available, bounds, { bottomAlign = false } = {}) {
  const width = available.right - available.left;
  const height = available.bottom - available.top;
  if (width < 92 || height < 82 || bounds.right <= bounds.left || bounds.bottom <= bounds.top) {
    return null;
  }

  // Empty room around the measured pose accommodates idle bob and speech.
  const padX = bottomAlign ? 3 : 10;
  const padTop = bottomAlign ? 12 : 10;
  const padBottom = bottomAlign ? 3 : 10;
  const silhouetteWidth = bounds.right - bounds.left;
  const silhouetteHeight = bounds.bottom - bounds.top;
  const scale = bottomAlign
    ? Math.min(2, (width - padX * 2) / silhouetteWidth, (height - padTop - padBottom) / silhouetteHeight)
    : Math.min(1, width / (silhouetteWidth + padX * 2), height / (silhouetteHeight + padTop + padBottom));
  if (scale < 0.32 || (bottomAlign && silhouetteWidth * scale < 128)) return null;
  const cx = (bounds.left + bounds.right) / 2;
  const cy = (bounds.top + bounds.bottom) / 2;
  const x = bottomAlign
    ? (available.left + available.right) / 2 - cx * scale
    : clamp(cx * (1 - scale), available.left + (padX - bounds.left) * scale,
      available.right - (padX + bounds.right) * scale);
  const y = bottomAlign
    ? available.bottom - padBottom - bounds.bottom * scale
    : clamp(cy * (1 - scale), available.top + (padTop - bounds.top) * scale,
      available.bottom - (padBottom + bounds.bottom) * scale);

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
