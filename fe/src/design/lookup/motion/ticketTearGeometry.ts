type EdgePoint = { x: number; y: number };

/** 위에 남는 종이와 아래로 떨어지는 종이가 공유하는 둥근 절취 윤곽이다. */
export function createTicketTearGeometry(width: number, baseline: number) {
  const notchCount = Math.max(1, Math.round(width / 18));
  const pitch = width / notchCount;
  const notchWidth = 3.6;
  const notchDepth = 1.4;
  const points: EdgePoint[] = [{ x: 0, y: baseline }];

  for (let index = 0; index < notchCount; index += 1) {
    const start = (index + 0.5) * pitch - notchWidth / 2;
    for (let step = 0; step <= 12; step += 1) {
      const t = step / 12;
      const slope = Math.min(1, 3 * Math.min(t, 1 - t));
      const rounded = slope * slope * (3 - 2 * slope);
      points.push({
        x: ((start + notchWidth * t) / width) * 100,
        y: baseline - notchDepth * rounded,
      });
    }
  }
  points.push({ x: 100, y: baseline });

  function edgeAt(x: number) {
    const nextIndex = points.findIndex((point) => point.x >= x);
    if (nextIndex <= 0) return points[0].y;
    const previous = points[nextIndex - 1];
    const next = points[nextIndex];
    return (
      previous.y +
      ((next.y - previous.y) * (x - previous.x)) / (next.x - previous.x)
    );
  }

  function lowerPaperClip(from = 0, to = 100, overlap = 0) {
    const edge = [
      `${from.toFixed(3)}% ${(edgeAt(from) - overlap).toFixed(3)}px`,
    ];
    for (const { x, y } of points) {
      if (x > from && x < to) {
        edge.push(`${x.toFixed(3)}% ${(y - overlap).toFixed(3)}px`);
      }
    }
    edge.push(`${to.toFixed(3)}% ${(edgeAt(to) - overlap).toFixed(3)}px`);
    return `polygon(${edge.join(", ")}, ${to.toFixed(3)}% 100%, ${from.toFixed(3)}% 100%)`;
  }

  const edgePoints = points.map(
    ({ x, y }) => `${x.toFixed(3)}% ${y.toFixed(3)}px`
  );
  return {
    retainedHeight: `${baseline + 2}px`,
    retainedClip: `polygon(0 0, 100% 0, ${edgePoints.reverse().join(", ")})`,
    lowerPaperClip,
  };
}
