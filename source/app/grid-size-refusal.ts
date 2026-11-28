export type GridSizeRefusal = Readonly<{
  gridId: string;
  requestedSize: number;
  keptSize: number;
  reason: 'memory' | 'limit';
}>;

/** Device refusals owned by grid-webgpu; keep the inspector inline only for these known failures. */
export function gridSizeRefusal(
  message: string,
  gridId: string,
  requestedSize: number,
  keptSize: number,
): GridSizeRefusal | null {
  if (
    requestedSize === keptSize ||
    !message.includes(`Grid '${gridId}'`) ||
    !/more than the device holds|exceeds the device's dispatch size|more GPU memory than is free/.test(
      message,
    )
  ) {
    return null;
  }
  return {
    gridId,
    requestedSize,
    keptSize,
    reason: message.includes('more GPU memory than is free') ? 'memory' : 'limit',
  };
}
