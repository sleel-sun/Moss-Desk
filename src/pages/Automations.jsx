import { useMemo, useState } from 'react';
import { api } from '../lib/api.js';
import { toast } from '../lib/toast.js';
import { formatNumber } from '../lib/format.js';
import Icon from '../components/Icon.jsx';
import { Toggle, Modal, EmptyState } from '../components/ui.jsx';

const STEP_META = {
  trigger: { label: '触发', icon: 'bolt' },
  message: { label: '发送消息', icon: 'message' },
  delay: { label: '等待', icon: 'clock' },
  action: { label: '处理动作', icon: 'play' },
  tag: { label: '打上标签', icon: 'tag' },
};

const FILTERS = [
  { key: 'all', label: '全部' },
  { key: 'active', label: '运行中' },
  { key: 'paused', label: '已暂停' },
];

export default function Automations({ boot, setBoot }) {
  const automations = boot.automations || [];
  const templates = boot.automationTemplates || [];
  const [filter, setFilter] = useState('all');
  const [pendingId, setPendingId] = useState(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [templateId, setTemplateId] = useState(templates[0]?.id || '');
  const [name, setName] = useState(templates[0]?.name || '');
  const [saving, setSaving] = useState(false);

  const stats = useMemo(() => {
    const active = automations.filter((a) => a.active);
    const runs = automations.reduce((sum, a) => sum + (a.runs || 0), 0);
    const conversion = active.length
      ? active.reduce((sum, a) => sum + (a.conversion || 0), 0) / active.length
      : 0;
    return { active: active.length, total: automations.length, runs, conversion };
  }, [automations]);

  const counts = useMemo(() => ({
    all: automations.length,
    active: automations.filter((a) => a.active).length,
    paused: automations.filter((a) => !a.active).length,
  }), [automations]);

  const visible = automations.filter((a) => {
    if (filter === 'active') return a.active;
    if (filter === 'paused') return !a.active;
    return true;
  });

  const toggleAutomation = async (auto, active) => {
    setPendingId(auto.id);
    try {
      const res = await api(`/api/automations/${auto.id}`, { method: 'PATCH', body: { active } });
      setBoot((prev) => ({
        ...prev,
        automations: prev.automations.map((a) => (a.id === auto.id ? res.automation : a)),
      }));
      toast(active ? `「${auto.name}」已开始运行` : `「${auto.name}」已暂停`);
    } catch (err) {
      toast(err.message || '操作失败，请稍后再试', 'error');
    } finally {
      setPendingId(null);
    }
  };

  const openCreate = (presetId) => {
    const tpl = templates.find((t) => t.id === presetId) || templates[0];
    setTemplateId(tpl?.id || '');
    setName(tpl?.name || '');
    setCreateOpen(true);
  };

  const pickTemplate = (tpl) => {
    setTemplateId(tpl.id);
    setName((prev) => (!prev || templates.some((t) => t.name === prev) ? tpl.name : prev));
  };

  const selectedTemplate = templates.find((t) => t.id === templateId) || templates[0];

  const createAutomation = async () => {
    if (saving) return;
    if (!name.trim()) { toast('请先给这条自动化起个名字', 'error'); return; }
    setSaving(true);
    try {
      const res = await api('/api/automations', {
        method: 'POST',
        body: { templateId, name: name.trim() },
      });
      setBoot((prev) => ({ ...prev, automations: [...prev.automations, res.automation] }));
      setCreateOpen(false);
      setFilter('all');
      toast('自动化已创建并开始运行');
    } catch (err) {
      toast(err.message || '创建失败，请稍后再试', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="page auto-page">
      <div className="page-head">
        <div>
          <span className="eyebrow">Automations · 自动化</span>
          <h1>自动化<em>On Autopilot</em></h1>
          <p className="page-head__desc">把重复的回答交给流程。让团队把时间留给真正需要被听见的人。</p>
        </div>
        <div className="page-head__actions">
          <span className="auto-head__live"><i />{stats.active} 条流程正在运行</span>
          <button type="button" className="btn btn--primary" onClick={() => openCreate()}>
            <Icon name="plus" size={15} /> 新建自动化
          </button>
        </div>
      </div>

      <section className="auto-banner">
        <div className="auto-banner__copy">
          <span className="eyebrow">Always-on · 始终在线</span>
          <h2>你休息的时候，<br /><em>流程仍在照顾客人。</em></h2>
          <p>从第一条欢迎语，到超时提醒和满意度回访，把好服务写成一条条可靠的路径。每一个触发、动作与结果，都清清楚楚。</p>
          <div className="auto-banner__stats">
            <div><strong>{stats.active}<small>/{stats.total}</small></strong><span>运行中的流程</span></div>
            <div><strong>{formatNumber(stats.runs)}</strong><span>累计执行次数</span></div>
            <div><strong>{Math.round(stats.conversion * 100)}<small>%</small></strong><span>平均转化率</span></div>
          </div>
        </div>
        <div className="auto-banner__art" aria-hidden="true">
          <div className="auto-orbit auto-orbit--outer" />
          <div className="auto-orbit auto-orbit--inner" />
          <span className="auto-orbit__badge">24 / 7</span>
          <div className="auto-banner__flow">
            <div className="auto-banner__node auto-banner__node--one">
              <span className="auto-banner__node-icon"><Icon name="message" size={15} /></span>
              <div><strong>访客发来消息</strong><span>新访客 · 19:42</span></div>
              <i className="auto-banner__pulse" />
            </div>
            <div className="auto-banner__node auto-banner__node--two">
              <span className="auto-banner__node-icon auto-banner__node-icon--coral"><Icon name="sparkles" size={15} /></span>
              <div><strong>发出欢迎语与推荐</strong><span>耗时 0.6 秒</span></div>
              <Icon name="check" size={13} />
            </div>
            <div className="auto-banner__node auto-banner__node--three">
              <span className="auto-banner__node-icon auto-banner__node-icon--lime"><Icon name="tag" size={15} /></span>
              <div><strong>打上「新访客」标签</strong><span>自动分派给林可</span></div>
              <Icon name="check" size={13} />
            </div>
          </div>
          <span className="auto-banner__caption mono">AUTOMATION · FLOWING</span>
        </div>
      </section>

      <div className="auto-toolbar">
        <div className="auto-toolbar__left">
          <span className="eyebrow">Your Flows</span>
          <h3>正在使用的流程 <span>{stats.total}</span></h3>
        </div>
        <div className="segmented" role="tablist" aria-label="筛选自动化">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              role="tab"
              aria-selected={filter === f.key}
              className={filter === f.key ? 'is-active' : ''}
              onClick={() => setFilter(f.key)}
            >
              {f.label}<span className="auto-toolbar__num">{counts[f.key]}</span>
            </button>
          ))}
        </div>
      </div>

      {visible.length === 0 ? (
        <div className="card">
          <EmptyState
            icon="bolt"
            title={filter === 'paused' ? '没有暂停中的流程' : '还没有自动化'}
            description="从模板开始，把团队重复做的事交给流程。"
            action={<button type="button" className="btn btn--primary btn--sm" onClick={() => openCreate()}><Icon name="plus" size={13} /> 新建自动化</button>}
          />
        </div>
      ) : (
        <div className="auto-grid">
          {visible.map((a, index) => {
            const steps = a.steps || [];
            return (
              <article key={a.id} className={`auto-card card ${a.active ? 'is-active' : 'is-paused'}`} style={{ '--auto-delay': `${index * 40}ms` }}>
                <div className="auto-card__top">
                  <span className="auto-card__icon"><Icon name={a.icon || 'sparkles'} size={20} strokeWidth={1.6} /></span>
                  <div className="auto-card__title">
                    <h3>{a.name}</h3>
                    <span className={`auto-state ${a.active ? 'is-on' : ''}`}><i />{a.active ? '运行中' : '已暂停'}</span>
                  </div>
                  <Toggle
                    checked={!!a.active}
                    onChange={(next) => toggleAutomation(a, next)}
                    label={`${a.name} 开关`}
                    disabled={pendingId === a.id}
                  />
                </div>
                <p className="auto-card__desc">{a.description}</p>

                <div className="auto-card__trigger">
                  <span className="auto-card__trigger-label"><Icon name="bolt" size={11} /> WHEN</span>
                  <span>{a.trigger}</span>
                </div>

                <ol className="auto-steps">
                  {steps.map((step, i) => {
                    const meta = STEP_META[step.type] || STEP_META.action;
                    return (
                      <li key={`${step.label}-${i}`} className={`auto-step auto-step--${step.type}`}>
                        <span className="auto-step__node"><Icon name={meta.icon} size={12} /></span>
                        <div className="auto-step__text">
                          <span className="auto-step__type">{meta.label}</span>
                          <span className="auto-step__label">{step.label}</span>
                        </div>
                        {i < steps.length - 1 && <span className="auto-step__line" aria-hidden="true" />}
                      </li>
                    );
                  })}
                </ol>

                <div className="auto-card__foot">
                  <span className="auto-card__metric"><Icon name="play" size={11} /> {formatNumber(a.runs || 0)} 次执行</span>
                  <span className="auto-card__metric"><Icon name="activity" size={11} /> {Math.round((a.conversion || 0) * 100)}% 转化</span>
                  <span className="auto-card__id mono">{a.id.replace(/^au_/, 'flow_')}</span>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <div className="auto-foot-note">
        <span className="auto-foot-note__mark"><Icon name="info" size={14} /></span>
        <p>自动化会在访客消息到达时自动执行；暂停后流程会保留，但不再触发新的动作。你随时可以重新打开它。</p>
      </div>

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        eyebrow="NEW AUTOMATION"
        title="从模板新建自动化"
        width={780}
        footer={(
          <>
            <button type="button" className="btn btn--ghost" onClick={() => setCreateOpen(false)}>取消</button>
            <button type="button" className="btn btn--primary" onClick={createAutomation} disabled={saving || !name.trim()}>
              <Icon name="play" size={14} /> {saving ? '正在创建…' : '创建并开始运行'}
            </button>
          </>
        )}
      >
        <div className="auto-tpl-picker">
          <div className="auto-tpl-picker__grid">
            {templates.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                className={`auto-tpl ${templateId === tpl.id ? 'is-picked' : ''}`}
                onClick={() => pickTemplate(tpl)}
                aria-pressed={templateId === tpl.id}
              >
                <span className="auto-tpl__icon"><Icon name={tpl.icon || 'sparkles'} size={18} /></span>
                <span className="auto-tpl__body">
                  <strong>{tpl.name}</strong>
                  <span>{tpl.description}</span>
                </span>
                <span className="auto-tpl__check"><Icon name="check" size={12} /></span>
              </button>
            ))}
          </div>

          <div className="auto-tpl-preview">
            <div className="field">
              <label className="field__label" htmlFor="auto-name">流程名称 <b>*</b></label>
              <input
                id="auto-name"
                className="input"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例如：到货提醒回访"
                maxLength={40}
              />
              <span className="field__hint">这个名字只在团队内部可见，建议直接说明它帮客人做什么。</span>
            </div>
            {selectedTemplate && (
              <div className="auto-tpl-preview__flow">
                <div className="section-label">
                  <span className="eyebrow">Preview</span>
                  <span className="auto-tpl-preview__when">触发条件：{selectedTemplate.trigger}</span>
                </div>
                <div className="auto-tpl-preview__steps">
                  {selectedTemplate.steps.map((step, i) => {
                    const meta = STEP_META[step.type] || STEP_META.action;
                    return (
                      <div key={`${step.label}-${i}`} className="auto-tpl-preview__step">
                        <span className="auto-tpl-preview__num mono">{String(i + 1).padStart(2, '0')}</span>
                        <span className="auto-tpl-preview__icon"><Icon name={meta.icon} size={13} /></span>
                        <div><strong>{meta.label}</strong><span>{step.label}</span></div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      </Modal>
    </div>
  );
}
