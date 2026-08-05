/**
 * Forma de onda estatica, sem estado de reproducao. Serve de identidade visual
 * do arquivo na listagem: da para reconhecer um audio pela silhueta.
 */
export function WaveformStrip({
  peaks,
  className = "",
}: {
  peaks: number[];
  className?: string;
}) {
  if (peaks.length < 8) return null;

  return (
    <svg
      viewBox={`0 0 ${peaks.length} 100`}
      preserveAspectRatio="none"
      aria-hidden
      className={`block w-full ${className}`}
    >
      {peaks.map((peak, index) => {
        const height = Math.max(4, peak);
        return (
          <rect
            key={index}
            x={index + 0.2}
            y={50 - height / 2}
            width={0.6}
            height={height}
          />
        );
      })}
    </svg>
  );
}
