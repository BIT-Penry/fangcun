import { useEffect, useRef, useState } from "react";
import { ArrowRight, RefreshCw, X } from "lucide-react";
import { fetchGithubSkill } from "./github";
import { parseSkillFile, parseSkillZipCollection } from "./import";
import { buildSourceUpdate, hasSkillSource, matchSourceSkill, skillSourceUrl } from "./sourceUpdate";
import { useSkillsStore } from "./SkillsContext";
import type { Skill, SkillInput } from "./types";

interface ReviewRow {
  current: Skill;
  incomingIndex: number;
  replaceContent: boolean;
  replaceCover: boolean;
}

function ContentComparison({ current, incoming }: { current: string; incoming: string }) {
  const left = current.split("\n"), right = incoming.split("\n");
  let prefix = 0, suffix = 0;
  while (prefix < Math.min(left.length, right.length) && left[prefix] === right[prefix]) prefix++;
  while (suffix < Math.min(left.length, right.length) - prefix && left[left.length - 1 - suffix] === right[right.length - 1 - suffix]) suffix++;
  return <div className="skill-source-comparison">{[left, right].map((lines, index) => <div key={index}>
    <h4>{index === 0 ? "当前正文" : "来源正文"}</h4>
    <pre tabIndex={0} aria-label={index === 0 ? "当前正文" : "来源正文"}>{lines.map((line, lineIndex) => <span key={lineIndex} className={lineIndex >= prefix && lineIndex < lines.length - suffix ? (index === 0 ? "source-line-old" : "source-line-new") : undefined}>{line || " "}{"\n"}</span>)}</pre>
  </div>)}</div>;
}

