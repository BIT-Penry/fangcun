import { confirmAction } from "../../shared/confirmAction";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { open, save } from "@tauri-apps/plugin-dialog";
import { readFile, writeFile } from "@tauri-apps/plugin-fs";
import {
  ArrowLeft, Box, Check, ChevronRight, Clipboard, Download, FileArchive, FileCode2,
  FolderOpen, Image as ImageIcon, Link2, MoreHorizontal, Plus, RefreshCw, Search, Star, Tag, Upload, X,
} from "lucide-react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { FeatureGuide } from "../guide/Guide";
import { useSessionState } from "../../shared/useSessionState";
import { localDateKey } from "../../shared/date";
import { generateSkillTags, type SkillAiRecipient } from "../../shared/aiService";
import { confirmSkillAi } from "./confirmSkillAi";
import { buildSkillCollectionExport, buildSkillExport, type SkillExportArchive } from "./export";
import { parseSkillFile, parseSkillZipCollection } from "./import";
import { collectionSourceLabel, groupSkillsBySource, type SkillCollection } from "./library";
import { useSkillsStore } from "./SkillsContext";
import type { Skill, SkillInput } from "./types";
import { fetchGithubSkill } from "./github";
import { hasSkillSource } from "./sourceUpdate";
import { SkillSourceUpdatePanel } from "./SkillSourceUpdatePanel";
import "./skills.css";

export const SKILL_CARD_BATCH_SIZE = 60;
export const SKILL_COLLECTION_BATCH_SIZE = 30;
const EMPTY_SKILLS: Skill[] = [];
const zhCollator = new Intl.Collator("zh-CN");

function initialSkillBatchCount(anchorIndex: unknown): number {
  if (typeof anchorIndex === "number" && Number.isFinite(anchorIndex) && anchorIndex >= SKILL_CARD_BATCH_SIZE - 1) {
    return Math.ceil((anchorIndex + 2) / SKILL_CARD_BATCH_SIZE) * SKILL_CARD_BATCH_SIZE;
  }
  return SKILL_CARD_BATCH_SIZE;
}

function notifyImport(message: string, path?: string) {
  window.dispatchEvent(new CustomEvent("fangcun:skill-import", { detail: { message, path } }));
}

function countSkillResources(skill: Skill): { scripts: number; references: number; assets: number } {
  let scripts = 0;
  let references = 0;
  let assets = 0;
  for (const resource of skill.resources) {
    if (resource.kind === "script") scripts++;
    else if (resource.kind === "reference") references++;
    else if (resource.kind === "asset") assets++;
  }
  return { scripts, references, assets };
}

async function suggestedTagMap(
  items: Array<Pick<SkillInput, "name" | "description" | "content">>,
  existingTags: string[],
  recipient: SkillAiRecipient,
): Promise<Map<number, string[]>> {
  const response = await generateSkillTags(items.map((item, index) => ({
    id: String(index),
    name: item.name,
    description: item.description,
    content: item.content.slice(0, 6_000),
  })), existingTags, recipient);
  const existingByName = new Map(existingTags.map((tag) => [tag.toLocaleLowerCase(), tag]));
  return new Map(response.skills.map((item) => [
    Number(item.id),
    item.tags.map((tag) => existingByName.get(tag.toLocaleLowerCase()) ?? tag),
  ]));
}

function SkillOrigin({ sourceName, updatedAt }: Pick<Skill, "sourceName" | "updatedAt">) {
  const updated = new Date(updatedAt);
  const source = collectionSourceLabel(sourceName);
  return <span className="skill-origin">
    {source && <span title={sourceName}>{source}</span>}
    {Number.isFinite(updated.getTime()) && <time dateTime={updatedAt} title={updated.toLocaleString("zh-CN")}>
      {localDateKey(updated)} 更新
    </time>}
  </span>;
}

