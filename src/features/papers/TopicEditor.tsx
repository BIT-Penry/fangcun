import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { Check, Sparkles, Trash2, X } from "lucide-react";
import { confirmAction } from "../../shared/confirmAction";
import { buildQuery, paperDays, suggestTopic, type Subscription } from "./papers";

const examples = [
  { name: "无人机导航", keywords: "UAV, drone, quadrotor\nnavigation, obstacle avoidance", categories: "cs.RO, cs.CV" },
  { name: "世界模型", keywords: "world model, world models, video prediction", categories: "cs.LG, cs.CV, cs.RO" },
  { name: "具身智能", keywords: "vision-language-action, VLA, embodied AI", categories: "cs.RO, cs.AI, cs.CV" },
];

const textFields = ["name", "keywords", "categories", "exclude"] as const;

export function TopicEditor({ initial, topics, service, shown, onSave, onRemove, onCancel }: {
  initial?: Subscription;
  topics: Subscription[];
  service: string;
  shown: boolean;
  onSave: (sub: Subscription) => void;
  onRemove: (id: string) => void;
  onCancel: () => void;
}) {
  const [original] = useState<Subscription>(() => initial ?? {
    id: crypto.randomUUID(), name: "", keywords: "", categories: "", exclude: "", days: 7,
  });
  const [draft, setDraft] = useState(original);
  const [prompt, setPrompt] = useState("");
  const [usedPrompt, setUsedPrompt] = useState("");
  const [aiOpen, setAiOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState("");
  const changed = textFields.filter((field) => draft[field] !== original[field]);
  const pendingPrompt = !!prompt.trim() && prompt.trim() !== usedPrompt;
  const dirty = changed.length > 0 || draft.days !== original.days || pendingPrompt;

  // Both native confirmations and AI requests may finish after a subsequent edit.
  const revision = useRef(0);
  useLayoutEffect(() => {
    setBusy(false);
    return () => { revision.current++; };
  }, [shown, service]);

  function invalidate() {
    revision.current++;
    setBusy(false);
    setError("");
  }

  function edit(fields: Partial<Subscription>) {
    invalidate();
    setDraft({ ...draft, ...fields });
  }

  async function approve(message: string) {
    const before = revision.current;
    return await confirmAction(message) && before === revision.current;
  }

  async function applyExample(item: typeof examples[number]) {
    const next = { ...item, exclude: "" };
    if (changed.some((key) => next[key] !== draft[key])
      && !await approve("使用示例会替换尚未保存的订阅名称和检索条件，确定继续？")) return;
    edit(next);
  }

  async function generate() {
    if (busy || !prompt.trim()) return;
    if (changed.length && !await approve("生成后将替换尚未保存的订阅名称和检索条件，确定继续？")) return;
    const request = ++revision.current;
    setBusy(true);
    setError("");
    try {
      const topic = await suggestTopic(prompt.trim());
      if (request !== revision.current) return;
      buildQuery(topic);
      const { name, keywords, categories, exclude } = topic;
      edit({ name, keywords, categories, exclude });
      setUsedPrompt(prompt.trim());
      setAiOpen(false);
    } catch (cause) {
      if (request === revision.current) setError(typeof cause === "string" ? cause : "生成失败，请重试或手动填写");
    } finally {
      if (request === revision.current) setBusy(false);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || confirm) return;
    const name = draft.name.trim();
    if (!name) return setError("请填写订阅名称");
    if (topics.some((topic) => topic.id !== draft.id && topic.name === name)) return setError("已有同名订阅");
    try {
      buildQuery(draft);
      if (pendingPrompt && !await approve("研究方向尚未生成检索词。确定放弃这段描述，只保存下方的订阅内容？")) return;
      onSave({ ...draft, name });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "无法保存订阅");
    }
  }

  return <form className="paper-editor" onSubmit={submit} data-unsaved={dirty || undefined}>
    <header className="paper-row">
      <h2>{initial ? "编辑订阅" : "新建订阅"}</h2>
      <button type="button" className="button-secondary" aria-expanded={aiOpen} onClick={() => { invalidate(); setAiOpen(!aiOpen); }}>
        <Sparkles size={16} />AI 生成检索词
      </button>
      {topics.length > 0 && <button type="button" className="icon-button" aria-label="取消编辑" onClick={async () => {
        if (!dirty || await approve("订阅内容尚未保存，确定放弃更改？")) onCancel();
      }}><X size={18} /></button>}
    </header>
    {aiOpen && <div className="paper-assist">
      {service ? <>
        <label className="field-label">研究方向
          <textarea rows={2} maxLength={500} value={prompt}
            placeholder="我关注基于世界模型的无人机视觉导航，尤其是实时避障。"
            onChange={(e) => { invalidate(); setPrompt(e.target.value); }} />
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
        onClick={() => void applyExample(item)}>{item.name}</button>)}
    </div>}
    <fieldset>
      <label className="field-label">订阅名称
        <input value={draft.name} maxLength={32} placeholder="例如，无人机导航" onChange={(e) => edit({ name: e.target.value })} />
      </label>
      <label className="field-label">
        <div className="paper-row">英文关键词<span>同一行用逗号分隔，换行表示同时满足</span></div>
        <textarea data-tour="paper-keywords" aria-label="英文关键词" rows={3} maxLength={320} value={draft.keywords}
          placeholder={"drone, UAV\nvisual navigation, obstacle avoidance"} onChange={(e) => edit({ keywords: e.target.value })} />
      </label>
      <div className="paper-pair">
        <label className="field-label">排除词
          <input maxLength={120} value={draft.exclude} placeholder="可选，如 survey, review" onChange={(e) => edit({ exclude: e.target.value })} />
        </label>
        <label className="field-label">arXiv 学科代码
          <input maxLength={100} value={draft.categories} placeholder="不限，如 cs.RO, cs.CV" onChange={(e) => edit({ categories: e.target.value })} />
        </label>
      </div>
      <div className="paper-row">
        <strong>最近更新</strong>
        <div className="home-news-tabs" role="group" aria-label="最近更新">
          {paperDays.map((days) => <button key={days} type="button" className={draft.days === days ? "home-news-tab active" : "home-news-tab"}
            aria-pressed={draft.days === days} onClick={() => { if (draft.days !== days) edit({ days }); }}>{days} 天</button>)}
        </div>
      </div>
    </fieldset>
    {error && <p role="alert">{error}</p>}
    <footer className="paper-row">
      {confirm && initial ? <>
        <span>取消订阅「{initial.name}」？已收藏的书签会保留。</span>
        <button className="button-secondary" type="button" onClick={() => { invalidate(); setConfirm(false); }}>返回</button>
        <button className="button-danger" type="button" onClick={async () => {
          if (!dirty || await approve("取消订阅会同时放弃尚未保存的更改，确定继续？")) onRemove(initial.id);
        }}>确认取消订阅</button>
      </> : <>
        {initial && <button className="icon-button danger" aria-label="取消订阅" title="取消订阅" type="button" onClick={() => { invalidate(); setConfirm(true); }}><Trash2 size={17} /></button>}
        <span>保存后检索 arXiv，每天首次展开时更新。</span>
        <button className="button-primary" data-tour="paper-results" type="submit" disabled={busy}><Check size={16} />保存并检索</button>
      </>}
    </footer>
  </form>;
}
