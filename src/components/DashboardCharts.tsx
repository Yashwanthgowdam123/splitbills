import React, { useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { MoreHorizontal, TrendingUp } from 'lucide-react';
import {
  formatBillingMonth,
  toPaise,
} from '../services/billingCycle';
import { formatCurrency } from '../services/pdfGenerator';
import { ThemePreset, useAppTheme } from '../utils/theme';

export interface MonthlyTrendPoint {
  monthKey: string;
  label: string;
  shortLabel: string;
  totalBilling: number;
  settled: number;
  outstanding: number;
  othersShare: number;
  cardsBilled: number;
  settlementPct: number;
}

export interface HeatmapRow {
  id: string;
  label: string;
  sublabel?: string;
  cells: Array<{
    monthKey: string;
    monthLabel: string;
    pct: number | null;
    total: number;
    settled: number;
  }>;
}

const formatCompactINR = (val: number): string => {
  const abs = Math.abs(val);
  const sign = val < 0 ? '-' : '';
  if (abs >= 10000000) return `${sign}₹${(abs / 10000000).toFixed(1)}Cr`;
  if (abs >= 100000) return `${sign}₹${(abs / 100000).toFixed(1)}L`;
  if (abs >= 1000) return `${sign}₹${(abs / 1000).toFixed(abs >= 10000 ? 0 : 1)}k`;
  return `${sign}₹${Math.round(abs)}`;
};

interface MiniSparklineProps {
  values: number[];
  color?: string;
  gradientId: string;
  height?: number;
  width?: number;
}

export const MiniSparkline: React.FC<MiniSparklineProps> = ({
  values,
  color,
  gradientId,
  height = 48,
  width = 128,
}) => {
  const { preset } = useAppTheme();
  const strokeColor = color || preset.accent;
  const safeValues = values.length >= 2 ? values : [0, values[0] ?? 0];
  const min = Math.min(...safeValues);
  const max = Math.max(...safeValues);
  const range = max - min || 1;
  const padX = 6;
  const padY = 8;

  const points = safeValues.map((v, idx) => {
    const x = padX + (idx / Math.max(1, safeValues.length - 1)) * (width - padX * 2);
    const y = height - padY - ((v - min) / range) * (height - padY * 2);
    return { x, y };
  });

  const linePath = points.reduce((acc, pt, i, arr) => {
    if (i === 0) return `M ${pt.x} ${pt.y}`;
    const prev = arr[i - 1];
    const cpX = (prev.x + pt.x) / 2;
    return `${acc} C ${cpX} ${prev.y}, ${cpX} ${pt.y}, ${pt.x} ${pt.y}`;
  }, '');

  const last = points[points.length - 1];
  const first = points[0];
  const areaPath = `${linePath} L ${last.x} ${height} L ${first.x} ${height} Z`;

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="w-full h-full overflow-visible"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={strokeColor} stopOpacity="0.22" />
          <stop offset="100%" stopColor={strokeColor} stopOpacity="0.01" />
        </linearGradient>
      </defs>
      <motion.path
        d={areaPath}
        fill={`url(#${gradientId})`}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.5, ease: 'easeOut' }}
      />
      <motion.path
        d={linePath}
        fill="none"
        stroke={strokeColor}
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        initial={{ pathLength: 0, opacity: 0.6 }}
        animate={{ pathLength: 1, opacity: 1 }}
        transition={{ duration: 0.85, ease: [0.22, 1, 0.36, 1] }}
      />
      <motion.circle
        cx={last.x}
        cy={last.y}
        r="4"
        fill="#ffffff"
        stroke={strokeColor}
        strokeWidth="2.2"
        initial={{ scale: 0, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ delay: 0.65, type: 'spring', stiffness: 320, damping: 20 }}
      />
    </svg>
  );
};

interface BillingTrendChartProps {
  points: MonthlyTrendPoint[];
  selectedMonth: string;
  onSelectMonth: (monthKey: string) => void;
}

