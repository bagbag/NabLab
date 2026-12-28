import './scene-reading.css';

export type SceneReadingRow = Readonly<{ label: string; value: string; color?: string }>;

/** The one or two numbers that tell how a try went, at the top right of the picture. */
export function SceneReading({
  rows,
  more,
  note,
}: Readonly<{
  rows: readonly SceneReadingRow[];
  /** Shown once asked for. */
  more?: readonly SceneReadingRow[];
  note: string;
}>) {
  const lines = (of: readonly SceneReadingRow[]) =>
    of.map(({ label, value, color }) => (
      <div key={label}>
        <span>{label}</span>
        <output style={{ color }}>{value}</output>
      </div>
    ));
  return (
    <figure class='scene-reading'>
      {lines(rows)}
      {/* Kept from the stage, which would take the press for a drag. */}
      {more && (
        <details onPointerDown={(event) => event.stopPropagation()}>
          <summary>More</summary>
          {lines(more)}
        </details>
      )}
      <figcaption>{note}</figcaption>
    </figure>
  );
}
