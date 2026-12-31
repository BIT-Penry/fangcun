import { confirmAction } from "../../shared/confirmAction";
import { getAiServiceConfig } from "../../shared/aiService";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Check, ChevronDown, ChevronLeft, ChevronRight, Folder, FolderOpen, Plus, RefreshCw, Search, Sparkles, X } from "lucide-react";
import { fetchAiBookmarkMetadata, fetchBookmarkMetadata, type BookmarkMetadata, type BookmarkRecipient } from "./metadata";
import type { Bookmark, BookmarkFolder, BookmarkInput } from "./types";
import { buildBookmarkFolderOptions, folderPathById, groupFoldersByParent } from "./folders";
import { normalizeBookmarkUrl } from "./url";
import { BookmarkIconPreview } from "./BookmarkIcon";

const zhCollator = new Intl.Collator("zh-CN");

function initialInput(bookmark: Bookmark | null, folders: BookmarkFolder[], initialFolderId?: string): BookmarkInput {
  const folderId = bookmark ? bookmark.folderId : initialFolderId;
  const folderPath = folderId ? folderPathById(folders).get(folderId) : null;
  return {
    url: bookmark?.url ?? "",
    title: bookmark?.title ?? "",
    description: bookmark?.description ?? "",
    faviconUrl: bookmark?.faviconUrl ?? "",
    folderName: folderPath ?? bookmark?.folderName ?? "",
    tags: bookmark?.tags ?? [],
  };
}

