import { RemoteImage } from "../../shared/RemoteImage";
import { confirmAction } from "../../shared/confirmAction";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { open, save } from "@tauri-apps/plugin-dialog";
import { readFile, stat, writeFile } from "@tauri-apps/plugin-fs";
import {
  ArrowLeft, Check, ChevronDown, Clipboard, Download, FileArchive, FileCode2, Image as ImageIcon,
  Save, Sparkles, Star, Trash2, Upload, WandSparkles, X,
} from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { openExternalUrl } from "../../shared/openExternal";
import { buildSkillExport } from "./export";
import { skillMarkdownBody } from "./import";
import { useSkillsStore } from "./SkillsContext";
import type { Skill, SkillInput, SkillResourceSummary } from "./types";
import { formatSkillContent, generateSkillDescription, generateSkillTags } from "../../shared/aiService";
import { confirmSkillAi } from "./confirmSkillAi";
import { skillIssue } from "./skillValidation";

type AiPreview =
  | { kind: "formatting" | "describing"; text: string }
  | { kind: "tagging"; tags: string[] };

const COMPATIBILITY_OPTIONS = ["Codex", "Claude Code", "OpenAI Agents", "通用 Markdown"];

const EMPTY_INPUT: SkillInput = {
  name: "", description: "", content: "---\nname: new-skill\ndescription: \"\"\n---\n\n# 使用说明\n\n",
  notes: "", sourceName: "SKILL.md", packageType: "markdown", packageData: null,
  coverDataUrl: null, isFavorite: false, tags: [], compatibility: [], resources: [],
};

function toInput(skill: Skill): SkillInput {
  return {
    name: skill.name, description: skill.description, content: skill.content, notes: skill.notes,
    sourceName: skill.sourceName, packageType: skill.packageType, packageData: skill.packageData,
    coverDataUrl: skill.coverDataUrl, isFavorite: skill.isFavorite, tags: skill.tags,
    compatibility: skill.compatibility, resources: skill.resources,
  };
}

function bytesToDataUrl(bytes: Uint8Array, mime: string): string {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return `data:${mime};base64,${btoa(binary)}`;
}

async function readCover(path: string, signal: AbortSignal) {
  const info = await stat(path).catch(() => null);
  if (signal.aborted) return;
  if (!info?.isFile || !info.size) throw new Error("无法读取封面，请检查文件和读取权限。");
  if (info.size > 16 * 1024 * 1024) throw new Error("封面过大，请选择不超过 16 MB 的图片。");
  const bytes = await readFile(path).catch(() => null);
  if (signal.aborted) return;
  if (!bytes || bytes.length !== info.size) throw new Error("无法读取封面，请检查文件后重试。");

  const header = String.fromCharCode(...bytes.subarray(0, 12));
  let mime: string;
  if (header.startsWith("\x89PNG\r\n\x1a\n")) mime = "image/png";
  else if (header.startsWith("\xff\xd8\xff")) mime = "image/jpeg";
  else if (header.startsWith("RIFF") && header.slice(8) === "WEBP") mime = "image/webp";
  else throw new Error("封面格式无效，请选择 PNG、JPEG 或 WebP 图片。");

  const dataUrl = bytesToDataUrl(bytes, mime);
  const image = new Image();
  const release = () => image.removeAttribute("src");
  signal.addEventListener("abort", release);
  try {
    image.src = dataUrl;
    await image.decode().catch(() => { throw new Error("封面图片无法解析，请重新选择。"); });
    const pixels = image.naturalWidth * image.naturalHeight;
    if (!pixels) throw new Error("封面图片无法解析，请重新选择。");
    if (pixels > 40_000_000) throw new Error("封面超过 4000 万像素，请先缩小图片。");
    return dataUrl;
  } finally {
    signal.removeEventListener("abort", release);
    release();
  }
}

function countResources(resources: SkillResourceSummary[], kind: SkillResourceSummary["kind"]): number {
  return resources.filter((resource) => resource.kind === kind).length;
}

function SkillCodeBlock({ children }: { children?: ReactNode }) {
  const codeRef = useRef<HTMLPreElement>(null);
  const [copyStatus, setCopyStatus] = useState("复制代码");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [language, setLanguage] = useState("代码");
  useEffect(() => {
    const className = codeRef.current?.querySelector("code")?.className ?? "";
    setLanguage(className.match(/language-([\w+-]+)/)?.[1] ?? "代码");
  }, [children]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(codeRef.current?.textContent ?? "");
      setCopyStatus("已复制");
    } catch { setCopyStatus("复制失败，请重试"); }
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopyStatus("复制代码"), 1800);
  };
  return <div className="skill-code-block">
    <div className="skill-code-toolbar"><span>{language}</span><button type="button" onClick={() => void copy()}><Clipboard aria-hidden="true" size={13} /><span aria-live="polite">{copyStatus}</span></button></div>
    <pre ref={codeRef}>{children}</pre>
  </div>;
}

