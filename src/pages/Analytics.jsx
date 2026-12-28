import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api.js';
import { toast } from '../lib/toast.js';
import {
  formatNumber, formatDuration, formatPercent, formatShortDate,
} from '../lib/format.js';
import Icon from '../components/Icon.jsx';
import { Avatar } from '../components/ui.jsx';

const W = 760;
const H = 286;
const PL = 46;
const PR = 18;
const PT = 20;
const PB = 38;
const PLOT_W = W - PL - PR;
const PLOT_H = H - PT - PB;

const METRICS = [
  { key: 'conversations', label: '对话量', icon: 'message' },
  { key: 'first', label: '首次响应', icon: 'clock' },
  { key: 'csat', label: '满意度', icon: 'heart' },
];

const CHART_COLORS = {
  conversations: 'var(--forest-2)',
  resolved: 'var(--coral)',
  csat: 'var(--gold)',
  firstResponseSec: 'var(--forest-3)',
};

const CHANNEL_COLORS = {
  web: 'var(--forest-2)',
  email: 'var(--coral)',
  instagram: 'var(--gold)',
  whatsapp: '#3E6F8A',
};

const CHART_KEYS = {
  conversations: ['conversations', 'resolved'],
  first: ['firstResponseSec'],
  csat: ['csat'],
};

const KEY_LABELS = {
  conversations: '对话总量',
  resolved: '已解决',
  firstResponseSec: '首次响应',
  csat: '满意度',
};

function formatMetric(key, value) {
  if (key === 'csat') return `${Number(value).toFixed(2)} / 5`;
  if (key === 'firstResponseSec') return formatDuration(value);
  return formatNumber(Math.round(value));
}

function formatAxis(key, value) {
  if (key === 'csat') return Number(value).toFixed(2);
  if (key === 'firstResponseSec') return `${Math.round(value)}s`;
  return formatNumber(Math.round(value));
}

function dayTick(date) {
  const parts = String(date || '').split('-');
  if (parts.length < 3) return date || '';
  return `${Number(parts[1])}/${Number(parts[2])}`;
}

function Sparkline({ values = [], tone = 'forest' }) {
  if (!values.length) return null;
  const width = 104;
  const height = 34;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const points = values.map((v, i) => {
    const x = values.length === 1 ? width / 2 : (i / (values.length - 1)) * (width - 4) + 2;
    const y = height - 4 - ((v - min) / span) * (height - 10);
    return [x, y];
  });
  const line = points.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const area = `${line} L${points[points.length - 1][0].toFixed(1)},${height - 1} L${points[0][0].toFixed(1)},${height - 1} Z`;
  const last = points[points.length - 1];
  return (
    <svg className={`an-spark an-spark--${tone}`} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      <path d={area} className="an-spark__area" />
      <path d={line} className="an-spark__line" />
      <circle cx={last[0]} cy={last[1]} r="2.4" className="an-spark__dot" />
    </svg>
  );
}

function Delta({ value, invert = false }) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) {
    return <span className="an-delta an-delta--flat">—</span>;
  }
  const num = Number(value);
  const flat = Math.abs(num) < 0.05;
  const good = flat ? false : (invert ? num < 0 : num > 0);
  return (
    <span className={`an-delta ${flat ? 'an-delta--flat' : good ? 'an-delta--good' : 'an-delta--bad'}`}>
      <Icon name={num >= 0 ? 'arrowUpRight' : 'arrowDownRight'} size={12} />
      {Math.abs(num).toFixed(1)}%
      <span className="an-delta__hint">较上周期</span>
    </span>
  );
}

