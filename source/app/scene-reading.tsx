import './scene-reading.css';

export type SceneReadingRow = Readonly<{ label: string; value: string; color?: string }>;

/** The one or two numbers that tell how a try went, at the top right of the picture. */
export function SceneReading({ rows, note }: Readonly<{ rows: readonly SceneReadingRow[]; note: string }>) {
  return (
    <figure class='scene-reading'>
      {rows.map(({ label, value, color }) => (
        <div key={label}>
          <span>{label}</span>
          <output style={{ color }}>{value}</output>
        </div>
      ))}
      <figcaption>{note}</figcaption>
    </figure>
  );
}
