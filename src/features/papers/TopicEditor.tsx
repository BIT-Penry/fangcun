import { useState, type FormEvent } from "react";
import { Check, Sparkles, Trash2, X } from "lucide-react";
import { buildQuery, paperDays, suggestTopic, type Subscription } from "./papers";

const examples = [
  { name: "无人机导航", keywords: "UAV, drone, quadrotor\nnavigation, obstacle avoidance", categories: "cs.RO, cs.CV" },
  { name: "世界模型", keywords: "world model, world models, video prediction", categories: "cs.LG, cs.CV, cs.RO" },
  { name: "具身智能", keywords: "vision-language-action, VLA, embodied AI", categories: "cs.RO, cs.AI, cs.CV" },
];

export function TopicEditor({ initial, topics, service, onSave, onRemove, onCancel }: {
  initial?: Subscription;
  topics: Subscription[];
  service: string;
  onSave: (sub: Subscription) => void;
  onRemove: (id: string) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState<Subscription>(() => initial ?? {
    id: crypto.randomUUID(), name: "", keywords: "", categories: "", exclude: "", days: 7,
  });
  const [prompt, setPrompt] = useState("");
  const [aiOpen, setAiOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState("");

  async function generate() {
    setBusy(true);
    setError("");
    try {
      const topic = await suggestTopic(prompt.trim());
      setDraft({ ...draft, ...topic });
      setAiOpen(false);
    } catch (cause) {
      setError(typeof cause === "string" ? cause : "生成失败，请重试或手动填写");
    } finally { setBusy(false); }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const name = draft.name.trim();
    if (!name) return setError("请填写订阅名称");
    if (topics.some((topic) => topic.id !== draft.id && topic.name === name)) return setError("已有同名订阅");
    try {
      buildQuery(draft);
      onSave({ ...draft, name });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "无法保存订阅");
    }
  }

  return <form className="paper-editor" onSubmit={submit}>
    <header className="paper-row">
      <h2>{initial ? "编辑订阅" : "新建订阅"}</h2>
      <button type="button" className="button-secondary" aria-expanded={aiOpen} onClick={() => setAiOpen(!aiOpen)}>
        <Sparkles size={16} />AI 生成检索词
      </button>
      {topics.length > 0 && <button type="button" className="icon-button" aria-label="取消编辑" onClick={onCancel}><X size={18} /></button>}
    </header>
    {aiOpen && <div className="paper-assist">
      {service ? <>
        <label className="field-label">研究方向
          <textarea rows={2} maxLength={500} value={prompt} disabled={busy}
            placeholder="我关注基于世界模型的无人机视觉导航，尤其是实时避障。"
            onChange={(e) => setPrompt(e.target.value)} />
        </label>
        <div className="paper-row">
          <span>仅将这段描述发送给 {service}，生成后可修改。</span>
          <button className="button-secondary" type="button" disabled={busy || !prompt.trim()} onClick={() => void generate()}>
            {busy ? "生成中…" : "生成草稿"}
          </button>
        </div>
      </> : <p>请在方寸「设置 → 智能服务」中配置模型，也可以直接填写下方检索词。</p>}
    </div>}
    {!initial && !aiOpen && <div className="paper-examples">
      <span>试试</span>
      {examples.map((item) => <button type="button" key={item.name} disabled={busy}
        onClick={() => { setDraft({ ...draft, ...item, exclude: "" }); setError(""); }}>{item.name}</button>)}
    </div>}
    <fieldset disabled={busy}>
      <label className="field-label">订阅名称
        <input value={draft.name} maxLength={32} placeholder="例如，无人机导航" onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
      </label>
      <label className="field-label">
        <div className="paper-row">英文关键词<span>同一行用逗号分隔，换行表示同时满足</span></div>
        <textarea data-tour="paper-keywords" aria-label="英文关键词" rows={3} maxLength={320} value={draft.keywords}
          placeholder={"drone, UAV\nvisual navigation, obstacle avoidance"} onChange={(e) => setDraft({ ...draft, keywords: e.target.value })} />
      </label>
      <div className="paper-pair">
        <label className="field-label">排除词
          <input maxLength={120} value={draft.exclude} placeholder="可选，如 survey, review" onChange={(e) => setDraft({ ...draft, exclude: e.target.value })} />
        </label>
        <label className="field-label">arXiv 学科代码
          <input maxLength={100} value={draft.categories} placeholder="不限，如 cs.RO, cs.CV" onChange={(e) => setDraft({ ...draft, categories: e.target.value })} />
        </label>
      </div>
      <div className="paper-row">
        <strong>最近更新</strong>
        <div className="home-news-tabs" role="group" aria-label="最近更新">
          {paperDays.map((days) => <button key={days} type="button" className={draft.days === days ? "home-news-tab active" : "home-news-tab"}
            aria-pressed={draft.days === days} onClick={() => setDraft({ ...draft, days })}>{days} 天</button>)}
        </div>
      </div>
    </fieldset>
    {error && <p role="alert">{error}</p>}
    <footer className="paper-row">
      {confirm && initial ? <>
        <span>取消订阅「{initial.name}」？已收藏的书签会保留。</span>
        <button className="button-secondary" type="button" onClick={() => setConfirm(false)}>返回</button>
        <button className="button-danger" type="button" onClick={() => onRemove(initial.id)}>确认取消订阅</button>
      </> : <>
        {initial && <button className="icon-button danger" aria-label="取消订阅" title="取消订阅" type="button" onClick={() => setConfirm(true)}><Trash2 size={17} /></button>}
        <span>保存后检索 arXiv，每天首次展开时更新。</span>
        <button className="button-primary" data-tour="paper-results" type="submit" disabled={busy}><Check size={16} />保存并检索</button>
      </>}
    </footer>
  </form>;
}