function buildChart(series, metric) {
  const keys = CHART_KEYS[metric];
  const values = series.flatMap((row) => keys.map((k) => Number(row[k] || 0)));
  const rawMin = Math.min(...values);
  const rawMax = Math.max(...values);
  let min;
  let max;
  if (metric === 'csat') {
    min = Math.max(0, rawMin - 0.12);
    max = Math.min(5, rawMax + 0.12);
  } else if (metric === 'conversations') {
    min = 0;
    max = Math.ceil(rawMax * 1.12);
  } else {
    min = 0;
    max = Math.ceil(rawMax * 1.15);
  }
  if (max === min) max = min + 1;

  const x = (i) => (series.length <= 1 ? PL + PLOT_W / 2 : PL + (i / (series.length - 1)) * PLOT_W);
  const y = (v) => PT + (1 - (v - min) / (max - min)) * PLOT_H;
  const paths = keys.map((key) => series.map((row, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(Number(row[key] || 0)).toFixed(1)}`).join(' '));
  const area = series.length > 1
    ? `${paths[0]} L${x(series.length - 1).toFixed(1)},${(PT + PLOT_H).toFixed(1)} L${x(0).toFixed(1)},${(PT + PLOT_H).toFixed(1)} Z`
    : '';
  const ticks = Array.from({ length: 5 }, (_, i) => min + ((max - min) * i) / 4);
  return { keys, x, y, min, max, paths, area, ticks };
}

function buildCsv(data) {
  const head = ['日期', '对话总量', '已解决', '解决率', '满意度', '首次响应(秒)', '平均处理时长(秒)'];
  const rows = data.series.map((row) => [
    row.date,
    row.conversations,
    row.resolved,
    `${((row.resolved / row.conversations) * 100).toFixed(1)}%`,
    row.csat.toFixed(2),
    row.firstResponseSec,
    row.resolutionSec,
  ]);
  return [head, ...rows].map((line) => line.join(',')).join('\n');
}

export default function Analytics() {
  const [range, setRange] = useState(7);
  const [metric, setMetric] = useState('conversations');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [hover, setHover] = useState(null);

  const load = useCallback(async (nextRange) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api(`/api/analytics?range=${nextRange}`);
      setData(res);
    } catch (err) {
      setError(err.message || '数据加载失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(range);
    setHover(null);
  }, [range, load]);

  useEffect(() => {
    setHover(null);
  }, [metric]);

  const chart = useMemo(() => {
    if (!data?.series?.length) return null;
    return buildChart(data.series, metric);
  }, [data, metric]);

  const derived = useMemo(() => {
    if (!data?.series?.length) return null;
    const series = data.series;
    const peak = series.reduce((best, row) => (row.conversations > best.conversations ? row : best), series[0]);
    const topChannel = data.channels?.[0] || null;
    const topAgent = [...(data.teamStats || [])].sort((a, b) => b.handled - a.handled)[0] || null;
    return {
      peak,
      topChannel,
      topAgent,
      convSpark: series.map((row) => row.conversations),
      resolveSpark: series.map((row) => (row.conversations ? row.resolved / row.conversations : 0)),
      csatSpark: series.map((row) => row.csat),
      firstSpark: series.map((row) => row.firstResponseSec),
    };
  }, [data]);

  const donutStyle = useMemo(() => {
    const channels = data?.channels || [];
    if (!channels.length) return { background: 'var(--line-soft)' };
    let acc = 0;
    const stops = channels.map((c) => {
      const from = acc;
      acc += (c.share || 0) * 100;
      return `${CHANNEL_COLORS[c.key] || 'var(--ink-3)'} ${from.toFixed(2)}% ${acc.toFixed(2)}%`;
    });
    return { background: `conic-gradient(${stops.join(', ')})` };
  }, [data]);

  const exportCsv = () => {
    if (!data) return;
    const blob = new Blob([`\ufeff${buildCsv(data)}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `moss-analytics-${data.range}d.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast('报告已导出为 CSV');
  };

  const onChartMove = (e) => {
    if (!chart || !data?.series?.length) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * W;
    const ratio = (px - PL) / PLOT_W;
    const idx = Math.round(ratio * (data.series.length - 1));
    if (idx >= 0 && idx < data.series.length) setHover(idx);
  };

  const maxTopic = Math.max(...(data?.topics || []).map((t) => t.value), 1);
  const tickStep = data?.series?.length ? Math.max(1, Math.ceil(data.series.length / 7)) : 1;

  if (error && !data) {
    return (
      <div className="page an-page">
        <div className="page-head">
          <div>
            <span className="eyebrow">Analytics · 数据洞察</span>
            <h1>数据洞察<em>Insights</em></h1>
          </div>
        </div>
        <div className="card an-error">
          <span className="an-error__icon"><Icon name="info" size={22} /></span>
          <h3>暂时拿不到数据</h3>
          <p>{error}</p>
          <button type="button" className="btn btn--primary btn--sm" onClick={() => load(range)}>
            <Icon name="refresh" size={13} /> 重新加载
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="page an-page">
      <div className="page-head">
        <div>
          <span className="eyebrow">Analytics · 数据洞察</span>
          <h1>数据洞察<em>Insights</em></h1>
          <p className="page-head__desc">看得见的服务，才守得住。每一段等待、每一次解决，都值得被认真记录。</p>
        </div>
        <div className="page-head__actions">
          <div className="segmented an-range" role="tablist" aria-label="统计范围">
            {[{ key: 7, label: '近 7 天' }, { key: 30, label: '近 30 天' }].map((r) => (
              <button
                key={r.key}
                type="button"
                role="tab"
                aria-selected={range === r.key}
                className={range === r.key ? 'is-active' : ''}
                onClick={() => setRange(r.key)}
              >
                {r.label}
              </button>
            ))}
          </div>
          <button type="button" className="btn btn--outline" onClick={exportCsv} disabled={!data}>
            <Icon name="save" size={14} /> 导出 CSV
          </button>
        </div>
      </div>

      {loading && !data ? (
        <div className="an-loading" aria-label="正在加载数据">
          <div className="an-kpis">
            {[0, 1, 2, 3].map((i) => <div key={i} className="an-skeleton an-skeleton--kpi" />)}
          </div>
          <div className="an-skeleton an-skeleton--chart" />
        </div>
      ) : data && derived ? (
        <>
          <div className="an-kpis">
            <div className="an-kpi card">
              <div className="an-kpi__top">
                <span className="an-kpi__label"><span className="an-kpi__icon an-kpi__icon--forest"><Icon name="message" size={15} /></span>对话总量</span>
                <Sparkline values={derived.convSpark} tone="forest" />
              </div>
              <div className="an-kpi__value">{formatNumber(data.totals.conversations)}<small>个</small></div>
              <div className="an-kpi__foot">
                <Delta value={data.deltas?.conversations} />
                <span className="an-kpi__note">已解决 {formatNumber(data.totals.resolved)} 个</span>
              </div>
            </div>

            <div className="an-kpi card">
              <div className="an-kpi__top">
                <span className="an-kpi__label"><span className="an-kpi__icon an-kpi__icon--lime"><Icon name="checkCircle" size={15} /></span>解决率</span>
                <Sparkline values={derived.resolveSpark} tone="lime" />
              </div>
              <div className="an-kpi__value">{formatPercent(data.totals.resolutionRate, 1)}</div>
              <div className="an-kpi__foot">
                <Delta value={data.deltas?.resolutionRate} />
                <span className="an-kpi__note">平均处理 {formatDuration(data.totals.resolutionSec)}</span>
              </div>
            </div>

            <div className="an-kpi card">
              <div className="an-kpi__top">
                <span className="an-kpi__label"><span className="an-kpi__icon an-kpi__icon--gold"><Icon name="heart" size={15} /></span>满意度</span>
                <Sparkline values={derived.csatSpark} tone="gold" />
              </div>
              <div className="an-kpi__value">{data.totals.csat.toFixed(2)}<small>/ 5</small></div>
              <div className="an-kpi__foot">
                <Delta value={data.deltas?.csat} />
                <span className="an-kpi__note">来自对话结束后的评价</span>
              </div>
            </div>

            <div className="an-kpi card">
              <div className="an-kpi__top">
                <span className="an-kpi__label"><span className="an-kpi__icon an-kpi__icon--coral"><Icon name="clock" size={15} /></span>首次响应</span>
                <Sparkline values={derived.firstSpark} tone="coral" />
              </div>
              <div className="an-kpi__value an-kpi__value--time">{formatDuration(data.totals.firstResponseSec)}</div>
              <div className="an-kpi__foot">
                <Delta value={data.deltas?.firstResponseSec} invert />
                <span className="an-kpi__note">越快越好，越低越棒</span>
              </div>
            </div>
          </div>

          <div className="an-insight">
            <span className="an-insight__mark"><Icon name="sparkles" size={16} /></span>
            <p>
              近 {data.range} 天共收到 <strong>{formatNumber(data.totals.conversations)}</strong> 个对话，
              解决率 <strong>{formatPercent(data.totals.resolutionRate, 1)}</strong>。
              <strong>{formatShortDate(derived.peak.date)}</strong> 是咨询高峰（{derived.peak.conversations} 个），
              {derived.topChannel && <> <strong>{derived.topChannel.label}</strong> 是主要入口，占 {formatPercent(derived.topChannel.share, 0)}。</>}
              {derived.topAgent?.member && <> <strong>{derived.topAgent.member.name}</strong> 本期处理了 {derived.topAgent.handled} 个对话。</>}
            </p>
            <span className="an-insight__tag mono">AUTO SUMMARY</span>
          </div>

          <div className="an-grid">
            <section className="an-chart card">
              <div className="an-card-head">
                <div>
                  <span className="eyebrow">Conversation Trend</span>
                  <h3>服务趋势</h3>
                </div>
                <div className="an-chart__tabs" role="tablist" aria-label="图表指标">
                  {METRICS.map((m) => (
                    <button
                      key={m.key}
                      type="button"
                      role="tab"
                      aria-selected={metric === m.key}
                      className={metric === m.key ? 'is-active' : ''}
                      onClick={() => setMetric(m.key)}
                    >
                      <Icon name={m.icon} size={13} /> {m.label}
                    </button>
                  ))}
                </div>
              </div>

              {chart && (
                <div className="an-chart__legend">
                  {chart.keys.map((key) => (
                    <span key={key} className="an-legend">
                      <i style={{ background: CHART_COLORS[key] }} />{KEY_LABELS[key]}
                    </span>
                  ))}
                  <span className="an-chart__range-hint">
                    最近 {data.range} 天 · {formatShortDate(data.series[0].date)} – {formatShortDate(data.series[data.series.length - 1].date)}
                  </span>
                </div>
              )}

              <div className="an-chart__canvas">
                {chart && (
                  <>
                    <svg
                      className="an-chart__svg"
                      viewBox={`0 0 ${W} ${H}`}
                      role="img"
                      aria-label={`${METRICS.find((m) => m.key === metric)?.label}趋势图`}
                      onMouseMove={onChartMove}
                      onMouseLeave={() => setHover(null)}
                    >
                      <defs>
                        <linearGradient id="anAreaGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="var(--forest-2)" stopOpacity="0.22" />
                          <stop offset="100%" stopColor="var(--forest-2)" stopOpacity="0" />
                        </linearGradient>
                      </defs>
                      {chart.ticks.map((t) => (
                        <g key={t}>
                          <line x1={PL} x2={W - PR} y1={chart.y(t)} y2={chart.y(t)} className="an-grid-line" />
                          <text x={PL - 10} y={chart.y(t) + 4} textAnchor="end" className="an-axis-text">{formatAxis(chart.keys[0], t)}</text>
                        </g>
                      ))}
                      {data.series.map((row, i) => {
                        const show = i === 0 || i === data.series.length - 1 || i % tickStep === 0;
                        if (!show) return null;
                        return (
                          <text key={row.date} x={chart.x(i)} y={H - 12} textAnchor="middle" className="an-axis-text">
                            {dayTick(row.date)}
                          </text>
                        );
                      })}
                      {chart.area && <path d={chart.area} fill="url(#anAreaGrad)" />}
                      {chart.paths.map((path, idx) => (
                        <path
                          key={chart.keys[idx]}
                          d={path}
                          fill="none"
                          stroke={CHART_COLORS[chart.keys[idx]]}
                          strokeWidth={chart.keys[idx] === 'resolved' ? 2 : 2.6}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeDasharray={chart.keys[idx] === 'resolved' ? '5 5' : undefined}
                        />
                      ))}
                      {hover !== null && (
                        <g>
                          <line
                            x1={chart.x(hover)} x2={chart.x(hover)}
                            y1={PT} y2={PT + PLOT_H}
                            className="an-hover-line"
                          />
                          {chart.keys.map((key) => (
                            <circle
                              key={key}
                              cx={chart.x(hover)}
                              cy={chart.y(Number(data.series[hover][key] || 0))}
                              r="4.5"
                              fill={CHART_COLORS[key]}
                              stroke="var(--card)"
                              strokeWidth="2.5"
                            />
                          ))}
                        </g>
                      )}
                      {data.series.length > 1 && hover === null && (
                        <circle
                          cx={chart.x(data.series.length - 1)}
                          cy={chart.y(Number(data.series[data.series.length - 1][chart.keys[0]] || 0))}
                          r="4"
                          fill={CHART_COLORS[chart.keys[0]]}
                          stroke="var(--card)"
                          strokeWidth="2.5"
                        />
                      )}
                    </svg>

                    {hover !== null && (
                      <div
                        className="an-tip"
                        style={{ left: `${Math.min(86, Math.max(14, (chart.x(hover) / W) * 100))}%` }}
                      >
                        <span className="an-tip__date">{formatShortDate(data.series[hover].date)}</span>
                        {chart.keys.map((key) => (
                          <div key={key} className="an-tip__row">
                            <i style={{ background: CHART_COLORS[key] }} />
                            <span>{KEY_LABELS[key]}</span>
                            <strong>{formatMetric(key, data.series[hover][key])}</strong>
                          </div>
                        ))}
                        <span className="an-tip__foot">解决率 {formatPercent(data.series[hover].resolved / data.series[hover].conversations, 0)}</span>
                      </div>
                    )}
                  </>
                )}
              </div>

              <div className="an-chart__foot">
                <div className="an-chart__foot-item">
                  <span>本周期平均</span>
                  <strong>
                    {metric === 'conversations' && `每天 ${(data.totals.conversations / data.range).toFixed(1)} 个对话`}
                    {metric === 'first' && `首次响应 ${formatDuration(data.totals.firstResponseSec)}`}
                    {metric === 'csat' && `满意度 ${data.totals.csat.toFixed(2)} / 5`}
                  </strong>
                </div>
                <div className="an-chart__foot-item">
                  <span>最高一天</span>
                  <strong>{formatShortDate(derived.peak.date)} · {derived.peak.conversations} 个对话</strong>
                </div>
              </div>
            </section>

            <section className="an-side">
              <div className="an-channels card">
                <div className="an-card-head">
                  <div>
                    <span className="eyebrow">Channels</span>
                    <h3>对话入口</h3>
                  </div>
                  <span className="an-card-head__hint">按来源</span>
                </div>
                <div className="an-donut-wrap">
                  <div className="an-donut" style={donutStyle}>
                    <div className="an-donut__hole">
                      <strong>{formatNumber(data.totals.conversations)}</strong>
                      <span>对话总量</span>
                    </div>
                  </div>
                  <div className="an-donut-legend">
                    {data.channels.map((c) => (
                      <div key={c.key} className="an-channel-row">
                        <span className="an-channel-row__name">
                          <i style={{ background: CHANNEL_COLORS[c.key] || 'var(--ink-3)' }} />{c.label}
                        </span>
                        <span className="an-channel-row__value">{formatPercent(c.share, 0)}</span>
                        <span className="an-channel-row__num">{formatNumber(c.value)}</span>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="an-channels__foot">
                  <Icon name="info" size={13} />
                  <span>网站聊天仍是客人最习惯的方式，邮件与社媒是重要的补充入口。</span>
                </div>
              </div>

              <div className="an-topics card">
                <div className="an-card-head">
                  <div>
                    <span className="eyebrow">Topics</span>
                    <h3>他们在问什么</h3>
                  </div>
                  <span className="an-card-head__hint">Top {data.topics.length}</span>
                </div>
                <div className="an-topics__list">
                  {data.topics.map((t, i) => (
                    <div key={t.label} className="an-topic">
                      <div className="an-topic__head">
                        <span><i className="an-topic__rank mono">{String(i + 1).padStart(2, '0')}</i>{t.label}</span>
                        <strong>{formatNumber(t.value)}</strong>
                      </div>
                      <div className="an-topic__bar">
                        <i style={{ width: `${Math.max(6, (t.value / maxTopic) * 100)}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </section>
          </div>

          <section className="an-team card">
            <div className="an-card-head">
              <div>
                <span className="eyebrow">Team Performance</span>
                <h3>团队表现</h3>
              </div>
              <span className="an-card-head__hint">近 {data.range} 天 · 按处理量排序</span>
            </div>
            <div className="an-team__table">
              <div className="an-team__head">
                <span>成员</span>
                <span>处理对话</span>
                <span>首次响应</span>
                <span>满意度</span>
                <span>解决率</span>
              </div>
              {[...data.teamStats].sort((a, b) => b.handled - a.handled).map((s, i) => {
                const member = s.member || { name: '团队成员', role: '客服', color: '#8A7E6A' };
                const best = i === 0;
                return (
                  <div key={s.id} className={`an-team-row ${best ? 'is-best' : ''}`}>
                    <div className="an-team-row__member">
                      <span className="an-team-row__rank mono">{String(i + 1).padStart(2, '0')}</span>
                      <Avatar name={member.name} color={member.color} size={34} online={member.online === 1} />
                      <div>
                        <strong>{member.name}<span className="an-team-row__role">{member.role}</span></strong>
                        <span>{best ? '本期处理量最高' : member.email || '客服伙伴'}</span>
                      </div>
                    </div>
                    <div className="an-team-row__cell">
                      <strong>{s.handled}</strong>
                      <span>个对话</span>
                    </div>
                    <div className="an-team-row__cell">
                      <strong>{formatDuration(s.firstResponse)}</strong>
                      <span>平均首响</span>
                    </div>
                    <div className="an-team-row__cell">
                      <strong>{s.csat.toFixed(1)}<small>/5</small></strong>
                      <span>客户评分</span>
                    </div>
                    <div className="an-team-row__cell an-team-row__cell--rate">
                      <div className="an-team-row__rate-top">
                        <strong>{formatPercent(s.resolution, 0)}</strong>
                        <span>已解决</span>
                      </div>
                      <div className="an-team-row__track"><i style={{ width: `${Math.round(s.resolution * 100)}%` }} /></div>
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="an-team__foot">
              <span><Icon name="sparkles" size={13} /> 首次响应按对话加权计算，越低越好。</span>
              <span className="mono">MOSS DESK · WEEKLY SIGNAL</span>
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}
