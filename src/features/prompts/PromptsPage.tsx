import { confirmAction } from "../../shared/confirmAction";
import { registerDraftSave } from "../../app/useDraftGuard";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Check, Clipboard, MessageSquareText, Plus, Search, Sparkles, Star, Tag, Trash2, X } from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { FeatureGuide } from "../guide/Guide";
import { useSearchParams } from "react-router-dom";
import { usePromptsStore } from "./PromptsContext";
import type { Prompt, PromptInput } from "./types";
import { formatPromptContent, getAiServiceConfig } from "../../shared/aiService";
import { useSessionState } from "../../shared/useSessionState";
import "./prompts.css";

interface PromptDraft extends PromptInput { id: string | null }

const EMPTY_DRAFT: PromptDraft = {
  id: null, title: "", content: "", notes: "", isFavorite: false, tags: [],
};

function toDraft(prompt: Prompt): PromptDraft {
  return {
    id: prompt.id,
    title: prompt.title,
    content: prompt.content,
    notes: prompt.notes,
    isFavorite: prompt.isFavorite,
    tags: prompt.tags,
  };
}

function parseTags(value: string) {
  return [...new Set(value.split(",").map((tag) => tag.trim()).filter(Boolean))];
}

export function PromptsPage() {
  const repository = usePromptsStore();
  const [routeParams, setRouteParams] = useSearchParams();
  const routePromptId = routeParams.get("open");
  const [prompts, setPrompts] = useState<Prompt[]>([]);
  const [createdId, setCreatedId] = useState("");
  const [draft, setDraft] = useState<PromptDraft | null>(null);
  const [tagsText, setTagsText] = useState("");
  const [tagQuery, setTagQuery] = useState("");
  const [tagPickerOpen, setTagPickerOpen] = useState(false);
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "error">("idle");
  const [cardCopyStatus, setCardCopyStatus] = useState<{ id: string; status: "copied" | "error" } | null>(null);
  const [search, setSearch] = useSessionState("fangcun:prompts:search", "");
  const [tagFilter, setTagFilter] = useSessionState<string | null>("fangcun:prompts:tag", "");
  const [favoriteOnly, setFavoriteOnly] = useSessionState("fangcun:prompts:favorites", false);
  const [grouped, setGrouped] = useSessionState("fangcun:prompts:grouped", false);
  const [preview, setPreview] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  // Autosave resumes after a failed deletion. Its outcome must not replace the deletion result.
  const [deleteStatus, setDeleteStatus] = useState<"idle" | "deleting" | "error">("idle");
  const deleting = deleteStatus === "deleting";
  const deleteFailed = deleteStatus === "error";
  const editorStatus = deleting ? "deleting" : saveStatus;
  const [formatStatus, setFormatStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [formatPreview, setFormatPreview] = useState<string | null>(null);
  const [formatMessage, setFormatMessage] = useState("");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [paused, setPaused] = useState(false);
  const pausedRef = useRef(false);
  const editor = useRef<HTMLElement>(null);
  const opener = useRef<Element | null>(null);
  const editorOpen = draft !== null;
  const emptyContent = !draft?.content.trim();
  const missingContent = dirty && emptyContent && !deleting;
  const revision = useRef(0);
  const latestDraft = useRef<PromptDraft | null>(null);
  const latestTagsText = useRef("");
  const dirtyRef = useRef(false);
  const savingRef = useRef<Promise<boolean> | null>(null);
  const failedRevision = useRef<number | null>(null);
  const formatRequest = useRef(0);
  const cardCopyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handledRoutePromptId = useRef<string | null>(null);

  const pauseSaving = useCallback((value: boolean) => {
    // A native confirmation can blur the window before React commits a render.
    pausedRef.current = value;
    setPaused(value);
  }, []);

  useLayoutEffect(() => {
    if (!editorOpen && opener.current) {
      if (opener.current instanceof HTMLElement && opener.current.isConnected) opener.current.focus();
      opener.current = null;
    }
  }, [editorOpen]);

  const clearPromptRoute = useCallback(() => {
    if (!routePromptId) return;
    const nextParams = new URLSearchParams(routeParams);
    nextParams.delete("open");
    setRouteParams(nextParams, { replace: true });
  }, [routeParams, routePromptId, setRouteParams]);

  latestDraft.current = draft;
  latestTagsText.current = tagsText;
  dirtyRef.current = dirty;

  const resetFormatState = useCallback(() => {
    formatRequest.current += 1;
    setFormatStatus("idle");
    setFormatPreview(null);
    setFormatMessage("");
  }, []);

  const load = useCallback(async () => {
    try {
      setLoadError("");
      setPrompts(await repository.listPrompts());
    } catch {
      setLoadError("无法读取本地提示词，请重试");
    } finally {
      setLoading(false);
    }
  }, [repository]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => () => {
    if (cardCopyTimer.current) clearTimeout(cardCopyTimer.current);
  }, []);

  const dismissEditor = useCallback(() => {
    dirtyRef.current = false;
    latestDraft.current = null;
    setDraft(null);
    setTagsText("");
    setTagQuery("");
    setTagPickerOpen(false);
    setCopyStatus("idle");
    resetFormatState();
    setDirty(false);
    setSaveStatus("idle");
    setDeleteStatus("idle");
    clearPromptRoute();
  }, [clearPromptRoute, resetFormatState]);

  const selectPrompt = useCallback((prompt: Prompt) => {
    if (dirtyRef.current || savingRef.current || pausedRef.current) return;
    if (!latestDraft.current) opener.current = document.activeElement;
    setCreatedId("");
    setPreview(false);
    setDraft(toDraft(prompt));
    setTagsText(prompt.tags.join(", "));
    setTagQuery("");
    setTagPickerOpen(false);
    setCopyStatus("idle");
    resetFormatState();
    setDirty(false);
    setSaveStatus("idle");
    setDeleteStatus("idle");
  }, [resetFormatState]);

  useEffect(() => {
    if (!routePromptId) {
      handledRoutePromptId.current = null;
      return;
    }
    if (handledRoutePromptId.current === routePromptId || dirtyRef.current || savingRef.current) return;
    const target = prompts.find((prompt) => prompt.id === routePromptId);
    if (!target) return;
    handledRoutePromptId.current = routePromptId;
    selectPrompt(target);
  }, [prompts, routePromptId, selectPrompt]);

  const startNewPrompt = useCallback(() => {
    if (latestDraft.current || savingRef.current) return;
    opener.current = document.activeElement;
    setCreatedId("");
    setPreview(false);
    setDraft({ ...EMPTY_DRAFT });
    setTagsText("");
    setTagQuery("");
    setTagPickerOpen(false);
    setCopyStatus("idle");
    resetFormatState();
    setDirty(false);
    setSaveStatus("idle");
    setDeleteStatus("idle");
  }, [resetFormatState]);

  useEffect(() => {
    window.addEventListener("fangcun:quick-add", startNewPrompt);
    return () => window.removeEventListener("fangcun:quick-add", startNewPrompt);
  }, [startNewPrompt]);

  useEffect(() => {
    const query = routeParams.get("q");
    const untagged = routeParams.get("untagged") === "1";
    const create = routeParams.get("new") === "1";
    if (query === null && !untagged && !create) return;
    if (query !== null || untagged) {
      if (latestDraft.current && !dirtyRef.current && !savingRef.current) dismissEditor();
      setSearch(query ?? "");
      setTagFilter(untagged ? null : "");
      setFavoriteOnly(false);
    }
    if (create) startNewPrompt();
    const next = new URLSearchParams(routeParams);
    next.delete("q"); next.delete("untagged"); next.delete("new");
    setRouteParams(next, { replace: true });
  }, [routeParams, setRouteParams, setSearch, setTagFilter, setFavoriteOnly, startNewPrompt, dismissEditor]);

  const changeDraft = (patch: Partial<PromptDraft>) => {
    revision.current += 1;
    setDraft((current) => current ? { ...current, ...patch } : current);
    setDirty(true);
    setSaveStatus("idle");
    setDeleteStatus("idle");
    if ("content" in patch) {
      setCopyStatus("idle");
      resetFormatState();
    }
  };

  const flushPrompt = useCallback(async (retry = false) => {
    if (pausedRef.current) return false;
    if (savingRef.current) return savingRef.current;
    const current = latestDraft.current;
    if (!current || !dirtyRef.current) return true;
    if (!current.content.trim() || (!retry && failedRevision.current === revision.current)) return false;
    const snapshot = {
      ...current,
      tags: parseTags(latestTagsText.current),
    };
    const savedRevision = revision.current;
    setSaving(true);
    setSaveStatus("saving");
    const persist = async () => {
      try {
        if (snapshot.id) {
          await repository.updatePrompt(snapshot.id, snapshot);
        } else {
          const id = await repository.createPrompt(snapshot);
          setCreatedId(id);
          setDraft((value) => value && !value.id ? { ...value, id } : value);
        }
        failedRevision.current = null;
        if (revision.current === savedRevision) {
          dirtyRef.current = false;
          setDirty(false);
        }
        setSaveStatus(revision.current === savedRevision ? "saved" : "idle");
        await load();
        return revision.current === savedRevision && !pausedRef.current;
      } catch {
        failedRevision.current = revision.current;
        setSaveStatus("error");
        return false;
      }
    };
    // History, blur and explicit close all join this write. If the draft changes
    // while it runs, keep the editor open and debounce the new revision.
    savingRef.current = persist().finally(() => {
      savingRef.current = null;
      setSaving(false);
    });
    return savingRef.current;
  }, [load, repository]);

  useEffect(() => {
    if (!draft || !dirty || saving || paused || saveStatus === "error" || !draft.content.trim()) return;
    const timer = window.setTimeout(() => void flushPrompt(), 500);
    return () => window.clearTimeout(timer);
  }, [dirty, draft, flushPrompt, paused, saving, saveStatus, tagsText]);

  useEffect(() => {
    const flush = () => void flushPrompt();
    window.addEventListener("blur", flush);
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("blur", flush);
      window.removeEventListener("pagehide", flush);
    };
  }, [flushPrompt]);

  const allTags = useMemo(
    () => [...new Set(prompts.flatMap((prompt) => prompt.tags))].sort((a, b) => a.localeCompare(b, "zh-CN")),
    [prompts],
  );
  const visiblePrompts = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase();
    return prompts.filter((prompt) => {
      const matchesSearch = !needle || [prompt.title, prompt.content, prompt.notes, ...prompt.tags]
        .some((value) => value.toLocaleLowerCase().includes(needle));
      return matchesSearch
        && (tagFilter === null ? prompt.tags.length === 0 : !tagFilter || prompt.tags.includes(tagFilter))
        && (!favoriteOnly || prompt.isFavorite);
    });
  }, [favoriteOnly, prompts, search, tagFilter]);
  const promptGroups = useMemo(() => {
    if (!grouped) return [{
      name: "最近更新",
      prompts: [...visiblePrompts].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    }];
    if (tagFilter) return [{ name: tagFilter, prompts: visiblePrompts }];
    const tagged = allTags.map((tag) => ({
      name: tag,
      prompts: visiblePrompts.filter((prompt) => prompt.tags.includes(tag)),
    })).filter((group) => group.prompts.length > 0);
    const untagged = visiblePrompts.filter((prompt) => prompt.tags.length === 0);
    return untagged.length > 0 ? [...tagged, { name: "未分类", prompts: untagged }] : tagged;
  }, [allTags, grouped, tagFilter, visiblePrompts]);
  const filtering = Boolean(search || tagFilter !== "" || favoriteOnly);
  const createdPrompt = createdId && prompts.find((prompt) => prompt.id === createdId);
  useEffect(() => { setCreatedId(""); }, [search, tagFilter, favoriteOnly]);
  const clearFilters = () => { setSearch(""); setTagFilter(""); setFavoriteOnly(false); };
  const selectedTags = useMemo(() => parseTags(tagsText), [tagsText]);
  const matchingTags = useMemo(() => {
    const needle = tagQuery.trim().toLocaleLowerCase();
    return allTags.filter((tag) => !needle || tag.toLocaleLowerCase().includes(needle));
  }, [allTags, tagQuery]);

  const updateTags = (nextTags: string[]) => {
    revision.current += 1;
    setTagsText([...new Set(nextTags)].join(", "));
    setDirty(true);
    setSaveStatus("idle");
    setDeleteStatus("idle");
  };

  const addTag = (value: string) => {
    const normalized = value.trim();
    if (!normalized) return;
    const existing = [...allTags, ...selectedTags]
      .find((tag) => tag.toLocaleLowerCase() === normalized.toLocaleLowerCase());
    const tag = existing ?? normalized;
    if (!selectedTags.includes(tag)) updateTags([...selectedTags, tag]);
    setTagQuery("");
    setTagPickerOpen(true);
  };

  const toggleTag = (tag: string) => {
    updateTags(selectedTags.includes(tag) ? selectedTags.filter((value) => value !== tag) : [...selectedTags, tag]);
  };

  const copyPrompt = async (prompt: Prompt | PromptDraft) => {
    try {
      await navigator.clipboard.writeText(prompt.content);
      setCopyStatus("copied");
    } catch {
      setCopyStatus("error");
    }
  };

  const copyPromptFromCard = async (prompt: Prompt) => {
    if (!prompt.content.trim()) return;
    if (cardCopyTimer.current) clearTimeout(cardCopyTimer.current);
    try {
      await navigator.clipboard.writeText(prompt.content);
      setCardCopyStatus({ id: prompt.id, status: "copied" });
    } catch {
      setCardCopyStatus({ id: prompt.id, status: "error" });
    }
    cardCopyTimer.current = setTimeout(() => setCardCopyStatus(null), 1800);
  };

  const formatPrompt = async () => {
    const source = latestDraft.current?.content ?? "";
    if (!source.trim()) return;
    const requestId = ++formatRequest.current;
    setFormatStatus("loading");
    setFormatPreview(null);
    setFormatMessage("正在确认智能服务…");
    try {
      const service = await getAiServiceConfig();
      if (formatRequest.current !== requestId) return;
      if (!service.configured) throw new Error("请先在设置中配置 AI 服务");
      const host = new URL(service.baseUrl).host;
      const approved = await confirmAction(`将完整正文发送给 ${service.displayName}（${host}）校正格式？\n请先移除敏感内容。服务商可能按用量收费。`);
      if (formatRequest.current !== requestId) return;
      if (!approved) {
        resetFormatState();
        return;
      }
      if (latestDraft.current?.content !== source) throw new Error("正文已修改，请重新确认后再发送");
      setFormatMessage("正在整理段落、列表与 Markdown 结构…");
      const result = await formatPromptContent(source, { name: service.displayName, endpoint: service.baseUrl });
      if (formatRequest.current !== requestId) return;
      if (latestDraft.current?.content !== source) {
        setFormatStatus("error");
        setFormatMessage("正文在校正期间发生了变化，请重新校正");
        return;
      }
      if (result.content === source) {
        setFormatStatus("idle");
        setFormatMessage("当前格式已经很整齐，无需调整");
        return;
      }
      setFormatPreview(result.content);
      setFormatStatus("ready");
      setFormatMessage("已生成格式预览，确认后才会替换正文");
    } catch (error) {
      if (formatRequest.current !== requestId) return;
      setFormatStatus("error");
      setFormatMessage(error instanceof Error ? error.message : String(error));
    }
  };

  const applyFormattedPrompt = () => {
    if (!formatPreview) return;
    const content = formatPreview;
    changeDraft({ content });
    setFormatMessage("已应用格式校正，正在自动保存");
  };

  const confirmEdit = useCallback(async (message: string, action?: () => Promise<void>) => {
    if (savingRef.current || pausedRef.current) return false;
    const requestedRevision = revision.current;
    pauseSaving(true);
    try {
      if (!await confirmAction(message) || revision.current !== requestedRevision) return false;
      await action?.();
      return true;
    } finally {
      pauseSaving(false);
    }
  }, [pauseSaving]);

  const deletePrompt = async () => {
    const id = draft?.id;
    if (!id) return;
    await confirmEdit(`删除提示词“${draft.title || "未命名提示词"}”？此操作无法撤销。`, async () => {
      setDeleteStatus("deleting");
      try {
        await repository.deletePrompt(id);
        dismissEditor();
        await load();
      } catch {
        setDeleteStatus("error");
      }
    });
  };

  const prepareToLeave = useCallback(async () => {
    if (pausedRef.current) return false;
    if (dirtyRef.current && !latestDraft.current?.content.trim()) {
      return confirmEdit("正文为空，无法保存。放弃本次修改并关闭？");
    }
    return flushPrompt();
  }, [confirmEdit, flushPrompt]);

  useLayoutEffect(() => {
    if (editorOpen) return registerDraftSave(prepareToLeave);
  }, [editorOpen, prepareToLeave]);

  const closeEditor = useCallback(async () => {
    if (await prepareToLeave()) dismissEditor();
  }, [dismissEditor, prepareToLeave]);

  useEffect(() => {
    if (!editorOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const dialog = editor.current;
      if (!dialog || event.defaultPrevented || event.isComposing || event.keyCode === 229 || pausedRef.current) return;
      if (event.target instanceof Node && event.target !== document.body && !dialog.contains(event.target)) return;
      if (event.key === "Tab") {
        const fields = dialog.querySelectorAll<HTMLElement>("button:enabled, input:enabled, textarea:enabled");
        const first = fields[0], last = fields[fields.length - 1];
        if (!dialog.contains(document.activeElement) || document.activeElement === (event.shiftKey ? first : last)) {
          event.preventDefault();
          (event.shiftKey ? last : first)?.focus();
        }
        return;
      }
      if (event.key !== "Escape") return;
      event.preventDefault();
      if (tagPickerOpen) {
        setTagPickerOpen(false);
        setTagQuery("");
        return;
      }
      void closeEditor();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [closeEditor, editorOpen, tagPickerOpen]);

  return (
    <section className="prompts-page">
      <FeatureGuide name="prompts" skip={!!routeParams.size} />
      <header className="bookmarks-header">
        <div className="bookmark-count-heading">
          <h1>提示词</h1>
          {!loading && !loadError && visiblePrompts.length > 0 && <span>{visiblePrompts.length} 条资料</span>}
          {filtering && <button type="button" onClick={clearFilters}>清除筛选</button>}
        </div>
        <button type="button" className="button-primary" data-tour="prompt-new" onClick={startNewPrompt}>
          <Plus aria-hidden="true" size={17} />新建提示词
        </button>
      </header>

      <div className="prompt-library-toolbar">
        <label className="search-field" data-tour={visiblePrompts.some(prompt => prompt.content.trim()) ? undefined : "prompt-reuse"}>
          <Search aria-hidden="true" size={16} />
          <span className="sr-only">搜索提示词</span>
          <input type="search" value={search} placeholder="搜索提示词" title="搜索标题、正文、备注或标签"
            onChange={(event) => setSearch(event.target.value)} />
        </label>
        <label className="filter-field">
          <Tag aria-hidden="true" size={15} />
          <span className="sr-only">按提示词标签筛选</span>
          <select aria-label="按提示词标签筛选" value={tagFilter === null ? "untagged" : tagFilter ? `tag:${tagFilter}` : ""}
            onChange={(event) => setTagFilter(event.target.value === "untagged" ? null : event.target.value.slice(4))}>
            <option value="">全部标签</option>
            <option value="untagged">未标记</option>
            {allTags.map((tag) => <option key={tag} value={`tag:${tag}`}>{tag}</option>)}
          </select>
        </label>
        <button type="button" className={favoriteOnly ? "filter-toggle active" : "filter-toggle"}
          aria-pressed={favoriteOnly} onClick={() => setFavoriteOnly((value) => !value)}>
          <Star aria-hidden="true" size={14} />收藏
        </button>
        <div className="view-toggle" role="group" aria-label="提示词视图">
          <button type="button" className={grouped ? "" : "active"} aria-pressed={!grouped} onClick={() => setGrouped(false)}>最近更新</button>
          <button type="button" className={grouped ? "active" : ""} aria-pressed={grouped} onClick={() => setGrouped(true)}>按标签分组</button>
        </div>
      </div>

      {!draft && filtering && createdPrompt && !visiblePrompts.includes(createdPrompt) && <div role="status" className="app-notice library-saved-notice">
        已保存，当前筛选未显示
        <button type="button" onClick={() => selectPrompt(createdPrompt)}>查看</button>
        <button type="button" aria-label="关闭保存提示" onClick={() => setCreatedId("")}><X size={14} /></button>
      </div>}
      {loadError && <div role="alert" className="inline-error"><span>{loadError}</span><button onClick={() => { setLoading(true); void load(); }}>重试</button></div>}

      {loading ? <p className="compact-empty" role="status">正在读取提示词…</p> : loadError ? null : visiblePrompts.length > 0 ? (
        <div className={grouped ? "prompt-catalog" : "prompt-catalog prompt-recent"} aria-label="提示词库">
          {promptGroups.map((group) => (
            <section className="prompt-group" key={group.name}>
              {grouped && <header><h2>{group.name}</h2><span>{group.prompts.length}</span></header>}
              <div className="prompt-card-grid">
                {group.prompts.map((prompt) => (
                  <article key={`${group.name}-${prompt.id}`} className="prompt-card">
                    <button type="button" className="prompt-card-open" aria-label={`查看 ${prompt.title || "未命名提示词"}`}
                      onClick={() => selectPrompt(prompt)}>
                      <span className="prompt-card-heading">
                        <span className="prompt-card-title" title={prompt.title || "未命名提示词"}>{prompt.title || "未命名提示词"}</span>
                        {prompt.isFavorite && <span className="prompt-card-favorite" title="已收藏"><Star aria-label="已收藏" size={13} fill="currentColor" /></span>}
                      </span>
                      <span className={prompt.content.trim() ? "prompt-card-content" : "prompt-card-content muted"}>
                        {prompt.content.trim() ? prompt.content.replace(/\s+/g, " ").slice(0, 180) : "暂无正文，可打开卡片后补充内容。"}
                      </span>
                    </button>
                    <footer className="prompt-card-footer">
                      <span className="prompt-card-tags">
                        {prompt.tags.slice(0, 2).map((tag) => <span key={tag} title={tag}>{tag}</span>)}
                        {prompt.tags.length > 2 && <span title={prompt.tags.slice(2).join("、")}>+{prompt.tags.length - 2}</span>}
                      </span>
                      <span className="prompt-card-actions">
                        <button type="button"
                          className={`prompt-card-copy ${cardCopyStatus?.id === prompt.id ? cardCopyStatus.status : ""}`}
                          data-tour={prompt.content.trim() ? "prompt-reuse" : undefined}
                          disabled={!prompt.content.trim()} onClick={() => void copyPromptFromCard(prompt)}
                          aria-label={`复制 ${prompt.title || "未命名提示词"} 的正文`}>
                          {cardCopyStatus?.id === prompt.id && cardCopyStatus.status === "copied"
                            ? <Check aria-hidden="true" size={13} /> : <Clipboard aria-hidden="true" size={13} />}
                          {cardCopyStatus?.id === prompt.id
                            ? cardCopyStatus.status === "copied" ? "已复制" : "复制失败"
                            : "复制"}
                        </button>
                      </span>
                    </footer>
                  </article>
                ))}
              </div>
            </section>
          ))}
        </div>
      ) : (
        <div className="prompt-catalog-empty">
          <MessageSquareText aria-hidden="true" size={26} />
          <h2>{filtering ? "没有符合条件的提示词" : "提示词库还是空的"}</h2>
          {!filtering && <button type="button" className="button-secondary" onClick={startNewPrompt}>添加第一条提示词</button>}
        </div>
      )}

      {draft && (
        <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) closeEditor(); }}>
          <section ref={editor} role="dialog" aria-modal="true" data-autosave="true" data-unsaved={dirty || saving || paused || undefined}
            data-save-pending={deleting || undefined}
            onCompositionStartCapture={() => pauseSaving(true)} onCompositionEndCapture={() => pauseSaving(false)}
            aria-labelledby="prompt-editor-title" className="bookmark-editor prompt-editor-dialog">
            <header className="bookmark-editor-header">
              <div><h2 id="prompt-editor-title">{draft.id ? "编辑提示词" : "新建提示词"}</h2></div>
              <button type="button" className="icon-button" onClick={closeEditor} disabled={saving || deleting} aria-label="关闭"><X aria-hidden="true" size={18} /></button>
            </header>
            <fieldset className="prompt-editor-form" disabled={deleting}>
              <div className="prompt-editor-topbar">
                <span role="status" className={`save-status ${missingContent ? "error" : editorStatus}${deleteFailed ? " delete-error" : ""}`}>
                  {deleteFailed && <span>删除失败，请重试</span>}
                  {missingContent && <span id="prompt-content-error">正文为空，暂未保存</span>}
                  {editorStatus === "saving" && <span className="prompt-save-result">保存中…</span>}
                  {deleting && "删除中…"}
                  {editorStatus === "saved" && <span className="prompt-save-result">
                    <Check aria-hidden="true" size={13} />{deleteFailed ? "修改已保存" : "已保存"}
                  </span>}
                  {editorStatus === "error" && <>保存失败，已保留当前内容
                    <button type="button" disabled={emptyContent} onClick={() => void flushPrompt(true)}>重试保存</button>
                    <button type="button" onClick={async () => { if (await confirmEdit("放弃未保存的修改？")) dismissEditor(); }}>放弃修改</button>
                  </>}
                  {editorStatus === "idle" && !missingContent && !deleteFailed && (draft.id && !emptyContent ? "修改后自动保存" : "输入正文后自动保存")}
                </span>
                <div>
                  <button type="button" className={`prompt-copy-button ${copyStatus}`} disabled={emptyContent}
                    onClick={() => void copyPrompt(draft)}>
                    {copyStatus === "copied" ? <Check aria-hidden="true" size={15} /> : <Clipboard aria-hidden="true" size={15} />}
                    {copyStatus === "copied" ? "已复制" : copyStatus === "error" ? "复制失败" : "复制正文"}
                  </button>
                  <button type="button" className="icon-button danger" disabled={!draft.id || saving}
                    onClick={() => void deletePrompt()} aria-label="删除提示词"><Trash2 aria-hidden="true" size={16} /></button>
                </div>
              </div>
              <input className="prompt-title-input" aria-label="提示词标题" autoFocus value={draft.title} placeholder="未命名提示词"
                onChange={(event) => changeDraft({ title: event.target.value })} />
              <div className="prompt-content-toolbar">
                <div className="editor-mode-switch" role="group" aria-label="正文显示方式">
                  <button type="button" className={preview ? "" : "active"} aria-pressed={!preview} onClick={() => setPreview(false)}>编辑</button>
                  <button type="button" className={preview ? "active" : ""} aria-pressed={preview} onClick={() => setPreview(true)}>预览</button>
                </div>
                <span id="prompt-format-scope">确认后将发送完整正文</span>
                <button type="button" className="prompt-format-button" aria-describedby="prompt-format-scope" disabled={emptyContent || formatStatus === "loading"}
                  onClick={() => void formatPrompt()}>
                  <Sparkles aria-hidden="true" size={13} className={formatStatus === "loading" ? "spinning" : ""} />
                  {formatStatus === "loading" ? "正在校正…" : "AI 校正格式"}
                </button>
              </div>
              {preview ? (
                <section className="markdown-preview" aria-label="提示词预览">
                  {!emptyContent ? <ReactMarkdown remarkPlugins={[remarkGfm]} components={{
                    img: ({ alt }) => <span>{alt || "图片"}</span>,
                    a: ({ children }) => <span>{children}</span>,
                  }}>{draft.content}</ReactMarkdown> : <p>输入正文后即可预览。</p>}
                </section>
              ) : <textarea className="prompt-content-input" aria-label="提示词正文" value={draft.content}
                aria-invalid={missingContent || undefined} aria-describedby={missingContent ? "prompt-content-error" : undefined}
                placeholder="输入提示词…" onChange={(event) => changeDraft({ content: event.target.value })} />}
              {formatMessage && <p role="status" className={`prompt-format-message ${formatStatus}`}>{formatMessage}</p>}
              {formatPreview && formatStatus === "ready" && (
                <section className="prompt-format-preview" aria-label="格式校正预览">
                  <header>
                    <div><strong>格式校正预览</strong><span>原正文尚未被修改</span></div>
                    <div>
                      <button type="button" className="button-secondary" onClick={resetFormatState}>保留原文</button>
                      <button type="button" className="button-primary" onClick={applyFormattedPrompt}>应用格式</button>
                    </div>
                  </header>
                  <pre>{formatPreview}</pre>
                </section>
              )}
              <div className="prompt-detail-grid">
                <div className="field-label">标签
                  <div className="tag-combobox" onBlur={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setTagPickerOpen(false);
                  }}>
                    {selectedTags.length > 0 && <div className="selected-tag-list">
                      {selectedTags.map((tag) => <span key={tag}>{tag}<button type="button" aria-label={`移除标签 ${tag}`} onClick={() => toggleTag(tag)}><X aria-hidden="true" size={11} /></button></span>)}
                    </div>}
                    <div className="tag-combobox-input">
                      <Search aria-hidden="true" size={14} />
                      <input aria-label="搜索或新建标签" value={tagQuery} placeholder="搜索或新建标签"
                        aria-expanded={tagPickerOpen} aria-controls="prompt-tag-options"
                        onFocus={() => setTagPickerOpen(true)} onChange={(event) => { setTagQuery(event.target.value); setTagPickerOpen(true); }}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" && !event.nativeEvent.isComposing && event.keyCode !== 229 && !pausedRef.current) {
                            event.preventDefault();
                            addTag(tagQuery);
                          }
                        }} />
                    </div>
                    {tagPickerOpen && <div id="prompt-tag-options" className="tag-options" role="group" aria-label="可用标签">
                      {matchingTags.map((tag) => <label key={tag} onMouseDown={(event) => event.preventDefault()}>
                        <input type="checkbox" checked={selectedTags.includes(tag)} onChange={() => toggleTag(tag)} />
                        <span>{tag}</span>
                      </label>)}
                      {tagQuery.trim() && !allTags.some((tag) => tag.toLocaleLowerCase() === tagQuery.trim().toLocaleLowerCase()) &&
                        <button type="button" className="create-tag-option" onMouseDown={(event) => event.preventDefault()} onClick={() => addTag(tagQuery)}><Plus aria-hidden="true" size={13} />创建“{tagQuery.trim()}”</button>}
                      {matchingTags.length === 0 && !tagQuery.trim() && <p>暂无标签</p>}
                    </div>}
                  </div>
                </div>
                <label className="favorite-field">
                  <input type="checkbox" checked={draft.isFavorite} onChange={(event) => changeDraft({ isFavorite: event.target.checked })} />
                  <Star aria-hidden="true" size={15} />收藏
                </label>
              </div>
              <label className="field-label prompt-notes">备注
                <textarea rows={2} value={draft.notes}
                  onChange={(event) => changeDraft({ notes: event.target.value })} />
              </label>
            </fieldset>
          </section>
        </div>
      )}
    </section>
  );
}