export function SkillDetailPage() {
  const { skillId = "" } = useParams();
  return <SkillDetail key={skillId} skillId={skillId} />;
}

function parseTags(value: string) {
  return [...new Set(value.split(/[,，]/).map((tag) => tag.trim()).filter(Boolean))];
}

type MarkdownNode = { tagName?: string; value?: string; children?: MarkdownNode[] };

function omitRepeatedTitle(name: string) {
  const text = (node: MarkdownNode): string => node.value ?? node.children?.map(text).join("") ?? "";
  return () => (root: { children: MarkdownNode[] }) => {
    const first = root.children.findIndex((node) => node.tagName === "h1");
    if (first >= 0 && text(root.children[first]) === name) root.children.splice(first, 1);
  };
}

function SkillDetail({ skillId }: { skillId: string }) {
  const isNew = skillId === "new";
  const repository = useSkillsStore();
  const navigate = useNavigate();
  const { state } = useLocation();
  const returnToLibrary = (replace = false) => navigate("/skills", { state, replace });
  const [skill, setSkill] = useState<Skill | null>(null);
  const [draft, setDraft] = useState<SkillInput>(EMPTY_INPUT);
  const [tagText, setTagText] = useState("");
  const [mode, setMode] = useState<"preview" | "edit">(isNew ? "edit" : "preview");
  const [status, setStatus] = useState<"loading" | "idle" | "saving" | "saved" | "error">(isNew ? "idle" : "loading");
  const [message, setMessage] = useState("");
  const [fieldError, setFieldError] = useState<ReturnType<typeof skillIssue>>(null);
  const [retry, setRetry] = useState<"保存" | "导出" | null>(null);
  const [errorSeq, setErrorSeq] = useState(0);
  const [exporting, setExporting] = useState(false);
  const savingRef = useRef(false);
  const exportingRef = useRef(false);
  const headerRef = useRef<HTMLElement>(null);
  const notice = useRef<HTMLParagraphElement>(null);
  const retryButton = useRef<HTMLButtonElement>(null);
  const exportButton = useRef<HTMLButtonElement>(null);
  const restoreExportFocus = useRef(false);
  useLayoutEffect(() => {
    if (!fieldError) return;
    const field = document.getElementById(`skill-${fieldError.field}-input`);
    field?.focus({ preventScroll: true });
    field?.closest(".form-field")?.scrollIntoView?.({ block: "start" });
  }, [fieldError]);
  useLayoutEffect(() => {
    if (!message || status !== "error") return;
    notice.current?.scrollIntoView?.({ block: "nearest" });
    if (retry && retryButton.current) {
      const active = document.activeElement;
      if (!active || active === document.body || headerRef.current?.contains(active)) {
        retryButton.current.focus({ preventScroll: true });
      }
    }
  }, [message, status, retry, errorSeq]);
  useLayoutEffect(() => {
    if (exporting || !restoreExportFocus.current) return;
    restoreExportFocus.current = false;
    if (document.activeElement === document.body) {
      exportButton.current?.focus({ preventScroll: true });
    }
  }, [exporting]);
  const [deleting, setDeleting] = useState(false);
  const coverRequest = useRef<AbortController | null>(null);
  const coverButton = useRef<HTMLButtonElement>(null);
  const restoreCoverFocus = useRef(false);
  const [coverLoading, setCoverLoading] = useState(false);
  const [coverError, setCoverError] = useState("");
  useEffect(() => () => coverRequest.current?.abort(), []);
  useLayoutEffect(() => {
    if (restoreCoverFocus.current && document.activeElement === document.body) {
      coverButton.current?.focus({ preventScroll: true });
    }
    restoreCoverFocus.current = false;
  }, [draft.coverDataUrl]);
  const deleteError = useRef<HTMLParagraphElement>(null);
  const [deleteFailed, setDeleteFailed] = useState(false);
  useEffect(() => {
    if (deleteFailed) deleteError.current?.focus();
  }, [deleteFailed]);
  const [copied, setCopied] = useState(false);
  const [descriptionExpanded, setDescriptionExpanded] = useState(false);
  const documentRef = useRef<HTMLDivElement>(null);
  const [headings, setHeadings] = useState<Array<{ id: string; title: string; level: number }>>([]);
  const [activeHeading, setActiveHeading] = useState("");
  const [aiAction, setAiAction] = useState<AiPreview["kind"] | "idle">("idle");
  const [preview, setPreview] = useState<AiPreview | null>(null);
  const [aiFeedback, setAiFeedback] = useState<{ kind: AiPreview["kind"]; text: string; error?: boolean } | null>(null);
  const previewRegion = useRef<HTMLElement>(null);
  const returnField = useRef<AiPreview["kind"] | null>(null);
  const aiRequest = useRef(0);
  const aiTrigger = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => () => { aiRequest.current += 1; }, []);
  const revealSuggestion = () => {
    const region = previewRegion.current;
    region?.focus({ preventScroll: true });
    region?.scrollIntoView?.({ block: "center" });
  };
  useLayoutEffect(() => {
    if (aiAction !== "idle") return;
    const trigger = aiTrigger.current;
    aiTrigger.current = null;
    if (trigger && (document.activeElement === document.body || document.activeElement === trigger)) {
      if (preview) revealSuggestion();
      else trigger.focus({ preventScroll: true });
    }
    const field = returnField.current;
    if (!field) return;
    returnField.current = null;
    if (preview?.kind === "tagging") {
      previewRegion.current?.querySelector<HTMLButtonElement>(".skill-suggested-tags button")?.focus();
      return;
    }
    const target = document.getElementById({
      tagging: "skill-tags", describing: "skill-description-input", formatting: "skill-content-input",
    }[field]);
    target?.focus({ preventScroll: true });
    target?.closest(".form-field")?.scrollIntoView?.({ block: field === "formatting" ? "start" : "nearest" });
  }, [aiAction, preview]);
  const original = skill ?? EMPTY_INPUT;
  const changed = mode === "edit" && (
    tagText !== original.tags.join(", ")
    || (Object.keys(draft) as Array<keyof SkillInput>).some((key) => draft[key] !== original[key])
  );
  const unsaved = changed || status === "saving" || aiAction !== "idle";

  const load = useCallback(async (notice = "") => {
    if (isNew || !skillId) return;
    setStatus("loading"); setSkill(null);
    try {
      const next = await repository.getSkill(skillId);
      if (!next || next.id !== skillId) {
        setStatus("error"); setMessage("这个 Skill 不存在或已经被删除"); return;
      }
      setSkill(next); setDraft(toInput(next)); setTagText(next.tags.join(", ")); setStatus("idle");
      setMessage(notice);
    } catch {
      setStatus("error"); setMessage("无法读取这个 Skill，请重试");
    }
  }, [isNew, repository, skillId]);

  useEffect(() => { void load(); }, [load]);

  const discardSuggestion = () => {
    aiRequest.current += 1;
    setPreview(null);
    setAiFeedback(null);
    setAiAction("idle");
    setMessage("");
  };

  const finishSuggestion = (text?: string) => {
    if (!preview) return;
    returnField.current = preview.kind;
    discardSuggestion();
    if (text) setAiFeedback({ kind: preview.kind, text });
  };

  const feedback = (kind: AiPreview["kind"]) => aiFeedback?.kind === kind && (
    <span className="skill-ai-feedback" role={aiFeedback.error ? "alert" : "status"}>{aiFeedback.text}</span>
  );

  const saveSkill = async () => {
    if (savingRef.current || exportingRef.current || coverRequest.current || status === "saving" || (!isNew && skill?.id !== skillId)) return;
    discardSuggestion();
    const input = { ...draft, tags: parseTags(tagText) };
    const issue = skillIssue(input);
    setFieldError(issue);
    setRetry(null);
    if (issue) {
      setStatus("idle");
      return;
    }
    savingRef.current = true;
    setStatus("saving"); setMessage("");
    try {
      if (isNew) {
        const id = await repository.createSkill(input);
        setStatus("saved");
        setMode("preview");
        navigate(`/skills/${id}`, { replace: true });
        return;
      }
      await repository.updateSkill(skillId, input);
      setMode("preview"); await load("更改已保存");
      savingRef.current = false;
    } catch (error) {
      savingRef.current = false;
      setRetry("保存");
      setStatus("error"); setMessage(error instanceof Error && error.message || "保存 Skill 失败，请检查本机存储空间。");
      setErrorSeq((value) => value + 1);
    }
  };

  const deleteSkill = async () => {
    if (!skillId || isNew || deleting || exportingRef.current || savingRef.current || !await confirmAction(`删除 Skill“${draft.name || "未命名 Skill"}”？此操作无法撤销。`)) return;
    setDeleting(true);
    setDeleteFailed(false);
    setMessage("");
    try {
      await repository.deleteSkill(skillId);
      returnToLibrary(true);
    } catch {
      setDeleteFailed(true);
    } finally {
      setDeleting(false);
    }
  };

  const copyContent = async () => {
    try {
      await navigator.clipboard.writeText(draft.content);
      setCopied(true); window.setTimeout(() => setCopied(false), 1500);
    } catch { setRetry(null); setStatus("error"); setMessage("无法访问剪贴板"); }
  };

  const exportSkill = async () => {
    if (exportingRef.current || savingRef.current || coverRequest.current || deleting) return;
    exportingRef.current = true;
    restoreExportFocus.current = document.activeElement === exportButton.current || document.activeElement === retryButton.current;
    setExporting(true);
    setRetry(null);
    setStatus("idle"); setMessage("");
    try {
      const current: Skill = skill ?? {
        id: "new", ...draft, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      };
      const library = await repository.listSkills({ includePackageData: true });
      const archive = buildSkillExport({ ...current, ...draft }, library);
      if (archive.missingDependencies.length && !await confirmAction(
        `未找到依赖：${archive.missingDependencies.join("、")}。继续导出可能导致 Skill 不完整，是否继续？`,
      )) return;
      const target = await save({ defaultPath: archive.filename, filters: [{ name: "Agent Skill", extensions: ["zip"] }] });
      if (!target) return;
      await writeFile(target, archive.data);
      const dependencies = archive.includedSkillNames.filter((name) => name.toLocaleLowerCase() !== draft.name.toLocaleLowerCase());
      setMessage(dependencies.length
        ? `已导出 ${archive.filename}，并自动包含依赖：${dependencies.join("、")}`
        : `已导出 ${archive.filename}`);
    } catch (error) {
      restoreExportFocus.current = false;
      setStatus("error");
      setRetry("导出");
      setMessage(error instanceof Error && error.message || "导出 Skill 失败，请检查目标文件夹的写入权限。");
      setErrorSeq((value) => value + 1);
    } finally {
      exportingRef.current = false;
      setExporting(false);
    }
  };

  const cancelCover = () => {
    coverRequest.current?.abort();
    coverRequest.current = null;
    setCoverLoading(false);
    setCoverError("");
  };

  const chooseCover = async () => {
    if (coverRequest.current || status === "saving") return;
    const request = new AbortController();
    coverRequest.current = request;
    setCoverLoading(true);
    setCoverError("");
    try {
      const source = await open({ multiple: false, directory: false, filters: [{ name: "封面图片", extensions: ["png", "jpg", "jpeg", "webp"] }] })
        .catch(() => { throw new Error("无法打开封面选择窗口，请重试。"); });
      if (!source || Array.isArray(source) || request.signal.aborted) return;
      const coverDataUrl = await readCover(source, request.signal);
      if (coverDataUrl && !request.signal.aborted) {
        restoreCoverFocus.current = document.activeElement === coverButton.current;
        setDraft((current) => ({ ...current, coverDataUrl }));
      }
    } catch (error) {
      if (!request.signal.aborted) setCoverError(error instanceof Error ? error.message : "无法读取封面，请重新选择。");
    } finally {
      if (!request.signal.aborted) {
        coverRequest.current = null;
        setCoverLoading(false);
      }
    }
  };

  const requestSuggestion = async (kind: AiPreview["kind"], trigger: HTMLButtonElement) => {
    if (!draft.content.trim() || aiAction !== "idle") return;
    if (preview?.kind === kind) {
      revealSuggestion();
      return;
    }
    setAiFeedback(null);
    const request = ++aiRequest.current;
    aiTrigger.current = trigger;
    setStatus("idle"); setAiAction(kind); setPreview(null); setMessage("");
    try {
      const recipient = await confirmSkillAi(kind, () => aiRequest.current === request);
      if (aiRequest.current !== request || !recipient) return;
      if (kind === "tagging") {
        const tags = parseTags(tagText);
        const result = await generateSkillTags([{
          id: "0", name: draft.name, description: draft.description, content: draft.content.slice(0, 6_000),
        }], tags, recipient);
        if (aiRequest.current !== request) return;
        const existing = new Set(tags.map((tag) => tag.toLocaleLowerCase()));
        const additions = result.skills[0]?.tags.filter((tag) => !existing.has(tag.toLocaleLowerCase())) ?? [];
        if (additions.length) setPreview({ kind, tags: additions });
        else setAiFeedback({ kind, text: "没有新的推荐标签" });
      } else {
        const text = kind === "describing"
          ? (await generateSkillDescription(draft.name, draft.content, recipient)).description
          : (await formatSkillContent(draft.content, recipient)).content;
        if (aiRequest.current !== request) return;
        if (text === (kind === "describing" ? draft.description : draft.content)) setAiFeedback({ kind, text: "建议与当前内容相同" });
        else setPreview({ kind, text });
      }
    } catch (error) {
      if (aiRequest.current !== request) return;
      setAiFeedback({ kind, error: true, text: error instanceof Error ? error.message : typeof error === "string" ? error : "生成建议失败，请重试" });
    } finally {
      if (aiRequest.current === request) setAiAction("idle");
    }
  };

  const resourceGroups = useMemo(() => [
    { kind: "script" as const, label: "脚本", icon: FileCode2 },
    { kind: "reference" as const, label: "参考资料", icon: FileArchive },
    { kind: "asset" as const, label: "素材", icon: ImageIcon },
  ].map((group) => ({ ...group, count: countResources(draft.resources, group.kind) }))
    .filter((group) => group.count > 0), [draft.resources]);
  const previewContent = useMemo(() => skillMarkdownBody(draft.content), [draft.content]);

  useEffect(() => {
    if (mode !== "preview" || status === "loading") return;
    const elements = Array.from(documentRef.current?.querySelectorAll<HTMLElement>("h1, h2, h3") ?? []);
    setHeadings(elements.map((element, index) => {
      element.id = `skill-section-${index}`;
      element.tabIndex = -1;
      return { id: element.id, title: element.textContent ?? "", level: Number(element.tagName[1]) };
    }));
    const scroller = documentRef.current?.closest(".app-content");
    const updateActive = () => {
      const threshold = (scroller?.getBoundingClientRect().top ?? 0) + 140;
      let current = elements[0];
      for (const element of elements) {
        if (element.getBoundingClientRect().top <= threshold) current = element;
      }
      setActiveHeading(current?.id ?? "");
    };
    const scrollTarget = scroller ?? window;
    updateActive();
    scrollTarget.addEventListener("scroll", updateActive, { passive: true });
    window.addEventListener("resize", updateActive);
    return () => {
      scrollTarget.removeEventListener("scroll", updateActive);
      window.removeEventListener("resize", updateActive);
    };
  }, [mode, status, previewContent, draft.name]);

  const goToHeading = (id: string) => {
    const target = document.getElementById(id);
    target?.scrollIntoView({ block: "start", behavior: "instant" });
    target?.focus({ preventScroll: true });
    setActiveHeading(id);
  };

  const renderToc = (expanded: boolean) => headings.length > 0 && <details className="skill-toc" open={expanded}>
    <summary>文档目录<ChevronDown aria-hidden="true" size={14} /></summary>
    <nav aria-label="文档目录">{headings.map((heading) => <a key={heading.id} href={`#${heading.id}`} className={heading.level === 3 ? "skill-toc-nested" : undefined} aria-current={activeHeading === heading.id ? "location" : undefined} onClick={(event) => { event.preventDefault(); goToHeading(heading.id); }}>{heading.title}</a>)}</nav>
  </details>;

  if (status === "loading") return <section className="skill-detail-page"><p className="compact-empty">正在读取 Skill…</p></section>;
  if (!isNew && skill?.id !== skillId) return (
    <section className="skill-detail-page">
      <button type="button" className="skill-back-button" onClick={() => returnToLibrary()}><ArrowLeft aria-hidden="true" size={17} />返回技能库</button>
      <div className="inline-error" role="alert">{message}<button type="button" onClick={() => void load()}>重试</button></div>
    </section>
  );

  return (
    <section className="skill-detail-page" data-unsaved={unsaved || deleting || undefined} data-save-pending={status === "saving" || deleting || undefined}>
      <header ref={headerRef} className="skill-detail-header">
        <button type="button" className="skill-back-button" disabled={deleting || status === "saving" || exporting} onClick={async () => {
          if (!unsaved || await confirmAction("更改尚未保存，放弃编辑并返回技能库？")) returnToLibrary();
        }}><ArrowLeft aria-hidden="true" size={17} />返回技能库</button>
        <div className="skill-detail-actions">
          {!isNew && <button type="button" className="button-secondary" onClick={() => void copyContent()}>{copied ? <Check aria-hidden="true" size={15} /> : <Clipboard aria-hidden="true" size={15} />}{copied ? "已复制" : "复制正文"}</button>}
          {!isNew && <button ref={exportButton} type="button" className="button-secondary" disabled={deleting || status === "saving" || exporting || coverLoading} aria-busy={exporting || undefined} onClick={() => void exportSkill()}><Download aria-hidden="true" size={15} />导出 Skill</button>}
          {mode === "preview" ? <button type="button" className="button-primary" disabled={deleting || exporting} onClick={() => {
            setDeleteFailed(false);
            setMode("edit");
          }}>编辑 Skill</button>
            : <><button type="button" className="button-secondary" disabled={deleting || status === "saving" || exporting} onClick={async () => {
              if (changed && !await confirmAction(isNew ? "确定清空还未创建的技能内容？" : "确定放弃对这项技能的更改？")) return;
              cancelCover();
              setFieldError(null);
              setRetry(null);
              setStatus("idle");
              setDraft(skill ? toInput(skill) : EMPTY_INPUT); setTagText(skill?.tags.join(", ") ?? "");
              discardSuggestion(); setMode(isNew ? "edit" : "preview");
            }}>{isNew ? "重置" : "取消编辑"}</button>
              <button type="button" className="button-primary" disabled={status === "saving" || exporting || aiAction !== "idle" || coverLoading} onClick={() => void saveSkill()}><Save aria-hidden="true" size={15} />{status === "saving" ? "正在保存" : isNew ? "创建 Skill" : "保存更改"}</button></>}
        </div>
        {message && <p ref={notice} className={status === "error" ? "inline-error" : "skill-inline-message"} role={status === "error" ? "alert" : "status"}>
          <span id="skill-action-notice">{message}</span>
          {status === "error" && retry && <button ref={retryButton} type="button" aria-describedby="skill-action-notice" disabled={coverLoading || deleting || exporting || aiAction !== "idle"}
            onClick={() => void (retry === "保存" ? saveSkill() : exportSkill())}>重试{retry}</button>}
        </p>}
      </header>

      {mode === "preview" ? <div className="skill-detail-layout">
        <article className="skill-document">
          <div className="skill-document-title">
            <div>
              <h1>{draft.name}</h1>
              {draft.description && <p id="skill-description" className={!descriptionExpanded && draft.description.length > 160 ? "skill-description-collapsed" : undefined}>{draft.description}</p>}
              {draft.description.length > 160 && <button type="button" className="skill-description-toggle" aria-expanded={descriptionExpanded} aria-controls="skill-description" onClick={() => setDescriptionExpanded((value) => !value)}>{descriptionExpanded ? "收起简介" : "展开简介"}<ChevronDown aria-hidden="true" size={14} /></button>}
              <div className="skill-detail-chips">{draft.compatibility.map((item) => <span className="skill-compatibility" key={item}>{item}</span>)}{draft.tags.map((tag) => <span key={tag}>{tag}</span>)}</div>
            </div>
            {draft.isFavorite && <Star aria-label="已收藏" size={17} fill="currentColor" />}
          </div>
          <div className="skill-mobile-toc">{renderToc(false)}</div>
          <div ref={documentRef} className="skill-markdown markdown-preview">
            <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[omitRepeatedTitle(draft.name)]} components={{
              pre: SkillCodeBlock,
              img: RemoteImage,
              a: ({ href, children }) => <a href={href} onClick={(event) => { event.preventDefault(); if (href) void openExternalUrl(href); }}>{children}</a>,
            }}>{previewContent}</ReactMarkdown>
          </div>
        </article>
        <aside className="skill-detail-sidebar">
          {draft.coverDataUrl && <img className="skill-detail-cover" src={draft.coverDataUrl} alt={`${draft.name} 封面`} />}
          {renderToc(true)}
          {resourceGroups.length > 0 && <section><h2>包含资源</h2><div className="skill-resource-summary">{resourceGroups.map(({ kind, label, icon: Icon, count }) => <div key={kind}><Icon aria-hidden="true" size={15} /><span>{label}</span><strong>{count}</strong></div>)}</div></section>}
          <section><h2>来源</h2><p>{draft.sourceName || "手动创建"}</p>{resourceGroups.some(({ kind }) => kind === "script") && <small>方寸只保存脚本，不会执行。</small>}</section>
          {draft.notes && <section><h2>使用备注</h2><p>{draft.notes}</p></section>}
          {deleteFailed && <p ref={deleteError} className="inline-error" tabIndex={-1} role="alert">删除 Skill 失败，请检查资料库后重试。</p>}
          <button type="button" className="skill-delete-button" disabled={deleting || exporting} onClick={() => void deleteSkill()}><Trash2 aria-hidden="true" size={14} />删除 Skill</button>
        </aside>
      </div> : <div className="skill-editor-layout" inert={status === "saving"}
        onChangeCapture={() => { if (aiAction !== "idle" || preview || aiFeedback) discardSuggestion(); }}>
        <div className="skill-editor-main">
          <details className="data-disclosure">
            <summary>使用 AI 时会向服务商发送哪些内容？<ChevronDown aria-hidden="true" size={15} /></summary>
            <p id="skill-describe-scope">生成简介会发送名称和正文前 12,000 字。</p>
            <p id="skill-format-scope">校正格式会发送完整正文。</p>
            <p id="skill-tags-scope">推荐标签会发送名称前 100 字、简介前 300 字、正文前 1,500 字和前 100 个标签。</p>
          </details>
          <div className="form-field">
            <label htmlFor="skill-name-input">名称</label>
            <input id="skill-name-input" value={draft.name} placeholder="例如：论文精读"
              aria-invalid={fieldError?.field === "name" || undefined}
              aria-describedby={fieldError?.field === "name" ? "skill-name-error" : undefined}
              onChange={(event) => {
                if (fieldError?.field === "name" && event.target.value.trim()) setFieldError(null);
                setDraft((current) => ({ ...current, name: event.target.value }));
              }} />
            {fieldError?.field === "name" && <span id="skill-name-error" className="skill-field-error" role="alert">{fieldError.message}</span>}
          </div>
          <div className="form-field">
            <span className="skill-field-heading">
              <label htmlFor="skill-description-input">简介</label>
              <button type="button" aria-describedby="skill-describe-scope" onClick={event => void requestSuggestion("describing", event.currentTarget)} disabled={!draft.content.trim() || aiAction !== "idle"}>
                <Sparkles aria-hidden="true" size={13} />{aiAction === "describing" ? "正在生成" : preview?.kind === "describing" ? "查看简介建议" : "AI 生成简介"}
              </button>
            </span>
            {feedback("describing")}
            <textarea id="skill-description-input" rows={3} value={draft.description} placeholder="简述用途"
              onChange={(event) => setDraft((current) => ({ ...current, description: event.target.value }))} />
            {preview?.kind === "describing" && <section ref={previewRegion} tabIndex={-1} className="skill-format-preview skill-suggestion" aria-label="简介建议">
              <span><strong>建议简介</strong><small>上方保留当前简介</small></span>
              <p>{preview.text}</p>
              <span>
                <button type="button" className="button-secondary" onClick={() => finishSuggestion()}>保留原简介</button>
                <button type="button" className="button-primary" onClick={() => {
                  setDraft((current) => ({ ...current, description: preview.text }));
                  finishSuggestion("已应用简介，请保存更改");
                }}>应用简介</button>
              </span>
            </section>}
          </div>
          <div className="form-field skill-content-field">
            <span className="skill-field-heading">
              <label htmlFor="skill-content-input">SKILL.md</label>
              <button type="button" aria-describedby="skill-format-scope" onClick={event => void requestSuggestion("formatting", event.currentTarget)} disabled={!draft.content.trim() || aiAction !== "idle"}>
                <WandSparkles aria-hidden="true" size={13} />{aiAction === "formatting" ? "正在校正" : preview?.kind === "formatting" ? "查看校正建议" : "AI 校正格式"}
              </button>
            </span>
            {feedback("formatting")}
            {fieldError?.field === "content" && <span id="skill-content-error" className="skill-field-error" role="alert">{fieldError.message}</span>}
            {preview?.kind === "formatting" && <section ref={previewRegion} tabIndex={-1} className="skill-format-preview" aria-label="格式校正预览">
              <span><strong>格式校正预览</strong><small>下方保留原文，应用后可继续编辑</small></span>
              <pre tabIndex={0} aria-label="校正后的正文">{preview.text}</pre>
              <span>
                <button type="button" className="button-secondary" onClick={() => finishSuggestion()}>保留原文</button>
                <button type="button" className="button-primary" onClick={() => {
                  setDraft((current) => ({ ...current, content: preview.text }));
                  finishSuggestion("已应用格式校正，请保存更改");
                }}>应用校正</button>
              </span>
            </section>}
            <textarea id="skill-content-input" value={draft.content} spellCheck={false}
              aria-invalid={fieldError?.field === "content" || undefined}
              aria-describedby={fieldError?.field === "content" ? "skill-content-error" : undefined}
              onChange={(event) => {
                if (fieldError?.field === "content" && event.target.value.trim()) setFieldError(null);
                setDraft((current) => ({ ...current, content: event.target.value }));
              }} />
          </div>
        </div>
        <aside className="skill-editor-sidebar">
          <section>
            <h2>封面</h2>
            {draft.coverDataUrl ? <div className="skill-cover-editor">
              <img src={draft.coverDataUrl} alt="Skill 封面预览" />
              <button ref={coverButton} type="button" className="icon-button" aria-label="移除封面" onClick={() => {
                restoreCoverFocus.current = document.activeElement === coverButton.current;
                setDraft((current) => ({ ...current, coverDataUrl: null }));
              }}><X aria-hidden="true" size={15} /></button>
            </div> : coverLoading ? <button ref={coverButton} type="button" className="skill-cover-picker" aria-label="取消读取封面" onClick={cancelCover}>
              <span role="status">正在读取封面…</span><small>取消读取</small>
            </button> : <button ref={coverButton} type="button" className="skill-cover-picker" disabled={status === "saving"} title="建议选择横图" onClick={() => void chooseCover()}>
              <Upload aria-hidden="true" size={16} />选择封面
            </button>}
            {coverError && <p className="inline-error" role="alert">{coverError}</p>}
          </section>
          <section><h2>兼容平台</h2><div className="skill-compatibility-options">{COMPATIBILITY_OPTIONS.map((name) => <label key={name}><input type="checkbox" checked={draft.compatibility.includes(name)} onChange={() => setDraft((current) => ({ ...current, compatibility: current.compatibility.includes(name) ? current.compatibility.filter((item) => item !== name) : [...current.compatibility, name] }))} /><span>{name}</span></label>)}</div></section>
          <div className="form-field">
            <span className="skill-field-heading">
              <label htmlFor="skill-tags">标签</label>
              <button type="button" aria-describedby="skill-tags-scope" onClick={event => void requestSuggestion("tagging", event.currentTarget)} disabled={!draft.content.trim() || aiAction !== "idle" || status === "saving"}>
                <Sparkles aria-hidden="true" size={13} />{aiAction === "tagging" ? "正在推荐" : preview?.kind === "tagging" ? "查看标签建议" : "AI 推荐标签"}
              </button>
            </span>
            {feedback("tagging")}
            <input id="skill-tags" value={tagText} placeholder="用逗号分隔标签" onChange={(event) => setTagText(event.target.value)} />
            {preview?.kind === "tagging" && <section ref={previewRegion} tabIndex={-1} className="skill-format-preview skill-suggestion" aria-label="标签建议">
              <span><strong>推荐标签</strong><small>点选要追加的标签，保留已有标签</small></span>
              <div className="skill-suggested-tags">{preview.tags.map((tag) => (
                <button key={tag} type="button" className="button-secondary" aria-label={`追加标签 ${tag}`} onClick={() => {
                  setTagText([...parseTags(tagText), tag].join(", "));
                  const remaining = preview.tags.filter((candidate) => candidate !== tag);
                  setPreview(remaining.length ? { kind: "tagging", tags: remaining } : null);
                  returnField.current = "tagging";
                  setAiFeedback({ kind: "tagging", text: "已追加标签，请保存更改" });
                }}>+ {tag}</button>
              ))}</div>
              <span><button type="button" className="button-secondary" onClick={() => finishSuggestion()}>关闭建议</button></span>
            </section>}
          </div>
          <label className="form-field"><span>使用备注</span><textarea rows={3} value={draft.notes} onChange={(event) => setDraft((current) => ({ ...current, notes: event.target.value }))} /></label>
          <label className="skill-favorite-toggle"><input type="checkbox" checked={draft.isFavorite} onChange={(event) => setDraft((current) => ({ ...current, isFavorite: event.target.checked }))} /><Star aria-hidden="true" size={15} /><span>收藏</span></label>
        </aside>
      </div>}
    </section>
  );
}