export function SkillSourceUpdatePanel({ targets, onClose, onApplied }: {
  targets: Skill[]; onClose: () => void; onApplied: (count: number) => Promise<void>;
}) {
  const repository = useSkillsStore();
  const [source, setSource] = useState(hasSkillSource(targets[0].sourceName) ? targets[0].sourceName : "");
  const [phase, setPhase] = useState<"idle" | "loading" | "review" | "saving">("idle");
  const [message, setMessage] = useState("");
  const [incoming, setIncoming] = useState<SkillInput[]>([]);
  const [rows, setRows] = useState<ReviewRow[]>([]);
  const [downloadUrl, setDownloadUrl] = useState("");
  const panel = useRef<HTMLElement>(null);
  const request = useRef(0);
  useEffect(() => {
    panel.current?.scrollIntoView({ block: "start" });
    panel.current?.querySelector("input")?.focus({ preventScroll: true });
    return () => { request.current++; };
  }, []);

  const readSource = async () => {
    const attempt = ++request.current;
    setMessage(""); setPhase("loading");
    try {
      const url = skillSourceUrl(source);
      const result = await fetchGithubSkill(url);
      const inputs = result.filename.toLowerCase().endsWith(".zip")
        ? parseSkillZipCollection(result.filename, result.data, result.preferredSkillPath)
        : [parseSkillFile(result.filename, result.data)];
      const library = await repository.listSkills();
      const current = targets.map((target) => {
        const found = library.find((item) => item.id === target.id);
        if (!found) throw new Error("部分 Skill 已被删除，请关闭预览并刷新技能库");
        return found;
      });
      if (attempt !== request.current) return;
      setIncoming(inputs); setDownloadUrl(url);
      setRows(current.map((item) => ({ current: item, incomingIndex: matchSourceSkill(item, inputs), replaceContent: false, replaceCover: false })));
      setPhase("review");
    } catch (error) {
      if (attempt !== request.current) return;
      setMessage(error instanceof Error ? error.message : String(error)); setPhase("idle");
    }
  };

  const patchRow = (index: number, patch: Partial<ReviewRow>) => setRows((current) => current.map((row, i) => i === index ? { ...row, ...patch } : row));
  const count = rows.filter((row) => row.incomingIndex >= 0).length;
  const apply = async () => {
    setPhase("saving"); setMessage("");
    try {
      const updates = rows.filter((row) => row.incomingIndex >= 0).map((row) => {
        const oldSource = row.current.sourceName;
        const sourceName = hasSkillSource(oldSource) && skillSourceUrl(oldSource) === downloadUrl ? oldSource : downloadUrl;
        return buildSourceUpdate(row.current, incoming[row.incomingIndex], sourceName, row.replaceContent, row.replaceCover);
      });
      await repository.updateSkillsFromSource(updates);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error)); setPhase("review"); return;
    }
    await onApplied(count);
  };

  return <section ref={panel} className="skill-source-panel" aria-label="从来源更新">
    <header><div><h2>{targets.length > 1 ? "更新合集" : "从来源更新"}</h2><p>{targets.length > 1 ? `${targets.length} 个已有 Skill` : targets[0].name} · 先读取预览，确认后保存</p></div><button type="button" className="icon-button" disabled={phase === "saving"} aria-label="关闭更新预览" onClick={onClose}><X size={17} /></button></header>
    <form className="skill-source-form" onSubmit={(event) => { event.preventDefault(); void readSource(); }}>
      <label><span>GitHub 来源</span><input type="url" required value={source} disabled={phase === "loading" || phase === "saving"} placeholder="粘贴仓库、目录或 SKILL.md 链接" onChange={(event) => { setSource(event.target.value); setPhase("idle"); setRows([]); setIncoming([]); }} /></label>
      <button type="submit" className="button-secondary" disabled={!source.trim() || phase === "loading" || phase === "saving"}><RefreshCw size={15} />{phase === "loading" ? "正在读取…" : "读取更新"}</button>
    </form>
    {phase === "loading" && <p role="status">正在下载正文与资源，大型仓库可能需要几分钟。原记录尚未改变。</p>}
    <p className="skill-source-hint">保留名称、收藏、标签、兼容平台与个人备注。已有封面默认保留，缺失封面自动补齐。只更新已有记录，不添加或删除 Skill。</p>
    {message && <p className="inline-error" role="alert">{message}</p>}
    {(phase === "review" || phase === "saving") && <>
      <div className="skill-source-rows">{rows.map((row, index) => {
        const next = incoming[row.incomingIndex];
        const differs = next && (next.content !== row.current.content || next.description !== row.current.description);
        return <article key={row.current.id} className="skill-source-row">
          <div className="skill-source-row-heading"><h3>{row.current.name}</h3><span>{next ? `${row.current.resources.length} → ${next.resources.length} 项资源` : "未匹配，将保留原样"}</span></div>
          <label className="skill-source-match"><span>对应来源 Skill</span><select aria-label={`${row.current.name} 对应来源 Skill`} disabled={phase === "saving"} value={row.incomingIndex} onChange={(event) => patchRow(index, { incomingIndex: Number(event.target.value), replaceContent: false, replaceCover: false })}><option value={-1}>跳过，保留原样</option>{incoming.map((item, i) => <option key={i} value={i}>{item.name}{incoming.filter((other) => other.name === item.name).length > 1 ? `（包 ${i + 1}）` : ""}</option>)}</select></label>
          {next && <>
            {differs ? <>
              <details className="skill-source-diff"><summary>正文或简介不同，查看对比</summary>
                <div className="skill-source-description-diff"><p><strong>当前简介：</strong>{row.current.description || "无"}</p><p><strong>来源简介：</strong>{next.description || "无"}</p></div>
                <ContentComparison current={row.current.content} incoming={next.content} />
              </details>
              <label className="skill-source-choice"><input type="checkbox" disabled={phase === "saving"} checked={row.replaceContent} onChange={(event) => patchRow(index, { replaceContent: event.target.checked })} />使用来源正文与简介，替换当前内容</label>
            </> : <p className="skill-source-hint">正文与简介一致，将刷新资源包。</p>}
            {row.current.coverDataUrl && next.coverDataUrl && row.current.coverDataUrl !== next.coverDataUrl && <label className="skill-source-choice"><input type="checkbox" disabled={phase === "saving"} checked={row.replaceCover} onChange={(event) => patchRow(index, { replaceCover: event.target.checked })} />替换为来源封面<img src={next.coverDataUrl} alt="来源封面预览" /></label>}
            {!row.current.coverDataUrl && next.coverDataUrl && <p className="skill-source-hint">此次将补齐封面图片。</p>}
          </>}
        </article>;
      })}</div>
      <footer><span>{count} 个更新，{rows.length - count} 个保留原样</span><button type="button" className="button-primary" disabled={!count || phase === "saving"} onClick={() => void apply()}>{phase === "saving" ? "正在保存…" : `确认更新 ${count} 个 Skill`}<ArrowRight size={15} /></button></footer>
    </>}
  </section>;
}