const SkillCard = memo(function SkillCard({ skill, copied, onCopy, onExport, onOpen, onUpdate }: {
  skill: Skill;
  copied: boolean;
  onCopy: (skill: Skill) => void;
  onExport: (skill: Skill) => void;
  onOpen: (button: HTMLButtonElement) => void;
  onUpdate: (skill: Skill) => void;
}) {
  const [more, setMore] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const { scripts, references, assets } = countSkillResources(skill);
  const platform = skill.compatibility.find((name) => name !== "通用 Markdown");
  return <article className="skill-card">
    <button type="button" className="skill-card-summary" data-skill-id={skill.id} onClick={(event) => onOpen(event.currentTarget)} aria-label={`打开 ${skill.name} 详情`}>
      {skill.coverDataUrl
        ? <img className="skill-card-cover" src={skill.coverDataUrl} alt="" loading="lazy" decoding="async" />
        : <span className="skill-card-icon" aria-hidden="true"><FileCode2 size={19} /></span>}
      <span className="skill-card-copy">
        <span className="skill-card-title-row"><span className="skill-card-title">{skill.name}</span>{skill.isFavorite && <Star aria-label="已收藏" size={14} fill="currentColor" />}</span>
        {skill.description && <span className="skill-card-description">{skill.description}</span>}
      </span>
      <ChevronRight className="skill-card-summary-arrow" aria-hidden="true" size={16} />
    </button>
    {(platform || skill.tags.length > 0) && <div className="skill-card-tags">
      {platform && <span className="skill-compatibility">{platform}</span>}
      {skill.tags.slice(0, 2).map((tag) => <span key={tag} title={tag}>{tag}</span>)}
    </div>}
    {scripts + references + assets > 0 && <div className="skill-card-resources" aria-label="资源统计">
      {scripts > 0 && <span><FileCode2 aria-hidden="true" size={13} />{scripts} 脚本</span>}
      {references > 0 && <span><FileArchive aria-hidden="true" size={13} />{references} 参考</span>}
      {assets > 0 && <span><ImageIcon aria-hidden="true" size={13} />{assets} 素材</span>}
    </div>}
    <SkillOrigin sourceName={skill.sourceName} updatedAt={skill.updatedAt} />
    <div className="skill-card-actions">
      <button type="button" onClick={() => { onCopy(skill); }} aria-label={`复制 ${skill.name} 正文`}>
        {copied ? <Check aria-hidden="true" size={14} /> : <Clipboard aria-hidden="true" size={14} />}
        {copied ? "已复制" : "复制"}
      </button>
      <button type="button" onClick={() => { onExport(skill); }} aria-label={`导出 ${skill.name}`}><Download aria-hidden="true" size={14} />导出</button>
      {hasSkillSource(skill.sourceName)
        ? <button type="button" className="skill-card-open" onClick={() => { onUpdate(skill); }} aria-label={`更新 ${skill.name}`}><RefreshCw aria-hidden="true" size={14} />更新</button>
        : <div className="skill-more" onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setMore(false);
          }} onKeyDown={(event) => {
            if (event.key === "Escape") { setMore(false); trigger.current?.focus(); }
          }}>
            <button type="button" title="更多操作" aria-label={`更多操作 ${skill.name}`} aria-expanded={more} ref={trigger}
              onClick={() => { trigger.current?.focus(); setMore(!more); }}>
              <MoreHorizontal aria-hidden="true" size={17} />
            </button>
            {more && <button type="button" className="skill-associate" aria-label={`关联来源 ${skill.name}`}
              onMouseDown={(event) => event.preventDefault()} onClick={() => { setMore(false); onUpdate(skill); }}>
              <Link2 aria-hidden="true" size={14} />关联来源
            </button>}
          </div>}
    </div>
  </article>;
});

const CollectionCard = memo(function CollectionCard({ collection, onOpen, onUpdate }: {
  collection: SkillCollection;
  onOpen: (sourceName: string) => void;
  onUpdate: (sourceName: string) => void;
}) {
  const resources = collection.skills.reduce((total, skill) => total + skill.resources.length, 0);
  return <article className="skill-collection-card">
    <button type="button" className="skill-collection-card-main" onClick={() => onOpen(collection.sourceName)} aria-label={`打开合集 ${collection.name}`}>
      <span className="skill-collection-icon" aria-hidden="true"><FolderOpen size={21} /></span>
      <span className="skill-collection-info">
        <span className="skill-collection-title">{collection.name}</span>
        <span className="skill-collection-description">{collection.skills.length} 个 Skill{resources > 0 && ` · ${resources} 项资源`}</span>
        <SkillOrigin sourceName={collection.sourceName} updatedAt={collection.updatedAt} />
      </span>
      <span className="skill-collection-preview"><span>{collection.skills.slice(0, 3).map((skill) => skill.name).join(" · ")}</span><small>查看合集<ChevronRight aria-hidden="true" size={14} /></small></span>
    </button>
    <button type="button" className="skill-collection-update" onClick={() => onUpdate(collection.sourceName)} aria-label={`更新合集 ${collection.name}`}><RefreshCw aria-hidden="true" size={15} />更新</button>
  </article>;
});

const githubSteps = { reading: "正在读取", confirming: "等待确认", tagging: "正在推荐", saving: "正在保存" };

