export function fmtPct(ratio: number, decimals = 1): string {
  return `${(ratio * 100).toFixed(decimals)}%`;
}

export function fmtCurrency(value: number, currency = 'EUR'): string {
  try {
    return new Intl.NumberFormat('en-IE', {
      style: 'currency',
      currency,
      maximumFractionDigits: 0,
    }).format(value);
  } catch {
    return `${currency} ${Math.round(value).toLocaleString()}`;
  }
}

export function fmtNum(value: number, decimals = 1): string {
  return value.toFixed(decimals);
}

export function utilColor(ratio: number): string {
  if (ratio >= 0.95) return 'var(--accent-red)';
  if (ratio >= 0.85) return 'var(--accent-amber)';
  if (ratio >= 0.65) return 'var(--accent-teal)';
  return 'var(--accent-green)';
}

export function heatmapClass(ratio: number): string {
  if (ratio >= 0.95) return 'heatmap-cell hm-hot';
  if (ratio >= 0.85) return 'heatmap-cell hm-warn';
  if (ratio >= 0.68) return 'heatmap-cell hm-ok';
  return 'heatmap-cell hm-low';
}

export function riskBadgeClass(risk: number): string {
  if (risk >= 0.35) return 'badge badge-red';
  if (risk >= 0.15) return 'badge badge-amber';
  return 'badge badge-green';
}

export function gapBadgeClass(gap: number): string {
  if (gap > 0.35) return 'badge badge-red';
  if (gap > 0.05) return 'badge badge-amber';
  return 'badge badge-green';
}