export const BillingTrendChart: React.FC<BillingTrendChartProps> = ({
  points,
  selectedMonth,
  onSelectMonth,
}) => {
  const { preset } = useAppTheme();
  const [range, setRange] = useState<'3M' | '6M' | 'ALL'>('ALL');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const visiblePoints = useMemo(() => {
    if (range === '3M') return points.slice(-3);
    if (range === '6M') return points.slice(-6);
    return points;
  }, [points, range]);

  const maxVal = useMemo(() => {
    const m = Math.max(
      100,
      ...visiblePoints.flatMap((p) => [p.totalBilling, p.settled, p.outstanding])
    );
    return Math.ceil(m / 1000) * 1000;
  }, [visiblePoints]);

  const headlineDelta = useMemo(() => {
    if (visiblePoints.length < 2) return visiblePoints[0]?.totalBilling || 0;
    return (
      visiblePoints[visiblePoints.length - 1].totalBilling - visiblePoints[0].totalBilling
    );
  }, [visiblePoints]);

  const svgW = 720;
  const svgH = 228;
  const padL = 56;
  const padR = 20;
  const padT = 18;
  const padB = 30;
  const innerW = svgW - padL - padR;
  const innerH = svgH - padT - padB;

  const getX = (idx: number) =>
    visiblePoints.length <= 1
      ? padL + innerW / 2
      : padL + (idx / (visiblePoints.length - 1)) * innerW;

  const getY = (val: number) => padT + innerH - (val / maxVal) * innerH;

  const buildSmoothPath = (vals: number[]) => {
    if (vals.length === 0) return '';
    const coords = vals.map((v, i) => ({ x: getX(i), y: getY(v) }));
    if (coords.length === 1) {
      return `M ${padL} ${coords[0].y} L ${svgW - padR} ${coords[0].y}`;
    }
    return coords.reduce((acc, pt, i, arr) => {
      if (i === 0) return `M ${pt.x} ${pt.y}`;
      const prev = arr[i - 1];
      const cpX = (prev.x + pt.x) / 2;
      return `${acc} C ${cpX} ${prev.y}, ${cpX} ${pt.y}, ${pt.x} ${pt.y}`;
    }, '');
  };

  const billingPath = buildSmoothPath(visiblePoints.map((p) => p.totalBilling));
  const settledPath = buildSmoothPath(visiblePoints.map((p) => p.settled));
  const billingArea =
    visiblePoints.length >= 2
      ? `${billingPath} L ${getX(visiblePoints.length - 1)} ${padT + innerH} L ${getX(
          0
        )} ${padT + innerH} Z`
      : '';

  const gridTicks = [0, 0.33, 0.66, 1].map((t) => Math.round(maxVal * t));

  const activeIdx =
    hoverIdx !== null && hoverIdx < visiblePoints.length
      ? hoverIdx
      : Math.max(
          0,
          visiblePoints.findIndex((p) => p.monthKey === selectedMonth)
        );
  const activePoint = visiblePoints[activeIdx];

  return (
    <div className="ds-card p-5 sm:p-6 flex flex-col gap-4">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--sb-text-secondary)] flex items-center gap-1.5">
            <TrendingUp className="w-3.5 h-3.5 text-[var(--sb-accent)]" />
            <span>Billing &amp; Settlement Trend</span>
          </div>
          <div className="flex items-baseline gap-2.5 mt-1 flex-wrap">
            <span className="text-[24px] sm:text-[28px] font-semibold text-[var(--sb-text-primary)] tracking-tight tabular-nums">
              {visiblePoints.length >= 2
                ? `${headlineDelta >= 0 ? '+' : ''}${formatCurrency(headlineDelta)}`
                : formatCurrency(visiblePoints[0]?.totalBilling || 0)}
            </span>
            <span className="text-[12px] text-[var(--sb-text-secondary)]">
              {visiblePoints.length >= 2
                ? `since ${visiblePoints[0].label}`
                : 'active billing snapshot'}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1 bg-[var(--sb-sidebar)] border border-[var(--sb-border)] rounded-lg p-0.5 self-start shrink-0">
          {(['3M', '6M', 'ALL'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setRange(tab)}
              className={`relative px-2.5 py-1 rounded-md text-[12px] font-medium transition-colors ${
                range === tab
                  ? 'text-[var(--sb-text-primary)]'
                  : 'text-[var(--sb-text-secondary)] hover:text-[var(--sb-text-primary)]'
              }`}
            >
              {range === tab && (
                <motion.span
                  layoutId="trendRangePill"
                  className="absolute inset-0 bg-white rounded-md shadow-xs border border-[var(--sb-border)]/80"
                  transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                />
              )}
              <span className="relative z-10">{tab === 'ALL' ? 'All' : tab}</span>
            </button>
          ))}
        </div>
      </div>

      {visiblePoints.length === 0 ? (
        <div className="h-48 flex items-center justify-center text-[13px] text-[var(--sb-text-secondary)]">
          Upload credit card statements to display monthly billing trends.
        </div>
      ) : (
        <div className="relative w-full overflow-x-auto">
          <div className="min-w-[420px] relative">
            <svg
              viewBox={`0 0 ${svgW} ${svgH}`}
              className="w-full h-56 overflow-visible select-none"
              onMouseLeave={() => setHoverIdx(null)}
            >
              <defs>
                <linearGradient id={`sbBillingAreaGrad-${preset.id}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={preset.accent} stopOpacity="0.16" />
                  <stop offset="100%" stopColor={preset.accent} stopOpacity="0.01" />
                </linearGradient>
              </defs>

              {gridTicks.map((tick) => {
                const y = getY(tick);
                return (
                  <g key={tick}>
                    <line
                      x1={padL}
                      y1={y}
                      x2={svgW - padR}
                      y2={y}
                      stroke="var(--sb-border-grid)"
                      strokeDasharray="3 4"
                      strokeWidth="1"
                    />
                    <text
                      x={padL - 10}
                      y={y + 4}
                      textAnchor="end"
                      className="fill-[var(--sb-text-muted)] text-[10px] font-medium"
                    >
                      {formatCompactINR(tick)}
                    </text>
                  </g>
                );
              })}

              {billingArea && (
                <motion.path
                  key={`area-${range}-${visiblePoints.length}-${preset.id}`}
                  d={billingArea}
                  fill={`url(#sbBillingAreaGrad-${preset.id})`}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ duration: 0.45 }}
                />
              )}

              <motion.path
                key={`settled-${range}-${visiblePoints.length}-${preset.id}`}
                d={settledPath}
                fill="none"
                stroke={preset.accentSecondary}
                strokeWidth="2"
                strokeDasharray="4 4"
                strokeLinecap="round"
                initial={{ pathLength: 0, opacity: 0.4 }}
                animate={{ pathLength: 1, opacity: 1 }}
                transition={{ duration: 0.8, ease: [0.22, 1, 0.36, 1] }}
              />

              <motion.path
                key={`billing-${range}-${visiblePoints.length}-${preset.id}`}
                d={billingPath}
                fill="none"
                stroke={preset.accent}
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                initial={{ pathLength: 0, opacity: 0.5 }}
                animate={{ pathLength: 1, opacity: 1 }}
                transition={{ duration: 0.85, ease: [0.22, 1, 0.36, 1] }}
              />

              {activePoint && (
                <line
                  x1={getX(activeIdx)}
                  y1={padT}
                  x2={getX(activeIdx)}
                  y2={padT + innerH}
                  stroke="var(--sb-border-strong)"
                  strokeWidth="1"
                  strokeDasharray="3 3"
                />
              )}

              {visiblePoints.map((pt, idx) => {
                const x = getX(idx);
                const yBill = getY(pt.totalBilling);
                const ySett = getY(pt.settled);
                const isActive = idx === activeIdx;
                const hitWidth = Math.max(
                  28,
                  innerW / Math.max(1, visiblePoints.length)
                );

                return (
                  <g
                    key={pt.monthKey}
                    className="cursor-pointer"
                    onMouseEnter={() => setHoverIdx(idx)}
                    onClick={() => onSelectMonth(pt.monthKey)}
                  >
                    <rect
                      x={x - hitWidth / 2}
                      y={padT}
                      width={hitWidth}
                      height={innerH + padB}
                      fill="transparent"
                    />
                    <circle
                      cx={x}
                      cy={ySett}
                      r={isActive ? 4.5 : 2.5}
                      fill={isActive ? preset.accentSecondary : preset.accentSoft}
                      stroke="#ffffff"
                      strokeWidth="1.5"
                      className="transition-all duration-150"
                    />
                    <circle
                      cx={x}
                      cy={yBill}
                      r={isActive ? 5.5 : 3}
                      fill={isActive ? preset.accent : '#ffffff'}
                      stroke={preset.accent}
                      strokeWidth="2"
                      className="transition-all duration-150"
                    />
                    <text
                      x={x}
                      y={svgH - 8}
                      textAnchor="middle"
                      className={`text-[10.5px] transition-colors ${
                        isActive
                          ? 'fill-[var(--sb-text-primary)] font-semibold'
                          : 'fill-[var(--sb-text-muted)] font-medium'
                      }`}
                    >
                      {pt.shortLabel}
                    </text>
                  </g>
                );
              })}
            </svg>

            <AnimatePresence mode="wait">
              {activePoint && (
                <motion.div
                  key={activePoint.monthKey}
                  initial={{ opacity: 0, y: 4, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 2 }}
                  transition={{ duration: 0.16 }}
                  style={{
                    left: `${Math.min(
                      Math.max((getX(activeIdx) / svgW) * 100, 18),
                      76
                    )}%`,
                  }}
                  className="pointer-events-none absolute top-2 -translate-x-1/2 bg-white/95 backdrop-blur-xs border border-[var(--sb-border)] rounded-xl shadow-[0_8px_24px_-8px_rgba(22,24,34,0.16)] px-3.5 py-2.5 min-w-[175px] z-10"
                >
                  <div className="text-[11.5px] font-semibold text-[var(--sb-text-primary)] mb-1.5 flex items-center justify-between gap-3">
                    <span>{formatBillingMonth(activePoint.monthKey)}</span>
                    <span className="text-[10px] font-medium text-[var(--sb-accent)] bg-[var(--sb-selected)] px-1.5 py-0.5 rounded-md">
                      {activePoint.settlementPct.toFixed(0)}% paid
                    </span>
                  </div>
                  <div className="space-y-1 text-[11.5px] tabular-nums">
                    <div className="flex items-center justify-between gap-4">
                      <span className="flex items-center gap-1.5 text-[var(--sb-text-secondary)]">
                        <span
                          className="w-2 h-2 rounded-full"
                          style={{ backgroundColor: preset.accent }}
                        />
                        Billed
                      </span>
                      <span className="font-semibold text-[var(--sb-text-primary)]">
                        {formatCurrency(activePoint.totalBilling)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-4">
                      <span className="flex items-center gap-1.5 text-[var(--sb-text-secondary)]">
                        <span
                          className="w-2 h-2 rounded-full"
                          style={{ backgroundColor: preset.accentSecondary }}
                        />
                        Settled
                      </span>
                      <span className="font-medium text-[var(--sb-accent)]">
                        {formatCurrency(activePoint.settled)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-4 pt-1 border-t border-[var(--sb-border-subtle)]">
                      <span className="flex items-center gap-1.5 text-[var(--sb-text-secondary)]">
                        <span className="w-2 h-2 rounded-full bg-[#c95d76]" />
                        Outstanding
                      </span>
                      <span className="font-medium text-[#b54761]">
                        {formatCurrency(activePoint.outstanding)}
                      </span>
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--sb-border-subtle)] text-[11.5px] text-[var(--sb-text-secondary)]">
        <div className="flex items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span
              className="w-3 h-0.5 rounded-full"
              style={{ backgroundColor: preset.accent }}
            />
            Total Billing
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="w-3 h-0.5 border-t-2 border-dashed"
              style={{ borderColor: preset.accentSecondary }}
            />
            Settled
          </span>
        </div>
        <span>Click any month dot to filter the dashboard</span>
      </div>
    </div>
  );
};

interface BillingMovementWaterfallProps {
  monthLabel: string;
  totalBilling: number;
  myShare: number;
  unassigned: number;
  outstanding: number;
  settled: number;
  othersShare: number;
  onActionClick?: () => void;
}

export const BillingMovementWaterfall: React.FC<BillingMovementWaterfallProps> = ({
  monthLabel,
  totalBilling,
  myShare,
  unassigned,
  outstanding,
  settled,
  othersShare,
  onActionClick,
}) => {
  const { preset } = useAppTheme();
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);

  const bars = useMemo(
    () => [
      {
        key: 'total',
        label: 'Billed',
        amount: totalBilling,
        displayAmount: formatCompactINR(totalBilling),
        color: preset.accent,
        base: 0,
        heightVal: totalBilling,
        note: 'Total card debits for selected period',
      },
      {
        key: 'my',
        label: 'My Share',
        amount: myShare,
        displayAmount: formatCompactINR(myShare),
        color: preset.accentSecondary,
        base: Math.max(0, totalBilling - myShare),
        heightVal: myShare,
        note: 'Owner personal spend',
      },
      {
        key: 'unassigned',
        label: 'Unassigned',
        amount: unassigned,
        displayAmount: formatCompactINR(unassigned),
        color: '#d9a645',
        base: Math.max(0, totalBilling - myShare - unassigned),
        heightVal: unassigned,
        note: 'Awaiting person assignment',
      },
      {
        key: 'outstanding',
        label: 'Unpaid',
        amount: outstanding,
        displayAmount: formatCompactINR(outstanding),
        color: '#c95d76',
        base: Math.max(0, settled),
        heightVal: outstanding,
        note: 'Remaining member receivables',
      },
      {
        key: 'settled',
        label: 'Settled',
        amount: settled,
        displayAmount: formatCompactINR(settled),
        color: preset.accentDeep,
        base: 0,
        heightVal: settled,
        note: 'Approved & direct paid settlements',
      },
    ],
    [totalBilling, myShare, unassigned, outstanding, settled, preset]
  );

  const scaleMax = Math.max(100, totalBilling);

  return (
    <div className="ds-card p-5 sm:p-6 flex flex-col justify-between gap-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--sb-text-secondary)]">
            Billing Breakdown Flow
          </div>
          <div className="flex items-baseline gap-2 mt-1 flex-wrap">
            <span className="text-[22px] sm:text-[24px] font-semibold text-[var(--sb-text-primary)] tracking-tight tabular-nums">
              {formatCurrency(othersShare)}
            </span>
            <span className="text-[12px] text-[var(--sb-text-secondary)]">
              receivable in {monthLabel}
            </span>
          </div>
        </div>
        {onActionClick && (
          <button
            type="button"
            onClick={onActionClick}
            className="p-1.5 rounded-lg text-[var(--sb-text-secondary)] hover:text-[var(--sb-text-primary)] hover:bg-[var(--sb-sidebar)] transition-colors"
            aria-label="Open Monthly Records"
            title="Open Monthly Records"
          >
            <MoreHorizontal className="w-4 h-4" />
          </button>
        )}
      </div>

      <div className="relative h-48 pt-6 pb-7 flex items-end justify-between gap-2.5 sm:gap-4 px-1">
        {[0, 0.5, 1].map((t) => (
          <div
            key={t}
            className="absolute left-0 right-0 border-t border-dashed border-[var(--sb-border-grid)] pointer-events-none"
            style={{ bottom: `${28 + t * 136}px` }}
          />
        ))}

        {bars.map((bar, idx) => {
          const chartH = 136;
          const pctBottom = (bar.base / scaleMax) * chartH;
          const pctHeight = bar.heightVal > 0 ? Math.max(10, (bar.heightVal / scaleMax) * chartH) : 4;
          const isHovered = hoveredKey === bar.key;

          return (
            <div
              key={bar.key}
              className="relative flex-1 flex flex-col items-center justify-end h-full min-w-0 group"
              onMouseEnter={() => setHoveredKey(bar.key)}
              onMouseLeave={() => setHoveredKey(null)}
            >
              <motion.span
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.1 + idx * 0.06, duration: 0.35 }}
                style={{ bottom: `${28 + pctBottom + pctHeight + 6}px` }}
                className="absolute text-[10.5px] font-semibold text-[var(--sb-text-primary)] tabular-nums whitespace-nowrap"
              >
                {bar.displayAmount}
              </motion.span>

              <motion.div
                initial={{ scaleY: 0, opacity: 0.6 }}
                animate={{ scaleY: 1, opacity: 1 }}
                transition={{
                  delay: idx * 0.065,
                  type: 'spring',
                  stiffness: 240,
                  damping: 24,
                }}
                style={{
                  bottom: `${28 + pctBottom}px`,
                  height: `${pctHeight}px`,
                  backgroundColor: bar.color,
                  transformOrigin: 'bottom',
                }}
                className={`absolute w-full max-w-[44px] rounded-lg transition-all duration-200 ${
                  isHovered ? 'shadow-md ring-2 ring-offset-1 ring-[var(--sb-accent)]/30' : ''
                }`}
              />

              <span className="absolute bottom-0 text-[11px] font-medium text-[var(--sb-text-secondary)] truncate max-w-full">
                {bar.label}
              </span>

              <AnimatePresence>
                {isHovered && (
                  <motion.div
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 2 }}
                    className="pointer-events-none absolute -top-2 z-20 bg-[var(--sb-dark-btn)] text-white text-[11px] rounded-lg px-2.5 py-1.5 shadow-lg whitespace-nowrap"
                  >
                    <div className="font-semibold tabular-nums">
                      {bar.label}: {formatCurrency(bar.amount)}
                    </div>
                    <div className="text-white/75 text-[10px]">{bar.note}</div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          );
        })}
      </div>
    </div>
  );
};