export function SkillsPage() {
  const repository = useSkillsStore();
  const navigate = useNavigate();
  const [routeParams, setRouteParams] = useSearchParams();
  const library = useRef<HTMLElement>(null);
  const interaction = useRef(0);
  const { state, key } = useLocation();
  const returnTarget = useRef<{ id: string; neighbor?: string; index: number; offset: number } | null>(state?.skillAnchor);
  const importRequested = useRef(false);
  const [skills, setSkills] = useState<Skill[]>([]);
  const [search, setSearch] = useSessionState("fangcun:skills:search", "");
  const [tagFilter, setTagFilter] = useSessionState("fangcun:skills:tag", "");
  const [compatibilityFilter, setCompatibilityFilter] = useSessionState("fangcun:skills:compatibility", "");
  const [favoriteOnly, setFavoriteOnly] = useSessionState("fangcun:skills:favorites", false);
  const [selectedCollectionSource, setSelectedCollectionSource] = useSessionState("fangcun:skills:collection", "");
  const [updateTargets, setUpdateTargets] = useState<Skill[] | null>(null);
  const [githubImportOpen, setGithubImportOpen] = useState(false);
  const [githubUrl, setGithubUrl] = useState("");
  const [useAiTags, setUseAiTags] = useState(false);
  const githubToggle = useRef<HTMLButtonElement>(null);
  const githubInput = useRef<HTMLInputElement>(null);
  const [githubFeedback, setGithubFeedback] = useState<{ role: "status" | "alert"; text: string } | null>(null);
  const githubRequest = useRef<symbol | null>(null);
  const [githubStep, setGithubStep] = useState<keyof typeof githubSteps | null>(null);
  const githubLoading = githubStep !== null;
  const githubSaving = githubStep === "saving";
  const [status, setStatus] = useState<"idle" | "loading" | "error">("loading");
  const [message, setMessage] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [readFailed, setReadFailed] = useState(false);

  const load = useCallback(async () => {
    setStatus("loading");
    setReadFailed(false);
    try {
      setSkills(await repository.listSkills({ includePackageData: false }));
      setStatus("idle");
    } catch {
      setReadFailed(true);
      setStatus("error");
    }
  }, [repository]);

  useEffect(() => {
    void load();
    const refresh = (event: Event) => { if ((event as CustomEvent).detail.path) void load(); };
    window.addEventListener("fangcun:skill-import", refresh);
    return () => window.removeEventListener("fangcun:skill-import", refresh);
  }, [load]);
  useEffect(() => () => { if (copyTimer.current) clearTimeout(copyTimer.current); }, []);

  const startNew = useCallback(() => navigate("/skills/new"), [navigate]);
  useEffect(() => {
    window.addEventListener("fangcun:quick-add", startNew);
    return () => window.removeEventListener("fangcun:quick-add", startNew);
  }, [startNew]);

  const allTags = useMemo(() => {
    const tags = new Set<string>();
    for (const skill of skills) {
      for (const tag of skill.tags) tags.add(tag);
    }
    return [...tags].sort(zhCollator.compare);
  }, [skills]);
  const allCompatibility = useMemo(() => {
    const platforms = new Set<string>();
    for (const skill of skills) {
      for (const platform of skill.compatibility) platforms.add(platform);
    }
    return [...platforms].sort(zhCollator.compare);
  }, [skills]);
  const groupedLibrary = useMemo(() => groupSkillsBySource(skills), [skills]);
  const collectionsBySource = useMemo(
    () => new Map(groupedLibrary.collections.map((collection) => [collection.sourceName, collection])),
    [groupedLibrary.collections],
  );
  const selectedCollection = selectedCollectionSource
    ? (collectionsBySource.get(selectedCollectionSource) ?? null)
    : null;
  const normalizedSearch = search.trim().toLocaleLowerCase();
  const filterSkill = useCallback((skill: Skill, includeSearch = true) => {
    if (favoriteOnly && !skill.isFavorite) return false;
    if (tagFilter && !skill.tags.includes(tagFilter)) return false;
    if (compatibilityFilter && !skill.compatibility.includes(compatibilityFilter)) return false;
    if (!includeSearch || !normalizedSearch) return true;
    return skill.name.toLocaleLowerCase().includes(normalizedSearch)
      || skill.description.toLocaleLowerCase().includes(normalizedSearch)
      || skill.content.toLocaleLowerCase().includes(normalizedSearch)
      || skill.notes.toLocaleLowerCase().includes(normalizedSearch)
      || skill.tags.some((tag) => tag.toLocaleLowerCase().includes(normalizedSearch));
  }, [compatibilityFilter, favoriteOnly, normalizedSearch, tagFilter]);
  const visibleCollections = useMemo(() => {
    const matched: SkillCollection[] = [];
    for (const collection of groupedLibrary.collections) {
      const collectionMatchesSearch = Boolean(normalizedSearch) && (
        collection.name.toLocaleLowerCase().includes(normalizedSearch)
        || collection.sourceName.toLocaleLowerCase().includes(normalizedSearch)
      );
      const memberSkills = collection.skills.filter((skill) => filterSkill(skill, !collectionMatchesSearch));
      if (memberSkills.length) matched.push({ ...collection, skills: memberSkills });
    }
    return matched;
  }, [filterSkill, groupedLibrary.collections, normalizedSearch]);
  const visibleSingles = useMemo(() => groupedLibrary.singles.filter((skill) => filterSkill(skill)),
    [filterSkill, groupedLibrary.singles]);
  const visibleSkills = useMemo(() => {
    if (!selectedCollectionSource) return EMPTY_SKILLS;
    return visibleCollections.find((collection) => collection.sourceName === selectedCollectionSource)?.skills ?? EMPTY_SKILLS;
  }, [selectedCollectionSource, visibleCollections]);

  const filterKey = `${selectedCollectionSource}\0${normalizedSearch}\0${tagFilter}\0${compatibilityFilter}\0${favoriteOnly}`;
  const [skillBatch, setSkillBatch] = useState<{ filterKey: string; count: number }>(() => ({
    filterKey,
    count: initialSkillBatchCount(state?.skillAnchor?.index),
  }));
  const [collectionBatch, setCollectionBatch] = useState<{ filterKey: string; count: number }>(() => ({
    filterKey,
    count: SKILL_COLLECTION_BATCH_SIZE,
  }));
  const visibleSkillCount = skillBatch.filterKey === filterKey ? skillBatch.count : SKILL_CARD_BATCH_SIZE;
  const visibleCollectionCount = collectionBatch.filterKey === filterKey ? collectionBatch.count : SKILL_COLLECTION_BATCH_SIZE;

  useEffect(() => {
    setSkillBatch((current) => current.filterKey === filterKey ? current : { filterKey, count: SKILL_CARD_BATCH_SIZE });
    setCollectionBatch((current) => current.filterKey === filterKey ? current : { filterKey, count: SKILL_COLLECTION_BATCH_SIZE });
  }, [filterKey]);

  const loadMoreSkills = useCallback(() => {
    setSkillBatch((current) => ({
      filterKey,
      count: (current.filterKey === filterKey ? current.count : SKILL_CARD_BATCH_SIZE) + SKILL_CARD_BATCH_SIZE,
    }));
  }, [filterKey]);

  const loadMoreCollections = useCallback(() => {
    setCollectionBatch((current) => ({
      filterKey,
      count: (current.filterKey === filterKey ? current.count : SKILL_COLLECTION_BATCH_SIZE) + SKILL_COLLECTION_BATCH_SIZE,
    }));
  }, [filterKey]);

  const renderedSkills = useMemo(
    () => visibleSkills.slice(0, visibleSkillCount),
    [visibleSkills, visibleSkillCount],
  );
  const renderedSingles = useMemo(
    () => visibleSingles.slice(0, visibleSkillCount),
    [visibleSingles, visibleSkillCount],
  );
  const renderedCollections = useMemo(
    () => visibleCollections.slice(0, visibleCollectionCount),
    [visibleCollections, visibleCollectionCount],
  );
  const remainingSkillCount = selectedCollection
    ? Math.max(visibleSkills.length - renderedSkills.length, 0)
    : Math.max(visibleSingles.length - renderedSingles.length, 0);
  const remainingCollectionCount = !selectedCollection
    ? Math.max(visibleCollections.length - renderedCollections.length, 0)
    : 0;

  const loadMoreSkillsRef = useRef<HTMLButtonElement>(null);
  const loadMoreCollectionsRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const target = loadMoreSkillsRef.current;
    if (readFailed || status === "loading" || !target || remainingSkillCount === 0 || typeof IntersectionObserver === "undefined") return;
    const root = library.current?.closest<HTMLElement>(".app-content") ?? null;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) loadMoreSkills();
    }, { root, rootMargin: "500px 0px" });
    observer.observe(target);
    return () => observer.disconnect();
  }, [loadMoreSkills, readFailed, remainingSkillCount, selectedCollectionSource, status]);

  useEffect(() => {
    const target = loadMoreCollectionsRef.current;
    if (
      readFailed || status === "loading" || selectedCollection || visibleSingles.length > 0
      || !target || remainingCollectionCount === 0 || typeof IntersectionObserver === "undefined"
    ) return;
    const root = library.current?.closest<HTMLElement>(".app-content") ?? null;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) loadMoreCollections();
    }, { root, rootMargin: "500px 0px" });
    observer.observe(target);
    return () => observer.disconnect();
  }, [loadMoreCollections, readFailed, remainingCollectionCount, selectedCollection, status, visibleSingles.length]);

  const openSkill = useCallback((button: HTMLButtonElement) => {
    const cards = Array.from(library.current!.querySelectorAll<HTMLButtonElement>("[data-skill-id]"));
    const index = cards.indexOf(button);
    const offset = button.getBoundingClientRect().top - (button.closest(".app-content")?.getBoundingClientRect().top ?? 0);
    const neighbor = (cards[index + 1] ?? cards[index - 1])?.dataset.skillId;
    const id = button.dataset.skillId!;
    navigate(`/skills/${encodeURIComponent(id)}`, { state: { skillAnchor: { id, neighbor, offset, index } } });
  }, [navigate]);

  useLayoutEffect(() => {
    const anchor = returnTarget.current;
    const page = library.current;
    if (!page || !anchor || status === "loading" || readFailed) return;
    returnTarget.current = null;
    const cards = Array.from(page.querySelectorAll<HTMLButtonElement>("[data-skill-id]"));
    const target = cards.find((button) => button.dataset.skillId === anchor.id)
      ?? cards.find((button) => button.dataset.skillId === anchor.neighbor)
      ?? cards[Math.min(anchor.index, cards.length - 1)];
    if (!target) {
      page.querySelector<HTMLInputElement>('input[type="search"]')?.focus();
      return;
    }
    const scroller = page.closest<HTMLElement>(".app-content");
    if (scroller) {
      const rect = target.getBoundingClientRect();
      const top = Math.max(0, Math.min(anchor.offset, scroller.clientHeight - rect.height));
      scroller.scrollTop += rect.top - scroller.getBoundingClientRect().top - top;
    }
    target.focus({ preventScroll: true });
  }, [status, readFailed]);

  const canOpenImport = useCallback((request: number) =>
    library.current && interaction.current === request && !document.querySelector('[role="dialog"], dialog[open], [data-unsaved="true"]'), []);

  const importSkill = useCallback(async () => {
    const request = ++interaction.current;
    try {
      const source = await open({
        multiple: false,
        directory: false,
        filters: [{ name: "Agent Skill", extensions: ["md", "zip"] }],
      });
      if (!source || Array.isArray(source)) return;
      setStatus("idle");
      setMessage("正在导入 Skill…");
      const filename = source.split(/[\\/]/).pop() ?? "SKILL.md";
      const input = parseSkillFile(filename, await readFile(source));
      const id = await repository.createSkill(input);
      const path = `/skills/${encodeURIComponent(id)}`;
      setMessage("");
      if (canOpenImport(request)) navigate(path);
      else notifyImport("已导入 1 个技能", path);
    } catch (error) {
      if (!library.current) { notifyImport("导入 Skill 失败"); return; }
      setStatus("error");
      setMessage(error instanceof Error ? error.message : "导入 Skill 失败");
    }
  }, [canOpenImport, navigate, repository]);

  useEffect(() => {
    const query = routeParams.get("q");
    const collection = routeParams.get("collection");
    const openImport = routeParams.get("import") === "1";
    if (!openImport) importRequested.current = false;
    if (!openImport && query === null && !collection) return;
    if (query !== null || collection) {
      setSearch(query ?? ""); setTagFilter(""); setCompatibilityFilter(""); setFavoriteOnly(false);
      setSelectedCollectionSource(collection ?? "");
    }
    const next = new URLSearchParams(routeParams);
    next.delete("q"); next.delete("import"); next.delete("collection");
    setRouteParams(next, { replace: true });
    if (openImport && !importRequested.current) {
      importRequested.current = true;
      void importSkill();
    }
  }, [importSkill, routeParams, setRouteParams, setSearch, setTagFilter, setCompatibilityFilter, setFavoriteOnly, setSelectedCollectionSource]);

  useLayoutEffect(() => {
    const field = githubInput.current;
    if (!field || githubLoading || !githubFeedback) return;
    // A disabled submit can lose focus to the page. Preserve a user's move to search or another control.
    if (document.activeElement === document.body || document.activeElement === field.form?.querySelector('button[type="submit"]')) {
      field.focus({ preventScroll: true });
    }
  }, [githubLoading, githubFeedback]);

  const closeGithubImport = useCallback(() => {
    githubRequest.current = null;
    setGithubStep(null);
    setGithubFeedback(null);
    setGithubUrl("");
    setGithubImportOpen(false);
    setUseAiTags(false);
    setMessage("");
  }, []);

  const dismissGithubImport = () => {
    if (document.activeElement === document.body || githubInput.current?.form?.contains(document.activeElement)) {
      githubToggle.current?.focus({ preventScroll: true });
    }
    closeGithubImport();
  };

  // Navigating to a different collection may reuse the same mounted library.
  useLayoutEffect(() => {
    if (githubRequest.current) closeGithubImport();
  }, [key, closeGithubImport]);

  const importGithubSkill = async () => {
    const sourceUrl = githubUrl.trim();
    if (!sourceUrl || githubRequest.current) return;
    const request = ++interaction.current;
    const token = Symbol();
    githubRequest.current = token;
    const current = () => githubRequest.current === token && library.current !== null;
    const failImport = (error: unknown, retry: string) => {
      const reason = error instanceof Error ? error.message : typeof error === "string" ? error : "";
      const detail = reason.trim().replace(/[。.]$/, "");
      setMessage("");
      setGithubFeedback({ role: "alert", text: ["导入失败", detail, retry].filter(Boolean).join("。") });
    };
    let writing = false;
    setGithubFeedback(null);
    setStatus("idle");
    setGithubStep("reading");
    setMessage("正在从 GitHub 读取技能，关闭可取消导入。");
    try {
      const source = await fetchGithubSkill(sourceUrl);
      if (!current()) return;
      const inputs = source.filename.toLocaleLowerCase().endsWith(".zip")
        ? parseSkillZipCollection(source.filename, source.data, source.preferredSkillPath)
        : [parseSkillFile(source.filename, source.data, source.preferredSkillPath)];
      if (useAiTags) {
        setGithubStep("confirming");
        setMessage("正在确认 AI 服务和发送内容…");
        try {
          if (inputs.length > 40) throw new Error("每次最多为 40 个技能推荐标签");
          const recipient = await confirmSkillAi("import", current, inputs.length);
          if (!current()) return;
          if (!recipient) {
            setUseAiTags(false);
            setMessage("");
            setGithubFeedback({ role: "status", text: "已取消，尚未导入。再次点击「读取并导入」可跳过 AI 推荐。" });
            return;
          }
          setGithubStep("tagging");
          setMessage("正在推荐标签。关闭可取消导入，已发送的内容无法撤回。");
          const suggestions = await suggestedTagMap(inputs, allTags, recipient);
          if (!current()) return;
          inputs.forEach((input, index) => { input.tags = [...new Set([...input.tags, ...(suggestions.get(index) ?? [])])]; });
        } catch (error) {
          if (!current()) return;
          failImport(error, "可重试或取消勾选 AI 推荐标签。");
          return;
        }
      }
      writing = true;
      setGithubStep("saving");
      setMessage(`正在保存 ${inputs.length} 个技能，写入完成前请勿离开。`);
      const createdIds: string[] = [];
      try {
        for (const input of inputs) {
          if (!current()) throw new Error("已离开技能库，停止导入剩余技能");
          input.sourceName = sourceUrl;
          createdIds.push(await repository.createSkill(input));
        }
      } catch (error) {
        await Promise.all(createdIds.map((id) => repository.deleteSkill(id)));
        throw error;
      }
      const tagMessage = useAiTags ? "，并已生成 AI 推荐标签" : "";
      const openImported = current() && canOpenImport(request);
      if (current()) closeGithubImport();
      if (!openImported) {
        const path = inputs.length === 1 ? `/skills/${encodeURIComponent(createdIds[0])}` : `/skills?collection=${encodeURIComponent(sourceUrl)}`;
        notifyImport(`已导入 ${inputs.length} 个技能${tagMessage}`, path);
        return;
      }
      setMessage(inputs.length === 1 ? `已从 GitHub 导入“${inputs[0].name}”${tagMessage}` : `已从 GitHub 导入 ${inputs.length} 个 Skill${tagMessage}`);
      if (inputs.length === 1) navigate(`/skills/${encodeURIComponent(createdIds[0])}`);
      else { setSelectedCollectionSource(sourceUrl); await load(); }
    } catch (error) {
      if (!current()) {
        if (writing) notifyImport("GitHub 技能导入未完成，请检查技能库");
        return;
      }
      failImport(error, writing ? "请检查技能库后再重试。" : "请检查 GitHub 链接和网络后重试。");
    } finally {
      if (current()) {
        githubRequest.current = null;
        setGithubStep(null);
      }
    }
  };

  const copyContent = useCallback(async (skill: Skill) => {
    if (copyTimer.current) clearTimeout(copyTimer.current);
    try {
      await navigator.clipboard.writeText(skill.content);
      setCopiedId(skill.id);
      copyTimer.current = setTimeout(() => setCopiedId(null), 1600);
    } catch {
      setMessage("无法访问剪贴板，请打开详情后手动复制");
    }
  }, []);

  const saveArchive = useCallback(async (archive: SkillExportArchive, label: string, primaryNames: string[]) => {
    if (archive.missingDependencies.length && !await confirmAction(
      `未找到依赖：${archive.missingDependencies.join("、")}。继续导出可能导致 Skill 不完整，是否继续？`,
    )) return;
    const target = await save({
      defaultPath: archive.filename,
      filters: [{ name: "Agent Skill", extensions: ["zip"] }],
    });
    if (!target) return;
    await writeFile(target, archive.data);
    const primary = new Set(primaryNames.map((name) => name.toLocaleLowerCase()));
    const dependencies = archive.includedSkillNames.filter((name) => !primary.has(name.toLocaleLowerCase()));
    setMessage(dependencies.length
      ? `已导出“${label}”，并自动包含依赖：${dependencies.join("、")}`
      : `已导出“${label}”`);
  }, []);

  const exportSkill = useCallback(async (skill: Skill) => {
    setStatus("idle"); setMessage("");
    try {
      const allSkills = await repository.listSkills({ includePackageData: true });
      const fullSkill = allSkills.find((item) => item.id === skill.id) ?? skill;
      await saveArchive(buildSkillExport(fullSkill, allSkills), skill.name, [skill.name]);
    } catch (error) {
      setStatus("error");
      setMessage(error instanceof Error ? error.message : "导出 Skill 失败");
    }
  }, [repository, saveArchive]);

  const openSingleUpdate = useCallback((skill: Skill) => setUpdateTargets([skill]), []);
  const openCollection = useCallback((sourceName: string) => setSelectedCollectionSource(sourceName), [setSelectedCollectionSource]);
  const openCollectionUpdate = useCallback((sourceName: string) => {
    const collection = collectionsBySource.get(sourceName);
    if (collection) setUpdateTargets(collection.skills);
  }, [collectionsBySource]);

  const exportCollection = async (collection: SkillCollection) => {
    setStatus("idle"); setMessage("");
    try {
      const library = await repository.listSkills({ includePackageData: true });
      const collectionIds = new Set(collection.skills.map((skill) => skill.id));
      const fullCollection = library.filter((skill) => collectionIds.has(skill.id));
      await saveArchive(
        buildSkillCollectionExport(collection.name, fullCollection, library),
        collection.name,
        collection.skills.map((skill) => skill.name),
      );
    } catch (error) {
      setStatus("error");
      setMessage(error instanceof Error ? error.message : "导出合集失败");
    }
  };

  const filtering = Boolean(search || tagFilter || compatibilityFilter || favoriteOnly);
  const totalVisible = selectedCollection ? visibleSkills.length : visibleCollections.length + visibleSingles.length;
  const mixedLibrary = !selectedCollection && visibleCollections.length > 0 && visibleSingles.length > 0;
  const resultLabel = mixedLibrary
    ? `${visibleCollections.length} 个合集，${visibleSingles.length} 个独立 Skill`
    : !selectedCollection && visibleCollections.length
      ? `${visibleCollections.length} 个合集`
      : `${totalVisible} 条资料`;

  return (
    <section className="skills-page" ref={library}
      onClickCapture={() => { interaction.current++; }} onChangeCapture={() => { interaction.current++; }}>
      <FeatureGuide name="skills" skip={!!routeParams.size} />
      <header className="bookmarks-header">
        <div className="bookmark-count-heading">
          <h1>技能库</h1>
          {!readFailed && status !== "loading" && totalVisible > 0 && <span>{resultLabel}</span>}
          {filtering && <button type="button" onClick={() => {
            setSearch(""); setTagFilter(""); setCompatibilityFilter(""); setFavoriteOnly(false);
          }}>清除筛选</button>}
        </div>
        <div className="bookmark-header-actions">
          <button type="button" className="button-secondary" data-tour="skill-import" ref={githubToggle} disabled={githubSaving}
            aria-expanded={githubImportOpen} onClick={() => githubImportOpen ? dismissGithubImport() : setGithubImportOpen(true)}>
            <Link2 aria-hidden="true" size={16} />链接导入
          </button>
          <button type="button" className="button-secondary" disabled={githubLoading} onClick={() => void importSkill()} title="导入 SKILL.md 或 ZIP 文件">
            <Upload aria-hidden="true" size={16} />导入文件
          </button>
          <button type="button" className="button-primary" onClick={startNew}>
            <Plus aria-hidden="true" size={17} />新建 Skill
          </button>
        </div>
      </header>

      <div className="skill-library-toolbar">
        <label className="search-field" data-tour="skill-search">
          <Search aria-hidden="true" size={16} />
          <span className="sr-only">搜索技能库</span>
          <input type="search" value={search} placeholder="搜索技能库" title="搜索名称、简介、正文、备注或标签"
            onChange={(event) => setSearch(event.target.value)} />
        </label>
        <label className="filter-field">
          <Tag aria-hidden="true" size={15} /><span className="sr-only">按标签筛选</span>
          <select aria-label="按 Skill 标签筛选" title={tagFilter || "全部标签"} value={tagFilter} onChange={(event) => setTagFilter(event.target.value)}>
            <option value="">全部标签</option>
            {allTags.map((tag) => <option key={tag} value={tag}>{tag}</option>)}
          </select>
        </label>
        <label className="filter-field skill-platform-filter">
          <Box aria-hidden="true" size={15} /><span className="sr-only">按兼容平台筛选</span>
          <select aria-label="按兼容平台筛选" title={compatibilityFilter || "全部平台"} value={compatibilityFilter} onChange={(event) => setCompatibilityFilter(event.target.value)}>
            <option value="">全部平台</option>
            {allCompatibility.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        </label>
        <button type="button" className={favoriteOnly ? "filter-toggle active" : "filter-toggle"}
          aria-pressed={favoriteOnly} onClick={() => setFavoriteOnly((value) => !value)}>
          <Star aria-hidden="true" size={14} />收藏
        </button>
      </div>

      {updateTargets && <SkillSourceUpdatePanel key={updateTargets.map((skill) => skill.id).join(",")} targets={updateTargets} onClose={() => setUpdateTargets(null)} onApplied={async (count) => {
        setUpdateTargets(null); await load(); setMessage(`已更新 ${count} 个 Skill，个人设置已保留`);
      }} />}

      {githubImportOpen && <form className="skill-github-import" data-save-pending={githubSaving || undefined}
        onChange={() => setGithubFeedback(null)} onSubmit={(event) => { event.preventDefault(); void importGithubSkill(); }}>
        <Link2 aria-hidden="true" size={16} />
        <label><span className="sr-only">GitHub Skill 链接</span><input autoFocus type="url" ref={githubInput}
          aria-describedby={githubFeedback ? "skill-import-feedback" : undefined} disabled={githubLoading} value={githubUrl} placeholder="粘贴 GitHub 仓库、目录或 SKILL.md 链接" onChange={(event) => setGithubUrl(event.target.value)} /></label>
        <button type="submit" className="button-primary" disabled={!githubUrl.trim() || githubLoading}>{githubStep ? githubSteps[githubStep] : "读取并导入"}</button>
        <button type="button" className="icon-button" aria-label="关闭链接导入" disabled={githubSaving} onClick={dismissGithubImport}><X aria-hidden="true" size={16} /></button>
        <label className="skill-import-ai"><input type="checkbox" checked={useAiTags} onChange={(event) => setUseAiTags(event.target.checked)} disabled={githubLoading} />
          使用 AI 推荐标签，发送技能名称、简介、正文片段和本地技能库标签前会请你确认。
        </label>
      </form>}

      {githubFeedback && <p id="skill-import-feedback" role={githubFeedback.role} aria-atomic="true"
        className={githubFeedback.role === "alert" ? "inline-error" : "skill-inline-message"}>{githubFeedback.text}</p>}

      {selectedCollection && <div className="skill-collection-detail-heading">
        <button type="button" onClick={() => setSelectedCollectionSource("")}><ArrowLeft aria-hidden="true" size={15} />全部技能</button>
        <span className="skill-collection-icon" aria-hidden="true"><FolderOpen size={21} /></span>
        <div>
          <h2>{selectedCollection.name}</h2>
          <p>{selectedCollection.skills.length} 个 Skill，来自 {collectionSourceLabel(selectedCollection.sourceName)}</p>
        </div>
        <button type="button" className="button-secondary" onClick={() => setUpdateTargets(selectedCollection.skills)}><RefreshCw aria-hidden="true" size={15} />更新合集</button>
        <button type="button" className="button-secondary" onClick={() => void exportCollection(selectedCollection)}>
          <Download aria-hidden="true" size={15} />导出合集
        </button>
      </div>}

      {readFailed && <div className="inline-error" role="alert">
        无法读取本地技能库，请重试<button type="button" onClick={() => void load()}>重试</button>
      </div>}
      {message && <p className={status === "error" ? "inline-error" : "skill-inline-message"} role={status === "error" ? "alert" : "status"}>{message}</p>}

      {status === "loading" && <div className="skill-card-grid" aria-label="正在读取技能库">
        {[0, 1, 2].map((item) => <div key={item} className="skill-card skill-card-skeleton" />)}
      </div>}
      {!readFailed && status !== "loading" && totalVisible === 0 && <div className="skill-empty-state">
        <FileCode2 aria-hidden="true" size={26} />
        <h2>{filtering ? "没有符合条件的 Skill" : "技能库还是空的"}</h2>
        {!filtering && <div><button type="button" className="button-secondary" disabled={githubLoading} onClick={() => void importSkill()} title="导入 SKILL.md 或 ZIP 文件"><Upload aria-hidden="true" size={15} />导入 Skill</button><button type="button" className="button-primary" onClick={startNew}><Plus aria-hidden="true" size={15} />新建 Skill</button></div>}
      </div>}
      {!readFailed && status !== "loading" && totalVisible > 0 && selectedCollection && <div className="skill-card-grid">
        {renderedSkills.map((skill) => <SkillCard key={skill.id} skill={skill} copied={copiedId === skill.id}
          onCopy={copyContent} onExport={exportSkill}
          onUpdate={openSingleUpdate} onOpen={openSkill} />)}
        {remainingSkillCount > 0 && <button ref={loadMoreSkillsRef} type="button" className="skill-load-more" onClick={loadMoreSkills}>
          <span className="skill-load-more-progress">已显示 {renderedSkills.length} / {visibleSkills.length} 个技能</span>
          {" · "}
          <span className="skill-load-more-action">加载更多</span>
        </button>}
      </div>}
      {!readFailed && status !== "loading" && totalVisible > 0 && !selectedCollection && <div className="skill-library-sections">
        {visibleCollections.length > 0 && <section>
          {mixedLibrary && <header className="skill-library-section-title"><h2>技能合集</h2><span>同一来源的 Skill 已自动收纳</span></header>}
          <div className="skill-collection-grid">
            {renderedCollections.map((collection) => <CollectionCard key={collection.sourceName} collection={collection}
              onUpdate={openCollectionUpdate} onOpen={openCollection} />)}
            {remainingCollectionCount > 0 && <button ref={loadMoreCollectionsRef} type="button" className="skill-load-more" onClick={loadMoreCollections}>
              <span className="skill-load-more-progress">已显示 {renderedCollections.length} / {visibleCollections.length} 个合集</span>
              {" · "}
              <span className="skill-load-more-action">加载更多</span>
            </button>}
          </div>
        </section>}
        {visibleSingles.length > 0 && <section>
          {mixedLibrary && <header className="skill-library-section-title"><h2>独立 Skill</h2><span>自己创建或单独导入</span></header>}
          <div className="skill-card-grid">
            {renderedSingles.map((skill) => <SkillCard key={skill.id} skill={skill} copied={copiedId === skill.id}
              onCopy={copyContent} onExport={exportSkill}
              onUpdate={openSingleUpdate} onOpen={openSkill} />)}
            {remainingSkillCount > 0 && <button ref={loadMoreSkillsRef} type="button" className="skill-load-more" onClick={loadMoreSkills}>
              <span className="skill-load-more-progress">已显示 {renderedSingles.length} / {visibleSingles.length} 个技能</span>
              {" · "}
              <span className="skill-load-more-action">加载更多</span>
            </button>}
          </div>
        </section>}
      </div>}
    </section>
  );
}