export function BookmarkEditor({
  bookmark,
  folders,
  availableTags,
  onClose,
  onSave,
  refreshOnOpen = false,
  initialFolderId,
  metadataLoader = fetchBookmarkMetadata,
  aiMetadataLoader = fetchAiBookmarkMetadata,
}: {
  bookmark: Bookmark | null;
  folders: BookmarkFolder[];
  availableTags: string[];
  onClose: () => void;
  onSave: (input: BookmarkInput) => Promise<void>;
  refreshOnOpen?: boolean;
  initialFolderId?: string;
  metadataLoader?: (url: string) => Promise<BookmarkMetadata>;
  aiMetadataLoader?: (url: string, recipient: BookmarkRecipient) => Promise<BookmarkMetadata>;
}) {
  const folderOptions = useMemo(() => buildBookmarkFolderOptions(folders), [folders]);
  const folderPaths = useMemo(() => {
    const map = new Map<string, string>();
    for (const folder of folderOptions) map.set(folder.id, folder.path);
    return map;
  }, [folderOptions]);
  const folderIdByPath = useMemo(() => {
    const map = new Map<string, string>();
    for (const folder of folderOptions) {
      if (!map.has(folder.path)) map.set(folder.path, folder.id);
    }
    return map;
  }, [folderOptions]);
  const foldersById = useMemo(() => {
    const map = new Map<string, BookmarkFolder>();
    for (const folder of folders) map.set(folder.id, folder);
    return map;
  }, [folders]);
  const childrenByParent = useMemo(() => {
    const children = groupFoldersByParent(folders);
    for (const siblings of children.values()) siblings.sort((a, b) => zhCollator.compare(a.name, b.name));
    return children;
  }, [folders]);
  const [original] = useState(() => initialInput(bookmark, folders, initialFolderId));
  const [input, setInput] = useState(original);
  const dirty = JSON.stringify(original) !== JSON.stringify(input);
  const [opener] = useState(() => document.activeElement);
  useEffect(() => () => {
    if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
  }, [opener]);
  const [folderPickerOpen, setFolderPickerOpen] = useState(false);
  const [browsingFolderId, setBrowsingFolderId] = useState<string | null>(bookmark?.folderId ?? null);
  const [tagQuery, setTagQuery] = useState("");
  const [tagPickerOpen, setTagPickerOpen] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const dialog = useRef<HTMLElement>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    // Disabling the entire fieldset otherwise sends focus back to the window.
    if (saving) dialog.current?.focus({ preventScroll: true });
    else if (error) saveButton.current?.focus();
  }, [saving, error]);
  const requestClose = async () => {
    if (!saving && (!dirty || await confirmAction("书签尚未保存，确定放弃更改？"))) onClose();
  };
  const [metadataStatus, setMetadataStatus] = useState<"idle" | "loading" | "success" | "error">("idle");
  const metadataTrigger = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    if (metadataStatus === "loading") return;
    // WebKit and Chromium can drop focus when the invoking button becomes disabled.
    if (document.activeElement === document.body) metadataTrigger.current?.focus({ preventScroll: true });
    metadataTrigger.current = null;
  }, [metadataStatus]);
  const [metadataMessage, setMetadataMessage] = useState("");
  const [sourcePreview, setSourcePreview] = useState<BookmarkMetadata | null>(null);
  const refreshStarted = useRef(false);
  const metadataRequest = useRef(0);
  const submitting = useRef(false);
  const titleEdited = useRef(Boolean(bookmark?.title));
  const descriptionEdited = useRef(Boolean(bookmark?.description));

  const browsingFolder = browsingFolderId ? foldersById.get(browsingFolderId) ?? null : null;
  const browsingChildren = childrenByParent.get(browsingFolderId) ?? [];
  const selectedFolderId = folderIdByPath.get(input.folderName) ?? null;
  const browsingTrail = useMemo(() => {
    const trail: BookmarkFolder[] = [];
    const visited = new Set<string>();
    let folder = browsingFolderId ? foldersById.get(browsingFolderId) ?? null : null;
    while (folder && !visited.has(folder.id)) {
      visited.add(folder.id);
      trail.unshift(folder);
      folder = folder.parentId ? foldersById.get(folder.parentId) ?? null : null;
    }
    return trail;
  }, [browsingFolderId, foldersById]);

  const toggleFolderPicker = () => {
    if (!folderPickerOpen) {
      setBrowsingFolderId(folderIdByPath.get(input.folderName) ?? null);
    }
    setFolderPickerOpen((open) => !open);
  };

  const selectBrowsingFolder = () => {
    setInput((current) => ({
      ...current,
      folderName: browsingFolderId ? folderPaths.get(browsingFolderId) ?? "" : "",
    }));
    setFolderPickerOpen(false);
  };

  const loadMetadata = async (useAi = false, trigger?: HTMLButtonElement) => {
    if (submitting.current) return;
    let normalizedUrl: string;
    try {
      normalizedUrl = normalizeBookmarkUrl(input.url);
    } catch {
      setMetadataStatus("error");
      setMetadataMessage("请先填写有效的网页地址");
      return;
    }
    const request = ++metadataRequest.current;
    metadataTrigger.current = trigger ?? null;
    const isCurrent = () => request === metadataRequest.current && dialog.current !== null;
    setMetadataStatus("loading");
    try {
      let recipient: BookmarkRecipient | undefined;
      if (useAi) {
        setMetadataMessage("正在核对智能服务…");
        const service = await getAiServiceConfig().catch(() => null);
        if (!isCurrent()) return;
        if (!service) throw new Error("未能读取智能服务设置，仍可手动填写或联网读取");
        if (!service.configured) throw new Error("请先在设置中配置 AI 服务，仍可手动填写或联网读取");
        const { displayName: name, baseUrl: endpoint } = service;
        let target: URL;
        try { target = new URL(endpoint); } catch { throw new Error("接收地址无效，请检查智能服务设置"); }
        if (!name?.trim() || !["https:", "http:"].includes(target.protocol) || target.username || target.password) {
          throw new Error("无法核对接收服务，请检查智能服务名称和地址");
        }
        const approved = await confirmAction(
          `访问 ${new URL(normalizedUrl).host}，将网页域名、标题、简介和正文片段发送给 ${name}（${target.host}）？\n`
          + "可能产生费用，请先确认网页不含敏感信息。",
        );
        if (!isCurrent()) return;
        if (!approved) {
          setMetadataStatus("idle");
          setMetadataMessage("已取消，未向 AI 发送网页信息");
          return;
        }
        recipient = { name, endpoint };
      }
      setSourcePreview(null);
      setMetadataMessage(useAi ? "正在读取网页并交给 AI 整理…" : "正在读取网页信息…");
      const metadata = await (recipient ? aiMetadataLoader(normalizedUrl, recipient) : metadataLoader(normalizedUrl));
      if (!isCurrent()) return;
      if (refreshOnOpen) setSourcePreview(metadata);
      else setInput((current) => {
        try {
          if (normalizeBookmarkUrl(current.url) !== normalizedUrl) return current;
        } catch {
          return current;
        }
        return {
          ...current,
          title: (!titleEdited.current || !current.title.trim()) ? metadata.title || current.title : current.title,
          description: (!descriptionEdited.current || !current.description.trim()) ? metadata.description || current.description : current.description,
          faviconUrl: metadata.faviconUrl || current.faviconUrl,
        };
      });
      if (metadata.warning) {
        setMetadataStatus("error");
        setMetadataMessage(metadata.warning);
      } else if (metadata.title || metadata.description || metadata.faviconUrl) {
        setMetadataStatus("success");
        setMetadataMessage(metadata.aiEnhanced ? "AI 已生成标题与简介，可继续修改" : "已读取网页原始信息");
      } else {
        setMetadataStatus("error");
        setMetadataMessage("网页没有提供可用信息，仍可手动填写");
      }
    } catch (metadataError) {
      if (!isCurrent()) return;
      setMetadataStatus("error");
      setMetadataMessage(metadataError instanceof Error ? metadataError.message : String(metadataError));
    }
  };

  useEffect(() => {
    if (refreshOnOpen && !refreshStarted.current) {
      refreshStarted.current = true;
      void loadMetadata();
    }
  }, []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting.current || metadataStatus === "loading") return;
    setError("");
    try {
      normalizeBookmarkUrl(input.url);
      submitting.current = true;
      setSaving(true);
      await onSave({
        ...input,
        tags: input.tags,
      });
    } catch (saveError) {
      submitting.current = false;
      setError(saveError instanceof Error
        ? saveError.message
        : "保存失败，请重试");
      setSaving(false);
    }
  };

  const toggleTag = (tag: string) => {
    setInput((current) => ({
      ...current,
      tags: current.tags.includes(tag) ? current.tags.filter((value) => value !== tag) : [...current.tags, tag],
    }));
  };

  const addTag = () => {
    const normalized = tagQuery.trim();
    if (!normalized) return;
    const existing = [...availableTags, ...input.tags]
      .find((tag) => tag.toLocaleLowerCase() === normalized.toLocaleLowerCase());
    const tag = existing ?? normalized;
    if (!input.tags.includes(tag)) setInput((current) => ({ ...current, tags: [...current.tags, tag] }));
    setTagQuery("");
    setTagPickerOpen(true);
  };

  const selectedTagSet = useMemo(() => new Set(input.tags), [input.tags]);
  const normalizedTagQuery = tagQuery.trim();
  const matchingTags = useMemo(() => {
    const needle = normalizedTagQuery.toLocaleLowerCase();
    if (!needle) return availableTags;
    return availableTags.filter((tag) => tag.toLocaleLowerCase().includes(needle));
  }, [availableTags, normalizedTagQuery]);
  const hasExactTagMatch = useMemo(() => {
    if (!normalizedTagQuery) return false;
    const needle = normalizedTagQuery.toLocaleLowerCase();
    return availableTags.some((tag) => tag.toLocaleLowerCase() === needle)
      || input.tags.some((tag) => tag.toLocaleLowerCase() === needle);
  }, [availableTags, input.tags, normalizedTagQuery]);

  return (
    <div className="dialog-backdrop">
      <section ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="bookmark-editor-title" className="bookmark-editor"
        aria-busy={saving} aria-describedby={saving ? "bookmark-submit" : undefined}
        data-unsaved={dirty || saving || undefined}
        data-save-pending={saving || undefined}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.defaultPrevented) return;
          if (event.key === "Escape") {
            event.preventDefault();
            if (tagPickerOpen) setTagPickerOpen(false);
            else if (folderPickerOpen) setFolderPickerOpen(false);
            else requestClose();
          } else if (event.key === "Tab") {
            if (saving) {
              event.preventDefault();
              return;
            }
            const fields = event.currentTarget.querySelectorAll<HTMLElement>(
              "button:enabled, input:enabled, textarea:enabled, select:enabled, a[href]");
            const first = fields[0], last = fields[fields.length - 1];
            if (event.target === (event.shiftKey ? first : last)) {
              event.preventDefault();
              (event.shiftKey ? last : first)?.focus();
            }
          }
        }}>
        <header className="bookmark-editor-header">
          <div>
            <h2 id="bookmark-editor-title">{refreshOnOpen ? "更新网页信息" : bookmark ? "编辑书签" : "添加书签"}</h2>
          </div>
          <button type="button" className="icon-button" onClick={requestClose} disabled={saving} aria-label="关闭">
            <X aria-hidden="true" size={18} />
          </button>
        </header>

        <form onSubmit={(event) => void submit(event)} className="bookmark-form" aria-busy={saving}>
          <fieldset disabled={saving}>
          <div className="field-label">
            <div className="field-label-row">
              <label htmlFor="bookmark-url">网页地址</label>
              <div className="metadata-actions">
                <button type="button" className="metadata-button" disabled={metadataStatus === "loading" || !input.url.trim()}
                  onClick={(event) => void loadMetadata(false, event.currentTarget)}><RefreshCw aria-hidden="true" size={12} />
                  {refreshOnOpen ? "重新读取" : "联网读取"}</button>
                <button type="button" className="metadata-button" data-metadata-ai="true"
                  aria-describedby="bookmark-ai-scope" onClick={(event) => void loadMetadata(true, event.currentTarget)}
                  disabled={metadataStatus === "loading" || !input.url.trim()}>
                  <Sparkles aria-hidden="true" size={12} />AI 获取网页信息
                </button>
              </div>
            </div>
            <input id="bookmark-url" readOnly={refreshOnOpen} autoFocus required type="url" value={input.url} placeholder="https://example.com"
              onChange={(event) => {
                metadataRequest.current++;
                const url = event.target.value;
                setInput({ ...input, url, faviconUrl: url === original.url ? original.faviconUrl : "" });
                setMetadataStatus("idle");
                setMetadataMessage("");
              }} />
            <small id="bookmark-ai-scope" className="metadata-hint">{!bookmark && "保存后会向该网站获取图标并缓存在本机。"}联网读取会访问网站。确认后，AI 仅接收网页域名、标题、简介和正文片段。</small>
            {!refreshOnOpen && <BookmarkIconPreview src={input.faviconUrl} />}
            {metadataMessage && <span role="status" className={metadataStatus === "error" ? "metadata-hint warning" : "metadata-hint"}>{metadataMessage}</span>}
          </div>
          {refreshOnOpen && <section className="bookmark-source-preview" aria-label="网页信息预览">
            <p>先查看来源信息，再选择是否使用。文件夹和标签保持不变。</p>
            {sourcePreview && <>
              <strong>{sourcePreview.title || "来源未提供标题"}</strong>
              <p>{sourcePreview.description || "来源未提供简介"}</p>
              <BookmarkIconPreview src={sourcePreview.faviconUrl} />
              <button type="button" className="button-secondary" disabled={saving || metadataStatus === "loading" || !(sourcePreview.title || sourcePreview.description || sourcePreview.faviconUrl)} onClick={() => {
                setInput((current) => ({ ...current, title: sourcePreview.title || current.title,
                  description: sourcePreview.description || current.description,
                  faviconUrl: sourcePreview.faviconUrl || current.faviconUrl }));
                setSourcePreview(null);
                setMetadataMessage("已填入来源信息，点击保存书签后生效");
              }}>使用来源信息</button>
            </>}
          </section>}
          <label className="field-label">
            标题
            <input value={input.title} placeholder="留空时使用网站域名"
              onChange={(event) => { titleEdited.current = true; setInput({ ...input, title: event.target.value }); }} />
          </label>
          <label className="field-label">
            简介
            <textarea rows={3} value={input.description}
              onChange={(event) => { descriptionEdited.current = true; setInput({ ...input, description: event.target.value }); }} />
          </label>

          <div className="bookmark-form-grid">
            <div className="field-label">
              文件夹
              <div className="bookmark-folder-picker-shell" onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFolderPickerOpen(false);
              }} onKeyDown={(event) => {
                if (event.key === "Escape" && folderPickerOpen && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  setFolderPickerOpen(false);
                }
              }}>
                <button type="button" className="bookmark-folder-picker-trigger" aria-label="选择已有文件夹"
                  aria-expanded={folderPickerOpen} aria-controls="bookmark-folder-picker-browser" onClick={toggleFolderPicker}>
                  {input.folderName ? <FolderOpen aria-hidden="true" size={16} /> : <Folder aria-hidden="true" size={16} />}
                  <span><strong>{input.folderName || "不放入文件夹"}</strong></span>
                  <ChevronDown aria-hidden="true" size={15} />
                </button>

                {folderPickerOpen && <div id="bookmark-folder-picker-browser" className="bookmark-folder-picker-browser">
                  <header>
                    <button type="button" className="bookmark-folder-picker-back" disabled={!browsingFolder}
                      aria-label="返回上一级文件夹" onClick={() => setBrowsingFolderId(browsingFolder?.parentId ?? null)}>
                      <ChevronLeft aria-hidden="true" size={15} />
                    </button>
                    <nav aria-label="正在浏览的文件夹路径">
                      <button type="button" onClick={() => setBrowsingFolderId(null)}>全部文件夹</button>
                      {browsingTrail.map((folder, index) => <span key={folder.id}>
                        <ChevronRight aria-hidden="true" size={11} />
                        {index === browsingTrail.length - 1
                          ? <strong aria-current="page">{folder.name}</strong>
                          : <button type="button" onClick={() => setBrowsingFolderId(folder.id)}>{folder.name}</button>}
                      </span>)}
                    </nav>
                  </header>

                  <div className="bookmark-folder-picker-list" role="group" aria-label="当前层级的文件夹">
                    {browsingChildren.map((folder) => <button type="button" key={folder.id}
                      className={selectedFolderId === folder.id ? "selected" : ""}
                      onClick={() => setBrowsingFolderId(folder.id)} aria-label={`进入文件夹 ${folder.name}`}>
                      <Folder aria-hidden="true" size={16} />
                      <span><strong>{folder.name}</strong>{childrenByParent.has(folder.id) && <small>{childrenByParent.get(folder.id)?.length} 个子文件夹</small>}</span>
                      {selectedFolderId === folder.id && <Check aria-hidden="true" size={14} />}
                      <ChevronRight aria-hidden="true" size={14} />
                    </button>)}
                    {browsingChildren.length === 0 && <p>{browsingFolder ? "这个文件夹没有子文件夹" : "还没有可选择的文件夹"}</p>}
                  </div>

                  <footer>
                    <button type="button" className="button-primary" onClick={selectBrowsingFolder}
                      aria-label={browsingFolder ? `选择文件夹 ${folderPaths.get(browsingFolder.id) ?? browsingFolder.name}` : "不放入文件夹"}>
                      {browsingFolder ? "选择这里" : "不放入文件夹"}
                    </button>
                  </footer>
                </div>}
              </div>
              <input aria-label="新建文件夹路径" value={input.folderName} placeholder="新建路径，如 研究 / 论文"
                onChange={(event) => { setInput({ ...input, folderName: event.target.value }); setFolderPickerOpen(false); }} />
            </div>
            <div className="field-label">
              标签
              <div className="tag-combobox" onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setTagPickerOpen(false);
              }}>
                {input.tags.length > 0 && <div className="selected-tag-list">
                  {input.tags.map((tag) => <span key={tag}>{tag}<button type="button" aria-label={`移除标签 ${tag}`} onClick={() => toggleTag(tag)}><X aria-hidden="true" size={11} /></button></span>)}
                </div>}
                <div className="tag-combobox-input">
                  <Search aria-hidden="true" size={14} />
                  <input aria-label="搜索或新建书签标签" value={tagQuery} placeholder="搜索或新建标签"
                    aria-expanded={tagPickerOpen} aria-controls="bookmark-tag-options"
                    onFocus={() => setTagPickerOpen(true)} onChange={(event) => { setTagQuery(event.target.value); setTagPickerOpen(true); }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && !event.nativeEvent.isComposing && event.keyCode !== 229) {
                        event.preventDefault();
                        addTag();
                      }
                    }} />
                </div>
                {tagPickerOpen && <div id="bookmark-tag-options" className="tag-options" role="group" aria-label="可用书签标签">
                  {matchingTags.map((tag) => <label key={tag} onMouseDown={(event) => event.preventDefault()}>
                    <input type="checkbox" checked={selectedTagSet.has(tag)} onChange={() => toggleTag(tag)} />
                    <span>{tag}</span>
                  </label>)}
                  {normalizedTagQuery && !hasExactTagMatch &&
                    <button type="button" className="create-tag-option" onMouseDown={(event) => event.preventDefault()} onClick={addTag}><Plus aria-hidden="true" size={13} />创建“{normalizedTagQuery}”</button>}
                  {matchingTags.length === 0 && !normalizedTagQuery && <p>暂无标签</p>}
                </div>}
              </div>
            </div>
          </div>

          </fieldset>
          {error && <p role="alert" className="form-error">{error}</p>}

          <footer className="bookmark-editor-actions">
            <button type="button" className="button-secondary" onClick={requestClose} disabled={saving}>取消</button>
            <button ref={saveButton} id="bookmark-submit" type="submit" className="button-primary" disabled={saving || metadataStatus === "loading"}>
              {saving ? "保存中…" : "保存书签"}
            </button>
          </footer>
        </form>
      </section>
    </div>
  );
}