interface SettlementHeatmapProps {
  cardRows: HeatmapRow[];
  memberRows: HeatmapRow[];
  monthColumns: Array<{ key: string; shortLabel: string; label: string }>;
}

const getHeatStyle = (
  pct: number | null,
  preset: ThemePreset
): { bg: string; text: string } => {
  if (pct === null) return { bg: 'var(--sb-elevated)', text: 'var(--sb-text-muted)' };
  if (pct >= 99.5) return { bg: preset.heatHigh, text: '#ffffff' };
  if (pct >= 80) return { bg: preset.heatMidHigh, text: '#ffffff' };
  if (pct >= 55) return { bg: preset.heatMid, text: '#ffffff' };
  if (pct >= 25) return { bg: preset.heatMidLow, text: '#161822' };
  if (pct > 0) return { bg: preset.heatLow, text: '#161822' };
  return { bg: '#f9e7ec', text: '#a14359' };
};

export const SettlementHeatmap: React.FC<SettlementHeatmapProps> = ({
  cardRows,
  memberRows,
  monthColumns,
}) => {
  const { preset } = useAppTheme();
  const [mode, setMode] = useState<'cards' | 'members'>('cards');
  const rows = mode === 'cards' ? cardRows : memberRows;
  const cols = monthColumns.slice(-5);

  return (
    <div className="ds-card p-5 sm:p-6 flex flex-col gap-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--sb-text-secondary)]">
            Settlement Rate Matrix
          </div>
          <p className="text-[12px] text-[var(--sb-text-muted)] mt-0.5">
            Percentage settled across recent billing cycles
          </p>
        </div>

        <div className="flex items-center gap-0.5 bg-[var(--sb-sidebar)] border border-[var(--sb-border)] rounded-lg p-0.5 shrink-0">
          {(['cards', 'members'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setMode(tab)}
              className={`relative px-2.5 py-1 rounded-md text-[11.5px] font-medium transition-colors capitalize ${
                mode === tab
                  ? 'text-[var(--sb-text-primary)]'
                  : 'text-[var(--sb-text-secondary)] hover:text-[var(--sb-text-primary)]'
              }`}
            >
              {mode === tab && (
                <motion.span
                  layoutId="heatmapModePill"
                  className="absolute inset-0 bg-white rounded-md shadow-xs border border-[var(--sb-border)]/80"
                  transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                />
              )}
              <span className="relative z-10">{tab}</span>
            </button>
          ))}
        </div>
      </div>

      {rows.length === 0 || cols.length === 0 ? (
        <div className="h-44 flex items-center justify-center text-[13px] text-[var(--sb-text-secondary)]">
          No {mode} settlement history recorded yet.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <div className="min-w-[310px] space-y-1.5">
            <div
              className="grid gap-1.5 items-center text-[10.5px] font-semibold text-[var(--sb-text-muted)]"
              style={{
                gridTemplateColumns: `minmax(96px, 1.3fr) repeat(${cols.length}, minmax(48px, 1fr))`,
              }}
            >
              <span className="truncate">{mode === 'cards' ? 'Card' : 'Member'}</span>
              {cols.map((col) => (
                <span key={col.key} className="text-center truncate">
                  {col.shortLabel}
                </span>
              ))}
            </div>

            <AnimatePresence mode="wait">
              <motion.div
                key={mode}
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.2 }}
                className="space-y-1.5"
              >
                {rows.slice(0, 7).map((row) => (
                  <div
                    key={row.id}
                    className="grid gap-1.5 items-center"
                    style={{
                      gridTemplateColumns: `minmax(96px, 1.3fr) repeat(${cols.length}, minmax(48px, 1fr))`,
                    }}
                  >
                    <div
                      className="text-[12px] font-medium text-[var(--sb-text-primary)] truncate"
                      title={row.label}
                    >
                      {row.label}
                    </div>
                    {cols.map((col) => {
                      const cell = row.cells.find((c) => c.monthKey === col.key);
                      const pct = cell ? cell.pct : null;
                      const style = getHeatStyle(pct, preset);
                      const tooltip =
                        cell && toPaise(cell.total) > 0
                          ? `${row.label} · ${col.label}: ${formatCurrency(cell.settled)} / ${formatCurrency(cell.total)}`
                          : `${row.label} · ${col.label}: No bill`;
                      return (
                        <div
                          key={col.key}
                          title={tooltip}
                          style={{ backgroundColor: style.bg, color: style.text }}
                          className="h-7 rounded-md flex items-center justify-center text-[10.5px] font-semibold tabular-nums transition-all duration-200 hover:scale-[1.04] cursor-default"
                        >
                          {pct === null ? '—' : `${Math.round(pct)}%`}
                        </div>
                      );
                    })}
                  </div>
                ))}
              </motion.div>
            </AnimatePresence>
          </div>
        </div>
      )}

      <div className="flex items-center justify-end gap-1.5 text-[10.5px] text-[var(--sb-text-muted)] pt-1 border-t border-[var(--sb-border-subtle)]">
        <span>Low</span>
        {['#f9e7ec', preset.heatLow, preset.heatMidLow, preset.heatMid, preset.heatHigh].map(
          (c, i) => (
            <span
              key={i}
              className="w-3.5 h-2.5 rounded-xs transition-colors duration-200"
              style={{ backgroundColor: c }}
            />
          )
        )}
        <span>100%</span>
      </div>
    </div>
  );
};
